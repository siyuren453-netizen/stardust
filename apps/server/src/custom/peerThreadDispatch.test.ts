// @effect-diagnostics nodeBuiltinImport:off - Restart recovery tests create a temporary SQLite file on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as TestClock from "effect/testing/TestClock";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import { describe } from "vite-plus/test";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import PeerThreadDispatchMigration from "../persistence/Migrations/120_PeerThreadDispatch.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  PEER_THREAD_DISPATCH_API_BASE,
  makePeerThreadDispatchRoutes,
} from "./peerThreadDispatchRoute.ts";
import {
  type ActivePeerWait,
  MAX_CHAIN_DEPTH,
  PeerThreadDispatchService,
  PeerThreadWakeDeliveryError,
  type PeerThreadWakePayload,
  makePeerThreadDispatchService,
  layer as layerPeerDispatch,
} from "./peerThreadDispatchService.ts";

function buildRouteTestHandler(
  service: PeerThreadDispatchService["Service"],
  credential: "operate" | "read" | "none",
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("peer-dispatch-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const services = Layer.mergeAll(
    Layer.succeed(PeerThreadDispatchService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    makePeerThreadDispatchRoutes().pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

const memoryMigrationLayer = Layer.provideMerge(
  Layer.effectDiscard(PeerThreadDispatchMigration),
  NodeSqliteClient.layer({ filename: ":memory:" }),
);

async function readNextSseChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: InstanceType<typeof TextDecoder>,
): Promise<string> {
  const result = await reader.read();
  if (result.done || result.value === undefined) {
    return "";
  }
  return decoder.decode(result.value, { stream: true });
}

describe("PeerThreadDispatchService", () => {
  it.effect(
    "completes a registered wait on the production run event, retries its wake and cleans up archived or deleted peers",
    () => {
      const database = SqlitePersistence.layerMemory;
      const peerLayer = layerPeerDispatch.pipe(Layer.provide(database));
      const instanceId = ProviderInstanceId.make("codex");
      const modelSelection = { instanceId, model: "gpt-test" };
      const runtime = ProviderReplayHarness.layerWithRegistry(
        { name: "peer-dispatch-production" },
        ProviderAdapterRegistry.layerFromAdapters([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
            planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
            openSession: () => Effect.die("Completes the turn through the production event sink"),
          },
        ]),
        { databaseLayer: database, runEffectWorker: false },
      ).pipe(Layer.provideMerge(peerLayer), Layer.provideMerge(IdAllocator.layer));

      return Effect.gen(function* () {
        const service = yield* PeerThreadDispatchService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const events = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const firstAttempt = yield* Deferred.make<void>();
        const source = ThreadId.make("thread:peer-source");
        const target = ThreadId.make("thread:peer-target");
        const projectId = ProjectId.make("project:peer");
        const calls: PeerThreadWakePayload[] = [];
        yield* service.registerWakeDeliverer((payload) =>
          Effect.gen(function* () {
            calls.push(payload);
            if (calls.length === 1) {
              yield* Deferred.succeed(firstAttempt, undefined);
              return yield* new PeerThreadWakeDeliveryError({
                wakeId: payload.wakeId,
                cause: "transient",
              });
            }
          }),
        );

        for (const threadId of [source, target]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`create:${threadId}`),
            threadId,
            projectId,
            title: threadId,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
        }
        const dispatched = yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("send:peer"),
          messageId: MessageId.make("message:peer"),
          threadId: target,
          senderThreadId: source,
          text: "Report the result",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "mcp",
        });
        const run = (yield* orchestrator.getThreadRecords(target, ["runs"])).runs[0]!;
        expect(dispatched.storedEvents.length).toBeGreaterThan(0);
        yield* service.dispatch({
          sourceThreadId: source,
          targetThreadId: target,
          targetRunId: run.id,
          prompt: "Report the result",
        });
        expect((yield* service.listActiveWaits).waits).toHaveLength(1);
        const completedAt = run.requestedAt;
        yield* events.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId: target }),
              type: "run.updated",
              threadId: target,
              runId: run.id,
              providerInstanceId: instanceId,
              occurredAt: completedAt,
              payload: { ...run, status: "completed", completedAt },
            },
          ],
        });
        yield* Deferred.await(firstAttempt);
        yield* TestClock.adjust("250 millis");
        expect(calls).toHaveLength(2);
        expect(calls[0]?.wakeId).toBe(calls[1]?.wakeId);
        expect((yield* service.listActiveWaits).waits).toEqual([]);

        yield* service.dispatch({
          sourceThreadId: source,
          targetThreadId: target,
          prompt: "Follow-up",
        });
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive:source"),
          threadId: source,
        });
        expect((yield* service.listActiveWaits).waits).toEqual([]);
        yield* orchestrator.dispatch({
          type: "thread.unarchive",
          commandId: CommandId.make("restore:source"),
          threadId: source,
        });
        yield* service.dispatch({
          sourceThreadId: source,
          targetThreadId: target,
          prompt: "Another follow-up",
        });
        yield* orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make("delete:target"),
          threadId: target,
        });
        expect((yield* service.listActiveWaits).waits).toEqual([]);
      }).pipe(Effect.provide(runtime));
    },
  );

  it.effect(
    "supports multi-round taskId reuse, (taskId, fingerprint) idempotency, and <=120-char summaries",
    () =>
      Effect.gen(function* () {
        const delivered: Array<PeerThreadWakePayload> = [];
        const service = yield* makePeerThreadDispatchService({
          deliverWake: (payload) =>
            Effect.sync(() => {
              delivered.push(payload);
            }),
        });

        const longPrompt = `请帮我检查构建流水线并整理修改方案：${"详细说明".repeat(40)}`;
        const first = yield* service.dispatch({
          taskId: "task-multi-round",
          sourceThreadId: "thread-a",
          sourceTitle: "主控会话 A",
          targetThreadId: "thread-b",
          targetTitle: "协作会话 B",
          targetRunId: "run-b-1",
          prompt: longPrompt,
          fingerprint: "fp-round-1",
        });

        expect(first.deduplicated).toBe(false);
        expect(first.task.taskId).toBe("task-multi-round");
        expect(first.task.roundCount).toBe(1);
        expect(first.round.roundIndex).toBe(1);
        expect(first.round.status).toBe("waiting");
        expect(first.waits).toHaveLength(1);
        expect(first.waits[0]).toMatchObject({
          taskId: "task-multi-round",
          roundId: first.round.roundId,
          sourceThreadId: "thread-a",
          sourceTitle: "主控会话 A",
          targetThreadId: "thread-b",
          targetTitle: "协作会话 B",
          status: "waiting",
          depth: 1,
          maxDepth: MAX_CHAIN_DEPTH,
        });
        expect(first.waits[0]!.summary.length).toBeLessThanOrEqual(120);

        const retry = yield* service.dispatch({
          taskId: "task-multi-round",
          sourceThreadId: "thread-a",
          targetThreadId: "thread-b",
          targetRunId: "run-b-1",
          prompt: longPrompt,
          fingerprint: "fp-round-1",
        });
        expect(retry.deduplicated).toBe(true);
        expect(retry.round.roundId).toBe(first.round.roundId);
        expect(retry.task.roundCount).toBe(1);

        const completed = yield* service.completeRound({
          taskId: "task-multi-round",
          roundId: first.round.roundId,
          targetRunId: "run-b-1",
          resultSummary: "第一轮已完成排查并修复。",
        });
        expect(completed.accepted).toBe(true);
        expect(completed.delivered).toBe(true);
        expect(completed.waits).toHaveLength(0);
        expect(delivered).toHaveLength(1);
        expect(delivered[0]!.resultSummary).toBe("第一轮已完成排查并修复。");

        const second = yield* service.dispatch({
          taskId: "task-multi-round",
          sourceThreadId: "thread-a",
          targetThreadId: "thread-b",
          targetRunId: "run-b-2",
          prompt: "继续补充第二轮边界用例。",
          fingerprint: "fp-round-2",
        });
        expect(second.deduplicated).toBe(false);
        expect(second.task.roundCount).toBe(2);
        expect(second.round.roundIndex).toBe(2);
        expect(second.round.depth).toBe(1);
        expect(second.waits).toHaveLength(1);
        expect(second.waits[0]!.roundId).toBe(second.round.roundId);

        const mismatchExit = yield* Effect.exit(
          service.dispatch({
            taskId: "task-multi-round",
            sourceThreadId: "thread-a",
            targetThreadId: "thread-c",
            prompt: "错误的会话目标",
          }),
        );
        expect(Exit.isFailure(mismatchExit)).toBe(true);
        expect(String(mismatchExit)).toContain("PeerThreadDispatchConflictError");
      }).pipe(Effect.provide(memoryMigrationLayer)),
  );

  it.effect(
    "enforces MAX_CHAIN_DEPTH=5 and blocks self-loop, direct cycle (A->B->A), and transitive cycles",
    () =>
      Effect.gen(function* () {
        const service = yield* makePeerThreadDispatchService({
          deliverWake: () => Effect.void,
        });

        expect(MAX_CHAIN_DEPTH).toBe(5);

        const selfLoopExit = yield* Effect.exit(
          service.dispatch({
            sourceThreadId: "t0",
            targetThreadId: "t0",
            prompt: "自我派单",
          }),
        );
        expect(Exit.isFailure(selfLoopExit)).toBe(true);
        expect(String(selfLoopExit)).toContain("PeerThreadDispatchCycleError");

        const chain: Array<{ readonly taskId: string; readonly roundId: string }> = [];
        for (let i = 0; i < MAX_CHAIN_DEPTH; i += 1) {
          const dispatched = yield* service.dispatch({
            sourceThreadId: `t${i}`,
            targetThreadId: `t${i + 1}`,
            targetRunId: `run-${i}`,
            prompt: `第 ${i + 1} 层任务`,
          });
          expect(dispatched.round.depth).toBe(i + 1);
          chain.push({ taskId: dispatched.task.taskId, roundId: dispatched.round.roundId });
        }

        const depthExceededExit = yield* Effect.exit(
          service.dispatch({
            sourceThreadId: "t5",
            targetThreadId: "t6",
            prompt: "第 6 层任务应被拒绝",
          }),
        );
        expect(Exit.isFailure(depthExceededExit)).toBe(true);
        expect(String(depthExceededExit)).toContain("PeerThreadDispatchDepthExceededError");

        const directCycleExit = yield* Effect.exit(
          service.dispatch({
            sourceThreadId: "t1",
            targetThreadId: "t0",
            prompt: "直接回环 A->B->A",
          }),
        );
        expect(Exit.isFailure(directCycleExit)).toBe(true);
        expect(String(directCycleExit)).toContain("PeerThreadDispatchCycleError");

        const transitiveCycleExit = yield* Effect.exit(
          service.dispatch({
            sourceThreadId: "t5",
            targetThreadId: "t0",
            prompt: "长链路成环",
          }),
        );
        expect(Exit.isFailure(transitiveCycleExit)).toBe(true);
        expect(String(transitiveCycleExit)).toContain("PeerThreadDispatchCycleError");

        // Completing the first hop breaks the active cycle path so t1 -> t0 becomes valid again.
        yield* service.completeRound({
          taskId: chain[0]!.taskId,
          roundId: chain[0]!.roundId,
          targetRunId: "run-0",
          resultSummary: "完成第一跳",
        });

        const reversed = yield* service.dispatch({
          sourceThreadId: "t1",
          targetThreadId: "t0",
          prompt: "原边已关闭后允许反向派单",
          maxDepth: 2,
        });
        expect(reversed.round.depth).toBe(1);
        expect(reversed.task.maxDepth).toBe(2);
      }).pipe(Effect.provide(memoryMigrationLayer)),
  );

  it.effect(
    "enforces completeRound fencing against redirected runs, mismatched runIds, stale rounds, and stop-fenced tasks",
    () =>
      Effect.gen(function* () {
        const delivered: Array<PeerThreadWakePayload> = [];
        const service = yield* makePeerThreadDispatchService({
          deliverWake: (payload) =>
            Effect.sync(() => {
              delivered.push(payload);
            }),
        });
        const sql = yield* SqlClient.SqlClient;

        const first = yield* service.dispatch({
          taskId: "task-fence",
          sourceThreadId: "src-1",
          targetThreadId: "dst-1",
          targetRunId: "run-expected",
          prompt: "需要严格围栏校验的任务",
        });

        const redirected = yield* service.completeRound({
          taskId: "task-fence",
          roundId: first.round.roundId,
          targetRunId: "run-expected",
          resultSummary: "已被用户重定向的无关结果",
          redirected: true,
        });
        expect(redirected.accepted).toBe(false);
        expect(redirected.reason).toBe("redirected");

        const wrongRun = yield* service.completeRound({
          taskId: "task-fence",
          roundId: first.round.roundId,
          targetRunId: "run-wrong",
          resultSummary: "不匹配 runId 的脏回执",
        });
        expect(wrongRun.accepted).toBe(false);
        expect(wrongRun.reason).toBe("target_run_mismatch");

        const wrongRound = yield* service.completeRound({
          taskId: "task-fence",
          roundId: "pround-nonexistent",
          targetRunId: "run-expected",
          resultSummary: "旧轮次脏回执",
        });
        expect(wrongRound.accepted).toBe(false);
        expect(wrongRound.reason).toBe("round_not_active");

        // Dispatch a newer round on the same task to verify the superseded round is fenced out.
        const second = yield* service.dispatch({
          taskId: "task-fence",
          sourceThreadId: "src-1",
          targetThreadId: "dst-1",
          targetRunId: "run-round-2",
          prompt: "覆盖第一轮的新派单",
        });
        const staleFirstRound = yield* service.completeRound({
          taskId: "task-fence",
          roundId: first.round.roundId,
          targetRunId: "run-expected",
          resultSummary: "第一轮迟到回执",
        });
        expect(staleFirstRound.accepted).toBe(false);
        expect(staleFirstRound.reason).toBe("round_not_active");

        // Unwatch raises stop fencing and rejects subsequent completions or task reuse.
        const unwatched = yield* service.unwatch("task-fence");
        expect(unwatched.removed).toBe(true);
        expect(unwatched.waits).toHaveLength(0);

        const afterUnwatch = yield* service.completeRound({
          taskId: "task-fence",
          roundId: second.round.roundId,
          targetRunId: "run-round-2",
          resultSummary: "取消等待后的迟到回执",
        });
        expect(afterUnwatch.accepted).toBe(false);
        expect(afterUnwatch.reason).toBe("task_stop_fenced");

        const reuseFencedExit = yield* Effect.exit(
          service.dispatch({
            taskId: "task-fence",
            sourceThreadId: "src-1",
            targetThreadId: "dst-1",
            prompt: "试图复用已围栏任务",
          }),
        );
        expect(Exit.isFailure(reuseFencedExit)).toBe(true);
        expect(String(reuseFencedExit)).toContain("PeerThreadDispatchConflictError");

        const wakes = yield* sql`SELECT wake_id FROM peer_thread_task_wakes`;
        expect(wakes).toHaveLength(0);
        expect(delivered).toHaveLength(0);
      }).pipe(Effect.provide(memoryMigrationLayer)),
  );

  it.live("recovers frozen pending wakes after cold restart while skipping stop-fenced tasks", () =>
    Effect.gen(function* () {
      const tempDir = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "peer-dispatch-recovery-")),
      );
      const dbPath = NodePath.join(tempDir, "statev2.sqlite");

      try {
        const sqliteLayer1 = SqlitePersistence.layerFromPath(dbPath).pipe(
          Layer.provide(NodeServices.layer),
        );

        // Simulate a first boot where wake delivery fails (e.g. crash before delivery completes).
        const frozenWakeId = yield* Effect.gen(function* () {
          const service1 = yield* makePeerThreadDispatchService({
            deliverWake: (payload) =>
              Effect.fail(
                new PeerThreadWakeDeliveryError({
                  wakeId: payload.wakeId,
                  cause: "simulated crash before delivery",
                }),
              ),
          });

          const liveTask = yield* service1.dispatch({
            taskId: "task-survive-restart",
            sourceThreadId: "src-restart",
            sourceTitle: "源会话",
            targetThreadId: "dst-restart",
            targetTitle: "目标会话",
            targetRunId: "run-restart-1",
            prompt: "请分析日志并回传结果",
          });
          const completed1 = yield* service1.completeRound({
            taskId: liveTask.task.taskId,
            roundId: liveTask.round.roundId,
            targetRunId: "run-restart-1",
            resultSummary: "冻结的结果摘要：已定位内存泄漏。",
          });
          expect(completed1.accepted).toBe(true);
          expect(completed1.delivered).toBe(false);
          expect(completed1.waits).toHaveLength(1);
          expect(completed1.waits[0]!.status).toBe("waking");

          // Create a second task with a pending wake, then unwatch it before restart.
          const fencedTask = yield* service1.dispatch({
            taskId: "task-fenced-before-restart",
            sourceThreadId: "src-fenced",
            targetThreadId: "dst-fenced",
            targetRunId: "run-fenced-1",
            prompt: "重启前会被取消的任务",
          });
          yield* service1.completeRound({
            taskId: fencedTask.task.taskId,
            roundId: fencedTask.round.roundId,
            targetRunId: "run-fenced-1",
            resultSummary: "不应被补发的结果",
          });
          yield* service1.unwatch(fencedTask.task.taskId);

          return completed1.wake!.wakeId;
        }).pipe(Effect.provide(sqliteLayer1));

        // Cold restart against the exact same SQLite database file.
        const sqliteLayer2 = SqlitePersistence.layerFromPath(dbPath).pipe(
          Layer.provide(NodeServices.layer),
        );
        const recoveredPayloads: Array<PeerThreadWakePayload> = [];

        yield* Effect.gen(function* () {
          const service2 = yield* makePeerThreadDispatchService({
            deliverWake: (payload) =>
              Effect.sync(() => {
                recoveredPayloads.push(payload);
              }),
          });

          const beforeRecovery = yield* service2.listActiveWaits;
          expect(beforeRecovery.waits).toHaveLength(1);
          expect(beforeRecovery.waits[0]!.taskId).toBe("task-survive-restart");
          expect(beforeRecovery.waits[0]!.status).toBe("waking");

          const recoveryStats = yield* service2.recoverPendingWakes;
          expect(recoveryStats).toEqual({
            attempted: 1,
            delivered: 1,
            cancelled: 0,
            failed: 0,
          });
          expect(recoveredPayloads).toHaveLength(1);
          expect(recoveredPayloads[0]).toMatchObject({
            wakeId: frozenWakeId,
            taskId: "task-survive-restart",
            sourceThreadId: "src-restart",
            targetThreadId: "dst-restart",
            targetRunId: "run-restart-1",
            resultSummary: "冻结的结果摘要：已定位内存泄漏。",
          });

          const afterRecovery = yield* service2.listActiveWaits;
          expect(afterRecovery.waits).toHaveLength(0);

          const secondRecovery = yield* service2.recoverPendingWakes;
          expect(secondRecovery).toEqual({
            attempted: 0,
            delivered: 0,
            cancelled: 0,
            failed: 0,
          });
        }).pipe(Effect.provide(sqliteLayer2));
      } finally {
        yield* Effect.promise(() => NodeFSP.rm(tempDir, { recursive: true, force: true }));
      }
    }),
  );

  it.effect(
    "cancelAllForThread fences both outgoing and incoming tasks for the stopped thread without affecting unrelated waits",
    () =>
      Effect.gen(function* () {
        const service = yield* makePeerThreadDispatchService({
          deliverWake: () => Effect.void,
        });

        const outgoing = yield* service.dispatch({
          taskId: "task-out",
          sourceThreadId: "thread-stop-me",
          targetThreadId: "thread-peer-1",
          targetRunId: "run-out",
          prompt: "由待停止会话发出的任务",
        });
        const incoming = yield* service.dispatch({
          taskId: "task-in",
          sourceThreadId: "thread-peer-2",
          targetThreadId: "thread-stop-me",
          targetRunId: "run-in",
          prompt: "发给待停止会话的任务",
        });
        const unrelated = yield* service.dispatch({
          taskId: "task-unrelated",
          sourceThreadId: "thread-x",
          targetThreadId: "thread-y",
          targetRunId: "run-xy",
          prompt: "无关会话的正常任务",
        });

        const cancelled = yield* service.cancelAllForThread("thread-stop-me");
        expect(cancelled.cancelledCount).toBe(2);
        expect([...cancelled.cancelledTaskIds].toSorted()).toEqual(["task-in", "task-out"]);
        expect(cancelled.waits.map((wait) => wait.taskId)).toEqual(["task-unrelated"]);

        const lateOutgoing = yield* service.completeRound({
          taskId: outgoing.task.taskId,
          roundId: outgoing.round.roundId,
          targetRunId: "run-out",
          resultSummary: "迟到回执 1",
        });
        const lateIncoming = yield* service.completeRound({
          taskId: incoming.task.taskId,
          roundId: incoming.round.roundId,
          targetRunId: "run-in",
          resultSummary: "迟到回执 2",
        });
        expect(lateOutgoing.accepted).toBe(false);
        expect(lateOutgoing.reason).toBe("task_stop_fenced");
        expect(lateIncoming.accepted).toBe(false);
        expect(lateIncoming.reason).toBe("task_stop_fenced");

        const unrelatedComplete = yield* service.completeRound({
          taskId: unrelated.task.taskId,
          roundId: unrelated.round.roundId,
          targetRunId: "run-xy",
          resultSummary: "无关任务正常完成",
        });
        expect(unrelatedComplete.accepted).toBe(true);
        expect(unrelatedComplete.delivered).toBe(true);
      }).pipe(Effect.provide(memoryMigrationLayer)),
  );
});

