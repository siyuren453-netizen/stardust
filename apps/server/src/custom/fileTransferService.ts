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
export const FILE_TRANSFER_RETENTION_DAYS = 7;
export const FILE_TRANSFER_RETENTION_MS = FILE_TRANSFER_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const FILE_TRANSFER_WAIT_MIN_MS = 1_000;
export const FILE_TRANSFER_WAIT_MAX_MS = 25_000;

const FILE_TRANSFER_WAIT_DEFAULT_MS = 20_000;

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
  readonly isImage: boolean;
  readonly sourceClient: FileTransferSourceClient;
  readonly sourceLabel: FileTransferSourceLabel;
  readonly createdAt: string;
  readonly expiresAt: string;
}

interface StoredFileTransferItem extends FileTransferItem {
  readonly storedFileName?: string | undefined;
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
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly textContent?: string | undefined;
    readonly textPreview?: string | undefined;
    readonly isImage: boolean;
    readonly sourceClient: FileTransferSourceClient;
    readonly sourceLabel: FileTransferSourceLabel;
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
    return {
      id: record.id,
      kind: "text",
      name: record.name,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      textContent: record.textContent ?? "",
      textPreview: record.textPreview ?? "",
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
            mimeType: record.mimeType,
            sizeBytes: record.sizeBytes,
            textContent: record.textContent ?? "",
            textPreview: record.textPreview ?? "",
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
  await NodeFSP.writeFile(tempPath, serialized, "utf8");
  try {
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    // Windows rejects rename-over-target when another handle briefly holds index.json.
    if (isWindowsRenamePermissionError(error)) {
      await NodeFSP.writeFile(filePath, serialized, "utf8");
      return;
    }
    throw error;
  }
}

async function loadStoredIndex(
  indexPath: string,
  filesDirResolved: string,
  retentionMs: number,
): Promise<{ readonly version: number; readonly items: StoredFileTransferItem[] }> {
  try {
    const raw = await NodeFSP.readFile(indexPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { version: 0, items: [] };
    }
    const root = parsed as Record<string, unknown>;
    const version =
      typeof root.version === "number" && Number.isFinite(root.version) && root.version >= 0
        ? Math.trunc(root.version)
        : 0;
    const rawItems = Array.isArray(root.items) ? root.items : [];
    const seenIds = new Set<string>();
    const items: StoredFileTransferItem[] = [];

    for (const candidate of rawItems) {
      if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
        continue;
      }
      const record = candidate as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id : "";
      if (!isValidFileTransferId(id) || seenIds.has(id)) {
        continue;
      }
      const kind = record.kind === "file" || record.kind === "text" ? record.kind : null;
      if (kind === null) {
        continue;
      }
      const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
      const createdAtMs = Date.parse(createdAt);
      if (!Number.isFinite(createdAtMs)) {
        continue;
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
        const storedFileName =
          typeof record.storedFileName === "string" ? record.storedFileName : "";
        if (resolveContainedFilePath(filesDirResolved, storedFileName) === null) {
          continue;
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
          sourceLabel,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
          expiresAt,
          createdAtMs,
          expiresAtMs,
        });
      } else {
        const textContent = typeof record.textContent === "string" ? record.textContent : "";
        if (textContent.trim().length === 0) {
          continue;
        }
        const name =
          typeof record.name === "string" && record.name.trim().length > 0
            ? buildTextItemName(textContent, record.name)
            : buildTextItemName(textContent, undefined);
        const sizeBytes = Buffer.byteLength(textContent, "utf8");
        seenIds.add(id);
        items.push({
          id,
          kind: "text",
          name,
          mimeType: "text/plain; charset=utf-8",
          sizeBytes,
          textContent,
          textPreview: buildTextPreview(textContent),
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

    items.sort((left, right) => right.createdAtMs - left.createdAtMs);
    return { version, items };
  } catch {
    return { version: 0, items: [] };
  }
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

export class FileTransferService extends Context.Service<
  FileTransferService,
  {
    readonly maxFileBytes: number;
    readonly maxTextBytes: number;
    readonly getVersion: Effect.Effect<number>;
    readonly getVersionSync: () => number;
    readonly listItems: Effect.Effect<FileTransferListResult>;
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
    readonly resolveDownloadFile: (
      id: string,
    ) => Effect.Effect<
      FileTransferDownloadFile,
      FileTransferValidationError | FileTransferNotFoundError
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
      FileTransferValidationError | FileTransferNotFoundError | FileTransferRevealError
    >;
    readonly subscribe: (listener: (event: FileTransferChangeEvent) => void) => () => void;
    readonly waitForChange: (
      sinceVersion: number,
      timeoutMs?: number,
    ) => Effect.Effect<FileTransferWaitResult>;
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
  const retentionMs = Math.max(1, Math.trunc(options.retentionMs ?? FILE_TRANSFER_RETENTION_MS));
  const retentionDays = Math.max(1, Math.round(retentionMs / (24 * 60 * 60 * 1000)));
  const cleanupInterval = options.cleanupInterval ?? DEFAULT_CLEANUP_INTERVAL;
  const renameImpl = options.renameImpl ?? NodeFSP.rename;
  const renameRetryDelaysMs = options.renameRetryDelaysMs ?? UPLOAD_RENAME_RETRY_DELAYS_MS;

  const baseDir = NodePath.resolve(stateDir, "file-transfer");
  const filesDirResolved = NodePath.resolve(baseDir, "files");
  const indexPath = NodePath.join(baseDir, "index.json");

  const loaded = yield* Effect.promise(() =>
    loadStoredIndex(indexPath, filesDirResolved, retentionMs),
  );
  let currentVersion = loaded.version;
  let currentItems: StoredFileTransferItem[] = loaded.items;

  const stateLock = yield* Semaphore.make(1);
  const activePartFiles = new Set<string>();
  const listeners = new Set<(event: FileTransferChangeEvent) => void>();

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

  const removeStoredFileBestEffort = async (storedFileName: string | undefined): Promise<void> => {
    if (!storedFileName) return;
    const resolved = resolveContainedFilePath(filesDirResolved, storedFileName);
    if (resolved === null) return;
    await NodeFSP.rm(resolved, { force: true }).catch(() => undefined);
  };

  const sweepOrphanPartFiles = async (): Promise<number> => {
    let entries: NodeFS.Dirent[];
    try {
      entries = await NodeFSP.readdir(filesDirResolved, { withFileTypes: true });
    } catch {
      return 0;
    }
    const filesDirPrefix = filesDirResolved.endsWith(NodePath.sep)
      ? filesDirResolved
      : `${filesDirResolved}${NodePath.sep}`;
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".part")) {
        continue;
      }
      if (activePartFiles.has(entry.name)) {
        continue;
      }
      const candidate = NodePath.resolve(filesDirResolved, entry.name);
      if (!candidate.startsWith(filesDirPrefix)) {
        continue;
      }
      await NodeFSP.rm(candidate, { force: true }).catch(() => undefined);
      removed += 1;
    }
    return removed;
  };

  const persistCurrentIndex = Effect.fn("FileTransferService.persistIndex")(function* (
    operation: string,
  ) {
    const payload = toPersistedIndex(currentVersion, currentItems);
    yield* Effect.tryPromise({
      try: () => writeJsonAtomically(indexPath, payload),
      catch: (cause) => new FileTransferStorageError({ operation, cause }),
    });
  });

  const pruneExpiredItemsUnlocked = Effect.fn("FileTransferService.pruneExpired")(function* (
    sweepParts: boolean,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const kept: StoredFileTransferItem[] = [];
    const expired: StoredFileTransferItem[] = [];
    for (const item of currentItems) {
      if (item.expiresAtMs <= nowMs) {
        expired.push(item);
      } else {
        kept.push(item);
      }
    }

    if (expired.length > 0) {
      currentItems = kept;
      currentVersion += 1;
      yield* Effect.promise(async () => {
        for (const item of expired) {
          if (item.kind === "file") {
            await removeStoredFileBestEffort(item.storedFileName);
          }
        }
      });
      yield* persistCurrentIndex("expire.persist").pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Failed to persist file-transfer index after expiration cleanup.", {
            cause,
          }),
        ),
      );
      broadcastChange({ version: currentVersion, reason: "expire" });
    }

    const removedOrphanParts = sweepParts ? yield* Effect.promise(() => sweepOrphanPartFiles()) : 0;
    return { removedCount: expired.length, removedOrphanParts };
  });

  const runCleanup = (sweepParts: boolean) =>
    stateLock.withPermits(1)(pruneExpiredItemsUnlocked(sweepParts));

  // Sweep expired items and leftover .part files immediately on startup.
  yield* runCleanup(true);

  if (options.enableBackgroundCleanup !== false) {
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

  const getVersion: FileTransferService["Service"]["getVersion"] = Effect.sync(
    () => currentVersion,
  );
  const getVersionSync: FileTransferService["Service"]["getVersionSync"] = () => currentVersion;

  const listItems: FileTransferService["Service"]["listItems"] = Effect.gen(function* () {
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

  const uploadFileStream: FileTransferService["Service"]["uploadFileStream"] = Effect.fn(
    "FileTransferService.uploadFileStream",
  )(function* <E>(input: {
    readonly name?: string | undefined;
    readonly mimeType?: string | undefined;
    readonly sourceClient?: string | undefined;
    readonly expectedBytes?: number | undefined;
    readonly stream: Stream.Stream<Uint8Array, E>;
  }) {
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
    const { mimeType, isImage } = resolveFileMimeAndPreviewability(sanitizedName, input.mimeType);
    const { sourceClient, sourceLabel } = normalizeSourceClient(input.sourceClient);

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
          const stream = NodeFS.createWriteStream(partPath, { flags: "wx" });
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

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAtMs = nowMs + retentionMs;
        const record: StoredFileTransferItem = {
          id,
          kind: "file",
          name: sanitizedName,
          storedFileName,
          mimeType,
          sizeBytes: writtenBytes,
          isImage,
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

        yield* persistCurrentIndex("upload.persist").pipe(
          Effect.tapError(() =>
            Effect.promise(async () => {
              currentItems = previousItems;
              currentVersion = previousVersion;
              await NodeFSP.rm(targetPath, { force: true }).catch(() => undefined);
            }),
          ),
        );

        broadcastChange({ version: currentVersion, reason: "upload", itemId: id });
        return {
          version: currentVersion,
          item: toPublicItem(record),
        };
      }),
    );
  });

  const createTextItem: FileTransferService["Service"]["createTextItem"] = Effect.fn(
    "FileTransferService.createTextItem",
  )(function* (input) {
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

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAtMs = nowMs + retentionMs;
        const record: StoredFileTransferItem = {
          id,
          kind: "text",
          name,
          mimeType: "text/plain; charset=utf-8",
          sizeBytes,
          textContent: input.text,
          textPreview,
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
            Effect.sync(() => {
              currentItems = previousItems;
              currentVersion = previousVersion;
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

  const resolveValidatedFileRecord = Effect.fn("FileTransferService.resolveValidatedFileRecord")(
    function* (id: string, requireFileKindAsValidationError: boolean) {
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
          message: "该文件互传条目已过期并被清理。",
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
        const target = currentItems[index]!;
        const previousItems = currentItems;
        const previousVersion = currentVersion;
        currentItems = currentItems.filter((entry) => entry.id !== id);
        currentVersion += 1;

        yield* persistCurrentIndex("delete.persist").pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              currentItems = previousItems;
              currentVersion = previousVersion;
            }),
          ),
        );

        if (target.kind === "file") {
          yield* Effect.promise(() => removeStoredFileBestEffort(target.storedFileName));
        }

        broadcastChange({ version: currentVersion, reason: "delete", itemId: id });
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

        const removed = currentItems;
        const removedCount = removed.length;
        if (removedCount > 0) {
          const previousItems = currentItems;
          const previousVersion = currentVersion;
          currentItems = [];
          currentVersion += 1;

          yield* persistCurrentIndex("clear.persist").pipe(
            Effect.tapError(() =>
              Effect.sync(() => {
                currentItems = previousItems;
                currentVersion = previousVersion;
              }),
            ),
          );

          yield* Effect.promise(async () => {
            for (const item of removed) {
              if (item.kind === "file") {
                await removeStoredFileBestEffort(item.storedFileName);
              }
            }
          });
          broadcastChange({ version: currentVersion, reason: "clear" });
        }

        const removedOrphanParts = yield* Effect.promise(() => sweepOrphanPartFiles());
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
    createTextItem,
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
