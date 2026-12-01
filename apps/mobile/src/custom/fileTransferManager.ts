/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer manager intentionally uses concise Chinese status and error copy */
import type { EnvironmentId } from "@t3tools/contracts";
import { useCallback, useSyncExternalStore } from "react";

import type { CustomServerConnection } from "./customHttp";
import { inferDownloadedFileMimeType } from "./downloadedFiles";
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
  readonly retry: (connection: CustomServerConnection, id: string) => StartedFileTransfer | null;
  readonly onDismiss?: (() => void) | undefined;
}

interface FailedFileTransfer extends PendingTransferFailure {
  readonly id: string;
  readonly hostKey: string;
  readonly direction: FileTransferDirection;
}

export interface FileTransferManagerSnapshot {
  readonly activeTask: ActiveFileTransferTask | null;
  readonly lastNotice: FileTransferNotice | null;
  readonly failedTransfers: ReadonlyArray<FailedFileTransfer>;
}

export interface FileTransferLifecycleSnapshot {
  readonly busy: boolean;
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

export interface ScopedDropboxSyncState {
  readonly hostKey: string;
  readonly environmentId: EnvironmentId | null;
  readonly version: number;
  readonly retentionDays: number;
  readonly maxFileBytes: number;
  readonly items: ReadonlyArray<FileTransferItem>;
  readonly loaded: boolean;
  readonly error: string | null;
}

export type ScopedDropboxStateMap = Readonly<Record<string, ScopedDropboxSyncState>>;

export function resolveFileTransferEnvironmentId(
  explicitEnvironmentId?: EnvironmentId | null | undefined,
  connection?: CustomServerConnection | null | undefined,
): EnvironmentId | null {
  if (explicitEnvironmentId !== undefined && explicitEnvironmentId !== null) {
    const trimmed = String(explicitEnvironmentId).trim();
    if (trimmed.length > 0) {
      return explicitEnvironmentId;
    }
  }
  const dpopEnvId = connection?.dpop?.environmentId;
  if (dpopEnvId !== undefined && String(dpopEnvId).trim().length > 0) {
    return dpopEnvId;
  }
  return null;
}

export function resolveFileTransferHostKey(
  explicitEnvironmentId?: EnvironmentId | null | undefined,
  connection?: CustomServerConnection | null | undefined,
): string | null {
  const environmentId = resolveFileTransferEnvironmentId(explicitEnvironmentId, connection);
  if (environmentId !== null) {
    return `env:${String(environmentId)}`;
  }
  const baseUrl = connection?.httpBaseUrl?.trim().replace(/\/+$/u, "");
  if (baseUrl && baseUrl.length > 0) {
    return `url:${baseUrl}`;
  }
  return null;
}

export function doesFileTransferCompletionMatchHost(
  event: Pick<FileTransferCompletionEvent, "environmentId" | "hostKey">,
  activeHostKey: string | null,
  activeEnvironmentId?: EnvironmentId | null,
): boolean {
  if (
    activeEnvironmentId !== undefined &&
    activeEnvironmentId !== null &&
    event.environmentId !== null
  ) {
    return event.environmentId === activeEnvironmentId;
  }
  return activeHostKey !== null && event.hostKey === activeHostKey;
}

export function mergeDropboxItemsForHost(
  prevByHost: ScopedDropboxStateMap,
  input: {
    readonly hostKey: string;
    readonly environmentId: EnvironmentId | null;
    readonly addedRecords: ReadonlyArray<FileTransferAddedDropboxRecord>;
    readonly fallbackRetentionDays: number;
    readonly fallbackMaxFileBytes: number;
  },
): {
  readonly nextByHost: ScopedDropboxStateMap;
  readonly nextVersion: number;
} {
  const prev = prevByHost[input.hostKey];
  if (input.addedRecords.length === 0) {
    return {
      nextByHost: prevByHost,
      nextVersion: prev?.version ?? 0,
    };
  }
  let maxVersion = prev?.version ?? 0;
  for (const record of input.addedRecords) {
    maxVersion = Math.max(maxVersion, record.version);
  }
  const baseItems = prev?.items ?? [];
  const addedIds = new Set(input.addedRecords.map((record) => record.item.id));
  const addedList = [...input.addedRecords].reverse().map((record) => record.item);
  const nextEntry: ScopedDropboxSyncState = {
    hostKey: input.hostKey,
    environmentId: input.environmentId ?? prev?.environmentId ?? null,
    version: maxVersion,
    retentionDays: prev?.retentionDays ?? input.fallbackRetentionDays,
    maxFileBytes: prev?.maxFileBytes ?? input.fallbackMaxFileBytes,
    items: [...addedList, ...baseItems.filter((existing) => !addedIds.has(existing.id))],
    loaded: true,
    error: null,
  };
  return {
    nextByHost: {
      ...prevByHost,
      [input.hostKey]: nextEntry,
    },
    nextVersion: maxVersion,
  };
}

export function applyFileTransferCompletionToDropboxStates(
  prevByHost: ScopedDropboxStateMap,
  event: FileTransferCompletionEvent,
  options: {
    readonly fallbackRetentionDays: number;
    readonly fallbackMaxFileBytes: number;
  },
): {
  readonly nextByHost: ScopedDropboxStateMap;
  readonly updatedHostKey: string | null;
  readonly nextVersion: number | null;
} {
  if (event.addedDropboxItems.length === 0) {
    return {
      nextByHost: prevByHost,
      updatedHostKey: null,
      nextVersion: null,
    };
  }
  const merged = mergeDropboxItemsForHost(prevByHost, {
    hostKey: event.hostKey,
    environmentId: event.environmentId,
    addedRecords: event.addedDropboxItems,
    fallbackRetentionDays: options.fallbackRetentionDays,
    fallbackMaxFileBytes: options.fallbackMaxFileBytes,
  });
  return {
    nextByHost: merged.nextByHost,
    updatedHostKey: event.hostKey,
    nextVersion: merged.nextVersion,
  };
}

interface ManagedTransferSlot {
  readonly taskId: string;
  readonly environmentId: EnvironmentId | null;
  readonly hostKey: string;
  readonly controller: AbortController;
  readonly runGeneration: number;
  readonly retryId: string | undefined;
  lastProgressEmitAtMs: number;
  lastEmittedProgressPercent: number | null;
}

const INITIAL_SNAPSHOT: FileTransferManagerSnapshot = Object.freeze({
  activeTask: null,
  lastNotice: null,
  failedTransfers: [],
});

const INITIAL_LIFECYCLE_SNAPSHOT: FileTransferLifecycleSnapshot = Object.freeze({
  busy: false,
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

function deriveLifecycleSnapshot(
  snapshot: FileTransferManagerSnapshot,
): FileTransferLifecycleSnapshot {
  const active = snapshot.activeTask;
  return Object.freeze({
    busy: active !== null,
    activeTaskId: active?.id ?? null,
    activeEnvironmentId: active?.environmentId ?? null,
    activeHostKey: active?.hostKey ?? null,
    activeDirection: active?.direction ?? null,
    activeScope: active?.scope ?? null,
    activeItemId: active?.itemId ?? null,
    activeHostPath: active?.hostPath ?? null,
    lastNotice: snapshot.lastNotice,
    failedTransfers: snapshot.failedTransfers,
  });
}

function isSameLifecycleSnapshot(
  left: FileTransferLifecycleSnapshot,
  right: FileTransferLifecycleSnapshot,
): boolean {
  return (
    left.busy === right.busy &&
    left.activeTaskId === right.activeTaskId &&
    left.activeEnvironmentId === right.activeEnvironmentId &&
    left.activeHostKey === right.activeHostKey &&
    left.activeDirection === right.activeDirection &&
    left.activeScope === right.activeScope &&
    left.activeItemId === right.activeItemId &&
    left.activeHostPath === right.activeHostPath &&
    left.lastNotice === right.lastNotice &&
    left.failedTransfers === right.failedTransfers
  );
}

function setGlobalSnapshot(next: FileTransferManagerSnapshot): void {
  if (
    currentSnapshot.activeTask === next.activeTask &&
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
    environmentId: input.environmentId,
    hostKey: input.hostKey,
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
  const percentChanged =
    metrics.percent !== null &&
    (slot.lastEmittedProgressPercent === null ||
      Math.abs(metrics.percent - slot.lastEmittedProgressPercent) >=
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
        lastNotice: notice,
        failedTransfers,
      },
      {
        hasGlobalNoticeOverride: true,
        globalNoticeOverride: notice,
      },
    );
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
): StartedFileTransfer | null {
  if (hostKey === null || connection === null || activeSlotsByHost.has(hostKey)) return null;
  const failure = hostSnapshots.get(hostKey)?.failedTransfers.find((entry) => entry.id === id);
  return failure?.retry(connection, id) ?? null;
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
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || !firstEntry || hostKey === null || activeSlotsByHost.has(hostKey)) {
    return null;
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
    const recordFailure = (entry: FileTransferUploadEntry, reason: string) => {
      lastError = reason;
      failedEntryUris.add(entry.uri);
      failures.push({
        fileName: entry.name,
        reason,
        retry: (connection, id) =>
          startDropboxUploadBatch({ ...input, connection, entries: [entry], retryId: id }),
        onDismiss: () => cleanupUploadedEntrySandboxCopy(entry),
      });
    };
    const addedItems: FileTransferAddedDropboxRecord[] = [];
    let cancelledFromIndex = entries.length;

    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (!entry) continue;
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
          recordFailure(entry, result.aborted ? "上传中断，请重试。" : result.error);
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
        cancelledFromIndex = Math.max(0, entries.indexOf(currentEntry));
      } else {
        recordFailure(
          currentEntry,
          error instanceof Error ? error.message : "文件上传失败，请检查网络连接。",
        );
      }
    }

    if (cancelledByUser) {
      for (let idx = cancelledFromIndex; idx < entries.length; idx += 1) {
        const skipped = entries[idx];
        if (skipped && !failedEntryUris.has(skipped.uri)) {
          cleanupUploadedEntrySandboxCopy(skipped);
        }
      }
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "dropbox",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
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
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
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
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly targetDir: string;
  readonly entries: ReadonlyArray<FileTransferUploadEntry>;
  readonly maxFileBytes?: number | undefined;
  readonly transport?: MobileFileTransferUploadTransport | undefined;
  readonly retryId?: string;
}): StartedFileTransfer | null {
  const firstEntry = input.entries[0];
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (
    !input.connection ||
    !input.targetDir ||
    !firstEntry ||
    hostKey === null ||
    activeSlotsByHost.has(hostKey)
  ) {
    return null;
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
    const recordFailure = (entry: FileTransferUploadEntry, reason: string) => {
      lastError = reason;
      failedEntryUris.add(entry.uri);
      failures.push({
        fileName: entry.name,
        reason,
        retry: (connection, id) =>
          startHostFsUploadBatch({ ...input, connection, entries: [entry], retryId: id }),
        onDismiss: () => cleanupUploadedEntrySandboxCopy(entry),
      });
    };
    let cancelledFromIndex = entries.length;

    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (!entry) continue;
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
          recordFailure(entry, result.aborted ? "上传中断，请重试。" : result.error);
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledByUser = true;
        cancelledFromIndex = Math.max(0, entries.indexOf(currentEntry));
      } else {
        recordFailure(
          currentEntry,
          error instanceof Error ? error.message : "上传到电脑目录失败，请检查网络连接。",
        );
      }
    }

