import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

export const MAX_SUMMARY_CHARS = 120;

export class PeerThreadDispatchValidationError extends Schema.TaggedError<PeerThreadDispatchValidationError>()(
  "PeerThreadDispatchValidationError",
  {
    field: Schema.String,
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export class PeerThreadDispatchCycleError extends Schema.TaggedError<PeerThreadDispatchCycleError>()(
  "PeerThreadDispatchCycleError",
  {
    sourceThreadId: Schema.String,
    targetThreadId: Schema.String,
    cyclePath: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    if (this.sourceThreadId === this.targetThreadId) {
      return "检测到跨会话循环派单：源会话不能向自身派单。";
    }
    return `检测到跨会话循环派单（${this.cyclePath.join(" → ")}），已拦截以防止死循环。`;
  }
}

export class PeerThreadDispatchDepthExceededError extends Schema.TaggedError<PeerThreadDispatchDepthExceededError>()(
  "PeerThreadDispatchDepthExceededError",
  {
    depth: Schema.Number,
    maxDepth: Schema.Number,
  },
) {
  override get message(): string {
    return `跨会话派单链深度已达上限（当前第 ${this.depth} 层，最大允许 ${this.maxDepth} 层），已拦截以防止死循环。`;
  }
}

export class PeerThreadDispatchConflictError extends Schema.TaggedError<PeerThreadDispatchConflictError>()(
  "PeerThreadDispatchConflictError",
  {
    taskId: Schema.String,
    reason: Schema.Literals(["stop_fenced", "thread_mismatch"]),
  },
) {
  override get message(): string {
    return this.reason === "stop_fenced"
      ? "该跨会话派单任务已被手动停止围栏，请新建任务重新派单。"
      : "复用的任务编号与已有源会话或目标会话不匹配。";
  }
}

export class PeerThreadDispatchStorageError extends Schema.TaggedError<PeerThreadDispatchStorageError>()(
  "PeerThreadDispatchStorageError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `跨会话派单数据读写失败（${this.operation}）。`;
  }
}

export class PeerThreadWakeDeliveryError extends Schema.TaggedError<PeerThreadWakeDeliveryError>()(
  "PeerThreadWakeDeliveryError",
  {
    wakeId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `跨会话唤醒投递失败（${this.wakeId}）。`;
  }
}

export type ActivePeerWaitStatus = "dispatched" | "waiting" | "waking";

export interface ActivePeerWait {
  readonly taskId: string;
  readonly roundId: string;
  readonly sourceThreadId: string;
  readonly sourceTitle: string;
  readonly targetThreadId: string;
  readonly targetTitle: string;
  readonly status: ActivePeerWaitStatus;
  readonly depth: number;
  readonly maxDepth: number;
  readonly summary: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface PeerDispatchWaitsSnapshot {
  readonly waits: ReadonlyArray<ActivePeerWait>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

export type PeerTaskStatus = "active" | "completed" | "unwatched" | "cancelled";
type PeerRoundStatus =
  | "dispatched"
  | "waiting"
  | "waking"
  | "completed"
  | "cancelled"
  | "discarded";
type PeerWakeStatus = "pending" | "delivered" | "cancelled";

interface PeerThreadTaskRecord {
  readonly taskId: string;
  readonly sourceThreadId: string;
  readonly sourceTitle: string;
  readonly targetThreadId: string;
  readonly targetTitle: string;
  readonly status: PeerTaskStatus;
  readonly activeRoundId: string | null;
  readonly roundCount: number;
  readonly depth: number;
  readonly maxDepth: number;
  readonly stopFenced: boolean;
  readonly stopFencedAtMs: number | null;
  readonly stopFenceReason: string | null;
  readonly summary: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

interface PeerThreadRoundRecord {
  readonly roundId: string;
  readonly taskId: string;
  readonly roundIndex: number;
  readonly fingerprint: string | null;
  readonly prompt: string;
  readonly summary: string;
  readonly targetRunId: string | null;
  readonly status: PeerRoundStatus;
  readonly depth: number;
  readonly resultSummary: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly completedAtMs: number | null;
}

export interface PeerThreadWakePayload {
  readonly wakeId: string;
  readonly taskId: string;
  readonly roundId: string;
  readonly sourceThreadId: string;
  readonly sourceTitle: string;
  readonly targetThreadId: string;
  readonly targetTitle: string;
  readonly targetRunId: string | null;
  readonly resultSummary: string;
  readonly depth: number;
  readonly maxDepth: number;
  readonly createdAtMs: number;
}

export interface PeerThreadWakeRecord {
  readonly wakeId: string;
  readonly taskId: string;
  readonly roundId: string;
  readonly sourceThreadId: string;
  readonly targetThreadId: string;
  readonly targetRunId: string | null;
  readonly payload: PeerThreadWakePayload;
  readonly status: PeerWakeStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly deliveredAtMs: number | null;
}

export interface PeerThreadDispatchInput {
  readonly taskId?: string | undefined;
  readonly sourceThreadId: string;
  readonly sourceTitle?: string | undefined;
  readonly targetThreadId: string;
  readonly targetTitle?: string | undefined;
  readonly targetRunId?: string | undefined;
  readonly prompt: string;
  readonly fingerprint?: string | undefined;
  readonly maxDepth?: number | undefined;
}

export interface PeerThreadDispatchResult extends PeerDispatchWaitsSnapshot {
  readonly task: PeerThreadTaskRecord;
  readonly round: PeerThreadRoundRecord;
  readonly deduplicated: boolean;
}

export interface CompletePeerRoundInput {
  readonly taskId: string;
  readonly roundId: string;
  readonly targetRunId?: string | null | undefined;
  readonly resultSummary: string;
  readonly redirected?: boolean | undefined;
}

type CompletePeerRoundRejectionReason =
  | "task_not_found"
  | "task_stop_fenced"
  | "round_not_active"
  | "target_run_mismatch"
  | "redirected";

export interface CompletePeerRoundResult extends PeerDispatchWaitsSnapshot {
  readonly accepted: boolean;
  readonly reason?: CompletePeerRoundRejectionReason | undefined;
  readonly wake?: PeerThreadWakeRecord | undefined;
  readonly delivered: boolean;
}

export interface UnwatchPeerTaskResult extends PeerDispatchWaitsSnapshot {
  readonly removed: boolean;
}

export interface CancelThreadDispatchesResult extends PeerDispatchWaitsSnapshot {
  readonly cancelledTaskIds: ReadonlyArray<string>;
  readonly cancelledCount: number;
}

export interface RecoverPendingWakesResult {
  readonly attempted: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly failed: number;
}

export type PeerThreadWakeDeliverer = (
  payload: PeerThreadWakePayload,
) => Effect.Effect<void, PeerThreadWakeDeliveryError>;

export interface MakePeerThreadDispatchServiceOptions {
  readonly deliverWake?: PeerThreadWakeDeliverer | undefined;
}

const PeerWakePayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    wakeId: Schema.String,
    taskId: Schema.String,
    roundId: Schema.String,
    sourceThreadId: Schema.String,
    sourceTitle: Schema.String,
    targetThreadId: Schema.String,
    targetTitle: Schema.String,
    targetRunId: Schema.NullOr(Schema.String),
    resultSummary: Schema.String,
    depth: Schema.Number,
    maxDepth: Schema.Number,
    createdAtMs: Schema.Number,
  }),
);
export const encodeWakePayloadJson = Schema.encodeSync(PeerWakePayloadSchema);
const decodeWakePayloadJson = Schema.decodeUnknownSync(PeerWakePayloadSchema);

export interface TaskRow {
  readonly task_id: string;
  readonly source_thread_id: string;
  readonly source_title: string;
  readonly target_thread_id: string;
  readonly target_title: string;
  readonly status: PeerTaskStatus;
  readonly active_round_id: string | null;
  readonly round_count: number;
  readonly depth: number;
  readonly max_depth: number;
  readonly stop_fenced: number;
  readonly stop_fenced_at_ms: number | null;
  readonly stop_fence_reason: string | null;
  readonly summary: string;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
}

export interface RoundRow {
  readonly round_id: string;
  readonly task_id: string;
  readonly round_index: number;
  readonly fingerprint: string | null;
  readonly prompt: string;
  readonly summary: string;
  readonly target_run_id: string | null;
  readonly status: PeerRoundStatus;
  readonly depth: number;
  readonly result_summary: string | null;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
  readonly completed_at_ms: number | null;
}

export interface WakeRow {
  readonly wake_id: string;
  readonly task_id: string;
  readonly round_id: string;
  readonly source_thread_id: string;
  readonly target_thread_id: string;
  readonly target_run_id: string | null;
  readonly payload_json: string;
  readonly status: PeerWakeStatus;
  readonly attempts: number;
  readonly last_error: string | null;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
  readonly delivered_at_ms: number | null;
}

export interface ActiveEdgeRow {
  readonly edge_id: string;
  readonly task_id: string;
  readonly round_id: string;
  readonly source_thread_id: string;
  readonly target_thread_id: string;
}

interface ActiveWaitRow {
  readonly task_id: string;
  readonly round_id: string;
  readonly source_thread_id: string;
  readonly source_title: string;
  readonly target_thread_id: string;
  readonly target_title: string;
  readonly round_status: ActivePeerWaitStatus;
  readonly round_depth: number;
  readonly max_depth: number;
  readonly task_summary: string;
  readonly round_summary: string;
  readonly round_created_at_ms: number;
  readonly round_updated_at_ms: number;
  readonly task_updated_at_ms: number;
}

function formatIsoSafe(epochMs: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(epochMs));
}

