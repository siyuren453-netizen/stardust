import type { PreparedConnection } from "@t3tools/client-runtime/connection";

import {
  attachCustomDpopRefresher,
  buildCustomApiUrl,
  buildCustomRequestHeadersAsync,
  fetchCustomApi,
  refreshCustomDpopConnection,
  resolveCustomDpopRequestTarget,
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  MOBILE_DOWNLOADED_FILES_DIR_NAME,
  MOBILE_DOWNLOADED_FILE_META_NAME,
  MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME,
  getAndroidDownloadedFilesModule,
  inferDownloadedFileMimeType,
  inferDownloadedFileSourceFromBucket,
  serializeDownloadedFileMetadata,
  type DownloadedFileMetadata,
  type DownloadedFileSource,
  type PublicDownloadInfo,
} from "./downloadedFiles";

export const MOBILE_FILE_TRANSFER_BASE_PATH = "/api/custom/file-transfer";
export const MOBILE_FILE_TRANSFER_ITEMS_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/items`;
export const MOBILE_FILE_TRANSFER_UPLOAD_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/upload`;
export const MOBILE_FILE_TRANSFER_TEXT_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/text`;
export const MOBILE_FILE_TRANSFER_CLEAR_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/clear`;
export const MOBILE_FILE_TRANSFER_WAIT_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/wait`;

export const MOBILE_HOST_FS_BASE_PATH = `${MOBILE_FILE_TRANSFER_BASE_PATH}/host-fs`;
export const MOBILE_HOST_FS_ROOTS_PATH = `${MOBILE_HOST_FS_BASE_PATH}/roots`;
export const MOBILE_HOST_FS_LIST_PATH = `${MOBILE_HOST_FS_BASE_PATH}/list`;
export const MOBILE_HOST_FS_DOWNLOAD_PATH = `${MOBILE_HOST_FS_BASE_PATH}/download`;
export const MOBILE_HOST_FS_UPLOAD_PATH = `${MOBILE_HOST_FS_BASE_PATH}/upload`;

export const MOBILE_FILE_TRANSFER_MAX_BYTES = 500 * 1024 * 1024;
export const MOBILE_HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
export const MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS = 25_000;

export type HostFsRootKind = "shortcut" | "drive";
export type HostFsEntryKind = "directory" | "file";
export type HostFsSort = "mtime" | "name";

export interface HostFsRoot {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly kind: HostFsRootKind;
}

export interface HostFsBreadcrumb {
  readonly name: string;
  readonly path: string;
}

export interface HostFsEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: HostFsEntryKind;
  readonly size: number;
  readonly mtimeMs: number;
  readonly isImage: boolean;
}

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

export type FileTransferKind = "file" | "text";

export type FileTransferSourceClient =
  | "windows-desktop"
  | "web"
  | "ios"
  | "android"
  | "desktop"
  | "unknown";

export interface FileTransferItem {
  readonly id: string;
  readonly kind: FileTransferKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly textContent?: string | undefined;
  readonly textPreview?: string | undefined;
  readonly hasFullText?: boolean | undefined;
  readonly isImage: boolean;
  readonly sourceClient: FileTransferSourceClient;
  readonly sourceLabel: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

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

const VALID_SOURCE_CLIENTS: ReadonlySet<FileTransferSourceClient> = new Set([
  "windows-desktop",
  "web",
  "ios",
  "android",
  "desktop",
  "unknown",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError") return true;
  return /cancel|abort/iu.test(error.message);
}

function extractHttpStatusFromError(error: unknown): number | null {
  if (isRecord(error) && typeof error.status === "number") {
    return error.status;
  }
  if (!(error instanceof Error)) return null;
  const match = /\bHTTP\s+(\d{3})\b/iu.exec(error.message);
  if (!match?.[1]) return null;
  const code = Number.parseInt(match[1], 10);
  return Number.isFinite(code) ? code : null;
}

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer service intentionally uses concise Chinese status and error copy */
function readServerErrorMessage(
  payload: Record<string, unknown> | null,
  status: number,
  fallback: string,
): string {
  if (payload && typeof payload.error === "string" && payload.error.trim().length > 0) {
    return payload.error.trim();
  }
  if (payload && typeof payload.message === "string" && payload.message.trim().length > 0) {
    return payload.message.trim();
  }
  if (status === 413) {
    return "文件超过 500 MB 上限，无法上传。";
  }
  if (status === 401 || status === 403) {
    return "鉴权已过期或无权限，请检查主机连接状态。";
  }
  return `${fallback}（HTTP ${status}）。`;
}

export function resolveMobileSourceClient(os?: string): FileTransferSourceClient {
  if (os === "ios") return "ios";
  if (os === "android") return "android";
  return "unknown";
}

async function resolveDefaultSourceClientAsync(): Promise<FileTransferSourceClient> {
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

export function formatFileTransferSourceLabel(
  item: Pick<FileTransferItem, "sourceClient" | "sourceLabel">,
): string {
  const explicit = item.sourceLabel.trim();
  if (explicit.length > 0) return explicit;
  switch (item.sourceClient) {
    case "windows-desktop":
      return "Windows 桌面端";
    case "web":
      return "网页端";
    case "ios":
      return "iPhone / iPad";
    case "android":
      return "Android 手机";
    case "desktop":
      return "桌面端";
    default:
      return "其他设备";
  }
}

export function formatFileTransferSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) return `${Math.round(safe)} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatFileTransferExpiry(expiresAt: string, nowMs: number = Date.now()): string {
  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs)) return "";
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) return "已过期";
  const remainingMinutes = Math.floor(remainingMs / 60_000);
  if (remainingMinutes < 1) return "剩余不足 1 分钟";
  if (remainingMinutes < 60) return `剩余 ${remainingMinutes} 分钟`;
  const remainingHours = Math.floor(remainingMinutes / 60);
  if (remainingHours < 24) return `剩余 ${remainingHours} 小时`;
  const remainingDays = Math.ceil(remainingHours / 24);
  return `剩余 ${remainingDays} 天`;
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

