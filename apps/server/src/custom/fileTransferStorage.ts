// @effect-diagnostics nodeBuiltinImport:off -- File storage uses Node filesystem streams, atomic writes, and file-manager processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { awaitDetachedSpawn } from "../process/windowsVerbatimSpawn.ts";

import {
  buildTextItemName,
  buildTextPreview,
  extractSafeFileExtension,
  type FileTransferRuntimeOptions,
  FileTransferStorageError,
  FileTransferTooLargeError,
  formatByteLimitLabel,
  type RegisterFile,
  isValidFileTransferId,
  normalizeSourceClient,
  resolveContainedFilePath,
  resolveFileMimeAndPreviewability,
  sanitizeFileTransferFileName,
  type StoredFileTransferItem,
} from "./fileTransferModel.ts";

export const UPLOAD_RENAME_RETRY_DELAYS_MS: ReadonlyArray<number> = [50, 100, 200, 400];

function isWindowsRenamePermissionError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "EPERM" || code === "EACCES";
}

function isTransientUploadRenameError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

export const renameUploadedPartWithRetry = Effect.fn("FileTransferService.renameUploadedPart")(
  function* (
    partPath: string,
    targetPath: string,
    renameImpl: (oldPath: string, newPath: string) => Promise<void>,
    retryDelaysMs: ReadonlyArray<number>,
    operation = "upload.rename",
  ) {
    let attempt = 0;
    while (true) {
      const outcome = yield* Effect.tryPromise({
        try: () => renameImpl(partPath, targetPath),
        catch: (cause) => new FileTransferStorageError({ operation, cause }),
      }).pipe(Effect.result);
      if (outcome._tag === "Success") {
        return;
      }
      const error = outcome.failure;
      const delayMs = retryDelaysMs[attempt];
      if (!isTransientUploadRenameError(error.cause) || delayMs === undefined) {
        return yield* error;
      }
      attempt += 1;
      yield* Effect.sleep(Duration.millis(delayMs));
    }
  },
);

export async function writeJsonAtomically(filePath: string, payload: unknown): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await NodeFSP.writeFile(tempPath, serialized, { encoding: "utf8", flag: "wx" });
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function writeTextFileAtomically(filePath: string, text: string): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  await NodeFSP.writeFile(tempPath, text, "utf8");
  try {
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    if (isWindowsRenamePermissionError(error)) {
      await NodeFSP.writeFile(filePath, text, "utf8");
      return;
    }
    throw error;
  }
}

