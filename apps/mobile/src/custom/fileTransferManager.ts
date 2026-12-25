import {
  takeNextTransfer,
  TRANSFER_PROGRESS_THROTTLE_MS,
} from "@t3tools/client-runtime/file-transfer/queue";
import {
  resolveFileTransferEnvironmentId,
  resolveFileTransferHostKey,
  type FileTransferAddedDropboxRecord,
} from "@t3tools/client-runtime/file-transfer/state";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useCallback, useSyncExternalStore } from "react";

import { m } from "../i18n/messages";
import type { CustomServerConnection } from "./customHttp";
import { inferDownloadedFileMimeType } from "./downloadedFiles";
import { RESUMABLE_UPLOAD_THRESHOLD } from "./resumableUpload";
import {
  cleanupDocumentPickerSandboxFile,
  isDocumentPickerSandboxUri,
} from "./localStorageCleanup";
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
import {
  buildInitialActiveTask,
  computeProgressMetrics,
  deriveLifecycleSnapshot,
  isSameLifecycleSnapshot,
} from "./fileTransferManagerTasks";

export type FileTransferDirection = "upload" | "download";
export type FileTransferScope = "dropbox" | "host-fs";
export type FileTransferOutcomeStatus = "completed" | "failed" | "cancelled";

export interface FileTransferUploadEntry {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | null | undefined;
  /** True for copies written into the DocumentPicker cache sandbox that should be removed once uploaded. */
  readonly cleanupAfterUpload?: boolean | undefined;
}

export interface ActiveFileTransferTask {
  readonly id: string;
  readonly environmentId: EnvironmentId | null;
  readonly hostKey: string;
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
  readonly environmentId: EnvironmentId | null;
  readonly hostKey: string;
  readonly tone: "default" | "danger";
  readonly message: string;
  readonly status: FileTransferOutcomeStatus;
  readonly direction: FileTransferDirection;
  readonly scope: FileTransferScope;
  readonly fileName: string;
  readonly completedAtMs: number;
}

interface PendingTransferFailure {
  readonly fileName: string;
  readonly reason: string;
  readonly resumableInterrupted?: boolean | undefined;
  readonly retry: (
    connection: CustomServerConnection,
    id: string,
    options?: { readonly queueWhenBusy?: boolean | undefined },
  ) => StartedFileTransfer | null;
  readonly onDismiss?: (() => void) | undefined;
}

interface FailedFileTransfer extends PendingTransferFailure {
  readonly id: string;
  readonly hostKey: string;
  readonly direction: FileTransferDirection;
}

export interface FileTransferManagerSnapshot {
  readonly activeTask: ActiveFileTransferTask | null;
  readonly queuedCount: number;
  readonly lastNotice: FileTransferNotice | null;
  readonly failedTransfers: ReadonlyArray<FailedFileTransfer>;
}

export interface FileTransferLifecycleSnapshot {
  readonly busy: boolean;
  readonly queuedCount: number;
  readonly activeTaskId: string | null;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly activeHostKey: string | null;
  readonly activeDirection: FileTransferDirection | null;
  readonly activeScope: FileTransferScope | null;
  readonly activeItemId: string | null;
  readonly activeHostPath: string | null;
  readonly lastNotice: FileTransferNotice | null;
  readonly failedTransfers: ReadonlyArray<FailedFileTransfer>;
}

export const FILE_TRANSFER_PROGRESS_THROTTLE_MS = TRANSFER_PROGRESS_THROTTLE_MS;

export interface FileTransferDownloadedFilePayload {
  readonly localUri: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly dialogTitle: string;
}

