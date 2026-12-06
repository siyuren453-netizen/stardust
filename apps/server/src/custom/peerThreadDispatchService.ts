// @effect-diagnostics nodeBuiltinImport:off - Peer thread dispatch IDs use Node crypto UUID generation.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, ThreadId, type OrchestrationV2Run } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

import {
  MAX_SUMMARY_CHARS,
  PeerThreadDispatchConflictError,
  PeerThreadDispatchCycleError,
  PeerThreadDispatchDepthExceededError,
  PeerThreadDispatchStorageError,
  PeerThreadDispatchValidationError,
  PeerThreadWakeDeliveryError,
  makePeerDispatchState,
  mapSqlError,
  readOptionalTrimmed,
  toRoundRecord,
  toTaskRecord,
  truncateText,
  type ActiveEdgeRow,
  type ActivePeerWaitStatus,
  type CancelThreadDispatchesResult,
  type CompletePeerRoundInput,
  type CompletePeerRoundResult,
  type MakePeerThreadDispatchServiceOptions,
  type PeerDispatchWaitsSnapshot,
  type PeerThreadDispatchInput,
  type PeerThreadDispatchResult,
  type PeerThreadWakeDeliverer,
  type PeerThreadWakePayload,
  type RecoverPendingWakesResult,
  type RoundRow,
  type TaskRow,
  type UnwatchPeerTaskResult,
} from "./peerThreadDispatchState.ts";
import { makePeerDispatchWakes } from "./peerThreadDispatchWakes.ts";

export {
  PeerThreadDispatchConflictError,
  PeerThreadDispatchCycleError,
  PeerThreadDispatchDepthExceededError,
  PeerThreadDispatchStorageError,
  PeerThreadDispatchValidationError,
  PeerThreadWakeDeliveryError,
  type ActivePeerWait,
  type PeerThreadWakePayload,
} from "./peerThreadDispatchState.ts";

export const MAX_CHAIN_DEPTH = 5;
const peerTerminalMessages: Partial<Record<OrchestrationV2Run["status"], string>> = {
  completed: "目标会话已完成。",
  failed: "目标会话执行失败。",
  cancelled: "目标会话已取消。",
  interrupted: "目标会话已中断。",
  rolled_back: "目标会话已回退。",
};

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
  const state = makePeerDispatchState(sql, yield* Clock.currentTimeMillis);
  const { notifyListeners, queryActiveWaitsSnapshot, recordUpdate, subscribe } = state;
  const { completeRound, completeTargetRun, recoverPendingWakes, registerWakeDeliverer } =
    makePeerDispatchWakes(sql, writeGate, state, options?.deliverWake ?? null);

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
            recordUpdate(nowMs);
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
            recordUpdate(nowMs);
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
            recordUpdate(nowMs);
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
