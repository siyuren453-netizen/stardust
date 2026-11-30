/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer manager intentionally uses concise Chinese status and error copy */
import { useSyncExternalStore } from "react";

import type { CustomServerConnection } from "./customHttp";
import { inferDownloadedFileMimeType } from "./downloadedFiles";
import {
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  downloadMobileFileTransferItem,
  downloadMobileHostFsFile,
  uploadMobileFileTransferItem,
  uploadMobileHostFsFile,
  type FileTransferItem,
  type FileTransferSourceClient,
  type HostFsEntry,
  type MobileFileTransferDownloadTransport,
  type MobileFileTransferProgress,
  type MobileFileTransferUploadTransport,
} from "./fileTransfer";

export type FileTransferDirection = "upload" | "download";
export type FileTransferScope = "dropbox" | "host-fs";
export type FileTransferOutcomeStatus = "completed" | "failed" | "cancelled";

export interface FileTransferUploadEntry {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | null | undefined;
}

export interface ActiveFileTransferTask {
  readonly id: string;
  readonly direction: FileTransferDirection;
  readonly scope: FileTransferScope;
  readonly fileName: string;
  readonly itemId?: string | undefined;
  readonly hostPath?: string | undefined;
  readonly targetDir?: string | undefined;
  readonly batchIndex?: number | undefined;
  readonly batchTotal?: number | undefined;
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly fraction: number | null;
  readonly percent: number | null;
  readonly startedAtMs: number;
}

export interface FileTransferNotice {
  readonly id: number;
  readonly tone: "default" | "danger";
  readonly message: string;
  readonly status: FileTransferOutcomeStatus;
  readonly direction: FileTransferDirection;
  readonly scope: FileTransferScope;
  readonly fileName: string;
  readonly completedAtMs: number;
}

export interface FileTransferManagerSnapshot {
  readonly activeTask: ActiveFileTransferTask | null;
  readonly lastNotice: FileTransferNotice | null;
}

export interface FileTransferLifecycleSnapshot {
  readonly busy: boolean;
  readonly activeTaskId: string | null;
  readonly activeDirection: FileTransferDirection | null;
  readonly activeScope: FileTransferScope | null;
  readonly activeItemId: string | null;
  readonly activeHostPath: string | null;
  readonly lastNotice: FileTransferNotice | null;
}

export const FILE_TRANSFER_PROGRESS_THROTTLE_MS = 120;
export const FILE_TRANSFER_PROGRESS_MIN_PERCENT_DELTA = 1;

export interface FileTransferAddedDropboxRecord {
  readonly item: FileTransferItem;
  readonly version: number;
}

export interface FileTransferDownloadedFilePayload {
  readonly localUri: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly dialogTitle: string;
}

export interface FileTransferCompletionEvent {
  readonly id: number;
  readonly taskId: string;
  readonly direction: FileTransferDirection;
  readonly scope: FileTransferScope;
  readonly status: FileTransferOutcomeStatus;
  readonly fileName: string;
  readonly notice: FileTransferNotice;
  readonly refreshDropbox: boolean;
  readonly refreshDownloads: boolean;
  readonly refreshHostDir?: string | undefined;
  readonly addedDropboxItems: ReadonlyArray<FileTransferAddedDropboxRecord>;
  readonly downloadedFile?: FileTransferDownloadedFilePayload | undefined;
}

export interface StartedFileTransfer {
  readonly taskId: string;
  readonly promise: Promise<FileTransferCompletionEvent>;
}

const INITIAL_SNAPSHOT: FileTransferManagerSnapshot = Object.freeze({
  activeTask: null,
  lastNotice: null,
});

const INITIAL_LIFECYCLE_SNAPSHOT: FileTransferLifecycleSnapshot = Object.freeze({
  busy: false,
  activeTaskId: null,
  activeDirection: null,
  activeScope: null,
  activeItemId: null,
  activeHostPath: null,
  lastNotice: null,
});

