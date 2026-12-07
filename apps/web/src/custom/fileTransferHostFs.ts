import { transferFraction } from "@t3tools/client-runtime/file-transfer/queue";
import {
  HOST_FS_API_BASE,
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  parseHostFsBreadcrumb,
  readFileTransferResponse,
  isAuthFailureStatus,
  parseHostFsRoot,
  parseHostFsEntry,
  readServerErrorMessage,
  isAbortLikeError,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import { fetchWebCustomApi } from "./customHttpClient";
import { fileTransferText } from "./i18n/fileTransferText";
import type {
  HostFsSort,
  HostFsRoot,
  HostFsBreadcrumb,
  HostFsEntry,
} from "@t3tools/contracts/file-transfer";
import {
  buildHostFsListUrl,
  buildHostFsDownloadUrl,
  buildHostFsUploadUrl,
} from "./fileTransferUrls";
import { notifyAuthRecoveredSubscriptions } from "./fileTransferEvents";
import { formatFileTransferBytes } from "./fileTransferPresentation";
import { shouldSkipHostFsSearchEntry } from "./webFileTransferHelpers";
import {
  type FileTransferUploadProgress,
  resolveDirectCookieUrl,
  createXhrUploadFetchImpl,
  requestFileTransferDownloadTicket,
  triggerAnchorDownload,
} from "./fileTransferTransport";

export interface HostFsTextPreviewPayload {
  readonly kind: "text";
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export type HostFsTextPreviewResult =
  | { readonly ok: true; readonly data: HostFsTextPreviewPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsSearchPayload {
  readonly entries: readonly HostFsEntry[];
  readonly truncated: boolean;
  readonly scannedCount: number;
}

export type HostFsSearchResult =
  | { readonly ok: true; readonly data: HostFsSearchPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export type HostFsMutationResult =
  | { readonly ok: true; readonly entry: HostFsEntry }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsRootsPayload {
  readonly roots: readonly HostFsRoot[];
  readonly defaultPath: string;
}

export type HostFsRootsResult =
  | { readonly ok: true; readonly data: HostFsRootsPayload }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export interface HostFsListPayload {
  readonly path: string;
  readonly parentPath: string | null;
  readonly breadcrumbs: readonly HostFsBreadcrumb[];
  readonly entries: readonly HostFsEntry[];
  readonly totalCount: number;
  readonly skippedCount: number;
  readonly nextCursor?: string | undefined;
  readonly effectiveSort?: HostFsSort | undefined;
}

export type HostFsListResult =
  | { readonly ok: true; readonly data: HostFsListPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export type HostFsUploadResult =
  | {
      readonly ok: true;
      readonly entry: HostFsEntry;
      readonly renamedFrom?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsUploadHandle {
  readonly promise: Promise<HostFsUploadResult>;
  readonly cancel: () => void;
}

export interface HostFsDownloadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly percent: number | null;
}

export type HostFsDownloadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export interface HostFsDownloadHandle {
  readonly promise: Promise<HostFsDownloadResult>;
  readonly cancel: () => void;
}

const SAVE_FILE_PICKER_STREAM_THRESHOLD_BYTES = 256 * 1024 * 1024;

interface SaveFilePickerWritable {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface SaveFilePickerHandle {
  createWritable: () => Promise<SaveFilePickerWritable>;
}

type ShowSaveFilePickerFn = (options?: {
  readonly suggestedName?: string | undefined;
}) => Promise<SaveFilePickerHandle>;

function readShowSaveFilePicker(): ShowSaveFilePickerFn | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof candidate === "function" ? (candidate as ShowSaveFilePickerFn) : null;
}

export async function fetchHostFsRoots(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsRootsResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${HOST_FS_API_BASE}/roots`, {
        method: "GET",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
        ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      }),
    );
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.roots)) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Host roots error")),
      };
    }
    const roots: HostFsRoot[] = [];
    for (const rawRoot of payload.roots) {
      const parsed = parseHostFsRoot(rawRoot);
      if (parsed) roots.push(parsed);
    }
    const defaultPath =
      typeof payload.defaultPath === "string" && payload.defaultPath.length > 0
        ? payload.defaultPath
        : (roots[0]?.path ?? "");
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      data: {
        roots,
        defaultPath,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host roots error") };
  }
}

export async function listHostFsDirectory(input: {
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsListResult> {
  try {
    const pathname = buildHostFsListUrl({
      path: input.path,
      q: input.q,
      sort: input.sort,
      cursor: input.cursor,
    });
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(pathname, {
        method: "GET",
        environmentId: input.environmentId,
        headers: { Accept: "application/json" },
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }),
    );
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.entries)) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Host list error")),
      };
    }
    const breadcrumbs: HostFsBreadcrumb[] = [];
    if (Array.isArray(payload.breadcrumbs)) {
      for (const rawCrumb of payload.breadcrumbs) {
        const parsed = parseHostFsBreadcrumb(rawCrumb);
        if (parsed) breadcrumbs.push(parsed);
      }
    }
    const entries: HostFsEntry[] = [];
    for (const rawEntry of payload.entries) {
      const parsed = parseHostFsEntry(rawEntry);
      if (parsed) entries.push(parsed);
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        path: typeof payload.path === "string" ? payload.path : input.path,
        parentPath: typeof payload.parentPath === "string" ? payload.parentPath : null,
        breadcrumbs,
        entries,
        totalCount:
          typeof payload.totalCount === "number" && Number.isFinite(payload.totalCount)
            ? Math.max(0, Math.trunc(payload.totalCount))
            : entries.length,
        nextCursor: typeof payload.nextCursor === "string" ? payload.nextCursor : undefined,
        effectiveSort:
          payload.effectiveSort === "mtime" || payload.effectiveSort === "name"
            ? payload.effectiveSort
            : undefined,
        skippedCount:
          typeof payload.skippedCount === "number" && Number.isFinite(payload.skippedCount)
            ? Math.max(0, Math.trunc(payload.skippedCount))
            : 0,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host list error") };
  }
}

export async function previewHostFsText(input: {
  readonly path: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsTextPreviewResult> {
  try {
    const params = new URLSearchParams();
    params.set("path", input.path);
    params.set("mode", "text");
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${HOST_FS_API_BASE}/preview?${params.toString()}`, {
        method: "GET",
        environmentId: input.environmentId,
        headers: { Accept: "application/json" },
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }),
    );
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      payload.kind !== "text" ||
      typeof payload.content !== "string"
    ) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Preview error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        kind: "text",
        content: payload.content,
        truncated: payload.truncated === true,
        sizeBytes:
          typeof payload.sizeBytes === "number" && Number.isFinite(payload.sizeBytes)
            ? Math.max(0, payload.sizeBytes)
            : payload.content.length,
        mimeType:
          typeof payload.mimeType === "string" && payload.mimeType.trim().length > 0
            ? payload.mimeType.trim()
            : "text/plain",
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Preview error") };
  }
}

export async function searchHostFs(input: {
  readonly root: string;
  readonly q: string;
  readonly recursive?: boolean | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsSearchResult> {
  try {
    const params = new URLSearchParams();
    params.set("root", input.root);
    params.set("q", input.q.trim());
    params.set("recursive", input.recursive === false ? "0" : "1");
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${HOST_FS_API_BASE}/search?${params.toString()}`, {
        method: "GET",
        environmentId: input.environmentId,
        headers: { Accept: "application/json" },
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }),
    );
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.entries)) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Host search error")),
      };
    }
    const entries: HostFsEntry[] = [];
    for (const rawEntry of payload.entries) {
      const parsed = parseHostFsEntry(rawEntry);
      if (parsed && !shouldSkipHostFsSearchEntry(parsed)) entries.push(parsed);
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        entries,
        truncated: payload.truncated === true,
        scannedCount:
          typeof payload.scannedCount === "number" && Number.isFinite(payload.scannedCount)
            ? Math.max(0, Math.trunc(payload.scannedCount))
            : entries.length,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host search error") };
  }
}

export async function createHostFsFolder(input: {
  readonly parentPath: string;
  readonly name: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsMutationResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${HOST_FS_API_BASE}/mkdir`, {
        method: "POST",
        environmentId: input.environmentId,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          parentPath: input.parentPath,
          name: input.name,
        }),
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }),
    );
    const entry = payload ? parseHostFsEntry(payload.entry) : null;
    if (!response.ok || !payload || payload.ok !== true || !entry) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("New folder error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return { ok: true, entry };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("New folder error") };
  }
}