export function parseFileTransferItem(raw: unknown): FileTransferItem | null {
  if (!isRecord(raw)) return null;
  const id = readString(raw.id).trim();
  if (id.length === 0) return null;
  const kind: FileTransferKind = raw.kind === "text" ? "text" : "file";
  const name = readString(raw.name).trim() || (kind === "text" ? "文本片段" : "未命名文件");
  const mimeType =
    readString(raw.mimeType).trim() ||
    (kind === "text" ? "text/plain; charset=utf-8" : "application/octet-stream");
  const sizeBytes = Math.max(0, readFiniteNumber(raw.sizeBytes, 0));
  const rawSource = readString(raw.sourceClient, "unknown") as FileTransferSourceClient;
  const sourceClient: FileTransferSourceClient = VALID_SOURCE_CLIENTS.has(rawSource)
    ? rawSource
    : "unknown";
  const textContent = typeof raw.textContent === "string" ? raw.textContent : undefined;
  const textPreview =
    typeof raw.textPreview === "string"
      ? raw.textPreview
      : textContent !== undefined
        ? textContent.slice(0, 200)
        : undefined;
  const hasFullText = typeof raw.hasFullText === "boolean" ? raw.hasFullText : undefined;
  const isImage =
    raw.isImage === true || (kind === "file" && mimeType.toLowerCase().startsWith("image/"));

  return {
    id,
    kind,
    name,
    mimeType,
    sizeBytes,
    ...(textContent !== undefined ? { textContent } : {}),
    ...(textPreview !== undefined ? { textPreview } : {}),
    ...(hasFullText !== undefined ? { hasFullText } : {}),
    isImage,
    sourceClient,
    sourceLabel: readString(raw.sourceLabel).trim(),
    createdAt: readString(raw.createdAt),
    expiresAt: readString(raw.expiresAt),
  };
}

export function needsFileTransferFullText(
  item: Pick<FileTransferItem, "kind" | "hasFullText" | "textContent">,
): boolean {
  return item.kind === "text" && item.hasFullText === true && item.textContent === undefined;
}

export function buildFileTransferTextPath(id: string): string {
  return `${MOBILE_FILE_TRANSFER_ITEMS_PATH}/${encodeURIComponent(id)}/text`;
}

export function buildFileTransferUploadPath(input: {
  readonly name: string;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly mimeType?: string | undefined;
}): string {
  const safeName = input.name.trim() || "file";
  const sourceClient = input.sourceClient ?? resolveMobileSourceClient();
  const params = new URLSearchParams();
  params.set("name", safeName);
  params.set("sourceClient", sourceClient);
  if (input.mimeType && input.mimeType.trim().length > 0) {
    params.set("mimeType", input.mimeType.trim());
  }
  return `${MOBILE_FILE_TRANSFER_UPLOAD_PATH}?${params.toString()}`;
}

export function buildFileTransferDownloadPath(
  id: string,
  options?: { readonly inline?: boolean | undefined },
): string {
  const encodedId = encodeURIComponent(id);
  const query = options?.inline ? "?inline=1" : "";
  return `${MOBILE_FILE_TRANSFER_ITEMS_PATH}/${encodedId}/download${query}`;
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
  const resolvedTarget = await resolveCustomDpopRequestTarget(connection);
  const url = buildFileTransferDownloadUrl({ httpBaseUrl: resolvedTarget.httpBaseUrl }, id, {
    inline: true,
  });
  if (!url) return null;
  const headers = await buildCustomRequestHeadersAsync(connection, {
    method: "GET",
    url,
    ...(resolvedTarget.accessToken !== null
      ? { accessTokenOverride: resolvedTarget.accessToken }
      : {}),
  });
  headers.Accept = "image/*,*/*;q=0.8";
  return {
    uri: url,
    headers,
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

export async function listMobileFileTransferItems(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferListResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_FILE_TRANSFER_ITEMS_PATH)
  ) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_FILE_TRANSFER_ITEMS_PATH,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "读取文件互传列表失败"),
      };
    }
    const items = Array.isArray(payload.items)
      ? payload.items
          .map(parseFileTransferItem)
          .filter((entry): entry is FileTransferItem => entry !== null)
      : [];
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      retentionDays: Math.max(1, Math.floor(readFiniteNumber(payload.retentionDays, 7))),
      maxFileBytes: Math.max(
        1,
        Math.floor(readFiniteNumber(payload.maxFileBytes, MOBILE_FILE_TRANSFER_MAX_BYTES)),
      ),
      items,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "读取文件互传列表失败，请检查网络。",
    };
  }
}

export async function sendMobileFileTransferText(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly text: string;
  readonly title?: string | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferItemResult> {
  if (input.text.trim().length === 0) {
    return { ok: false, error: "请输入要发送的文字内容。" };
  }
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_FILE_TRANSFER_TEXT_PATH)
  ) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  const resolvedSourceClient = input.sourceClient ?? (await resolveDefaultSourceClientAsync());
  const body: Record<string, unknown> = {
    text: input.text,
    sourceClient: resolvedSourceClient,
  };
  if (input.title && input.title.trim().length > 0) {
    body.title = input.title.trim();
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_FILE_TRANSFER_TEXT_PATH,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify(body),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "发送文字失败"),
      };
    }
    const item = parseFileTransferItem(payload.item);
    if (!item) {
      return { ok: false, statusCode: response.status, error: "服务端返回的文字条目格式异常。" };
    }
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      item,
    };
  } catch (error) {
    return {
      ok: false,
      aborted: input.signal?.aborted || isAbortLikeError(error),
      error: error instanceof Error ? error.message : "发送文字失败，请检查网络连接。",
    };
  }
}

