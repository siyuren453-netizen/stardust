import { parseHeavyLoadQueueSnapshot, type HeavyLoadQueueSnapshot } from "./customStreams.ts";
import { isCustomApiRecord, parseCustomEventJson } from "./httpPayload.ts";

export const HEAVY_LOAD_QUEUE_API_PATH = "/api/custom/load-queue";
export const HEAVY_LOAD_QUEUE_EVENTS_PATH = `${HEAVY_LOAD_QUEUE_API_PATH}/events`;

export function heavyLoadQueuePath(action: "status" | "config" | "prioritize" | "cancel"): string {
  return `${HEAVY_LOAD_QUEUE_API_PATH}/${action}`;
}

export function buildQueueConfigPatch(input: {
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
}) {
  return {
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.maxConcurrent !== undefined ? { maxConcurrent: input.maxConcurrent } : {}),
  };
}

export function buildQueueEntrySelector(input: {
  readonly queueId?: string | undefined;
  readonly threadId?: string | undefined;
}) {
  return {
    ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
    ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
  };
}

export function parseHeavyLoadQueueResult(payload: unknown) {
  if (!isCustomApiRecord(payload)) return null;
  const snapshot = parseHeavyLoadQueueSnapshot(payload);
  if (!snapshot) return null;
  return {
    snapshot,
    found: payload.found === true,
    cancelled: payload.cancelled === true,
    cancelledCount: typeof payload.cancelledCount === "number" ? payload.cancelledCount : 0,
  };
}

export function parseHeavyLoadQueueFrame(
  event: string,
  data: string,
): HeavyLoadQueueSnapshot | null {
  if (event !== "snapshot" && event !== "message" && event !== "") return null;
  return parseCustomEventJson(data, parseHeavyLoadQueueSnapshot);
}

export function findQueuedEntryForThread(
  snapshot: HeavyLoadQueueSnapshot | null | undefined,
  threadId: string | null | undefined,
) {
  if (!snapshot || !threadId) return null;
  return snapshot.queued.find((entry) => entry.threadId === threadId) ?? null;
}

export function formatQueueElapsedSeconds(enqueuedAtMs: number, nowMs: number): string {
  const totalSeconds =
    Number.isFinite(enqueuedAtMs) && enqueuedAtMs > 0
      ? Math.max(0, Math.floor((nowMs - enqueuedAtMs) / 1_000))
      : 0;
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
