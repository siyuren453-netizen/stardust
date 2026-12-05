// @effect-diagnostics nodeBuiltinImport:off -- Streaming file uploads with backpressure, atomic metadata writes, and detached file-manager reveal require Node fs, crypto, path, and child_process APIs.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Mime from "effect/http/Mime";

import * as ServerConfig from "../config.ts";
import { awaitDetachedSpawn } from "../process/windowsVerbatimSpawn.ts";

export const FILE_TRANSFER_MAX_FILE_BYTES = 500 * 1024 * 1024;
export const FILE_TRANSFER_MAX_TEXT_BYTES = 1 * 1024 * 1024;
export const FILE_TRANSFER_INLINE_TEXT_MAX_BYTES = 4 * 1024;
export const FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS = 90_000;
export const FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES = 3;
export const FILE_TRANSFER_RETENTION_DAYS = 7;
export const FILE_TRANSFER_RETENTION_MS = FILE_TRANSFER_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const FILE_TRANSFER_WAIT_MIN_MS = 1_000;
export const FILE_TRANSFER_WAIT_MAX_MS = 25_000;

const FILE_TRANSFER_WAIT_DEFAULT_MS = 20_000;
const MAX_ACTIVE_DOWNLOAD_TICKETS = 512;

const DEFAULT_CLEANUP_INTERVAL = Duration.hours(1);
const MAX_FILENAME_LENGTH = 200;
const MAX_TEXT_PREVIEW_LENGTH = 240;
const MAX_TEXT_TITLE_LENGTH = 80;
const FALLBACK_FILE_NAME = "unnamed-file";
const FALLBACK_TEXT_NAME = "文本片段";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_EXTENSION_PATTERN = /^\.[a-z0-9]{1,12}$/i;
const STORED_FILE_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,12})?$/i;
const MIME_TYPE_TOKEN_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

const SAFE_RASTER_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpeg",
  ".jpg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
]);

const SAFE_RASTER_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

const SAFE_RASTER_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
]);

export type FileTransferItemKind = "file" | "text";

export type FileTransferSourceClient =
  | "windows-desktop"
  | "web"
  | "ios"
  | "android"
  | "desktop"
  | "unknown";

export type FileTransferSourceLabel =
  | "Windows 桌面"
  | "网页端"
  | "iPhone"
  | "Android"
  | "桌面端"
  | "其他设备";

const SOURCE_LABEL_BY_CLIENT: Readonly<Record<FileTransferSourceClient, FileTransferSourceLabel>> =
  {
    "windows-desktop": "Windows 桌面",
    web: "网页端",
    ios: "iPhone",
    android: "Android",
    desktop: "桌面端",
    unknown: "其他设备",
  };

export interface FileTransferItem {
  readonly id: string;
  readonly kind: FileTransferItemKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly textContent?: string | undefined;
  readonly textPreview?: string | undefined;
  readonly textSizeBytes?: number | undefined;
  readonly hasFullText?: boolean | undefined;
  readonly isImage: boolean;
  readonly sourceClient: FileTransferSourceClient;
  readonly sourceLabel: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

interface StoredFileTransferItem extends FileTransferItem {
  readonly storedFileName?: string | undefined;
  readonly storedTextFileName?: string | undefined;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

interface PersistedIndexPayload {
  readonly version: number;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly kind: FileTransferItemKind;
    readonly name: string;
    readonly storedFileName?: string | undefined;
    readonly storedTextFileName?: string | undefined;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly textContent?: string | undefined;
    readonly textPreview?: string | undefined;
    readonly textSizeBytes?: number | undefined;
    readonly hasFullText?: boolean | undefined;
    readonly isImage: boolean;
    readonly sourceClient: FileTransferSourceClient;
    readonly sourceLabel: string;
    readonly createdAt: string;
    readonly expiresAt: string;
  }>;
}

export interface FileTransferListResult {
  readonly version: number;
  readonly retentionDays: number;
  readonly maxFileBytes: number;
  readonly items: ReadonlyArray<FileTransferItem>;
}

export interface FileTransferMutationResult {
  readonly version: number;
  readonly item: FileTransferItem;
}

export interface FileTransferDeleteResult {
  readonly id: string;
  readonly deleted: true;
  readonly version: number;
}

export type FileTransferClearScope = "expired" | "all";

export interface FileTransferClearResult {
  readonly scope: FileTransferClearScope;
  readonly removedCount: number;
  readonly removedOrphanParts: number;
  readonly version: number;
}

export interface FileTransferDownloadFile {
  readonly item: FileTransferItem;
  readonly filePath: string;
  readonly sizeBytes: number;
}

export interface FileTransferTextContentResult {
  readonly id: string;
  readonly name: string;
  readonly textContent: string;
  readonly textSizeBytes: number;
}

export type FileTransferDownloadTicketKind = "dropbox" | "host-fs";

export type FileTransferDownloadTicketTarget =
  | { readonly kind: "dropbox"; readonly itemId: string }
  | { readonly kind: "host-fs"; readonly path: string };

export interface FileTransferDownloadTicketResult {
  readonly ticket: string;
  readonly kind: FileTransferDownloadTicketKind;
  readonly expiresAt: string;
  readonly expiresInMs: number;
  readonly maxUses: number;
}

export interface FileTransferRevealResult {
  readonly localPath: string;
}

export interface FileTransferChangeEvent {
  readonly version: number;
  readonly reason: "upload" | "text" | "delete" | "clear" | "expire";
  readonly itemId?: string | undefined;
}

export interface FileTransferWaitResult {
  readonly changed: boolean;
  readonly version: number;
}

export interface FileTransferRuntimeOptions {
  readonly maxFileBytes?: number | undefined;
  readonly maxTextBytes?: number | undefined;
  readonly inlineTextMaxBytes?: number | undefined;
  readonly downloadTicketTtlMs?: number | undefined;
  readonly downloadTicketMaxUses?: number | undefined;
  readonly retentionMs?: number | undefined;
  readonly cleanupInterval?: Duration.Input | undefined;
  readonly enableBackgroundCleanup?: boolean | undefined;
  readonly renameImpl?: ((oldPath: string, newPath: string) => Promise<void>) | undefined;
  readonly renameRetryDelaysMs?: ReadonlyArray<number> | undefined;
  readonly revealFileImpl?:
    | ((
        filePath: string,
        platform: NodeJS.Platform,
      ) => Effect.Effect<void, FileTransferRevealError>)
    | undefined;
}

export class FileTransferValidationError extends Schema.TaggedError<FileTransferValidationError>()(
  "FileTransferValidationError",
  {
    message: Schema.String,
  },
) {}

export class FileTransferTooLargeError extends Schema.TaggedError<FileTransferTooLargeError>()(
  "FileTransferTooLargeError",
  {
    message: Schema.String,
    maxBytes: Schema.Number,
  },
) {}

export class FileTransferNotFoundError extends Schema.TaggedError<FileTransferNotFoundError>()(
  "FileTransferNotFoundError",
  {
    id: Schema.String,
    message: Schema.String,
  },
) {}

export class FileTransferStorageError extends Schema.TaggedError<FileTransferStorageError>()(
  "FileTransferStorageError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    if (this.operation === "index.load")
      return "无法读取文件互传记录，原文件已保留。请检查存储后重启微光。";
    if (this.operation === "delete.file")
      return "有文件无法删除。请检查文件是否被占用或是否有删除权限，再重试。";
    return `文件互传存储操作失败（${this.operation}）。`;
  }
}

export class FileTransferRevealError extends Schema.TaggedError<FileTransferRevealError>()(
  "FileTransferRevealError",
  {
    id: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "无法打开系统文件管理器定位该文件。";
  }
}

export function isValidFileTransferId(id: string): boolean {
  return UUID_V4_PATTERN.test(id);
}

function truncateCodeUnitsSafely(input: string, maxLength: number): string {
  if (input.length <= maxLength) {
    return input;
  }
  let cut = Math.max(0, maxLength);
  if (cut > 0) {
    const code = input.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      cut -= 1;
    }
  }
  return input.slice(0, cut);
}

export function extractSafeFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) {
    return "";
  }
  const candidate = fileName.slice(dotIndex);
  if (!SAFE_EXTENSION_PATTERN.test(candidate)) {
    return "";
  }
  return candidate.toLowerCase();
}

