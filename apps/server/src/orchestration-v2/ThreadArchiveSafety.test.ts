import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  TurnItemId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as PeerThreadDispatchService from "../custom/peerThreadDispatchService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { buildBoundedThreadProjection } from "./threadHistoryPaging.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const isArchiveBlocked = Schema.is(Orchestrator.OrchestratorArchiveBlockedError);

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Archive tests must never start a provider"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const database = SqlitePersistence.layerMemory;
const peerDispatchLayer = PeerThreadDispatchService.layer.pipe(Layer.provide(database));
const layer = Layer.mergeAll(
  database,
  peerDispatchLayer,
  ProjectionStore.layer.pipe(Layer.provide(database)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "archive-safety" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: database, runEffectWorker: false },
  ).pipe(Layer.provideMerge(peerDispatchLayer)),
);
const root = ThreadId.make("archive:original");
const create = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create-original"),
    threadId: root,
    projectId: ProjectId.make("archive:project"),
    title: "原会话",
    modelSelection: { instanceId, model: "gpt-6" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
});
const reject = (id: string, reason: Orchestrator.OrchestratorArchiveBlockedError["reason"]) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const result = yield* Effect.result(
      orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make(`archive:${id}`),
        threadId: root,
        requireIdle: true,
      }),
    );
    assert.ok(Result.isFailure(result));
    assert.ok(isArchiveBlocked(result.failure), String(result.failure));
    assert.equal(result.failure.reason, reason);
    assert.isNull((yield* projections.getThread(root)).archivedAt);
  });