export async function fetchMobileFileTransferItemText(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly id: string;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferTextResult> {
  const pathname = buildFileTransferTextPath(input.id);
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const rawBody = await response.text();
    const payload = parseJsonRecord(rawBody);
    if (payload !== null) {
      if (!response.ok || payload.ok === false) {
        return {
          ok: false,
          statusCode: response.status,
          error: readServerErrorMessage(payload, response.status, "读取完整文字内容失败"),
        };
      }
      const textContent =
        typeof payload.textContent === "string"
          ? payload.textContent
          : typeof payload.text === "string"
            ? payload.text
            : isRecord(payload.item) && typeof payload.item.textContent === "string"
              ? payload.item.textContent
              : null;
      if (textContent === null) {
        return {
          ok: false,
          statusCode: response.status,
          error: "服务端返回的文字内容格式异常。",
        };
      }
      return {
        ok: true,
        id: readString(payload.id, input.id),
        textContent,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(null, response.status, "读取完整文字内容失败"),
      };
    }
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/plain")) {
      return {
        ok: true,
        id: input.id,
        textContent: rawBody,
      };
    }
    return {
      ok: false,
      statusCode: response.status,
      error: "服务端返回的文字内容格式异常。",
    };
  } catch (error) {
    return {
      ok: false,
      aborted: input.signal?.aborted || isAbortLikeError(error),
      error: error instanceof Error ? error.message : "读取完整文字内容失败，请检查网络连接。",
    };
  }
}

export async function deleteMobileFileTransferItem(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly id: string;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferDeleteResult> {
  const pathname = `${MOBILE_FILE_TRANSFER_ITEMS_PATH}/${encodeURIComponent(input.id)}/delete`;
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: "{}",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "删除互传记录失败"),
      };
    }
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      deletedId: readString(payload.deletedId, input.id),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "删除互传记录失败，请检查网络连接。",
    };
  }
}

export async function clearMobileFileTransferItems(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly scope: "expired" | "all";
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferClearResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_FILE_TRANSFER_CLEAR_PATH)
  ) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_FILE_TRANSFER_CLEAR_PATH,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({ scope: input.scope }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "清理互传记录失败"),
      };
    }
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      deletedCount: Math.max(0, Math.floor(readFiniteNumber(payload.deletedCount, 0))),
      remainingCount: Math.max(0, Math.floor(readFiniteNumber(payload.remainingCount, 0))),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "清理互传记录失败，请检查网络连接。",
    };
  }
}

export async function waitForMobileFileTransferChange(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly sinceVersion: number;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferWaitResult> {
  const sinceVersion = Math.max(0, Math.floor(input.sinceVersion));
  const timeoutMs = Math.max(
    1_000,
    Math.min(60_000, Math.floor(input.timeoutMs ?? MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS)),
  );
  const pathname = `${MOBILE_FILE_TRANSFER_WAIT_PATH}?sinceVersion=${sinceVersion}&timeoutMs=${timeoutMs}`;
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "监听互传更新失败"),
      };
    }
    return {
      ok: true,
      changed: payload.changed === true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, sinceVersion))),
    };
  } catch (error) {
    return {
      ok: false,
      aborted: input.signal?.aborted || isAbortLikeError(error),
      error: error instanceof Error ? error.message : "监听互传更新失败。",
    };
  }
}

function normalizeProgress(
  transferredRaw: number | bigint,
  totalRaw: number | bigint,
): MobileFileTransferProgress {
  const bytesTransferred = Math.max(0, Number(transferredRaw) || 0);
  const totalBytes = Number(totalRaw) > 0 ? Number(totalRaw) : 0;
  const fraction = totalBytes > 0 ? Math.max(0, Math.min(1, bytesTransferred / totalBytes)) : null;
  return { bytesTransferred, totalBytes, fraction };
}

export interface NativeUploadTaskLike {
  uploadAsync: () => Promise<{ readonly status: number; readonly body: string }>;
  release: () => void;
}

export interface NativeUploadFileLike {
  createUploadTask: (
    url: string,
    options: {
      httpMethod: "POST";
      uploadType: unknown;
      headers: Record<string, string>;
      sessionType: "foreground";
      signal?: AbortSignal | undefined;
      onProgress?:
        | ((progress: { bytesSent: number | bigint; totalBytes: number | bigint }) => void)
        | undefined;
    },
  ) => NativeUploadTaskLike;
}

export interface NativeUploadFsModuleLike {
  readonly UploadType: {
    readonly BINARY_CONTENT: unknown;
  };
  readonly File: new (uri: string) => NativeUploadFileLike;
}

export async function runFileUploadWithExpoFs(
  expoFs: NativeUploadFsModuleLike,
  input: MobileFileTransferUploadTransportInput,
): Promise<MobileFileTransferUploadTransportOutput> {
  const { File, UploadType } = expoFs;
  const file = new File(input.fileUri);
  const task = file.createUploadTask(input.url, {
    httpMethod: "POST",
    uploadType: UploadType.BINARY_CONTENT,
    headers: { ...input.headers },
    sessionType: "foreground",
    signal: input.signal,
    ...(input.onProgress
      ? {
          onProgress: ({ bytesSent, totalBytes }) => {
            // Native Int64 progress counts can arrive as BigInt through expo-modules-jsi.
            input.onProgress?.(normalizeProgress(bytesSent, totalBytes));
          },
        }
      : {}),
  });
  try {
    const result = await task.uploadAsync();
    return {
      status: result.status,
      body: result.body,
    };
  } finally {
    try {
      task.release();
    } catch {
      // Ignore native handle cleanup errors so the primary upload result or error is preserved.
    }
  }
}

async function runNativeFileUpload(
  input: MobileFileTransferUploadTransportInput,
): Promise<MobileFileTransferUploadTransportOutput> {
  const expoFs = await import("expo-file-system");
  return runFileUploadWithExpoFs(expoFs as unknown as NativeUploadFsModuleLike, input);
}

async function readNativeFileSizeBytes(fileUri: string): Promise<number | null> {
  try {
    const { File } = await import("expo-file-system");
    const file = new File(fileUri);
    const size = Number(file.size);
    return Number.isFinite(size) && size >= 0 ? size : null;
  } catch {
    return null;
  }
}

