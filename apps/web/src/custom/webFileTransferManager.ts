import {
  takeNextTransfer,
  TRANSFER_PROGRESS_THROTTLE_MS,
} from "@t3tools/client-runtime/file-transfer/queue";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { readPrimaryEnvironmentId } from "../state/environments";

import {
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  downloadHostFsFile,
  formatFileTransferBytes,
  uploadFileTransferFile,
  uploadHostFsFile,
  type FileTransferItem,
  type FileTransferSourceClient,
  type FileTransferUploadHandle,
  type FileTransferUploadProgress,
  type HostFsDownloadHandle,
  type HostFsDownloadProgress,
  type HostFsEntry,
  type HostFsUploadHandle,
} from "./fileTransferClient";
import { fileTransferText } from "./i18n/fileTransferText";
import {
  clearAllProgressThrottles,
  clearTaskProgressThrottle,
  computeWebFileTransferBadge,
  dispatchThrottledTaskProgress,
  type ProgressThrottleSlot,
} from "./webFileTransferHelpers";

const MAX_CONCURRENT_UPLOADS = 2;
export const WEB_TRANSFER_PROGRESS_THROTTLE_MS = TRANSFER_PROGRESS_THROTTLE_MS;

export interface WebUploadQueueTask {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly loadedBytes: number;
  readonly bytesPerSecond?: number | undefined;
  readonly percent: number;
  readonly status: "queued" | "uploading" | "error";
  readonly error?: string | undefined;
  readonly targetDir?: string | undefined;
}

export interface WebActiveHostDownload {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly progress: HostFsDownloadProgress;
  readonly hasStreamProgress: boolean;
  readonly bytesPerSecond?: number | undefined;
}

export interface WebHostDownloadError {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly id: string;
  readonly name: string;
  readonly error: string;
}

export interface WebFileTransferManagerSnapshot {
  readonly dropboxUploads: readonly WebUploadQueueTask[];
  readonly hostUploads: readonly WebUploadQueueTask[];
  readonly activeHostDownload: WebActiveHostDownload | null;
  readonly activeHostDownloads: readonly WebActiveHostDownload[];
  readonly hostDownloadErrors: readonly WebHostDownloadError[];
}

import {
  publishWebFileTransferBadge,
  resetWebFileTransferBadgeForTests,
} from "./webFileTransferBadgeStore";

export {
  getWebFileTransferBadgeSnapshot,
  subscribeWebFileTransferBadge,
  type WebFileTransferBadgeState,
} from "./webFileTransferBadgeStore";

export type WebFileTransferCompletionEvent = {
  readonly environmentId: EnvironmentId | null | undefined;
} & (
  | {
      readonly kind: "dropbox-upload";
      readonly taskId: string;
      readonly status: "completed" | "failed" | "cancelled";
      readonly fileName: string;
      readonly item?: FileTransferItem | undefined;
      readonly version?: number | undefined;
      readonly error?: string | undefined;
    }
  | {
      readonly kind: "host-upload";
      readonly taskId: string;
      readonly status: "completed" | "failed" | "cancelled";
      readonly fileName: string;
      readonly targetDir: string;
      readonly entry?: HostFsEntry | undefined;
      readonly renamedFrom?: string | undefined;
      readonly error?: string | undefined;
    }
  | {
      readonly kind: "host-download";
      readonly taskId: string;
      readonly status: "completed" | "failed" | "cancelled";
      readonly path: string;
      readonly fileName: string;
      readonly error?: string | undefined;
    }
);

export interface WebFileTransferNotice {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly type: "success" | "error";
  readonly title: string;
}

export type WebFileTransferNotifier = (notice: WebFileTransferNotice) => void;

interface PendingDropboxUpload {
  readonly cancelInterrupted?: () => void;
  readonly id: string;
  readonly file: File;
  readonly maxFileBytes: number;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly uploadImpl: typeof uploadFileTransferFile;
}

interface PendingHostUpload {
  readonly cancelInterrupted?: () => void;
  readonly id: string;
  readonly file: File;
  readonly targetDir: string;
  readonly maxFileBytes: number;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly uploadImpl: typeof uploadHostFsFile;
}