export async function loadStoredIndex(
  indexPath: string,
  filesDirResolved: string,
  retentionMs: number,
  inlineTextMaxBytes: number,
): Promise<{
  readonly version: number;
  readonly items: StoredFileTransferItem[];
  readonly migrated: boolean;
}> {
  let raw: string;
  try {
    raw = await NodeFSP.readFile(indexPath, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    // A dangling link still occupies the index path and must be preserved.
    try {
      await NodeFSP.lstat(indexPath);
    } catch (statError) {
      if (!isMissingFile(statError)) throw statError;
      return { version: 0, items: [], migrated: false };
    }
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Invalid file transfer index.");
  }
  const { version, items: rawItems } = parsed as Record<string, unknown>;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 0 ||
    !Array.isArray(rawItems)
  ) {
    throw new Error("Invalid file transfer index version or items.");
  }
  const seenIds = new Set<string>();
  const items: StoredFileTransferItem[] = [];

  for (const candidate of rawItems) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const record = candidate as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    if (!isValidFileTransferId(id) || seenIds.has(id)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const kind = record.kind === "file" || record.kind === "text" ? record.kind : null;
    if (kind === null) {
      throw new Error("Invalid item in file transfer index.");
    }
    const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
    const createdAtMs = Date.parse(createdAt);
    if (!Number.isFinite(createdAtMs)) {
      throw new Error("Invalid item in file transfer index.");
    }
    const expiresAtRaw = typeof record.expiresAt === "string" ? record.expiresAt : "";
    const parsedExpiresAtMs = Date.parse(expiresAtRaw);
    const expiresAtMs = Number.isFinite(parsedExpiresAtMs)
      ? parsedExpiresAtMs
      : createdAtMs + retentionMs;
    const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs));
    const { sourceClient, sourceLabel } = normalizeSourceClient(
      typeof record.sourceClient === "string" ? record.sourceClient : undefined,
    );

    if (kind === "file") {
      const storedFileName = typeof record.storedFileName === "string" ? record.storedFileName : "";
      if (resolveContainedFilePath(filesDirResolved, storedFileName) === null) {
        throw new Error("Invalid file name in file transfer index.");
      }
      const name = sanitizeFileTransferFileName(
        typeof record.name === "string" ? record.name : undefined,
      );
      const { mimeType, isImage } = resolveFileMimeAndPreviewability(
        name,
        typeof record.mimeType === "string" ? record.mimeType : undefined,
      );
      const sizeBytes =
        typeof record.sizeBytes === "number" &&
        Number.isFinite(record.sizeBytes) &&
        record.sizeBytes >= 0
          ? Math.trunc(record.sizeBytes)
          : 0;
      seenIds.add(id);
      items.push({
        id,
        kind: "file",
        name,
        storedFileName,
        mimeType,
        sizeBytes,
        isImage,
        sourceClient,
        sourceLabel: typeof record.sourceLabel === "string" ? record.sourceLabel : sourceLabel,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
        expiresAt,
        createdAtMs,
        expiresAtMs,
      });
    } else {
      const storedTextFileName =
        typeof record.storedTextFileName === "string" ? record.storedTextFileName : "";
      if (storedTextFileName.length > 0) {
        if (resolveContainedFilePath(filesDirResolved, storedTextFileName) === null) {
          throw new Error("Invalid text file name in file transfer index.");
        }
        const textPreview = typeof record.textPreview === "string" ? record.textPreview : "";
        const rawSize =
          typeof record.textSizeBytes === "number" &&
          Number.isFinite(record.textSizeBytes) &&
          record.textSizeBytes >= 0
            ? Math.trunc(record.textSizeBytes)
            : typeof record.sizeBytes === "number" &&
                Number.isFinite(record.sizeBytes) &&
                record.sizeBytes >= 0
              ? Math.trunc(record.sizeBytes)
              : Buffer.byteLength(textPreview, "utf8");
        const name =
          typeof record.name === "string" && record.name.trim().length > 0
            ? buildTextItemName(textPreview, record.name)
            : buildTextItemName(textPreview, undefined);
        seenIds.add(id);
        items.push({
          id,
          kind: "text",
          name,
          storedTextFileName,
          mimeType: "text/plain; charset=utf-8",
          sizeBytes: rawSize,
          textPreview,
          textSizeBytes: rawSize,
          hasFullText: true,
          isImage: false,
          sourceClient,
          sourceLabel,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
          expiresAt,
          createdAtMs,
          expiresAtMs,
        });
        continue;
      }

      const textContent = typeof record.textContent === "string" ? record.textContent : "";
      if (textContent.trim().length === 0) {
        throw new Error("Missing text in file transfer index.");
      }
      const name =
        typeof record.name === "string" && record.name.trim().length > 0
          ? buildTextItemName(textContent, record.name)
          : buildTextItemName(textContent, undefined);
      const sizeBytes = Buffer.byteLength(textContent, "utf8");
      const textPreview = buildTextPreview(textContent);
      seenIds.add(id);

      items.push({
        id,
        kind: "text",
        name,
        mimeType: "text/plain; charset=utf-8",
        sizeBytes,
        textContent,
        textPreview,
        textSizeBytes: sizeBytes,
        hasFullText: true,
        isImage: false,
        sourceClient,
        sourceLabel,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(createdAtMs)),
        expiresAt,
        createdAtMs,
        expiresAtMs,
      });
    }
  }

  let migrated = false;
  for (const [index, item] of items.entries()) {
    if (
      item.kind !== "text" ||
      item.textContent === undefined ||
      item.sizeBytes <= inlineTextMaxBytes
    )
      continue;
    const splitName = `${item.id}.txt`;
    const splitPath = resolveContainedFilePath(filesDirResolved, splitName);
    if (splitPath === null) continue;
    try {
      await writeTextFileAtomically(splitPath, item.textContent);
      items[index] = { ...item, textContent: undefined, storedTextFileName: splitName };
      migrated = true;
    } catch {
      // Keep inline when disk migration is unavailable.
    }
  }
  items.sort((left, right) => right.createdAtMs - left.createdAtMs);
  return { version, items, migrated };
}