const stateListeners = new Set<() => void>();
const lifecycleListeners = new Set<() => void>();
const completionListeners = new Set<(event: FileTransferCompletionEvent) => void>();

let currentSnapshot: FileTransferManagerSnapshot = INITIAL_SNAPSHOT;
let currentLifecycleSnapshot: FileTransferLifecycleSnapshot = INITIAL_LIFECYCLE_SNAPSHOT;
let activeController: AbortController | null = null;
let activeTaskId: string | null = null;
let taskSequence = 0;
let noticeSequence = 0;
let managerGeneration = 0;
let lastProgressEmitAtMs = 0;
let lastEmittedProgressPercent: number | null = null;
let managerNowMs: () => number = Date.now;

export function __setFileTransferManagerClockForTests(clock: (() => number) | null): void {
  managerNowMs = clock ?? Date.now;
}

function emitStateChange(): void {
  for (const listener of stateListeners) {
    listener();
  }
}

function emitLifecycleChange(): void {
  for (const listener of lifecycleListeners) {
    listener();
  }
}

function emitCompletion(event: FileTransferCompletionEvent): void {
  for (const listener of completionListeners) {
    listener(event);
  }
}

function deriveLifecycleSnapshot(
  snapshot: FileTransferManagerSnapshot,
): FileTransferLifecycleSnapshot {
  const active = snapshot.activeTask;
  return Object.freeze({
    busy: active !== null,
    activeTaskId: active?.id ?? null,
    activeDirection: active?.direction ?? null,
    activeScope: active?.scope ?? null,
    activeItemId: active?.itemId ?? null,
    activeHostPath: active?.hostPath ?? null,
    lastNotice: snapshot.lastNotice,
  });
}

function isSameLifecycleSnapshot(
  left: FileTransferLifecycleSnapshot,
  right: FileTransferLifecycleSnapshot,
): boolean {
  return (
    left.busy === right.busy &&
    left.activeTaskId === right.activeTaskId &&
    left.activeDirection === right.activeDirection &&
    left.activeScope === right.activeScope &&
    left.activeItemId === right.activeItemId &&
    left.activeHostPath === right.activeHostPath &&
    left.lastNotice === right.lastNotice
  );
}

function setSnapshot(next: FileTransferManagerSnapshot): void {
  currentSnapshot = Object.freeze(next);
  emitStateChange();
  const nextLifecycle = deriveLifecycleSnapshot(currentSnapshot);
  if (!isSameLifecycleSnapshot(currentLifecycleSnapshot, nextLifecycle)) {
    currentLifecycleSnapshot = nextLifecycle;
    emitLifecycleChange();
  }
}

function computeProgressMetrics(
  progress: MobileFileTransferProgress,
  fallbackTotalBytes: number,
): {
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly fraction: number | null;
  readonly percent: number | null;
} {
  const bytesTransferred = Math.max(
    0,
    Number.isFinite(progress.bytesTransferred) ? progress.bytesTransferred : 0,
  );
  const rawTotal =
    Number.isFinite(progress.totalBytes) && progress.totalBytes > 0 ? progress.totalBytes : 0;
  const totalBytes = rawTotal > 0 ? rawTotal : Math.max(0, fallbackTotalBytes);

  let fraction: number | null = null;
  if (progress.fraction !== null && Number.isFinite(progress.fraction)) {
    fraction = Math.max(0, Math.min(1, progress.fraction));
  } else if (totalBytes > 0 && bytesTransferred > 0) {
    fraction = Math.max(0, Math.min(1, bytesTransferred / totalBytes));
  }

  const percent = fraction !== null ? Math.max(0, Math.min(100, Math.round(fraction * 100))) : null;
  return { bytesTransferred, totalBytes, fraction, percent };
}