describe("PeerThreadDispatchRoute HTTP & SSE", () => {
  it.live(
    "enforces 401/403 auth scopes, serves waits & SSE snapshots, returns 409 on cycle/depth, and fences on unwatch",
    () =>
      Effect.gen(function* () {
        const service = yield* makePeerThreadDispatchService({
          deliverWake: () => Effect.void,
        });
        const unauth = buildRouteTestHandler(service, "none");
        const readOnly = buildRouteTestHandler(service, "read");
        const operator = buildRouteTestHandler(service, "operate");

        try {
          // Auth 401/403 checks on waits, events, dispatch, unwatch
          const unauthWaits = yield* Effect.promise(() =>
            unauth.handler(new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/waits`)),
          );
          expect(unauthWaits.status).toBe(401);

          const unauthEvents = yield* Effect.promise(() =>
            unauth.handler(new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/events`)),
          );
          expect(unauthEvents.status).toBe(401);

          const unauthDispatch = yield* Effect.promise(() =>
            unauth.handler(
              new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  sourceThreadId: "a",
                  targetThreadId: "b",
                  prompt: "test",
                }),
              }),
            ),
          );
          expect(unauthDispatch.status).toBe(401);

          const forbiddenDispatch = yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  sourceThreadId: "a",
                  targetThreadId: "b",
                  prompt: "test",
                }),
              }),
            ),
          );
          expect(forbiddenDispatch.status).toBe(403);

          const forbiddenUnwatch = yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/tasks/task-1/unwatch`, {
                method: "POST",
              }),
            ),
          );
          expect(forbiddenUnwatch.status).toBe(403);

          // GET /waits with read scope
          const initialWaitsRes = yield* Effect.promise(() =>
            readOnly.handler(new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/waits`)),
          );
          expect(initialWaitsRes.status).toBe(200);
          const initialWaitsJson = (yield* Effect.promise(() => initialWaitsRes.json())) as {
            ok: boolean;
            waits: Array<ActivePeerWait>;
            serverNowMs: number;
            updatedAt: string;
          };
          expect(initialWaitsJson.ok).toBe(true);
          expect(initialWaitsJson.waits).toEqual([]);
          expect(typeof initialWaitsJson.serverNowMs).toBe("number");
          expect(typeof initialWaitsJson.updatedAt).toBe("string");

          // Validation 400 checks on POST /dispatch
          for (const invalidBody of [
            {},
            { sourceThreadId: "a", targetThreadId: "b" },
            { sourceThreadId: "a", targetThreadId: "b", prompt: "ok", maxDepth: 0 },
            { sourceThreadId: 123, targetThreadId: "b", prompt: "ok" },
          ]) {
            const badRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(invalidBody),
                }),
              ),
            );
            expect(badRes.status).toBe(400);
          }

          // Subscribe to SSE before dispatching to verify both initial snapshot and live push
          const sseRes = yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/events`),
            ),
          );
          expect(sseRes.status).toBe(200);
          expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
          const reader = sseRes.body!.getReader();
          const decoder = new TextDecoder();

          try {
            const firstFrame = yield* Effect.promise(() => readNextSseChunk(reader, decoder));
            expect(firstFrame).toContain("event: snapshot");
            expect(firstFrame).toContain('"waits":[]');

            // POST /dispatch creates active wait and pushes SSE snapshot
            const dispatchRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    taskId: "http-task-1",
                    sourceThreadId: "http-a",
                    sourceTitle: "前端会话",
                    targetThreadId: "http-b",
                    targetTitle: "后端会话",
                    targetRunId: "http-run-1",
                    prompt: "帮我核对接口字段",
                    fingerprint: "http-fp-1",
                  }),
                }),
              ),
            );
            expect(dispatchRes.status).toBe(200);
            const dispatchJson = (yield* Effect.promise(() => dispatchRes.json())) as {
              ok: boolean;
              task: { taskId: string };
              round: { roundId: string };
              waits: Array<ActivePeerWait>;
            };
            expect(dispatchJson.ok).toBe(true);
            expect(dispatchJson.task.taskId).toBe("http-task-1");
            expect(dispatchJson.waits).toHaveLength(1);

            const updateFrame = yield* Effect.promise(() => readNextSseChunk(reader, decoder));
            expect(updateFrame).toContain("event: snapshot");
            expect(updateFrame).toContain("http-task-1");

            // Cycle returns 409 with clear Chinese error
            const cycleRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    sourceThreadId: "http-b",
                    targetThreadId: "http-a",
                    prompt: "尝试反向派单形成环路",
                  }),
                }),
              ),
            );
            expect(cycleRes.status).toBe(409);
            const cycleJson = (yield* Effect.promise(() => cycleRes.json())) as {
              ok: boolean;
              errorCode: string;
              error: string;
            };
            expect(cycleJson.ok).toBe(false);
            expect(cycleJson.errorCode).toBe("cycle_detected");
            expect(cycleJson.error).toContain("循环");

            // Depth limit > 5 returns 409 with clear Chinese error
            for (const [source, target] of [
              ["http-b", "http-c"],
              ["http-c", "http-d"],
              ["http-d", "http-e"],
              ["http-e", "http-f"],
            ] as const) {
              const hopRes = yield* Effect.promise(() =>
                operator.handler(
                  new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      sourceThreadId: source,
                      targetThreadId: target,
                      prompt: `${source} -> ${target}`,
                    }),
                  }),
                ),
              );
              expect(hopRes.status).toBe(200);
            }
            const depthRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/dispatch`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    sourceThreadId: "http-f",
                    targetThreadId: "http-g",
                    prompt: "超过 5 层上限",
                  }),
                }),
              ),
            );
            expect(depthRes.status).toBe(409);
            const depthJson = (yield* Effect.promise(() => depthRes.json())) as {
              ok: boolean;
              errorCode: string;
              error: string;
            };
            expect(depthJson.ok).toBe(false);
            expect(depthJson.errorCode).toBe("max_depth_exceeded");
            expect(depthJson.error).toContain("上限");

            // POST /tasks/:taskId/unwatch cancels wait and erects stop fencing
            const unwatchRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(
                  `http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/tasks/http-task-1/unwatch`,
                  { method: "POST" },
                ),
              ),
            );
            expect(unwatchRes.status).toBe(200);
            const unwatchJson = (yield* Effect.promise(() => unwatchRes.json())) as {
              ok: boolean;
              removed: boolean;
              waits: Array<ActivePeerWait>;
              serverNowMs: number;
              updatedAt: string;
            };
            expect(unwatchJson.ok).toBe(true);
            expect(unwatchJson.removed).toBe(true);
            expect(unwatchJson.waits.some((wait) => wait.taskId === "http-task-1")).toBe(false);

            const secondUnwatchRes = yield* Effect.promise(() =>
              operator.handler(
                new Request(
                  `http://127.0.0.1${PEER_THREAD_DISPATCH_API_BASE}/tasks/http-task-1/unwatch`,
                  { method: "POST" },
                ),
              ),
            );
            expect(secondUnwatchRes.status).toBe(200);
            const secondUnwatchJson = (yield* Effect.promise(() => secondUnwatchRes.json())) as {
              ok: boolean;
              removed: boolean;
            };
            expect(secondUnwatchJson).toMatchObject({ ok: true, removed: false });

            const fencedLateComplete = yield* service.completeRound({
              taskId: "http-task-1",
              roundId: dispatchJson.round.roundId,
              targetRunId: "http-run-1",
              resultSummary: "HTTP 取消后的迟到回执",
            });
            expect(fencedLateComplete.accepted).toBe(false);
            expect(fencedLateComplete.reason).toBe("task_stop_fenced");
          } finally {
            yield* Effect.promise(() => reader.cancel());
          }
        } finally {
          yield* Effect.promise(() => unauth.dispose());
          yield* Effect.promise(() => readOnly.dispose());
          yield* Effect.promise(() => operator.dispose());
        }
      }).pipe(Effect.provide(memoryMigrationLayer)),
  );
});
