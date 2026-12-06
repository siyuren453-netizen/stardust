import {
  FILE_TRANSFER_API_BASE,
  DEFAULT_MAX_FILE_BYTES,
  requestFileTransferList,
  readFileTransferResponse,
  isAuthFailureStatus,
  parseFileTransferItem,
  readServerErrorMessage,
  isAbortLikeError,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import { fetchWebCustomApi } from "./customHttpClient";
import { fileTransferText } from "./i18n/fileTransferText";
import {
  parseFileTransferClearCount,
  type FileTransferSourceClient,
  type FileTransferItem,
  type FileTransferListPayload,
} from "@t3tools/shared/custom/file-transfer";
import {
  buildFileTransferDownloadUrl,
  buildFileTransferUploadUrl,
  buildFileTransferTextUrl,
} from "./fileTransferUrls";
import { notifyAuthRecoveredSubscriptions } from "./fileTransferEvents";
import {
  detectFileTransferSourceClient,
  formatFileTransferBytes,
} from "./fileTransferPresentation";
import {
  type FileTransferUploadProgress,
  resolveDirectCookieUrl,
  createXhrUploadFetchImpl,
  requestFileTransferDownloadTicket,
  triggerAnchorDownload,
} from "./fileTransferTransport";

const DEFAULT_RETENTION_DAYS = 7;

export type FileTransferListResult =
  | { readonly ok: true; readonly data: FileTransferListPayload }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export type FileTransferUploadResult =
  | { readonly ok: true; readonly version: number; readonly item: FileTransferItem }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface FileTransferUploadHandle {
  readonly promise: Promise<FileTransferUploadResult>;
  readonly cancel: () => void;
}

export type FileTransferSendTextResult =
  | { readonly ok: true; readonly version: number; readonly item: FileTransferItem }
  | { readonly ok: false; readonly error: string };

export type FileTransferDeleteResult =
  | { readonly ok: true; readonly version: number; readonly deletedId: string }
  | { readonly ok: false; readonly error: string };

export type FileTransferClearResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly deletedCount: number;
      readonly remainingCount: number;
    }
  | { readonly ok: false; readonly error: string };

export type FileTransferRevealResult =
  | { readonly ok: true; readonly localPath: string }
  | { readonly ok: false; readonly error: string };

export type FileTransferDownloadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export type FileTransferTextContentResult =
  | {
      readonly ok: true;
      readonly id: string;
      readonly textContent: string;
      readonly textSizeBytes: number;
    }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export type FileTransferImageSrcResult =
  | { readonly ok: true; readonly src: string; readonly revoke: (() => void) | null }
  | { readonly ok: false; readonly aborted?: boolean | undefined };

export async function listFileTransferItems(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FileTransferListResult> {
  try {
    const result = await requestFileTransferList(
      (pathname) =>
        fetchWebCustomApi(pathname, {
          method: "GET",
          environmentId: options?.environmentId,
          headers: { Accept: "application/json" },
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        }),
      parseFileTransferItem,
    );
    if (!result.ok) {
      return {
        ok: false,
        error: readServerErrorMessage(result.payload, fileTransferText("List load error")),
      };
    }
    const { payload, items } = result;
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      data: {
        version: typeof payload.version === "number" ? payload.version : 0,
        retentionDays:
          typeof payload.retentionDays === "number" && payload.retentionDays > 0
            ? payload.retentionDays
            : DEFAULT_RETENTION_DAYS,
        maxFileBytes:
          typeof payload.maxFileBytes === "number" && payload.maxFileBytes > 0
            ? payload.maxFileBytes
            : DEFAULT_MAX_FILE_BYTES,
        items,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("List network error") };
  }
}

export function uploadFileTransferFile(
  file: File,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly sourceClient?: FileTransferSourceClient | undefined;
    readonly maxFileBytes?: number | undefined;
    readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
  },
): FileTransferUploadHandle {
  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (file.size > maxFileBytes) {
    return {
      promise: Promise.resolve({
        ok: false,
        status: 413,
        error: fileTransferText("File too large", {
          name: file.name,
          limit: formatFileTransferBytes(maxFileBytes),
        }),
      }),
      cancel: () => {},
    };
  }

  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };

  const promise = (async (): Promise<FileTransferUploadResult> => {
    try {
      const sourceClient = options?.sourceClient ?? detectFileTransferSourceClient();
      const pathname = buildFileTransferUploadUrl({
        fileName: file.name || "file",
        mimeType: file.type || "application/octet-stream",
        sourceClient,
      });
      const response = await fetchWebCustomApi(pathname, {
        method: "POST",
        environmentId: options?.environmentId,
        headers: {
          "Content-Type": "application/octet-stream",
          Accept: "application/json",
        },
        body: file,
        timeoutMs: 0,
        signal: controller.signal,
        fetchImpl: createXhrUploadFetchImpl(file, options?.onProgress),
      });
      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

      if (response.status === 413) {
        return {
          ok: false,
          status: 413,
          error: readServerErrorMessage(
            payload,
            fileTransferText("File too large", {
              name: file.name,
              limit: formatFileTransferBytes(maxFileBytes),
            }),
          ),
        };
      }

      if (isAuthFailureStatus(response.status)) {
        return {
          ok: false,
          status: response.status,
          error: readServerErrorMessage(payload, fileTransferText("Upload auth error")),
        };
      }

      const item = payload ? parseFileTransferItem(payload.item) : null;
      if (response.ok && payload?.ok === true && item) {
        options?.onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
        return {
          ok: true,
          version: typeof payload.version === "number" ? payload.version : 0,
          item,
        };
      }

      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Upload server error")),
      };
    } catch (error) {
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
      }
      return { ok: false, error: fileTransferText("Upload network error") };
    }
  })();

  return { promise, cancel };
}

