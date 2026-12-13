// @effect-diagnostics nodeBuiltinImport:off -- Resumable host-fs uploads stage chunks in .part files inside the target directory.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { forkParked } from "../serverActivation.ts";
import {
  HostFsForbiddenError,
  HostFsIoError,
  HostFsNotFoundError,
  HostFsTooLargeError,
  HostFsValidationError,
  isHostFsError,
  isProtectedSystemPath,
  mapFsError,
  validateAndResolveHostPath,
  validateAndSanitizeUploadFileName,
  verifyHostPathAccess,
  type HostFsError,
} from "./fileTransferHostFsSecurity.ts";
import { type HostFsEntry } from "./fileTransferHostFsBrowse.ts";
import { isSafeRasterImageFileName } from "./fileTransferHostFsPreview.ts";
import {
  formatByteLimitLabel,
  promotePartFileWithoutOverwrite,
} from "./fileTransferHostFsTransfer.ts";
import { isMissingFile } from "./fileTransferStorage.ts";

export const hostFsUploadRegistryDir = (stateDir: string) =>
  NodePath.join(stateDir, "host-fs-uploads");

const decodeUploadRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      partPath: Schema.String,
      dirDevice: Schema.Finite,
      dirInode: Schema.Finite,
      expiresAtMs: Schema.Finite,
    }),
  ),
);

export const HOST_FS_MAX_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;

