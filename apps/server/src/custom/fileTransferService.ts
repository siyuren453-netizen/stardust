// @effect-diagnostics nodeBuiltinImport:off -- File transfer uses Node filesystem operations and random item IDs.
import * as NodeCrypto from "node:crypto";
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import type * as Stream from "effect/Stream";
import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { heavyStorage, readFileTransferMaxBytes } from "./heavyDataDir.ts";

import {
  buildTextItemName,
  buildTextPreview,
  clampFileTransferWaitTimeoutMs,
  FILE_TRANSFER_DEFAULT_MAX_TOTAL_BYTES,
  FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES,
  FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS,
  FILE_TRANSFER_INLINE_TEXT_MAX_BYTES,
  FILE_TRANSFER_MAX_FILE_BYTES,
  FILE_TRANSFER_MAX_TEXT_BYTES,
  FILE_TRANSFER_RETENTION_MS,
  type FileTransferChangeEvent,
  FileTransferNotFoundError,
  type FileTransferMutationResult,
  type FileTransferListResult,
  type FileTransferDownloadTicketTarget,
  type FileTransferDownloadTicketResult,
  type FileTransferDownloadTicketKind,
  type FileTransferDownloadFile,
  type FileTransferDeleteResult,
  type FileTransferClearScope,
  type FileTransferClearResult,
  type FileTransferTextContentResult,
  type FileTransferRevealResult,
  type FileTransferWaitResult,
  type RegisterFile,
  UploadInit,
  type UploadProgress,
  type UploadError,
  FileTransferRevealError,
  type FileTransferRuntimeOptions,
  FileTransferStorageError,
  FileTransferTooLargeError,
  FileTransferValidationError,
  formatByteLimitLabel,
  isValidFileTransferId,
  normalizeSourceClient,
  resolveContainedFilePath,
  resolveFileMimeAndPreviewability,
  type StoredFileTransferItem,
  toPersistedIndex,
  toPublicItem,
} from "./fileTransferModel.ts";
import {
  createFileTransferStreamUpload,
  isMissingFile,
  launchSystemFileManager,
  loadStoredIndex,
  UPLOAD_RENAME_RETRY_DELAYS_MS,
  writeJsonAtomically,
  writeTextFileAtomically,
} from "./fileTransferStorage.ts";
import { createFileTransferUploadSessions } from "./fileTransferUploadSessions.ts";
import { createFileTransferDownloadTickets } from "./fileTransferDownloadTickets.ts";

