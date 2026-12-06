// @effect-diagnostics nodeBuiltinImport:off -- Resumable uploads use the Node filesystem and randomly generated upload IDs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Semaphore from "effect/Semaphore";

import {
  extractSafeFileExtension,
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
import { isMissingFile, uploadIo, writeJsonAtomically } from "./fileTransferStorage.ts";

const uploadTtlMs = 6 * 60 * 60 * 1000;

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
  stateLock,
  getItems,
  getVersion,
  registerFile,
}: {
  readonly baseDir: string;
  readonly filesDirResolved: string;
  readonly requireIndex: Effect.Effect<void, FileTransferStorageError>;
  readonly maxFileBytes: number;
  readonly stateLock: Semaphore.Semaphore;
  readonly getItems: () => readonly StoredFileTransferItem[];
  readonly getVersion: () => number;
  readonly registerFile: RegisterFile;
}) {
  const uploadsDir = NodePath.join(baseDir, "uploads");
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
        (cause) => new FileTransferStorageError({ operation: "upload.manifest", cause }),
      ),
    );
    const name = sanitizeFileTransferFileName(manifest.name);
    const storedFileName = id + extractSafeFileExtension(name);
    const target = NodePath.join(filesDirResolved, storedFileName);
    return { ...paths, manifest, name, storedFileName, target };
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
      const row = yield* readManifest(entry.name).pipe(Effect.result);
      if (row._tag === "Success" && Date.parse(row.success.manifest.expiresAt) > now) continue;
      if (row._tag === "Failure" && row.failure._tag !== "FileTransferNotFoundError")
        return yield* new FileTransferStorageError({
          operation: "upload.cleanup",
          cause: row.failure,
        });
      yield* uploadIo("upload.cleanup", async () => {
        if (row._tag === "Success" && !getItems().some((item) => item.id === entry.name)) {
          await NodeFSP.rm(row.success.target, { force: true });
        }
        await NodeFSP.rm(uploadPaths(entry.name).dir, { recursive: true, force: true });
      });
    }
  });

  const initUpload = Effect.fn("FileTransferService.initUpload")(
    function* (input: typeof UploadInit.Type) {
      yield* requireIndex;
      if (!isUploadInit(input))
        return yield* new FileTransferValidationError({ message: "上传参数无效。" });
      if (input.sizeBytes > maxFileBytes)
        return yield* new FileTransferTooLargeError({
          maxBytes: maxFileBytes,
          message: "文件超过大小上限。",
        });
      const uploadId = NodeCrypto.randomUUID();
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
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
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
  const readUpload = Effect.fn("FileTransferService.readUpload")(
    (id: string) => openUpload(id).pipe(Effect.map((row) => row.progress)),
    stateLock.withPermit,
  );
  const writeChunk = Effect.fn("FileTransferService.writeChunk")(
    function* (id: string, offset: number, bytes: Uint8Array) {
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
          return yield* new FileTransferValidationError({ message: "已上传分片的内容不一致。" });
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
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
  const completeUpload = Effect.fn("FileTransferService.completeUpload")(
    function* (id: string) {
      yield* requireIndex;
      yield* checkedPaths(id);
      const existing = getItems().find((item) => item.id === id && item.kind === "file");
      if (existing) return { version: getVersion(), item: toPublicItem(existing) };
      const row = yield* openUpload(id);
      if (!row.progress.complete)
        return yield* new FileTransferValidationError({ message: "文件尚未上传完整。" });
      yield* uploadIo("upload.promote", async () => {
        await NodeFSP.mkdir(filesDirResolved, { recursive: true });
        try {
          await NodeFSP.rename(row.part, row.target);
        } catch (cause) {
          if (!isMissingFile(cause)) throw cause;
          await NodeFSP.access(row.target);
        }
      });
      const result = yield* registerFile(
        id,
        row.storedFileName,
        row.name,
        row.progress.sizeBytes,
        row.manifest,
      );
      yield* uploadIo("upload.cleanup", () =>
        NodeFSP.rm(row.dir, { recursive: true, force: true }),
      );
      return result;
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );
  const cancelUpload = Effect.fn("FileTransferService.cancelUpload")(
    function* (id: string) {
      yield* requireIndex;
      const row = yield* readManifest(id);
      yield* uploadIo("upload.cancel", async () => {
        if (!getItems().some((item) => item.id === id))
          await NodeFSP.rm(row.target, { force: true });
        await NodeFSP.rm(row.dir, { recursive: true, force: true });
      });
    },
    Effect.uninterruptible,
    stateLock.withPermit,
  );

  return { sweepUploads, initUpload, readUpload, writeChunk, completeUpload, cancelUpload };
}