export function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function writeChunkWithBackpressure(
  writeStream: NodeFS.WriteStream,
  chunk: Uint8Array,
): Effect.Effect<void, FileTransferStorageError> {
  return Effect.callback<void, FileTransferStorageError>((resume) => {
    if (writeStream.destroyed || writeStream.errored) {
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: writeStream.errored ?? new Error("Write stream closed unexpectedly."),
          }),
        ),
      );
      return;
    }

    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("drain", onDrain);
      writeStream.off("close", onClose);
    };
    const onError = (error: Error) => {
      cleanup();
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: error,
          }),
        ),
      );
    };
    const onDrain = () => {
      cleanup();
      resume(Effect.void);
    };
    const onClose = () => {
      cleanup();
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.write",
            cause: new Error("Write stream closed before draining."),
          }),
        ),
      );
    };

    writeStream.once("error", onError);
    const canContinue = writeStream.write(chunk);
    if (canContinue) {
      cleanup();
      resume(Effect.void);
      return;
    }
    writeStream.once("drain", onDrain);
    writeStream.once("close", onClose);
    return Effect.sync(cleanup);
  });
}

function finishWriteStream(
  writeStream: NodeFS.WriteStream,
): Effect.Effect<void, FileTransferStorageError> {
  return Effect.callback<void, FileTransferStorageError>((resume) => {
    if (writeStream.errored) {
      resume(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: writeStream.errored,
          }),
        ),
      );
      return;
    }
    if (writeStream.closed) {
      resume(Effect.void);
      return;
    }
    let finished = writeStream.writableFinished;
    let settled = false;
    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("finish", onFinish);
      writeStream.off("close", onClose);
    };
    const done = (effect: Effect.Effect<void, FileTransferStorageError>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resume(effect);
    };
    const onError = (error: Error) => {
      done(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: error,
          }),
        ),
      );
    };
    const onFinish = () => {
      finished = true;
      if (writeStream.closed) {
        done(Effect.void);
      }
    };
    // Wait for close after finish so Windows releases the file handle before rename.
    const onClose = () => {
      if (finished || writeStream.writableFinished) {
        done(Effect.void);
        return;
      }
      done(
        Effect.fail(
          new FileTransferStorageError({
            operation: "upload.finish",
            cause: new Error("Write stream closed before flushing."),
          }),
        ),
      );
    };
    writeStream.once("error", onError);
    writeStream.once("finish", onFinish);
    writeStream.once("close", onClose);
    writeStream.end();
    return Effect.sync(cleanup);
  });
}

function closeWriteStreamSafely(writeStream: NodeFS.WriteStream): Promise<void> {
  if (writeStream.closed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const finish = () => {
      writeStream.off("close", finish);
      writeStream.off("error", finish);
      resolve();
    };
    writeStream.once("close", finish);
    writeStream.once("error", finish);
    writeStream.destroy();
  });
}

export function launchSystemFileManager(
  filePath: string,
  platform: NodeJS.Platform,
): Effect.Effect<void, Error> {
  if (platform === "win32") {
    const normalizedPath = filePath.replaceAll("/", "\\");
    return awaitDetachedSpawn(() =>
      NodeChildProcess.spawn("explorer.exe", [`/select,"${normalizedPath}"`], {
        detached: true,
        stdio: "ignore",
        windowsVerbatimArguments: true,
      }),
    );
  }
  if (platform === "darwin") {
    return awaitDetachedSpawn(() =>
      NodeChildProcess.spawn("open", ["-R", filePath], {
        detached: true,
        stdio: "ignore",
      }),
    );
  }
  return awaitDetachedSpawn(() =>
    NodeChildProcess.spawn("xdg-open", [NodePath.dirname(filePath)], {
      detached: true,
      stdio: "ignore",
    }),
  );
}

export const uploadIo = <A>(operation: string, task: () => Promise<A>) =>
  Effect.tryPromise({
    try: task,
    catch: (cause) => new FileTransferStorageError({ operation, cause }),
  });