export interface PersistentDownloadDirectoryLike {
  readonly uri: string;
  readonly exists: boolean;
  create: (options?: { idempotent?: boolean; intermediates?: boolean }) => void;
  delete: () => void;
}

export interface PersistentDownloadFileLike {
  readonly uri: string;
  readonly exists: boolean;
  readonly size: number | bigint;
  create: (options?: { intermediates?: boolean; overwrite?: boolean }) => void;
  write: (content: string) => Promise<void> | void;
  delete: () => void;
}

export interface PersistentDownloadTaskLike {
  downloadAsync: () => Promise<PersistentDownloadFileLike | null>;
  release: () => void;
}

export interface PersistentDownloadFsModuleLike {
  readonly Paths: {
    readonly document: PersistentDownloadDirectoryLike;
    readonly cache: PersistentDownloadDirectoryLike;
  };
  readonly Directory: new (
    ...uris: ReadonlyArray<string | PersistentDownloadDirectoryLike>
  ) => PersistentDownloadDirectoryLike;
  readonly File: {
    new (
      ...uris: ReadonlyArray<string | PersistentDownloadDirectoryLike | PersistentDownloadFileLike>
    ): PersistentDownloadFileLike;
    createDownloadTask: (
      url: string,
      destination: PersistentDownloadFileLike,
      options: {
        headers: Record<string, string>;
        sessionType: "foreground";
        signal?: AbortSignal | undefined;
        onProgress?:
          | ((progress: { bytesWritten: number | bigint; totalBytes: number | bigint }) => void)
          | undefined;
      },
    ) => PersistentDownloadTaskLike;
  };
}

export function buildPersistentDownloadBucketPath(itemId: string): {
  readonly rootDirName: string;
  readonly bucketId: string;
} {
  return {
    rootDirName: MOBILE_DOWNLOADED_FILES_DIR_NAME,
    bucketId: sanitizeFileTransferLocalName(itemId, "item"),
  };
}

export async function runFileDownloadWithExpoFs(
  expoFs: PersistentDownloadFsModuleLike,
  input: MobileFileTransferDownloadTransportInput,
  nowMs: number = Date.now(),
  publicStorage?: {
    readonly id: string;
    readonly saveFileToPublicDownloads: (
      uri: string,
      name: string,
      mimeType: string,
    ) => Promise<PublicDownloadInfo>;
    readonly deletePublicDownload: (uri: string) => Promise<boolean>;
  },
): Promise<MobileFileTransferDownloadTransportOutput> {
  const { Directory, File, Paths } = expoFs;
  const { rootDirName, bucketId } = buildPersistentDownloadBucketPath(input.itemId);
  const targetDir = new Directory(Paths.document, rootDirName, publicStorage?.id ?? bucketId);
  const stagingDir = publicStorage ? new Directory(Paths.cache, publicStorage.id) : targetDir;
  stagingDir.create({ idempotent: true, intermediates: true });
  try {
    const downloaded = await downloadFileWithExpoFs(File, stagingDir, input);
    const resolvedMimeType = input.mimeType?.trim() || inferDownloadedFileMimeType(input.fileName);
    input.signal?.throwIfAborted();
    const stored = publicStorage
      ? await publicStorage.saveFileToPublicDownloads(
          downloaded.uri,
          input.fileName,
          resolvedMimeType,
        )
      : null;
    const sizeBytes = stored?.sizeBytes ?? Math.max(0, readFiniteNumber(downloaded.size, 0));
    const metadata: DownloadedFileMetadata = {
      version: 1,
      bucketId,
      fileName: stored?.displayName ?? input.fileName,
      ...(input.originalName && input.originalName.trim().length > 0
        ? { originalName: input.originalName.trim() }
        : {}),
      source: input.source ?? inferDownloadedFileSourceFromBucket(bucketId),
      ...(input.originPath && input.originPath.trim().length > 0
        ? { originPath: input.originPath.trim() }
        : {}),
      ...(input.sourceLabel && input.sourceLabel.trim().length > 0
        ? { sourceLabel: input.sourceLabel.trim() }
        : {}),
      mimeType: resolvedMimeType,
      ...(sizeBytes > 0 ? { sizeBytes } : {}),
      downloadedAtMs: nowMs,
      ...(stored ? { publicDownloadUri: stored.uri } : {}),
    };

    try {
      if (stored) input.signal?.throwIfAborted();
      const metaFile = new File(targetDir, MOBILE_DOWNLOADED_FILE_META_NAME);
      metaFile.create({ intermediates: true, overwrite: true });
      await metaFile.write(serializeDownloadedFileMetadata(metadata));
    } catch (error) {
      if (stored && publicStorage) {
        await publicStorage.deletePublicDownload(stored.uri).catch(() => {});
        if (targetDir.exists) targetDir.delete();
        throw error;
      }
      // The private file is discoverable even without metadata.
    }

    if (stored) return { localUri: stored.uri, fileName: stored.displayName };

    try {
      const legacyBucketDir = new Directory(
        Paths.cache,
        MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME,
        bucketId,
      );
      if (legacyBucketDir.exists) legacyBucketDir.delete();
    } catch {
      // Ignore legacy cache cleanup errors.
    }
    return { localUri: downloaded.uri };
  } finally {
    if (publicStorage && stagingDir.exists) {
      try {
        stagingDir.delete();
      } catch {
        // The system can reclaim the temporary download from the cache directory.
      }
    }
  }
}