export async function sendFileTransferText(input: {
  readonly text: string;
  readonly title?: string | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<FileTransferSendTextResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/text`, {
        method: "POST",
        environmentId: input.environmentId,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          text: input.text,
          ...(input.title ? { title: input.title } : {}),
          sourceClient: input.sourceClient ?? detectFileTransferSourceClient(),
        }),
      }),
    );
    const item = payload ? parseFileTransferItem(payload.item) : null;
    if (!response.ok || !payload || payload.ok !== true || !item) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Text send error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      item,
    };
  } catch {
    return { ok: false, error: fileTransferText("Text send error") };
  }
}

export async function deleteFileTransferItem(
  id: string,
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferDeleteResult> {
  try {
    const response = await fetchWebCustomApi(
      `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/delete`,
      {
        method: "POST",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
      },
    );
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Delete error")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      deletedId: typeof payload.deletedId === "string" ? payload.deletedId : id,
    };
  } catch {
    return { ok: false, error: fileTransferText("Delete error") };
  }
}

export async function clearFileTransferItems(
  scope: "expired" | "all",
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferClearResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/clear`, {
        method: "POST",
        environmentId: options?.environmentId,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ scope }),
      }),
    );
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Clear error")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      deletedCount: parseFileTransferClearCount(payload) ?? 0,
      remainingCount: typeof payload.remainingCount === "number" ? payload.remainingCount : 0,
    };
  } catch {
    return { ok: false, error: fileTransferText("Clear error") };
  }
}

export async function revealFileTransferItem(
  id: string,
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferRevealResult> {
  try {
    const response = await fetchWebCustomApi(
      `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/reveal`,
      {
        method: "POST",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
      },
    );
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Reveal failed")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      localPath: typeof payload.localPath === "string" ? payload.localPath : "",
    };
  } catch {
    return { ok: false, error: fileTransferText("Reveal failed") };
  }
}

export async function fetchFileTransferItemText(
  id: string,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferTextContentResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(buildFileTransferTextUrl(id), {
        method: "GET",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
        ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      }),
    );
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      typeof payload.textContent !== "string"
    ) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("List load error")),
      };
    }
    const textSizeBytes =
      typeof payload.textSizeBytes === "number" && Number.isFinite(payload.textSizeBytes)
        ? Math.max(0, Math.trunc(payload.textSizeBytes))
        : payload.textContent.length;
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      id: typeof payload.id === "string" ? payload.id : id,
      textContent: payload.textContent,
      textSizeBytes,
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("List network error") };
  }
}

export async function downloadFileTransferItem(
  item: FileTransferItem,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferDownloadResult> {
  try {
    const pathname = buildFileTransferDownloadUrl(item.id);
    const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

    if (directCookieUrl !== null) {
      // Cookie-authenticated web clients download directly via anchor so large files stream to disk.
      triggerAnchorDownload(directCookieUrl, item.name);
      return { ok: true };
    }

    // Mint a short-lived download ticket so Electron and explicit-auth browsers stream directly to disk without buffering Blobs in renderer heap.
    const ticketResult = await requestFileTransferDownloadTicket(
      { kind: "dropbox", itemId: item.id },
      { environmentId: options?.environmentId, signal: options?.signal },
    );
    if (!ticketResult.ok) {
      return { ok: false, error: ticketResult.error };
    }
    triggerAnchorDownload(ticketResult.url, item.name);
    return { ok: true };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: fileTransferText("Download failed") };
    }
    return { ok: false, error: fileTransferText("Download failed") };
  }
}

export async function resolveFileTransferImageSrc(
  id: string,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferImageSrcResult> {
  try {
    const pathname = buildFileTransferDownloadUrl(id, { inline: true });
    const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

    if (options?.signal?.aborted) {
      return { ok: false, aborted: true };
    }

    if (directCookieUrl !== null) {
      return { ok: true, src: directCookieUrl, revoke: null };
    }

    const response = await fetchWebCustomApi(pathname, {
      method: "GET",
      environmentId: options?.environmentId,
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    if (!response.ok) {
      return { ok: false };
    }
    const blob = await response.blob();
    if (options?.signal?.aborted) {
      return { ok: false, aborted: true };
    }
    const objectUrl = URL.createObjectURL(blob);
    return {
      ok: true,
      src: objectUrl,
      revoke: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, aborted: true };
    }
    return { ok: false };
  }
}