const HOST_FS_UPLOAD_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_ACTIVE_UPLOAD_SESSIONS = 256;
const MAX_COMPLETED_UPLOAD_RECORDS = 256;
const HOST_FS_UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOST_FS_PART_FILE_PATTERN =
  /^\.glimmer-upload-(?:[a-f0-9]{16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.part$/iu;

export interface HostFsUploadProgress {
  readonly uploadId: string;
  readonly chunkSize: number;
  readonly sizeBytes: number;
  readonly uploadedBytes: number;
  readonly expiresAt: string;
  readonly complete: boolean;
}

export interface HostFsUploadCompleteResult {
  readonly entry: HostFsEntry;
  readonly renamedFrom?: string | undefined;
}

interface HostFsUploadSession {
  readonly dirPath: string;
  readonly dirDevice: number;
  readonly dirInode: number;
  readonly sanitizedName: string;
  readonly sizeBytes: number;
  readonly chunkSize: number;
  readonly expiresAtMs: number;
  readonly partPath: string;
}

interface HostFsCompletedUpload {
  readonly entry: HostFsEntry;
  readonly renamedFrom: string | undefined;
  readonly expiresAtMs: number;
}

const uploadIo = <A>(task: () => Promise<A>) =>
  Effect.tryPromise({
    try: task,
    catch: (cause) => (isHostFsError(cause) ? cause : mapFsError(cause, "上传临时文件读写失败。")),
  });

export function createHostFsUploadSessions({
  maxUploadBytes,
  registryDir,
}: {
  readonly maxUploadBytes: number;
  readonly registryDir: string | undefined;
}) {
  const sessions = new Map<string, HostFsUploadSession>();
  const activeParts = new Set<string>();
  const completedUploads = new Map<string, HostFsCompletedUpload>();
  const uploadLocks = new Map<string, { readonly lock: Semaphore.Semaphore; waiters: number }>();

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

  const checkedUploadId = Effect.fn("HostFsUpload.checkedId")(function* (uploadId: string) {
    if (!HOST_FS_UPLOAD_ID_PATTERN.test(uploadId)) {
      return yield* new HostFsValidationError({ message: "上传编号无效。" });
    }
    return uploadId;
  });

  const registryEntry = (id: string) => {
    const root = registryDir;
    return root === undefined ? undefined : NodePath.join(root, id + ".json");
  };

  const forgetPart = async (id: string, partPath: string) => {
    activeParts.delete(partPath);
    const record = registryEntry(id);
    if (record !== undefined) await NodeFSP.rm(record, { force: true }).catch(() => undefined);
  };

  const removeRecordedPart = async (
    session: Pick<HostFsUploadSession, "partPath" | "dirDevice" | "dirInode">,
  ) => {
    const parent = NodePath.dirname(session.partPath);
    const folder = await NodeFSP.lstat(parent).catch(() => null);
    if (
      !folder?.isDirectory() ||
      folder.dev !== session.dirDevice ||
      folder.ino !== session.dirInode
    )
      return;
    if ((await NodeFSP.realpath(parent)) !== parent) return;
    await NodeFSP.rm(session.partPath, { force: true });
  };

  const removeSessionFiles = (id: string, session: HostFsUploadSession) =>
    Effect.promise(async () => {
      try {
        await removeRecordedPart(session);
        await forgetPart(id, session.partPath);
      } catch {
        activeParts.delete(session.partPath);
      }
    });

  const sweepExpiredState = Effect.fn("HostFsUpload.sweepState")(function* (now: number) {
    for (const [uploadId, session] of sessions) {
      if (session.expiresAtMs > now) continue;
      yield* withUploadLock(
        uploadId,
        Effect.gen(function* () {
          if (sessions.get(uploadId) !== session) return;
          sessions.delete(uploadId);
          yield* removeSessionFiles(uploadId, session);
        }),
      );
    }
    for (const [uploadId, record] of completedUploads) {
      if (record.expiresAtMs <= now) {
        completedUploads.delete(uploadId);
      }
    }
  });

  // Removes abandoned .part files (from expired sessions or crashed direct uploads) in the target directory.
  const sweepStalePartFiles = Effect.fn("HostFsUpload.sweepStaleParts")(function* (
    dirPath: string,
    platform: NodeJS.Platform,
    now: number,
  ) {
    const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
    yield* Effect.promise(async () => {
      const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true }).catch(() => null);
      if (entries === null) return;
      for (const entry of entries) {
        if (!entry.isFile() || !HOST_FS_PART_FILE_PATTERN.test(entry.name)) continue;
        const fullPath = pathMod.join(dirPath, entry.name);
        if (activeParts.has(fullPath)) continue;
        const stat = await NodeFSP.lstat(fullPath).catch(() => null);
        if (
          stat?.isFile() &&
          !activeParts.has(fullPath) &&
          now - stat.mtimeMs >= HOST_FS_UPLOAD_TTL_MS
        ) {
          await NodeFSP.rm(fullPath, { force: true }).catch(() => undefined);
        }
      }
    });
  });

  const openSession = Effect.fn("HostFsUpload.open")(function* (uploadId: string) {
    const session = sessions.get(uploadId);
    if (session === undefined) {
      return yield* new HostFsNotFoundError({ message: "上传已取消或过期。" });
    }
    const now = yield* Clock.currentTimeMillis;
    if (session.expiresAtMs <= now) {
      sessions.delete(uploadId);
      yield* removeSessionFiles(uploadId, session);
      return yield* new HostFsNotFoundError({ message: "上传已过期。" });
    }
    const statResult = yield* Effect.tryPromise({
      try: async () => (await NodeFSP.stat(session.partPath)).size,
      catch: (cause) =>
        isMissingFile(cause)
          ? new HostFsNotFoundError({ message: "上传已取消或过期。" })
          : mapFsError(cause, "无法读取上传进度。"),
    }).pipe(Effect.result);
    if (statResult._tag === "Failure") {
      if (statResult.failure._tag === "HostFsNotFoundError") {
        sessions.delete(uploadId);
        yield* Effect.promise(() => forgetPart(uploadId, session.partPath));
      }
      return yield* statResult.failure;
    }
    return {
      session,
      progress: {
        uploadId,
        chunkSize: session.chunkSize,
        sizeBytes: session.sizeBytes,
        uploadedBytes: statResult.success,
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(session.expiresAtMs)),
        complete: statResult.success === session.sizeBytes,
      } satisfies HostFsUploadProgress,
    };
  });

  const initUpload: (input: {
    readonly rawDir: string | null | undefined;
    readonly rawName: string | null | undefined;
    readonly sizeBytes: number | undefined;
    readonly chunkSize: number | undefined;
    readonly platform: NodeJS.Platform;
  }) => Effect.Effect<HostFsUploadProgress, HostFsError> = Effect.fn("HostFsUpload.init")(
    function* (input: {
      readonly rawDir: string | null | undefined;
      readonly rawName: string | null | undefined;
      readonly sizeBytes: number | undefined;
      readonly chunkSize: number | undefined;
      readonly platform: NodeJS.Platform;
    }) {
      const platform = input.platform;
      const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
      const now = yield* Clock.currentTimeMillis;
      yield* sweepExpiredState(now);

      if (
        typeof input.sizeBytes !== "number" ||
        !Number.isSafeInteger(input.sizeBytes) ||
        input.sizeBytes < 0
      ) {
        return yield* new HostFsValidationError({ message: "上传参数无效。" });
      }
      if (input.sizeBytes > maxUploadBytes) {
        return yield* new HostFsTooLargeError({
          message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxUploadBytes)}）。`,
          maxBytes: maxUploadBytes,
        });
      }
      const sizeBytes = input.sizeBytes;
      const chunkSize = input.chunkSize ?? DEFAULT_UPLOAD_CHUNK_BYTES;
      if (
        !Number.isSafeInteger(chunkSize) ||
        chunkSize < 1 ||
        chunkSize > HOST_FS_MAX_UPLOAD_CHUNK_BYTES
      ) {
        return yield* new HostFsValidationError({ message: "分片大小无效。" });
      }
      const validatedDir = validateAndResolveHostPath(input.rawDir, platform);
      if (!validatedDir.ok) {
        return yield* new HostFsValidationError({ message: validatedDir.message });
      }
      const validatedName = validateAndSanitizeUploadFileName(input.rawName);
      if (!validatedName.ok) {
        return yield* new HostFsValidationError({ message: validatedName.message });
      }

      const checkedDir = yield* Effect.promise(() =>
        verifyHostPathAccess(validatedDir.path, platform, "write"),
      );
      if (!checkedDir.ok) return yield* checkedDir.error;
      const dirPath = checkedDir.realPath;
      if (!checkedDir.lstat.isDirectory()) {
        return yield* new HostFsValidationError({ message: "目标路径不是文件夹。" });
      }
      if (isProtectedSystemPath(pathMod.join(dirPath, validatedName.name), platform, "write")) {
        return yield* new HostFsForbiddenError({ message: "拒绝写入受保护的系统路径。" });
      }
      if (sessions.size >= MAX_ACTIVE_UPLOAD_SESSIONS) {
        return yield* new HostFsIoError({ message: "进行中的上传任务过多。", status: 429 });
      }

      yield* sweepStalePartFiles(dirPath, platform, now);

      const uploadId = NodeCrypto.randomUUID();
      const partPath = pathMod.join(dirPath, `.glimmer-upload-${uploadId}.part`);
      if (pathMod.dirname(partPath) !== dirPath) {
        return yield* new HostFsValidationError({ message: "上传临时文件路径校验失败。" });
      }
      const expiresAtMs = now + HOST_FS_UPLOAD_TTL_MS;
      yield* withUploadLock(
        uploadId,
        Effect.uninterruptible(
          uploadIo(async () => {
            const session = {
              dirPath,
              dirDevice: checkedDir.lstat.dev,
              dirInode: checkedDir.lstat.ino,
              sanitizedName: validatedName.name,
              sizeBytes,
              chunkSize,
              expiresAtMs,
              partPath,
            };
            activeParts.add(partPath);
            try {
              const record = registryEntry(uploadId);
              if (record !== undefined) {
                await NodeFSP.mkdir(NodePath.dirname(record), { recursive: true, mode: 0o700 });
                await NodeFSP.writeFile(record, JSON.stringify(session), {
                  flag: "wx",
                  mode: 0o600,
                });
              }
              await NodeFSP.writeFile(partPath, "", { flag: "wx", mode: 0o600 });
              sessions.set(uploadId, session);
            } catch (error) {
              await forgetPart(uploadId, partPath);
              throw error;
            }
          }),
        ),
      );
      return {
        uploadId,
        chunkSize,
        sizeBytes,
        uploadedBytes: 0,
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
        complete: sizeBytes === 0,
      } satisfies HostFsUploadProgress;
    },
  );

  const readUpload: (uploadId: string) => Effect.Effect<HostFsUploadProgress, HostFsError> =
    Effect.fn("HostFsUpload.read")(function* (uploadId: string) {
      yield* checkedUploadId(uploadId);
      return yield* withUploadLock(
        uploadId,
        openSession(uploadId).pipe(Effect.map((row) => row.progress)),
      );
    });

  const writeChunk: (
    uploadId: string,
    offset: number,
    bytes: Uint8Array,
  ) => Effect.Effect<HostFsUploadProgress, HostFsError> = Effect.fn("HostFsUpload.writeChunk")(
    function* (uploadId: string, offset: number, bytes: Uint8Array) {
      yield* checkedUploadId(uploadId);
      return yield* withUploadLock(
        uploadId,
        Effect.uninterruptible(
          Effect.gen(function* () {
            const { session, progress } = yield* openSession(uploadId);
            if (bytes.byteLength > progress.chunkSize) {
              return yield* new HostFsTooLargeError({
                maxBytes: progress.chunkSize,
                message: "分片超过约定大小。",
              });
            }
            const end = offset + bytes.byteLength;
            if (
              !Number.isSafeInteger(offset) ||
              offset < 0 ||
              offset > progress.uploadedBytes ||
              bytes.byteLength === 0 ||
              end > progress.sizeBytes ||
              (offset < progress.uploadedBytes && end > progress.uploadedBytes)
            ) {
              return yield* new HostFsValidationError({ message: "分片位置或长度无效。" });
            }
            if (offset < progress.uploadedBytes) {
              const equal = yield* uploadIo(async () => {
                const handle = await NodeFSP.open(session.partPath, "r");
                try {
                  const saved = Buffer.alloc(bytes.length);
                  const { bytesRead } = await handle.read(saved, 0, saved.length, offset);
                  return bytesRead === saved.length && saved.equals(bytes);
                } finally {
                  await handle.close();
                }
              });
              if (!equal) {
                return yield* new HostFsValidationError({
                  message: "已上传分片的内容不一致。",
                });
              }
              return progress;
            }
            yield* uploadIo(async () => {
              try {
                await NodeFSP.appendFile(session.partPath, bytes);
              } catch (cause) {
                await NodeFSP.truncate(session.partPath, offset).catch(() => undefined);
                throw cause;
              }
            });
            return { ...progress, uploadedBytes: end, complete: end === progress.sizeBytes };
          }),
        ),
      );
    },
  );

  const completeUpload: (
    uploadId: string,
    platform: NodeJS.Platform,
  ) => Effect.Effect<HostFsUploadCompleteResult, HostFsError> = Effect.fn("HostFsUpload.complete")(
    function* (uploadId: string, platform: NodeJS.Platform) {
      yield* checkedUploadId(uploadId);
      return yield* withUploadLock(
        uploadId,
        Effect.uninterruptible(
          Effect.gen(function* () {
            const completed = completedUploads.get(uploadId);
            if (completed !== undefined) {
              return {
                entry: completed.entry,
                ...(completed.renamedFrom !== undefined
                  ? { renamedFrom: completed.renamedFrom }
                  : {}),
              } satisfies HostFsUploadCompleteResult;
            }

            const { session, progress } = yield* openSession(uploadId);
            if (!progress.complete) {
              return yield* new HostFsValidationError({ message: "文件尚未上传完整。" });
            }
            const currentDir = yield* Effect.promise(() =>
              verifyHostPathAccess(session.dirPath, platform, "write"),
            );
            if (!currentDir.ok) return yield* currentDir.error;
            if (
              currentDir.lstat.dev !== session.dirDevice ||
              currentDir.lstat.ino !== session.dirInode
            ) {
              return yield* new HostFsForbiddenError({ message: "上传期间目标目录已变更。" });
            }
            const promoted = yield* uploadIo(() =>
              promotePartFileWithoutOverwrite({
                dirPath: session.dirPath,
                partPath: session.partPath,
                sanitizedName: session.sanitizedName,
                platform,
              }),
            );
            sessions.delete(uploadId);
            yield* Effect.promise(() => forgetPart(uploadId, session.partPath));

            const [finalStat, nowMs] = yield* Effect.all([
              Effect.promise(() => NodeFSP.stat(promoted.finalPath).catch(() => null)),
              Clock.currentTimeMillis,
            ]);
            const entry: HostFsEntry = {
              name: promoted.finalName,
              path: promoted.finalPath,
              kind: "file",
              size: finalStat?.size ?? session.sizeBytes,
              mtimeMs: finalStat ? Math.trunc(finalStat.mtimeMs) : nowMs,
              isImage: isSafeRasterImageFileName(promoted.finalName),
            };
            completedUploads.set(uploadId, {
              entry,
              renamedFrom: promoted.renamedFrom,
              expiresAtMs: session.expiresAtMs,
            });
            if (completedUploads.size > MAX_COMPLETED_UPLOAD_RECORDS) {
              const oldest = completedUploads.keys().next();
              if (!oldest.done) completedUploads.delete(oldest.value);
            }
            return {
              entry,
              ...(promoted.renamedFrom !== undefined ? { renamedFrom: promoted.renamedFrom } : {}),
            } satisfies HostFsUploadCompleteResult;
          }),
        ),
      );
    },
  );

  const cancelUpload: (uploadId: string) => Effect.Effect<void, HostFsError> = Effect.fn(
    "HostFsUpload.cancel",
  )(function* (uploadId: string) {
    yield* checkedUploadId(uploadId);
    return yield* withUploadLock(
      uploadId,
      Effect.uninterruptible(
        Effect.gen(function* () {
          const session = sessions.get(uploadId);
          if (session === undefined) {
            if (completedUploads.has(uploadId)) return;
            return yield* new HostFsNotFoundError({ message: "上传已取消或过期。" });
          }
          sessions.delete(uploadId);
          yield* removeSessionFiles(uploadId, session);
        }),
      ),
    );
  });

  const sweep = Effect.fn("HostFsUpload.sweep")(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* sweepExpiredState(now);
    const root = registryDir;
    if (root === undefined) return;
    yield* Effect.promise(async () => {
      const entries = await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const id = entry.name.slice(0, -5);
        if (
          !entry.isFile() ||
          !entry.name.endsWith(".json") ||
          !HOST_FS_UPLOAD_ID_PATTERN.test(id) ||
          sessions.has(id) ||
          uploadLocks.has(id)
        )
          continue;
        const record = NodePath.join(root, entry.name);
        try {
          const decoded = decodeUploadRecord(await NodeFSP.readFile(record, "utf8"));
          if (decoded._tag === "None") continue;
          const data = decoded.value;
          if (
            !NodePath.isAbsolute(data.partPath) ||
            NodePath.basename(data.partPath) !== `.glimmer-upload-${id}.part` ||
            data.expiresAtMs > now ||
            activeParts.has(data.partPath) ||
            uploadLocks.has(id)
          )
            continue;
          await removeRecordedPart({
            partPath: data.partPath,
            dirDevice: data.dirDevice,
            dirInode: data.dirInode,
          });
          await forgetPart(id, data.partPath);
        } catch {
          // Keep the record so a temporary filesystem failure can be retried.
        }
      }
    });
  });

  const maintenance = sweep().pipe(
    Effect.andThen(
      forkParked(
        Effect.sleep("15 minutes").pipe(
          Effect.andThen(sweep().pipe(Effect.repeat(Schedule.spaced("15 minutes")))),
        ),
      ),
    ),
  );

  return { initUpload, readUpload, writeChunk, completeUpload, cancelUpload, maintenance };
}