async function downloadFileWithExpoFs(
  File: PersistentDownloadFsModuleLike["File"],
  stagingDir: PersistentDownloadDirectoryLike,
  input: MobileFileTransferDownloadTransportInput,
): Promise<PersistentDownloadFileLike> {
  const destination = new File(stagingDir, input.fileName);
  if (destination.exists) {
    destination.delete();
  }
  const task = File.createDownloadTask(input.url, destination, {
    headers: { ...input.headers },
    sessionType: "foreground",
    signal: input.signal,
    ...(input.onProgress
      ? {
          onProgress: ({ bytesWritten, totalBytes }) => {
            input.onProgress?.(normalizeProgress(bytesWritten, totalBytes));
          },
        }
      : {}),
  });

  try {
    const downloaded = await task.downloadAsync();
    if (!downloaded) throw new Error("下载已暂停或未完成。");
    return downloaded;
  } catch (error) {
    try {
      if (destination.exists) {
        destination.delete();
      }
    } catch {
      // Ignore cleanup errors for partial destination files.
    }
    throw error;
  } finally {
    task.release();
  }
}

async function runNativeFileDownload(
  input: MobileFileTransferDownloadTransportInput,
): Promise<MobileFileTransferDownloadTransportOutput> {
  const [expoFs, { getNativePlatformOS, requestAndroidLegacyStoragePermission }] =
    await Promise.all([import("expo-file-system"), import("./nativePlatform")]);
  const fs = expoFs as unknown as PersistentDownloadFsModuleLike;
  if (getNativePlatformOS() !== "android") return runFileDownloadWithExpoFs(fs, input);
  const granted = await requestAndroidLegacyStoragePermission();
  if (!granted) {
    throw new Error("请在系统设置里允许微光访问存储，再下载文件。");
  }
  const [native, { randomUUID }] = await Promise.all([
    getAndroidDownloadedFilesModule(),
    import("expo-crypto"),
  ]);
  return runFileDownloadWithExpoFs(fs, input, Date.now(), {
    id: `public-${randomUUID()}`,
    saveFileToPublicDownloads: (uri, name, mimeType) =>
      native.saveFileToPublicDownloads(uri, name, mimeType).catch(() => {
        throw new Error("无法保存到系统下载/Glimmer，请检查可用空间后重试。");
      }),
    deletePublicDownload: (uri) => native.deletePublicDownload(uri),
  });
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  if (!text || text.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function uploadMobileFileTransferItem(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fileUri: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | null | undefined;
  readonly maxFileBytes?: number | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
}): Promise<MobileFileTransferItemResult> {
  const maxFileBytes = input.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES;
  const knownSize =
    input.sizeBytes !== undefined && input.sizeBytes !== null
      ? input.sizeBytes
      : input.transport
        ? null
        : await readNativeFileSizeBytes(input.fileUri);
  if (knownSize !== null && knownSize > maxFileBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `文件超过 ${formatFileTransferSize(maxFileBytes)} 上限，无法上传。`,
    };
  }

  const resolvedSourceClient = input.sourceClient ?? (await resolveDefaultSourceClientAsync());
  const pathname = buildFileTransferUploadPath({
    name: input.name,
    sourceClient: resolvedSourceClient,
    mimeType: input.mimeType,
  });
  const initialUrl = input.connection
    ? buildCustomApiUrl(input.connection.httpBaseUrl, pathname)
    : null;
  if (!input.connection || !initialUrl) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  const runTransport = input.transport ?? runNativeFileUpload;

  try {
    const resolvedTarget = await resolveCustomDpopRequestTarget(input.connection, {
      signal: input.signal,
    });
    const resolvedInitialUrl =
      buildCustomApiUrl(resolvedTarget.httpBaseUrl, pathname) ?? initialUrl;
    const initialHeaders = await buildCustomRequestHeadersAsync(input.connection, {
      method: "POST",
      url: resolvedInitialUrl,
      ...(resolvedTarget.accessToken !== null
        ? { accessTokenOverride: resolvedTarget.accessToken }
        : {}),
    });
    initialHeaders["Content-Type"] = "application/octet-stream";

    let result = await runTransport({
      url: resolvedInitialUrl,
      fileUri: input.fileUri,
      headers: initialHeaders,
      signal: input.signal,
      onProgress: input.onProgress,
    });

    if (result.status === 401 && input.connection.dpop && !input.signal?.aborted) {
      const renewed = await refreshCustomDpopConnection(input.connection, {
        rejectedAccessToken: resolvedTarget.accessToken ?? input.connection.dpop.accessToken,
        reason: "unauthorized",
      });
      if (renewed && renewed.accessToken.trim().length > 0 && !input.signal?.aborted) {
        const retryBaseUrl =
          renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
            ? renewed.httpBaseUrl
            : resolvedTarget.httpBaseUrl;
        const retryUrl = buildCustomApiUrl(retryBaseUrl, pathname) ?? resolvedInitialUrl;
        const retryHeaders = await buildCustomRequestHeadersAsync(input.connection, {
          method: "POST",
          url: retryUrl,
          accessTokenOverride: renewed.accessToken,
        });
        retryHeaders["Content-Type"] = "application/octet-stream";
        result = await runTransport({
          url: retryUrl,
          fileUri: input.fileUri,
          headers: retryHeaders,
          signal: input.signal,
          onProgress: input.onProgress,
        });
      }
    }

    const payload = parseJsonRecord(result.body);
    if (result.status < 200 || result.status >= 300 || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: result.status,
        error: readServerErrorMessage(payload, result.status, "文件上传失败"),
      };
    }

    const item = parseFileTransferItem(payload.item);
    if (!item) {
      return { ok: false, statusCode: result.status, error: "服务端返回的文件条目格式异常。" };
    }
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      item,
    };
  } catch (error) {
    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(error);
    return {
      ok: false,
      aborted,
      error: aborted
        ? "已取消上传。"
        : error instanceof Error
          ? error.message
          : "文件上传失败，请检查网络连接。",
    };
  }
}