interface ActiveHostDownloadSlot {
  readonly id: string;
  readonly handle: HostFsDownloadHandle;
  readonly cancelAndSettle: () => void;
}

const INITIAL_SNAPSHOT: WebFileTransferManagerSnapshot = Object.freeze({
  dropboxUploads: Object.freeze([]),
  hostUploads: Object.freeze([]),
  activeHostDownload: null,
  activeHostDownloads: Object.freeze([]),
  hostDownloadErrors: Object.freeze([]),
});

const stateListeners = new Set<() => void>();
const completionListeners = new Set<(event: WebFileTransferCompletionEvent) => void>();

let currentSnapshot: WebFileTransferManagerSnapshot = INITIAL_SNAPSHOT;
let transferNotifier: WebFileTransferNotifier | null = null;

let managerGeneration = 0;
let taskSequence = 0;

let pendingDropboxQueue: PendingDropboxUpload[] = [];
const activeDropboxHandles = new Map<string, FileTransferUploadHandle>();
const failedDropboxEntries = new Map<string, PendingDropboxUpload>();
const dropboxProgressThrottles = new Map<
  string,
  ProgressThrottleSlot<FileTransferUploadProgress>
>();

let pendingHostQueue: PendingHostUpload[] = [];
const activeHostHandles = new Map<string, HostFsUploadHandle>();
const failedHostEntries = new Map<string, PendingHostUpload>();
const hostProgressThrottles = new Map<string, ProgressThrottleSlot<FileTransferUploadProgress>>();

const activeHostDownloadHandles = new Map<string, ActiveHostDownloadSlot>();
const hostDownloadProgressThrottles = new Map<
  string,
  ProgressThrottleSlot<HostFsDownloadProgress>
>();

function nextTaskId(prefix: "upload" | "host-upload" | "host-download"): string {
  taskSequence += 1;
  return `${prefix}-${taskSequence}`;
}

function setSnapshot(next: WebFileTransferManagerSnapshot): void {
  currentSnapshot = Object.freeze(next);
  for (const listener of stateListeners) {
    listener();
  }

  publishWebFileTransferBadge(computeWebFileTransferBadge(currentSnapshot));
}

function withActiveHostDownloads(
  activeHostDownloads: readonly WebActiveHostDownload[],
  extra?: Partial<
    Omit<WebFileTransferManagerSnapshot, "activeHostDownload" | "activeHostDownloads">
  >,
): WebFileTransferManagerSnapshot {
  return {
    ...currentSnapshot,
    ...extra,
    activeHostDownloads,
    activeHostDownload: activeHostDownloads[0] ?? null,
  };
}

function emitCompletion(event: WebFileTransferCompletionEvent): void {
  for (const listener of completionListeners) {
    listener(event);
  }
}

function emitNotice(notice: WebFileTransferNotice): void {
  transferNotifier?.(notice);
}

function averageRate(loaded: number, startedAt: number) {
  const elapsedMs = performance.now() - startedAt;
  return elapsedMs > 0 ? Math.round((loaded * 1000) / elapsedMs) : undefined;
}

