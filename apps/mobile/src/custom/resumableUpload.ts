import type { FileTransferUploadState } from "@t3tools/shared/custom/file-transfer";
import { CustomHttpError } from "@t3tools/client-runtime/custom-http";
import type { EnvironmentId } from "@t3tools/contracts";
import { fetchCustomApi, isCustomHttpError, type CustomServerConnection } from "./customHttp";

const DEFAULT_UPLOAD_BASE = "/api/custom/file-transfer/upload";
export const RESUMABLE_UPLOAD_THRESHOLD = 8 * 1024 * 1024;
interface Input {
  environmentId?: EnvironmentId | null | undefined;
  connection: CustomServerConnection;
  fileUri: string;
  basePath?: string | undefined;
  metadata: { readonly sizeBytes: number } & Readonly<Record<string, unknown>>;
  signal?: AbortSignal | undefined;
  onProgress?: ((bytes: number) => void) | undefined;
}
export async function nativeUploadSource(uri: string) {
  const [{ File }, { default: storage }] = await Promise.all([
    import("expo-file-system"),
    import("expo-sqlite/kv-store"),
  ]);
  const file = new File(uri);
  return {
    revision: file.modificationTime,
    get: (key: string) => storage.getItem(key),
    set: (key: string, id: string) => storage.setItem(key, id),
    remove: (key: string) => storage.removeItem(key),
    read: async (offset: number, length: number) => {
      const handle = file.open();
      try {
        handle.offset = offset;
        return await handle.readBytes(length);
      } finally {
        await handle.close();
      }
    },
  };
}
function progress(raw: Partial<FileTransferUploadState> | null, size: number, expectedId?: string) {
  if (
    !raw ||
    typeof raw.uploadId !== "string" ||
    !raw.uploadId ||
    (expectedId && raw.uploadId !== expectedId) ||
    typeof raw.chunkSize !== "number" ||
    !Number.isSafeInteger(raw.chunkSize) ||
    raw.chunkSize < 1 ||
    raw.chunkSize > 16 * 1024 * 1024 ||
    typeof raw.uploadedBytes !== "number" ||
    !Number.isSafeInteger(raw.uploadedBytes) ||
    raw.uploadedBytes < 0 ||
    raw.uploadedBytes > size
  )
    throw new Error("Invalid upload progress");
  return { id: raw.uploadId, offset: raw.uploadedBytes, chunkSize: raw.chunkSize };
}
async function checked(response: Response) {
  if (response.ok) return response;
  const payload = await response.json().catch(() => null);
  throw new CustomHttpError({
    status: response.status,
    message: typeof payload?.error === "string" ? payload.error : `HTTP ${response.status}`,
  });
}

const requestUpload: typeof fetchCustomApi = async (input) => {
  const { fetch } = await import("expo/fetch");
  return fetchCustomApi({ ...input, fetchImpl: fetch as typeof globalThis.fetch });
};
export async function resumableUpload(
  input: Input,
  source: Awaited<ReturnType<typeof nativeUploadSource>>,
  request = requestUpload,
) {
  const { connection, metadata, signal } = input;
  const base = input.basePath ?? DEFAULT_UPLOAD_BASE;
  const key =
    "glimmer.upload." +
    JSON.stringify([
      base,
      input.environmentId ?? connection.dpop?.environmentId ?? connection.httpBaseUrl,
      input.fileUri,
      source.revision,
      metadata,
    ]);
  const send = (
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    options: Partial<Parameters<typeof fetchCustomApi>[0]> = {},
  ) => request({ connection, method, pathname: base + path, signal, ...options });
  let id = await source.get(key);
  const path = () => "/" + encodeURIComponent(id!);
  const query = async () =>
    progress(await (await checked(await send(path(), "GET"))).json(), metadata.sizeBytes, id!);
  try {
    if (signal?.aborted) throw new CustomHttpError({ aborted: true, message: "Request cancelled" });
    let state;
    if (id) {
      const response = await send(path(), "GET");
      if (response.status === 404) {
        // Completion is idempotent even after the server removes the chunk manifest.
        const completed = await send(path() + "/complete", "POST");
        if (completed.ok) {
          await source.remove(key);
          return completed;
        }
        if (completed.status !== 404) await checked(completed);
        await source.remove(key);
        id = null;
      } else state = progress(await (await checked(response)).json(), metadata.sizeBytes, id);
    }
    if (!state) {
      // Keep the init response so cancellation can clean up the newly allocated session.
      const init = await send("/init", "POST", {
        signal: undefined,
        includeJsonContentType: true,
        body: JSON.stringify(metadata),
      });
      if (init.status === 404) return null;
      state = progress(await (await checked(init)).json(), metadata.sizeBytes);
      id = state.id;
      await source.set(key, id);
    }
    let recoveredAt = -1;
    input.onProgress?.(state.offset);
    while (state.offset < metadata.sizeBytes) {
      if (signal?.aborted)
        throw new CustomHttpError({ aborted: true, message: "Request cancelled" });
      const { offset, chunkSize } = state;
      const length = Math.min(chunkSize, metadata.sizeBytes - offset);
      const bytes = await source.read(offset, length);
      if (bytes.byteLength !== length) throw new Error("Unexpected end of upload file");
      try {
        const response = await checked(
          await send(path() + "/chunk?offset=" + offset, "PUT", {
            headers: {
              "Content-Type": "application/octet-stream",
              "x-upload-offset": String(offset),
            },
            body:
              bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer,
          }),
        );
        const next = progress(await response.json(), metadata.sizeBytes, id!);
        if (next.offset !== offset + length) throw new Error("Invalid chunk acknowledgement");
        state = next;
      } catch (error) {
        const status = isCustomHttpError(error) ? error.status : undefined;
        if (
          signal?.aborted ||
          recoveredAt === offset ||
          (status !== undefined && status < 500 && ![408, 409, 429].includes(status))
        )
          throw error;
        recoveredAt = offset;
        const confirmed = await query();
        if (confirmed.offset < offset || confirmed.offset > offset + length) throw error;
        state = confirmed;
      }
      input.onProgress?.(state.offset);
    }
    const completed = await checked(await send(path() + "/complete", "POST"));
    await source.remove(key);
    return completed;
  } catch (error) {
    if (id && signal?.aborted) {
      const cancelled = await send(path(), "DELETE", { signal: undefined }).catch(() => null);
      if (cancelled?.ok || cancelled?.status === 404) await source.remove(key);
    }
    throw error;
  }
}