function buildInitialActiveTask(input: {
  readonly id: string;
  readonly direction: FileTransferDirection;
  readonly scope: FileTransferScope;
  readonly fileName: string;
  readonly itemId?: string | undefined;
  readonly hostPath?: string | undefined;
  readonly targetDir?: string | undefined;
  readonly batchIndex?: number | undefined;
  readonly batchTotal?: number | undefined;
  readonly initialTotalBytes?: number | null | undefined;
  readonly startedAtMs: number;
}): ActiveFileTransferTask {
  const safeTotal =
    input.initialTotalBytes !== undefined &&
    input.initialTotalBytes !== null &&
    Number.isFinite(input.initialTotalBytes) &&
    input.initialTotalBytes > 0
      ? input.initialTotalBytes
      : 0;
  return Object.freeze({
    id: input.id,
    direction: input.direction,
    scope: input.scope,
    fileName: input.fileName,
    ...(input.itemId !== undefined ? { itemId: input.itemId } : {}),
    ...(input.hostPath !== undefined ? { hostPath: input.hostPath } : {}),
    ...(input.targetDir !== undefined ? { targetDir: input.targetDir } : {}),
    ...(input.batchIndex !== undefined ? { batchIndex: input.batchIndex } : {}),
    ...(input.batchTotal !== undefined ? { batchTotal: input.batchTotal } : {}),
    bytesTransferred: 0,
    totalBytes: safeTotal,
    fraction: 0,
    percent: 0,
    startedAtMs: input.startedAtMs,
  });
}

function updateActiveTaskProgress(
  runGeneration: number,
  taskId: string,
  progress: MobileFileTransferProgress,
): void {
  if (runGeneration !== managerGeneration || activeTaskId !== taskId) {
    return;
  }
  const current = currentSnapshot.activeTask;
  if (!current || current.id !== taskId) {
    return;
  }
  const metrics = computeProgressMetrics(progress, current.totalBytes);
  if (
    metrics.bytesTransferred === current.bytesTransferred &&
    metrics.totalBytes === current.totalBytes &&
    metrics.fraction === current.fraction &&
    metrics.percent === current.percent
  ) {
    return;
  }
  const nowMs = managerNowMs();
  const elapsedMs = nowMs - lastProgressEmitAtMs;
  const percentChanged =
    metrics.percent !== null &&
    (lastEmittedProgressPercent === null ||
      Math.abs(metrics.percent - lastEmittedProgressPercent) >=
        FILE_TRANSFER_PROGRESS_MIN_PERCENT_DELTA);
  const reachedCompletion = metrics.percent === 100 || metrics.fraction === 1;
  if (
    !reachedCompletion &&
    !percentChanged &&
    elapsedMs >= 0 &&
    elapsedMs < FILE_TRANSFER_PROGRESS_THROTTLE_MS
  ) {
    return;
  }

  lastProgressEmitAtMs = nowMs;
  lastEmittedProgressPercent = metrics.percent;
  setSnapshot({
    activeTask: Object.freeze({
      ...current,
      bytesTransferred: metrics.bytesTransferred,
      totalBytes: metrics.totalBytes,
      fraction: metrics.fraction,
      percent: metrics.percent,
    }),
    lastNotice: currentSnapshot.lastNotice,
  });
}

function updateActiveTaskDescriptor(
  runGeneration: number,
  taskId: string,
  nextTask: ActiveFileTransferTask,
): void {
  if (runGeneration !== managerGeneration || activeTaskId !== taskId) {
    return;
  }
  lastProgressEmitAtMs = managerNowMs();
  lastEmittedProgressPercent = nextTask.percent;
  setSnapshot({
    activeTask: nextTask,
    lastNotice: currentSnapshot.lastNotice,
  });
}

