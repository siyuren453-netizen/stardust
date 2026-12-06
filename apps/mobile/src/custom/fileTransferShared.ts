import { formatFileTransferSize } from "@t3tools/shared/custom/file-transfer";
import {
  FILE_TRANSFER_API_BASE,
  HOST_FS_API_BASE,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  buildFileTransferItemPath,
  isAuthFailureStatus,
  buildFileTransferUploadPath as buildUploadPath,
  buildFileTransferDownloadPath as buildDownloadPath,
  isAbortLikeError as isTransferAbort,
  isRecord,
  parseFileTransferItem as parseTransferItem,
  readServerErrorMessage as readError,
} from "@t3tools/client-runtime/file-transfer/http";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  isCustomHttpError,
  prepareMobileCustomRequest,
  attachCustomDpopRefresher,
  buildCustomApiUrl,
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import type { DownloadedFileSource } from "./downloadedFiles";
import type {
  HostFsSort,
  HostFsRoot,
  HostFsBreadcrumb,
  HostFsEntry,
} from "@t3tools/contracts/file-transfer";
import type { FileTransferSourceClient, FileTransferItem } from "@t3tools/contracts/file-transfer";

export const MOBILE_FILE_TRANSFER_BASE_PATH = FILE_TRANSFER_API_BASE;

export const MOBILE_FILE_TRANSFER_ITEMS_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/items`;

export const MOBILE_FILE_TRANSFER_UPLOAD_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/upload`;

export const MOBILE_FILE_TRANSFER_TEXT_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/text`;

export const MOBILE_FILE_TRANSFER_CLEAR_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/clear`;