export function sanitizeFileTransferFileName(raw: string | null | undefined): string {
  if (typeof raw !== "string") {
    return FALLBACK_FILE_NAME;
  }
  const strippedControls = raw.toWellFormed().replace(/[\u0000-\u001f\u007f-\u009f]/gu, "");
  const segments = strippedControls.split(/[/\\]+/u).filter((segment) => segment.length > 0);
  const candidate = segments.length > 0 ? segments[segments.length - 1]! : strippedControls;
  const cleaned = candidate.replace(/^\.+/u, "").trim();
  if (cleaned.length === 0) {
    return FALLBACK_FILE_NAME;
  }
  if (cleaned.length <= MAX_FILENAME_LENGTH) {
    return cleaned;
  }
  const ext = extractSafeFileExtension(cleaned);
  if (ext.length > 0 && ext.length < MAX_FILENAME_LENGTH) {
    const stemLimit = MAX_FILENAME_LENGTH - ext.length;
    const truncatedStem = truncateCodeUnitsSafely(
      cleaned.slice(0, cleaned.length - ext.length),
      stemLimit,
    ).trimEnd();
    return truncatedStem.length > 0 ? `${truncatedStem}${ext}` : FALLBACK_FILE_NAME;
  }
  const truncated = truncateCodeUnitsSafely(cleaned, MAX_FILENAME_LENGTH).trim();
  return truncated.length > 0 ? truncated : FALLBACK_FILE_NAME;
}

function normalizeSourceClient(raw: string | null | undefined): {
  readonly sourceClient: FileTransferSourceClient;
  readonly sourceLabel: FileTransferSourceLabel;
} {
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (
      normalized === "windows-desktop" ||
      normalized === "web" ||
      normalized === "ios" ||
      normalized === "android" ||
      normalized === "desktop" ||
      normalized === "unknown"
    ) {
      return {
        sourceClient: normalized,
        sourceLabel: SOURCE_LABEL_BY_CLIENT[normalized],
      };
    }
  }
  return {
    sourceClient: "unknown",
    sourceLabel: SOURCE_LABEL_BY_CLIENT.unknown,
  };
}

function normalizeMimeToken(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const base = raw.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!MIME_TYPE_TOKEN_PATTERN.test(base)) {
    return null;
  }
  if (base === "image/jpg") {
    return "image/jpeg";
  }
  return base;
}

export function resolveFileMimeAndPreviewability(
  sanitizedName: string,
  claimedMimeType: string | null | undefined,
): { readonly mimeType: string; readonly isImage: boolean } {
  const ext = extractSafeFileExtension(sanitizedName);
  const rawExt = NodePath.extname(sanitizedName).toLowerCase();
  const normalizedClaim = normalizeMimeToken(claimedMimeType);
  const inferredFromExt = Option.getOrUndefined(Mime.getType(sanitizedName))?.toLowerCase();

  const isSvgOrMarkup =
    rawExt === ".svg" ||
    rawExt === ".svgz" ||
    rawExt === ".html" ||
    rawExt === ".htm" ||
    rawExt === ".xml" ||
    normalizedClaim === "image/svg+xml" ||
    normalizedClaim === "text/html" ||
    (normalizedClaim !== null && /(?:\/xml(?:$|-)|\+xml$)/i.test(normalizedClaim));

  if (isSvgOrMarkup) {
    return {
      mimeType: normalizedClaim ?? inferredFromExt ?? "application/octet-stream",
      isImage: false,
    };
  }

  if (rawExt.length > 0) {
    if (SAFE_RASTER_EXTENSIONS.has(ext)) {
      const extMime = SAFE_RASTER_MIME_BY_EXTENSION[ext]!;
      const claimAllowsImage =
        normalizedClaim === null ||
        normalizedClaim === "application/octet-stream" ||
        SAFE_RASTER_MIME_TYPES.has(normalizedClaim);
      if (claimAllowsImage) {
        return {
          mimeType:
            normalizedClaim !== null && SAFE_RASTER_MIME_TYPES.has(normalizedClaim)
              ? normalizedClaim
              : extMime,
          isImage: true,
        };
      }
      return {
        mimeType: normalizedClaim,
        isImage: false,
      };
    }
    return {
      mimeType:
        normalizedClaim === null || normalizedClaim === "application/octet-stream"
          ? (inferredFromExt ?? "application/octet-stream")
          : normalizedClaim,
      isImage: false,
    };
  }

  if (normalizedClaim !== null && SAFE_RASTER_MIME_TYPES.has(normalizedClaim)) {
    return {
      mimeType: normalizedClaim,
      isImage: true,
    };
  }

  return {
    mimeType:
      normalizedClaim === null || normalizedClaim === "application/octet-stream"
        ? (inferredFromExt ?? "application/octet-stream")
        : normalizedClaim,
    isImage: false,
  };
}

function formatByteLimitLabel(maxBytes: number): string {
  const mb = maxBytes / (1024 * 1024);
  if (mb >= 1 && Number.isInteger(mb)) {
    return `${mb} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${maxBytes} 字节`;
}

function buildTextPreview(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_TEXT_PREVIEW_LENGTH) {
    return trimmed;
  }
  const head = truncateCodeUnitsSafely(trimmed, MAX_TEXT_PREVIEW_LENGTH - 1).trimEnd();
  return `${head}…`;
}

function buildTextItemName(text: string, title: string | undefined): string {
  const cleanTitle =
    typeof title === "string"
      ? title
          .toWellFormed()
          .replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ")
          .replace(/\s+/gu, " ")
          .trim()
      : "";
  if (cleanTitle.length > 0) {
    if (cleanTitle.length <= MAX_FILENAME_LENGTH) {
      return cleanTitle;
    }
    return `${truncateCodeUnitsSafely(cleanTitle, MAX_FILENAME_LENGTH - 1).trimEnd()}…`;
  }
  const firstNonEmptyLine =
    text
      .toWellFormed()
      .split(/\r?\n/u)
      .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").trim())
      .find((line) => line.length > 0) ?? "";
  if (firstNonEmptyLine.length === 0) {
    return FALLBACK_TEXT_NAME;
  }
  if (firstNonEmptyLine.length <= MAX_TEXT_TITLE_LENGTH) {
    return firstNonEmptyLine;
  }
  return `${truncateCodeUnitsSafely(firstNonEmptyLine, MAX_TEXT_TITLE_LENGTH - 1).trimEnd()}…`;
}

export function clampFileTransferWaitTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return FILE_TRANSFER_WAIT_DEFAULT_MS;
  }
  return Math.max(
    FILE_TRANSFER_WAIT_MIN_MS,
    Math.min(FILE_TRANSFER_WAIT_MAX_MS, Math.trunc(timeoutMs)),
  );
}

function toPublicItem(record: StoredFileTransferItem): FileTransferItem {
  if (record.kind === "text") {
    const textSizeBytes = record.textSizeBytes ?? record.sizeBytes;
    return {
      id: record.id,
      kind: "text",
      name: record.name,
      mimeType: record.mimeType,
      sizeBytes: textSizeBytes,
      ...(record.storedTextFileName === undefined ? { textContent: record.textContent ?? "" } : {}),
      textPreview: record.textPreview ?? "",
      textSizeBytes,
      hasFullText: true,
      isImage: false,
      sourceClient: record.sourceClient,
      sourceLabel: record.sourceLabel,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    };
  }
  return {
    id: record.id,
    kind: "file",
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    isImage: record.isImage,
    sourceClient: record.sourceClient,
    sourceLabel: record.sourceLabel,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

function toPersistedIndex(
  version: number,
  items: ReadonlyArray<StoredFileTransferItem>,
): PersistedIndexPayload {
  return {
    version,
    items: items.map((record) =>
      record.kind === "text"
        ? {
            id: record.id,
            kind: "text",
            name: record.name,
            ...(record.storedTextFileName === undefined
              ? { textContent: record.textContent ?? "" }
              : { storedTextFileName: record.storedTextFileName }),
            mimeType: record.mimeType,
            sizeBytes: record.textSizeBytes ?? record.sizeBytes,
            textPreview: record.textPreview ?? "",
            textSizeBytes: record.textSizeBytes ?? record.sizeBytes,
            hasFullText: true,
            isImage: false,
            sourceClient: record.sourceClient,
            sourceLabel: record.sourceLabel,
            createdAt: record.createdAt,
            expiresAt: record.expiresAt,
          }
        : {
            id: record.id,
            kind: "file",
            name: record.name,
            ...(record.storedFileName === undefined
              ? {}
              : { storedFileName: record.storedFileName }),
            mimeType: record.mimeType,
            sizeBytes: record.sizeBytes,
            isImage: record.isImage,
            sourceClient: record.sourceClient,
            sourceLabel: record.sourceLabel,
            createdAt: record.createdAt,
            expiresAt: record.expiresAt,
          },
    ),
  };
}

function resolveContainedFilePath(filesDirResolved: string, storedFileName: string): string | null {
  if (!STORED_FILE_NAME_PATTERN.test(storedFileName)) {
    return null;
  }
  const filesDirPrefix = filesDirResolved.endsWith(NodePath.sep)
    ? filesDirResolved
    : `${filesDirResolved}${NodePath.sep}`;
  const candidate = NodePath.resolve(filesDirResolved, storedFileName);
  if (!candidate.startsWith(filesDirPrefix)) {
    return null;
  }
  return candidate;
}

export const UPLOAD_RENAME_RETRY_DELAYS_MS: ReadonlyArray<number> = [50, 100, 200, 400];

function isWindowsRenamePermissionError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "EPERM" || code === "EACCES";
}

function isTransientUploadRenameError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

const renameUploadedPartWithRetry = Effect.fn("FileTransferService.renameUploadedPart")(function* (
  partPath: string,
  targetPath: string,
  renameImpl: (oldPath: string, newPath: string) => Promise<void>,
  retryDelaysMs: ReadonlyArray<number>,
) {
  let attempt = 0;
  while (true) {
    const outcome = yield* Effect.tryPromise({
      try: () => renameImpl(partPath, targetPath),
      catch: (cause) => new FileTransferStorageError({ operation: "upload.rename", cause }),
    }).pipe(Effect.result);
    if (outcome._tag === "Success") {
      return;
    }
    const error = outcome.failure;
    const delayMs = retryDelaysMs[attempt];
    if (!isTransientUploadRenameError(error.cause) || delayMs === undefined) {
      return yield* error;
    }
    attempt += 1;
    yield* Effect.sleep(Duration.millis(delayMs));
  }
});

async function writeJsonAtomically(filePath: string, payload: unknown): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await NodeFSP.writeFile(tempPath, serialized, { encoding: "utf8", flag: "wx" });
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function writeTextFileAtomically(filePath: string, text: string): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  await NodeFSP.writeFile(tempPath, text, "utf8");
  try {
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    if (isWindowsRenamePermissionError(error)) {
      await NodeFSP.writeFile(filePath, text, "utf8");
      return;
    }
    throw error;
  }
}