export interface FileTransferCompletionEvent {
  readonly id: number;
  readonly taskId: string;
  readonly environmentId: EnvironmentId | null;
  readonly hostKey: string;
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

export {
  resolveFileTransferEnvironmentId,
  resolveFileTransferHostKey,
  doesFileTransferCompletionMatchHost,
  mergeDropboxItemsForHost,
  applyFileTransferCompletionToDropboxStates,
  type FileTransferAddedDropboxRecord,
  type ScopedDropboxStateMap,
  type ScopedDropboxSyncState,
} from "@t3tools/client-runtime/file-transfer/state";

interface ManagedTransferSlot {
  readonly taskId: string;
  readonly environmentId: EnvironmentId | null;
  readonly hostKey: string;
  readonly controller: AbortController;
  readonly runGeneration: number;
  readonly retryId: string | undefined;
  readonly dedupeKey: string | undefined;
  lastProgressEmitAtMs: number;
  lastEmittedProgressPercent: number | null;
}

interface QueuedHostTransfer {
  readonly taskId: string;
  readonly dedupeKey: string | undefined;
  readonly runGeneration: number;
  readonly start: () => StartedFileTransfer | null;
  readonly resolve: (event: FileTransferCompletionEvent) => void;
  readonly reject: (reason: unknown) => void;
  readonly promise: Promise<FileTransferCompletionEvent>;
}

const INITIAL_SNAPSHOT: FileTransferManagerSnapshot = Object.freeze({
  activeTask: null,
  queuedCount: 0,
  lastNotice: null,
  failedTransfers: [],
});

const INITIAL_LIFECYCLE_SNAPSHOT: FileTransferLifecycleSnapshot = Object.freeze({
  busy: false,
  queuedCount: 0,
  activeTaskId: null,
  activeEnvironmentId: null,
  activeHostKey: null,
  activeDirection: null,
  activeScope: null,
  activeItemId: null,
  activeHostPath: null,
  lastNotice: null,
  failedTransfers: INITIAL_SNAPSHOT.failedTransfers,
});

const stateListeners = new Set<() => void>();
const lifecycleListeners = new Set<() => void>();
const completionListeners = new Set<(event: FileTransferCompletionEvent) => void>();

const hostSnapshots = new Map<string, FileTransferManagerSnapshot>();
const hostLifecycleSnapshots = new Map<string, FileTransferLifecycleSnapshot>();
const hostStateListeners = new Map<string, Set<() => void>>();
const hostLifecycleListeners = new Map<string, Set<() => void>>();
const activeSlotsByHost = new Map<string, ManagedTransferSlot>();
const pendingQueueByHost = new Map<string, QueuedHostTransfer[]>();

let currentSnapshot: FileTransferManagerSnapshot = INITIAL_SNAPSHOT;
let currentLifecycleSnapshot: FileTransferLifecycleSnapshot = INITIAL_LIFECYCLE_SNAPSHOT;
let primaryGlobalHostKey: string | null = null;
let taskSequence = 0;
let noticeSequence = 0;
let managerGeneration = 0;
let managerNowMs: () => number = Date.now;
let sandboxFileCleaner: (uri: string) => Promise<boolean> | boolean = (uri) =>
  cleanupDocumentPickerSandboxFile(uri);

export function __setFileTransferManagerClockForTests(clock: (() => number) | null): void {
  managerNowMs = clock ?? Date.now;
}

export function __setFileTransferSandboxCleanupForTests(
  cleaner: ((uri: string) => Promise<boolean> | boolean) | null,
): void {
  sandboxFileCleaner = cleaner ?? ((uri) => cleanupDocumentPickerSandboxFile(uri));
}

function cleanupUploadedEntrySandboxCopy(entry: FileTransferUploadEntry): void {
  if (entry.cleanupAfterUpload !== true && !isDocumentPickerSandboxUri(entry.uri)) {
    return;
  }
  void Promise.resolve(sandboxFileCleaner(entry.uri)).catch(() => false);
}

function cleanupCancelledUploads(
  entries: readonly FileTransferUploadEntry[],
  from: number,
  failedUris: ReadonlySet<string>,
  retryId: string | undefined,
): void {
  // A cancelled retry keeps its original failure and owns the copy until dismissal.
  if (retryId !== undefined) return;
  for (let idx = from; idx < entries.length; idx += 1) {
    const skipped = entries[idx];
    if (skipped && !failedUris.has(skipped.uri)) cleanupUploadedEntrySandboxCopy(skipped);
  }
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

function emitHostStateChange(hostKey: string): void {
  const listeners = hostStateListeners.get(hostKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function emitHostLifecycleChange(hostKey: string): void {
  const listeners = hostLifecycleListeners.get(hostKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function emitCompletion(event: FileTransferCompletionEvent): void {
  for (const listener of completionListeners) {
    listener(event);
  }
}

function totalQueuedTransferCount(): number {
  let total = 0;
  for (const queue of pendingQueueByHost.values()) {
    total += queue.length;
  }
  return total;
}

function hostQueuedTransferCount(hostKey: string): number {
  return pendingQueueByHost.get(hostKey)?.length ?? 0;
}

function enqueueHostTransfer(
  hostKey: string,
  dedupeKey: string | undefined,
  start: () => StartedFileTransfer | null,
): StartedFileTransfer | null {
  if (dedupeKey !== undefined) {
    const active = activeSlotsByHost.get(hostKey);
    if (active?.dedupeKey === dedupeKey) {
      return null;
    }
    const existingQueued = pendingQueueByHost
      .get(hostKey)
      ?.find((entry) => entry.dedupeKey === dedupeKey);
    if (existingQueued) {
      return { taskId: existingQueued.taskId, promise: existingQueued.promise };
    }
  }
  const taskId = nextTaskId();
  const runGeneration = managerGeneration;
  let resolvePromise!: (event: FileTransferCompletionEvent) => void;
  let rejectPromise!: (reason: unknown) => void;
  const promise = new Promise<FileTransferCompletionEvent>((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  const queue = pendingQueueByHost.get(hostKey) ?? [];
  queue.push({
    taskId,
    dedupeKey,
    runGeneration,
    start,
    resolve: resolvePromise,
    reject: rejectPromise,
    promise,
  });
  pendingQueueByHost.set(hostKey, queue);
  const snapshot = hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
  setHostSnapshot(hostKey, {
    ...snapshot,
    queuedCount: queue.length,
  });
  return { taskId, promise };
}

function drainPendingQueueForHost(hostKey: string, runGeneration: number): void {
  if (runGeneration !== managerGeneration || activeSlotsByHost.has(hostKey)) return;
  const queue = pendingQueueByHost.get(hostKey);
  if (!queue || queue.length === 0) return;
  while (queue.length > 0 && !activeSlotsByHost.has(hostKey)) {
    const next = queue.shift()!;
    if (queue.length === 0) {
      pendingQueueByHost.delete(hostKey);
    }
    if (next.runGeneration !== managerGeneration) {
      continue;
    }
    const snapshot = hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
    setHostSnapshot(hostKey, {
      ...snapshot,
      queuedCount: hostQueuedTransferCount(hostKey),
    });
    const started = next.start();
    if (started) {
      void started.promise.then(next.resolve, next.reject);
      return;
    }
  }
}

function isResumableUploadInterrupt(
  entry: Pick<FileTransferUploadEntry, "sizeBytes">,
  options: { readonly aborted?: boolean; readonly statusCode?: number },
): boolean {
  if (options.aborted) return true;
  const isChunkedSize =
    entry.sizeBytes !== undefined &&
    entry.sizeBytes !== null &&
    entry.sizeBytes > RESUMABLE_UPLOAD_THRESHOLD;
  if (!isChunkedSize) return false;
  const status = options.statusCode;
  if (status === undefined) return true;
  return status >= 500 || status === 408 || status === 409 || status === 429;
}

function setGlobalSnapshot(next: FileTransferManagerSnapshot): void {
  if (
    currentSnapshot.activeTask === next.activeTask &&
    currentSnapshot.queuedCount === next.queuedCount &&
    currentSnapshot.lastNotice === next.lastNotice &&
    currentSnapshot.failedTransfers === next.failedTransfers
  ) {
    return;
  }
  currentSnapshot = Object.freeze(next);
  emitStateChange();
  const nextLifecycle = deriveLifecycleSnapshot(currentSnapshot);
  if (!isSameLifecycleSnapshot(currentLifecycleSnapshot, nextLifecycle)) {
    currentLifecycleSnapshot = nextLifecycle;
    emitLifecycleChange();
  }
}

function resolvePrimaryGlobalActiveTask(): ActiveFileTransferTask | null {
  if (primaryGlobalHostKey !== null) {
    const primary = hostSnapshots.get(primaryGlobalHostKey)?.activeTask ?? null;
    if (primary !== null) {
      return primary;
    }
  }
  let fallback: ActiveFileTransferTask | null = null;
  for (const hostKey of activeSlotsByHost.keys()) {
    const candidate = hostSnapshots.get(hostKey)?.activeTask ?? null;
    if (candidate !== null) {
      fallback = candidate;
      primaryGlobalHostKey = hostKey;
    }
  }
  if (fallback === null) {
    primaryGlobalHostKey = null;
  }
  return fallback;
}

function setHostSnapshot(
  hostKey: string,
  next: FileTransferManagerSnapshot,
  options?: {
    readonly globalNoticeOverride?: FileTransferNotice | null | undefined;
    readonly hasGlobalNoticeOverride?: boolean | undefined;
  },
): void {
  const previousFailures =
    hostSnapshots.get(hostKey)?.failedTransfers ?? INITIAL_SNAPSHOT.failedTransfers;
  const frozen = Object.freeze(next);
  hostSnapshots.set(hostKey, frozen);
  emitHostStateChange(hostKey);

  const prevHostLifecycle = hostLifecycleSnapshots.get(hostKey) ?? INITIAL_LIFECYCLE_SNAPSHOT;
  const nextHostLifecycle = deriveLifecycleSnapshot(frozen);
  if (!isSameLifecycleSnapshot(prevHostLifecycle, nextHostLifecycle)) {
    hostLifecycleSnapshots.set(hostKey, nextHostLifecycle);
    emitHostLifecycleChange(hostKey);
  }

  const nextGlobalActiveTask = resolvePrimaryGlobalActiveTask();
  const nextGlobalNotice = options?.hasGlobalNoticeOverride
    ? (options.globalNoticeOverride ?? null)
    : currentSnapshot.lastNotice;
  setGlobalSnapshot({
    activeTask: nextGlobalActiveTask,
    queuedCount: totalQueuedTransferCount(),
    lastNotice: nextGlobalNotice,
    failedTransfers:
      previousFailures === next.failedTransfers
        ? currentSnapshot.failedTransfers
        : [
            ...currentSnapshot.failedTransfers.filter((failure) => failure.hostKey !== hostKey),
            ...next.failedTransfers,
          ],
  });
}

function updateActiveTaskProgress(
  runGeneration: number,
  hostKey: string,
  taskId: string,
  progress: MobileFileTransferProgress,
): void {
  const slot = activeSlotsByHost.get(hostKey);
  if (runGeneration !== managerGeneration || !slot || slot.taskId !== taskId) {
    return;
  }
  const hostSnapshot = hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
  const current = hostSnapshot.activeTask;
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
  const elapsedMs = nowMs - slot.lastProgressEmitAtMs;
  const reachedCompletion = metrics.percent === 100 || metrics.fraction === 1;
  if (!reachedCompletion && elapsedMs >= 0 && elapsedMs < FILE_TRANSFER_PROGRESS_THROTTLE_MS) {
    return;
  }

  slot.lastProgressEmitAtMs = nowMs;
  slot.lastEmittedProgressPercent = metrics.percent;
  setHostSnapshot(hostKey, {
    ...hostSnapshot,
    activeTask: Object.freeze({
      ...current,
      bytesTransferred: metrics.bytesTransferred,
      totalBytes: metrics.totalBytes,
      fraction: metrics.fraction,
      percent: metrics.percent,
    }),
  });
}

function updateActiveTaskDescriptor(
  runGeneration: number,
  hostKey: string,
  taskId: string,
  nextTask: ActiveFileTransferTask,
): void {
  const slot = activeSlotsByHost.get(hostKey);
  if (runGeneration !== managerGeneration || !slot || slot.taskId !== taskId) {
    return;
  }
  slot.lastProgressEmitAtMs = managerNowMs();
  slot.lastEmittedProgressPercent = nextTask.percent;
  const hostSnapshot = hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
  setHostSnapshot(hostKey, {
    ...hostSnapshot,
    activeTask: nextTask,
  });
}

function finalizeActiveTask(
  runGeneration: number,
  hostKey: string,
  environmentId: EnvironmentId | null,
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
    readonly failures?: ReadonlyArray<PendingTransferFailure>;
  },
): FileTransferCompletionEvent {
  noticeSequence += 1;
  const eventId = noticeSequence;
  const notice: FileTransferNotice = Object.freeze({
    id: eventId,
    environmentId,
    hostKey,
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
    environmentId,
    hostKey,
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

  const slot = activeSlotsByHost.get(hostKey);
  if (runGeneration === managerGeneration && slot?.taskId === taskId) {
    activeSlotsByHost.delete(hostKey);
    if (primaryGlobalHostKey === hostKey) {
      primaryGlobalHostKey = null;
    }
    const snapshot = hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
    const failures = outcome.failures ?? [];
    const { retryId } = slot;
    let failedTransfers = snapshot.failedTransfers;
    if (retryId !== undefined && outcome.status !== "cancelled") {
      failedTransfers = failedTransfers.filter((failure) => failure.id !== retryId);
    }
    if (failures.length > 0) {
      failedTransfers = [
        ...failures.map((failure, index) => ({
          ...failure,
          id: retryId ?? `${taskId}:${index}`,
          hostKey,
          direction: outcome.direction,
        })),
        ...failedTransfers,
      ];
    }
    setHostSnapshot(
      hostKey,
      {
        activeTask: null,
        queuedCount: hostQueuedTransferCount(hostKey),
        lastNotice: notice,
        failedTransfers,
      },
      {
        hasGlobalNoticeOverride: true,
        globalNoticeOverride: notice,
      },
    );
    emitCompletion(event);
    drainPendingQueueForHost(hostKey, runGeneration);
  }

  return event;
}

export function getFileTransferManagerSnapshot(): FileTransferManagerSnapshot {
  return currentSnapshot;
}

export function getFileTransferLifecycleSnapshot(): FileTransferLifecycleSnapshot {
  return currentLifecycleSnapshot;
}

export function getFileTransferManagerSnapshotForHost(
  hostKey: string | null,
): FileTransferManagerSnapshot {
  if (hostKey === null) {
    return INITIAL_SNAPSHOT;
  }
  return hostSnapshots.get(hostKey) ?? INITIAL_SNAPSHOT;
}

export function getFileTransferLifecycleSnapshotForHost(
  hostKey: string | null,
): FileTransferLifecycleSnapshot {
  if (hostKey === null) {
    return INITIAL_LIFECYCLE_SNAPSHOT;
  }
  return hostLifecycleSnapshots.get(hostKey) ?? INITIAL_LIFECYCLE_SNAPSHOT;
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

export function subscribeFileTransferManagerForHost(
  hostKey: string | null,
  listener: () => void,
): () => void {
  if (hostKey === null) {
    return () => {};
  }
  let listeners = hostStateListeners.get(hostKey);
  if (!listeners) {
    listeners = new Set();
    hostStateListeners.set(hostKey, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      hostStateListeners.delete(hostKey);
    }
  };
}

export function subscribeFileTransferLifecycleForHost(
  hostKey: string | null,
  listener: () => void,
): () => void {
  if (hostKey === null) {
    return () => {};
  }
  let listeners = hostLifecycleListeners.get(hostKey);
  if (!listeners) {
    listeners = new Set();
    hostLifecycleListeners.set(hostKey, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      hostLifecycleListeners.delete(hostKey);
    }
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

export function useFileTransferManagerSnapshotForHost(
  hostKey: string | null,
): FileTransferManagerSnapshot {
  const subscribe = useCallback(
    (listener: () => void) => subscribeFileTransferManagerForHost(hostKey, listener),
    [hostKey],
  );
  const getSnapshot = useCallback(() => getFileTransferManagerSnapshotForHost(hostKey), [hostKey]);
  return useSyncExternalStore(subscribe, getSnapshot, () => INITIAL_SNAPSHOT);
}

export function useFileTransferLifecycleSnapshotForHost(
  hostKey: string | null,
): FileTransferLifecycleSnapshot {
  const subscribe = useCallback(
    (listener: () => void) => subscribeFileTransferLifecycleForHost(hostKey, listener),
    [hostKey],
  );
  const getSnapshot = useCallback(
    () => getFileTransferLifecycleSnapshotForHost(hostKey),
    [hostKey],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => INITIAL_LIFECYCLE_SNAPSHOT);
}

export function subscribeFileTransferCompletion(
  listener: (event: FileTransferCompletionEvent) => void,
): () => void {
  completionListeners.add(listener);
  return () => {
    completionListeners.delete(listener);
  };
}

export function clearFileTransferNotice(hostKey?: string | null): void {
  if (hostKey !== undefined) {
    if (hostKey === null) {
      return;
    }
    const existing = hostSnapshots.get(hostKey);
    if (!existing || existing.lastNotice === null) {
      return;
    }
    const clearGlobal = currentSnapshot.lastNotice?.hostKey === hostKey;
    setHostSnapshot(
      hostKey,
      {
        ...existing,
        lastNotice: null,
      },
      clearGlobal
        ? {
            hasGlobalNoticeOverride: true,
            globalNoticeOverride: null,
          }
        : undefined,
    );
    return;
  }

  let clearedAnyHost = false;
  for (const [key, snapshot] of hostSnapshots.entries()) {
    if (snapshot.lastNotice !== null) {
      clearedAnyHost = true;
      setHostSnapshot(
        key,
        {
          ...snapshot,
          lastNotice: null,
        },
        {
          hasGlobalNoticeOverride: true,
          globalNoticeOverride: null,
        },
      );
    }
  }
  if (!clearedAnyHost && currentSnapshot.lastNotice !== null) {
    setGlobalSnapshot({
      ...currentSnapshot,
      lastNotice: null,
    });
  }
}

export function dismissFailedFileTransfer(hostKey: string | null, id: string): void {
  if (hostKey === null) return;
  const snapshot = hostSnapshots.get(hostKey);
  const removed = snapshot?.failedTransfers.find((failure) => failure.id === id);
  if (!snapshot || !removed) return;
  removed.onDismiss?.();
  setHostSnapshot(hostKey, {
    ...snapshot,
    failedTransfers: snapshot.failedTransfers.filter((failure) => failure.id !== id),
  });
}

export function retryFailedFileTransfer(
  hostKey: string | null,
  id: string,
  connection: CustomServerConnection | null,
  options?: { readonly queueWhenBusy?: boolean | undefined },
): StartedFileTransfer | null {
  if (hostKey === null || connection === null) return null;
  if (!options?.queueWhenBusy && activeSlotsByHost.has(hostKey)) return null;
  const failure = hostSnapshots.get(hostKey)?.failedTransfers.find((entry) => entry.id === id);
  return failure?.retry(connection, id, options) ?? null;
}

export function resumeInterruptedUploadsForHost(
  hostKey: string | null,
  connection: CustomServerConnection | null,
): number {
  if (hostKey === null || connection === null) return 0;
  const snapshot = hostSnapshots.get(hostKey);
  if (!snapshot || snapshot.failedTransfers.length === 0) return 0;
  const interrupted = snapshot.failedTransfers.filter(
    (entry) => entry.direction === "upload" && entry.resumableInterrupted === true,
  );
  if (interrupted.length === 0) return 0;
  let resumed = 0;
  for (const failure of interrupted) {
    const started = failure.retry(connection, failure.id, { queueWhenBusy: true });
    if (started !== null) resumed += 1;
  }
  return resumed;
}

export function cancelActiveFileTransfer(hostKey?: string | null): boolean {
  if (hostKey !== undefined) {
    if (hostKey === null) {
      return false;
    }
    const slot = activeSlotsByHost.get(hostKey);
    if (!slot) {
      return false;
    }
    if (!slot.controller.signal.aborted) {
      slot.controller.abort();
    }
    return true;
  }

  const targetSlot =
    (primaryGlobalHostKey !== null ? activeSlotsByHost.get(primaryGlobalHostKey) : undefined) ??
    activeSlotsByHost.values().next().value;
  if (!targetSlot) {
    return false;
  }
  if (!targetSlot.controller.signal.aborted) {
    targetSlot.controller.abort();
  }
  return true;
}

function beginManagedTransfer(
  initialTask: ActiveFileTransferTask,
  retryId?: string,
  dedupeKey?: string,
): ManagedTransferSlot {
  const controller = new AbortController();
  const runGeneration = managerGeneration;
  const slot: ManagedTransferSlot = {
    taskId: initialTask.id,
    environmentId: initialTask.environmentId,
    hostKey: initialTask.hostKey,
    controller,
    runGeneration,
    retryId,
    dedupeKey,
    lastProgressEmitAtMs: managerNowMs(),
    lastEmittedProgressPercent: initialTask.percent,
  };
  activeSlotsByHost.set(initialTask.hostKey, slot);
  primaryGlobalHostKey = initialTask.hostKey;
  const clearGlobalNotice = currentSnapshot.lastNotice?.hostKey === initialTask.hostKey;
  setHostSnapshot(
    initialTask.hostKey,
    {
      activeTask: initialTask,
      queuedCount: hostQueuedTransferCount(initialTask.hostKey),
      lastNotice: null,
      failedTransfers:
        hostSnapshots.get(initialTask.hostKey)?.failedTransfers ?? INITIAL_SNAPSHOT.failedTransfers,
    },
    clearGlobalNotice
      ? {
          hasGlobalNoticeOverride: true,
          globalNoticeOverride: null,
        }
      : undefined,
  );
  return slot;
}

function nextTaskId(): string {
  taskSequence += 1;
  return `transfer-${taskSequence}`;
}

export function startDropboxUploadBatch(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly entries: ReadonlyArray<FileTransferUploadEntry>;
  readonly maxFileBytes: number;
  readonly sourceClient: FileTransferSourceClient;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
  readonly retryId?: string;
  readonly queueWhenBusy?: boolean | undefined;
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || !firstEntry || hostKey === null) {
    return null;
  }
  if (activeSlotsByHost.has(hostKey)) {
    if (!input.queueWhenBusy) return null;
    return enqueueHostTransfer(hostKey, undefined, () =>
      startDropboxUploadBatch({ ...input, queueWhenBusy: false }),
    );
  }

  const connection = input.connection;
  const entries = [...input.entries];
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    environmentId,
    hostKey,
    direction: "upload",
    scope: "dropbox",
    fileName: firstEntry.name,
    batchIndex: entries.length > 1 ? 1 : undefined,
    batchTotal: entries.length > 1 ? entries.length : undefined,
    initialTotalBytes: firstEntry.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask, input.retryId);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    let successCount = 0;
    let lastUploadedName = firstEntry.name;
    let cancelledByUser = false;
    let lastError: string | null = null;
    let currentEntry = firstEntry;
    const failures: PendingTransferFailure[] = [];
    const failedEntryUris = new Set<string>();
    const recordFailure = (
      entry: FileTransferUploadEntry,
      reason: string,
      resumableInterrupted = false,
    ) => {
      lastError = reason;
      failedEntryUris.add(entry.uri);
      failures.push({
        fileName: entry.name,
        reason,
        ...(resumableInterrupted ? { resumableInterrupted: true } : {}),
        retry: (connection, id, options) =>
          startDropboxUploadBatch({
            ...input,
            connection,
            entries: [entry],
            retryId: id,
            queueWhenBusy: options?.queueWhenBusy,
          }),
        onDismiss: () => cleanupUploadedEntrySandboxCopy(entry),
      });
    };
    const addedItems: FileTransferAddedDropboxRecord[] = [];
    let cancelledFromIndex = entries.length;
    const queue = [...entries];

    try {
      for (let index = 0; ; index += 1) {
        const entry = takeNextTransfer(queue, 0, 1);
        if (!entry) break;
        if (controller.signal.aborted) {
          cancelledByUser = true;
          cancelledFromIndex = index;
          break;
        }
        currentEntry = entry;
        if (index > 0) {
          updateActiveTaskDescriptor(
            runGeneration,
            hostKey,
            taskId,
            buildInitialActiveTask({
              id: taskId,
              environmentId,
              hostKey,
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
          environmentId,
          fileUri: entry.uri,
          name: entry.name,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
          maxFileBytes: input.maxFileBytes,
          sourceClient: input.sourceClient,
          signal: controller.signal,
          transport: input.transport,
          onProgress: (progress) => {
            updateActiveTaskProgress(runGeneration, hostKey, taskId, progress);
          },
        });

        if (result.ok) {
          successCount += 1;
          lastUploadedName = entry.name;
          addedItems.push({ item: result.item, version: result.version });
          cleanupUploadedEntrySandboxCopy(entry);
        } else if (controller.signal.aborted) {
          cancelledByUser = true;
          cancelledFromIndex = index;
          break;
        } else {
          recordFailure(
            entry,
            result.aborted ? m(msg("Upload interrupted. Try again.")) : result.error,
            isResumableUploadInterrupt(entry, {
              aborted: result.aborted,
              statusCode: result.statusCode,
            }),
          );
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
        cancelledFromIndex = Math.max(0, entries.indexOf(currentEntry));
      } else {
        recordFailure(
          currentEntry,
          error instanceof Error
            ? error.message
            : m(msg("File upload failed. Check your network connection.")),
          isResumableUploadInterrupt(currentEntry, {}),
        );
      }
    }

    if (cancelledByUser) {
      cleanupCancelledUploads(entries, cancelledFromIndex, failedEntryUris, input.retryId);
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "dropbox",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0
            ? m(
                msg(
                  "Uploaded {count, plural, one {{count} file} other {{count} files}} to the inbox. The rest were cancelled.",
                  { count: successCount },
                ),
              )
            : m(msg("File upload cancelled.")),
        fileName: lastUploadedName,
        refreshDropbox: successCount > 0,
        addedDropboxItems: addedItems,
        failures,
      });
    }

    if (lastError !== null) {
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "dropbox",
        status: "failed",
        tone: "danger",
        message:
          successCount > 0
            ? m(
                msg(
                  "Uploaded {count, plural, one {{count} file} other {{count} files}}, with failures: {error}",
                  { count: successCount, error: lastError },
                ),
              )
            : lastError,
        fileName: lastUploadedName,
        refreshDropbox: successCount > 0,
        addedDropboxItems: addedItems,
        failures,
      });
    }

    return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
      direction: "upload",
      scope: "dropbox",
      status: "completed",
      tone: "default",
      message:
        successCount === 1
          ? m(msg("Uploaded “{name}” to the inbox.", { name: lastUploadedName }))
          : m(msg("Uploaded {count} files to the inbox.", { count: successCount })),
      fileName: lastUploadedName,
      refreshDropbox: successCount > 0,
      addedDropboxItems: addedItems,
    });
  })();

  return { taskId, promise };
}

export function startHostFsUploadBatch(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly targetDir: string;
  readonly entries: ReadonlyArray<FileTransferUploadEntry>;
  readonly maxFileBytes?: number | undefined;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
  readonly retryId?: string;
  readonly queueWhenBusy?: boolean | undefined;
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || !input.targetDir || !firstEntry || hostKey === null) {
    return null;
  }
  if (activeSlotsByHost.has(hostKey)) {
    if (!input.queueWhenBusy) return null;
    return enqueueHostTransfer(hostKey, undefined, () =>
      startHostFsUploadBatch({ ...input, queueWhenBusy: false }),
    );
  }

  const connection = input.connection;
  const targetDir = input.targetDir;
  const entries = [...input.entries];
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    environmentId,
    hostKey,
    direction: "upload",
    scope: "host-fs",
    fileName: firstEntry.name,
    targetDir,
    batchIndex: entries.length > 1 ? 1 : undefined,
    batchTotal: entries.length > 1 ? entries.length : undefined,
    initialTotalBytes: firstEntry.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask, input.retryId);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    let successCount = 0;
    let lastSavedName = firstEntry.name;
    let lastRenamedFrom: string | undefined;
    let cancelledByUser = false;
    let lastError: string | null = null;
    let currentEntry = firstEntry;
    const failures: PendingTransferFailure[] = [];
    const failedEntryUris = new Set<string>();
    const recordFailure = (
      entry: FileTransferUploadEntry,
      reason: string,
      resumableInterrupted = false,
    ) => {
      lastError = reason;
      failedEntryUris.add(entry.uri);
      failures.push({
        fileName: entry.name,
        reason,
        ...(resumableInterrupted ? { resumableInterrupted: true } : {}),
        retry: (connection, id, options) =>
          startHostFsUploadBatch({
            ...input,
            connection,
            entries: [entry],
            retryId: id,
            queueWhenBusy: options?.queueWhenBusy,
          }),
        onDismiss: () => cleanupUploadedEntrySandboxCopy(entry),
      });
    };
    let cancelledFromIndex = entries.length;
    const queue = [...entries];

    try {
      for (let index = 0; ; index += 1) {
        const entry = takeNextTransfer(queue, 0, 1);
        if (!entry) break;
        if (controller.signal.aborted) {
          cancelledByUser = true;
          cancelledFromIndex = index;
          break;
        }
        currentEntry = entry;
        if (index > 0) {
          updateActiveTaskDescriptor(
            runGeneration,
            hostKey,
            taskId,
            buildInitialActiveTask({
              id: taskId,
              environmentId,
              hostKey,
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
            updateActiveTaskProgress(runGeneration, hostKey, taskId, progress);
          },
        });

        if (result.ok) {
          successCount += 1;
          lastSavedName = result.entry.name;
          lastRenamedFrom = result.renamedFrom;
          cleanupUploadedEntrySandboxCopy(entry);
        } else if (controller.signal.aborted) {
          cancelledByUser = true;
          cancelledFromIndex = index;
          break;
        } else {
          recordFailure(
            entry,
            result.aborted ? m(msg("Upload interrupted. Try again.")) : result.error,
            isResumableUploadInterrupt(entry, {
              aborted: result.aborted,
              statusCode: result.statusCode,
            }),
          );
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
        cancelledFromIndex = Math.max(0, entries.indexOf(currentEntry));
      } else {
        recordFailure(
          currentEntry,
          error instanceof Error
            ? error.message
            : m(msg("Upload to computer folder failed. Check your network connection.")),
          isResumableUploadInterrupt(currentEntry, {}),
        );
      }
    }

    const refreshHostDir = successCount > 0 ? targetDir : undefined;

    if (cancelledByUser) {
      cleanupCancelledUploads(entries, cancelledFromIndex, failedEntryUris, input.retryId);
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "host-fs",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0
            ? m(
                msg(
                  "Uploaded {count, plural, one {{count} file} other {{count} files}} to {path}. The rest were cancelled.",
                  { count: successCount, path: targetDir },
                ),
              )
            : m(msg("File upload cancelled.")),
        fileName: lastSavedName,
        refreshHostDir,
        failures,
      });
    }

    if (lastError !== null) {
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "host-fs",
        status: "failed",
        tone: "danger",
        message:
          successCount > 0
            ? m(
                msg(
                  "Uploaded {count, plural, one {{count} file} other {{count} files}}, with failures: {error}",
                  { count: successCount, error: lastError },
                ),
              )
            : lastError,
        fileName: lastSavedName,
        refreshHostDir,
        failures,
      });
    }

    return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
      direction: "upload",
      scope: "host-fs",
      status: "completed",
      tone: "default",
      message:
        successCount === 1
          ? lastRenamedFrom
            ? m(
                msg("Saved as “{name}” in {path} to avoid replacing an existing file.", {
                  name: lastSavedName,
                  path: targetDir,
                }),
              )
            : m(msg("Uploaded “{name}” to {path}.", { name: lastSavedName, path: targetDir }))
          : m(msg("Uploaded {count} files to {path}.", { count: successCount, path: targetDir })),
      fileName: lastSavedName,
      refreshHostDir,
    });
  })();

  return { taskId, promise };
}