export const MOBILE_FILE_TRANSFER_WAIT_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/wait`;

export const MOBILE_HOST_FS_BASE_PATH = HOST_FS_API_BASE;

export const MOBILE_HOST_FS_ROOTS_PATH = `${MOBILE_HOST_FS_BASE_PATH}/roots`;

export const MOBILE_HOST_FS_LIST_PATH = `${MOBILE_HOST_FS_BASE_PATH}/list`;

export const MOBILE_HOST_FS_DOWNLOAD_PATH = `${MOBILE_HOST_FS_BASE_PATH}/download`;

export const MOBILE_HOST_FS_UPLOAD_PATH = `${MOBILE_HOST_FS_BASE_PATH}/upload`;

export const MOBILE_FILE_TRANSFER_MAX_BYTES = DEFAULT_MAX_FILE_BYTES;

export const MOBILE_HOST_FS_MAX_UPLOAD_BYTES = DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;

export const MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS = 25_000;

export type MobileHostFsRootsResult =
  | {
      readonly ok: true;
      readonly roots: ReadonlyArray<HostFsRoot>;
      readonly defaultPath: string;
    }
  | { readonly ok: false; readonly error: string; readonly statusCode?: number | undefined };

export const MOBILE_HOST_FS_DEFAULT_PAGE_SIZE = 150;

export type MobileHostFsListResult =
  | {
      readonly ok: true;
      readonly path: string;
      readonly parentPath: string | null;
      readonly breadcrumbs: ReadonlyArray<HostFsBreadcrumb>;
      readonly entries: ReadonlyArray<HostFsEntry>;
      readonly totalCount: number;
      readonly skippedCount: number;
      readonly truncated?: boolean | undefined;
      readonly limit?: number | undefined;
      readonly offset?: number | undefined;
      readonly hasMore?: boolean | undefined;
      readonly nextCursor?: string | undefined;
      readonly effectiveSort?: HostFsSort | undefined;
    }
  | { readonly ok: false; readonly error: string; readonly statusCode?: number | undefined };

export type MobileHostFsUploadResult =
  | {
      readonly ok: true;
      readonly entry: HostFsEntry;
      readonly renamedFrom?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly aborted?: boolean | undefined;
      readonly statusCode?: number | undefined;
    };

export interface MobileFileTransferProgress {
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly fraction: number | null;
}

export type MobileFileTransferListResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly retentionDays: number;
      readonly maxFileBytes: number;
      readonly items: ReadonlyArray<FileTransferItem>;
    }
  | { readonly ok: false; readonly error: string; readonly statusCode?: number | undefined };

export type MobileFileTransferItemResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly item: FileTransferItem;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly aborted?: boolean | undefined;
      readonly statusCode?: number | undefined;
    };

export type MobileFileTransferTextResult =
  | {
      readonly ok: true;
      readonly id: string;
      readonly textContent: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly aborted?: boolean | undefined;
      readonly statusCode?: number | undefined;
    };

export type MobileFileTransferDeleteResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly deletedId: string;
    }
  | { readonly ok: false; readonly error: string; readonly statusCode?: number | undefined };

export type MobileFileTransferClearResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly deletedCount: number;
      readonly remainingCount: number;
    }
  | { readonly ok: false; readonly error: string; readonly statusCode?: number | undefined };

export type MobileFileTransferWaitResult =
  | {
      readonly ok: true;
      readonly changed: boolean;
      readonly version: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly aborted?: boolean | undefined;
      readonly statusCode?: number | undefined;
    };

export type MobileFileTransferDownloadResult =
  | {
      readonly ok: true;
      readonly localUri: string;
      readonly fileName: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly aborted?: boolean | undefined;
      readonly statusCode?: number | undefined;
    };

export interface MobileFileTransferUploadTransportInput {
  readonly url: string;
  readonly fileUri: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
}

export interface MobileFileTransferUploadTransportOutput {
  readonly status: number;
  readonly body: string;
}

export type MobileFileTransferUploadTransport = (
  input: MobileFileTransferUploadTransportInput,
) => Promise<MobileFileTransferUploadTransportOutput>;

export interface MobileFileTransferDownloadTransportInput {
  readonly url: string;
  readonly itemId: string;
  readonly fileName: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  readonly source?: DownloadedFileSource | undefined;
  readonly originPath?: string | undefined;
  readonly originalName?: string | undefined;
  readonly sourceLabel?: string | undefined;
  readonly mimeType?: string | undefined;
}

export interface MobileFileTransferDownloadTransportOutput {
  readonly localUri: string;
  readonly fileName?: string;
}

export type MobileFileTransferDownloadTransport = (
  input: MobileFileTransferDownloadTransportInput,
) => Promise<MobileFileTransferDownloadTransportOutput>;

export function isAbortLikeError(error: unknown): boolean {
  return isCustomHttpError(error)
    ? error.aborted || isTransferAbort(error.cause, undefined, true)
    : isTransferAbort(error, undefined, true);
}

export function extractHttpStatusFromError(error: unknown): number | null {
  if (isRecord(error) && typeof error.status === "number") {
    return error.status;
  }
  if (!(error instanceof Error)) return null;
  const match = /\bHTTP\s+(\d{3})\b/iu.exec(error.message);
  if (!match?.[1]) return null;
  const code = Number.parseInt(match[1], 10);
  return Number.isFinite(code) ? code : null;
}

export function readServerErrorMessage(
  payload: Record<string, unknown> | null,
  status: number,
  fallback: string,
): string {
  return readError(payload, () => {
    if (status === 413) return "文件超过 500 MB 上限，无法上传。";
    if (isAuthFailureStatus(status)) return "鉴权已过期或无权限，请检查主机连接状态。";
    return fallback + "（HTTP " + status + "）。";
  });
}

export function resolveMobileSourceClient(os?: string): FileTransferSourceClient {
  if (os === "ios") return "ios";
  if (os === "android") return "android";
  return "unknown";
}

export async function resolveDefaultSourceClientAsync(): Promise<FileTransferSourceClient> {
  if (typeof navigator !== "undefined" && navigator.product === "ReactNative") {
    try {
      const { getNativePlatformOS } = await import("./nativePlatform");
      return resolveMobileSourceClient(getNativePlatformOS());
    } catch {
      return "unknown";
    }
  }
  return "unknown";
}

const FILE_TRANSFER_SOURCE_LABELS = {
  windows: "Windows 桌面端",
  android: "Android 手机",
} as const;

export function formatFileTransferSourceLabel(
  item: Pick<FileTransferItem, "sourceClient" | "sourceLabel">,
): string {
  const explicit = item.sourceLabel.trim();
  if (explicit.length > 0) return explicit;
  switch (item.sourceClient) {
    case "windows-desktop":
      return FILE_TRANSFER_SOURCE_LABELS.windows;
    case "web":
      return "网页端";
    case "ios":
      return "iPhone / iPad";
    case "android":
      return FILE_TRANSFER_SOURCE_LABELS.android;
    case "desktop":
      return "桌面端";
    default:
      return "其他设备";
  }
}

export function formatFileTransferTime(createdAt: string, nowMs: number = Date.now()): string {
  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) return "";
  const diffMs = Math.max(0, nowMs - timestamp);
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) return "刚刚";
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;

  const created = new Date(timestamp);
  const now = new Date(nowMs);
  const hh = String(created.getHours()).padStart(2, "0");
  const mm = String(created.getMinutes()).padStart(2, "0");
  const isSameDay =
    created.getFullYear() === now.getFullYear() &&
    created.getMonth() === now.getMonth() &&
    created.getDate() === now.getDate();
  if (isSameDay) return `今天 ${hh}:${mm}`;

  const yesterday = new Date(nowMs - 86_400_000);
  const isYesterday =
    created.getFullYear() === yesterday.getFullYear() &&
    created.getMonth() === yesterday.getMonth() &&
    created.getDate() === yesterday.getDate();
  if (isYesterday) return `昨天 ${hh}:${mm}`;

  const month = String(created.getMonth() + 1).padStart(2, "0");
  const day = String(created.getDate()).padStart(2, "0");
  return `${month}-${day} ${hh}:${mm}`;
}

export function sanitizeFileTransferLocalName(name: string, fallback = "file"): string {
  const trimmed = name.trim();
  const baseName = trimmed.split(/[/\\]/u).pop()?.trim() ?? "";
  // Android java.net.URI rejects unencoded characters such as `[`, `]`, `|`, `^`, `?`, `#`, `%`.
  const cleaned = baseName
    .replaceAll(/[\x00-\x1f\x7f<>:"/\\|?*#%[\]^`]+/gu, "_")
    .replaceAll(/\s+/gu, " ")
    .replace(/^\.+/u, "")
    .trim();
  if (cleaned.length === 0) return fallback;
  if (cleaned.length <= 120) return cleaned;
  const dotIndex = cleaned.lastIndexOf(".");
  if (dotIndex > 0 && cleaned.length - dotIndex <= 16) {
    const ext = cleaned.slice(dotIndex);
    return `${cleaned.slice(0, 120 - ext.length)}${ext}`;
  }
  return cleaned.slice(0, 120);
}

const FILE_TRANSFER_ITEM_FALLBACKS = { snippet: "文本片段", file: "未命名文件" } as const;

export function parseFileTransferItem(raw: unknown): FileTransferItem | null {
  return parseTransferItem(raw, {
    text: FILE_TRANSFER_ITEM_FALLBACKS.snippet,
    file: FILE_TRANSFER_ITEM_FALLBACKS.file,
  });
}

export function needsFileTransferFullText(
  item: Pick<FileTransferItem, "kind" | "hasFullText" | "textContent">,
): boolean {
  return item.kind === "text" && item.hasFullText === true && item.textContent === undefined;
}

export function buildFileTransferTextPath(id: string): string {
  return buildFileTransferItemPath(id) + "/text";
}

export function buildFileTransferUploadPath(input: {
  readonly name: string;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly mimeType?: string | undefined;
}): string {
  const safeName = input.name.trim() || "file";
  const sourceClient = input.sourceClient ?? resolveMobileSourceClient();
  return buildUploadPath(safeName, sourceClient, input.mimeType?.trim());
}

export function buildFileTransferDownloadPath(
  id: string,
  options?: { readonly inline?: boolean | undefined },
): string {
  return buildDownloadPath(id, options);
}

export function buildFileTransferDownloadUrl(
  connection: Pick<CustomServerConnection, "httpBaseUrl"> | null | undefined,
  id: string,
  options?: { readonly inline?: boolean | undefined },
): string | null {
  if (!connection) return null;
  return buildCustomApiUrl(connection.httpBaseUrl, buildFileTransferDownloadPath(id, options));
}

export async function buildFileTransferImageSourceAsync(
  connection: CustomServerConnection | null | undefined,
  id: string,
): Promise<{
  readonly uri: string;
  readonly headers: Record<string, string>;
  readonly cacheKey: string;
} | null> {
  if (!connection) return null;
  const pathname = buildFileTransferDownloadPath(id, { inline: true });
  if (!buildCustomApiUrl(connection.httpBaseUrl, pathname)) return null;
  const request = await prepareMobileCustomRequest(connection, pathname, {
    ...connection.headers,
    Accept: "image/*,*/*;q=0.8",
  });
  return {
    uri: request.url,
    headers: request.headers,
    cacheKey: `glimmer-file-transfer:${id}`,
  };
}

export function attachMobileDpopRefresher(
  connection: CustomServerConnection | null,
): CustomServerConnection | null {
  return attachCustomDpopRefresher(connection);
}

export function resolveMobileFileTransferConnection(
  prepared:
    | (Pick<PreparedConnection, "httpBaseUrl" | "httpAuthorization"> &
        Partial<Pick<PreparedConnection, "environmentId" | "target">>)
    | null
    | undefined,
): CustomServerConnection | null {
  return attachCustomDpopRefresher(resolveCustomServerConnectionFromPrepared(prepared));
}

export function formatMobileFileTransferSizeLimitError(maxFileBytes: number): string {
  return `文件超过 ${formatFileTransferSize(maxFileBytes)} 上限，无法上传。`;
}