async function loadStoredIndex(
  indexPath: string,
  filesDirResolved: string,
  retentionMs: number,
  inlineTextMaxBytes: number,
): Promise<{
  readonly version: number;
  readonly items: StoredFileTransferItem[];
  readonly migrated: boolean;
}> {
  let raw: string;
  try {
    raw = await NodeFSP.readFile(indexPath, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    // A dangling link still occupies the index path and must be preserved.
    try {
      await NodeFSP.lstat(indexPath);
    } catch (statError) {
      if (!isMissingFile(statError)) throw statError;
      return { version: 0, items: [], migrated: false };
    }
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Invalid file transfer index.");
  }
  const { version, items: rawItems } = parsed as Record<string, unknown>;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 0 ||
    !Array.isArray(rawItems)
  ) {
    throw new Error("Invalid file transfer index version or items.");
  }
  const seenIds = new Set<string>();
  const items: StoredFileTransferItem[] = [];

  for (const candidate of rawItems) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const record = candidate as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    if (!isValidFileTransferId(id) || seenIds.has(id)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const kind = record.kind === "file" || record.kind === "text" ? record.kind : null;
    if (kind === null) {
      throw new Error("Invalid item in file transfer index.");
    }
    const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
    const createdAtMs = Date.parse(createdAt);
    if (!Number.isFinite(createdAtMs)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const expiresAtRaw = typeof record.expiresAt === "string" ? record.expiresAt : "";
    const parsedExpiresAtMs = Date.parse(expiresAtRaw);
    const expiresAtMs = Number.isFinite(parsedExpiresAtMs)
      ? parsedExpiresAtMs
      : createdAtMs + retentionMs;
    const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs));
    const { sourceClient, sourceLabel } = normalizeSourceClient(
      typeof record.sourceClient === "string" ? record.sourceClient : undefined,
    );

    if (kind === "file") {
      const storedFileName = typeof record.storedFileName === "string" ? record.storedFileName : "";
      if (resolveContainedFilePath(filesDirResolved, storedFileName) === null) {
        throw new Error("Invalid file name in file transfer index.");
      }
      const name = sanitizeFileTransferFileName(
        typeof record.name === "string" ? record.name : undefined,
      );
      const { mimeType, isImage } = resolveFileMimeAndPreviewability(
        name,
        typeof record.mimeType === "string" ? record.mimeType : undefined,
      );
      const sizeBytes =
        typeof record.sizeBytes === "number" &&
        Number.isFinite(record.sizeBytes) &&
        record.sizeBytes >= 0
          ? Math.trunc(record.sizeBytes)
          : 0;
      seenIds.add(id);
      items.push({
        id,
        kind: "file",
        name,
        storedFileName,
        mimeType,
        sizeBytes,
        isImage,
        sourceClient,
        sourceLabel: typeof record.sourceLabel === "string" ? record.sourceLabel : sourceLabel,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
        expiresAt,
        createdAtMs,
        expiresAtMs,
      });
    } else {
      const storedTextFileName =
        typeof record.storedTextFileName === "string" ? record.storedTextFileName : "";
      if (storedTextFileName.length > 0) {
        if (resolveContainedFilePath(filesDirResolved, storedTextFileName) === null) {
          throw new Error("Invalid text file name in file transfer index.");
        }
        const textPreview = typeof record.textPreview === "string" ? record.textPreview : "";
        const rawSize =
          typeof record.textSizeBytes === "number" &&
          Number.isFinite(record.textSizeBytes) &&
          record.textSizeBytes >= 0
            ? Math.trunc(record.textSizeBytes)
            : typeof record.sizeBytes === "number" &&
                Number.isFinite(record.sizeBytes) &&
                record.sizeBytes >= 0
              ? Math.trunc(record.sizeBytes)
              : Buffer.byteLength(textPreview, "utf8");
        const name =
          typeof record.name === "string" && record.name.trim().length > 0
            ? buildTextItemName(textPreview, record.name)
            : buildTextItemName(textPreview, undefined);
        seenIds.add(id);
        items.push({
          id,
          kind: "text",
          name,
          storedTextFileName,
          mimeType: "text/plain; charset=utf-8",
          sizeBytes: rawSize,
          textPreview,
          textSizeBytes: rawSize,
          hasFullText: true,
          isImage: false,
          sourceClient,
          sourceLabel,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
          expiresAt,
          createdAtMs,
          expiresAtMs,
        });
        continue;
      }

      const textContent = typeof record.textContent === "string" ? record.textContent : "";
      if (textContent.trim().length === 0) {
        throw new Error("Missing text in file transfer index.");
      }
      const name =
        typeof record.name === "string" && record.name.trim().length > 0
          ? buildTextItemName(textContent, record.name)
          : buildTextItemName(textContent, undefined);
      const sizeBytes = Buffer.byteLength(textContent, "utf8");
      const textPreview = buildTextPreview(textContent);
      seenIds.add(id);

      items.push({
        id,
        kind: "text",
        name,
        mimeType: "text/plain; charset=utf-8",
        sizeBytes,
        textContent,
        textPreview,
        textSizeBytes: sizeBytes,
        hasFullText: true,
        isImage: false,
        sourceClient,
        sourceLabel,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
        expiresAt,
        createdAtMs,
        expiresAtMs,
      });
    }
  }

  let migrated = false;
  for (const [index, item] of items.entries()) {
    if (
      item.kind !== "text" ||
      item.textContent === undefined ||
      item.sizeBytes <= inlineTextMaxBytes
    )
      continue;
    const splitName = `${item.id}.txt`;
    const splitPath = resolveContainedFilePath(filesDirResolved, splitName);
    if (splitPath === null) continue;
    try {
      await writeTextFileAtomically(splitPath, item.textContent);
      items[index] = { ...item, textContent: undefined, storedTextFileName: splitName };
      migrated = true;
    } catch {
      // Keep inline when disk migration is unavailable.
    }
  }
  items.sort((left, right) => right.createdAtMs - left.createdAtMs);
  return { version, items, migrated };
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function writeChunkWithBackpressure(
  writeStream: NodeFS.WriteStream,
  chunk: Uint8Array,
): Effect.Effect<void, FileTransferStorageError> {
  return Effect.callback<void, FileTransferStorageError>((resume) => {
    if (writeStream.destroyed || writeStream.errored) {
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: writeStream.errored ?? new Error("Write stream closed unexpectedly."),
          }),
        ),
      );
      return;
    }

    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("drain", onDrain);
      writeStream.off("close", onClose);
    };
    const onError = (error: Error) => {
      cleanup();
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: error,
          }),
        ),
      );
    };
    const onDrain = () => {
      cleanup();
      resume(Effect.void);
    };
    const onClose = () => {
      cleanup();
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: new Error("Write stream closed before draining."),
          }),
        ),
      );
    };

    writeStream.once("error", onError);
    const canContinue = writeStream.write(chunk);
    if (canContinue) {
      cleanup();
      resume(Effect.void);
      return;
    }
    writeStream.once("drain", onDrain);
    writeStream.once("close", onClose);
    return Effect.sync(cleanup);
  });
}

