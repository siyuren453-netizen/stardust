import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ServerCommand,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { MISSING_USAGE_LIMIT_RESET_TTL_MS } from "./projection/ProjectionRecovery.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import { earlyRecoverableInstanceIds, limitRecoveryCommand } from "./UsageLimitRecoveryWorker.ts";

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T09:00:00.000Z"));
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    const queries = yield* Queue.unbounded<number>();
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const layer = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Scheduler.layer,
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getLimitRecoveryCandidates: () =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
                Effect.as([]),
              ),
            // One armed thread resets at 60s.
            getLimitRecoveryWakeAt: (now) =>
              Effect.succeed(
                DateTime.toEpochMillis(now) < startMs + 60_000 ? startMs + 60_000 : null,
              ),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              autoResumeLimitedThreads: true,
              snoozeLimitedThreads: false,
            } as never),
            streamChanges: Stream.never,
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);
      yield* Queue.offer(events, {
        type: "turn-item.updated",
        payload: { type: "assistant_message" },
      } as never);
      yield* TestClock.adjust("30 seconds");
      yield* Queue.offer(events, { type: "run.updated", payload: { status: "failed" } } as never);
      yield* TestClock.adjust("5 seconds");
      // A streaming item at 90s does not wake it; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(layer));
  }),
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("arms a reset that is exactly 24 hours overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("does not arm a reset that is 24 hours and 1ms overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS + 1);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
  });

  it("uses a bounded 30-minute TTL when resetAt is missing and wakes early through auto-snooze only", () => {
    const failedAt = DateTime.makeUnsafe(nowMs - 5 * 60_000);
    const expectedResetAt = DateTime.formatIso(
      DateTime.makeUnsafe(DateTime.toEpochMillis(failedAt) + MISSING_USAGE_LIMIT_RESET_TTL_MS),
    );
    const base: ProjectionStore.ProjectionLimitRecoveryCandidate = {
      id: ThreadId.make("thread:missing-reset"),
      status: "failed",
      lastErrorClass: "usage_limit",
      usageLimitResetAt: null,
      latestRunId: RunId.make("run:missing-reset"),
      latestRunCompletedAt: failedAt,
      updatedAt: failedAt,
      archivedAt: null,
      settledOverride: null,
      pendingRuntimeRequest: null,
      limitRecovery: null,
      snoozedUntil: null,
    };

    const arm = limitRecoveryCommand(base, true, nowMs, true);
    assert.equal(arm?.type, "thread.metadata.update");
    if (arm?.type === "thread.metadata.update") {
      assert.equal(arm.limitRecovery?.resetAt, expectedResetAt);
      assert.equal(arm.limitRecovery?.snooze, true);
    }

    const armed: ProjectionStore.ProjectionLimitRecoveryCandidate = {
      ...base,
      limitRecovery: {
        runId: base.latestRunId!,
        resetAt: expectedResetAt,
        autoResume: true,
        snooze: true,
        requestId: CommandId.make("req:1"),
      },
      snoozedUntil: DateTime.makeUnsafe(expectedResetAt),
    };
    // Before 30m TTL, normal wake stays quiet; early wake wakes through auto-snooze.
    assert.isNull(limitRecoveryCommand(armed, true, nowMs, true, false));
    const earlyResume = limitRecoveryCommand(armed, true, nowMs, true, true);
    assert.equal(earlyResume?.type, "message.dispatch");

    // Manual snooze to a different timestamp blocks even early wake.
    const manuallySnoozed: ProjectionStore.ProjectionLimitRecoveryCandidate = {
      ...armed,
      snoozedUntil: DateTime.makeUnsafe(nowMs + 2 * HOUR_MS),
    };
    assert.isNull(limitRecoveryCommand(manuallySnoozed, true, nowMs, true, true));

    // At 30m TTL, standard wake resumes automatically.
    const dueMs = DateTime.toEpochMillis(failedAt) + MISSING_USAGE_LIMIT_RESET_TTL_MS;
    const dueResume = limitRecoveryCommand(armed, true, dueMs, true, false);
    assert.equal(dueResume?.type, "message.dispatch");
  });
});

