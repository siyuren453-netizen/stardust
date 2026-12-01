// @effect-diagnostics nodeBuiltinImport:off - Peer thread dispatch IDs use Node crypto UUID generation.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, ThreadId, type OrchestrationV2Run } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

export const MAX_CHAIN_DEPTH = 5;
const MAX_SUMMARY_CHARS = 120;
const MAX_RESULT_SUMMARY_CHARS = 4_000;
const MAX_ERROR_CHARS = 500;
const peerTerminalMessages: Partial<Record<OrchestrationV2Run["status"], string>> = {
  completed: "目标会话已完成。",
  failed: "目标会话执行失败。",
  cancelled: "目标会话已取消。",
  interrupted: "目标会话已中断。",
  rolled_back: "目标会话已回退。",
};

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

type ActivePeerWaitStatus = "dispatched" | "waiting" | "waking";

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

interface PeerDispatchWaitsSnapshot {
  readonly waits: ReadonlyArray<ActivePeerWait>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

type PeerTaskStatus = "active" | "completed" | "unwatched" | "cancelled";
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

interface PeerThreadWakeRecord {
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

interface PeerThreadDispatchInput {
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

interface PeerThreadDispatchResult extends PeerDispatchWaitsSnapshot {
  readonly task: PeerThreadTaskRecord;
  readonly round: PeerThreadRoundRecord;
  readonly deduplicated: boolean;
}

interface CompletePeerRoundInput {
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

interface CompletePeerRoundResult extends PeerDispatchWaitsSnapshot {
  readonly accepted: boolean;
  readonly reason?: CompletePeerRoundRejectionReason | undefined;
  readonly wake?: PeerThreadWakeRecord | undefined;
  readonly delivered: boolean;
}

interface UnwatchPeerTaskResult extends PeerDispatchWaitsSnapshot {
  readonly removed: boolean;
}

interface CancelThreadDispatchesResult extends PeerDispatchWaitsSnapshot {
  readonly cancelledTaskIds: ReadonlyArray<string>;
  readonly cancelledCount: number;
}

interface RecoverPendingWakesResult {
  readonly attempted: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly failed: number;
}

type PeerThreadWakeDeliverer = (
  payload: PeerThreadWakePayload,
) => Effect.Effect<void, PeerThreadWakeDeliveryError>;

interface MakePeerThreadDispatchServiceOptions {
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
const encodeWakePayloadJson = Schema.encodeSync(PeerWakePayloadSchema);
const decodeWakePayloadJson = Schema.decodeUnknownSync(PeerWakePayloadSchema);

interface TaskRow {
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

interface RoundRow {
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

interface WakeRow {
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

interface ActiveEdgeRow {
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

export class PeerThreadDispatchService extends Context.Service<
  PeerThreadDispatchService,
  {
    readonly listActiveWaits: Effect.Effect<
      PeerDispatchWaitsSnapshot,
      PeerThreadDispatchStorageError
    >;
    readonly dispatch: (
      input: PeerThreadDispatchInput,
    ) => Effect.Effect<
      PeerThreadDispatchResult,
      | PeerThreadDispatchValidationError
      | PeerThreadDispatchCycleError
      | PeerThreadDispatchDepthExceededError
      | PeerThreadDispatchConflictError
      | PeerThreadDispatchStorageError
    >;
    readonly completeRound: (
      input: CompletePeerRoundInput,
    ) => Effect.Effect<CompletePeerRoundResult, PeerThreadDispatchStorageError>;
    readonly hasActiveWait: (
      threadId: string,
    ) => Effect.Effect<boolean, PeerThreadDispatchStorageError>;
    readonly completeTargetRun: (input: {
      readonly threadId: ThreadId;
      readonly runIds: ReadonlyArray<string>;
      readonly resultSummary: string;
    }) => Effect.Effect<void, PeerThreadDispatchStorageError>;
    readonly recoverPendingWakes: Effect.Effect<
      RecoverPendingWakesResult,
      PeerThreadDispatchStorageError
    >;
    readonly unwatch: (
      taskId: string,
    ) => Effect.Effect<UnwatchPeerTaskResult, PeerThreadDispatchStorageError>;
    readonly cancelAllForThread: (
      threadId: string,
      reason?: string,
    ) => Effect.Effect<CancelThreadDispatchesResult, PeerThreadDispatchStorageError>;
    readonly registerWakeDeliverer: (
      deliverer: PeerThreadWakeDeliverer | null,
    ) => Effect.Effect<void>;
    readonly subscribe: (listener: (snapshot: PeerDispatchWaitsSnapshot) => void) => () => void;
  }
>()("t3/custom/peerThreadDispatchService") {}

function formatIsoSafe(epochMs: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(epochMs));
}

function readOptionalTrimmed(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function truncateText(text: string, maxChars: number): string {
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

function toTaskRecord(row: TaskRow): PeerThreadTaskRecord {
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

function toRoundRecord(row: RoundRow): PeerThreadRoundRecord {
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

function toWakeRecord(row: WakeRow): PeerThreadWakeRecord {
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

function findDirectedPath(
  edges: ReadonlyArray<ActiveEdgeRow>,
  startThreadId: string,
  goalThreadId: string,
): ReadonlyArray<string> | null {
  const outgoing = new Map<string, Array<string>>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source_thread_id);
    if (list === undefined) {
      outgoing.set(edge.source_thread_id, [edge.target_thread_id]);
    } else {
      list.push(edge.target_thread_id);
    }
  }
  const visited = new Set<string>([startThreadId]);
  const parent = new Map<string, string>();
  const queue: Array<string> = [startThreadId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const neighbors = outgoing.get(current);
    if (neighbors === undefined) continue;
    for (const next of neighbors) {
      if (next === goalThreadId) {
        const path: Array<string> = [goalThreadId];
        let cursor: string | undefined = current;
        while (cursor !== undefined) {
          path.push(cursor);
          cursor = parent.get(cursor);
        }
        path.reverse();
        return path;
      }
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  return null;
}

function computeLongestPathLength(
  adjacency: ReadonlyMap<string, ReadonlyArray<string>>,
  startNode: string,
): number {
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const dfs = (node: string): number => {
    const cached = memo.get(node);
    if (cached !== undefined) return cached;
    if (visiting.has(node)) return 0;
    visiting.add(node);
    let best = 0;
    for (const next of adjacency.get(node) ?? []) {
      const candidate = 1 + dfs(next);
      if (candidate > best) best = candidate;
    }
    visiting.delete(node);
    memo.set(node, best);
    return best;
  };
  return dfs(startNode);
}

function computeChainDepths(
  edges: ReadonlyArray<ActiveEdgeRow>,
  sourceThreadId: string,
  targetThreadId: string,
): { readonly roundDepth: number; readonly totalChainDepth: number } {
  const incoming = new Map<string, Array<string>>();
  const outgoing = new Map<string, Array<string>>();
  for (const edge of edges) {
    const inList = incoming.get(edge.target_thread_id);
    if (inList === undefined) {
      incoming.set(edge.target_thread_id, [edge.source_thread_id]);
    } else {
      inList.push(edge.source_thread_id);
    }
    const outList = outgoing.get(edge.source_thread_id);
    if (outList === undefined) {
      outgoing.set(edge.source_thread_id, [edge.target_thread_id]);
    } else {
      outList.push(edge.target_thread_id);
    }
  }
  const upstreamDepth = computeLongestPathLength(incoming, sourceThreadId);
  const downstreamDepth = computeLongestPathLength(outgoing, targetThreadId);
  return {
    roundDepth: upstreamDepth + 1,
    totalChainDepth: upstreamDepth + 1 + downstreamDepth,
  };
}

function mapSqlError(operation: string) {
  return (cause: unknown) => new PeerThreadDispatchStorageError({ operation, cause });
}

function formatPeerWakeMessage(payload: PeerThreadWakePayload): string {
  const peerLabel = payload.targetTitle || payload.targetThreadId;
  return [
    `[跨会话协作回执] 会话「${peerLabel}」已完成任务 ${payload.taskId}（第 ${payload.depth} 层）。`,
    `结果摘要：${payload.resultSummary}`,
  ].join("\n");
}

export const makePeerThreadDispatchService = Effect.fn("PeerThreadDispatchService.make")(function* (
  options?: MakePeerThreadDispatchServiceOptions,
): Effect.fn.Return<PeerThreadDispatchService["Service"], never, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const writeGate = yield* Semaphore.make(1);
  const listeners = new Set<(snapshot: PeerDispatchWaitsSnapshot) => void>();
  const inflightWakeIds = new Set<string>();
  let wakeDeliverer: PeerThreadWakeDeliverer | null = options?.deliverWake ?? null;
  let lastUpdatedAtMs = yield* Clock.currentTimeMillis;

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

  const deliverSingleWake = Effect.fn("PeerThreadDispatchService.deliverSingleWake")(function* (
    wakeId: string,
  ): Effect.fn.Return<
    {
      readonly outcome: "delivered" | "cancelled" | "failed" | "skipped";
      readonly wake?: PeerThreadWakeRecord | undefined;
    },
    PeerThreadDispatchStorageError
  > {
    const claim = yield* writeGate.withPermits(1)(
      Effect.gen(function* () {
        if (inflightWakeIds.has(wakeId)) {
          return { action: "skip" as const };
        }
        const nowMs = yield* Clock.currentTimeMillis;
        const rows = yield* sql<
          WakeRow & {
            readonly task_stop_fenced: number;
            readonly task_status: PeerTaskStatus;
          }
        >`
          SELECT
            w.*,
            t.stop_fenced AS task_stop_fenced,
            t.status AS task_status
          FROM peer_thread_task_wakes w
          INNER JOIN peer_thread_tasks t ON t.task_id = w.task_id
          WHERE w.wake_id = ${wakeId}
          LIMIT 1
        `.pipe(Effect.mapError(mapSqlError("loadPendingWake")));
        const row = rows[0];
        if (row === undefined || row.status !== "pending") {
          return { action: "skip" as const };
        }
        if (
          row.task_stop_fenced === 1 ||
          row.task_status === "unwatched" ||
          row.task_status === "cancelled"
        ) {
          yield* sql`
            UPDATE peer_thread_task_wakes
            SET status = 'cancelled', updated_at_ms = ${nowMs}
            WHERE wake_id = ${wakeId} AND status = 'pending'
          `.pipe(Effect.mapError(mapSqlError("cancelFencedWake")));
          lastUpdatedAtMs = nowMs;
          const snapshot = yield* queryActiveWaitsSnapshot(nowMs);
          return { action: "cancelled" as const, snapshot };
        }
        const deliverer = wakeDeliverer;
        if (deliverer === null) {
          return { action: "no_deliverer" as const, wake: toWakeRecord(row) };
        }
        inflightWakeIds.add(wakeId);
        return { action: "deliver" as const, deliverer, wake: toWakeRecord(row) };
      }),
    );

    if (claim.action === "skip") {
      return { outcome: "skipped" };
    }
    if (claim.action === "cancelled") {
      notifyListeners(claim.snapshot);
      return { outcome: "cancelled" };
    }
    if (claim.action === "no_deliverer") {
      return { outcome: "skipped", wake: claim.wake };
    }

    return yield* Effect.gen(function* () {
      const deliveryExit = yield* Effect.exit(claim.deliverer(claim.wake.payload));
      const nowMs = yield* Clock.currentTimeMillis;
      if (deliveryExit._tag === "Success") {
        const finalized = yield* writeGate.withPermits(1)(
          sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  UPDATE peer_thread_task_wakes
                  SET status = 'delivered',
                      attempts = attempts + 1,
                      last_error = NULL,
                      delivered_at_ms = ${nowMs},
                      updated_at_ms = ${nowMs}
                  WHERE wake_id = ${wakeId} AND status = 'pending'
                `;
                yield* sql`
                  UPDATE peer_thread_task_rounds
                  SET status = 'completed',
                      completed_at_ms = ${nowMs},
                      updated_at_ms = ${nowMs}
                  WHERE round_id = ${claim.wake.roundId} AND status = 'waking'
                `;
                yield* sql`
                  UPDATE peer_thread_tasks
                  SET active_round_id = CASE
                        WHEN active_round_id = ${claim.wake.roundId} THEN NULL
                        ELSE active_round_id
                      END,
                      status = CASE
                        WHEN stop_fenced = 0 AND active_round_id = ${claim.wake.roundId} THEN 'completed'
                        ELSE status
                      END,
                      updated_at_ms = ${nowMs}
                  WHERE task_id = ${claim.wake.taskId}
                `;
                yield* sql`
                  UPDATE peer_thread_causal_edges
                  SET active = 0, closed_at_ms = ${nowMs}
                  WHERE round_id = ${claim.wake.roundId} AND active = 1
                `;
                const [updatedWakeRow] = yield* sql<WakeRow>`
                  SELECT * FROM peer_thread_task_wakes WHERE wake_id = ${wakeId} LIMIT 1
                `;
                lastUpdatedAtMs = nowMs;
                const snapshot = yield* queryActiveWaitsSnapshot(nowMs);
                return {
                  snapshot,
                  wake: updatedWakeRow === undefined ? claim.wake : toWakeRecord(updatedWakeRow),
                };
              }),
            )
            .pipe(Effect.mapError(mapSqlError("markWakeDelivered"))),
        );
        notifyListeners(finalized.snapshot);
        return { outcome: "delivered" as const, wake: finalized.wake };
      }

      const errorText = truncateText(String(deliveryExit.cause), MAX_ERROR_CHARS);
      const updatedWake = yield* writeGate.withPermits(1)(
        Effect.gen(function* () {
          yield* sql`
            UPDATE peer_thread_task_wakes
            SET attempts = attempts + 1,
                last_error = ${errorText},
                updated_at_ms = ${nowMs}
            WHERE wake_id = ${wakeId} AND status = 'pending'
          `.pipe(Effect.mapError(mapSqlError("recordWakeFailure")));
          const [row] = yield* sql<WakeRow>`
            SELECT * FROM peer_thread_task_wakes WHERE wake_id = ${wakeId} LIMIT 1
          `.pipe(Effect.mapError(mapSqlError("reloadFailedWake")));
          return row === undefined ? claim.wake : toWakeRecord(row);
        }),
      );
      return { outcome: "failed" as const, wake: updatedWake };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          inflightWakeIds.delete(wakeId);
        }),
      ),
    );
  });

  const deliverWakeWithBackoff = Effect.fn("PeerThreadDispatchService.deliverWakeWithBackoff")(
    function* (wakeId: string) {
      let result = yield* deliverSingleWake(wakeId);
      for (const delay of [250, 1_000, 4_000]) {
        if (result.outcome !== "failed") break;
        yield* Effect.sleep(delay);
        result = yield* deliverSingleWake(wakeId);
      }
      return result;
    },
  );

  const listActiveWaits = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* queryActiveWaitsSnapshot(nowMs);
  }).pipe(Effect.withSpan("PeerThreadDispatchService.listActiveWaits"));

  const dispatch = Effect.fn("PeerThreadDispatchService.dispatch")(function* (
    input: PeerThreadDispatchInput,
  ): Effect.fn.Return<
    PeerThreadDispatchResult,
    | PeerThreadDispatchValidationError
    | PeerThreadDispatchCycleError
    | PeerThreadDispatchDepthExceededError
    | PeerThreadDispatchConflictError
    | PeerThreadDispatchStorageError
  > {
    const sourceThreadId = readOptionalTrimmed(input.sourceThreadId);
    if (sourceThreadId === undefined) {
      return yield* new PeerThreadDispatchValidationError({
        field: "sourceThreadId",
        reason: "缺少有效的源会话编号（sourceThreadId）。",
      });
    }
    const targetThreadId = readOptionalTrimmed(input.targetThreadId);
    if (targetThreadId === undefined) {
      return yield* new PeerThreadDispatchValidationError({
        field: "targetThreadId",
        reason: "缺少有效的目标会话编号（targetThreadId）。",
      });
    }
    const prompt = readOptionalTrimmed(input.prompt);
    if (prompt === undefined) {
      return yield* new PeerThreadDispatchValidationError({
        field: "prompt",
        reason: "派单内容（prompt）不能为空。",
      });
    }
    if (
      input.maxDepth !== undefined &&
      (typeof input.maxDepth !== "number" ||
        !Number.isInteger(input.maxDepth) ||
        input.maxDepth < 1)
    ) {
      return yield* new PeerThreadDispatchValidationError({
        field: "maxDepth",
        reason: `最大链深度（maxDepth）必须为 1～${MAX_CHAIN_DEPTH} 的正整数。`,
      });
    }

    const requestedTaskId = readOptionalTrimmed(input.taskId);
    const fingerprint = readOptionalTrimmed(input.fingerprint) ?? null;
    const targetRunId = readOptionalTrimmed(input.targetRunId) ?? null;
    const requestedSourceTitle = readOptionalTrimmed(input.sourceTitle);
    const requestedTargetTitle = readOptionalTrimmed(input.targetTitle);

    const reserved = yield* writeGate.withPermits(1)(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const taskId = requestedTaskId ?? `ptask_${NodeCrypto.randomUUID()}`;
            const [existingTask] = yield* sql<TaskRow>`
              SELECT * FROM peer_thread_tasks WHERE task_id = ${taskId} LIMIT 1
            `;

            if (existingTask !== undefined) {
              if (
                existingTask.source_thread_id !== sourceThreadId ||
                existingTask.target_thread_id !== targetThreadId
              ) {
                return yield* new PeerThreadDispatchConflictError({
                  taskId,
                  reason: "thread_mismatch",
                });
              }
              if (fingerprint !== null) {
                const [existingRound] = yield* sql<RoundRow>`
                  SELECT * FROM peer_thread_task_rounds
                  WHERE task_id = ${taskId} AND fingerprint = ${fingerprint}
                  LIMIT 1
                `;
                if (existingRound !== undefined) {
                  const snapshot = yield* queryActiveWaitsSnapshot(nowMs);
                  return {
                    task: toTaskRecord(existingTask),
                    round: toRoundRecord(existingRound),
                    deduplicated: true,
                    snapshot,
                  };
                }
              }
              if (existingTask.stop_fenced === 1) {
                return yield* new PeerThreadDispatchConflictError({
                  taskId,
                  reason: "stop_fenced",
                });
              }
            }

            if (sourceThreadId === targetThreadId) {
              return yield* new PeerThreadDispatchCycleError({
                sourceThreadId,
                targetThreadId,
                cyclePath: [sourceThreadId, targetThreadId],
              });
            }

            const effectiveMaxDepth = Math.max(
              1,
              Math.min(
                MAX_CHAIN_DEPTH,
                existingTask?.max_depth ?? MAX_CHAIN_DEPTH,
                input.maxDepth ?? MAX_CHAIN_DEPTH,
              ),
            );

            // Exclude edges owned by this taskId so reusing a task replaces only its own active edge.
            const otherActiveEdges = yield* sql<ActiveEdgeRow>`
              SELECT edge_id, task_id, round_id, source_thread_id, target_thread_id
              FROM peer_thread_causal_edges
              WHERE active = 1 AND task_id != ${taskId}
            `;

            const reversePath = findDirectedPath(otherActiveEdges, targetThreadId, sourceThreadId);
            if (reversePath !== null) {
              return yield* new PeerThreadDispatchCycleError({
                sourceThreadId,
                targetThreadId,
                cyclePath: [sourceThreadId, ...reversePath],
              });
            }

            const { roundDepth, totalChainDepth } = computeChainDepths(
              otherActiveEdges,
              sourceThreadId,
              targetThreadId,
            );
            if (totalChainDepth > effectiveMaxDepth) {
              return yield* new PeerThreadDispatchDepthExceededError({
                depth: totalChainDepth,
                maxDepth: effectiveMaxDepth,
              });
            }

            const roundId = `pround_${NodeCrypto.randomUUID()}`;
            const edgeId = `pedge_${NodeCrypto.randomUUID()}`;
            const roundIndex = (existingTask?.round_count ?? 0) + 1;
            const roundStatus: ActivePeerWaitStatus =
              targetRunId !== null ? "waiting" : "dispatched";
            const summary = truncateText(prompt, MAX_SUMMARY_CHARS);
            const sourceTitle =
              requestedSourceTitle ?? existingTask?.source_title ?? sourceThreadId;
            const targetTitle =
              requestedTargetTitle ?? existingTask?.target_title ?? targetThreadId;

            if (existingTask === undefined) {
              yield* sql`
                INSERT INTO peer_thread_tasks (
                  task_id, source_thread_id, source_title, target_thread_id, target_title,
                  status, active_round_id, round_count, depth, max_depth,
                  stop_fenced, stop_fenced_at_ms, stop_fence_reason, summary,
                  created_at_ms, updated_at_ms
                ) VALUES (
                  ${taskId}, ${sourceThreadId}, ${sourceTitle}, ${targetThreadId}, ${targetTitle},
                  'active', ${roundId}, ${roundIndex}, ${roundDepth}, ${effectiveMaxDepth},
                  0, NULL, NULL, ${summary},
                  ${nowMs}, ${nowMs}
                )
              `;
            } else {
              // Supersede any unfinished prior round on this task so late receipts are fenced out.
              if (existingTask.active_round_id !== null) {
                yield* sql`
                  UPDATE peer_thread_task_rounds
                  SET status = 'discarded', updated_at_ms = ${nowMs}
                  WHERE task_id = ${taskId} AND status IN ('dispatched', 'waiting', 'waking')
                `;
                yield* sql`
                  UPDATE peer_thread_task_wakes
                  SET status = 'cancelled', updated_at_ms = ${nowMs}
                  WHERE task_id = ${taskId} AND status = 'pending'
                `;
                yield* sql`
                  UPDATE peer_thread_causal_edges
                  SET active = 0, closed_at_ms = ${nowMs}
                  WHERE task_id = ${taskId} AND active = 1
                `;
              }
              yield* sql`
                UPDATE peer_thread_tasks
                SET source_title = ${sourceTitle},
                    target_title = ${targetTitle},
                    status = 'active',
                    active_round_id = ${roundId},
                    round_count = ${roundIndex},
                    depth = ${roundDepth},
                    max_depth = ${effectiveMaxDepth},
                    summary = ${summary},
                    updated_at_ms = ${nowMs}
                WHERE task_id = ${taskId}
              `;
            }

            yield* sql`
              INSERT INTO peer_thread_task_rounds (
                round_id, task_id, round_index, fingerprint, prompt, summary,
                target_run_id, status, depth, result_summary,
                created_at_ms, updated_at_ms, completed_at_ms
              ) VALUES (
                ${roundId}, ${taskId}, ${roundIndex}, ${fingerprint}, ${prompt}, ${summary},
                ${targetRunId}, ${roundStatus}, ${roundDepth}, NULL,
                ${nowMs}, ${nowMs}, NULL
              )
            `;

            yield* sql`
              INSERT INTO peer_thread_causal_edges (
                edge_id, task_id, round_id, source_thread_id, target_thread_id,
                depth, active, created_at_ms, closed_at_ms
              ) VALUES (
                ${edgeId}, ${taskId}, ${roundId}, ${sourceThreadId}, ${targetThreadId},
                ${roundDepth}, 1, ${nowMs}, NULL
              )
            `;

            const [savedTask] = yield* sql<TaskRow>`
              SELECT * FROM peer_thread_tasks WHERE task_id = ${taskId} LIMIT 1
            `;
            const [savedRound] = yield* sql<RoundRow>`
              SELECT * FROM peer_thread_task_rounds WHERE round_id = ${roundId} LIMIT 1
            `;
            if (savedTask === undefined || savedRound === undefined) {
              return yield* new PeerThreadDispatchStorageError({
                operation: "dispatchReload",
                cause: new Error("Failed to read back reserved peer dispatch task."),
              });
            }
            lastUpdatedAtMs = nowMs;
            const snapshot = yield* queryActiveWaitsSnapshot(nowMs);
            return {
              task: toTaskRecord(savedTask),
              round: toRoundRecord(savedRound),
              deduplicated: false,
              snapshot,
            };
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "PeerThreadDispatchCycleError" ||
            error._tag === "PeerThreadDispatchDepthExceededError" ||
            error._tag === "PeerThreadDispatchConflictError" ||
            error._tag === "PeerThreadDispatchStorageError"
              ? error
              : new PeerThreadDispatchStorageError({ operation: "dispatch", cause: error }),
          ),
        ),
    );

    if (!reserved.deduplicated) {
      notifyListeners(reserved.snapshot);
    }

    return {
      task: reserved.task,
      round: reserved.round,
      deduplicated: reserved.deduplicated,
      ...reserved.snapshot,
    };
  });

  const completeRound = Effect.fn("PeerThreadDispatchService.completeRound")(function* (
    input: CompletePeerRoundInput,
  ): Effect.fn.Return<CompletePeerRoundResult, PeerThreadDispatchStorageError> {
    const taskId = readOptionalTrimmed(input.taskId) ?? "";
    const roundId = readOptionalTrimmed(input.roundId) ?? "";
    const incomingTargetRunId = readOptionalTrimmed(input.targetRunId) ?? null;

    const committed = yield* writeGate.withPermits(1)(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const [task] = yield* sql<TaskRow>`
              SELECT * FROM peer_thread_tasks WHERE task_id = ${taskId} LIMIT 1
            `;
            if (task === undefined) {
              return {
                accepted: false as const,
                reason: "task_not_found" as const,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            if (
              task.stop_fenced === 1 ||
              task.status === "unwatched" ||
              task.status === "cancelled"
            ) {
              return {
                accepted: false as const,
                reason: "task_stop_fenced" as const,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            if (input.redirected === true) {
              return {
                accepted: false as const,
                reason: "redirected" as const,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            const [round] = yield* sql<RoundRow>`
              SELECT * FROM peer_thread_task_rounds
              WHERE task_id = ${taskId} AND round_id = ${roundId}
              LIMIT 1
            `;
            if (
              round === undefined ||
              task.active_round_id !== roundId ||
              (round.status !== "dispatched" && round.status !== "waiting")
            ) {
              return {
                accepted: false as const,
                reason: "round_not_active" as const,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            if (round.target_run_id !== null && round.target_run_id !== incomingTargetRunId) {
              return {
                accepted: false as const,
                reason: "target_run_mismatch" as const,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }

            const resolvedTargetRunId = round.target_run_id ?? incomingTargetRunId;
            const frozenResultSummary = truncateText(input.resultSummary, MAX_RESULT_SUMMARY_CHARS);
            const waitSummary =
              truncateText(input.resultSummary, MAX_SUMMARY_CHARS) || round.summary;
            const wakeId = `pwake_${NodeCrypto.randomUUID()}`;
            const payload: PeerThreadWakePayload = {
              wakeId,
              taskId: task.task_id,
              roundId: round.round_id,
              sourceThreadId: task.source_thread_id,
              sourceTitle: task.source_title,
              targetThreadId: task.target_thread_id,
              targetTitle: task.target_title,
              targetRunId: resolvedTargetRunId,
              resultSummary: frozenResultSummary,
              depth: round.depth,
              maxDepth: task.max_depth,
              createdAtMs: nowMs,
            };
            const payloadJson = encodeWakePayloadJson(payload);

            yield* sql`
              INSERT INTO peer_thread_task_wakes (
                wake_id, task_id, round_id, source_thread_id, target_thread_id,
                target_run_id, payload_json, status, attempts, last_error,
                created_at_ms, updated_at_ms, delivered_at_ms
              ) VALUES (
                ${wakeId}, ${task.task_id}, ${round.round_id},
                ${task.source_thread_id}, ${task.target_thread_id},
                ${resolvedTargetRunId}, ${payloadJson}, 'pending', 0, NULL,
                ${nowMs}, ${nowMs}, NULL
              )
            `;
            yield* sql`
              UPDATE peer_thread_task_rounds
              SET status = 'waking',
                  target_run_id = ${resolvedTargetRunId},
                  result_summary = ${frozenResultSummary},
                  updated_at_ms = ${nowMs}
              WHERE round_id = ${round.round_id}
            `;
            yield* sql`
              UPDATE peer_thread_tasks
              SET summary = ${waitSummary},
                  updated_at_ms = ${nowMs}
              WHERE task_id = ${task.task_id}
            `;

            const [wakeRow] = yield* sql<WakeRow>`
              SELECT * FROM peer_thread_task_wakes WHERE wake_id = ${wakeId} LIMIT 1
            `;
            lastUpdatedAtMs = nowMs;
            const snapshot = yield* queryActiveWaitsSnapshot(nowMs);
            return {
              accepted: true as const,
              wake:
                wakeRow === undefined
                  ? {
                      wakeId,
                      taskId: task.task_id,
                      roundId: round.round_id,
                      sourceThreadId: task.source_thread_id,
                      targetThreadId: task.target_thread_id,
                      targetRunId: resolvedTargetRunId,
                      payload,
                      status: "pending" as const,
                      attempts: 0,
                      lastError: null,
                      createdAtMs: nowMs,
                      updatedAtMs: nowMs,
                      deliveredAtMs: null,
                    }
                  : toWakeRecord(wakeRow),
              snapshot,
            };
          }),
        )
        .pipe(Effect.mapError(mapSqlError("completeRound"))),
    );

    if (!committed.accepted) {
      return {
        accepted: false,
        reason: committed.reason,
        delivered: false,
        ...committed.snapshot,
      };
    }

    notifyListeners(committed.snapshot);
    const delivery = yield* deliverWakeWithBackoff(committed.wake.wakeId);
    const nowMs = yield* Clock.currentTimeMillis;
    const latestSnapshot = yield* queryActiveWaitsSnapshot(nowMs);
    return {
      accepted: true,
      wake: delivery.wake ?? committed.wake,
      delivered: delivery.outcome === "delivered",
      ...latestSnapshot,
    };
  });

  const hasActiveWait = Effect.fn("PeerThreadDispatchService.hasActiveWait")(function* (
    threadId: string,
  ) {
    const rows = yield* sql`
      SELECT 1 FROM peer_thread_tasks
      WHERE (source_thread_id = ${threadId} OR target_thread_id = ${threadId})
        AND active_round_id IS NOT NULL AND stop_fenced = 0
      LIMIT 1
    `.pipe(Effect.mapError(mapSqlError("hasActiveWait")));
    return rows.length > 0;
  });

  const completeTargetRun = Effect.fn("PeerThreadDispatchService.completeTargetRun")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly runIds: ReadonlyArray<string>;
      readonly resultSummary: string;
    }) {
      if (input.runIds.length === 0) return;
      const rows = yield* sql<Pick<RoundRow, "task_id" | "round_id" | "target_run_id">>`
      SELECT r.task_id, r.round_id, r.target_run_id
      FROM peer_thread_task_rounds r
      INNER JOIN peer_thread_tasks t ON t.active_round_id = r.round_id
      WHERE t.target_thread_id = ${input.threadId} AND t.stop_fenced = 0
        AND r.status IN ('dispatched', 'waiting')
        AND r.target_run_id IN ${sql.in(input.runIds)}
    `.pipe(Effect.mapError(mapSqlError("completeTargetRun")));
      yield* Effect.forEach(
        rows,
        (row) =>
          completeRound({
            taskId: row.task_id,
            roundId: row.round_id,
            targetRunId: row.target_run_id,
            resultSummary: input.resultSummary,
          }),
        { discard: true },
      );
    },
  );

  const recoverPendingWakes = Effect.gen(function* () {
    const pendingRows = yield* sql<{ readonly wake_id: string }>`
      SELECT wake_id FROM peer_thread_task_wakes
      WHERE status = 'pending'
      ORDER BY created_at_ms ASC
    `.pipe(Effect.mapError(mapSqlError("listPendingWakes")));

    let delivered = 0;
    let cancelled = 0;
    let failed = 0;
    for (const row of pendingRows) {
      const result = yield* deliverSingleWake(row.wake_id);
      if (result.outcome === "delivered") delivered += 1;
      else if (result.outcome === "cancelled") cancelled += 1;
      else if (result.outcome === "failed") failed += 1;
    }
    return {
      attempted: pendingRows.length,
      delivered,
      cancelled,
      failed,
    } satisfies RecoverPendingWakesResult;
  }).pipe(Effect.withSpan("PeerThreadDispatchService.recoverPendingWakes"));

  const unwatch = Effect.fn("PeerThreadDispatchService.unwatch")(function* (
    rawTaskId: string,
  ): Effect.fn.Return<UnwatchPeerTaskResult, PeerThreadDispatchStorageError> {
    const taskId = readOptionalTrimmed(rawTaskId) ?? "";
    const result = yield* writeGate.withPermits(1)(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const [task] = yield* sql<TaskRow>`
              SELECT * FROM peer_thread_tasks WHERE task_id = ${taskId} LIMIT 1
            `;
            if (task === undefined) {
              return {
                removed: false,
                changed: false,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            const activeRounds = yield* sql<{ readonly round_id: string }>`
              SELECT round_id FROM peer_thread_task_rounds
              WHERE task_id = ${taskId} AND status IN ('dispatched', 'waiting', 'waking')
            `;
            const pendingWakes = yield* sql<{ readonly wake_id: string }>`
              SELECT wake_id FROM peer_thread_task_wakes
              WHERE task_id = ${taskId} AND status = 'pending'
            `;
            const wasActive =
              (task.stop_fenced === 0 && task.active_round_id !== null) ||
              activeRounds.length > 0 ||
              pendingWakes.length > 0;

            if (task.stop_fenced === 1 && !wasActive) {
              return {
                removed: false,
                changed: false,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }

            yield* sql`
              UPDATE peer_thread_tasks
              SET stop_fenced = 1,
                  stop_fenced_at_ms = ${nowMs},
                  stop_fence_reason = 'unwatch',
                  status = 'unwatched',
                  active_round_id = NULL,
                  updated_at_ms = ${nowMs}
              WHERE task_id = ${taskId}
            `;
            yield* sql`
              UPDATE peer_thread_task_rounds
              SET status = 'cancelled', updated_at_ms = ${nowMs}
              WHERE task_id = ${taskId} AND status IN ('dispatched', 'waiting', 'waking')
            `;
            yield* sql`
              UPDATE peer_thread_task_wakes
              SET status = 'cancelled', updated_at_ms = ${nowMs}
              WHERE task_id = ${taskId} AND status = 'pending'
            `;
            yield* sql`
              UPDATE peer_thread_causal_edges
              SET active = 0, closed_at_ms = ${nowMs}
              WHERE task_id = ${taskId} AND active = 1
            `;
            lastUpdatedAtMs = nowMs;
            return {
              removed: wasActive,
              changed: true,
              snapshot: yield* queryActiveWaitsSnapshot(nowMs),
            };
          }),
        )
        .pipe(Effect.mapError(mapSqlError("unwatch"))),
    );

    if (result.changed) {
      notifyListeners(result.snapshot);
    }

    return {
      removed: result.removed,
      ...result.snapshot,
    };
  });

  const cancelAllForThread = Effect.fn("PeerThreadDispatchService.cancelAllForThread")(function* (
    rawThreadId: string,
    reason = "thread_stop",
  ): Effect.fn.Return<CancelThreadDispatchesResult, PeerThreadDispatchStorageError> {
    const threadId = readOptionalTrimmed(rawThreadId) ?? "";
    const result = yield* writeGate.withPermits(1)(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            if (threadId.length === 0) {
              return {
                cancelledTaskIds: [] as ReadonlyArray<string>,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            const targets = yield* sql<{ readonly task_id: string }>`
              SELECT task_id FROM peer_thread_tasks
              WHERE (source_thread_id = ${threadId} OR target_thread_id = ${threadId})
                AND (
                  stop_fenced = 0
                  OR active_round_id IS NOT NULL
                  OR status = 'active'
                )
            `;
            const cancelledTaskIds = targets.map((row) => row.task_id);
            if (cancelledTaskIds.length === 0) {
              return {
                cancelledTaskIds,
                snapshot: yield* queryActiveWaitsSnapshot(nowMs),
              };
            }
            for (const taskId of cancelledTaskIds) {
              yield* sql`
                UPDATE peer_thread_tasks
                SET stop_fenced = 1,
                    stop_fenced_at_ms = ${nowMs},
                    stop_fence_reason = ${reason},
                    status = 'cancelled',
                    active_round_id = NULL,
                    updated_at_ms = ${nowMs}
                WHERE task_id = ${taskId}
              `;
              yield* sql`
                UPDATE peer_thread_task_rounds
                SET status = 'cancelled', updated_at_ms = ${nowMs}
                WHERE task_id = ${taskId} AND status IN ('dispatched', 'waiting', 'waking')
              `;
              yield* sql`
                UPDATE peer_thread_task_wakes
                SET status = 'cancelled', updated_at_ms = ${nowMs}
                WHERE task_id = ${taskId} AND status = 'pending'
              `;
              yield* sql`
                UPDATE peer_thread_causal_edges
                SET active = 0, closed_at_ms = ${nowMs}
                WHERE task_id = ${taskId} AND active = 1
              `;
            }
            lastUpdatedAtMs = nowMs;
            return {
              cancelledTaskIds,
              snapshot: yield* queryActiveWaitsSnapshot(nowMs),
            };
          }),
        )
        .pipe(Effect.mapError(mapSqlError("cancelAllForThread"))),
    );

    if (result.cancelledTaskIds.length > 0) {
      notifyListeners(result.snapshot);
    }

    return {
      cancelledTaskIds: result.cancelledTaskIds,
      cancelledCount: result.cancelledTaskIds.length,
      ...result.snapshot,
    };
  });

  const registerWakeDeliverer = (deliverer: PeerThreadWakeDeliverer | null) =>
    Effect.sync(() => {
      wakeDeliverer = deliverer;
    });

  const subscribe = (listener: (snapshot: PeerDispatchWaitsSnapshot) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return PeerThreadDispatchService.of({
    listActiveWaits,
    dispatch,
    completeRound,
    completeTargetRun,
    hasActiveWait,
    recoverPendingWakes,
    unwatch,
    cancelAllForThread,
    registerWakeDeliverer,
    subscribe,
  });
});

export const layer: Layer.Layer<PeerThreadDispatchService, never, SqlClient.SqlClient> =
  Layer.effect(PeerThreadDispatchService, makePeerThreadDispatchService());

export const completePeerDispatchForRun = Effect.fn(
  "PeerThreadDispatchService.completePeerDispatchForRun",
)(function* <E>(
  peerDispatch: PeerThreadDispatchService["Service"],
  readProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<
    Pick<
      import("@t3tools/contracts").OrchestrationV2ThreadProjection,
      "thread" | "runs" | "messages"
    >,
    E
  >,
  run: OrchestrationV2Run,
) {
  const terminalMessage = peerTerminalMessages[run.status];
  if (terminalMessage === undefined) return;
  if (!(yield* peerDispatch.hasActiveWait(run.threadId))) return;
  const projection = yield* readProjection(run.threadId);
  if (projection.thread.archivedAt !== null || projection.thread.deletedAt !== null) return;
  if (projection.runs.some((candidate) => candidate.providerFallbackOfRunId === run.id)) return;
  const runIds: string[] = [];
  let current: OrchestrationV2Run | undefined = run;
  while (current !== undefined && !runIds.includes(current.id)) {
    runIds.push(current.id);
    const parentId: string | undefined =
      current.providerFallbackOfRunId ?? current.restartContinuationOfRunId;
    current =
      parentId === undefined ? undefined : projection.runs.find(({ id }) => id === parentId);
  }
  const resultSummary =
    projection.messages
      .filter((message) => message.runId === run.id && message.role === "assistant")
      .map(({ text }) => text.trim())
      .filter(Boolean)
      .join("\n") || terminalMessage;
  yield* peerDispatch.completeTargetRun({ threadId: run.threadId, runIds, resultSummary });
});

const startWakeRecovery = Effect.fn("PeerThreadDispatchService.startWakeRecovery")(function* () {
  const peerDispatch = yield* PeerThreadDispatchService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;

  const deliverViaThreadManagement: PeerThreadWakeDeliverer = Effect.fn(
    "PeerThreadDispatchService.deliverViaThreadManagement",
  )(function* (payload) {
    const sourceThreadId = ThreadId.make(payload.sourceThreadId);
    const thread = yield* projections
      .findThread(sourceThreadId)
      .pipe(
        Effect.mapError(
          (cause) => new PeerThreadWakeDeliveryError({ wakeId: payload.wakeId, cause }),
        ),
      );
    if (thread === null || thread.deletedAt !== null || thread.archivedAt !== null) {
      return;
    }
    yield* threadManagement
      .sendToThread({
        projectId: thread.projectId,
        commandId: CommandId.make(`peer-wake:${payload.wakeId}`),
        threadId: thread.id,
        senderThreadId: ThreadId.make(payload.targetThreadId),
        messageId: MessageId.make(`peer-wake-msg:${payload.wakeId}`),
        text: formatPeerWakeMessage(payload),
        attachments: [],
        mode: "auto",
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(
        Effect.mapError(
          (cause) => new PeerThreadWakeDeliveryError({ wakeId: payload.wakeId, cause }),
        ),
        Effect.asVoid,
      );
  });

  yield* peerDispatch.registerWakeDeliverer(deliverViaThreadManagement);

  yield* forkParked(
    peerDispatch.recoverPendingWakes.pipe(
      Effect.tap((stats) =>
        stats.attempted > 0
          ? Effect.logInfo("Processed pending peer thread dispatch wakes.", stats)
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to recover pending peer thread dispatch wakes.", {
          cause,
        }),
      ),
      Effect.asVoid,
      Effect.repeat(Schedule.spaced("1 minute")),
    ),
  );
});

export const layerWakeRecovery = Layer.effectDiscard(startWakeRecovery());