function pumpDropboxUploadQueue(): void {
  const runGeneration = managerGeneration;
  while (true) {
    const nextEntry = takeNextTransfer(
      pendingDropboxQueue,
      activeDropboxHandles.size,
      MAX_CONCURRENT_UPLOADS,
    );
    if (!nextEntry) break;

    setSnapshot({
      ...currentSnapshot,
      dropboxUploads: currentSnapshot.dropboxUploads.map((task) =>
        task.id === nextEntry.id ? { ...task, status: "uploading", error: undefined } : task,
      ),
    });

    const startedAt = performance.now();
    const handle = nextEntry.uploadImpl(nextEntry.file, {
      environmentId: nextEntry.environmentId,
      sourceClient: nextEntry.sourceClient,
      maxFileBytes: nextEntry.maxFileBytes,
      onProgress: (progress) => {
        dispatchThrottledTaskProgress(
          dropboxProgressThrottles,
          nextEntry.id,
          progress,
          () => runGeneration === managerGeneration && activeDropboxHandles.has(nextEntry.id),
          (latest) => {
            setSnapshot({
              ...currentSnapshot,
              dropboxUploads: currentSnapshot.dropboxUploads.map((task) =>
                task.id === nextEntry.id
                  ? {
                      ...task,
                      loadedBytes: latest.loaded,
                      bytesPerSecond: averageRate(latest.loaded, startedAt),
                      sizeBytes: latest.total,
                      percent: latest.percent,
                    }
                  : task,
              ),
            });
          },
        );
      },
    });
    activeDropboxHandles.set(nextEntry.id, handle);

    void handle.promise.then((result) => {
      if (runGeneration !== managerGeneration) return;
      clearTaskProgressThrottle(dropboxProgressThrottles, nextEntry.id);
      const wasTracked = activeDropboxHandles.delete(nextEntry.id);
      if (!wasTracked) {
        pumpDropboxUploadQueue();
        return;
      }

      if (result.ok) {
        failedDropboxEntries.delete(nextEntry.id);
        setSnapshot({
          ...currentSnapshot,
          dropboxUploads: currentSnapshot.dropboxUploads.filter((task) => task.id !== nextEntry.id),
        });
        emitNotice({
          type: "success",
          environmentId: nextEntry.environmentId,
          title: fileTransferText("Upload succeeded", { name: result.item.name }),
        });
        emitCompletion({
          kind: "dropbox-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "completed",
          fileName: result.item.name,
          item: result.item,
          version: result.version,
        });
      } else if (result.aborted) {
        failedDropboxEntries.delete(nextEntry.id);
        setSnapshot({
          ...currentSnapshot,
          dropboxUploads: currentSnapshot.dropboxUploads.filter((task) => task.id !== nextEntry.id),
        });
        emitCompletion({
          kind: "dropbox-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "cancelled",
          fileName: nextEntry.file.name || "file",
        });
      } else {
        failedDropboxEntries.set(nextEntry.id, { ...nextEntry, cancelInterrupted: handle.cancel });
        setSnapshot({
          ...currentSnapshot,
          dropboxUploads: currentSnapshot.dropboxUploads.map((task) =>
            task.id === nextEntry.id ? { ...task, status: "error", error: result.error } : task,
          ),
        });
        emitNotice({ type: "error", title: result.error, environmentId: nextEntry.environmentId });
        emitCompletion({
          kind: "dropbox-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "failed",
          fileName: nextEntry.file.name || "file",
          error: result.error,
        });
      }

      pumpDropboxUploadQueue();
    });
  }
}

