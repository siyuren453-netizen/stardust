// @effect-diagnostics nodeBuiltinImport:off -- Resumable uploads use the Node filesystem and randomly generated upload IDs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  extractSafeFileExtension,
  type FileTransferRuntimeOptions,
  type RegisterFile,
  FileTransferNotFoundError,
  FileTransferStorageError,
  FileTransferTooLargeError,
  FileTransferValidationError,
  isValidFileTransferId,
  sanitizeFileTransferFileName,
  type StoredFileTransferItem,
  toPublicItem,
  UploadInit,
} from "./fileTransferModel.ts";
import {
  isMissingFile,
  renameUploadedPartWithRetry,
  uploadIo,
  writeJsonAtomically,
} from "./fileTransferStorage.ts";

const uploadTtlMs = 6 * 60 * 60 * 1000;
const CORRUPT_MANIFEST_OPERATION = "upload.manifest.corrupt";

const UploadManifest = Schema.Struct({
  ...UploadInit.fields,
  chunkSize: Schema.Int,
  expiresAt: Schema.String,
});

const decodeManifestJson = Schema.decodeEffect(Schema.fromJsonString(UploadManifest));

const isUploadInit = Schema.is(UploadInit);

export function createFileTransferUploadSessions({
  baseDir,
  filesDirResolved,
  requireIndex,
  maxFileBytes,
  checkQuota,
  renameImpl,
  renameRetryDelaysMs,
  stateLock,
  getItems,
  getVersion,
  registerFile,
}: {
  readonly baseDir: string;
  readonly filesDirResolved: string;
  readonly requireIndex: Effect.Effect<void, FileTransferStorageError>;
  readonly maxFileBytes: number;
  readonly checkQuota?: (incomingBytes: number) => Effect.Effect<void, FileTransferTooLargeError>;
  readonly renameImpl: NonNullable<FileTransferRuntimeOptions["renameImpl"]>;
  readonly renameRetryDelaysMs: ReadonlyArray<number>;
  readonly stateLock: Semaphore.Semaphore;
  readonly getItems: () => readonly StoredFileTransferItem[];
  readonly getVersion: () => number;
  readonly registerFile: RegisterFile;
}) {
  const uploadsDir = NodePath.join(baseDir, "uploads");
  const uploadLocks = new Map<string, { readonly lock: Semaphore.Semaphore; waiters: number }>();

  // Lock hierarchy: uploadLock(uploadId) -> stateLock. Never acquire uploadLock while holding stateLock.
  const withUploadLock = <A, E, R>(uploadId: string, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const entry = uploadLocks.get(uploadId) ?? {
          lock: Semaphore.makeUnsafe(1),
          waiters: 0,
        };
        entry.waiters += 1;
        uploadLocks.set(uploadId, entry);
        return entry;
      }),
      (entry) => entry.lock.withPermit(effect),
      (entry) =>
        Effect.sync(() => {
          entry.waiters -= 1;
          if (entry.waiters === 0 && uploadLocks.get(uploadId) === entry) {
            uploadLocks.delete(uploadId);
          }
        }),
    );

  const uploadPaths = (uploadId: string) => {
    const dir = NodePath.join(uploadsDir, uploadId);
    return {
      dir,
      manifest: NodePath.join(dir, "manifest.json"),
      part: NodePath.join(dir, "data.part"),
    };
  };
  const checkedPaths = Effect.fn("FileTransferService.uploadPaths")(function* (id: string) {
    if (!isValidFileTransferId(id))
      return yield* new FileTransferValidationError({ message: "上传编号无效。" });
    return uploadPaths(id);
  });
  const readManifest = Effect.fn("FileTransferService.readUploadManifest")(function* (id: string) {
    const paths = yield* checkedPaths(id);
    const raw = yield* uploadIo("upload.manifest", () =>
      NodeFSP.readFile(paths.manifest, "utf8"),
    ).pipe(
      Effect.catchIf(
        (e) => isMissingFile(e.cause),
        () => Effect.fail(new FileTransferNotFoundError({ id, message: "上传已取消或过期。" })),
      ),
    );
    const manifest = yield* decodeManifestJson(raw).pipe(
      Effect.mapError(
        (cause) => new FileTransferStorageError({ operation: CORRUPT_MANIFEST_OPERATION, cause }),
      ),
    );
    const name = sanitizeFileTransferFileName(manifest.name);
    const storedFileName = id + extractSafeFileExtension(name);
    const target = NodePath.join(filesDirResolved, storedFileName);
    return { ...paths, manifest, name, storedFileName, target };
  });
  const isRegisteredItem = (id: string) =>
    stateLock.withPermit(Effect.sync(() => getItems().some((item) => item.id === id)));

  const sweepSingleUpload = Effect.fn("FileTransferService.sweepSingleUpload")(function* (
    uploadId: string,
    now: number,
  ) {
    const row = yield* readManifest(uploadId).pipe(Effect.result);
    if (row._tag === "Success") {
      if (Date.parse(row.success.manifest.expiresAt) > now) return;
      const registered = yield* isRegisteredItem(uploadId);
      yield* uploadIo("upload.cleanup", async () => {
        if (!registered) {
          await NodeFSP.rm(row.success.target, { force: true });
        }
        await NodeFSP.rm(uploadPaths(uploadId).dir, { recursive: true, force: true });
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to clean expired file-transfer upload directory.", {
            uploadId,
            cause: error.cause,
          }),
        ),
      );
      return;
    }

    if (row.failure._tag === "FileTransferNotFoundError") {
      yield* uploadIo("upload.cleanup", () =>
        NodeFSP.rm(uploadPaths(uploadId).dir, { recursive: true, force: true }),
      ).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to clean orphaned file-transfer upload directory.", {
            uploadId,
            cause: error.cause,
          }),
        ),
      );
      return;
    }

    if (
      row.failure._tag === "FileTransferStorageError" &&
      row.failure.operation === CORRUPT_MANIFEST_OPERATION
    ) {
      yield* Effect.logWarning("Quarantining corrupt file-transfer upload manifest.", {
        uploadId,
        cause: row.failure.cause,
      });
      // Only remove the staging directory; never touch filesDirResolved without a valid manifest.
      yield* uploadIo("upload.cleanup", () =>
        NodeFSP.rm(uploadPaths(uploadId).dir, { recursive: true, force: true }),
      ).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to clean corrupt file-transfer upload directory.", {
            uploadId,
            cause: error.cause,
          }),
        ),
      );
      return;
    }

    yield* Effect.logWarning("Skipping unreadable file-transfer upload manifest during sweep.", {
      uploadId,
      cause: row.failure,
    });
  });

  const sweepUploads = Effect.fn("FileTransferService.sweepUploads")(function* (now: number) {
    const dirs = yield* uploadIo("upload.list", async () => {
      try {
        return await NodeFSP.readdir(uploadsDir, { withFileTypes: true });
      } catch (cause) {
        if (isMissingFile(cause)) return [];
        throw cause;
      }
    });
    for (const entry of dirs) {
      if (!entry.isDirectory() || !isValidFileTransferId(entry.name)) continue;
      yield* withUploadLock(entry.name, Effect.uninterruptible(sweepSingleUpload(entry.name, now)));
    }
  });

  const initUpload = Effect.fn("FileTransferService.initUpload")(function* (
    input: typeof UploadInit.Type,
  ) {
    yield* requireIndex;
    if (!isUploadInit(input))
      return yield* new FileTransferValidationError({ message: "上传参数无效。" });
    if (input.sizeBytes > maxFileBytes)
      return yield* new FileTransferTooLargeError({
        maxBytes: maxFileBytes,
        message: "文件超过大小上限。",
      });
    if (checkQuota !== undefined && input.sizeBytes > 0) {
      yield* checkQuota(input.sizeBytes);
    }
    const uploadId = NodeCrypto.randomUUID();
    return yield* withUploadLock(
      uploadId,
      Effect.uninterruptible(
        Effect.gen(function* () {
          const paths = uploadPaths(uploadId);
          const chunkSize = input.chunkSize ?? 4 * 1024 * 1024;
          const expiresAt = DateTime.formatIso(
            DateTime.makeUnsafe((yield* Clock.currentTimeMillis) + uploadTtlMs),
          );
          yield* uploadIo("upload.init", async () => {
            await NodeFSP.mkdir(uploadsDir, { recursive: true });
            await NodeFSP.mkdir(paths.dir);
            try {
              await NodeFSP.writeFile(paths.part, "", { flag: "wx" });
              await writeJsonAtomically(paths.manifest, { ...input, chunkSize, expiresAt });
            } catch (cause) {
              await NodeFSP.rm(paths.dir, { recursive: true, force: true });
              throw cause;
            }
          });
          return {
            uploadId,
            chunkSize,
            sizeBytes: input.sizeBytes,
            uploadedBytes: 0,
            complete: input.sizeBytes === 0,
            expiresAt,
          };
        }),
      ),
    );
  });

  const openUpload = Effect.fn("FileTransferService.openUpload")(function* (uploadId: string) {
    yield* requireIndex;
    const row = yield* readManifest(uploadId);
    if (Date.parse(row.manifest.expiresAt) <= (yield* Clock.currentTimeMillis))
      return yield* new FileTransferNotFoundError({ id: uploadId, message: "上传已过期。" });
    // A crash between promotion and index persistence leaves the complete file at its final path.
    const { location, uploadedBytes } = yield* uploadIo("upload.stat", async () => {
      try {
        return { location: row.part, uploadedBytes: (await NodeFSP.stat(row.part)).size };
      } catch (cause) {
        if (!isMissingFile(cause)) throw cause;
        return { location: row.target, uploadedBytes: (await NodeFSP.stat(row.target)).size };
      }
    });
    const { sizeBytes, chunkSize, expiresAt } = row.manifest;
    return {
      ...row,
      location,
      progress: {
        uploadId,
        chunkSize,
        sizeBytes,
        expiresAt,
        uploadedBytes,
        complete: uploadedBytes === sizeBytes,
      },
    };
  });

  const readUpload = Effect.fn("FileTransferService.readUpload")(function* (id: string) {
    yield* checkedPaths(id);
    return yield* withUploadLock(id, openUpload(id).pipe(Effect.map((row) => row.progress)));
  });

  const writeChunk = Effect.fn("FileTransferService.writeChunk")(function* (
    id: string,
    offset: number,
    bytes: Uint8Array,
  ) {
    yield* checkedPaths(id);
    return yield* withUploadLock(
      id,
      Effect.uninterruptible(
        Effect.gen(function* () {
          const { part, location, progress } = yield* openUpload(id);
          if (bytes.byteLength > progress.chunkSize)
            return yield* new FileTransferTooLargeError({
              maxBytes: progress.chunkSize,
              message: "分片超过约定大小。",
            });
          const end = offset + bytes.byteLength;
          if (
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            offset > progress.uploadedBytes ||
            bytes.byteLength === 0 ||
            end > progress.sizeBytes ||
            (offset < progress.uploadedBytes && end > progress.uploadedBytes)
          )
            return yield* new FileTransferValidationError({ message: "分片位置或长度无效。" });
          if (offset < progress.uploadedBytes) {
            const equal = yield* uploadIo("upload.compare", async () => {
              const handle = await NodeFSP.open(location, "r");
              try {
                const saved = Buffer.alloc(bytes.length);
                const { bytesRead } = await handle.read(saved, 0, saved.length, offset);
                return bytesRead === saved.length && saved.equals(bytes);
              } finally {
                await handle.close();
              }
            });
            if (!equal)
              return yield* new FileTransferValidationError({
                message: "已上传分片的内容不一致。",
              });
            return progress;
          }
          yield* uploadIo("upload.append", async () => {
            try {
              await NodeFSP.appendFile(part, bytes);
            } catch (cause) {
              await NodeFSP.truncate(part, offset);
              throw cause;
            }
          });
          return { ...progress, uploadedBytes: end, complete: end === progress.sizeBytes };
        }),
      ),
    );
  });

  const completeUpload = Effect.fn("FileTransferService.completeUpload")(function* (id: string) {
    yield* requireIndex;
    yield* checkedPaths(id);
    return yield* withUploadLock(
      id,
      Effect.uninterruptible(
        Effect.gen(function* () {
          const existing = yield* stateLock.withPermit(
            Effect.sync(() => {
              const found = getItems().find((item) => item.id === id && item.kind === "file");
              return found ? { version: getVersion(), item: toPublicItem(found) } : null;
            }),
          );
          if (existing !== null) return existing;

          const row = yield* openUpload(id);
          if (!row.progress.complete)
            return yield* new FileTransferValidationError({ message: "文件尚未上传完整。" });
          if (checkQuota !== undefined && row.progress.sizeBytes > 0) {
            yield* checkQuota(row.progress.sizeBytes);
          }
          yield* uploadIo("upload.promote", () =>
            NodeFSP.mkdir(filesDirResolved, { recursive: true }),
          );
          yield* renameUploadedPartWithRetry(
            row.part,
            row.target,
            renameImpl,
            renameRetryDelaysMs,
            "upload.promote",
          ).pipe(
            Effect.catchIf(
              (error) => isMissingFile(error.cause),
              () => uploadIo("upload.promote", () => NodeFSP.access(row.target)),
            ),
          );
          const result = yield* stateLock
            .withPermit(
              Effect.gen(function* () {
                const registered = getItems().find(
                  (item) => item.id === id && item.kind === "file",
                );
                if (registered) return { version: getVersion(), item: toPublicItem(registered) };
                return yield* registerFile(
                  id,
                  row.storedFileName,
                  row.name,
                  row.progress.sizeBytes,
                  row.manifest,
                );
              }),
            )
            .pipe(
              Effect.tapError((error) =>
                error._tag === "FileTransferTooLargeError"
                  ? uploadIo("upload.rollback", async () => {
                      await NodeFSP.rm(row.target, { force: true });
                      await NodeFSP.rm(row.dir, { recursive: true, force: true });
                    }).pipe(Effect.ignore)
                  : Effect.void,
              ),
            );
          yield* uploadIo("upload.cleanup", () =>
            NodeFSP.rm(row.dir, { recursive: true, force: true }),
          );
          return result;
        }),
      ),
    );
  });

  const cancelUpload = Effect.fn("FileTransferService.cancelUpload")(function* (id: string) {
    yield* requireIndex;
    yield* checkedPaths(id);
    return yield* withUploadLock(
      id,
      Effect.uninterruptible(
        Effect.gen(function* () {
          const row = yield* readManifest(id);
          const registered = yield* isRegisteredItem(id);
          yield* uploadIo("upload.cancel", async () => {
            if (!registered) await NodeFSP.rm(row.target, { force: true });
            await NodeFSP.rm(row.dir, { recursive: true, force: true });
          });
        }),
      ),
    );
  });

  return { sweepUploads, initUpload, readUpload, writeChunk, completeUpload, cancelUpload };
}