function finishWriteStream(
  writeStream: NodeFS.WriteStream,
): Effect.Effect<void, FileTransferStorageError> {
  return Effect.callback<void, FileTransferStorageError>((resume) => {
    if (writeStream.errored) {
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: writeStream.errored,
          }),
        ),
      );
      return;
    }
    if (writeStream.closed) {
      resume(Effect.void);
      return;
    }
    let finished = writeStream.writableFinished;
    let settled = false;
    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("finish", onFinish);
      writeStream.off("close", onClose);
    };
    const done = (effect: Effect.Effect<void, FileTransferStorageError>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resume(effect);
    };
    const onError = (error: Error) => {
      done(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: error,
          }),
        ),
      );
    };
    const onFinish = () => {
      finished = true;
      if (writeStream.closed) {
        done(Effect.void);
      }
    };
    // Wait for close after finish so Windows releases the file handle before rename.
    const onClose = () => {
      if (finished || writeStream.writableFinished) {
        done(Effect.void);
        return;
      }
      done(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: new Error("Write stream closed before flushing."),
          }),
        ),
      );
    };
    writeStream.once("error", onError);
    writeStream.once("finish", onFinish);
    writeStream.once("close", onClose);
    writeStream.end();
    return Effect.sync(cleanup);
  });
}

function closeWriteStreamSafely(writeStream: NodeFS.WriteStream): Promise<void> {
  if (writeStream.closed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const finish = () => {
      writeStream.off("close", finish);
      writeStream.off("error", finish);
      resolve();
    };
    writeStream.once("close", finish);
    writeStream.once("error", finish);
    writeStream.destroy();
  });
}

function launchSystemFileManager(
  filePath: string,
  platform: NodeJS.Platform,
): Effect.Effect<void, Error> {
  if (platform === "win32") {
    const normalizedPath = filePath.replaceAll("/", "\\");
    return awaitDetachedSpawn(() =>
      NodeChildProcess.spawn("explorer.exe", [`/select,"${normalizedPath}"`], {
        detached: true,
        stdio: "ignore",
        windowsVerbatimArguments: true,
      }),
    );
  }
  if (platform === "darwin") {
    return awaitDetachedSpawn(() =>
      NodeChildProcess.spawn("open", ["-R", filePath], {
        detached: true,
        stdio: "ignore",
      }),
    );
  }
  return awaitDetachedSpawn(() =>
    NodeChildProcess.spawn("xdg-open", [NodePath.dirname(filePath)], {
      detached: true,
      stdio: "ignore",
    }),
  );
}

export const MAX_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;
const uploadTtlMs = 6 * 60 * 60 * 1000;
export const UploadInit = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/\S/u), Schema.isMaxLength(255)),
  sizeBytes: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: FILE_TRANSFER_MAX_FILE_BYTES }),
  ),
  mimeType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  sourceClient: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  sourceLabel: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  chunkSize: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_UPLOAD_CHUNK_BYTES })),
  ),
});
const UploadManifest = Schema.Struct({
  ...UploadInit.fields,
  chunkSize: Schema.Int,
  expiresAt: Schema.String,
});
const decodeManifestJson = Schema.decodeEffect(Schema.fromJsonString(UploadManifest));
const isUploadInit = Schema.is(UploadInit);
type UploadProgress = {
  readonly uploadId: string;
  readonly chunkSize: number;
  readonly sizeBytes: number;
  readonly uploadedBytes: number;
  readonly expiresAt: string;
  readonly complete: boolean;
};
type UploadError =
  | FileTransferValidationError
  | FileTransferNotFoundError
  | FileTransferStorageError
  | FileTransferTooLargeError;

export class FileTransferService extends Context.Service<
  FileTransferService,
  {
    readonly initUpload: (
      input: typeof UploadInit.Type,
    ) => Effect.Effect<UploadProgress, UploadError>;
    readonly readUpload: (id: string) => Effect.Effect<UploadProgress, UploadError>;
    readonly writeChunk: (
      id: string,
      offset: number,
      bytes: Uint8Array,
    ) => Effect.Effect<UploadProgress, UploadError>;
    readonly completeUpload: (id: string) => Effect.Effect<FileTransferMutationResult, UploadError>;
    readonly cancelUpload: (id: string) => Effect.Effect<void, UploadError>;
    readonly maxFileBytes: number;
    readonly maxTextBytes: number;
    readonly getVersion: Effect.Effect<number, FileTransferStorageError>;
    readonly getVersionSync: () => number;
    readonly listItems: Effect.Effect<FileTransferListResult, FileTransferStorageError>;
    readonly uploadFileStream: <E>(input: {
      readonly name?: string | undefined;
      readonly mimeType?: string | undefined;
      readonly sourceClient?: string | undefined;
      readonly expectedBytes?: number | undefined;
      readonly stream: Stream.Stream<Uint8Array, E>;
    }) => Effect.Effect<
      FileTransferMutationResult,
      FileTransferTooLargeError | FileTransferStorageError
    >;
    readonly createTextItem: (input: {
      readonly text: string;
      readonly title?: string | undefined;
      readonly sourceClient?: string | undefined;
    }) => Effect.Effect<
      FileTransferMutationResult,
      FileTransferValidationError | FileTransferTooLargeError | FileTransferStorageError
    >;
    readonly getTextContent: (
      id: string,
    ) => Effect.Effect<
      FileTransferTextContentResult,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly issueDownloadTicket: (
      target: FileTransferDownloadTicketTarget,
    ) => Effect.Effect<FileTransferDownloadTicketResult>;
    readonly consumeDownloadTicket: (input: {
      readonly token: string;
      readonly kind: FileTransferDownloadTicketKind;
      readonly target: string;
      readonly consume: boolean;
    }) => Effect.Effect<boolean>;
    readonly resolveDownloadFile: (
      id: string,
    ) => Effect.Effect<
      FileTransferDownloadFile,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly deleteItem: (
      id: string,
    ) => Effect.Effect<
      FileTransferDeleteResult,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly clearItems: (
      scope: FileTransferClearScope,
    ) => Effect.Effect<FileTransferClearResult, FileTransferStorageError>;
    readonly revealItem: (
      id: string,
    ) => Effect.Effect<
      FileTransferRevealResult,
      | FileTransferValidationError
      | FileTransferNotFoundError
      | FileTransferRevealError
      | FileTransferStorageError
    >;
    readonly subscribe: (listener: (event: FileTransferChangeEvent) => void) => () => void;
    readonly waitForChange: (
      sinceVersion: number,
      timeoutMs?: number,
    ) => Effect.Effect<FileTransferWaitResult, FileTransferStorageError>;
  }
>()("t3/custom/fileTransferService") {}

