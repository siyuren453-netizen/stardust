import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";
import { MessageId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import {
  type PayloadRow,
  encodeIdList,
  decodeRows,
  decodeMessagePayload,
} from "./ProjectionPayloads.ts";
import {
  controlReadError,
  ProjectionStoreReadError,
  ProjectionStoreThreadNotFoundError,
  isProjectionStoreThreadNotFoundError,
  isProjectionStoreReadError,
} from "./ProjectionErrors.ts";
import {
  type ProjectionStoreV2Shape,
  ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
} from "./ProjectionStoreTypes.ts";
import type { makeProjectionRecords } from "./ProjectionRecords.ts";
import type { makeProjectionRecovery } from "./ProjectionRecovery.ts";
import type * as SqlClient from "effect/sql/SqlClient";

export function makeProjectionThreadReads(
  sql: SqlClient.SqlClient,
  getThreadRecords: ReturnType<typeof makeProjectionRecords>["getThreadRecords"],
  getThreadProjection: ReturnType<typeof makeProjectionRecovery>["getThreadProjection"],
) {
  const getMessagesById = Effect.fn("ProjectionStore.getMessagesById")(
    function* (threadId: ThreadId, messageIds: ReadonlyArray<MessageId>) {
      if (messageIds.length === 0) return new Map<MessageId, OrchestrationV2ConversationMessage>();
      const rows = yield* sql<PayloadRow>`
        SELECT message.payload_json
        FROM json_each(${encodeIdList([...new Set(messageIds)])}) AS requested
        CROSS JOIN orchestration_v2_projection_messages AS message
          ON message.message_id = requested.value
        WHERE message.thread_id = ${threadId}
      `;
      const messages = yield* decodeRows(decodeMessagePayload, threadId)(rows);
      return new Map(messages.map((message) => [message.id, message]));
    },
    (effect, threadId) => effect.pipe(Effect.mapError(controlReadError(threadId))),
  );

  const getArchiveBlockReason: ProjectionStoreV2Shape["getArchiveBlockReason"] = Effect.fn(
    "ProjectionStore.getArchiveBlockReason",
  )(function* (threadId, descendantIds) {
    return yield* sql<{
      reason: "active-run" | "pending-request" | "active-child" | "scheduled-task" | null;
    }>`
      WITH children(id) AS (
        SELECT t.thread_id FROM json_each(${encodeIdList(descendantIds)}) AS ids
        JOIN orchestration_v2_projection_threads AS t ON t.thread_id = ids.value
        WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
          AND COALESCE(json_extract(t.payload_json, '$.assistantProfile.kind'), '') NOT IN ('butler', 'assistant')
      )
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM scheduled_tasks
          WHERE enabled = 1 AND (thread_id = ${threadId} OR thread_id IN (SELECT id FROM children)))
          THEN 'scheduled-task'
        WHEN EXISTS (SELECT 1 FROM orchestration_v2_projection_runs
          WHERE thread_id = ${threadId} AND status IN ('preparing', 'queued', 'starting', 'running', 'waiting'))
          THEN 'active-run'
        WHEN EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests
          WHERE thread_id = ${threadId} AND status = 'pending')
          THEN 'pending-request'
        WHEN EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents
          WHERE (thread_id = ${threadId} OR thread_id IN (SELECT id FROM children))
            AND status IN ('pending', 'queued', 'starting', 'running', 'waiting'))
          OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runs
            WHERE thread_id IN (SELECT id FROM children)
              AND status IN ('preparing', 'queued', 'starting', 'running', 'waiting'))
          OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests
            WHERE thread_id IN (SELECT id FROM children) AND status = 'pending')
          THEN 'active-child'
        ELSE NULL END AS reason
    `.pipe(
      Effect.map((rows) => rows[0]?.reason ?? null),
      Effect.mapError((cause) => new ProjectionStoreReadError({ threadId, cause })),
    );
  });
  const listArchiveDescendantThreadIds: ProjectionStoreV2Shape["listArchiveDescendantThreadIds"] =
    Effect.fn("ProjectionStore.listArchiveDescendantThreadIds")(function* (rootThreadId) {
      const MAX_DEPTH = 64;
      const MAX_DESCENDANTS = 2_048;
      const visited = new Set<string>([rootThreadId]);
      const result: Array<ThreadId> = [];
      let frontier: ReadonlyArray<string> = [rootThreadId];

      for (
        let depth = 0;
        depth < MAX_DEPTH && frontier.length > 0 && result.length < MAX_DESCENDANTS;
        depth += 1
      ) {
        const frontierJson = encodeIdList(frontier);
        const rows = yield* sql<{
          readonly thread_id: string;
          readonly assistant_kind: string | null;
        }>`
          SELECT
            t.thread_id,
            CASE
              WHEN json_valid(t.payload_json)
                THEN json_extract(t.payload_json, '$.assistantProfile.kind')
              ELSE NULL
            END AS assistant_kind
          FROM orchestration_v2_projection_threads AS t
          WHERE t.deleted_at IS NULL
            AND (
              (
                json_valid(t.payload_json)
                AND json_extract(t.payload_json, '$.lineage.parentThreadId') IN (
                  SELECT value FROM json_each(${frontierJson})
                )
                AND (
                  json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'fork'
                  OR json_extract(t.payload_json, '$.lineage.sideChat') IS 1
                )
              )
              OR t.thread_id IN (
                SELECT s.child_thread_id
                FROM orchestration_v2_projection_subagents AS s
                WHERE s.child_thread_id IS NOT NULL
                  AND s.thread_id IN (SELECT value FROM json_each(${frontierJson}))
              )
            )
          ORDER BY t.thread_id ASC
        `.pipe(
          Effect.mapError(
            (cause) => new ProjectionStoreReadError({ threadId: rootThreadId, cause }),
          ),
        );

        const nextFrontier: Array<string> = [];
        for (const row of rows) {
          if (visited.has(row.thread_id)) continue;
          visited.add(row.thread_id);
          if (row.assistant_kind === "butler" || row.assistant_kind === "assistant") {
            continue;
          }
          result.push(ThreadId.make(row.thread_id));
          nextFrontier.push(row.thread_id);
          if (result.length >= MAX_DESCENDANTS) break;
        }
        frontier = nextFrontier;
      }

      return result;
    });

  const getRunProviderRecords: ProjectionStoreV2Shape["getRunProviderRecords"] = Effect.fn(
    "ProjectionStore.getRunProviderRecords",
  )(
    function* (threadId, runId, nodeId) {
      const controls = yield* getThreadRecords(threadId, ["runs", "nodes"], {
        runIds: [runId],
        nodeIds: [nodeId],
      });
      const run = controls.runs[0];
      const attemptIds = run?.activeAttemptId == null ? [] : [run.activeAttemptId];
      const records = yield* getThreadRecords(
        threadId,
        ["providerThreads", "providerTurns", "attempts"],
        {
          providerThreadIds: run?.providerThreadId == null ? [] : [run.providerThreadId],
          providerTurnAttemptIds: attemptIds,
          attemptIds,
        },
      );
      const attemptTurnId = records.attempts[0]?.providerTurnId;
      if (records.providerTurns.length > 0 || attemptTurnId == null)
        return { ...controls, ...records };
      // A steered run's attempt can point at a provider turn that another attempt started.
      const { providerTurns } = yield* getThreadRecords(threadId, ["providerTurns"], {
        providerTurnIds: [attemptTurnId],
      });
      return { ...controls, ...records, providerTurns };
    },
    (effect, threadId, _runId, _nodeId) =>
      sql.withTransaction(effect).pipe(Effect.mapError(controlReadError(threadId))),
  );

  const getRunCardRecords: ProjectionStoreV2Shape["getRunCardRecords"] = Effect.fn(
    "ProjectionStore.getRunCardRecords",
  )(
    function* (threadId, runId, nodeId, cardType) {
      const records = yield* getRunProviderRecords(threadId, runId, nodeId);
      const { turnItems } = yield* getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: [cardType],
      });
      return { ...records, turnItems };
    },
    (effect, threadId) =>
      sql.withTransaction(effect).pipe(Effect.mapError(controlReadError(threadId))),
  );

  const getThreadSnapshot: ProjectionStoreV2Shape["getThreadSnapshot"] = (threadId) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const projection = yield* getThreadProjection(threadId);
          // Deletion keeps the rows for surviving forks; a client reads the thread as gone.
          if (projection.thread.deletedAt !== null)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const rows = yield* sql<{ readonly snapshot_sequence: number | null }>`
          SELECT MAX(sequence) AS snapshot_sequence
          FROM orchestration_events
          WHERE application_event_version = 2
            AND aggregate_kind = 'thread'
            AND stream_id = ${threadId}
        `;
          return {
            schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
            snapshotSequence: rows[0]?.snapshot_sequence ?? 0,
            projection,
          };
        }),
      )
      .pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

  return {
    getRunProviderRecords,
    getRunCardRecords,
    getMessagesById,
    getArchiveBlockReason,
    listArchiveDescendantThreadIds,
    getThreadSnapshot,
  };
}