describe("earlyRecoverableInstanceIds", () => {
  const makeProvider = (input: {
    readonly id: string;
    readonly driver: "codex" | "claudeAgent";
    readonly group?: string;
    readonly usedPercent?: number;
    readonly resetsAt?: string;
    readonly enabled?: boolean;
  }): ServerProvider =>
    ({
      provider: ProviderDriverKind.make(input.driver),
      driver: ProviderDriverKind.make(input.driver),
      instanceId: ProviderInstanceId.make(input.id),
      displayName: input.id,
      enabled: input.enabled ?? true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-10-19T12:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
      ...(input.group === undefined ? {} : { continuation: { groupKey: input.group } }),
      ...(input.usedPercent === undefined
        ? {}
        : {
            usageLimits: {
              checkedAt: "2026-10-19T12:00:00.000Z",
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "Session",
                  usedPercent: input.usedPercent,
                  resetsAt: input.resetsAt ?? "2026-10-19T15:00:00.000Z",
                },
              ],
            },
          }),
    }) as ServerProvider;

  it("identifies instances with healthy pool or fallback peers while skipping blocked, exhausted, and egress-blocked peers", () => {
    const codexA = makeProvider({
      id: "codex-a",
      driver: "codex",
      group: "pool",
      usedPercent: 100,
    });
    const codexB = makeProvider({ id: "codex-b", driver: "codex", group: "pool", usedPercent: 20 });
    const claudeA = makeProvider({ id: "claude-a", driver: "claudeAgent", usedPercent: 100 });
    const claudeEgress = makeProvider({
      id: "claude-egress",
      driver: "claudeAgent",
      usedPercent: 10,
    });
    const claudeExhausted = makeProvider({
      id: "claude-exhausted",
      driver: "claudeAgent",
      usedPercent: 100,
    });
    const claudeHealthy = makeProvider({
      id: "claude-healthy",
      driver: "claudeAgent",
      usedPercent: 15,
    });

    const baseSettings = {
      codexQuotaPoolEnabled: true,
      providerFallbackEnabled: true,
      providerFallbackChains: {
        [ProviderInstanceId.make("claude-a")]: [
          ProviderInstanceId.make("claude-egress"),
          ProviderInstanceId.make("claude-exhausted"),
        ],
      },
      providerInstances: {
        [ProviderInstanceId.make("claude-egress")]: {
          environment: [{ name: "HTTPS_PROXY", value: "http://127.0.0.1:12451", sensitive: false }],
        },
      },
    } as unknown as Parameters<typeof earlyRecoverableInstanceIds>[0]["settings"];

    const recoverable = earlyRecoverableInstanceIds({
      providers: [codexA, codexB, claudeA, claudeEgress, claudeExhausted, claudeHealthy],
      settings: baseSettings,
      blockedInstanceIds: new Set(),
      egressBlockedPorts: new Set([12451]),
      nowMs,
    });
    assert.deepEqual([...recoverable], ["codex-a"]);

    // Adding a healthy fallback peer makes claude-a early-recoverable too; blocking codex-b excludes codex-a.
    const recoverableWithHealthyClaude = earlyRecoverableInstanceIds({
      providers: [codexA, codexB, claudeA, claudeEgress, claudeExhausted, claudeHealthy],
      settings: {
        ...baseSettings,
        providerFallbackChains: {
          [ProviderInstanceId.make("claude-a")]: [
            ProviderInstanceId.make("claude-egress"),
            ProviderInstanceId.make("claude-healthy"),
          ],
        },
      },
      blockedInstanceIds: new Set([ProviderInstanceId.make("codex-b")]),
      egressBlockedPorts: new Set([12451]),
      nowMs,
    });
    assert.deepEqual([...recoverableWithHealthyClaude], ["claude-a"]);
  });
});