function pumpHostUploadQueue(): void {
  const runGeneration = managerGeneration;
  while (true) {
    const nextEntry = takeNextTransfer(
      pendingHostQueue,
      activeHostHandles.size,
      MAX_CONCURRENT_UPLOADS,
    );
    if (!nextEntry) break;

    setSnapshot({
      ...currentSnapshot,
      hostUploads: currentSnapshot.hostUploads.map((task) =>
        task.id === nextEntry.id ? { ...task, status: "uploading", error: undefined } : task,
      ),
    });

    const startedAt = performance.now();
    const handle = nextEntry.uploadImpl(nextEntry.file, {
      dir: nextEntry.targetDir,
      environmentId: nextEntry.environmentId,
      maxFileBytes: nextEntry.maxFileBytes,
      onProgress: (progress) => {
        dispatchThrottledTaskProgress(
          hostProgressThrottles,
          nextEntry.id,
          progress,
          () => runGeneration === managerGeneration && activeHostHandles.has(nextEntry.id),
          (latest) => {
            setSnapshot({
              ...currentSnapshot,
              hostUploads: currentSnapshot.hostUploads.map((task) =>
                task.id === nextEntry.id
                  ? {
                      ...task,
                      loadedBytes: latest.loaded,
                      bytesPerSecond: averageRate(latest.loaded, startedAt),
                      sizeBytes: latest.total,
                      percent: latest.percent,
                    }
                  : task,
              ),
            });
          },
        );
      },
    });
    activeHostHandles.set(nextEntry.id, handle);

    void handle.promise.then((result) => {
      if (runGeneration !== managerGeneration) return;
      clearTaskProgressThrottle(hostProgressThrottles, nextEntry.id);
      const wasTracked = activeHostHandles.delete(nextEntry.id);
      if (!wasTracked) {
        pumpHostUploadQueue();
        return;
      }

      if (result.ok) {
        failedHostEntries.delete(nextEntry.id);
        setSnapshot({
          ...currentSnapshot,
          hostUploads: currentSnapshot.hostUploads.filter((task) => task.id !== nextEntry.id),
        });
        emitNotice({
          type: "success",
          environmentId: nextEntry.environmentId,
          title: result.renamedFrom
            ? fileTransferText("Host upload saved as", { name: result.entry.name })
            : fileTransferText("Upload succeeded", { name: result.entry.name }),
        });
        emitCompletion({
          kind: "host-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "completed",
          fileName: result.entry.name,
          targetDir: nextEntry.targetDir,
          entry: result.entry,
          ...(result.renamedFrom !== undefined ? { renamedFrom: result.renamedFrom } : {}),
        });
      } else if (result.aborted) {
        failedHostEntries.delete(nextEntry.id);
        setSnapshot({
          ...currentSnapshot,
          hostUploads: currentSnapshot.hostUploads.filter((task) => task.id !== nextEntry.id),
        });
        emitCompletion({
          kind: "host-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "cancelled",
          fileName: nextEntry.file.name || "file",
          targetDir: nextEntry.targetDir,
        });
      } else {
        failedHostEntries.set(nextEntry.id, { ...nextEntry, cancelInterrupted: handle.cancel });
        setSnapshot({
          ...currentSnapshot,
          hostUploads: currentSnapshot.hostUploads.map((task) =>
            task.id === nextEntry.id ? { ...task, status: "error", error: result.error } : task,
          ),
        });
        emitNotice({ type: "error", title: result.error, environmentId: nextEntry.environmentId });
        emitCompletion({
          kind: "host-upload",
          taskId: nextEntry.id,
          environmentId: nextEntry.environmentId,
          status: "failed",
          fileName: nextEntry.file.name || "file",
          targetDir: nextEntry.targetDir,
          error: result.error,
        });
      }

      pumpHostUploadQueue();
    });
  }
}

export function setWebFileTransferNotifier(notifier: WebFileTransferNotifier | null): void {
  transferNotifier = notifier;
}

export function getWebFileTransferSnapshot(): WebFileTransferManagerSnapshot {
  return currentSnapshot;
}

