import {
  takeNextTransfer,
  hasTransferProgressChanged,
  TRANSFER_PROGRESS_THROTTLE_MS,
} from "@t3tools/client-runtime/file-transfer/queue";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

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

const MAX_CONCURRENT_UPLOADS = 2;
export const WEB_TRANSFER_PROGRESS_THROTTLE_MS = TRANSFER_PROGRESS_THROTTLE_MS;

export interface WebUploadQueueTask {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly loadedBytes: number;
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
  readonly hostDownloadErrors: readonly WebHostDownloadError[];
}

export interface WebFileTransferBadgeState {
  readonly activeCount: number;
  readonly progressPercent: number | null;
  readonly hasError: boolean;
}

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
  readonly id: string;
  readonly file: File;
  readonly maxFileBytes: number;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly uploadImpl: typeof uploadFileTransferFile;
}

interface PendingHostUpload {
  readonly id: string;
  readonly file: File;
  readonly targetDir: string;
  readonly maxFileBytes: number;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly uploadImpl: typeof uploadHostFsFile;
}

interface ProgressThrottleSlot<TProgress> {
  lastEmittedAtMs: number;
  lastEmittedPercent: number | null;
  pendingProgress: TProgress | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const INITIAL_SNAPSHOT: WebFileTransferManagerSnapshot = Object.freeze({
  dropboxUploads: Object.freeze([]),
  hostUploads: Object.freeze([]),
  activeHostDownload: null,
  hostDownloadErrors: Object.freeze([]),
});

const INITIAL_BADGE: WebFileTransferBadgeState = Object.freeze({
  activeCount: 0,
  progressPercent: null,
  hasError: false,
});

const stateListeners = new Set<() => void>();
const badgeListeners = new Set<() => void>();
const completionListeners = new Set<(event: WebFileTransferCompletionEvent) => void>();

let currentSnapshot: WebFileTransferManagerSnapshot = INITIAL_SNAPSHOT;
let currentBadge: WebFileTransferBadgeState = INITIAL_BADGE;
let transferNotifier: WebFileTransferNotifier | null = null;

let managerGeneration = 0;
let taskSequence = 0;

let pendingDropboxQueue: PendingDropboxUpload[] = [];
const activeDropboxHandles = new Map<string, FileTransferUploadHandle>();
const dropboxProgressThrottles = new Map<
  string,
  ProgressThrottleSlot<FileTransferUploadProgress>
>();

let pendingHostQueue: PendingHostUpload[] = [];
const activeHostHandles = new Map<string, HostFsUploadHandle>();
const hostProgressThrottles = new Map<string, ProgressThrottleSlot<FileTransferUploadProgress>>();

interface ActiveHostDownloadSlot {
  readonly id: string;
  readonly handle: HostFsDownloadHandle;
  readonly cancelAndSettle: () => void;
}

let activeHostDownloadHandle: ActiveHostDownloadSlot | null = null;
let hostDownloadProgressThrottle: ProgressThrottleSlot<HostFsDownloadProgress> | null = null;

function nextTaskId(prefix: "upload" | "host-upload" | "host-download"): string {
  taskSequence += 1;
  return `${prefix}-${taskSequence}`;
}

function computeBadgeState(snapshot: WebFileTransferManagerSnapshot): WebFileTransferBadgeState {
  let activeCount = 0;
  let hasError = snapshot.hostDownloadErrors.length > 0;
  let totalKnownBytes = 0;
  let totalLoadedBytes = 0;
  let fallbackPercentSum = 0;
  let fallbackPercentCount = 0;

  const inspectUpload = (task: WebUploadQueueTask) => {
    if (task.status === "error") {
      hasError = true;
      return;
    }
    activeCount += 1;
    if (task.sizeBytes > 0) {
      totalKnownBytes += task.sizeBytes;
      totalLoadedBytes += Math.min(task.loadedBytes, task.sizeBytes);
    } else {
      fallbackPercentSum += task.percent;
      fallbackPercentCount += 1;
    }
  };

  for (const task of snapshot.dropboxUploads) {
    inspectUpload(task);
  }
  for (const task of snapshot.hostUploads) {
    inspectUpload(task);
  }

  if (snapshot.activeHostDownload !== null) {
    activeCount += 1;
    const { loaded, total, percent } = snapshot.activeHostDownload.progress;
    if (snapshot.activeHostDownload.hasStreamProgress) {
      if (total > 0) {
        totalKnownBytes += total;
        totalLoadedBytes += Math.min(loaded, total);
      } else if (percent !== null) {
        fallbackPercentSum += percent;
        fallbackPercentCount += 1;
      }
    }
  }

  let progressPercent: number | null = null;
  if (activeCount > 0) {
    if (totalKnownBytes > 0) {
      progressPercent = Math.max(
        0,
        Math.min(100, Math.round((totalLoadedBytes / totalKnownBytes) * 100)),
      );
    } else if (fallbackPercentCount > 0) {
      progressPercent = Math.max(
        0,
        Math.min(100, Math.round(fallbackPercentSum / fallbackPercentCount)),
      );
    }
  }

  return Object.freeze({ activeCount, progressPercent, hasError });
}

function setSnapshot(next: WebFileTransferManagerSnapshot): void {
  currentSnapshot = Object.freeze(next);
  for (const listener of stateListeners) {
    listener();
  }

  const nextBadge = computeBadgeState(currentSnapshot);
  if (
    nextBadge.activeCount !== currentBadge.activeCount ||
    nextBadge.progressPercent !== currentBadge.progressPercent ||
    nextBadge.hasError !== currentBadge.hasError
  ) {
    currentBadge = nextBadge;
    for (const listener of badgeListeners) {
      listener();
    }
  }
}

function emitCompletion(event: WebFileTransferCompletionEvent): void {
  for (const listener of completionListeners) {
    listener(event);
  }
}

function emitNotice(notice: WebFileTransferNotice): void {
  transferNotifier?.(notice);
}

function clearProgressThrottleSlot<TProgress>(
  slot: ProgressThrottleSlot<TProgress> | null | undefined,
): void {
  if (!slot) return;
  if (slot.timer !== null) {
    clearTimeout(slot.timer);
    slot.timer = null;
  }
  slot.pendingProgress = null;
}

function clearTaskProgressThrottle(
  map: Map<string, ProgressThrottleSlot<FileTransferUploadProgress>>,
  taskId: string,
): void {
  const slot = map.get(taskId);
  if (slot) {
    clearProgressThrottleSlot(slot);
    map.delete(taskId);
  }
}

function shouldEmitProgressImmediately(
  slot: ProgressThrottleSlot<unknown>,
  nextPercent: number | null,
  nowMs: number,
): boolean {
  if (slot.lastEmittedAtMs === 0) return true;
  if (nowMs - slot.lastEmittedAtMs >= WEB_TRANSFER_PROGRESS_THROTTLE_MS) return true;
  return nextPercent === 100 || hasTransferProgressChanged(slot.lastEmittedPercent, nextPercent);
}

function dispatchThrottledUploadProgress(
  map: Map<string, ProgressThrottleSlot<FileTransferUploadProgress>>,
  runGeneration: number,
  taskId: string,
  progress: FileTransferUploadProgress,
  apply: (next: FileTransferUploadProgress) => void,
): void {
  if (runGeneration !== managerGeneration) return;
  let slot = map.get(taskId);
  if (!slot) {
    slot = {
      lastEmittedAtMs: 0,
      lastEmittedPercent: null,
      pendingProgress: null,
      timer: null,
    };
    map.set(taskId, slot);
  }

  const nowMs = Date.now();
  if (shouldEmitProgressImmediately(slot, progress.percent, nowMs)) {
    if (slot.timer !== null) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    slot.pendingProgress = null;
    slot.lastEmittedAtMs = nowMs;
    slot.lastEmittedPercent = progress.percent;
    apply(progress);
    return;
  }

  slot.pendingProgress = progress;
  if (slot.timer === null) {
    const remainingMs = Math.max(
      1,
      WEB_TRANSFER_PROGRESS_THROTTLE_MS - (nowMs - slot.lastEmittedAtMs),
    );
    const activeSlot = slot;
    activeSlot.timer = setTimeout(() => {
      activeSlot.timer = null;
      if (runGeneration !== managerGeneration) return;
      const latest = activeSlot.pendingProgress;
      activeSlot.pendingProgress = null;
      if (!latest) return;
      activeSlot.lastEmittedAtMs = Date.now();
      activeSlot.lastEmittedPercent = latest.percent;
      apply(latest);
    }, remainingMs);
  }
}

function dispatchThrottledDownloadProgress(
  runGeneration: number,
  taskId: string,
  progress: HostFsDownloadProgress,
  apply: (next: HostFsDownloadProgress) => void,
): void {
  if (runGeneration !== managerGeneration || activeHostDownloadHandle?.id !== taskId) return;
  if (hostDownloadProgressThrottle === null) {
    hostDownloadProgressThrottle = {
      lastEmittedAtMs: 0,
      lastEmittedPercent: null,
      pendingProgress: null,
      timer: null,
    };
  }
  const slot = hostDownloadProgressThrottle;
  const nowMs = Date.now();
  if (shouldEmitProgressImmediately(slot, progress.percent, nowMs)) {
    if (slot.timer !== null) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    slot.pendingProgress = null;
    slot.lastEmittedAtMs = nowMs;
    slot.lastEmittedPercent = progress.percent;
    apply(progress);
    return;
  }

  slot.pendingProgress = progress;
  if (slot.timer === null) {
    const remainingMs = Math.max(
      1,
      WEB_TRANSFER_PROGRESS_THROTTLE_MS - (nowMs - slot.lastEmittedAtMs),
    );
    slot.timer = setTimeout(() => {
      slot.timer = null;
      if (runGeneration !== managerGeneration || activeHostDownloadHandle?.id !== taskId) return;
      const latest = slot.pendingProgress;
      slot.pendingProgress = null;
      if (!latest) return;
      slot.lastEmittedAtMs = Date.now();
      slot.lastEmittedPercent = latest.percent;
      apply(latest);
    }, remainingMs);
  }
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
        task.id === nextEntry.id ? { ...task, status: "uploading" } : task,
      ),
    });

    const handle = nextEntry.uploadImpl(nextEntry.file, {
      environmentId: nextEntry.environmentId,
      sourceClient: nextEntry.sourceClient,
      maxFileBytes: nextEntry.maxFileBytes,
      onProgress: (progress) => {
        if (!activeDropboxHandles.has(nextEntry.id)) return;
        dispatchThrottledUploadProgress(
          dropboxProgressThrottles,
          runGeneration,
          nextEntry.id,
          progress,
          (latest) => {
            if (!activeDropboxHandles.has(nextEntry.id)) return;
            setSnapshot({
              ...currentSnapshot,
              dropboxUploads: currentSnapshot.dropboxUploads.map((task) =>
                task.id === nextEntry.id
                  ? {
                      ...task,
                      loadedBytes: latest.loaded,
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
        task.id === nextEntry.id ? { ...task, status: "uploading" } : task,
      ),
    });

    const handle = nextEntry.uploadImpl(nextEntry.file, {
      dir: nextEntry.targetDir,
      environmentId: nextEntry.environmentId,
      maxFileBytes: nextEntry.maxFileBytes,
      onProgress: (progress) => {
        if (!activeHostHandles.has(nextEntry.id)) return;
        dispatchThrottledUploadProgress(
          hostProgressThrottles,
          runGeneration,
          nextEntry.id,
          progress,
          (latest) => {
            if (!activeHostHandles.has(nextEntry.id)) return;
            setSnapshot({
              ...currentSnapshot,
              hostUploads: currentSnapshot.hostUploads.map((task) =>
                task.id === nextEntry.id
                  ? {
                      ...task,
                      loadedBytes: latest.loaded,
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

export function getWebFileTransferBadgeSnapshot(): WebFileTransferBadgeState {
  return currentBadge;
}

export function subscribeWebFileTransferBadge(listener: () => void): () => void {
  badgeListeners.add(listener);
  return () => {
    badgeListeners.delete(listener);
  };
}

export function useWebFileTransferBadge(): {
  readonly activeCount: number;
  readonly progressPercent: number | null;
  readonly hasError: boolean;
} {
  return useSyncExternalStore(
    subscribeWebFileTransferBadge,
    getWebFileTransferBadgeSnapshot,
    () => INITIAL_BADGE,
  );
}

export function useActiveHostDownloadPath(environmentId: EnvironmentId | null): string | null {
  return useSyncExternalStore(
    subscribeWebFileTransferManager,
    () => {
      const active = currentSnapshot.activeHostDownload;
      return active && (active.environmentId ?? null) === environmentId ? active.path : null;
    },
    () => null,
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
  const nextTasks: WebUploadQueueTask[] = [];

  for (const file of incomingFiles) {
    if (file.size > limit) {
      emitNotice({
        environmentId: options?.environmentId,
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
      environmentId: options?.environmentId,
      sourceClient: options?.sourceClient,
      uploadImpl,
    });
    nextTasks.push({
      id,
      environmentId: options?.environmentId,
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

export function cancelOrDismissWebDropboxUpload(taskId: string): void {
  const existingTask = currentSnapshot.dropboxUploads.find((task) => task.id === taskId);
  pendingDropboxQueue = pendingDropboxQueue.filter((entry) => entry.id !== taskId);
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
  const nextTasks: WebUploadQueueTask[] = [];

  for (const file of incomingFiles) {
    if (file.size > limit) {
      emitNotice({
        environmentId: options.environmentId,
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
      environmentId: options.environmentId,
      uploadImpl,
    });
    nextTasks.push({
      id,
      environmentId: options.environmentId,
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

export function cancelOrDismissWebHostUpload(taskId: string): void {
  const existingTask = currentSnapshot.hostUploads.find((task) => task.id === taskId);
  pendingHostQueue = pendingHostQueue.filter((entry) => entry.id !== taskId);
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
  cancelWebHostDownload();

  const environmentId = options?.environmentId;

  const runGeneration = managerGeneration;
  const taskId = nextTaskId("host-download");
  const downloadImpl = options?.downloadImpl ?? downloadHostFsFile;
  let settled = false;

  setSnapshot({
    ...currentSnapshot,
    activeHostDownload: {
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
    },
    hostDownloadErrors: currentSnapshot.hostDownloadErrors.filter(
      (error) => (error.environmentId ?? null) !== (environmentId ?? null),
    ),
  });

  const handle = downloadImpl(entry, {
    environmentId,
    onProgress: (progress) => {
      if (settled) return;
      dispatchThrottledDownloadProgress(runGeneration, taskId, progress, (latest) => {
        if (settled || activeHostDownloadHandle?.id !== taskId) return;
        setSnapshot({
          ...currentSnapshot,
          activeHostDownload: {
            id: taskId,
            environmentId,
            path: entry.path,
            name: entry.name,
            progress: latest,
            hasStreamProgress: true,
          },
        });
      });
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

    if (activeHostDownloadHandle?.id === taskId) {
      clearProgressThrottleSlot(hostDownloadProgressThrottle);
      hostDownloadProgressThrottle = null;
      activeHostDownloadHandle = null;
    }

    setSnapshot({
      ...currentSnapshot,
      activeHostDownload:
        currentSnapshot.activeHostDownload?.id === taskId
          ? null
          : currentSnapshot.activeHostDownload,
      hostDownloadErrors:
        outcome.status === "failed"
          ? [
              ...currentSnapshot.hostDownloadErrors,
              { id: taskId, environmentId, name: entry.name, error: outcome.error },
            ]
          : currentSnapshot.hostDownloadErrors,
    });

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

  activeHostDownloadHandle = {
    id: taskId,
    handle,
    cancelAndSettle: () => {
      settleDownload({ status: "cancelled", triggerCancel: true });
    },
  };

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

export function cancelWebHostDownload(): void {
  const existing = activeHostDownloadHandle;
  if (existing) {
    existing.cancelAndSettle();
    return;
  }

  const activeTask = currentSnapshot.activeHostDownload;
  clearProgressThrottleSlot(hostDownloadProgressThrottle);
  hostDownloadProgressThrottle = null;
  if (activeTask !== null) {
    setSnapshot({
      ...currentSnapshot,
      activeHostDownload: null,
    });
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
  for (const handle of activeDropboxHandles.values()) {
    handle.cancel();
  }
  activeDropboxHandles.clear();
  for (const slot of dropboxProgressThrottles.values()) {
    clearProgressThrottleSlot(slot);
  }
  dropboxProgressThrottles.clear();

  pendingHostQueue = [];
  for (const handle of activeHostHandles.values()) {
    handle.cancel();
  }
  activeHostHandles.clear();
  for (const slot of hostProgressThrottles.values()) {
    clearProgressThrottleSlot(slot);
  }
  hostProgressThrottles.clear();

  clearProgressThrottleSlot(hostDownloadProgressThrottle);
  hostDownloadProgressThrottle = null;
  if (activeHostDownloadHandle) {
    activeHostDownloadHandle.handle.cancel();
    activeHostDownloadHandle = null;
  }

  stateListeners.clear();
  badgeListeners.clear();
  completionListeners.clear();
  currentSnapshot = INITIAL_SNAPSHOT;
  currentBadge = INITIAL_BADGE;
}
