import { transferFraction } from "@t3tools/client-runtime/file-transfer/queue";
import {
  FILE_TRANSFER_API_BASE,
  readFileTransferResponse,
  readServerErrorMessage,
  isAbortLikeError,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  buildWebCustomApiUrl,
  buildWebCustomAuthHeaders,
  fetchWebCustomApi,
  resolveWebCustomApiTarget,
} from "./customHttpClient";
import { fileTransferText } from "./i18n/fileTransferText";
import {
  buildFileTransferUrl,
  buildFileTransferDownloadUrl,
  buildHostFsDownloadUrl,
} from "./fileTransferUrls";
import { notifyAuthRecoveredSubscriptions } from "./fileTransferEvents";

export interface FileTransferUploadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly percent: number;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

export async function resolveDirectCookieUrl(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<string | null> {
  const target = resolveWebCustomApiTarget(environmentId);
  if (target.httpAuthorization?._tag === "Bearer" || target.httpAuthorization?._tag === "Dpop") {
    return null;
  }
  const url = buildWebCustomApiUrl(pathname, target.httpBaseUrl);
  const auth = await buildWebCustomAuthHeaders(target, "GET", url);
  return auth.authKind === "cookie" ? url : null;
}

function resolveResponseHttpBaseUrl(
  response: Response,
  environmentId?: EnvironmentId | null,
): string | null {
  if (response.url) {
    try {
      return new URL(response.url).origin;
    } catch {
      // Fall back to prepared connection base URL below.
    }
  }
  return resolveWebCustomApiTarget(environmentId).httpBaseUrl;
}

export function createXhrUploadFetchImpl(
  file: Blob,
  onProgress?: (progress: FileTransferUploadProgress) => void,
): typeof fetch {
  return (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<Response>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;

      const cleanup = () => {
        signal?.removeEventListener("abort", handleAbort);
      };

      const finishResolve = (response: Response) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(response);
      };

      const finishReject = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      const handleAbort = () => {
        xhr.abort();
        finishReject(createAbortError());
      };

      signal?.addEventListener("abort", handleAbort, { once: true });

      xhr.open(init?.method ?? "POST", url, true);
      xhr.withCredentials = init?.credentials === "include";

      if (init?.headers) {
        if (init.headers instanceof Headers) {
          init.headers.forEach((value, key) => {
            xhr.setRequestHeader(key, value);
          });
        } else if (Array.isArray(init.headers)) {
          for (const [key, value] of init.headers) {
            xhr.setRequestHeader(key, value);
          }
        } else {
          for (const [key, value] of Object.entries(init.headers)) {
            if (value !== undefined) {
              xhr.setRequestHeader(key, value);
            }
          }
        }
      }

      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
        const loaded = Math.min(event.loaded, total > 0 ? total : event.loaded);
        const percent = Math.round((transferFraction(loaded, total) ?? 0) * 100);
        onProgress?.({ loaded, total, percent });
      };

      xhr.onabort = () => {
        finishReject(createAbortError());
      };

      xhr.onerror = () => {
        finishReject(new TypeError("Network request failed"));
      };

      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status > 599) {
          finishReject(new TypeError(`Unexpected HTTP status ${xhr.status}`));
          return;
        }
        const contentType =
          typeof xhr.getResponseHeader === "function"
            ? xhr.getResponseHeader("content-type")
            : null;
        const nullBodyStatus = xhr.status === 204 || xhr.status === 205 || xhr.status === 304;
        finishResolve(
          new Response(nullBodyStatus ? null : xhr.responseText, {
            status: xhr.status,
            ...(contentType ? { headers: { "content-type": contentType } } : {}),
          }),
        );
      };

      if (signal?.aborted) {
        handleAbort();
        return;
      }

      // Send File directly so Chromium streams from disk without copying into JS memory.
      xhr.send(file);
    });
  };
}

type DownloadTicketRequestResult =
  | { readonly ok: true; readonly ticket: string; readonly url: string }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export async function requestFileTransferDownloadTicket(
  target:
    | { readonly kind: "dropbox"; readonly itemId: string }
    | { readonly kind: "host-fs"; readonly path: string },
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<DownloadTicketRequestResult> {
  try {
    const { response, payload } = await readFileTransferResponse(
      fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/download-ticket`, {
        method: "POST",
        environmentId: options?.environmentId,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(target),
        ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      }),
    );
    const ticket = typeof payload?.ticket === "string" ? payload.ticket.trim() : "";
    if (!response.ok || !payload || payload.ok !== true || ticket.length === 0) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Download failed")),
      };
    }
    const httpBaseUrl = resolveResponseHttpBaseUrl(response, options?.environmentId);
    const serverDownloadUrl =
      typeof payload.downloadUrl === "string" && payload.downloadUrl.trim().length > 0
        ? buildFileTransferUrl(payload.downloadUrl.trim(), httpBaseUrl)
        : target.kind === "dropbox"
          ? buildFileTransferDownloadUrl(target.itemId, {
              ticket,
              httpBaseUrl,
            })
          : buildHostFsDownloadUrl(target.path, {
              ticket,
              httpBaseUrl,
            });
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return { ok: true, ticket, url: serverDownloadUrl };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
    }
    return { ok: false, error: fileTransferText("Download failed") };
  }
}

export function triggerAnchorDownload(href: string, fileName: string): void {
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName || "download";
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
