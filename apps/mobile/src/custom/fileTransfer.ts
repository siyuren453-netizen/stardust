import { subscribeCustomEvents } from "./customEventsClient";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import {
  requestFileTransferList,
  readFileTransferResponse,
  isRecord,
  readString,
  readFiniteNumber,
} from "@t3tools/client-runtime/file-transfer/http";
import { nativeUploadSource, resumableUpload, RESUMABLE_UPLOAD_THRESHOLD } from "./resumableUpload";
import { parseFileTransferClearCount } from "@t3tools/shared/custom/file-transfer";
import type { EnvironmentId } from "@t3tools/contracts";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";
import { inferDownloadedFileMimeType } from "./downloadedFiles";
import type { FileTransferSourceClient, FileTransferItem } from "@t3tools/contracts/file-transfer";
import {
  MOBILE_FILE_TRANSFER_ITEMS_PATH,
  MOBILE_FILE_TRANSFER_TEXT_PATH,
  MOBILE_FILE_TRANSFER_CLEAR_PATH,
  MOBILE_FILE_TRANSFER_WAIT_PATH,
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
  type MobileFileTransferProgress,
  type MobileFileTransferListResult,
  type MobileFileTransferItemResult,
  type MobileFileTransferTextResult,
  type MobileFileTransferDeleteResult,
  type MobileFileTransferClearResult,
  type MobileFileTransferWaitResult,
  type MobileFileTransferDownloadResult,
  type MobileFileTransferUploadTransport,
  type MobileFileTransferDownloadTransport,
  isAbortLikeError,
  extractHttpStatusFromError,
  readServerErrorMessage,
  resolveDefaultSourceClientAsync,
  formatFileTransferSourceLabel,
  formatMobileFileTransferSizeLimitError,
  sanitizeFileTransferLocalName,
  parseFileTransferItem,
  buildFileTransferTextPath,
  buildFileTransferUploadPath,
  buildFileTransferDownloadPath,
} from "./fileTransferShared";
import {
  normalizeProgress,
  runNativeFileUpload,
  readNativeFileSizeBytes,
  runNativeFileDownload,
  parseJsonRecord,
  runMobileUpload,
  runMobileDownload,
} from "./fileTransferNative";
export {
  MOBILE_FILE_TRANSFER_BASE_PATH,
  MOBILE_FILE_TRANSFER_ITEMS_PATH,
  MOBILE_FILE_TRANSFER_UPLOAD_PATH,
  MOBILE_FILE_TRANSFER_TEXT_PATH,
  MOBILE_FILE_TRANSFER_CLEAR_PATH,
  MOBILE_FILE_TRANSFER_WAIT_PATH,
  MOBILE_HOST_FS_BASE_PATH,
  MOBILE_HOST_FS_ROOTS_PATH,
  MOBILE_HOST_FS_LIST_PATH,
  MOBILE_HOST_FS_DOWNLOAD_PATH,
  MOBILE_HOST_FS_UPLOAD_PATH,
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
  type MobileHostFsRootsResult,
  MOBILE_HOST_FS_DEFAULT_PAGE_SIZE,
  type MobileHostFsListResult,
  type MobileHostFsUploadResult,
  type MobileFileTransferProgress,
  type MobileFileTransferListResult,
  type MobileFileTransferItemResult,
  type MobileFileTransferTextResult,
  type MobileFileTransferDeleteResult,
  type MobileFileTransferClearResult,
  type MobileFileTransferWaitResult,
  type MobileFileTransferDownloadResult,
  type MobileFileTransferUploadTransportInput,
  type MobileFileTransferUploadTransportOutput,
  type MobileFileTransferUploadTransport,
  type MobileFileTransferDownloadTransportInput,
  type MobileFileTransferDownloadTransportOutput,
  type MobileFileTransferDownloadTransport,
  resolveMobileSourceClient,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  sanitizeFileTransferLocalName,
  parseFileTransferItem,
  needsFileTransferFullText,
  buildFileTransferTextPath,
  buildFileTransferUploadPath,
  buildFileTransferDownloadPath,
  buildFileTransferDownloadUrl,
  buildFileTransferImageSourceAsync,
  attachMobileDpopRefresher,
  resolveMobileFileTransferConnection,
} from "./fileTransferShared";
export {
  type NativeUploadTaskLike,
  type NativeUploadFileLike,
  type NativeUploadFsModuleLike,
  runFileUploadWithExpoFs,
  type PersistentDownloadDirectoryLike,
  type PersistentDownloadFileLike,
  type PersistentDownloadTaskLike,
  type PersistentDownloadFsModuleLike,
  buildPersistentDownloadBucketPath,
  runFileDownloadWithExpoFs,
} from "./fileTransferNative";
export {
  parseHostFsRoot,
  parseHostFsEntry,
  buildHostFsListPath,
  buildHostFsDownloadPath,
  buildHostFsUploadPath,
  formatHostFsModifiedTime,
  startMobileHostFsRead,
  fetchMobileHostFsRoots,
  listMobileHostFsDirectory,
  downloadMobileHostFsFile,
  uploadMobileHostFsFile,
} from "./fileTransferHost";
export {
  formatFileTransferSize,
  formatFileTransferExpiry,
} from "@t3tools/shared/custom/file-transfer";
export type {
  HostFsRootKind,
  HostFsEntryKind,
  HostFsSort,
  HostFsRoot,
  HostFsBreadcrumb,
  HostFsEntry,
} from "@t3tools/contracts/file-transfer";
export type {
  FileTransferItemKind as FileTransferKind,
  FileTransferSourceClient,
  FileTransferItem,
} from "@t3tools/contracts/file-transfer";
export { parseHostFsBreadcrumb } from "@t3tools/client-runtime/file-transfer/http";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer service intentionally uses concise Chinese status and error copy */