function finalizeActiveTask(
  runGeneration: number,
  taskId: string,
  outcome: {
    readonly direction: FileTransferDirection;
    readonly scope: FileTransferScope;
    readonly status: FileTransferOutcomeStatus;
    readonly tone: "default" | "danger";
    readonly message: string;
    readonly fileName: string;
    readonly refreshDropbox?: boolean | undefined;
    readonly refreshDownloads?: boolean | undefined;
    readonly refreshHostDir?: string | undefined;
    readonly addedDropboxItems?: ReadonlyArray<FileTransferAddedDropboxRecord> | undefined;
    readonly downloadedFile?: FileTransferDownloadedFilePayload | undefined;
  },
): FileTransferCompletionEvent {
  noticeSequence += 1;
  const eventId = noticeSequence;
  const notice: FileTransferNotice = Object.freeze({
    id: eventId,
    tone: outcome.tone,
    message: outcome.message,
    status: outcome.status,
    direction: outcome.direction,
    scope: outcome.scope,
    fileName: outcome.fileName,
    completedAtMs: Date.now(),
  });
  const event: FileTransferCompletionEvent = Object.freeze({
    id: eventId,
    taskId,
    direction: outcome.direction,
    scope: outcome.scope,
    status: outcome.status,
    fileName: outcome.fileName,
    notice,
    refreshDropbox: outcome.refreshDropbox === true,
    refreshDownloads: outcome.refreshDownloads === true,
    ...(outcome.refreshHostDir !== undefined ? { refreshHostDir: outcome.refreshHostDir } : {}),
    addedDropboxItems: Object.freeze([...(outcome.addedDropboxItems ?? [])]),
    ...(outcome.downloadedFile !== undefined ? { downloadedFile: outcome.downloadedFile } : {}),
  });

  if (runGeneration === managerGeneration && activeTaskId === taskId) {
    activeController = null;
    activeTaskId = null;
    lastProgressEmitAtMs = 0;
    lastEmittedProgressPercent = null;
    setSnapshot({
      activeTask: null,
      lastNotice: notice,
    });
    emitCompletion(event);
  }

  return event;
}

export function getFileTransferManagerSnapshot(): FileTransferManagerSnapshot {
  return currentSnapshot;
}

export function getFileTransferLifecycleSnapshot(): FileTransferLifecycleSnapshot {
  return currentLifecycleSnapshot;
}