export async function downloadMobileFileTransferItem(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly item: Pick<FileTransferItem, "id" | "name"> &
    Partial<Pick<FileTransferItem, "mimeType" | "sourceClient" | "sourceLabel">>;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
}): Promise<MobileFileTransferDownloadResult> {
  const pathname = buildFileTransferDownloadPath(input.item.id);
  const initialUrl = input.connection
    ? buildCustomApiUrl(input.connection.httpBaseUrl, pathname)
    : null;
  if (!input.connection || !initialUrl) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  const fileName = sanitizeFileTransferLocalName(input.item.name, `file-${input.item.id}`);
  const resolvedSourceLabel =
    input.item.sourceClient !== undefined || input.item.sourceLabel !== undefined
      ? formatFileTransferSourceLabel({
          sourceClient: input.item.sourceClient ?? "unknown",
          sourceLabel: input.item.sourceLabel ?? "",
        })
      : undefined;
  const resolvedMimeType =
    input.item.mimeType && input.item.mimeType.trim().length > 0
      ? input.item.mimeType.trim()
      : inferDownloadedFileMimeType(fileName);
  const runTransport = input.transport ?? runNativeFileDownload;

  const executeAttempt = async (
    url: string,
    accessTokenOverride?: string,
  ): Promise<MobileFileTransferDownloadTransportOutput> => {
    const headers = await buildCustomRequestHeadersAsync(input.connection!, {
      method: "GET",
      url,
      ...(accessTokenOverride ? { accessTokenOverride } : {}),
    });
    headers.Accept = "*/*";
    return runTransport({
      url,
      itemId: input.item.id,
      fileName,
      headers,
      signal: input.signal,
      onProgress: input.onProgress,
      source: "dropbox",
      originalName: input.item.name,
      ...(resolvedSourceLabel !== undefined ? { sourceLabel: resolvedSourceLabel } : {}),
      mimeType: resolvedMimeType,
    });
  };

  const resolvedTarget = await resolveCustomDpopRequestTarget(input.connection, {
    signal: input.signal,
  });
  const resolvedInitialUrl = buildCustomApiUrl(resolvedTarget.httpBaseUrl, pathname) ?? initialUrl;

  try {
    const downloaded = await executeAttempt(
      resolvedInitialUrl,
      resolvedTarget.accessToken ?? undefined,
    );
    return {
      ok: true,
      localUri: downloaded.localUri,
      fileName: downloaded.fileName ?? fileName,
    };
  } catch (firstError) {
    const statusCode = extractHttpStatusFromError(firstError);
    if (statusCode === 401 && input.connection.dpop && !input.signal?.aborted) {
      try {
        const renewed = await refreshCustomDpopConnection(input.connection, {
          rejectedAccessToken: resolvedTarget.accessToken ?? input.connection.dpop.accessToken,
          reason: "unauthorized",
        });
        if (renewed && renewed.accessToken.trim().length > 0 && !input.signal?.aborted) {
          const retryBaseUrl =
            renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
              ? renewed.httpBaseUrl
              : resolvedTarget.httpBaseUrl;
          const retryUrl = buildCustomApiUrl(retryBaseUrl, pathname) ?? resolvedInitialUrl;
          const downloaded = await executeAttempt(retryUrl, renewed.accessToken);
          return {
            ok: true,
            localUri: downloaded.localUri,
            fileName: downloaded.fileName ?? fileName,
          };
        }
      } catch (retryError) {
        const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(retryError);
        const retryStatus = extractHttpStatusFromError(retryError) ?? undefined;
        return {
          ok: false,
          aborted,
          ...(retryStatus !== undefined ? { statusCode: retryStatus } : {}),
          error: aborted
            ? "已取消下载。"
            : retryError instanceof Error
              ? retryError.message
              : "文件下载失败，请检查网络连接。",
        };
      }
    }

    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(firstError);
    return {
      ok: false,
      aborted,
      ...(statusCode !== null ? { statusCode } : {}),
      error: aborted
        ? "已取消下载。"
        : statusCode === 401 || statusCode === 403
          ? "鉴权已过期或无权限，请检查主机连接状态。"
          : statusCode === 404
            ? "文件已不存在或已过期清理。"
            : firstError instanceof Error
              ? firstError.message
              : "文件下载失败，请检查网络连接。",
    };
  }
}

export function parseHostFsRoot(raw: unknown): HostFsRoot | null {
  if (!isRecord(raw)) return null;
  const id = readString(raw.id).trim();
  const label = readString(raw.label).trim();
  const path = readString(raw.path);
  const kind = raw.kind === "shortcut" || raw.kind === "drive" ? raw.kind : null;
  if (!id || !label || !path || !kind) return null;
  return { id, label, path, kind };
}

export function parseHostFsBreadcrumb(raw: unknown): HostFsBreadcrumb | null {
  if (!isRecord(raw)) return null;
  const name = readString(raw.name);
  const path = readString(raw.path);
  if (!name || !path) return null;
  return { name, path };
}

export function parseHostFsEntry(raw: unknown): HostFsEntry | null {
  if (!isRecord(raw)) return null;
  const name = readString(raw.name);
  const path = readString(raw.path);
  const kind = raw.kind === "directory" || raw.kind === "file" ? raw.kind : null;
  if (!name || !path || !kind) return null;
  return {
    name,
    path,
    kind,
    size: Math.max(0, readFiniteNumber(raw.size, 0)),
    mtimeMs: Math.max(0, readFiniteNumber(raw.mtimeMs, 0)),
    isImage: raw.isImage === true,
  };
}