export function createFileTransferStreamUpload({
  requireIndex,
  filesDirResolved,
  maxFileBytes,
  checkQuota,
  activePartFiles,
  renameImpl,
  renameRetryDelaysMs,
  stateLock,
  registerFile,
}: {
  readonly requireIndex: Effect.Effect<void, FileTransferStorageError>;
  readonly filesDirResolved: string;
  readonly maxFileBytes: number;
  readonly checkQuota: (incomingBytes: number) => Effect.Effect<void, FileTransferTooLargeError>;
  readonly activePartFiles: Set<string>;
  readonly renameImpl: NonNullable<FileTransferRuntimeOptions["renameImpl"]>;
  readonly renameRetryDelaysMs: ReadonlyArray<number>;
  readonly stateLock: Semaphore.Semaphore;
  readonly registerFile: RegisterFile;
}) {
  return Effect.fn("FileTransferService.uploadFileStream")(function* <E>(input: {
    readonly name?: string | undefined;
    readonly mimeType?: string | undefined;
    readonly sourceClient?: string | undefined;
    readonly expectedBytes?: number | undefined;
    readonly stream: Stream.Stream<Uint8Array, E>;
  }) {
    yield* requireIndex;
    if (
      typeof input.expectedBytes === "number" &&
      Number.isFinite(input.expectedBytes) &&
      input.expectedBytes > maxFileBytes
    ) {
      return yield* new FileTransferTooLargeError({
        message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxFileBytes)}）。`,
        maxBytes: maxFileBytes,
      });
    }
    if (
      typeof input.expectedBytes === "number" &&
      Number.isFinite(input.expectedBytes) &&
      input.expectedBytes > 0
    ) {
      yield* checkQuota(input.expectedBytes);
    }

    const id = NodeCrypto.randomUUID();
    const sanitizedName = sanitizeFileTransferFileName(input.name);
    const safeExt = extractSafeFileExtension(sanitizedName);

    const storedFileName = `${id}${safeExt}`;
    const targetPath = resolveContainedFilePath(filesDirResolved, storedFileName);
    if (targetPath === null) {
      return yield* new FileTransferStorageError({
        operation: "upload.resolveTarget",
        cause: new Error("Resolved file-transfer target path escaped storage root."),
      });
    }

    const partFileName = `${id}.${NodeCrypto.randomBytes(6).toString("hex")}.part`;
    const partPath = NodePath.resolve(filesDirResolved, partFileName);
    const filesDirPrefix = filesDirResolved.endsWith(NodePath.sep)
      ? filesDirResolved
      : `${filesDirResolved}${NodePath.sep}`;
    if (!partPath.startsWith(filesDirPrefix)) {
      return yield* new FileTransferStorageError({
        operation: "upload.resolvePart",
        cause: new Error("Resolved file-transfer part path escaped storage root."),
      });
    }

    yield* Effect.tryPromise({
      try: () => NodeFSP.mkdir(filesDirResolved, { recursive: true }),
      catch: (cause) => new FileTransferStorageError({ operation: "upload.mkdir", cause }),
    });

    let writtenBytes = 0;
    let promoted = false;

    const mappedInputStream = Stream.mapError(
      input.stream,
      (cause) => new FileTransferStorageError({ operation: "upload.stream", cause }),
    );

    return yield* Effect.acquireUseRelease(
      Effect.try({
        try: () => {
          const stream = NodeFS.createWriteStream(partPath, {
            flags: "wx",
            highWaterMark: 256 * 1024,
          });
          // Attach an error listener immediately so async open errors never surface as uncaught events.
          stream.on("error", () => undefined);
          activePartFiles.add(partFileName);
          return stream;
        },
        catch: (cause) => new FileTransferStorageError({ operation: "upload.openPart", cause }),
      }),
      (writeStream) =>
        Effect.gen(function* () {
          yield* Stream.runForEach(
            mappedInputStream,
            (chunk): Effect.Effect<void, FileTransferTooLargeError | FileTransferStorageError> => {
              if (chunk.byteLength === 0) {
                return Effect.void;
              }
              const nextTotal = writtenBytes + chunk.byteLength;
              if (nextTotal > maxFileBytes) {
                return Effect.fail(
                  new FileTransferTooLargeError({
                    message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxFileBytes)}）。`,
                    maxBytes: maxFileBytes,
                  }),
                );
              }
              return checkQuota(nextTotal).pipe(
                Effect.andThen(
                  Effect.suspend(() => {
                    writtenBytes = nextTotal;
                    return writeChunkWithBackpressure(writeStream, chunk);
                  }),
                ),
              );
            },
          );
          yield* finishWriteStream(writeStream);
          // Once the complete file is moved, a disconnect must not leave it unindexed.
          return yield* Effect.uninterruptible(
            Effect.gen(function* () {
              yield* renameUploadedPartWithRetry(
                partPath,
                targetPath,
                renameImpl,
                renameRetryDelaysMs,
              );
              promoted = true;
              return yield* stateLock
                .withPermit(registerFile(id, storedFileName, sanitizedName, writtenBytes, input))
                .pipe(
                  Effect.tapError(() =>
                    uploadIo("upload.rollback", () => NodeFSP.rm(targetPath, { force: true })),
                  ),
                );
            }),
          );
        }),
      (writeStream) =>
        Effect.promise(async () => {
          try {
            if (!promoted) {
              await closeWriteStreamSafely(writeStream);
              await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
            }
          } finally {
            activePartFiles.delete(partFileName);
          }
        }),
    );
  });
}