export function startDropboxDownload(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly item: FileTransferItem;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
  readonly retryId?: string;
  readonly queueWhenBusy?: boolean | undefined;
}): StartedFileTransfer | null {
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || hostKey === null) {
    return null;
  }
  const dedupeKey = `dropbox-download:${input.item.id}`;
  if (activeSlotsByHost.has(hostKey)) {
    if (!input.queueWhenBusy) return null;
    return enqueueHostTransfer(hostKey, dedupeKey, () =>
      startDropboxDownload({ ...input, queueWhenBusy: false }),
    );
  }

  const connection = input.connection;
  const item = input.item;
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    environmentId,
    hostKey,
    direction: "download",
    scope: "dropbox",
    itemId: item.id,
    fileName: item.name,
    initialTotalBytes: item.sizeBytes,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(
    initialTask,
    input.retryId,
    dedupeKey,
  );

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    const fail = (reason: string) => {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "dropbox",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled ? m(msg("Download cancelled.")) : reason,
        fileName: item.name,
        failures: cancelled
          ? []
          : [
              {
                fileName: item.name,
                reason,
                retry: (connection, id, options) =>
                  startDropboxDownload({
                    ...input,
                    connection,
                    retryId: id,
                    queueWhenBusy: options?.queueWhenBusy,
                  }),
              },
            ],
      });
    };
    try {
      const result = await downloadMobileFileTransferItem({
        connection,
        item,
        signal: controller.signal,
        transport: input.transport,
        onProgress: (progress) => {
          updateActiveTaskProgress(runGeneration, hostKey, taskId, progress);
        },
      });

      if (!result.ok) {
        return fail(result.aborted ? m(msg("Download interrupted. Try again.")) : result.error);
      }

      const mimeType = item.mimeType || inferDownloadedFileMimeType(result.fileName);
      const savedLocation = result.localUri.startsWith("content://media/")
        ? m(msg("Downloads/Glimmer"))
        : m(msg("Downloads"));
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "dropbox",
        status: "completed",
        tone: "default",
        message: m(
          msg("Saved “{name}” to {location}. You can open or delete it anytime.", {
            name: result.fileName,
            location: savedLocation,
          }),
        ),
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
      return fail(
        error instanceof Error
          ? error.message
          : m(msg("File download failed. Check your network connection.")),
      );
    }
  })();

  return { taskId, promise };
}

