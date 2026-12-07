import {
  hasTransferProgressChanged,
  TRANSFER_PROGRESS_THROTTLE_MS,
} from "@t3tools/client-runtime/file-transfer/queue";

import type {
  WebActiveHostDownload,
  WebFileTransferBadgeState,
  WebFileTransferManagerSnapshot,
  WebUploadQueueTask,
} from "./webFileTransferManager";

const HOST_FS_SEARCH_SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  "target",
  ".next",
  "build",
  "out",
  ".turbo",
  ".nuxt",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
]);

export function shouldSkipHostFsSearchEntry(entry: {
  readonly name: string;
  readonly relativePath?: string | undefined;
}): boolean {
  const source =
    entry.relativePath && entry.relativePath.length > 0 ? entry.relativePath : entry.name;
  for (const segment of source.split(/[/\\]+/)) {
    if (segment.length > 0 && HOST_FS_SEARCH_SKIP_DIRS.has(segment.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export interface ProgressThrottleSlot<TProgress> {
  lastEmittedAtMs: number;
  lastEmittedPercent: number | null;
  pendingProgress: TProgress | null;
  timer: ReturnType<typeof setTimeout> | null;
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

export function clearTaskProgressThrottle<TProgress>(
  map: Map<string, ProgressThrottleSlot<TProgress>>,
  taskId: string,
): void {
  const slot = map.get(taskId);
  if (slot) {
    clearProgressThrottleSlot(slot);
    map.delete(taskId);
  }
}

export function clearAllProgressThrottles<TProgress>(
  map: Map<string, ProgressThrottleSlot<TProgress>>,
): void {
  for (const slot of map.values()) {
    clearProgressThrottleSlot(slot);
  }
  map.clear();
}

function shouldEmitProgressImmediately(
  slot: ProgressThrottleSlot<unknown>,
  nextPercent: number | null,
  nowMs: number,
): boolean {
  if (slot.lastEmittedAtMs === 0) return true;
  if (nowMs - slot.lastEmittedAtMs >= TRANSFER_PROGRESS_THROTTLE_MS) return true;
  return nextPercent === 100 || hasTransferProgressChanged(slot.lastEmittedPercent, nextPercent);
}

export function dispatchThrottledTaskProgress<
  TProgress extends { readonly percent: number | null },
>(
  map: Map<string, ProgressThrottleSlot<TProgress>>,
  taskId: string,
  progress: TProgress,
  isStillActive: () => boolean,
  apply: (next: TProgress) => void,
): void {
  if (!isStillActive()) return;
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
    const remainingMs = Math.max(1, TRANSFER_PROGRESS_THROTTLE_MS - (nowMs - slot.lastEmittedAtMs));
    const activeSlot = slot;
    activeSlot.timer = setTimeout(() => {
      activeSlot.timer = null;
      if (!isStillActive()) return;
      const latest = activeSlot.pendingProgress;
      activeSlot.pendingProgress = null;
      if (!latest) return;
      activeSlot.lastEmittedAtMs = Date.now();
      activeSlot.lastEmittedPercent = latest.percent;
      apply(latest);
    }, remainingMs);
  }
}

export function computeWebFileTransferBadge(
  snapshot: WebFileTransferManagerSnapshot,
): WebFileTransferBadgeState {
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

  const inspectDownload = (download: WebActiveHostDownload) => {
    activeCount += 1;
    const { loaded, total, percent } = download.progress;
    if (download.hasStreamProgress) {
      if (total > 0) {
        totalKnownBytes += total;
        totalLoadedBytes += Math.min(loaded, total);
      } else if (percent !== null) {
        fallbackPercentSum += percent;
        fallbackPercentCount += 1;
      }
    }
  };

  for (const download of snapshot.activeHostDownloads) {
    inspectDownload(download);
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