export function buildHostFsListPath(input: {
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("path", input.path);
  const trimmedQuery = input.q?.trim() ?? "";
  if (trimmedQuery.length > 0) {
    params.set("q", trimmedQuery);
  }
  if (input.sort) {
    params.set("sort", input.sort);
  }
  if (input.cursor) params.set("cursor", input.cursor);
  if (typeof input.limit === "number" && Number.isFinite(input.limit) && input.limit > 0) {
    params.set("limit", String(Math.trunc(input.limit)));
  }
  if (typeof input.offset === "number" && Number.isFinite(input.offset) && input.offset >= 0) {
    params.set("offset", String(Math.trunc(input.offset)));
  }
  return `${MOBILE_HOST_FS_LIST_PATH}?${params.toString()}`;
}

export function buildHostFsDownloadPath(
  filePath: string,
  options?: { readonly inline?: boolean | undefined },
): string {
  const params = new URLSearchParams();
  params.set("path", filePath);
  if (options?.inline) {
    params.set("inline", "1");
  }
  return `${MOBILE_HOST_FS_DOWNLOAD_PATH}?${params.toString()}`;
}

export function buildHostFsUploadPath(input: {
  readonly dir: string;
  readonly name: string;
}): string {
  const params = new URLSearchParams();
  params.set("dir", input.dir);
  params.set("name", input.name.trim() || "file");
  return `${MOBILE_HOST_FS_UPLOAD_PATH}?${params.toString()}`;
}

export function formatHostFsModifiedTime(mtimeMs: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return "";
  return formatFileTransferTime(new Date(mtimeMs).toISOString(), nowMs);
}

function hashHostFsCacheKey(filePath: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < filePath.length; index += 1) {
    hash ^= filePath.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function startMobileHostFsRead(current: { current: AbortController | null }): AbortSignal {
  current.current?.abort();
  const controller = new AbortController();
  current.current = controller;
  return controller.signal;
}

export async function fetchMobileHostFsRoots(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileHostFsRootsResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_HOST_FS_ROOTS_PATH)
  ) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_HOST_FS_ROOTS_PATH,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.roots)) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "读取电脑快捷目录失败"),
      };
    }
    const roots = payload.roots
      .map(parseHostFsRoot)
      .filter((entry): entry is HostFsRoot => entry !== null);
    const defaultPath = readString(payload.defaultPath) || (roots[0]?.path ?? "");
    return {
      ok: true,
      roots,
      defaultPath,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "读取电脑快捷目录失败，请检查网络连接。",
    };
  }
}

export async function listMobileHostFsDirectory(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileHostFsListResult> {
  const pathname = buildHostFsListPath({
    path: input.path,
    q: input.q,
    sort: input.sort,
    cursor: input.cursor,
    limit: input.limit,
    offset: input.offset,
  });
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.entries)) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "读取电脑目录失败"),
      };
    }
    const breadcrumbs = Array.isArray(payload.breadcrumbs)
      ? payload.breadcrumbs
          .map(parseHostFsBreadcrumb)
          .filter((entry): entry is HostFsBreadcrumb => entry !== null)
      : [];
    const entries = payload.entries
      .map(parseHostFsEntry)
      .filter((entry): entry is HostFsEntry => entry !== null);
    const totalCount = Math.max(
      0,
      Math.floor(readFiniteNumber(payload.totalCount, entries.length)),
    );
    const skippedCount = Math.max(0, Math.floor(readFiniteNumber(payload.skippedCount, 0)));
    const offset =
      typeof payload.offset === "number" && Number.isFinite(payload.offset) && payload.offset >= 0
        ? Math.trunc(payload.offset)
        : input.offset !== undefined && Number.isFinite(input.offset) && input.offset >= 0
          ? Math.trunc(input.offset)
          : undefined;
    const limit =
      typeof payload.limit === "number" && Number.isFinite(payload.limit) && payload.limit > 0
        ? Math.trunc(payload.limit)
        : input.limit !== undefined && Number.isFinite(input.limit) && input.limit > 0
          ? Math.trunc(input.limit)
          : undefined;
    const hasMore =
      typeof payload.hasMore === "boolean"
        ? payload.hasMore
        : offset !== undefined
          ? offset + entries.length < totalCount
          : entries.length < totalCount;
    const truncated = typeof payload.truncated === "boolean" ? payload.truncated : undefined;
    return {
      ok: true,
      path: readString(payload.path, input.path),
      parentPath: typeof payload.parentPath === "string" ? payload.parentPath : null,
      breadcrumbs,
      entries,
      totalCount,
      skippedCount,
      ...(truncated !== undefined ? { truncated } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
      nextCursor: typeof payload.nextCursor === "string" ? payload.nextCursor : undefined,
      effectiveSort:
        payload.effectiveSort === "mtime" || payload.effectiveSort === "name"
          ? payload.effectiveSort
          : undefined,
      hasMore,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "读取电脑目录失败，请检查网络连接。",
    };
  }
}

export async function downloadMobileHostFsFile(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly filePath: string;
  readonly fileName: string;
  readonly mimeType?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
}): Promise<MobileFileTransferDownloadResult> {
  const pathname = buildHostFsDownloadPath(input.filePath);
  const initialUrl = input.connection
    ? buildCustomApiUrl(input.connection.httpBaseUrl, pathname)
    : null;
  if (!input.connection || !initialUrl) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  const safeFileName = sanitizeFileTransferLocalName(input.fileName, "file");
  const cacheBucketId = `host-${hashHostFsCacheKey(input.filePath)}`;
  const resolvedMimeType =
    input.mimeType && input.mimeType.trim().length > 0
      ? input.mimeType.trim()
      : inferDownloadedFileMimeType(safeFileName);
  const runTransport = input.transport ?? runNativeFileDownload;

  const executeAttempt = async (
    url: string,
    accessTokenOverride?: string,
  ): Promise<MobileFileTransferDownloadTransportOutput> => {
    const headers = await buildCustomRequestHeadersAsync(input.connection!, {
      method: "GET",
      url,
      ...(accessTokenOverride ? { accessTokenOverride } : {}),
    });
    headers.Accept = "*/*";
    return runTransport({
      url,
      itemId: cacheBucketId,
      fileName: safeFileName,
      headers,
      signal: input.signal,
      onProgress: input.onProgress,
      source: "host-fs",
      originPath: input.filePath,
      originalName: input.fileName,
      mimeType: resolvedMimeType,
    });
  };

  const resolvedTarget = await resolveCustomDpopRequestTarget(input.connection, {
    signal: input.signal,
  });
  const resolvedInitialUrl = buildCustomApiUrl(resolvedTarget.httpBaseUrl, pathname) ?? initialUrl;

  try {
    const downloaded = await executeAttempt(
      resolvedInitialUrl,
      resolvedTarget.accessToken ?? undefined,
    );
    return {
      ok: true,
      localUri: downloaded.localUri,
      fileName: downloaded.fileName ?? safeFileName,
    };
  } catch (firstError) {
    const statusCode = extractHttpStatusFromError(firstError);
    if (statusCode === 401 && input.connection.dpop && !input.signal?.aborted) {
      try {
        const renewed = await refreshCustomDpopConnection(input.connection, {
          rejectedAccessToken: resolvedTarget.accessToken ?? input.connection.dpop.accessToken,
          reason: "unauthorized",
        });
        if (renewed && renewed.accessToken.trim().length > 0 && !input.signal?.aborted) {
          const retryBaseUrl =
            renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
              ? renewed.httpBaseUrl
              : resolvedTarget.httpBaseUrl;
          const retryUrl = buildCustomApiUrl(retryBaseUrl, pathname) ?? resolvedInitialUrl;
          const downloaded = await executeAttempt(retryUrl, renewed.accessToken);
          return {
            ok: true,
            localUri: downloaded.localUri,
            fileName: downloaded.fileName ?? safeFileName,
          };
        }
      } catch (retryError) {
        const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(retryError);
        const retryStatus = extractHttpStatusFromError(retryError) ?? undefined;
        return {
          ok: false,
          aborted,
          ...(retryStatus !== undefined ? { statusCode: retryStatus } : {}),
          error: aborted
            ? "已取消下载。"
            : retryError instanceof Error
              ? retryError.message
              : "文件下载失败，请检查网络连接。",
        };
      }
    }

    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(firstError);
    return {
      ok: false,
      aborted,
      ...(statusCode !== null ? { statusCode } : {}),
      error: aborted
        ? "已取消下载。"
        : statusCode === 401 || statusCode === 403
          ? "没有权限下载该文件，或鉴权已过期。"
          : statusCode === 404
            ? "电脑端文件已不存在或已被移动。"
            : firstError instanceof Error
              ? firstError.message
              : "文件下载失败，请检查网络连接。",
    };
  }
}