export function subscribeFileTransferManager(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function subscribeFileTransferLifecycle(listener: () => void): () => void {
  lifecycleListeners.add(listener);
  return () => {
    lifecycleListeners.delete(listener);
  };
}

export function useFileTransferManagerSnapshot(): FileTransferManagerSnapshot {
  return useSyncExternalStore(
    subscribeFileTransferManager,
    getFileTransferManagerSnapshot,
    () => INITIAL_SNAPSHOT,
  );
}

export function useFileTransferLifecycleSnapshot(): FileTransferLifecycleSnapshot {
  return useSyncExternalStore(
    subscribeFileTransferLifecycle,
    getFileTransferLifecycleSnapshot,
    () => INITIAL_LIFECYCLE_SNAPSHOT,
  );
}

export function subscribeFileTransferCompletion(
  listener: (event: FileTransferCompletionEvent) => void,
): () => void {
  completionListeners.add(listener);
  return () => {
    completionListeners.delete(listener);
  };
}

export function clearFileTransferNotice(): void {
  if (currentSnapshot.lastNotice === null) {
    return;
  }
  setSnapshot({
    activeTask: currentSnapshot.activeTask,
    lastNotice: null,
  });
}

export function cancelActiveFileTransfer(): boolean {
  if (activeController === null || activeTaskId === null) {
    return false;
  }
  if (!activeController.signal.aborted) {
    activeController.abort();
  }
  return true;
}

function beginManagedTransfer(initialTask: ActiveFileTransferTask): {
  readonly taskId: string;
  readonly controller: AbortController;
  readonly runGeneration: number;
} {
  const controller = new AbortController();
  const runGeneration = managerGeneration;
  activeController = controller;
  activeTaskId = initialTask.id;
  lastProgressEmitAtMs = managerNowMs();
  lastEmittedProgressPercent = initialTask.percent;
  setSnapshot({
    activeTask: initialTask,
    lastNotice: null,
  });
  return {
    taskId: initialTask.id,
    controller,
    runGeneration,
  };
}

function nextTaskId(): string {
  taskSequence += 1;
  return `transfer-${taskSequence}`;
}

export function startDropboxUploadBatch(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly entries: ReadonlyArray<FileTransferUploadEntry>;
  readonly maxFileBytes: number;
  readonly sourceClient: FileTransferSourceClient;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  if (!input.connection || !firstEntry || activeTaskId !== null) {
    return null;
  }

  const connection = input.connection;
  const entries = [...input.entries];
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    direction: "upload",
    scope: "dropbox",
    fileName: firstEntry.name,
    batchIndex: entries.length > 1 ? 1 : undefined,
    batchTotal: entries.length > 1 ? entries.length : undefined,
    initialTotalBytes: firstEntry.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    let successCount = 0;
    let lastUploadedName = firstEntry.name;
    let cancelledByUser = false;
    let lastError: string | null = null;
    const addedItems: FileTransferAddedDropboxRecord[] = [];

    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (!entry) continue;
        if (controller.signal.aborted) {
          cancelledByUser = true;
          break;
        }
        if (index > 0) {
          updateActiveTaskDescriptor(
            runGeneration,
            taskId,
            buildInitialActiveTask({
              id: taskId,
              direction: "upload",
              scope: "dropbox",
              fileName: entry.name,
              batchIndex: entries.length > 1 ? index + 1 : undefined,
              batchTotal: entries.length > 1 ? entries.length : undefined,
              initialTotalBytes: entry.sizeBytes,
              startedAtMs,
            }),
          );
        }

        const result = await uploadMobileFileTransferItem({
          connection,
          fileUri: entry.uri,
          name: entry.name,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
          maxFileBytes: input.maxFileBytes,
          sourceClient: input.sourceClient,
          signal: controller.signal,
          transport: input.transport,
          onProgress: (progress) => {
            updateActiveTaskProgress(runGeneration, taskId, progress);
          },
        });

        if (result.ok) {
          successCount += 1;
          lastUploadedName = entry.name;
          addedItems.push({ item: result.item, version: result.version });
        } else if (result.aborted || controller.signal.aborted) {
          cancelledByUser = true;
          break;
        } else {
          lastError = result.error;
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
      } else {
        lastError = error instanceof Error ? error.message : "文件上传失败，请检查网络连接。";
      }
    }

    if (cancelledByUser) {
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "upload",
        scope: "dropbox",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
        fileName: lastUploadedName,
        refreshDropbox: successCount > 0,
        addedDropboxItems: addedItems,
      });
    }

    if (lastError !== null) {
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "upload",
        scope: "dropbox",
        status: "failed",
        tone: "danger",
        message:
          successCount > 0
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
            : lastError,
        fileName: lastUploadedName,
        refreshDropbox: successCount > 0,
        addedDropboxItems: addedItems,
      });
    }

    return finalizeActiveTask(runGeneration, taskId, {
      direction: "upload",
      scope: "dropbox",
      status: "completed",
      tone: "default",
      message:
        successCount === 1 ? `已发送「${lastUploadedName}」。` : `已发送 ${successCount} 个文件。`,
      fileName: lastUploadedName,
      refreshDropbox: successCount > 0,
      addedDropboxItems: addedItems,
    });
  })();

  return { taskId, promise };
}