export class FileTransferService extends Context.Service<
  FileTransferService,
  {
    readonly initUpload: (
      input: typeof UploadInit.Type,
    ) => Effect.Effect<UploadProgress, UploadError>;
    readonly readUpload: (id: string) => Effect.Effect<UploadProgress, UploadError>;
    readonly writeChunk: (
      id: string,
      offset: number,
      bytes: Uint8Array,
    ) => Effect.Effect<UploadProgress, UploadError>;
    readonly completeUpload: (id: string) => Effect.Effect<FileTransferMutationResult, UploadError>;
    readonly cancelUpload: (id: string) => Effect.Effect<void, UploadError>;
    readonly maxFileBytes: number;
    readonly maxTextBytes: number;
    readonly getVersion: Effect.Effect<number, FileTransferStorageError>;
    readonly getVersionSync: () => number;
    readonly listItems: Effect.Effect<FileTransferListResult, FileTransferStorageError>;
    readonly uploadFileStream: <E>(input: {
      readonly name?: string | undefined;
      readonly mimeType?: string | undefined;
      readonly sourceClient?: string | undefined;
      readonly expectedBytes?: number | undefined;
      readonly stream: Stream.Stream<Uint8Array, E>;
    }) => Effect.Effect<
      FileTransferMutationResult,
      FileTransferTooLargeError | FileTransferStorageError
    >;
    readonly createTextItem: (input: {
      readonly text: string;
      readonly title?: string | undefined;
      readonly sourceClient?: string | undefined;
    }) => Effect.Effect<
      FileTransferMutationResult,
      FileTransferValidationError | FileTransferTooLargeError | FileTransferStorageError
    >;
    readonly getTextContent: (
      id: string,
    ) => Effect.Effect<
      FileTransferTextContentResult,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly issueDownloadTicket: (
      target: FileTransferDownloadTicketTarget,
    ) => Effect.Effect<FileTransferDownloadTicketResult>;
    readonly consumeDownloadTicket: (input: {
      readonly token: string;
      readonly kind: FileTransferDownloadTicketKind;
      readonly target: string;
      readonly consume: boolean;
    }) => Effect.Effect<boolean>;
    readonly resolveDownloadFile: (
      id: string,
    ) => Effect.Effect<
      FileTransferDownloadFile,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly deleteItem: (
      id: string,
    ) => Effect.Effect<
      FileTransferDeleteResult,
      FileTransferValidationError | FileTransferNotFoundError | FileTransferStorageError
    >;
    readonly clearItems: (
      scope: FileTransferClearScope,
    ) => Effect.Effect<FileTransferClearResult, FileTransferStorageError>;
    readonly revealItem: (
      id: string,
    ) => Effect.Effect<
      FileTransferRevealResult,
      | FileTransferValidationError
      | FileTransferNotFoundError
      | FileTransferRevealError
      | FileTransferStorageError
    >;
    readonly subscribe: (listener: (event: FileTransferChangeEvent) => void) => () => void;
    readonly waitForChange: (
      sinceVersion: number,
      timeoutMs?: number,
    ) => Effect.Effect<FileTransferWaitResult, FileTransferStorageError>;
  }
>()("t3/custom/fileTransferService") {}

export {
  clampFileTransferWaitTimeoutMs,
  extractSafeFileExtension,
  FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES,
  FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS,
  FILE_TRANSFER_INLINE_TEXT_MAX_BYTES,
  FILE_TRANSFER_MAX_FILE_BYTES,
  FILE_TRANSFER_MAX_TEXT_BYTES,
  FILE_TRANSFER_RETENTION_DAYS,
  FILE_TRANSFER_RETENTION_MS,
  FILE_TRANSFER_WAIT_MAX_MS,
  FILE_TRANSFER_WAIT_MIN_MS,
  type FileTransferChangeEvent,
  type FileTransferClearResult,
  type FileTransferClearScope,
  type FileTransferDeleteResult,
  type FileTransferDownloadFile,
  type FileTransferDownloadTicketKind,
  type FileTransferDownloadTicketResult,
  type FileTransferDownloadTicketTarget,
  type FileTransferItem,
  type FileTransferItemKind,
  type FileTransferListResult,
  type FileTransferMutationResult,
  FileTransferNotFoundError,
  FileTransferRevealError,
  type FileTransferRevealResult,
  type FileTransferRuntimeOptions,
  type FileTransferSourceClient,
  type FileTransferSourceLabel,
  FileTransferStorageError,
  type FileTransferTextContentResult,
  FileTransferTooLargeError,
  FileTransferValidationError,
  type FileTransferWaitResult,
  isValidFileTransferId,
  MAX_UPLOAD_CHUNK_BYTES,
  resolveFileMimeAndPreviewability,
  sanitizeFileTransferFileName,
  UploadInit,
} from "./fileTransferModel.ts";
export { UPLOAD_RENAME_RETRY_DELAYS_MS } from "./fileTransferStorage.ts";

const DEFAULT_CLEANUP_INTERVAL = Duration.hours(1);