export function subscribeWebFileTransferManager(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function useWebFileTransferSnapshot(): WebFileTransferManagerSnapshot {
  return useSyncExternalStore(
    subscribeWebFileTransferManager,
    getWebFileTransferSnapshot,
    () => INITIAL_SNAPSHOT,
  );
}

export function subscribeWebFileTransferCompletion(
  listener: (event: WebFileTransferCompletionEvent) => void,
): () => void {
  completionListeners.add(listener);
  return () => {
    completionListeners.delete(listener);
  };
}

export function enqueueWebDropboxUploads(
  incomingFiles: readonly File[],
  options?: {
    readonly maxFileBytes?: number | undefined;
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly sourceClient?: FileTransferSourceClient | undefined;
    readonly uploadImpl?: typeof uploadFileTransferFile | undefined;
  },
): readonly WebUploadQueueTask[] {
  if (incomingFiles.length === 0) return [];
  const limit = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const uploadImpl = options?.uploadImpl ?? uploadFileTransferFile;
  const environmentId = options?.environmentId ?? readPrimaryEnvironmentId();
  const nextTasks: WebUploadQueueTask[] = [];

  for (const file of incomingFiles) {
    if (file.size > limit) {
      emitNotice({
        environmentId,
        type: "error",
        title: fileTransferText("File too large", {
          name: file.name,
          limit: formatFileTransferBytes(limit),
        }),
      });
      continue;
    }
    const id = nextTaskId("upload");
    pendingDropboxQueue.push({
      id,
      file,
      maxFileBytes: limit,
      environmentId,
      sourceClient: options?.sourceClient,
      uploadImpl,
    });
    nextTasks.push({
      id,
      environmentId,
      fileName: file.name || "file",
      sizeBytes: file.size,
      loadedBytes: 0,
      percent: 0,
      status: "queued",
    });
  }

  if (nextTasks.length > 0) {
    setSnapshot({
      ...currentSnapshot,
      dropboxUploads: [...nextTasks, ...currentSnapshot.dropboxUploads],
    });
    pumpDropboxUploadQueue();
  }

  return nextTasks;
}

export function retryWebDropboxUpload(taskId: string): boolean {
  const failed = failedDropboxEntries.get(taskId);
  if (!failed) return false;
  failedDropboxEntries.delete(taskId);
  pendingDropboxQueue.push(failed);
  setSnapshot({
    ...currentSnapshot,
    dropboxUploads: currentSnapshot.dropboxUploads.map((task) =>
      task.id === taskId
        ? {
            ...task,
            status: "queued",
            loadedBytes: 0,
            bytesPerSecond: undefined,
            percent: 0,
            error: undefined,
          }
        : task,
    ),
  });
  pumpDropboxUploadQueue();
  return true;
}

export function cancelOrDismissWebDropboxUpload(taskId: string): void {
  const existingTask = currentSnapshot.dropboxUploads.find((task) => task.id === taskId);
  const interrupted =
    failedDropboxEntries.get(taskId) ?? pendingDropboxQueue.find((entry) => entry.id === taskId);
  interrupted?.cancelInterrupted?.();
  pendingDropboxQueue = pendingDropboxQueue.filter((entry) => entry.id !== taskId);
  failedDropboxEntries.delete(taskId);
  clearTaskProgressThrottle(dropboxProgressThrottles, taskId);

  const activeHandle = activeDropboxHandles.get(taskId);
  if (activeHandle) {
    activeDropboxHandles.delete(taskId);
    activeHandle.cancel();
  }

  if (existingTask) {
    setSnapshot({
      ...currentSnapshot,
      dropboxUploads: currentSnapshot.dropboxUploads.filter((task) => task.id !== taskId),
    });
    if (existingTask.status !== "error") {
      emitCompletion({
        kind: "dropbox-upload",
        taskId,
        status: "cancelled",
        fileName: existingTask.fileName,
        environmentId: existingTask.environmentId,
      });
    }
  }

  pumpDropboxUploadQueue();
}

export function enqueueWebHostUploads(
  incomingFiles: readonly File[],
  options: {
    readonly targetDir: string;
    readonly maxFileBytes?: number | undefined;
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly uploadImpl?: typeof uploadHostFsFile | undefined;
  },
): readonly WebUploadQueueTask[] {
  if (incomingFiles.length === 0 || !options.targetDir) return [];
  const limit = options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;
  const uploadImpl = options.uploadImpl ?? uploadHostFsFile;
  const environmentId = options.environmentId ?? readPrimaryEnvironmentId();
  const nextTasks: WebUploadQueueTask[] = [];

  for (const file of incomingFiles) {
    if (file.size > limit) {
      emitNotice({
        environmentId,
        type: "error",
        title: fileTransferText("File too large", {
          name: file.name,
          limit: formatFileTransferBytes(limit),
        }),
      });
      continue;
    }
    const id = nextTaskId("host-upload");
    pendingHostQueue.push({
      id,
      file,
      targetDir: options.targetDir,
      maxFileBytes: limit,
      environmentId,
      uploadImpl,
    });
    nextTasks.push({
      id,
      environmentId,
      fileName: file.name || "file",
      sizeBytes: file.size,
      loadedBytes: 0,
      percent: 0,
      status: "queued",
      targetDir: options.targetDir,
    });
  }

  if (nextTasks.length > 0) {
    setSnapshot({
      ...currentSnapshot,
      hostUploads: [...nextTasks, ...currentSnapshot.hostUploads],
    });
    pumpHostUploadQueue();
  }

  return nextTasks;
}

export function retryWebHostUpload(taskId: string): boolean {
  const failed = failedHostEntries.get(taskId);
  if (!failed) return false;
  failedHostEntries.delete(taskId);
  pendingHostQueue.push(failed);
  setSnapshot({
    ...currentSnapshot,
    hostUploads: currentSnapshot.hostUploads.map((task) =>
      task.id === taskId
        ? {
            ...task,
            status: "queued",
            loadedBytes: 0,
            bytesPerSecond: undefined,
            percent: 0,
            error: undefined,
          }
        : task,
    ),
  });
  pumpHostUploadQueue();
  return true;
}

export function cancelOrDismissWebHostUpload(taskId: string): void {
  const existingTask = currentSnapshot.hostUploads.find((task) => task.id === taskId);
  const interrupted =
    failedHostEntries.get(taskId) ?? pendingHostQueue.find((entry) => entry.id === taskId);
  interrupted?.cancelInterrupted?.();
  pendingHostQueue = pendingHostQueue.filter((entry) => entry.id !== taskId);
  failedHostEntries.delete(taskId);
  clearTaskProgressThrottle(hostProgressThrottles, taskId);

  const activeHandle = activeHostHandles.get(taskId);
  if (activeHandle) {
    activeHostHandles.delete(taskId);
    activeHandle.cancel();
  }

  if (existingTask) {
    setSnapshot({
      ...currentSnapshot,
      hostUploads: currentSnapshot.hostUploads.filter((task) => task.id !== taskId),
    });
    if (existingTask.status !== "error") {
      emitCompletion({
        kind: "host-upload",
        taskId,
        status: "cancelled",
        fileName: existingTask.fileName,
        environmentId: existingTask.environmentId,
        targetDir: existingTask.targetDir ?? "",
      });
    }
  }

  pumpHostUploadQueue();
}

export function startWebHostDownload(
  entry: Pick<HostFsEntry, "path" | "name" | "size">,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly downloadImpl?: typeof downloadHostFsFile | undefined;
  },
): string {
  const environmentId = options?.environmentId;
  const runGeneration = managerGeneration;
  const taskId = nextTaskId("host-download");
  const downloadImpl = options?.downloadImpl ?? downloadHostFsFile;
  let settled = false;

  const initialDownload: WebActiveHostDownload = {
    id: taskId,
    environmentId,
    path: entry.path,
    name: entry.name,
    progress: {
      loaded: 0,
      total: Math.max(0, entry.size),
      percent: null,
    },
    hasStreamProgress: false,
  };

  setSnapshot(
    withActiveHostDownloads([...currentSnapshot.activeHostDownloads, initialDownload], {
      hostDownloadErrors: currentSnapshot.hostDownloadErrors.filter(
        (error) =>
          (error.environmentId ?? null) !== (environmentId ?? null) || error.name !== entry.name,
      ),
    }),
  );

  const startedAt = performance.now();
  const handle = downloadImpl(entry, {
    environmentId,
    onProgress: (progress) => {
      if (settled) return;
      dispatchThrottledTaskProgress(
        hostDownloadProgressThrottles,
        taskId,
        progress,
        () =>
          !settled && runGeneration === managerGeneration && activeHostDownloadHandles.has(taskId),
        (latest) => {
          setSnapshot(
            withActiveHostDownloads(
              currentSnapshot.activeHostDownloads.map((item) =>
                item.id === taskId
                  ? {
                      ...item,
                      progress: latest,
                      hasStreamProgress: true,
                      bytesPerSecond: averageRate(latest.loaded, startedAt),
                    }
                  : item,
              ),
            ),
          );
        },
      );
    },
  });

  const settleDownload = (
    outcome:
      | { readonly status: "completed" }
      | { readonly status: "cancelled"; readonly triggerCancel: boolean }
      | { readonly status: "failed"; readonly error: string },
  ): void => {
    if (settled || runGeneration !== managerGeneration) {
      return;
    }
    settled = true;

    clearTaskProgressThrottle(hostDownloadProgressThrottles, taskId);
    activeHostDownloadHandles.delete(taskId);

    setSnapshot(
      withActiveHostDownloads(
        currentSnapshot.activeHostDownloads.filter((item) => item.id !== taskId),
        {
          hostDownloadErrors:
            outcome.status === "failed"
              ? [
                  ...currentSnapshot.hostDownloadErrors,
                  { id: taskId, environmentId, name: entry.name, error: outcome.error },
                ]
              : currentSnapshot.hostDownloadErrors,
        },
      ),
    );

    if (outcome.status === "cancelled" && outcome.triggerCancel) {
      handle.cancel();
    }

    if (outcome.status === "completed") {
      emitCompletion({
        kind: "host-download",
        taskId,
        environmentId,
        status: "completed",
        path: entry.path,
        fileName: entry.name,
      });
    } else if (outcome.status === "cancelled") {
      emitCompletion({
        kind: "host-download",
        taskId,
        environmentId,
        status: "cancelled",
        path: entry.path,
        fileName: entry.name,
      });
    } else {
      emitNotice({ type: "error", title: outcome.error, environmentId });
      emitCompletion({
        kind: "host-download",
        taskId,
        environmentId,
        status: "failed",
        path: entry.path,
        fileName: entry.name,
        error: outcome.error,
      });
    }
  };

  activeHostDownloadHandles.set(taskId, {
    id: taskId,
    handle,
    cancelAndSettle: () => {
      settleDownload({ status: "cancelled", triggerCancel: true });
    },
  });

  void handle.promise.then(
    (result) => {
      if (result.ok) {
        settleDownload({ status: "completed" });
      } else if (result.aborted) {
        settleDownload({ status: "cancelled", triggerCancel: false });
      } else {
        settleDownload({ status: "failed", error: result.error });
      }
    },
    (error) => {
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : fileTransferText("Download failed");
      settleDownload({ status: "failed", error: message });
    },
  );

  return taskId;
}

