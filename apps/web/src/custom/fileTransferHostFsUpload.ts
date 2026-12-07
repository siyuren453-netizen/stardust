import { transferFraction } from "@t3tools/client-runtime/file-transfer/queue";
import {
  HOST_FS_API_BASE,
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  isAuthFailureStatus,
  parseHostFsEntry,
  readServerErrorMessage,
  isAbortLikeError,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import type { HostFsEntry } from "@t3tools/contracts/file-transfer";
import { fetchWebCustomApi } from "./customHttpClient";
import { fileTransferText } from "./i18n/fileTransferText";
import { buildHostFsUploadUrl } from "./fileTransferUrls";
import { notifyAuthRecoveredSubscriptions } from "./fileTransferEvents";
import { formatFileTransferBytes } from "./fileTransferPresentation";
import { createXhrUploadFetchImpl, type FileTransferUploadProgress } from "./fileTransferTransport";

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

const HOST_FS_RESUMABLE_THRESHOLD_BYTES = 8 * 1024 * 1024;
const HOST_FS_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;
const HOST_FS_MAX_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;

type HostFsUploadOptions = {
  readonly dir: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly maxFileBytes?: number | undefined;
  readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
};

const hostFsUploadResumeIds = new Map<string, string>();

class HostFsUploadHttpError {
  readonly _tag = "HostFsUploadHttpError";
  constructor(
    readonly status: number,
    readonly payload: Record<string, unknown> | null,
  ) {}
}

function hostFsUploadHttpErrorResult(
  error: HostFsUploadHttpError,
  maxFileBytes: number,
): HostFsUploadResult {
  if (error.status === 413) {
    return {
      ok: false,
      status: 413,
      error: readServerErrorMessage(
        error.payload,
        fileTransferText("File too large", { limit: formatFileTransferBytes(maxFileBytes) }),
      ),
    };
  }
  if (isAuthFailureStatus(error.status)) {
    return {
      ok: false,
      status: error.status,
      error: readServerErrorMessage(error.payload, fileTransferText("Upload auth error")),
    };
  }
  return {
    ok: false,
    status: error.status,
    error: readServerErrorMessage(error.payload, fileTransferText("Upload server error")),
  };
}

function parseHostFsUploadProgress(
  raw: unknown,
  sizeBytes: number,
): { readonly uploadId: string; readonly offset: number; readonly chunkSize: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.uploadId !== "string" || record.uploadId.length === 0) return null;
  if (
    typeof record.chunkSize !== "number" ||
    !Number.isSafeInteger(record.chunkSize) ||
    record.chunkSize < 1 ||
    record.chunkSize > HOST_FS_MAX_UPLOAD_CHUNK_BYTES
  ) {
    return null;
  }
  if (
    typeof record.uploadedBytes !== "number" ||
    !Number.isSafeInteger(record.uploadedBytes) ||
    record.uploadedBytes < 0 ||
    record.uploadedBytes > sizeBytes
  ) {
    return null;
  }
  return {
    uploadId: record.uploadId,
    offset: record.uploadedBytes,
    chunkSize: record.chunkSize,
  };
}

function parseHostFsUploadComplete(
  payload: Record<string, unknown> | null,
): { readonly entry: HostFsEntry; readonly renamedFrom?: string | undefined } | null {
  const entry = payload ? parseHostFsEntry(payload.entry) : null;
  if (!payload || payload.ok !== true || !entry) return null;
  const renamedFrom =
    typeof payload.renamedFrom === "string" && payload.renamedFrom.length > 0
      ? payload.renamedFrom
      : undefined;
  return { entry, ...(renamedFrom !== undefined ? { renamedFrom } : {}) };
}