    const refreshHostDir = successCount > 0 ? targetDir : undefined;

    if (cancelledByUser) {
      for (let idx = cancelledFromIndex; idx < entries.length; idx += 1) {
        const skipped = entries[idx];
        if (skipped && !failedEntryUris.has(skipped.uri)) {
          cleanupUploadedEntrySandboxCopy(skipped);
        }
      }
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "upload",
        scope: "host-fs",
        status: "cancelled",
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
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
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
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
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly item: FileTransferItem;
  readonly transport?: MobileFileTransferDownloadTransport | undefined;
  readonly retryId?: string;
}): StartedFileTransfer | null {
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (!input.connection || hostKey === null || activeSlotsByHost.has(hostKey)) {
    return null;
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
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask, input.retryId);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    const fail = (reason: string) => {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "dropbox",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled ? "已取消下载。" : reason,
        fileName: item.name,
        failures: cancelled
          ? []
          : [
              {
                fileName: item.name,
                reason,
                retry: (connection, id) =>
                  startDropboxDownload({ ...input, connection, retryId: id }),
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

      if (!result.ok) return fail(result.aborted ? "下载中断，请重试。" : result.error);

      const mimeType = item.mimeType || inferDownloadedFileMimeType(result.fileName);
      const savedLocation = result.localUri.startsWith("content://media/")
        ? "系统下载/Glimmer"
        : "「已下载」列表";
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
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
      return fail(error instanceof Error ? error.message : "文件下载失败，请检查网络连接。");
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
}): StartedFileTransfer | null {
  const environmentId = resolveFileTransferEnvironmentId(input.environmentId, input.connection);
  const hostKey = resolveFileTransferHostKey(input.environmentId, input.connection);
  if (
    !input.connection ||
    input.entry.kind !== "file" ||
    hostKey === null ||
    activeSlotsByHost.has(hostKey)
  ) {
    return null;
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
  const { taskId, controller, runGeneration } = beginManagedTransfer(initialTask, input.retryId);

  const promise = (async (): Promise<FileTransferCompletionEvent> => {
    const fail = (reason: string) => {
      const cancelled = controller.signal.aborted;
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
        direction: "download",
        scope: "host-fs",
        status: cancelled ? "cancelled" : "failed",
        tone: cancelled ? "default" : "danger",
        message: cancelled ? "已取消下载。" : reason,
        fileName: entry.name,
        failures: cancelled
          ? []
          : [
              {
                fileName: entry.name,
                reason,
                retry: (connection, id) =>
                  startHostFsDownload({ ...input, connection, retryId: id }),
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

      if (!result.ok) return fail(result.aborted ? "下载中断，请重试。" : result.error);

      const savedLocation = result.localUri.startsWith("content://media/")
        ? "系统下载/Glimmer"
        : "「已下载」列表";
      return finalizeActiveTask(runGeneration, hostKey, environmentId, taskId, {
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
      return fail(error instanceof Error ? error.message : "文件下载失败，请检查网络连接。");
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
/* oxlint-enable t3code/no-untranslated-copy */