export function cancelWebHostDownload(taskId?: string): void {
  if (taskId !== undefined) {
    const slot = activeHostDownloadHandles.get(taskId);
    if (slot) {
      slot.cancelAndSettle();
      return;
    }
    const existing = currentSnapshot.activeHostDownloads.find((item) => item.id === taskId);
    clearTaskProgressThrottle(hostDownloadProgressThrottles, taskId);
    if (existing) {
      setSnapshot(
        withActiveHostDownloads(
          currentSnapshot.activeHostDownloads.filter((item) => item.id !== taskId),
        ),
      );
      emitCompletion({
        kind: "host-download",
        taskId: existing.id,
        environmentId: existing.environmentId,
        status: "cancelled",
        path: existing.path,
        fileName: existing.name,
      });
    }
    return;
  }

  const slots = Array.from(activeHostDownloadHandles.values());
  if (slots.length > 0) {
    for (const slot of slots) {
      slot.cancelAndSettle();
    }
    return;
  }

  const orphans = currentSnapshot.activeHostDownloads;
  clearAllProgressThrottles(hostDownloadProgressThrottles);
  if (orphans.length > 0) {
    setSnapshot(withActiveHostDownloads([]));
    for (const activeTask of orphans) {
      emitCompletion({
        kind: "host-download",
        taskId: activeTask.id,
        environmentId: activeTask.environmentId,
        status: "cancelled",
        path: activeTask.path,
        fileName: activeTask.name,
      });
    }
  }
}