export function startHostFsUploadBatch(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly targetDir: string;
  readonly entries: ReadonlyArray<FileTransferUploadEntry>;
  readonly maxFileBytes?: number | undefined;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  if (!input.connection || !input.targetDir || !firstEntry || activeTaskId !== null) {
    return null;
  }

  const connection = input.connection;
  const targetDir = input.targetDir;
  const entries = [...input.entries];
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    direction: "upload",
    scope: "host-fs",
    fileName: firstEntry.name,
    targetDir,
    batchIndex: entries.length > 1 ? 1 : undefined,
    batchTotal: entries.length > 1 ? entries.length : undefined,
    initialTotalBytes: firstEntry.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    let successCount = 0;
    let lastSavedName = firstEntry.name;
    let lastRenamedFrom: string | undefined;
    let cancelledByUser = false;
    let lastError: string | null = null;

    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (!entry) continue;
        if (controller.signal.aborted) {
          cancelledByUser = true;
          break;
        }
        if (index > 0) {
          updateActiveTaskDescriptor(
            runGeneration,
            taskId,
            buildInitialActiveTask({
              id: taskId,
              direction: "upload",
              scope: "host-fs",
              fileName: entry.name,
              targetDir,
              batchIndex: entries.length > 1 ? index + 1 : undefined,
              batchTotal: entries.length > 1 ? entries.length : undefined,
              initialTotalBytes: entry.sizeBytes,
              startedAtMs,
            }),
          );
        }

        const result = await uploadMobileHostFsFile({
          connection,
          dir: targetDir,
          fileUri: entry.uri,
          name: entry.name,
          sizeBytes: entry.sizeBytes,
          maxFileBytes: input.maxFileBytes ?? MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
          signal: controller.signal,
          transport: input.transport,
          onProgress: (progress) => {
            updateActiveTaskProgress(runGeneration, taskId, progress);
          },
        });

        if (result.ok) {
          successCount += 1;
          lastSavedName = result.entry.name;
          lastRenamedFrom = result.renamedFrom;
        } else if (result.aborted || controller.signal.aborted) {
          cancelledByUser = true;
          break;
        } else {
          lastError = result.error;
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
      } else {
        lastError = error instanceof Error ? error.message : "上传到电脑目录失败，请检查网络连接。";
      }
    }

    const refreshHostDir = successCount > 0 ? targetDir : undefined;

    if (cancelledByUser) {
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "upload",
        scope: "host-fs",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
        fileName: lastSavedName,
        refreshHostDir,
      });
    }

    if (lastError !== null) {
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "upload",
        scope: "host-fs",
        status: "failed",
        tone: "danger",
        message:
          successCount > 0
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
            : lastError,
        fileName: lastSavedName,
        refreshHostDir,
      });
    }

    return finalizeActiveTask(runGeneration, taskId, {
      direction: "upload",
      scope: "host-fs",
      status: "completed",
      tone: "default",
      message:
        successCount === 1
          ? lastRenamedFrom
            ? `已保存为「${lastSavedName}」（避免覆盖同名文件）。`
            : `已上传「${lastSavedName}」到当前目录。`
          : `已上传 ${successCount} 个文件到当前目录。`,
      fileName: lastSavedName,
      refreshHostDir,
    });
  })();

  return { taskId, promise };
}

