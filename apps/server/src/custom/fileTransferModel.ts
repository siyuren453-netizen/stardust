// @effect-diagnostics nodeBuiltinImport:off -- Filename normalization uses Node path extension semantics.
import * as NodePath from "node:path";
import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Mime from "effect/http/Mime";

export const FILE_TRANSFER_MAX_FILE_BYTES = 500 * 1024 * 1024;

export const FILE_TRANSFER_DEFAULT_MAX_TOTAL_BYTES = 4 * 1024 ** 3;

export const FILE_TRANSFER_MAX_TEXT_BYTES = 1 * 1024 * 1024;

export const FILE_TRANSFER_INLINE_TEXT_MAX_BYTES = 4 * 1024;

export const FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS = 90_000;

export const FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES = 3;

export const FILE_TRANSFER_RETENTION_DAYS = 7;

export const FILE_TRANSFER_RETENTION_MS = FILE_TRANSFER_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const FILE_TRANSFER_WAIT_MIN_MS = 1_000;

export const FILE_TRANSFER_WAIT_MAX_MS = 25_000;

const FILE_TRANSFER_WAIT_DEFAULT_MS = 20_000;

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

export interface StoredFileTransferItem extends FileTransferItem {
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
  readonly maxTotalBytes?: number | undefined;
  readonly resolveMaxTotalBytes?: (() => Effect.Effect<number>) | undefined;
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

export function normalizeSourceClient(raw: string | null | undefined): {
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

export function formatByteLimitLabel(maxBytes: number): string {
  const gb = maxBytes / (1024 * 1024 * 1024);
  if (gb >= 1 && Number.isInteger(gb)) {
    return `${gb} GB`;
  }
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = maxBytes / (1024 * 1024);
  if (mb >= 1 && Number.isInteger(mb)) {
    return `${mb} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = maxBytes / 1024;
  if (kb >= 1 && Number.isInteger(kb)) {
    return `${kb} KB`;
  }
  if (kb >= 1) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${maxBytes} 字节`;
}

export function buildTextPreview(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_TEXT_PREVIEW_LENGTH) {
    return trimmed;
  }
  const head = truncateCodeUnitsSafely(trimmed, MAX_TEXT_PREVIEW_LENGTH - 1).trimEnd();
  return `${head}…`;
}

export function buildTextItemName(text: string, title: string | undefined): string {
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

export function toPublicItem(record: StoredFileTransferItem): FileTransferItem {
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

export function toPersistedIndex(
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

export function resolveContainedFilePath(
  filesDirResolved: string,
  storedFileName: string,
): string | null {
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

export const MAX_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;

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

export type UploadProgress = {
  readonly uploadId: string;
  readonly chunkSize: number;
  readonly sizeBytes: number;
  readonly uploadedBytes: number;
  readonly expiresAt: string;
  readonly complete: boolean;
};

export type UploadError =
  | FileTransferValidationError
  | FileTransferNotFoundError
  | FileTransferStorageError
  | FileTransferTooLargeError;

export type RegisterFile = (
  id: string,
  storedFileName: string,
  sanitizedName: string,
  sizeBytes: number,
  input: {
    readonly mimeType?: string | undefined;
    readonly sourceClient?: string | undefined;
    readonly sourceLabel?: string | undefined;
  },
) => Effect.Effect<
  FileTransferMutationResult,
  FileTransferStorageError | FileTransferTooLargeError
>;