export async function listMobileFileTransferItems(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFileTransferListResult> {
  const connection = input.connection;
  if (!connection || !buildCustomApiUrl(connection.httpBaseUrl, MOBILE_FILE_TRANSFER_ITEMS_PATH)) {
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const result = await requestFileTransferList(
      (pathname) =>
        fetchCustomApi({
          connection,
          pathname,
          method: "GET",
          fetchImpl: input.fetchImpl,
          signal: input.signal,
        }),
      parseFileTransferItem,
      true,
    );
    if (!result.ok) {
      return {
        ok: false,
        statusCode: result.status,
        error: readServerErrorMessage(result.payload, result.status, "读取文件互传列表失败"),
      };
    }
    const { payload, items } = result;
    return transferList(payload, items);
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
    return { ok: false, error: "当前未连接任何环境。" };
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
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname: MOBILE_FILE_TRANSFER_TEXT_PATH,
        method: "POST",
        includeJsonContentType: true,
        body: JSON.stringify(body),
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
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
    return { ok: false, error: "当前未连接任何环境。" };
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
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname,
        method: "POST",
        includeJsonContentType: true,
        body: "{}",
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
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
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname: MOBILE_FILE_TRANSFER_CLEAR_PATH,
        method: "POST",
        includeJsonContentType: true,
        body: JSON.stringify({ scope: input.scope }),
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "清理互传记录失败"),
      };
    }
    const rawRemovedCount = parseFileTransferClearCount(payload);
    return {
      ok: true,
      version: Math.max(0, Math.floor(readFiniteNumber(payload.version, 0))),
      deletedCount: Math.max(0, Math.floor(readFiniteNumber(rawRemovedCount, 0))),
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
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname,
        method: "GET",
        timeoutMs: timeoutMs + 10_000,
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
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

export async function uploadMobileFileTransferItem(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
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
      error: formatMobileFileTransferSizeLimitError(maxFileBytes),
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
    return { ok: false, error: "当前未连接任何环境。" };
  }

  const runTransport = input.transport ?? runNativeFileUpload;

  try {
    const chunked =
      knownSize !== null && knownSize > RESUMABLE_UPLOAD_THRESHOLD && !input.transport
        ? await resumableUpload(
            {
              connection: input.connection,
              environmentId: input.environmentId,
              fileUri: input.fileUri,
              metadata: {
                name: input.name,
                sizeBytes: knownSize,
                ...(input.mimeType ? { mimeType: input.mimeType } : {}),
                sourceClient: resolvedSourceClient,
              },
              signal: input.signal,
              onProgress: (bytes) => input.onProgress?.(normalizeProgress(bytes, knownSize)),
            },
            await nativeUploadSource(input.fileUri),
          )
        : null;

    const result = chunked
      ? { status: chunked.status, body: await chunked.text() }
      : await runMobileUpload({ ...input, connection: input.connection }, pathname, runTransport);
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
    const statusCode = extractHttpStatusFromError(error);
    return {
      ok: false,
      aborted,
      ...(statusCode === null ? {} : { statusCode }),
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
    return { ok: false, error: "当前未连接任何环境。" };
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

  try {
    const downloaded = await runMobileDownload(
      input.connection,
      pathname,
      {
        itemId: input.item.id,
        fileName,
        signal: input.signal,
        onProgress: input.onProgress,
        source: "dropbox",
        originalName: input.item.name,
        ...(resolvedSourceLabel !== undefined ? { sourceLabel: resolvedSourceLabel } : {}),
        mimeType: resolvedMimeType,
      },
      runTransport,
    );
    return { ok: true, localUri: downloaded.localUri, fileName: downloaded.fileName ?? fileName };
  } catch (firstError) {
    const statusCode = extractHttpStatusFromError(firstError);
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

export async function fetchMobileFileTransferPreviewCacheFile(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly item: Pick<FileTransferItem, "id" | "name"> &
    Partial<Pick<FileTransferItem, "mimeType">>;
  readonly signal?: AbortSignal | undefined;
}): Promise<
  | {
      readonly ok: true;
      readonly localUri: string;
      readonly mimeType: string;
      readonly fileName: string;
    }
  | { readonly ok: false; readonly aborted?: boolean; readonly error: string }
> {
  if (!input.connection) {
    return { ok: false, error: m(msg("Not connected to any computer.")) };
  }
  const safeName = sanitizeFileTransferLocalName(input.item.name, `preview-${input.item.id}`);
  const resolvedMimeType =
    input.item.mimeType && input.item.mimeType.trim().length > 0
      ? input.item.mimeType.trim()
      : inferDownloadedFileMimeType(safeName);
  try {
    const { Directory, File, Paths } = await import("expo-file-system");
    const dir = new Directory(Paths.cache, "transfer-preview");
    if (!dir.exists) {
      dir.create({ idempotent: true, intermediates: true });
    }
    const cacheFileName = `${input.item.id.replace(/[^a-zA-Z0-9_-]+/gu, "_")}_${safeName}`;
    const file = new File(dir, cacheFileName);
    if (file.exists && (file.size ?? 0) > 0) {
      return {
        ok: true,
        localUri: file.uri,
        mimeType: resolvedMimeType,
        fileName: input.item.name,
      };
    }
    const pathname = buildFileTransferDownloadPath(input.item.id);
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      timeoutMs: 60_000,
      signal: input.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        error:
          response.status === 404
            ? m(msg("This file no longer exists or has expired."))
            : response.status === 401 || response.status === 403
              ? m(msg("Authorization expired or denied. Check the computer connection."))
              : m(msg("Could not load preview (HTTP {status}).", { status: response.status })),
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    file.write(bytes);
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() || resolvedMimeType;
    return {
      ok: true,
      localUri: file.uri,
      mimeType: contentType,
      fileName: input.item.name,
    };
  } catch (error) {
    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(error);
    return {
      ok: false,
      aborted,
      error: aborted
        ? m(msg("Preview cancelled."))
        : error instanceof Error
          ? error.message
          : m(msg("Could not load preview. Check your network connection.")),
    };
  }
}

/* oxlint-enable t3code/no-untranslated-copy */

function transferList(
  payload: Record<string, unknown>,
  items: readonly FileTransferItem[],
): Extract<MobileFileTransferListResult, { ok: true }> {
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
}

export function subscribeTransferList(
  connection: CustomServerConnection,
  onList: (list: MobileFileTransferListResult) => void,
) {
  return subscribeCustomEvents(connection, "file-transfer", {
    poll: (signal) => listMobileFileTransferItems({ connection, signal }),
    interval: () => 5000,
    refreshOnEvent: (raw) => !isRecord(raw) || !Array.isArray(raw.items),
    receive: (raw) => {
      if (!isRecord(raw)) return;
      if (Array.isArray(raw.items))
        onList(
          transferList(
            raw,
            raw.items.map(parseFileTransferItem).filter((x) => x !== null),
          ),
        );
      else if (raw.ok === false && typeof raw.error === "string")
        onList({ ok: false, error: raw.error });
    },
  });
}
