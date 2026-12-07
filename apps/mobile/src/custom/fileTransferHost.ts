import {
  parseHostFsBreadcrumb,
  readFileTransferResponse,
  readString,
  readFiniteNumber,
  parseHostFsRoot as parseRoot,
  parseHostFsEntry as parseEntry,
} from "@t3tools/client-runtime/file-transfer/http";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";
import { inferDownloadedFileMimeType } from "./downloadedFiles";
import type {
  HostFsSort,
  HostFsRoot,
  HostFsBreadcrumb,
  HostFsEntry,
} from "@t3tools/contracts/file-transfer";
import {
  MOBILE_HOST_FS_ROOTS_PATH,
  MOBILE_HOST_FS_LIST_PATH,
  MOBILE_HOST_FS_DOWNLOAD_PATH,
  MOBILE_HOST_FS_UPLOAD_PATH,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  type MobileHostFsRootsResult,
  type MobileHostFsListResult,
  type MobileHostFsUploadResult,
  type MobileFileTransferProgress,
  type MobileFileTransferDownloadResult,
  type MobileFileTransferUploadTransport,
  type MobileFileTransferDownloadTransport,
  isAbortLikeError,
  extractHttpStatusFromError,
  readServerErrorMessage,
  formatFileTransferTime,
  formatMobileFileTransferSizeLimitError,
  sanitizeFileTransferLocalName,
} from "./fileTransferShared";
import {
  runNativeFileUpload,
  readNativeFileSizeBytes,
  runNativeFileDownload,
  parseJsonRecord,
  runMobileUpload,
  runMobileDownload,
  normalizeProgress,
} from "./fileTransferNative";
import { nativeUploadSource, resumableUpload, RESUMABLE_UPLOAD_THRESHOLD } from "./resumableUpload";

const HOST_TRANSFER_ERRORS = {
  disconnected: "当前未连接任何环境。",
  rootsUnavailable: "读取电脑快捷目录失败，请检查网络连接。",
  directoryUnavailable: "读取电脑目录失败，请检查网络连接。",
  downloadCancelled: "已取消下载。",
  downloadUnauthorized: "没有权限下载该文件，或鉴权已过期。",
  fileMissing: "电脑端文件已不存在或已被移动。",
  downloadFailed: "文件下载失败，请检查网络连接。",
  invalidUploadResponse: "服务端返回的文件信息格式异常。",
  uploadCancelled: "已取消上传。",
  uploadFailed: "上传到电脑目录失败，请检查网络连接。",
} as const;

export function parseHostFsRoot(raw: unknown): HostFsRoot | null {
  return parseRoot(raw, true);
}

export function parseHostFsEntry(raw: unknown): HostFsEntry | null {
  return parseEntry(raw, false);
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
    return { ok: false, error: HOST_TRANSFER_ERRORS.disconnected };
  }

  try {
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname: MOBILE_HOST_FS_ROOTS_PATH,
        method: "GET",
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.roots)) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(payload, response.status, "读取电脑快捷目录失败"),
      };
    }
    const roots = payload.roots
      .map((root) => parseHostFsRoot(root))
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
      error: error instanceof Error ? error.message : HOST_TRANSFER_ERRORS.rootsUnavailable,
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
    return { ok: false, error: HOST_TRANSFER_ERRORS.disconnected };
  }

  try {
    const { response, payload } = await readFileTransferResponse(
      fetchCustomApi({
        connection: input.connection,
        pathname,
        method: "GET",
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      }),
    );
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
      .map((entry) => parseHostFsEntry(entry))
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
      error: error instanceof Error ? error.message : HOST_TRANSFER_ERRORS.directoryUnavailable,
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
    return { ok: false, error: HOST_TRANSFER_ERRORS.disconnected };
  }

  const safeFileName = sanitizeFileTransferLocalName(input.fileName, "file");
  const cacheBucketId = `host-${hashHostFsCacheKey(input.filePath)}`;
  const resolvedMimeType =
    input.mimeType && input.mimeType.trim().length > 0
      ? input.mimeType.trim()
      : inferDownloadedFileMimeType(safeFileName);
  const runTransport = input.transport ?? runNativeFileDownload;

  try {
    const downloaded = await runMobileDownload(
      input.connection,
      pathname,
      {
        itemId: cacheBucketId,
        fileName: safeFileName,
        signal: input.signal,
        onProgress: input.onProgress,
        source: "host-fs",
        originPath: input.filePath,
        originalName: input.fileName,
        mimeType: resolvedMimeType,
      },
      runTransport,
    );
    return {
      ok: true,
      localUri: downloaded.localUri,
      fileName: downloaded.fileName ?? safeFileName,
    };
  } catch (firstError) {
    const statusCode = extractHttpStatusFromError(firstError);
    const aborted = Boolean(input.signal?.aborted) || isAbortLikeError(firstError);
    return {
      ok: false,
      aborted,
      ...(statusCode !== null ? { statusCode } : {}),
      error: aborted
        ? HOST_TRANSFER_ERRORS.downloadCancelled
        : statusCode === 401 || statusCode === 403
          ? HOST_TRANSFER_ERRORS.downloadUnauthorized
          : statusCode === 404
            ? HOST_TRANSFER_ERRORS.fileMissing
            : firstError instanceof Error
              ? firstError.message
              : HOST_TRANSFER_ERRORS.downloadFailed,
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
      error: formatMobileFileTransferSizeLimitError(maxFileBytes),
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
    return { ok: false, error: HOST_TRANSFER_ERRORS.disconnected };
  }

  const runTransport = input.transport ?? runNativeFileUpload;

  try {
    const chunked =
      knownSize !== null && knownSize > RESUMABLE_UPLOAD_THRESHOLD && !input.transport
        ? await resumableUpload(
            {
              connection: input.connection,
              fileUri: input.fileUri,
              basePath: MOBILE_HOST_FS_UPLOAD_PATH,
              metadata: { dir: input.dir, name: input.name, sizeBytes: knownSize },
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
        error: readServerErrorMessage(payload, result.status, "上传到电脑目录失败"),
      };
    }

    const entry = parseHostFsEntry(payload.entry);
    if (!entry) {
      return {
        ok: false,
        statusCode: result.status,
        error: HOST_TRANSFER_ERRORS.invalidUploadResponse,
      };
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
        ? HOST_TRANSFER_ERRORS.uploadCancelled
        : error instanceof Error
          ? error.message
          : HOST_TRANSFER_ERRORS.uploadFailed,
    };
  }
}