export const makeFileTransferServiceForDir = Effect.fn("FileTransferService.makeForDir")(function* (
  stateDir: string,
  options: FileTransferRuntimeOptions = {},
) {
  const maxFileBytes = Math.max(
    1,
    Math.trunc(options.maxFileBytes ?? FILE_TRANSFER_MAX_FILE_BYTES),
  );
  const maxTextBytes = Math.max(
    1,
    Math.trunc(options.maxTextBytes ?? FILE_TRANSFER_MAX_TEXT_BYTES),
  );
  const inlineTextMaxBytes = Math.max(
    64,
    Math.trunc(options.inlineTextMaxBytes ?? FILE_TRANSFER_INLINE_TEXT_MAX_BYTES),
  );
  const downloadTicketTtlMs = Math.max(
    1_000,
    Math.trunc(options.downloadTicketTtlMs ?? FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS),
  );
  const downloadTicketMaxUses = Math.max(
    1,
    Math.trunc(options.downloadTicketMaxUses ?? FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES),
  );
  const retentionMs = Math.max(1, Math.trunc(options.retentionMs ?? FILE_TRANSFER_RETENTION_MS));
  const retentionDays = Math.max(1, Math.round(retentionMs / (24 * 60 * 60 * 1000)));
  const cleanupInterval = options.cleanupInterval ?? DEFAULT_CLEANUP_INTERVAL;
  const renameImpl = options.renameImpl ?? NodeFSP.rename;
  const renameRetryDelaysMs = options.renameRetryDelaysMs ?? UPLOAD_RENAME_RETRY_DELAYS_MS;
  const platform = yield* HostProcess.Platform;

  const baseDir = NodePath.resolve(stateDir, "file-transfer");
  const filesDirResolved = NodePath.resolve(baseDir, "files");
  const indexPath = NodePath.join(baseDir, "index.json");

  const loaded = yield* Effect.tryPromise({
    try: () => loadStoredIndex(indexPath, filesDirResolved, retentionMs, inlineTextMaxBytes),
    catch: (cause) => new FileTransferStorageError({ operation: "index.load", cause }),
  }).pipe(
    Effect.tapError((error) => Effect.logError(error.message, { cause: error.cause })),
    Effect.result,
  );
  const requireIndex: Effect.Effect<void, FileTransferStorageError> =
    loaded._tag === "Failure" ? Effect.fail(loaded.failure) : Effect.void;
  let currentVersion = loaded._tag === "Success" ? loaded.success.version : 0;
  let currentItems: StoredFileTransferItem[] =
    loaded._tag === "Success" ? loaded.success.items : [];

  const stateLock = yield* Semaphore.make(1);
  const activePartFiles = new Set<string>();
  const listeners = new Set<(event: FileTransferChangeEvent) => void>();
  const downloadTickets = new Map<
    string,
    {
      readonly kind: FileTransferDownloadTicketKind;
      readonly targetKey: string;
      readonly expiresAtMs: number;
      remainingUses: number;
    }
  >();

  const hashDownloadTicket = (token: string): string =>
    NodeCrypto.createHash("sha256").update(token, "utf8").digest("hex");

  const normalizeTicketTargetKey = (kind: FileTransferDownloadTicketKind, target: string): string =>
    kind === "host-fs" && platform === "win32" ? target.toLowerCase() : target;

  const pruneExpiredDownloadTickets = (nowMs: number) => {
    for (const [key, entry] of downloadTickets) {
      if (entry.expiresAtMs <= nowMs || entry.remainingUses <= 0) {
        downloadTickets.delete(key);
      }
    }
  };

  const revokeDropboxTickets = (itemIds?: ReadonlySet<string>) => {
    for (const [key, entry] of downloadTickets) {
      if (entry.kind !== "dropbox") continue;
      if (itemIds === undefined || itemIds.has(entry.targetKey)) {
        downloadTickets.delete(key);
      }
    }
  };

  const broadcastChange = (event: FileTransferChangeEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures so other subscribers still receive updates.
      }
    }
  };

  const subscribe: FileTransferService["Service"]["subscribe"] = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const removeItemBackingFile = async (item: StoredFileTransferItem): Promise<void> => {
    const name = item.kind === "file" ? item.storedFileName : item.storedTextFileName;
    if (!name) return;
    const resolved = resolveContainedFilePath(filesDirResolved, name);
    if (resolved === null) throw new Error("Invalid backing file path.");
    await NodeFSP.rm(resolved, { force: true });
  };

  const uploadsDir = NodePath.join(baseDir, "uploads");
  const uploadIo = <A>(operation: string, task: () => Promise<A>) =>
    Effect.tryPromise({
      try: task,
      catch: (cause) => new FileTransferStorageError({ operation, cause }),
    });
  const uploadPaths = (uploadId: string) => {
    const dir = NodePath.join(uploadsDir, uploadId);
    return {
      dir,
      manifest: NodePath.join(dir, "manifest.json"),
      part: NodePath.join(dir, "data.part"),
    };
  };
  const checkedPaths = Effect.fn("FileTransferService.uploadPaths")(function* (id: string) {
    if (!isValidFileTransferId(id))
      return yield* new FileTransferValidationError({ message: "上传编号无效。" });
    return uploadPaths(id);
  });
  const readManifest = Effect.fn("FileTransferService.readUploadManifest")(function* (id: string) {
    const paths = yield* checkedPaths(id);
    const raw = yield* uploadIo("upload.manifest", () =>
      NodeFSP.readFile(paths.manifest, "utf8"),
    ).pipe(
      Effect.catchIf(
        (e) => isMissingFile(e.cause),
        () => Effect.fail(new FileTransferNotFoundError({ id, message: "上传已取消或过期。" })),
      ),
    );
    const manifest = yield* decodeManifestJson(raw).pipe(
      Effect.mapError(
        (cause) => new FileTransferStorageError({ operation: "upload.manifest", cause }),
      ),
    );
    const name = sanitizeFileTransferFileName(manifest.name);
    const storedFileName = id + extractSafeFileExtension(name);
    const target = NodePath.join(filesDirResolved, storedFileName);
    return { ...paths, manifest, name, storedFileName, target };
  });
  const sweepUploads = Effect.fn("FileTransferService.sweepUploads")(function* (now: number) {
    const dirs = yield* uploadIo("upload.list", async () => {
      try {
        return await NodeFSP.readdir(uploadsDir, { withFileTypes: true });
      } catch (cause) {
        if (isMissingFile(cause)) return [];
        throw cause;
      }
    });
    for (const entry of dirs) {
      if (!entry.isDirectory() || !isValidFileTransferId(entry.name)) continue;
      const row = yield* readManifest(entry.name).pipe(Effect.result);
      if (row._tag === "Success" && Date.parse(row.success.manifest.expiresAt) > now) continue;
      if (row._tag === "Failure" && row.failure._tag !== "FileTransferNotFoundError")
        return yield* new FileTransferStorageError({
          operation: "upload.cleanup",
          cause: row.failure,
        });
      yield* uploadIo("upload.cleanup", async () => {
        if (row._tag === "Success" && !currentItems.some((item) => item.id === entry.name)) {
          await NodeFSP.rm(row.success.target, { force: true });
        }
        await NodeFSP.rm(uploadPaths(entry.name).dir, { recursive: true, force: true });
      });
    }
  });
  const sweepOrphanPartFiles = Effect.fn("FileTransferService.sweepOrphanParts")(() =>
    Effect.tryPromise({
      try: async () => {
        let entries: NodeFS.Dirent[];
        try {
          entries = await NodeFSP.readdir(filesDirResolved, { withFileTypes: true });
        } catch (error) {
          if (isMissingFile(error)) return 0;
          throw error;
        }
        let removed = 0;
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith(".part") || activePartFiles.has(entry.name))
            continue;
          await NodeFSP.rm(NodePath.join(filesDirResolved, entry.name), { force: true });
          removed += 1;
        }
        return removed;
      },
      catch: (cause) => new FileTransferStorageError({ operation: "delete.file", cause }),
    }),
  );

  const persistCurrentIndex = Effect.fn("FileTransferService.persistIndex")(function* (
    operation: string,
  ) {
    const payload = toPersistedIndex(currentVersion, currentItems);
    yield* Effect.tryPromise({
      try: () => writeJsonAtomically(indexPath, payload),
      catch: (cause) => new FileTransferStorageError({ operation, cause }),
    });
  });

  const removeItemsUnlocked = Effect.fn("FileTransferService.removeItems")(function* (
    items: readonly StoredFileTransferItem[],
    reason: "delete" | "clear" | "expire",
  ) {
    const removed = new Set<string>();
    let failure: FileTransferStorageError | undefined;
    for (const item of items) {
      const result = yield* Effect.tryPromise({
        try: () => removeItemBackingFile(item),
        catch: (cause) => new FileTransferStorageError({ operation: "delete.file", cause }),
      }).pipe(Effect.result);
      if (result._tag === "Success") removed.add(item.id);
      else failure ??= result.failure;
    }
    if (removed.size > 0) {
      const previousItems = currentItems;
      const previousVersion = currentVersion;
      currentItems = currentItems.filter((entry) => !removed.has(entry.id));
      currentVersion += 1;
      yield* persistCurrentIndex(`${reason}.persist`).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            currentItems = previousItems;
            currentVersion = previousVersion;
          }),
        ),
      );
      revokeDropboxTickets(removed);
      broadcastChange({
        version: currentVersion,
        reason,
        ...(reason === "delete" ? { itemId: items[0]?.id } : {}),
      });
    }
    if (failure !== undefined) return yield* failure;
    return removed.size;
  }, Effect.uninterruptible);

  const pruneExpiredItemsUnlocked = Effect.fn("FileTransferService.pruneExpired")(function* (
    sweepParts: boolean,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    pruneExpiredDownloadTickets(nowMs);
    const removedCount = yield* removeItemsUnlocked(
      currentItems.filter((item) => item.expiresAtMs <= nowMs),
      "expire",
    );
    if (sweepParts) yield* sweepUploads(nowMs);
    const removedOrphanParts = sweepParts ? yield* sweepOrphanPartFiles() : 0;
    return { removedCount, removedOrphanParts };
  });

  const runCleanup = (sweepParts: boolean) =>
    stateLock
      .withPermits(1)(pruneExpiredItemsUnlocked(sweepParts))
      .pipe(Effect.catch((error) => Effect.logWarning(error.message)));

  if (loaded._tag === "Success" && loaded.success.migrated) {
    yield* persistCurrentIndex("migrate.persist").pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to persist migrated file-transfer index.", { cause }),
      ),
    );
  }

  // Sweep expired items and leftover .part files immediately on startup.
  if (loaded._tag === "Success") yield* runCleanup(true);

  if (loaded._tag === "Success" && options.enableBackgroundCleanup !== false) {
    yield* Effect.sleep(cleanupInterval).pipe(
      Effect.andThen(
        runCleanup(true).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Periodic file-transfer cleanup failed.", { cause }),
          ),
        ),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  }

  const getVersion: FileTransferService["Service"]["getVersion"] = requireIndex.pipe(
    Effect.map(() => currentVersion),
  );
  const getVersionSync: FileTransferService["Service"]["getVersionSync"] = () => currentVersion;

  const listItems: FileTransferService["Service"]["listItems"] = Effect.gen(function* () {
    yield* requireIndex;
    yield* runCleanup(false);
    const sorted = currentItems
      .toSorted((left, right) => right.createdAtMs - left.createdAtMs)
      .map(toPublicItem);
    return {
      version: currentVersion,
      retentionDays,
      maxFileBytes,
      items: sorted,
    };
  }).pipe(Effect.withSpan("FileTransferService.listItems"));

  const registerFile = Effect.fn("FileTransferService.registerFile")(function* (
    id: string,
    storedFileName: string,
    sanitizedName: string,
    sizeBytes: number,
    input: {
      readonly mimeType?: string | undefined;
      readonly sourceClient?: string | undefined;
      readonly sourceLabel?: string | undefined;
    },
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const expiresAtMs = nowMs + retentionMs;
    const record: StoredFileTransferItem = {
      id,
      kind: "file",
      name: sanitizedName,
      storedFileName,
      sizeBytes,
      ...resolveFileMimeAndPreviewability(sanitizedName, input.mimeType),
      ...normalizeSourceClient(input.sourceClient),
      ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
      createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
      createdAtMs: nowMs,
      expiresAtMs,
    };
    const previousItems = currentItems;
    const previousVersion = currentVersion;
    currentItems = [record, ...currentItems];
    currentVersion += 1;

    yield* persistCurrentIndex("upload.persist").pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          currentItems = previousItems;
          currentVersion = previousVersion;
        }),
      ),
    );

    broadcastChange({ version: currentVersion, reason: "upload", itemId: id });
    return {
      version: currentVersion,
      item: toPublicItem(record),
    };
  }, Effect.uninterruptible);

  const uploadFileStream: FileTransferService["Service"]["uploadFileStream"] = Effect.fn(
    "FileTransferService.uploadFileStream",
  )(function* <E>(input: {
    readonly name?: string | undefined;
    readonly mimeType?: string | undefined;
    readonly sourceClient?: string | undefined;
    readonly expectedBytes?: number | undefined;
    readonly stream: Stream.Stream<Uint8Array, E>;
  }) {
    yield* requireIndex;
    if (
      typeof input.expectedBytes === "number" &&
      Number.isFinite(input.expectedBytes) &&
      input.expectedBytes > maxFileBytes
    ) {
      return yield* new FileTransferTooLargeError({
        message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxFileBytes)}）。`,
        maxBytes: maxFileBytes,
      });
    }

    const id = NodeCrypto.randomUUID();
    const sanitizedName = sanitizeFileTransferFileName(input.name);
    const safeExt = extractSafeFileExtension(sanitizedName);

    const storedFileName = `${id}${safeExt}`;
    const targetPath = resolveContainedFilePath(filesDirResolved, storedFileName);
    if (targetPath === null) {
      return yield* new FileTransferStorageError({
        operation: "upload.resolveTarget",
        cause: new Error("Resolved file-transfer target path escaped storage root."),
      });
    }

    const partFileName = `${id}.${NodeCrypto.randomBytes(6).toString("hex")}.part`;
    const partPath = NodePath.resolve(filesDirResolved, partFileName);
    const filesDirPrefix = filesDirResolved.endsWith(NodePath.sep)
      ? filesDirResolved
      : `${filesDirResolved}${NodePath.sep}`;
    if (!partPath.startsWith(filesDirPrefix)) {
      return yield* new FileTransferStorageError({
        operation: "upload.resolvePart",
        cause: new Error("Resolved file-transfer part path escaped storage root."),
      });
    }

    yield* Effect.tryPromise({
      try: () => NodeFSP.mkdir(filesDirResolved, { recursive: true }),
      catch: (cause) => new FileTransferStorageError({ operation: "upload.mkdir", cause }),
    });

    let writtenBytes = 0;
    let promoted = false;
    activePartFiles.add(partFileName);

    const mappedInputStream = Stream.mapError(
      input.stream,
      (cause) => new FileTransferStorageError({ operation: "upload.stream", cause }),
    );

    const streamWrite = Effect.acquireUseRelease(
      Effect.try({
        try: () => {
          const stream = NodeFS.createWriteStream(partPath, {
            flags: "wx",
            highWaterMark: 256 * 1024,
          });
          // Attach an error listener immediately so async open errors never surface as uncaught events.
          stream.on("error", () => undefined);
          return stream;
        },
        catch: (cause) => new FileTransferStorageError({ operation: "upload.openPart", cause }),
      }),
      (writeStream) =>
        Effect.gen(function* () {
          yield* Stream.runForEach(
            mappedInputStream,
            (chunk): Effect.Effect<void, FileTransferTooLargeError | FileTransferStorageError> => {
              if (chunk.byteLength === 0) {
                return Effect.void;
              }
              const nextTotal = writtenBytes + chunk.byteLength;
              if (nextTotal > maxFileBytes) {
                return Effect.fail(
                  new FileTransferTooLargeError({
                    message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxFileBytes)}）。`,
                    maxBytes: maxFileBytes,
                  }),
                );
              }
              writtenBytes = nextTotal;
              return writeChunkWithBackpressure(writeStream, chunk);
            },
          );
          yield* finishWriteStream(writeStream);
          yield* renameUploadedPartWithRetry(partPath, targetPath, renameImpl, renameRetryDelaysMs);
          promoted = true;
        }),
      (writeStream) =>
        Effect.promise(async () => {
          try {
            if (!promoted) {
              await closeWriteStreamSafely(writeStream);
              await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
            }
          } finally {
            activePartFiles.delete(partFileName);
          }
        }),
    );

    yield* streamWrite;

    return yield* stateLock
      .withPermit(registerFile(id, storedFileName, sanitizedName, writtenBytes, input))
      .pipe(
        Effect.tapError(() =>
          uploadIo("upload.rollback", () => NodeFSP.rm(targetPath, { force: true })),
        ),
      );
  });

  const initUpload = Effect.fn("FileTransferService.initUpload")(
    function* (input: typeof UploadInit.Type) {
      yield* requireIndex;
      if (!isUploadInit(input))
        return yield* new FileTransferValidationError({ message: "上传参数无效。" });
      if (input.sizeBytes > maxFileBytes)
        return yield* new FileTransferTooLargeError({
          maxBytes: maxFileBytes,
          message: "文件超过大小上限。",
        });
      const uploadId = NodeCrypto.randomUUID();
      const paths = uploadPaths(uploadId);
      const chunkSize = input.chunkSize ?? 4 * 1024 * 1024;
      const expiresAt = DateTime.formatIso(
        DateTime.makeUnsafe((yield* Clock.currentTimeMillis) + uploadTtlMs),
      );
      yield* uploadIo("upload.init", async () => {
        await NodeFSP.mkdir(uploadsDir, { recursive: true });
        await NodeFSP.mkdir(paths.dir);
        try {
          await NodeFSP.writeFile(paths.part, "", { flag: "wx" });
          await writeJsonAtomically(paths.manifest, { ...input, chunkSize, expiresAt });
        } catch (cause) {
          await NodeFSP.rm(paths.dir, { recursive: true, force: true });
          throw cause;
        }
      });
      return {
        uploadId,
        chunkSize,
        sizeBytes: input.sizeBytes,
        uploadedBytes: 0,
        complete: input.sizeBytes === 0,
        expiresAt,
      };
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
  const openUpload = Effect.fn("FileTransferService.openUpload")(function* (uploadId: string) {
    yield* requireIndex;
    const row = yield* readManifest(uploadId);
    if (Date.parse(row.manifest.expiresAt) <= (yield* Clock.currentTimeMillis))
      return yield* new FileTransferNotFoundError({ id: uploadId, message: "上传已过期。" });
    // A crash between promotion and index persistence leaves the complete file at its final path.
    const { location, uploadedBytes } = yield* uploadIo("upload.stat", async () => {
      try {
        return { location: row.part, uploadedBytes: (await NodeFSP.stat(row.part)).size };
      } catch (cause) {
        if (!isMissingFile(cause)) throw cause;
        return { location: row.target, uploadedBytes: (await NodeFSP.stat(row.target)).size };
      }
    });
    const { sizeBytes, chunkSize, expiresAt } = row.manifest;
    return {
      ...row,
      location,
      progress: {
        uploadId,
        chunkSize,
        sizeBytes,
        expiresAt,
        uploadedBytes,
        complete: uploadedBytes === sizeBytes,
      },
    };
  });
  const readUpload = Effect.fn("FileTransferService.readUpload")(
    (id: string) => openUpload(id).pipe(Effect.map((row) => row.progress)),
    stateLock.withPermit,
  );
  const writeChunk = Effect.fn("FileTransferService.writeChunk")(
    function* (id: string, offset: number, bytes: Uint8Array) {
      const { part, location, progress } = yield* openUpload(id);
      if (bytes.byteLength > progress.chunkSize)
        return yield* new FileTransferTooLargeError({
          maxBytes: progress.chunkSize,
          message: "分片超过约定大小。",
        });
      const end = offset + bytes.byteLength;
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > progress.uploadedBytes ||
        bytes.byteLength === 0 ||
        end > progress.sizeBytes ||
        (offset < progress.uploadedBytes && end > progress.uploadedBytes)
      )
        return yield* new FileTransferValidationError({ message: "分片位置或长度无效。" });
      if (offset < progress.uploadedBytes) {
        const equal = yield* uploadIo("upload.compare", async () => {
          const handle = await NodeFSP.open(location, "r");
          try {
            const saved = Buffer.alloc(bytes.length);
            const { bytesRead } = await handle.read(saved, 0, saved.length, offset);
            return bytesRead === saved.length && saved.equals(bytes);
          } finally {
            await handle.close();
          }
        });
        if (!equal)
          return yield* new FileTransferValidationError({ message: "已上传分片的内容不一致。" });
        return progress;
      }
      yield* uploadIo("upload.append", async () => {
        try {
          await NodeFSP.appendFile(part, bytes);
        } catch (cause) {
          await NodeFSP.truncate(part, offset);
          throw cause;
        }
      });
      return { ...progress, uploadedBytes: end, complete: end === progress.sizeBytes };
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
  const completeUpload = Effect.fn("FileTransferService.completeUpload")(
    function* (id: string) {
      yield* requireIndex;
      yield* checkedPaths(id);
      const existing = currentItems.find((item) => item.id === id && item.kind === "file");
      if (existing) return { version: currentVersion, item: toPublicItem(existing) };
      const row = yield* openUpload(id);
      if (!row.progress.complete)
        return yield* new FileTransferValidationError({ message: "文件尚未上传完整。" });
      yield* uploadIo("upload.promote", async () => {
        await NodeFSP.mkdir(filesDirResolved, { recursive: true });
        try {
          await NodeFSP.rename(row.part, row.target);
        } catch (cause) {
          if (!isMissingFile(cause)) throw cause;
          await NodeFSP.access(row.target);
        }
      });
      const result = yield* registerFile(
        id,
        row.storedFileName,
        row.name,
        row.progress.sizeBytes,
        row.manifest,
      );
      yield* uploadIo("upload.cleanup", () =>
        NodeFSP.rm(row.dir, { recursive: true, force: true }),
      );
      return result;
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
  const cancelUpload = Effect.fn("FileTransferService.cancelUpload")(
    function* (id: string) {
      yield* requireIndex;
      const row = yield* readManifest(id);
      yield* uploadIo("upload.cancel", async () => {
        if (!currentItems.some((item) => item.id === id))
          await NodeFSP.rm(row.target, { force: true });
        await NodeFSP.rm(row.dir, { recursive: true, force: true });
      });
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );

  const createTextItem: FileTransferService["Service"]["createTextItem"] = Effect.fn(
    "FileTransferService.createTextItem",
  )(function* (input) {
    yield* requireIndex;
    if (typeof input.text !== "string" || input.text.trim().length === 0) {
      return yield* new FileTransferValidationError({
        message: "请输入要发送的文本内容。",
      });
    }
    const sizeBytes = Buffer.byteLength(input.text, "utf8");
    if (sizeBytes > maxTextBytes) {
      return yield* new FileTransferTooLargeError({
        message: `文本内容超过上限（最大 ${formatByteLimitLabel(maxTextBytes)}）。`,
        maxBytes: maxTextBytes,
      });
    }

    const id = NodeCrypto.randomUUID();
    const name = buildTextItemName(input.text, input.title);
    const textPreview = buildTextPreview(input.text);
    const { sourceClient, sourceLabel } = normalizeSourceClient(input.sourceClient);
    const shouldSplitToFile = sizeBytes > inlineTextMaxBytes;
    const storedTextFileName = shouldSplitToFile ? `${id}.txt` : undefined;
    const splitTextPath =
      storedTextFileName !== undefined
        ? resolveContainedFilePath(filesDirResolved, storedTextFileName)
        : null;

    if (shouldSplitToFile) {
      if (splitTextPath === null) {
        return yield* new FileTransferStorageError({
          operation: "text.resolveTarget",
          cause: new Error("Resolved file-transfer text path escaped storage root."),
        });
      }
      yield* Effect.tryPromise({
        try: () => writeTextFileAtomically(splitTextPath, input.text),
        catch: (cause) => new FileTransferStorageError({ operation: "text.writeFile", cause }),
      });
    }

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAtMs = nowMs + retentionMs;
        const record: StoredFileTransferItem = {
          id,
          kind: "text",
          name,
          ...(storedTextFileName !== undefined
            ? { storedTextFileName }
            : { textContent: input.text }),
          mimeType: "text/plain; charset=utf-8",
          sizeBytes,
          textPreview,
          textSizeBytes: sizeBytes,
          hasFullText: true,
          isImage: false,
          sourceClient,
          sourceLabel,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
          expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
          createdAtMs: nowMs,
          expiresAtMs,
        };

        const previousItems = currentItems;
        const previousVersion = currentVersion;
        currentItems = [record, ...currentItems];
        currentVersion += 1;

        yield* persistCurrentIndex("text.persist").pipe(
          Effect.tapError(() =>
            Effect.promise(async () => {
              currentItems = previousItems;
              currentVersion = previousVersion;
              if (splitTextPath !== null) {
                await NodeFSP.rm(splitTextPath, { force: true }).catch(() => undefined);
              }
            }),
          ),
        );

        broadcastChange({ version: currentVersion, reason: "text", itemId: id });
        return {
          version: currentVersion,
          item: toPublicItem(record),
        };
      }),
    );
  });

  const getTextContent: FileTransferService["Service"]["getTextContent"] = Effect.fn(
    "FileTransferService.getTextContent",
  )(function* (id) {
    yield* requireIndex;
    if (!isValidFileTransferId(id)) {
      return yield* new FileTransferValidationError({
        message: "条目 ID 格式无效。",
      });
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const found = currentItems.find((entry) => entry.id === id);
    if (!found) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "未找到对应的文件互传条目。",
      });
    }
    if (found.expiresAtMs <= nowMs) {
      yield* runCleanup(false);
      return yield* new FileTransferNotFoundError({
        id,
        message: "该文件互传条目已过期。",
      });
    }
    if (found.kind !== "text") {
      return yield* new FileTransferValidationError({
        message: "该条目不是文本内容。",
      });
    }
    if (found.textContent !== undefined) {
      return {
        id: found.id,
        name: found.name,
        textContent: found.textContent,
        textSizeBytes: found.textSizeBytes ?? found.sizeBytes,
      };
    }
    if (!found.storedTextFileName) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本正文文件不存在或已被移除。",
      });
    }
    const textPath = resolveContainedFilePath(filesDirResolved, found.storedTextFileName);
    if (textPath === null) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本文件路径校验失败。",
      });
    }
    const stat = yield* Effect.promise(() => NodeFSP.lstat(textPath).catch(() => null));
    if (stat === null || stat.isSymbolicLink() || !stat.isFile()) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本正文文件不存在或已被移除。",
      });
    }
    const textContent = yield* Effect.tryPromise({
      try: () => NodeFSP.readFile(textPath, "utf8"),
      catch: (cause) => new FileTransferStorageError({ operation: "text.readFile", cause }),
    });
    return {
      id: found.id,
      name: found.name,
      textContent,
      textSizeBytes: Buffer.byteLength(textContent, "utf8"),
    };
  });

  const issueDownloadTicket: FileTransferService["Service"]["issueDownloadTicket"] = Effect.fn(
    "FileTransferService.issueDownloadTicket",
  )(function* (target) {
    const nowMs = yield* Clock.currentTimeMillis;
    pruneExpiredDownloadTickets(nowMs);
    while (downloadTickets.size >= MAX_ACTIVE_DOWNLOAD_TICKETS) {
      const oldestKey = downloadTickets.keys().next().value;
      if (oldestKey === undefined) break;
      downloadTickets.delete(oldestKey);
    }

    const token = NodeCrypto.randomBytes(32).toString("base64url");
    const expiresAtMs = nowMs + downloadTicketTtlMs;
    const rawTarget = target.kind === "dropbox" ? target.itemId : target.path;
    downloadTickets.set(hashDownloadTicket(token), {
      kind: target.kind,
      targetKey: normalizeTicketTargetKey(target.kind, rawTarget),
      expiresAtMs,
      remainingUses: downloadTicketMaxUses,
    });

    return {
      ticket: token,
      kind: target.kind,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
      expiresInMs: downloadTicketTtlMs,
      maxUses: downloadTicketMaxUses,
    };
  });

  const consumeDownloadTicket: FileTransferService["Service"]["consumeDownloadTicket"] = Effect.fn(
    "FileTransferService.consumeDownloadTicket",
  )(function* (input) {
    const trimmedToken = input.token.trim();
    if (trimmedToken.length < 16 || trimmedToken.length > 256) {
      return false;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    pruneExpiredDownloadTickets(nowMs);
    const key = hashDownloadTicket(trimmedToken);
    const record = downloadTickets.get(key);
    if (!record) {
      return false;
    }
    if (record.expiresAtMs <= nowMs || record.remainingUses <= 0) {
      downloadTickets.delete(key);
      return false;
    }
    if (record.kind !== input.kind) {
      return false;
    }
    const expectedTargetKey = normalizeTicketTargetKey(input.kind, input.target);
    if (record.targetKey !== expectedTargetKey) {
      return false;
    }
    if (input.consume) {
      record.remainingUses -= 1;
      if (record.remainingUses <= 0) {
        downloadTickets.delete(key);
      }
    }
    return true;
  });

  const resolveValidatedFileRecord = Effect.fn("FileTransferService.resolveValidatedFileRecord")(
    function* (id: string, requireFileKindAsValidationError: boolean) {
      yield* requireIndex;
      if (!isValidFileTransferId(id)) {
        return yield* new FileTransferValidationError({
          message: "条目 ID 格式无效。",
        });
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const found = currentItems.find((entry) => entry.id === id);
      if (!found) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "未找到对应的文件互传条目。",
        });
      }
      if (found.expiresAtMs <= nowMs) {
        yield* runCleanup(false);
        return yield* new FileTransferNotFoundError({
          id,
          message: "该文件互传条目已过期。",
        });
      }
      if (found.kind !== "file" || !found.storedFileName) {
        if (requireFileKindAsValidationError) {
          return yield* new FileTransferValidationError({
            message: "文本条目没有对应的本地文件。",
          });
        }
        return yield* new FileTransferNotFoundError({
          id,
          message: "该条目不是可下载的文件。",
        });
      }

      const filePath = resolveContainedFilePath(filesDirResolved, found.storedFileName);
      if (filePath === null) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "文件路径校验失败。",
        });
      }

      const stat = yield* Effect.promise(() => NodeFSP.lstat(filePath).catch(() => null));
      if (stat === null || stat.isSymbolicLink() || !stat.isFile()) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "本地文件不存在或已被移除。",
        });
      }

      return {
        item: toPublicItem(found),
        filePath,
        sizeBytes: stat.size,
      };
    },
  );

  const resolveDownloadFile: FileTransferService["Service"]["resolveDownloadFile"] = Effect.fn(
    "FileTransferService.resolveDownloadFile",
  )(function* (id) {
    return yield* resolveValidatedFileRecord(id, false);
  });

  const deleteItem: FileTransferService["Service"]["deleteItem"] = Effect.fn(
    "FileTransferService.deleteItem",
  )(function* (id) {
    yield* requireIndex;
    if (!isValidFileTransferId(id)) {
      return yield* new FileTransferValidationError({
        message: "条目 ID 格式无效。",
      });
    }

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const index = currentItems.findIndex((entry) => entry.id === id);
        if (index === -1) {
          return yield* new FileTransferNotFoundError({
            id,
            message: "未找到对应的文件互传条目。",
          });
        }
        yield* removeItemsUnlocked([currentItems[index]!], "delete");
        return {
          id,
          deleted: true as const,
          version: currentVersion,
        };
      }),
    );
  });

  const clearItems: FileTransferService["Service"]["clearItems"] = Effect.fn(
    "FileTransferService.clearItems",
  )(function* (scope) {
    yield* requireIndex;
    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        if (scope === "expired") {
          const result = yield* pruneExpiredItemsUnlocked(true);
          return {
            scope,
            removedCount: result.removedCount,
            removedOrphanParts: result.removedOrphanParts,
            version: currentVersion,
          };
        }

        const removedCount = yield* removeItemsUnlocked(currentItems, "clear");
        const removedOrphanParts = yield* sweepOrphanPartFiles();
        return {
          scope,
          removedCount,
          removedOrphanParts,
          version: currentVersion,
        };
      }),
    );
  });

  const revealItem: FileTransferService["Service"]["revealItem"] = Effect.fn(
    "FileTransferService.revealItem",
  )(function* (id) {
    const resolved = yield* resolveValidatedFileRecord(id, true);
    const platform = yield* HostProcess.Platform;
    if (options.revealFileImpl !== undefined) {
      yield* options.revealFileImpl(resolved.filePath, platform);
    } else {
      yield* launchSystemFileManager(resolved.filePath, platform).pipe(
        Effect.mapError((cause) => new FileTransferRevealError({ id, cause })),
      );
    }
    return { localPath: resolved.filePath };
  });

  const waitForChange: FileTransferService["Service"]["waitForChange"] = Effect.fn(
    "FileTransferService.waitForChange",
  )(function* (sinceVersion, timeoutMs) {
    yield* requireIndex;
    const safeSince =
      typeof sinceVersion === "number" && Number.isFinite(sinceVersion)
        ? Math.max(0, Math.trunc(sinceVersion))
        : 0;
    const safeTimeoutMs = clampFileTransferWaitTimeoutMs(timeoutMs);
    if (currentVersion > safeSince) {
      return { changed: true, version: currentVersion };
    }

    const signal = yield* Deferred.make<number>();
    const unsubscribe = subscribe((event) => {
      if (event.version > safeSince) {
        Deferred.doneUnsafe(signal, Exit.succeed(event.version));
      }
    });

    return yield* Effect.ensuring(
      Effect.gen(function* () {
        if (currentVersion > safeSince) {
          return { changed: true, version: currentVersion };
        }
        const waited = yield* Deferred.await(signal).pipe(
          Effect.timeoutOption(Duration.millis(safeTimeoutMs)),
        );
        if (Option.isSome(waited)) {
          return { changed: true, version: waited.value };
        }
        return {
          changed: currentVersion > safeSince,
          version: currentVersion,
        };
      }),
      Effect.sync(() => unsubscribe()),
    );
  });

  return FileTransferService.of({
    maxFileBytes,
    maxTextBytes,
    getVersion,
    getVersionSync,
    listItems,
    uploadFileStream,
    initUpload,
    readUpload,
    writeChunk,
    completeUpload,
    cancelUpload,
    createTextItem,
    getTextContent,
    issueDownloadTicket,
    consumeDownloadTicket,
    resolveDownloadFile,
    deleteItem,
    clearItems,
    revealItem,
    subscribe,
    waitForChange,
  });
});

const makeFileTransferService = Effect.fn("FileTransferService.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  return yield* makeFileTransferServiceForDir(config.stateDir);
});

export const layer = Layer.effect(FileTransferService, makeFileTransferService());