export const makeFileTransferServiceForDir = Effect.fn("FileTransferService.makeForDir")(function* (
  stateDir: string,
  options: FileTransferRuntimeOptions = {},
) {
  const maxFileBytes = Math.max(
    1,
    Math.trunc(options.maxFileBytes ?? FILE_TRANSFER_MAX_FILE_BYTES),
  );
  const maxTextBytes = Math.max(
    1,
    Math.trunc(options.maxTextBytes ?? FILE_TRANSFER_MAX_TEXT_BYTES),
  );
  const fixedMaxTotalBytes =
    options.maxTotalBytes !== undefined
      ? Math.max(1, Math.trunc(options.maxTotalBytes))
      : undefined;
  const resolveQuotaBytes: Effect.Effect<number> =
    fixedMaxTotalBytes !== undefined
      ? Effect.succeed(fixedMaxTotalBytes)
      : options.resolveMaxTotalBytes !== undefined
        ? options
            .resolveMaxTotalBytes()
            .pipe(
              Effect.map((value) =>
                Number.isFinite(value) && value > 0
                  ? Math.max(1, Math.trunc(value))
                  : FILE_TRANSFER_DEFAULT_MAX_TOTAL_BYTES,
              ),
            )
        : Effect.succeed(FILE_TRANSFER_DEFAULT_MAX_TOTAL_BYTES);
  const inlineTextMaxBytes = Math.max(
    64,
    Math.trunc(options.inlineTextMaxBytes ?? FILE_TRANSFER_INLINE_TEXT_MAX_BYTES),
  );
  const downloadTicketTtlMs = Math.max(
    1_000,
    Math.trunc(options.downloadTicketTtlMs ?? FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS),
  );
  const downloadTicketMaxUses = Math.max(
    1,
    Math.trunc(options.downloadTicketMaxUses ?? FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES),
  );
  const retentionMs = Math.max(1, Math.trunc(options.retentionMs ?? FILE_TRANSFER_RETENTION_MS));
  const retentionDays = Math.max(1, Math.round(retentionMs / (24 * 60 * 60 * 1000)));
  const cleanupInterval = options.cleanupInterval ?? DEFAULT_CLEANUP_INTERVAL;
  const renameImpl = options.renameImpl ?? NodeFSP.rename;
  const renameRetryDelaysMs = options.renameRetryDelaysMs ?? UPLOAD_RENAME_RETRY_DELAYS_MS;
  const platform = yield* HostProcess.Platform;

  const baseDir = NodePath.resolve(stateDir, "file-transfer");
  const filesDirResolved = NodePath.resolve(baseDir, "files");
  const indexPath = NodePath.join(baseDir, "index.json");

  const loaded = yield* Effect.tryPromise({
    try: () => loadStoredIndex(indexPath, filesDirResolved, retentionMs, inlineTextMaxBytes),
    catch: (cause) => new FileTransferStorageError({ operation: "index.load", cause }),
  }).pipe(
    Effect.tapError((error) => Effect.logError(error.message, { cause: error.cause })),
    Effect.result,
  );
  const requireIndex: Effect.Effect<void, FileTransferStorageError> =
    loaded._tag === "Failure" ? Effect.fail(loaded.failure) : Effect.void;
  let currentVersion = loaded._tag === "Success" ? loaded.success.version : 0;
  let currentItems: StoredFileTransferItem[] =
    loaded._tag === "Success" ? loaded.success.items : [];

  const stateLock = yield* Semaphore.make(1);
  const activePartFiles = new Set<string>();
  const listeners = new Set<(event: FileTransferChangeEvent) => void>();
  const {
    pruneExpiredDownloadTickets,
    revokeDropboxTickets,
    issueDownloadTicket,
    consumeDownloadTicket,
  } = createFileTransferDownloadTickets({ platform, downloadTicketMaxUses, downloadTicketTtlMs });

  const broadcastChange = (event: FileTransferChangeEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures so other subscribers still receive updates.
      }
    }
  };

  const subscribe: FileTransferService["Service"]["subscribe"] = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const removeItemBackingFile = async (item: StoredFileTransferItem): Promise<void> => {
    const name = item.kind === "file" ? item.storedFileName : item.storedTextFileName;
    if (!name) return;
    const resolved = resolveContainedFilePath(filesDirResolved, name);
    if (resolved === null) throw new Error("Invalid backing file path.");
    await NodeFSP.rm(resolved, { force: true });
  };
  const sweepOrphanPartFiles = Effect.fn("FileTransferService.sweepOrphanParts")(() =>
    Effect.tryPromise({
      try: async () => {
        let entries: NodeFS.Dirent[];
        try {
          entries = await NodeFSP.readdir(filesDirResolved, { withFileTypes: true });
        } catch (error) {
          if (isMissingFile(error)) return 0;
          throw error;
        }
        let removed = 0;
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith(".part") || activePartFiles.has(entry.name))
            continue;
          await NodeFSP.rm(NodePath.join(filesDirResolved, entry.name), { force: true });
          removed += 1;
        }
        return removed;
      },
      catch: (cause) => new FileTransferStorageError({ operation: "delete.file", cause }),
    }),
  );

  const currentUsedBytes = (nowMs: number) =>
    currentItems.reduce(
      (sum, item) =>
        item.expiresAtMs > nowMs
          ? sum + (item.kind === "text" ? (item.textSizeBytes ?? item.sizeBytes) : item.sizeBytes)
          : sum,
      0,
    );

  const quotaExceededError = (limit: number, used: number, incoming: number) =>
    new FileTransferTooLargeError({
      message: `文件互传总空间已超过配额（上限 ${formatByteLimitLabel(limit)}，当前已用 ${formatByteLimitLabel(used)}，本次写入 ${formatByteLimitLabel(incoming)}），请先清理旧文件或调大配额后重试。`,
      maxBytes: limit,
    });

  const persistCurrentIndex = Effect.fn("FileTransferService.persistIndex")(function* (
    operation: string,
  ) {
    const payload = toPersistedIndex(currentVersion, currentItems);
    yield* Effect.tryPromise({
      try: () => writeJsonAtomically(indexPath, payload),
      catch: (cause) => new FileTransferStorageError({ operation, cause }),
    });
  });

  const removeItemsUnlocked = Effect.fn("FileTransferService.removeItems")(function* (
    items: readonly StoredFileTransferItem[],
    reason: "delete" | "clear" | "expire",
  ) {
    const removed = new Set<string>();
    let failure: FileTransferStorageError | undefined;
    for (const item of items) {
      const result = yield* Effect.tryPromise({
        try: () => removeItemBackingFile(item),
        catch: (cause) => new FileTransferStorageError({ operation: "delete.file", cause }),
      }).pipe(Effect.result);
      if (result._tag === "Success") removed.add(item.id);
      else failure ??= result.failure;
    }
    if (removed.size > 0) {
      const previousItems = currentItems;
      const previousVersion = currentVersion;
      currentItems = currentItems.filter((entry) => !removed.has(entry.id));
      currentVersion += 1;
      yield* persistCurrentIndex(`${reason}.persist`).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            currentItems = previousItems;
            currentVersion = previousVersion;
          }),
        ),
      );
      revokeDropboxTickets(removed);
      broadcastChange({
        version: currentVersion,
        reason,
        ...(reason === "delete" ? { itemId: items[0]?.id } : {}),
      });
    }
    if (failure !== undefined) return yield* failure;
    return removed.size;
  }, Effect.uninterruptible);

  const pruneExpiredItemsUnlocked = Effect.fn("FileTransferService.pruneExpired")(function* (
    sweepParts: boolean,
    nowMs: number,
  ) {
    pruneExpiredDownloadTickets(nowMs);
    const removedCount = yield* removeItemsUnlocked(
      currentItems.filter((item) => item.expiresAtMs <= nowMs),
      "expire",
    );
    const removedOrphanParts = sweepParts ? yield* sweepOrphanPartFiles() : 0;
    return { removedCount, removedOrphanParts };
  });

  const ensureQuotaUnlocked = Effect.fn("FileTransferService.ensureQuotaUnlocked")(function* (
    incomingBytes: number,
    nowMs: number,
  ) {
    const limit = yield* resolveQuotaBytes;
    let used = currentUsedBytes(nowMs);
    if (used + incomingBytes <= limit) {
      return;
    }
    yield* pruneExpiredItemsUnlocked(false, nowMs).pipe(Effect.ignore);
    used = currentUsedBytes(nowMs);
    if (used + incomingBytes > limit) {
      return yield* quotaExceededError(limit, used, incomingBytes);
    }
  });

  const checkQuota = Effect.fn("FileTransferService.checkQuota")(function* (incomingBytes: number) {
    const nowMs = yield* Clock.currentTimeMillis;
    const limit = yield* resolveQuotaBytes;
    if (currentUsedBytes(nowMs) + incomingBytes <= limit) {
      return;
    }
    yield* stateLock.withPermits(1)(ensureQuotaUnlocked(incomingBytes, nowMs));
  });

  const registerFile: RegisterFile = Effect.fn("FileTransferService.registerFile")(function* (
    id: string,
    storedFileName: string,
    sanitizedName: string,
    sizeBytes: number,
    input: {
      readonly mimeType?: string | undefined;
      readonly sourceClient?: string | undefined;
      readonly sourceLabel?: string | undefined;
    },
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* ensureQuotaUnlocked(sizeBytes, nowMs);
    const expiresAtMs = nowMs + retentionMs;
    const record: StoredFileTransferItem = {
      id,
      kind: "file",
      name: sanitizedName,
      storedFileName,
      sizeBytes,
      ...resolveFileMimeAndPreviewability(sanitizedName, input.mimeType),
      ...normalizeSourceClient(input.sourceClient),
      ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
      createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
      createdAtMs: nowMs,
      expiresAtMs,
    };
    const previousItems = currentItems;
    const previousVersion = currentVersion;
    currentItems = [record, ...currentItems];
    currentVersion += 1;

    yield* persistCurrentIndex("upload.persist").pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          currentItems = previousItems;
          currentVersion = previousVersion;
        }),
      ),
    );

    broadcastChange({ version: currentVersion, reason: "upload", itemId: id });
    return {
      version: currentVersion,
      item: toPublicItem(record),
    };
  }, Effect.uninterruptible);

  const { sweepUploads, initUpload, readUpload, writeChunk, completeUpload, cancelUpload } =
    createFileTransferUploadSessions({
      baseDir,
      filesDirResolved,
      requireIndex,
      maxFileBytes,
      checkQuota,
      renameImpl,
      renameRetryDelaysMs,
      stateLock,
      getItems: () => currentItems,
      getVersion: () => currentVersion,
      registerFile,
    });

  const runCleanup = Effect.fn("FileTransferService.runCleanup")(
    function* (sweepParts: boolean) {
      const nowMs = yield* Clock.currentTimeMillis;
      yield* stateLock.withPermits(1)(pruneExpiredItemsUnlocked(sweepParts, nowMs));
      if (sweepParts) yield* sweepUploads(nowMs);
    },
    Effect.catch((error) => Effect.logWarning(error.message)),
  );

  if (loaded._tag === "Success" && loaded.success.migrated) {
    yield* persistCurrentIndex("migrate.persist").pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to persist migrated file-transfer index.", { cause }),
      ),
    );
  }

  // Sweep expired items and leftover .part files immediately on startup.
  if (loaded._tag === "Success") yield* runCleanup(true);

  if (loaded._tag === "Success" && options.enableBackgroundCleanup !== false) {
    yield* Effect.sleep(cleanupInterval).pipe(
      Effect.andThen(
        runCleanup(true).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Periodic file-transfer cleanup failed.", { cause }),
          ),
        ),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  }

  const getVersion: FileTransferService["Service"]["getVersion"] = requireIndex.pipe(
    Effect.map(() => currentVersion),
  );
  const getVersionSync: FileTransferService["Service"]["getVersionSync"] = () => currentVersion;

  const listItems: FileTransferService["Service"]["listItems"] = Effect.gen(function* () {
    yield* requireIndex;
    yield* runCleanup(false);
    const sorted = currentItems
      .toSorted((left, right) => right.createdAtMs - left.createdAtMs)
      .map(toPublicItem);
    return {
      version: currentVersion,
      retentionDays,
      maxFileBytes,
      items: sorted,
    };
  }).pipe(Effect.withSpan("FileTransferService.listItems"));

  const uploadFileStream = createFileTransferStreamUpload({
    requireIndex,
    filesDirResolved,
    maxFileBytes,
    checkQuota,
    activePartFiles,
    renameImpl,
    renameRetryDelaysMs,
    stateLock,
    registerFile,
  });

  const createTextItem: FileTransferService["Service"]["createTextItem"] = Effect.fn(
    "FileTransferService.createTextItem",
  )(function* (input) {
    yield* requireIndex;
    if (typeof input.text !== "string" || input.text.trim().length === 0) {
      return yield* new FileTransferValidationError({
        message: "请输入要发送的文本内容。",
      });
    }
    const sizeBytes = Buffer.byteLength(input.text, "utf8");
    if (sizeBytes > maxTextBytes) {
      return yield* new FileTransferTooLargeError({
        message: `文本内容超过上限（最大 ${formatByteLimitLabel(maxTextBytes)}）。`,
        maxBytes: maxTextBytes,
      });
    }
    yield* checkQuota(sizeBytes);

    const id = NodeCrypto.randomUUID();
    const name = buildTextItemName(input.text, input.title);
    const textPreview = buildTextPreview(input.text);
    const { sourceClient, sourceLabel } = normalizeSourceClient(input.sourceClient);
    const shouldSplitToFile = sizeBytes > inlineTextMaxBytes;
    const storedTextFileName = shouldSplitToFile ? `${id}.txt` : undefined;
    const splitTextPath =
      storedTextFileName !== undefined
        ? resolveContainedFilePath(filesDirResolved, storedTextFileName)
        : null;

    if (shouldSplitToFile) {
      if (splitTextPath === null) {
        return yield* new FileTransferStorageError({
          operation: "text.resolveTarget",
          cause: new Error("Resolved file-transfer text path escaped storage root."),
        });
      }
      yield* Effect.tryPromise({
        try: () => writeTextFileAtomically(splitTextPath, input.text),
        catch: (cause) => new FileTransferStorageError({ operation: "text.writeFile", cause }),
      });
    }

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        yield* ensureQuotaUnlocked(sizeBytes, nowMs).pipe(
          Effect.tapError(() =>
            splitTextPath !== null
              ? Effect.promise(() =>
                  NodeFSP.rm(splitTextPath, { force: true }).catch(() => undefined),
                )
              : Effect.void,
          ),
        );
        const expiresAtMs = nowMs + retentionMs;
        const record: StoredFileTransferItem = {
          id,
          kind: "text",
          name,
          ...(storedTextFileName !== undefined
            ? { storedTextFileName }
            : { textContent: input.text }),
          mimeType: "text/plain; charset=utf-8",
          sizeBytes,
          textPreview,
          textSizeBytes: sizeBytes,
          hasFullText: true,
          isImage: false,
          sourceClient,
          sourceLabel,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
          expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
          createdAtMs: nowMs,
          expiresAtMs,
        };

        const previousItems = currentItems;
        const previousVersion = currentVersion;
        currentItems = [record, ...currentItems];
        currentVersion += 1;

        yield* persistCurrentIndex("text.persist").pipe(
          Effect.tapError(() =>
            Effect.promise(async () => {
              currentItems = previousItems;
              currentVersion = previousVersion;
              if (splitTextPath !== null) {
                await NodeFSP.rm(splitTextPath, { force: true }).catch(() => undefined);
              }
            }),
          ),
        );

        broadcastChange({ version: currentVersion, reason: "text", itemId: id });
        return {
          version: currentVersion,
          item: toPublicItem(record),
        };
      }),
    );
  });

  const getTextContent: FileTransferService["Service"]["getTextContent"] = Effect.fn(
    "FileTransferService.getTextContent",
  )(function* (id) {
    yield* requireIndex;
    if (!isValidFileTransferId(id)) {
      return yield* new FileTransferValidationError({
        message: "条目 ID 格式无效。",
      });
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const found = currentItems.find((entry) => entry.id === id);
    if (!found) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "未找到对应的文件互传条目。",
      });
    }
    if (found.expiresAtMs <= nowMs) {
      yield* runCleanup(false);
      return yield* new FileTransferNotFoundError({
        id,
        message: "该文件互传条目已过期。",
      });
    }
    if (found.kind !== "text") {
      return yield* new FileTransferValidationError({
        message: "该条目不是文本内容。",
      });
    }
    if (found.textContent !== undefined) {
      return {
        id: found.id,
        name: found.name,
        textContent: found.textContent,
        textSizeBytes: found.textSizeBytes ?? found.sizeBytes,
      };
    }
    if (!found.storedTextFileName) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本正文文件不存在或已被移除。",
      });
    }
    const textPath = resolveContainedFilePath(filesDirResolved, found.storedTextFileName);
    if (textPath === null) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本文件路径校验失败。",
      });
    }
    const stat = yield* Effect.promise(() => NodeFSP.lstat(textPath).catch(() => null));
    if (stat === null || stat.isSymbolicLink() || !stat.isFile()) {
      return yield* new FileTransferNotFoundError({
        id,
        message: "文本正文文件不存在或已被移除。",
      });
    }
    const textContent = yield* Effect.tryPromise({
      try: () => NodeFSP.readFile(textPath, "utf8"),
      catch: (cause) => new FileTransferStorageError({ operation: "text.readFile", cause }),
    });
    return {
      id: found.id,
      name: found.name,
      textContent,
      textSizeBytes: Buffer.byteLength(textContent, "utf8"),
    };
  });

  const resolveValidatedFileRecord = Effect.fn("FileTransferService.resolveValidatedFileRecord")(
    function* (id: string, requireFileKindAsValidationError: boolean) {
      yield* requireIndex;
      if (!isValidFileTransferId(id)) {
        return yield* new FileTransferValidationError({
          message: "条目 ID 格式无效。",
        });
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const found = currentItems.find((entry) => entry.id === id);
      if (!found) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "未找到对应的文件互传条目。",
        });
      }
      if (found.expiresAtMs <= nowMs) {
        yield* runCleanup(false);
        return yield* new FileTransferNotFoundError({
          id,
          message: "该文件互传条目已过期。",
        });
      }
      if (found.kind !== "file" || !found.storedFileName) {
        if (requireFileKindAsValidationError) {
          return yield* new FileTransferValidationError({
            message: "文本条目没有对应的本地文件。",
          });
        }
        return yield* new FileTransferNotFoundError({
          id,
          message: "该条目不是可下载的文件。",
        });
      }

      const filePath = resolveContainedFilePath(filesDirResolved, found.storedFileName);
      if (filePath === null) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "文件路径校验失败。",
        });
      }

      const stat = yield* Effect.promise(() => NodeFSP.lstat(filePath).catch(() => null));
      if (stat === null || stat.isSymbolicLink() || !stat.isFile()) {
        return yield* new FileTransferNotFoundError({
          id,
          message: "本地文件不存在或已被移除。",
        });
      }

      return {
        item: toPublicItem(found),
        filePath,
        sizeBytes: stat.size,
      };
    },
  );

  const resolveDownloadFile: FileTransferService["Service"]["resolveDownloadFile"] = Effect.fn(
    "FileTransferService.resolveDownloadFile",
  )(function* (id) {
    return yield* resolveValidatedFileRecord(id, false);
  });

  const deleteItem: FileTransferService["Service"]["deleteItem"] = Effect.fn(
    "FileTransferService.deleteItem",
  )(function* (id) {
    yield* requireIndex;
    if (!isValidFileTransferId(id)) {
      return yield* new FileTransferValidationError({
        message: "条目 ID 格式无效。",
      });
    }

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const index = currentItems.findIndex((entry) => entry.id === id);
        if (index === -1) {
          return yield* new FileTransferNotFoundError({
            id,
            message: "未找到对应的文件互传条目。",
          });
        }
        yield* removeItemsUnlocked([currentItems[index]!], "delete");
        return {
          id,
          deleted: true as const,
          version: currentVersion,
        };
      }),
    );
  });

  const clearItems: FileTransferService["Service"]["clearItems"] = Effect.fn(
    "FileTransferService.clearItems",
  )(function* (scope) {
    yield* requireIndex;
    if (scope === "expired") {
      const nowMs = yield* Clock.currentTimeMillis;
      const result = yield* stateLock.withPermits(1)(
        Effect.gen(function* () {
          const pruned = yield* pruneExpiredItemsUnlocked(true, nowMs);
          return {
            scope,
            removedCount: pruned.removedCount,
            removedOrphanParts: pruned.removedOrphanParts,
            version: currentVersion,
          };
        }),
      );
      yield* sweepUploads(nowMs);
      return result;
    }

    return yield* stateLock.withPermits(1)(
      Effect.gen(function* () {
        const removedCount = yield* removeItemsUnlocked(currentItems, "clear");
        const removedOrphanParts = yield* sweepOrphanPartFiles();
        return {
          scope,
          removedCount,
          removedOrphanParts,
          version: currentVersion,
        };
      }),
    );
  });

  const revealItem: FileTransferService["Service"]["revealItem"] = Effect.fn(
    "FileTransferService.revealItem",
  )(function* (id) {
    const resolved = yield* resolveValidatedFileRecord(id, true);
    const platform = yield* HostProcess.Platform;
    if (options.revealFileImpl !== undefined) {
      yield* options.revealFileImpl(resolved.filePath, platform);
    } else {
      yield* launchSystemFileManager(resolved.filePath, platform).pipe(
        Effect.mapError((cause) => new FileTransferRevealError({ id, cause })),
      );
    }
    return { localPath: resolved.filePath };
  });

  const waitForChange: FileTransferService["Service"]["waitForChange"] = Effect.fn(
    "FileTransferService.waitForChange",
  )(function* (sinceVersion, timeoutMs) {
    yield* requireIndex;
    const safeSince =
      typeof sinceVersion === "number" && Number.isFinite(sinceVersion)
        ? Math.max(0, Math.trunc(sinceVersion))
        : 0;
    const safeTimeoutMs = clampFileTransferWaitTimeoutMs(timeoutMs);
    if (currentVersion > safeSince) {
      return { changed: true, version: currentVersion };
    }

    const signal = yield* Deferred.make<number>();
    const unsubscribe = subscribe((event) => {
      if (event.version > safeSince) {
        Deferred.doneUnsafe(signal, Exit.succeed(event.version));
      }
    });

    return yield* Effect.ensuring(
      Effect.gen(function* () {
        if (currentVersion > safeSince) {
          return { changed: true, version: currentVersion };
        }
        const waited = yield* Deferred.await(signal).pipe(
          Effect.timeoutOption(Duration.millis(safeTimeoutMs)),
        );
        if (Option.isSome(waited)) {
          return { changed: true, version: waited.value };
        }
        return {
          changed: currentVersion > safeSince,
          version: currentVersion,
        };
      }),
      Effect.sync(() => unsubscribe()),
    );
  });

  return FileTransferService.of({
    maxFileBytes,
    maxTextBytes,
    getVersion,
    getVersionSync,
    listItems,
    uploadFileStream,
    initUpload,
    readUpload,
    writeChunk,
    completeUpload,
    cancelUpload,
    createTextItem,
    getTextContent,
    issueDownloadTicket,
    consumeDownloadTicket,
    resolveDownloadFile,
    deleteItem,
    clearItems,
    revealItem,
    subscribe,
    waitForChange,
  });
});

const makeFileTransferService = Effect.fn("FileTransferService.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* Effect.serviceOption(ServerSettingsService);
  const { location } = yield* heavyStorage(config.stateDir);
  const resolveMaxTotalBytes = () =>
    Option.isSome(settingsService)
      ? readFileTransferMaxBytes(config.stateDir).pipe(
          Effect.provideService(ServerSettingsService, settingsService.value),
        )
      : readFileTransferMaxBytes(config.stateDir);
  return yield* makeFileTransferServiceForDir(location.activePath, {
    resolveMaxTotalBytes,
  });
});

export const layer = Layer.effect(FileTransferService, makeFileTransferService());