export function startDropboxDownload(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly item: FileTransferItem;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
}): StartedFileTransfer | null {
  if (!input.connection || activeTaskId !== null) {
    return null;
  }

  const connection = input.connection;
  const item = input.item;
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    direction: "download",
    scope: "dropbox",
    itemId: item.id,
    fileName: item.name,
    initialTotalBytes: item.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    try {
      const result = await downloadMobileFileTransferItem({
        connection,
        item,
        signal: controller.signal,
        transport: input.transport,
        onProgress: (progress) => {
          updateActiveTaskProgress(runGeneration, taskId, progress);
        },
      });

      if (!result.ok) {
        const cancelled = result.aborted === true || controller.signal.aborted;
        return finalizeActiveTask(runGeneration, taskId, {
          direction: "download",
          scope: "dropbox",
          status: cancelled ? "cancelled" : "failed",
          tone: cancelled ? "default" : "danger",
          message: cancelled ? "已取消下载。" : result.error,
          fileName: item.name,
        });
      }

      const mimeType = item.mimeType || inferDownloadedFileMimeType(result.fileName);
      const savedLocation = result.localUri.startsWith("content://media/")
        ? "系统下载/Glimmer"
        : "「已下载」列表";
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "download",
        scope: "dropbox",
        status: "completed",
        tone: "default",
        message: `已保存「${result.fileName}」到${savedLocation}，随时可重新打开或删除。`,
        fileName: result.fileName,
        refreshDownloads: true,
        downloadedFile: {
          localUri: result.localUri,
          fileName: result.fileName,
          mimeType,
          dialogTitle: result.fileName,
        },
      });
    } catch (error) {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "download",
        scope: "dropbox",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled
          ? "已取消下载。"
          : error instanceof Error
            ? error.message
            : "文件下载失败，请检查网络连接。",
        fileName: item.name,
      });
    }
  })();

  return { taskId, promise };
}

export function startHostFsDownload(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly entry: Pick<HostFsEntry, "path" | "name" | "size" | "kind">;
  readonly mimeType?: string | undefined;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
}): StartedFileTransfer | null {
  if (!input.connection || input.entry.kind !== "file" || activeTaskId !== null) {
    return null;
  }

  const connection = input.connection;
  const entry = input.entry;
  const resolvedMimeType = input.mimeType ?? inferDownloadedFileMimeType(entry.name);
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    direction: "download",
    scope: "host-fs",
    hostPath: entry.path,
    fileName: entry.name,
    initialTotalBytes: entry.size,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    try {
      const result = await downloadMobileHostFsFile({
        connection,
        filePath: entry.path,
        fileName: entry.name,
        mimeType: resolvedMimeType,
        signal: controller.signal,
        transport: input.transport,
        onProgress: (progress) => {
          updateActiveTaskProgress(runGeneration, taskId, progress);
        },
      });

      if (!result.ok) {
        const cancelled = result.aborted === true || controller.signal.aborted;
        return finalizeActiveTask(runGeneration, taskId, {
          direction: "download",
          scope: "host-fs",
          status: cancelled ? "cancelled" : "failed",
          tone: cancelled ? "default" : "danger",
          message: cancelled ? "已取消下载。" : result.error,
          fileName: entry.name,
        });
      }

      const savedLocation = result.localUri.startsWith("content://media/")
        ? "系统下载/Glimmer"
        : "「已下载」列表";
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "download",
        scope: "host-fs",
        status: "completed",
        tone: "default",
        message: `已保存「${result.fileName}」到${savedLocation}，随时可重新打开或删除。`,
        fileName: result.fileName,
        refreshDownloads: true,
        downloadedFile: {
          localUri: result.localUri,
          fileName: result.fileName,
          mimeType: resolvedMimeType,
          dialogTitle: result.fileName,
        },
      });
    } catch (error) {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, taskId, {
        direction: "download",
        scope: "host-fs",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled
          ? "已取消下载。"
          : error instanceof Error
            ? error.message
            : "文件下载失败，请检查网络连接。",
        fileName: entry.name,
      });
    }
  })();

  return { taskId, promise };
}

export function __resetFileTransferManagerForTests(): void {
  managerGeneration += 1;
  activeController?.abort();
  activeController = null;
  activeTaskId = null;
  taskSequence = 0;
  noticeSequence = 0;
  lastProgressEmitAtMs = 0;
  lastEmittedProgressPercent = null;
  managerNowMs = Date.now;
  currentSnapshot = INITIAL_SNAPSHOT;
  currentLifecycleSnapshot = INITIAL_LIFECYCLE_SNAPSHOT;
  stateListeners.clear();
  lifecycleListeners.clear();
  completionListeners.clear();
}
/* oxlint-enable t3code/no-untranslated-copy */