export function readOptionalTrimmed(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function truncateText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/gu, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  const codePoints = Array.from(normalized);
  let output = "";
  for (const cp of codePoints) {
    if (output.length + cp.length > maxChars - 1) break;
    output += cp;
  }
  return `${output}…`;
}

export function toTaskRecord(row: TaskRow): PeerThreadTaskRecord {
  return {
    taskId: row.task_id,
    sourceThreadId: row.source_thread_id,
    sourceTitle: row.source_title,
    targetThreadId: row.target_thread_id,
    targetTitle: row.target_title,
    status: row.status,
    activeRoundId: row.active_round_id,
    roundCount: row.round_count,
    depth: row.depth,
    maxDepth: row.max_depth,
    stopFenced: row.stop_fenced === 1,
    stopFencedAtMs: row.stop_fenced_at_ms,
    stopFenceReason: row.stop_fence_reason,
    summary: row.summary,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

export function toRoundRecord(row: RoundRow): PeerThreadRoundRecord {
  return {
    roundId: row.round_id,
    taskId: row.task_id,
    roundIndex: row.round_index,
    fingerprint: row.fingerprint,
    prompt: row.prompt,
    summary: row.summary,
    targetRunId: row.target_run_id,
    status: row.status,
    depth: row.depth,
    resultSummary: row.result_summary,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
    completedAtMs: row.completed_at_ms,
  };
}

export function toWakeRecord(row: WakeRow): PeerThreadWakeRecord {
  return {
    wakeId: row.wake_id,
    taskId: row.task_id,
    roundId: row.round_id,
    sourceThreadId: row.source_thread_id,
    targetThreadId: row.target_thread_id,
    targetRunId: row.target_run_id,
    payload: decodeWakePayloadJson(row.payload_json),
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
    deliveredAtMs: row.delivered_at_ms,
  };
}

function toActiveWait(row: ActiveWaitRow): ActivePeerWait {
  const summary = truncateText(row.task_summary || row.round_summary, MAX_SUMMARY_CHARS);
  return {
    taskId: row.task_id,
    roundId: row.round_id,
    sourceThreadId: row.source_thread_id,
    sourceTitle: row.source_title,
    targetThreadId: row.target_thread_id,
    targetTitle: row.target_title,
    status: row.round_status,
    depth: row.round_depth,
    maxDepth: row.max_depth,
    summary,
    createdAtMs: row.round_created_at_ms,
    updatedAtMs: Math.max(row.round_updated_at_ms, row.task_updated_at_ms),
  };
}

export function mapSqlError(operation: string) {
  return (cause: unknown) => new PeerThreadDispatchStorageError({ operation, cause });
}

export function makePeerDispatchState(sql: SqlClient.SqlClient, initialUpdatedAtMs: number) {
  const listeners = new Set<(snapshot: PeerDispatchWaitsSnapshot) => void>();
  let lastUpdatedAtMs = initialUpdatedAtMs;

  const recordUpdate = (nowMs: number) => {
    lastUpdatedAtMs = nowMs;
  };

  const notifyListeners = (snapshot: PeerDispatchWaitsSnapshot) => {
    if (listeners.size === 0) return;
    for (const listener of Array.from(listeners)) {
      try {
        listener(snapshot);
      } catch {
        // Subscriber failures must never affect peer dispatch transitions.
      }
    }
  };

  // Internal DB queries run inside service spans; keeping them untraced avoids noisy per-query spans.
  const queryActiveWaitsSnapshot = Effect.fnUntraced(function* (nowMs: number) {
    const rows = yield* sql<ActiveWaitRow>`
      SELECT
        t.task_id,
        r.round_id,
        t.source_thread_id,
        t.source_title,
        t.target_thread_id,
        t.target_title,
        r.status AS round_status,
        r.depth AS round_depth,
        t.max_depth,
        t.summary AS task_summary,
        r.summary AS round_summary,
        r.created_at_ms AS round_created_at_ms,
        r.updated_at_ms AS round_updated_at_ms,
        t.updated_at_ms AS task_updated_at_ms
      FROM peer_thread_tasks t
      INNER JOIN peer_thread_task_rounds r ON r.round_id = t.active_round_id
      WHERE t.stop_fenced = 0
        AND t.active_round_id IS NOT NULL
        AND r.status IN ('dispatched', 'waiting', 'waking')
      ORDER BY t.updated_at_ms DESC, r.created_at_ms DESC
    `.pipe(Effect.mapError(mapSqlError("queryActiveWaits")));
    const waits = rows.map(toActiveWait);
    const latestWaitUpdateMs = waits.reduce(
      (maxMs, wait) => Math.max(maxMs, wait.updatedAtMs),
      lastUpdatedAtMs,
    );
    const effectiveUpdatedAtMs = Math.max(latestWaitUpdateMs, nowMs);
    return {
      waits,
      serverNowMs: nowMs,
      updatedAt: formatIsoSafe(effectiveUpdatedAtMs),
    } satisfies PeerDispatchWaitsSnapshot;
  });

  const subscribe = (listener: (snapshot: PeerDispatchWaitsSnapshot) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { notifyListeners, queryActiveWaitsSnapshot, recordUpdate, subscribe };
}