export function startHostFsDownload(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly entry: Pick<HostFsEntry, "path" | "name" | "size" | "kind">;
  readonly mimeType?: string | undefined;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
  readonly retryId?: string;
  readonly queueWhenBusy?: boolean | undefined;
}): StartedFileTransfer | null {
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || input.entry.kind !== "file" || hostKey === null) {
    return null;
  }
  const dedupeKey = `host-fs-download:${input.entry.path}`;
  if (activeSlotsByHost.has(hostKey)) {
    if (!input.queueWhenBusy) return null;
    return enqueueHostTransfer(hostKey, dedupeKey, () =>
      startHostFsDownload({ ...input, queueWhenBusy: false }),
    );
  }

  const connection = input.connection;
  const entry = input.entry;
  const resolvedMimeType = input.mimeType ?? inferDownloadedFileMimeType(entry.name);
  const startedAtMs = Date.now();
  const id = nextTaskId();
  const initialTask = buildInitialActiveTask({
    id,
    environmentId,
    hostKey,
    direction: "download",
    scope: "host-fs",
    hostPath: entry.path,
    fileName: entry.name,
    initialTotalBytes: entry.size,
    startedAtMs,
  });
  const { taskId, controller, runGeneration } = beginManagedTransfer(
    initialTask,
    input.retryId,
    dedupeKey,
  );

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    const fail = (reason: string) => {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "host-fs",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled ? m(msg("Download cancelled.")) : reason,
        fileName: entry.name,
        failures: cancelled
          ? []
          : [
              {
                fileName: entry.name,
                reason,
                retry: (connection, id, options) =>
                  startHostFsDownload({
                    ...input,
                    connection,
                    retryId: id,
                    queueWhenBusy: options?.queueWhenBusy,
                  }),
              },
            ],
      });
    };
    try {
      const result = await downloadMobileHostFsFile({
        connection,
        filePath: entry.path,
        fileName: entry.name,
        mimeType: resolvedMimeType,
        signal: controller.signal,
        transport: input.transport,
        onProgress: (progress) => {
          updateActiveTaskProgress(runGeneration, hostKey, taskId, progress);
        },
      });

      if (!result.ok) {
        return fail(result.aborted ? m(msg("Download interrupted. Try again.")) : result.error);
      }

      const savedLocation = result.localUri.startsWith("content://media/")
        ? m(msg("Downloads/Glimmer"))
        : m(msg("Downloads"));
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "host-fs",
        status: "completed",
        tone: "default",
        message: m(
          msg("Saved “{name}” to {location}. You can open or delete it anytime.", {
            name: result.fileName,
            location: savedLocation,
          }),
        ),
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
      return fail(
        error instanceof Error
          ? error.message
          : m(msg("File download failed. Check your network connection.")),
      );
    }
  })();

  return { taskId, promise };
}

export function __resetFileTransferManagerForTests(): void {
  managerGeneration += 1;
  for (const slot of activeSlotsByHost.values()) {
    slot.controller.abort();
  }
  activeSlotsByHost.clear();
  pendingQueueByHost.clear();
  hostSnapshots.clear();
  hostLifecycleSnapshots.clear();
  hostStateListeners.clear();
  hostLifecycleListeners.clear();
  primaryGlobalHostKey = null;
  taskSequence = 0;
  noticeSequence = 0;
  managerNowMs = Date.now;
  sandboxFileCleaner = (uri) => cleanupDocumentPickerSandboxFile(uri);
  currentSnapshot = INITIAL_SNAPSHOT;
  currentLifecycleSnapshot = INITIAL_LIFECYCLE_SNAPSHOT;
  stateListeners.clear();
  lifecycleListeners.clear();
  completionListeners.clear();
}
