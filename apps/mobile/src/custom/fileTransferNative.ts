import { transferFraction } from "@t3tools/client-runtime/file-transfer/queue";
import { isRecord, readFiniteNumber } from "@t3tools/client-runtime/file-transfer/http";
import { CustomHttpError, fetchCustomApi, type CustomServerConnection } from "./customHttp";
import {
  MOBILE_DOWNLOADED_FILES_DIR_NAME,
  MOBILE_DOWNLOADED_FILE_META_NAME,
  MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME,
  getAndroidDownloadedFilesModule,
  inferDownloadedFileMimeType,
  inferDownloadedFileSourceFromBucket,
  serializeDownloadedFileMetadata,
  type DownloadedFileMetadata,
  type PublicDownloadInfo,
} from "./downloadedFiles";
import { registerActivePublicDownloadCacheDir } from "./localStorageCleanup";
import {
  type MobileFileTransferProgress,
  type MobileFileTransferUploadTransportInput,
  type MobileFileTransferUploadTransportOutput,
  type MobileFileTransferUploadTransport,
  type MobileFileTransferDownloadTransportInput,
  type MobileFileTransferDownloadTransportOutput,
  type MobileFileTransferDownloadTransport,
  extractHttpStatusFromError,
  sanitizeFileTransferLocalName,
} from "./fileTransferShared";

export function normalizeProgress(
  transferredRaw: number | bigint,
  totalRaw: number | bigint,
): MobileFileTransferProgress {
  const bytesTransferred = Math.max(0, Number(transferredRaw) || 0);
  const totalBytes = Number(totalRaw) > 0 ? Number(totalRaw) : 0;
  const fraction = transferFraction(bytesTransferred, totalBytes);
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

export async function runNativeFileUpload(
  input: MobileFileTransferUploadTransportInput,
): Promise<MobileFileTransferUploadTransportOutput> {
  const expoFs = await import("expo-file-system");
  return runFileUploadWithExpoFs(expoFs as unknown as NativeUploadFsModuleLike, input);
}

export async function readNativeFileSizeBytes(fileUri: string): Promise<number | null> {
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
  const releaseActivePublicCacheDir = publicStorage
    ? registerActivePublicDownloadCacheDir(publicStorage.id)
    : null;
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
    releaseActivePublicCacheDir?.();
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

export async function runNativeFileDownload(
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

export function parseJsonRecord(text: string): Record<string, unknown> | null {
  if (!text || text.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function runMobileUpload(
  input: {
    readonly connection: CustomServerConnection;
    readonly fileUri: string;
    readonly signal?: AbortSignal | undefined;
    readonly onProgress?: ((progress: MobileFileTransferProgress) => void) | undefined;
  },
  pathname: string,
  runTransport: MobileFileTransferUploadTransport,
) {
  const response = await fetchCustomApi({
    connection: input.connection,
    pathname,
    method: "POST",
    timeoutMs: 0,
    signal: input.signal,
    headers: { "Content-Type": "application/octet-stream" },
    fetchImpl: async (url, init) => {
      const result = await runTransport({
        url: String(url),
        fileUri: input.fileUri,
        headers: init?.headers as Record<string, string>,
        signal: init?.signal ?? undefined,
        onProgress: input.onProgress,
      });
      return new Response([204, 205, 304].includes(result.status) ? null : result.body, {
        status: result.status,
      });
    },
  });
  return { status: response.status, body: await response.text() };
}

export async function runMobileDownload(
  connection: CustomServerConnection,
  pathname: string,
  input: Omit<MobileFileTransferDownloadTransportInput, "url" | "headers">,
  runTransport: MobileFileTransferDownloadTransport,
) {
  let downloaded: MobileFileTransferDownloadTransportOutput | undefined;
  const response = await fetchCustomApi({
    connection,
    pathname,
    method: "GET",
    timeoutMs: 0,
    signal: input.signal,
    headers: { Accept: "*/*" },
    fetchImpl: async (url, init) => {
      try {
        downloaded = await runTransport({
          ...input,
          url: String(url),
          headers: init?.headers as Record<string, string>,
          signal: init?.signal ?? undefined,
        });
        return new Response(null, { status: 204 });
      } catch (error) {
        const status = extractHttpStatusFromError(error);
        if (status === null || status < 400 || status > 599) throw error;
        return Response.json(
          { error: error instanceof Error ? error.message : `HTTP ${status}` },
          { status },
        );
      }
    },
  });
  if (response.ok && downloaded) return downloaded;
  throw (
    response.diagnostics ??
    new CustomHttpError({ status: response.status, message: `HTTP ${response.status}` })
  );
}
