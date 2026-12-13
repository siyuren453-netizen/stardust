import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import {
  isAbortLikeError,
  isAuthFailureStatus,
  readFileTransferResponse,
  readServerErrorMessage,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  fetchWebCustomApi,
  resolveWebCustomApiTarget,
  type FetchWebCustomApiOptions,
} from "./customHttpClient";
import { notifyAuthRecoveredSubscriptions } from "./fileTransferEvents";
import { formatFileTransferBytes } from "./fileTransferPresentation";
import { createXhrUploadFetchImpl, type FileTransferUploadProgress } from "./fileTransferTransport";
import { fileTransferText } from "./i18n/fileTransferText";

const MiB = 1024 * 1024;
const fingerprints = new WeakMap<File, string>();
interface UploadSession {
  readonly id: string;
  readonly expiresAt: number;
}
const interrupted = new Map<string, UploadSession>();

async function fingerprint(file: File, signal: AbortSignal) {
  const cached = fingerprints.get(file);
  if (cached) return cached;
  const hash = sha256.create();
  for (let start = 0; start < file.size; start += MiB) {
    signal.throwIfAborted();
    const bytes = await file.slice(start, start + MiB).arrayBuffer();
    hash.update(new Uint8Array(bytes));
  }
  const result = bytesToHex(hash.digest());
  fingerprints.set(file, result);
  return result;
}

type Reply = Awaited<ReturnType<typeof readFileTransferResponse>>;
class UploadResponseError {
  readonly _tag = "UploadResponseError";
  constructor(readonly reply: Reply) {}
}

function progress(reply: Reply, size: number, id?: string) {
  const { uploadId, sizeBytes, chunkSize, uploadedBytes, expiresAt } = reply.payload ?? {};
  if (
    !reply.response.ok ||
    typeof uploadId !== "string" ||
    !uploadId ||
    (id !== undefined && id !== uploadId) ||
    sizeBytes !== size ||
    typeof chunkSize !== "number" ||
    !Number.isSafeInteger(chunkSize) ||
    chunkSize < 1 ||
    chunkSize > 16 * MiB ||
    typeof uploadedBytes !== "number" ||
    !Number.isSafeInteger(uploadedBytes) ||
    uploadedBytes < 0 ||
    uploadedBytes > size
  )
    throw new UploadResponseError(reply);
  return {
    id: uploadId,
    offset: uploadedBytes,
    chunkSize,
    expiresAt: typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN,
  };
}