it.effect("checks every active run status at dispatch, leaving the run and thread unchanged", () =>
  Effect.gen(function* () {
    yield* create;
    const sql = yield* SqlClient.SqlClient;
    for (const status of ["preparing", "queued", "starting", "running", "waiting"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
      VALUES (${status}, ${root}, 1, 'codex', ${status}, '2026-10-19T00:00:00Z', '{}')`;
      yield* reject(status, "active-run");
      assert.equal(
        (yield* sql<{ status: string }>`SELECT status FROM orchestration_v2_projection_runs`)[0]
          ?.status,
        status,
      );
      yield* sql`DELETE FROM orchestration_v2_projection_runs`;
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("blocks pending approvals and user input without resolving them", () =>
  Effect.gen(function* () {
    yield* create;
    const sql = yield* SqlClient.SqlClient;
    for (const kind of ["approval", "user_input"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
      (runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json)
      VALUES (${kind}, ${root}, 'node', ${kind}, 'pending', '2026-10-19T00:00:00Z', '{}')`;
      yield* reject(kind, "pending-request");
      assert.equal(
        (yield* sql<{
          status: string;
        }>`SELECT status FROM orchestration_v2_projection_runtime_requests`)[0]?.status,
        "pending",
      );
      yield* sql`DELETE FROM orchestration_v2_projection_runtime_requests`;
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("checks enabled bound schedules without decoding prompts or pausing or rebinding", () =>
  Effect.gen(function* () {
    yield* create;
    const sql = yield* SqlClient.SqlClient;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
      task_id: "bound",
      title: "定时任务",
      prompt: "private fixture",
      enabled: 1,
      schedule_json: "invalid-not-needed-for-this-read",
      project_id: "archive:project",
      thread_id: root,
      workspace_strategy_json: "{}",
      model_selection_json: "{}",
      runtime_mode: "full-access",
      interaction_mode: "default",
      created_by: "user",
      creation_source: "web",
      created_at: "2026-10-19T00:00:00Z",
      updated_at: "2026-10-19T00:00:00Z",
      next_run_at: null,
      last_run_at: null,
      last_run_status: "never",
      last_run_error: null,
      run_count: 0,
    })}`;
    yield* reject("schedule", "scheduled-task");
    assert.deepEqual(yield* sql`SELECT enabled, thread_id FROM scheduled_tasks`, [
      { enabled: 1, thread_id: root },
    ]);
    yield* sql`UPDATE scheduled_tasks SET enabled = 0`;
    assert.isNull(yield* projections.getArchiveBlockReason(root, []));
    yield* sql`UPDATE scheduled_tasks SET enabled = 1, thread_id = 'unrelated'`;
    assert.isNull(yield* projections.getArchiveBlockReason(root, []));
  }).pipe(Effect.provide(layer)),
);

it.effect("preserves a grandchild's queued run when archiving the original conversation", () =>
  Effect.gen(function* () {
    yield* create;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const original = yield* projections.getThread(root);
    const child = ThreadId.make("archive:child");
    const grandchild = ThreadId.make("archive:grandchild");
    const now = yield* DateTime.now;
    for (const [id, parentThreadId] of [
      [child, root],
      [grandchild, child],
    ] as const) {
      yield* projections.apply({
        id: EventId.make(`create:${id}`),
        type: "thread.created",
        threadId: id,
        occurredAt: now,
        payload: {
          ...original,
          id,
          lineage: { parentThreadId, rootThreadId: root, relationshipToParent: "subagent" },
        },
      });
    }
    const runId = RunId.make("run:grandchild");
    yield* projections.apply({
      id: EventId.make("queue:grandchild"),
      type: "run.created",
      threadId: grandchild,
      runId,
      occurredAt: now,
      payload: {
        id: runId,
        threadId: grandchild,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection: original.modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make("message:grandchild"),
        rootNodeId: null,
        activeAttemptId: null,
        status: "queued",
        queuePosition: 1,
        requestedAt: now,
        startedAt: null,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    yield* reject("queued-grandchild", "active-child");
    assert.isNull((yield* projections.getThread(child)).archivedAt);
    assert.isNull((yield* projections.getThread(grandchild)).archivedAt);
    const { runs } = yield* projections.getThreadRecords(grandchild, ["runs"]);
    assert.equal(runs[0]?.status, "queued");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "blocks active direct child agents, then cascades archive to child subagent while leaving standalone fork intact and restores symmetrically",
  () =>
    Effect.gen(function* () {
      yield* create;
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const original = yield* projections.getThread(root);
      const now = yield* DateTime.now;
      for (const relationship of ["subagent", "fork"] as const) {
        const id = ThreadId.make(relationship);
        yield* projections.apply({
          id: EventId.make(`created:${id}`),
          type: "thread.created",
          threadId: id,
          occurredAt: now,
          payload: {
            ...original,
            id,
            lineage: {
              parentThreadId: root,
              rootThreadId: root,
              relationshipToParent: relationship,
            },
          },
        });
      }
      yield* sql`INSERT INTO orchestration_v2_projection_runs
    (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
    VALUES ('child-run', 'subagent', 1, 'codex', 'waiting', '2026-10-19T00:00:00Z', '{}')`;
      yield* reject("child", "active-child");
      yield* sql`DELETE FROM orchestration_v2_projection_runs`;
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive:success"),
        threadId: root,
        requireIdle: true,
      });
      const archivedRoot = yield* projections.getThread(root);
      const archivedSubagent = yield* projections.getThread(ThreadId.make("subagent"));
      assert.isNotNull(archivedRoot.archivedAt);
      assert.isNotNull(archivedSubagent.archivedAt);
      assert.equal(
        DateTime.toEpochMillis(archivedSubagent.archivedAt!),
        DateTime.toEpochMillis(archivedRoot.archivedAt!),
      );
      assert.isNull((yield* projections.getThread(ThreadId.make("fork"))).archivedAt);
      yield* orchestrator.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("archive:undo"),
        threadId: root,
      });
      assert.isNull((yield* projections.getThread(root)).archivedAt);
      assert.isNull((yield* projections.getThread(ThreadId.make("subagent"))).archivedAt);
    }).pipe(Effect.provide(layer)),
);

it.effect("fails closed when the scheduler read is unavailable", () =>
  Effect.gen(function* () {
    yield* create;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE scheduled_tasks`;
    yield* reject("unavailable", "unavailable");
  }).pipe(Effect.provide(layer)),
);

it.effect("blocks provider-native child work without requiring a child thread", () =>
  Effect.gen(function* () {
    yield* create;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO orchestration_v2_projection_subagents
    (subagent_id, thread_id, parent_node_id, provider, origin, status, updated_at, payload_json)
    VALUES ('native-child', ${root}, 'root-node', 'codex', 'provider_native', 'running', '2026-10-19T00:00:00Z', '{}')`;
    yield* reject("native-child", "active-child");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "reads archived message bodies in bounded pages without unarchiving or producing events",
  () =>
    Effect.gen(function* () {
      yield* create;
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const now = yield* DateTime.now;
      for (let ordinal = 1; ordinal <= 90; ordinal++) {
        yield* projections.apply({
          id: EventId.make(`history:${ordinal}`),
          type: "turn-item.updated",
          threadId: root,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`item:${ordinal}`),
            threadId: root,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "assistant_message",
            messageId: MessageId.make(`message:${ordinal}`),
            text: `正文 ${ordinal}`,
            streaming: false,
          },
        });
      }
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive:history"),
        threadId: root,
        requireIdle: true,
      });
      const before = yield* sql`SELECT COUNT(*) AS count FROM orchestration_events`;
      const snapshot = yield* projections.getThreadSnapshotWindow(root, { rowLimit: 77 });
      const first = buildBoundedThreadProjection(snapshot);
      assert.isTrue(first.hasMoreHistory);
      assert.lengthOf(first.projection.visibleTurnItems, 75);
      assert.isNotNull(first.historyCursor);
      const older = yield* projections.getThreadHistoryPage(root, first.historyCursor!);
      assert.isFalse(older.hasMoreHistory);
      const ids = [...first.projection.visibleTurnItems, ...older.items].map((row) => row.item.id);
      assert.equal(new Set(ids).size, 90);
      assert.isNotNull((yield* projections.getThread(root)).archivedAt);
      assert.deepEqual(yield* sql`SELECT COUNT(*) AS count FROM orchestration_events`, before);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "cascades 2-level and 3-level archive via lineage and subagents table, skips deleted/earlier-archived/protected assistants, cancels peer waits, and unarchives symmetrically",
  () =>
    Effect.gen(function* () {
      yield* create;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const peerDispatch = yield* PeerThreadDispatchService.PeerThreadDispatchService;
      const original = yield* projections.getThread(root);
      const baseTime = yield* DateTime.now;
      const earlierArchivedAt = DateTime.subtract(baseTime, { minutes: 10 });

      const childLineage = ThreadId.make("archive:child-lineage");
      const grandChildViaSubagents = ThreadId.make("archive:grandchild-subagents");
      const childEarlierArchived = ThreadId.make("archive:child-earlier-archived");
      const grandChildUnderEarlier = ThreadId.make("archive:grandchild-under-earlier");
      const childDeleted = ThreadId.make("archive:child-deleted");
      const childProtectedButler = ThreadId.make("archive:child-butler");
      const childProtectedAssistant = ThreadId.make("archive:child-assistant");
      const externalPeer = ThreadId.make("archive:external-peer");

      const seedThread = (id: ThreadId, overrides: Partial<typeof original>) =>
        projections.apply({
          id: EventId.make(`seed:${id}`),
          type: "thread.created",
          threadId: id,
          occurredAt: baseTime,
          payload: {
            ...original,
            ...overrides,
            id,
          },
        });

      // Level 2 via lineage.parentThreadId
      yield* seedThread(childLineage, {
        lineage: {
          parentThreadId: root,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });
      // Level 3 linked ONLY via orchestration_v2_projection_subagents (no parentThreadId in lineage)
      yield* seedThread(grandChildViaSubagents, {
        lineage: {
          parentThreadId: null,
          rootThreadId: grandChildViaSubagents,
          relationshipToParent: null,
        },
      });
      const seedSubagentLink = (id: string, parentId: ThreadId, childId: ThreadId) =>
        projections.apply({
          id: EventId.make(`subagent:${id}`),
          type: "subagent.updated",
          threadId: parentId,
          occurredAt: baseTime,
          payload: {
            id: NodeId.make(id),
            threadId: parentId,
            runId: null,
            parentNodeId: NodeId.make(`parent-node:${id}`),
            origin: "app_owned",
            createdBy: "agent",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: instanceId,
            providerThreadId: null,
            childThreadId: childId,
            nativeTaskRef: null,
            prompt: "Delegated task",
            title: "Delegated child",
            model: "gpt-6",
            status: "completed",
            result: "done",
            startedAt: baseTime,
            completedAt: baseTime,
            updatedAt: baseTime,
          },
        });
      yield* seedSubagentLink("sub:l3", childLineage, grandChildViaSubagents);
      // Deliberate cycle edge back to root to verify cycle protection
      yield* seedSubagentLink("sub:cycle", grandChildViaSubagents, root);

      // Earlier manually-archived child + active grandchild beneath it
      yield* seedThread(childEarlierArchived, {
        archivedAt: earlierArchivedAt,
        lineage: {
          parentThreadId: root,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });
      yield* seedThread(grandChildUnderEarlier, {
        lineage: {
          parentThreadId: childEarlierArchived,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });

      // Deleted child
      yield* seedThread(childDeleted, {
        deletedAt: earlierArchivedAt,
        lineage: {
          parentThreadId: root,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });

      // Protected butler & assistant profiles must never be cascaded
      yield* seedThread(childProtectedButler, {
        assistantProfile: { kind: "butler", role: "Butler", instructions: "Assist user" },
        lineage: {
          parentThreadId: root,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });
      yield* seedThread(childProtectedAssistant, {
        assistantProfile: { kind: "assistant", role: "Reviewer", instructions: "Review code" },
        lineage: {
          parentThreadId: root,
          rootThreadId: root,
          relationshipToParent: "subagent",
        },
      });

      // External peer thread waiting on grandchild via PeerThreadDispatchService
      yield* seedThread(externalPeer, {
        lineage: {
          parentThreadId: null,
          rootThreadId: externalPeer,
          relationshipToParent: null,
        },
      });
      yield* peerDispatch.dispatch({
        sourceThreadId: externalPeer,
        targetThreadId: grandChildViaSubagents,
        prompt: "Check grandchild result",
      });
      assert.isTrue(yield* peerDispatch.hasActiveWait(grandChildViaSubagents));

      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive:cascade-all"),
        threadId: root,
      });

      const parentAfter = yield* projections.getThread(root);
      const childLineageAfter = yield* projections.getThread(childLineage);
      const grandChildSubAfter = yield* projections.getThread(grandChildViaSubagents);
      const childEarlierAfter = yield* projections.getThread(childEarlierArchived);
      const grandChildUnderEarlierAfter = yield* projections.getThread(grandChildUnderEarlier);
      const childDeletedAfter = yield* projections.getThread(childDeleted);
      const butlerAfter = yield* projections.getThread(childProtectedButler);
      const assistantAfter = yield* projections.getThread(childProtectedAssistant);

      assert.isNotNull(parentAfter.archivedAt);
      const sharedMs = DateTime.toEpochMillis(parentAfter.archivedAt!);
      assert.equal(DateTime.toEpochMillis(childLineageAfter.archivedAt!), sharedMs);
      assert.equal(DateTime.toEpochMillis(grandChildSubAfter.archivedAt!), sharedMs);
      assert.equal(DateTime.toEpochMillis(grandChildUnderEarlierAfter.archivedAt!), sharedMs);

      // Earlier manually-archived child keeps its original timestamp; deleted & protected assistants untouched.
      assert.equal(
        DateTime.toEpochMillis(childEarlierAfter.archivedAt!),
        DateTime.toEpochMillis(earlierArchivedAt),
      );
      assert.isNull(childDeletedAfter.archivedAt);
      assert.isNull(butlerAfter.archivedAt);
      assert.isNull(assistantAfter.archivedAt);

      // Cross-thread wait on cascaded grandchild was cancelled automatically.
      assert.isFalse(yield* peerDispatch.hasActiveWait(grandChildViaSubagents));

      // Symmetric unarchive restores ONLY descendants archived together with parent.
      yield* orchestrator.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("unarchive:cascade-all"),
        threadId: root,
      });

      assert.isNull((yield* projections.getThread(root)).archivedAt);
      assert.isNull((yield* projections.getThread(childLineage)).archivedAt);
      assert.isNull((yield* projections.getThread(grandChildViaSubagents)).archivedAt);
      assert.isNull((yield* projections.getThread(grandChildUnderEarlier)).archivedAt);
      // Earlier manually-archived child stays archived!
      assert.equal(
        DateTime.toEpochMillis((yield* projections.getThread(childEarlierArchived)).archivedAt!),
        DateTime.toEpochMillis(earlierArchivedAt),
      );
    }).pipe(Effect.provide(layer)),
);