function uploadHostFsFileResumable(file: File, options: HostFsUploadOptions): HostFsUploadHandle {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;
  const controller = new AbortController();
  const sessionBase = `${HOST_FS_API_BASE}/upload`;
  const resumeKey = JSON.stringify([
    options.environmentId ?? "",
    options.dir,
    file.name || "file",
    file.size,
    file.lastModified,
  ]);
  let uploadId = hostFsUploadResumeIds.get(resumeKey) ?? null;
  let fallbackHandle: HostFsUploadHandle | null = null;

  const reportProgress = (loaded: number) => {
    const clamped = Math.max(0, Math.min(loaded, file.size));
    options.onProgress?.({
      loaded: clamped,
      total: file.size,
      percent: Math.round((transferFraction(clamped, file.size) ?? 0) * 100),
    });
  };

  const cancel = () => {
    controller.abort();
    fallbackHandle?.cancel();
    if (uploadId) {
      const abandoned = uploadId;
      uploadId = null;
      hostFsUploadResumeIds.delete(resumeKey);
      void fetchWebCustomApi(`${sessionBase}/${encodeURIComponent(abandoned)}`, {
        method: "DELETE",
        environmentId: options.environmentId,
        headers: { Accept: "application/json" },
      }).catch(() => undefined);
    }
  };

  const sessionPath = () => `${sessionBase}/${encodeURIComponent(uploadId ?? "")}`;

  const promise = (async (): Promise<HostFsUploadResult> => {
    try {
      if (controller.signal.aborted) {
        return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
      }

      let state: {
        readonly uploadId: string;
        readonly offset: number;
        readonly chunkSize: number;
      } | null = null;
      if (uploadId) {
        const statusResponse = await fetchWebCustomApi(sessionPath(), {
          method: "GET",
          environmentId: options.environmentId,
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (statusResponse.status === 404) {
          // The server drops the session once the file is promoted; complete is idempotent.
          const completed = await fetchWebCustomApi(`${sessionPath()}/complete`, {
            method: "POST",
            environmentId: options.environmentId,
            headers: { Accept: "application/json" },
            signal: controller.signal,
          });
          const completedPayload = (await completed.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;
          if (completed.ok) {
            const parsed = parseHostFsUploadComplete(completedPayload);
            if (!parsed) {
              return {
                ok: false,
                status: completed.status,
                error: fileTransferText("Upload server error"),
              };
            }
            hostFsUploadResumeIds.delete(resumeKey);
            reportProgress(file.size);
            notifyAuthRecoveredSubscriptions(options.environmentId ?? null);
            return { ok: true, ...parsed };
          }
          if (completed.status !== 404) {
            return hostFsUploadHttpErrorResult(
              new HostFsUploadHttpError(completed.status, completedPayload),
              maxFileBytes,
            );
          }
          hostFsUploadResumeIds.delete(resumeKey);
          uploadId = null;
        } else {
          const payload = (await statusResponse.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;
          if (!statusResponse.ok) {
            return hostFsUploadHttpErrorResult(
              new HostFsUploadHttpError(statusResponse.status, payload),
              maxFileBytes,
            );
          }
          const parsed = parseHostFsUploadProgress(payload, file.size);
          if (!parsed || parsed.uploadId !== uploadId) {
            return {
              ok: false,
              status: statusResponse.status,
              error: fileTransferText("Upload server error"),
            };
          }
          state = parsed;
        }
      }

      if (!state) {
        const initResponse = await fetchWebCustomApi(`${sessionBase}/init`, {
          method: "POST",
          environmentId: options.environmentId,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            dir: options.dir,
            name: file.name || "file",
            sizeBytes: file.size,
            chunkSize: HOST_FS_UPLOAD_CHUNK_BYTES,
          }),
          signal: controller.signal,
        });
        if (initResponse.status === 404 || initResponse.status === 405) {
          fallbackHandle = uploadHostFsFileDirect(file, options);
          return fallbackHandle.promise;
        }
        const payload = (await initResponse.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;
        if (!initResponse.ok) {
          return hostFsUploadHttpErrorResult(
            new HostFsUploadHttpError(initResponse.status, payload),
            maxFileBytes,
          );
        }
        const parsed = parseHostFsUploadProgress(payload, file.size);
        if (!parsed) {
          return {
            ok: false,
            status: initResponse.status,
            error: fileTransferText("Upload server error"),
          };
        }
        state = parsed;
        uploadId = parsed.uploadId;
        hostFsUploadResumeIds.set(resumeKey, uploadId);
      }

      let recoveredAt = -1;
      reportProgress(state.offset);
      while (state.offset < file.size) {
        if (controller.signal.aborted) {
          return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
        }
        const { offset, chunkSize } = state;
        const length = Math.min(chunkSize, file.size - offset);
        const blob = file.slice(offset, offset + length);
        try {
          const response = await fetchWebCustomApi(`${sessionPath()}/chunk?offset=${offset}`, {
            method: "PUT",
            environmentId: options.environmentId,
            headers: {
              "Content-Type": "application/octet-stream",
              "x-upload-offset": String(offset),
              Accept: "application/json",
            },
            body: blob,
            timeoutMs: 0,
            signal: controller.signal,
            fetchImpl: createXhrUploadFetchImpl(blob, (chunkProgress) =>
              reportProgress(offset + chunkProgress.loaded),
            ),
          });
          const payload = (await response.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;
          if (!response.ok) {
            throw new HostFsUploadHttpError(response.status, payload);
          }
          const next = parseHostFsUploadProgress(payload, file.size);
          if (!next || next.uploadId !== uploadId || next.offset !== offset + length) {
            throw new HostFsUploadHttpError(response.status, payload);
          }
          state = next;
        } catch (error) {
          const status = error instanceof HostFsUploadHttpError ? error.status : undefined;
          if (
            controller.signal.aborted ||
            recoveredAt === offset ||
            (status !== undefined && status < 500 && ![408, 409, 429].includes(status))
          ) {
            throw error;
          }
          recoveredAt = offset;
          const statusResponse = await fetchWebCustomApi(sessionPath(), {
            method: "GET",
            environmentId: options.environmentId,
            headers: { Accept: "application/json" },
            signal: controller.signal,
          });
          const statusPayload = (await statusResponse.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;
          if (!statusResponse.ok) {
            throw new HostFsUploadHttpError(statusResponse.status, statusPayload);
          }
          const confirmed = parseHostFsUploadProgress(statusPayload, file.size);
          if (
            !confirmed ||
            confirmed.uploadId !== uploadId ||
            confirmed.offset < offset ||
            confirmed.offset > offset + length
          ) {
            throw error;
          }
          state = confirmed;
        }
        reportProgress(state.offset);
      }

      const completed = await fetchWebCustomApi(`${sessionPath()}/complete`, {
        method: "POST",
        environmentId: options.environmentId,
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const completedPayload = (await completed.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!completed.ok) {
        return hostFsUploadHttpErrorResult(
          new HostFsUploadHttpError(completed.status, completedPayload),
          maxFileBytes,
        );
      }
      const parsed = parseHostFsUploadComplete(completedPayload);
      if (!parsed) {
        return {
          ok: false,
          status: completed.status,
          error: fileTransferText("Upload server error"),
        };
      }
      hostFsUploadResumeIds.delete(resumeKey);
      reportProgress(file.size);
      notifyAuthRecoveredSubscriptions(options.environmentId ?? null);
      return { ok: true, ...parsed };
    } catch (error) {
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
      }
      if (error instanceof HostFsUploadHttpError) {
        return hostFsUploadHttpErrorResult(error, maxFileBytes);
      }
      return { ok: false, error: fileTransferText("Upload network error") };
    }
  })();

  return { promise, cancel };
}

function uploadHostFsFileDirect(file: File, options: HostFsUploadOptions): HostFsUploadHandle {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;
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

export function uploadHostFsFile(file: File, options: HostFsUploadOptions): HostFsUploadHandle {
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
  if (file.size > HOST_FS_RESUMABLE_THRESHOLD_BYTES) {
    return uploadHostFsFileResumable(file, options);
  }
  return uploadHostFsFileDirect(file, options);
}