export function startFileUpload<T extends { readonly ok: true }>(
  file: File,
  options: {
    environmentId?: EnvironmentId | null | undefined;
    maxFileBytes: number;
    onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
    base: string;
    directPath: string;
    metadata: Record<string, string>;
    parseComplete: (payload: Record<string, unknown>) => T | null;
  },
) {
  const controller = new AbortController();
  const { signal } = controller;
  const tooLarge = () =>
    fileTransferText("File too large", {
      name: file.name,
      limit: formatFileTransferBytes(options.maxFileBytes),
    });
  const target = resolveWebCustomApiTarget(options.environmentId);
  let scope = "";
  let resumeKey = "";
  let session: UploadSession | undefined;
  const path = () => options.base + "/" + encodeURIComponent(session!.id);
  const send = (pathname: string, method: string, init?: FetchWebCustomApiOptions) =>
    readFileTransferResponse(
      fetchWebCustomApi(pathname, {
        method,
        target,
        signal,
        headers: { Accept: "application/json" },
        ...init,
      }),
    );
  const report = (loaded: number) =>
    options.onProgress?.({
      loaded,
      total: file.size,
      percent: file.size ? Math.round((100 * loaded) / file.size) : 100,
    });
  const finish = (reply: Reply) => {
    signal.throwIfAborted();
    const result =
      reply.response.ok && reply.payload?.ok === true ? options.parseComplete(reply.payload) : null;
    if (!result) throw new UploadResponseError(reply);
    session = undefined;
    report(file.size);
    notifyAuthRecoveredSubscriptions(target.environmentId);
    return result;
  };
  const direct = async () =>
    finish(
      await send(options.directPath, "POST", {
        headers: { "Content-Type": "application/octet-stream", Accept: "application/json" },
        body: file,
        timeoutMs: 0,
        fetchImpl: createXhrUploadFetchImpl(file, options.onProgress),
      }),
    );
  const discard = () => {
    if (!session) return;
    void send(path(), "DELETE", { signal: null }).catch(() => undefined);
    session = undefined;
  };
  const promise = (async () => {
    try {
      if (file.size > options.maxFileBytes)
        return { ok: false as const, status: 413, error: tooLarge() };
      if (!target.isPrimaryTarget && !target.httpBaseUrl)
        throw new Error("Disconnected upload target");
      if (file.size <= 8 * MiB) return await direct();
      const metadata = {
        ...options.metadata,
        name: file.name || "file",
        sizeBytes: file.size,
        chunkSize: 4 * MiB,
      };
      scope =
        JSON.stringify([target.environmentId, target.httpBaseUrl, options.base, metadata]) + ":";
      // The server does not use the digest. Read the whole file only to save or
      // claim an interrupted checkpoint, never before starting a fresh upload.
      const now = Date.now();
      let candidate = false;
      for (const [key, checkpoint] of interrupted) {
        if (checkpoint.expiresAt <= now) interrupted.delete(key);
        else if (key.startsWith(scope)) candidate = true;
      }
      if (candidate) resumeKey = scope + (await fingerprint(file, signal));
      else await Promise.resolve(); // allow immediate cancellation before allocating a session
      signal.throwIfAborted();
      const previous = candidate ? interrupted.get(resumeKey) : undefined;
      let state;
      if (previous) {
        // Only an idle session can be claimed. Concurrent uploads own separate sessions.
        interrupted.delete(resumeKey);
        session = { ...previous };
        const reply = await send(path(), "GET");
        if (reply.response.status === 404) {
          // Both endpoints can replay completion after promotion removed the manifest.
          const complete = await send(path() + "/complete", "POST");
          if (complete.response.status !== 404) return finish(complete);
          session = undefined;
        } else state = progress(reply, file.size, session.id);
      }
      if (!state) {
        signal.throwIfAborted();
        // Read the allocated ID even if the user cancels during init so it can be deleted.
        const init = await send(options.base + "/init", "POST", {
          signal: null,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(metadata),
        });
        if ([404, 405].includes(init.response.status)) {
          signal.throwIfAborted();
          return await direct();
        }
        state = progress(init, file.size);
        if (state.offset !== 0) throw new UploadResponseError(init);
        session = { id: state.id, expiresAt: state.expiresAt };
        signal.throwIfAborted();
      }
      let recoveredAt = -1;
      report(state.offset);
      while (state.offset < file.size) {
        signal.throwIfAborted();
        const { offset, chunkSize, id } = state;
        const chunk = file.slice(offset, offset + chunkSize);
        const end = offset + chunk.size;
        try {
          const reply = await send(path() + "/chunk?offset=" + offset, "PUT", {
            headers: {
              "Content-Type": "application/octet-stream",
              "x-upload-offset": String(offset),
              Accept: "application/json",
            },
            body: chunk,
            timeoutMs: 0,
            fetchImpl: createXhrUploadFetchImpl(chunk, (p) => report(offset + p.loaded)),
          });
          state = progress(reply, file.size, id);
          if (state.offset !== end) throw new UploadResponseError(reply);
        } catch (error) {
          const status =
            error instanceof UploadResponseError ? error.reply.response.status : undefined;
          if (
            signal.aborted ||
            recoveredAt === offset ||
            (status !== undefined && status < 500 && ![408, 409, 429].includes(status))
          )
            throw error;
          recoveredAt = offset;
          const confirmed = progress(await send(path(), "GET"), file.size, id);
          if (confirmed.offset < offset || confirmed.offset > end) throw error;
          state = confirmed;
        }
        report(state.offset);
      }
      return finish(await send(path() + "/complete", "POST"));
    } catch (error) {
      if (isAbortLikeError(error, signal)) {
        discard();
        return {
          ok: false as const,
          aborted: true as const,
          error: fileTransferText("Upload canceled"),
        };
      }
      if (session) {
        try {
          if (!resumeKey) resumeKey = scope + (await fingerprint(file, signal));
          signal.throwIfAborted();
          interrupted.set(resumeKey, session);
        } catch {
          // A cancelled or unreadable file cannot safely identify a later resume.
          discard();
          if (signal.aborted) {
            return {
              ok: false as const,
              aborted: true as const,
              error: fileTransferText("Upload canceled"),
            };
          }
        }
      }
      if (error instanceof UploadResponseError) {
        const status = error.reply.response.status;
        const fallback =
          status === 413
            ? tooLarge()
            : fileTransferText(
                isAuthFailureStatus(status) ? "Upload auth error" : "Upload server error",
              );
        return {
          ok: false as const,
          status,
          error: readServerErrorMessage(error.reply.payload, fallback),
        };
      }
      return { ok: false as const, error: fileTransferText("Upload network error") };
    }
  })();
  return {
    promise,
    cancel: () => {
      controller.abort();
      if (session && interrupted.get(resumeKey) === session) {
        interrupted.delete(resumeKey);
        discard();
      }
    },
  };
}