export async function uploadMobileHostFsFile(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly dir: string;
  readonly fileUri: string;
  readonly name: string;
  readonly sizeBytes?: number | null | undefined;
  readonly maxFileBytes?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
}): Promise<MobileHostFsUploadResult> {
  const maxFileBytes = input.maxFileBytes ?? MOBILE_HOST_FS_MAX_UPLOAD_BYTES;
  const knownSize =
    input.sizeBytes !== undefined && input.sizeBytes !== null
      ? input.sizeBytes
      : input.transport
        ? null
        : await readNativeFileSizeBytes(input.fileUri);
  if (knownSize !== null && knownSize > maxFileBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `文件超过 ${formatFileTransferSize(maxFileBytes)} 上限，无法上传。`,
    };
  }

  const pathname = buildHostFsUploadPath({
    dir: input.dir,
    name: input.name,
  });
  const initialUrl = input.connection
    ? buildCustomApiUrl(input.connection.httpBaseUrl, pathname)
    : null;
  if (!input.connection || !initialUrl) {
    return { ok: false, error: "当前未连接到微光服务端。" };
  }

  const runTransport = input.transport ?? runNativeFileUpload;

  try {
    const resolvedTarget = await resolveCustomDpopRequestTarget(input.connection, {
      signal: input.signal,
    });
    const resolvedInitialUrl =
      buildCustomApiUrl(resolvedTarget.httpBaseUrl, pathname) ?? initialUrl;
    const initialHeaders = await buildCustomRequestHeadersAsync(input.connection, {
      method: "POST",
      url: resolvedInitialUrl,
      ...(resolvedTarget.accessToken !== null
        ? { accessTokenOverride: resolvedTarget.accessToken }
        : {}),
    });
    initialHeaders["Content-Type"] = "application/octet-stream";

    let result = await runTransport({
      url: resolvedInitialUrl,
      fileUri: input.fileUri,
      headers: initialHeaders,
      signal: input.signal,
      onProgress: input.onProgress,
    });

    if (result.status === 401 && input.connection.dpop && !input.signal?.aborted) {
      const renewed = await refreshCustomDpopConnection(input.connection, {
        rejectedAccessToken: resolvedTarget.accessToken ?? input.connection.dpop.accessToken,
        reason: "unauthorized",
      });
      if (renewed && renewed.accessToken.trim().length > 0 && !input.signal?.aborted) {
        const retryBaseUrl =
          renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
            ? renewed.httpBaseUrl
            : resolvedTarget.httpBaseUrl;
        const retryUrl = buildCustomApiUrl(retryBaseUrl, pathname) ?? resolvedInitialUrl;
        const retryHeaders = await buildCustomRequestHeadersAsync(input.connection, {
          method: "POST",
          url: retryUrl,
          accessTokenOverride: renewed.accessToken,
        });
        retryHeaders["Content-Type"] = "application/octet-stream";
        result = await runTransport({
          url: retryUrl,
          fileUri: input.fileUri,
          headers: retryHeaders,
          signal: input.signal,
          onProgress: input.onProgress,
        });
      }
    }

    const payload = parseJsonRecord(result.body);
    if (result.status < 200 || result.status >= 300 || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: result.status,
        error: readServerErrorMessage(payload, result.status, "上传到电脑目录失败"),
      };
    }

    const entry = parseHostFsEntry(payload.entry);
    if (!entry) {
      return { ok: false, statusCode: result.status, error: "服务端返回的文件信息格式异常。" };
    }
    const renamedFrom =
      typeof payload.renamedFrom === "string" && payload.renamedFrom.length > 0
        ? payload.renamedFrom
        : undefined;
    return {
      ok: true,
      entry,
      ...(renamedFrom !== undefined ? { renamedFrom } : {}),
    };
  } catch (error) {
    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(error);
    return {
      ok: false,
      aborted,
      error: aborted
        ? "已取消上传。"
        : error instanceof Error
          ? error.message
          : "上传到电脑目录失败，请检查网络连接。",
    };
  }
}
/* oxlint-enable t3code/no-untranslated-copy */
