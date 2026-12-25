import { transferFraction } from "@t3tools/client-runtime/file-transfer/queue";
import type { EnvironmentId } from "@t3tools/contracts";

import type { MobileFileTransferProgress } from "./fileTransfer";
import type {
  ActiveFileTransferTask,
  FileTransferDirection,
  FileTransferLifecycleSnapshot,
  FileTransferManagerSnapshot,
  FileTransferScope,
} from "./fileTransferManager";

export function deriveLifecycleSnapshot(
  snapshot: FileTransferManagerSnapshot,
): FileTransferLifecycleSnapshot {
  const active = snapshot.activeTask;
  return Object.freeze({
    busy: active !== null,
    queuedCount: snapshot.queuedCount,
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

export function isSameLifecycleSnapshot(
  left: FileTransferLifecycleSnapshot,
  right: FileTransferLifecycleSnapshot,
): boolean {
  return (
    left.busy === right.busy &&
    left.queuedCount === right.queuedCount &&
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

export function computeProgressMetrics(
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
    fraction = transferFraction(bytesTransferred, totalBytes);
  }

  const percent = fraction !== null ? Math.max(0, Math.min(100, Math.round(fraction * 100))) : null;
  return { bytesTransferred, totalBytes, fraction, percent };
}

export function buildInitialActiveTask(input: {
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