it.effect("wakes early via ProviderRegistry.streamChanges when a fallback peer recovers", () =>
  Effect.gen(function* () {
    const startIso = "2026-10-19T12:00:00.000Z";
    const startMs = Date.parse(startIso);
    const futureResetIso = "2026-10-19T16:00:00.000Z";
    yield* TestClock.setTime(startMs);

    const claudeAId = ProviderInstanceId.make("claude-a");
    const claudeBId = ProviderInstanceId.make("claude-b");
    const threadId = ThreadId.make("thread:early-wake");
    const runId = RunId.make("run:early-wake");
    const rootNodeId = NodeId.make("node:early-wake");

    let peerUsedPercent = 100;
    const providerChanges = yield* Queue.unbounded<ReadonlyArray<ServerProvider>>();
    const dispatched = yield* Queue.unbounded<OrchestrationV2ServerCommand>();
    const currentProviders = (): ReadonlyArray<ServerProvider> =>
      [
        {
          provider: ProviderDriverKind.make("claudeAgent"),
          driver: ProviderDriverKind.make("claudeAgent"),
          instanceId: claudeAId,
          displayName: "Claude A",
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: startIso,
          models: [],
          slashCommands: [],
          skills: [],
          usageLimits: {
            checkedAt: startIso,
            windows: [
              {
                id: "five_hour",
                kind: "session",
                label: "5h",
                usedPercent: 100,
                resetsAt: futureResetIso,
              },
            ],
          },
        },
        {
          provider: ProviderDriverKind.make("claudeAgent"),
          driver: ProviderDriverKind.make("claudeAgent"),
          instanceId: claudeBId,
          displayName: "Claude B",
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: startIso,
          models: [],
          slashCommands: [],
          skills: [],
          usageLimits: {
            checkedAt: startIso,
            windows: [
              {
                id: "five_hour",
                kind: "session",
                label: "5h",
                usedPercent: peerUsedPercent,
                resetsAt: futureResetIso,
              },
            ],
          },
        },
      ] as unknown as ReadonlyArray<ServerProvider>;

    const dbLayer = SqlitePersistence.layerMemory;
    const projectionLayer = ProjectionStore.layer.pipe(Layer.provideMerge(dbLayer));
    const workerDeps = Layer.mergeAll(
      projectionLayer,
      Scheduler.layer,
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.sync(currentProviders),
        streamChanges: Stream.fromQueue(providerChanges),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        dispatch: (command) => Queue.offer(dispatched, command).pipe(Effect.as({} as never)),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({
        streamDomainEvents: Stream.never,
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed({
          autoResumeLimitedThreads: true,
          snoozeLimitedThreads: true,
          codexQuotaPoolEnabled: false,
          providerFallbackEnabled: true,
          providerFallbackChains: { [claudeAId]: [claudeBId] },
          providerInstances: {},
        } as never),
        streamChanges: Stream.never,
      }),
    );

    yield* Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const now = DateTime.makeUnsafe(startMs);
      yield* projections.apply({
        id: EventId.make("ev:early:thread"),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:early-wake"),
          title: "Early wake",
          providerInstanceId: claudeAId,
          modelSelection: { instanceId: claudeAId, model: "claude-opus-5-6" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
          limitRecovery: {
            runId,
            resetAt: futureResetIso,
            autoResume: true,
            snooze: true,
            requestId: CommandId.make("req:early"),
          },
          snoozedUntil: DateTime.makeUnsafe(futureResetIso),
        },
      });
      yield* projections.apply({
        id: EventId.make("ev:early:run"),
        type: "run.created",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId: claudeAId,
          modelSelection: { instanceId: claudeAId, model: "claude-opus-5-6" },
          providerThreadId: null,
          userMessageId: MessageId.make("msg:early"),
          rootNodeId,
          activeAttemptId: null,
          status: "failed",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
        },
      });
      yield* projections.apply({
        id: EventId.make("ev:early:err"),
        type: "turn-item.updated",
        threadId,
        runId,
        nodeId: rootNodeId,
        occurredAt: now,
        payload: {
          id: TurnItemId.make("item:early:err"),
          threadId,
          runId,
          nodeId: rootNodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          type: "error",
          status: "failed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          failure: {
            class: "usage_limit",
            code: "usage_limit",
            message: "Rate limited",
            retryable: true,
            resetAt: futureResetIso,
          },
        },
      });

      // Start worker after seeding projection so initial sweep sees peer exhausted and parks idle.
      yield* Layer.build(UsageLimitRecoveryWorker.layer);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("5 seconds");
      assert.equal(yield* Queue.size(dispatched), 0);

      // Peer recovers -> ProviderRegistry.streamChanges invalidates idle hint -> worker wakes early!
      peerUsedPercent = 10;
      yield* Queue.offer(providerChanges, currentProviders());
      yield* Effect.yieldNow;
      yield* TestClock.adjust("5 seconds");
      yield* TestClock.adjust("5 seconds");
      const cmd = yield* Queue.take(dispatched);
      assert.equal(cmd.type, "message.dispatch");
      if (cmd.type === "message.dispatch") {
        assert.equal(cmd.threadId, threadId);
        assert.equal(cmd.usageLimitContinuationOfRunId, runId);
        assert.equal(cmd.usageLimitRecoveryRequestId, "req:early");
      }
    }).pipe(Effect.scoped, Effect.provide(workerDeps));
  }),
);