export function dismissWebHostDownloadError(taskId: string): void {
  const errors = currentSnapshot.hostDownloadErrors.filter((error) => error.id !== taskId);
  if (errors.length === currentSnapshot.hostDownloadErrors.length) return;
  setSnapshot({
    ...currentSnapshot,
    hostDownloadErrors: errors,
  });
}

export function __resetWebFileTransferManagerForTests(): void {
  managerGeneration += 1;
  taskSequence = 0;
  transferNotifier = null;

  pendingDropboxQueue = [];
  failedDropboxEntries.clear();
  for (const handle of activeDropboxHandles.values()) {
    handle.cancel();
  }
  activeDropboxHandles.clear();
  clearAllProgressThrottles(dropboxProgressThrottles);

  pendingHostQueue = [];
  failedHostEntries.clear();
  for (const handle of activeHostHandles.values()) {
    handle.cancel();
  }
  activeHostHandles.clear();
  clearAllProgressThrottles(hostProgressThrottles);

  clearAllProgressThrottles(hostDownloadProgressThrottles);
  for (const slot of activeHostDownloadHandles.values()) {
    slot.handle.cancel();
  }
  activeHostDownloadHandles.clear();

  stateListeners.clear();
  completionListeners.clear();
  currentSnapshot = INITIAL_SNAPSHOT;
  resetWebFileTransferBadgeForTests();
}
