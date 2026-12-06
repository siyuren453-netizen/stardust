// @effect-diagnostics nodeBuiltinImport:off - Peer thread wake IDs use Node crypto UUID generation.
import * as NodeCrypto from "node:crypto";

import type { ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";

import {
  MAX_SUMMARY_CHARS,
  encodeWakePayloadJson,
  mapSqlError,
  readOptionalTrimmed,
  toWakeRecord,
  truncateText,
  type CompletePeerRoundInput,
  type CompletePeerRoundResult,
  type PeerTaskStatus,
  type PeerThreadDispatchStorageError,
  type PeerThreadWakeDeliverer,
  type PeerThreadWakePayload,
  type PeerThreadWakeRecord,
  type RecoverPendingWakesResult,
  type RoundRow,
  type TaskRow,
  type WakeRow,
  type makePeerDispatchState,
} from "./peerThreadDispatchState.ts";

const MAX_RESULT_SUMMARY_CHARS = 4_000;
const MAX_ERROR_CHARS = 500;

export function makePeerDispatchWakes(
  sql: SqlClient.SqlClient,
  writeGate: Semaphore.Semaphore,
  {
    notifyListeners,
    queryActiveWaitsSnapshot,
    recordUpdate,
  }: ReturnType<typeof makePeerDispatchState>,
  initialDeliverer: PeerThreadWakeDeliverer | null,
) {
  const inflightWakeIds = new Set<string>();
  let wakeDeliverer = initialDeliverer;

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
          recordUpdate(nowMs);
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
                recordUpdate(nowMs);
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
            recordUpdate(nowMs);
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

  const registerWakeDeliverer = (deliverer: PeerThreadWakeDeliverer | null) =>
    Effect.sync(() => {
      wakeDeliverer = deliverer;
    });

  return { completeRound, completeTargetRun, recoverPendingWakes, registerWakeDeliverer };
}