export async function renameHostFsEntry(input: {
  readonly path: string;
  readonly newName: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsMutationResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${HOST_FS_API_BASE}/rename`, {
        method: "POST",
        environmentId: input.environmentId,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          path: input.path,
          newName: input.newName,
        }),
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }),
    );
    const entry = payload ? parseHostFsEntry(payload.entry) : null;
    if (!response.ok || !payload || payload.ok !== true || !entry) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Rename error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return { ok: true, entry };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Rename error") };
  }
}

export function uploadHostFsFile(
  file: File,
  options: {
    readonly dir: string;
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly maxFileBytes?: number | undefined;
    readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
  },
): HostFsUploadHandle {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;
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

  const promise = (async (): Promise<HostFsUploadResult> => {
    try {
      const pathname = buildHostFsUploadUrl({
        dir: options.dir,
        fileName: file.name || "file",
      });
      const response = await fetchWebCustomApi(pathname, {
        method: "POST",
        environmentId: options.environmentId,
        headers: {
          "Content-Type": "application/octet-stream",
          Accept: "application/json",
        },
        body: file,
        timeoutMs: 0,
        signal: controller.signal,
        fetchImpl: createXhrUploadFetchImpl(file, options.onProgress),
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

      const entry = payload ? parseHostFsEntry(payload.entry) : null;
      if (response.ok && payload?.ok === true && entry) {
        options.onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        notifyAuthRecoveredSubscriptions(options.environmentId ?? null);
        const renamedFrom =
          typeof payload.renamedFrom === "string" && payload.renamedFrom.length > 0
            ? payload.renamedFrom
            : undefined;
        return {
          ok: true,
          entry,
          ...(renamedFrom !== undefined ? { renamedFrom } : {}),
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

export function downloadHostFsFile(
  entry: Pick<HostFsEntry, "path" | "name" | "size">,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly onProgress?: ((progress: HostFsDownloadProgress) => void) | undefined;
  },
): HostFsDownloadHandle {
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };

  const promise = (async (): Promise<HostFsDownloadResult> => {
    let writableStream: SaveFilePickerWritable | null = null;
    try {
      const pathname = buildHostFsDownloadUrl(entry.path);
      const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

      if (controller.signal.aborted) {
        return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
      }

      if (directCookieUrl !== null) {
        // Cookie-authenticated web sessions stream straight through the browser's native download pipeline.
        triggerAnchorDownload(directCookieUrl, entry.name);
        return { ok: true };
      }

      // For large explicit-auth downloads, stream directly to disk via File System Access API when available.
      const savePicker =
        entry.size >= SAVE_FILE_PICKER_STREAM_THRESHOLD_BYTES ? readShowSaveFilePicker() : null;
      if (savePicker) {
        try {
          const fileHandle = await savePicker({ suggestedName: entry.name });
          writableStream = await fileHandle.createWritable();
        } catch (pickerError) {
          if (pickerError instanceof Error && pickerError.name === "AbortError") {
            return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
          }
          writableStream = null;
        }
      }

      if (!writableStream) {
        // Without a direct-to-disk writable stream, exchange a short-lived ticket and use the browser/Electron native streaming download pipeline (zero renderer Blob buffering).
        const ticketResult = await requestFileTransferDownloadTicket(
          { kind: "host-fs", path: entry.path },
          { environmentId: options?.environmentId, signal: controller.signal },
        );
        if (!ticketResult.ok) {
          return ticketResult.aborted
            ? { ok: false, aborted: true, error: ticketResult.error }
            : { ok: false, error: ticketResult.error };
        }
        triggerAnchorDownload(ticketResult.url, entry.name);
        return { ok: true };
      }

      const response = await fetchWebCustomApi(pathname, {
        method: "GET",
        environmentId: options?.environmentId,
        signal: controller.signal,
      });

      if (!response.ok) {
        await writableStream.abort?.().catch(() => undefined);
        writableStream = null;
        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        return {
          ok: false,
          error: readServerErrorMessage(payload, fileTransferText("Download failed")),
        };
      }

      const contentLengthHeader = response.headers.get("content-length");
      const parsedHeaderLength =
        contentLengthHeader && /^\d+$/u.test(contentLengthHeader.trim())
          ? Number.parseInt(contentLengthHeader.trim(), 10)
          : 0;
      const total = parsedHeaderLength > 0 ? parsedHeaderLength : Math.max(0, entry.size);

      if (!response.body) {
        const buffer = await response.arrayBuffer();
        await writableStream.write(new Uint8Array(buffer));
        await writableStream.close();
        writableStream = null;
        options?.onProgress?.({ loaded: total, total, percent: 100 });
        notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
        return { ok: true };
      }

      const reader = response.body.getReader();
      let loaded = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        loaded += value.byteLength;
        await writableStream.write(value);
        const fraction = transferFraction(loaded, total);
        const percent = fraction === null ? null : Math.round(fraction * 100);
        options?.onProgress?.({ loaded, total, percent });
      }

      await writableStream.close();
      writableStream = null;
      notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
      return { ok: true };
    } catch (error) {
      if (writableStream) {
        await writableStream.abort?.().catch(() => undefined);
      }
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
      }
      return { ok: false, error: fileTransferText("Download failed") };
    }
  })();

  return { promise, cancel };
}
