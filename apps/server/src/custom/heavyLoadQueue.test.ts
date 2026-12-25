// @effect-diagnostics nodeBuiltinImport:off - Persistence tests create and inspect temporary config files on disk.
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
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { HEAVY_LOAD_QUEUE_API_BASE, makeHeavyLoadQueueRoutes } from "./heavyLoadQueueRoute.ts";
import {
  DEFAULT_MAX_HEAVY_CONCURRENT,
  HeavyLoadQueueService,
  classifyHeavyLoadRun,
  layer as heavyLoadQueueLayer,
  makeHeavyLoadQueueService,
  parseMaxHeavyConcurrent,
} from "./heavyLoadQueueService.ts";

const INSTANCE_ID = ProviderInstanceId.make("provider_test");

function readMaxHeavyConcurrentEnv(): string | undefined {
  return process.env.T3CODE_MAX_HEAVY_CONCURRENT;
}

function writeMaxHeavyConcurrentEnv(value: string | undefined): void {
  if (value === undefined) {
    delete process.env.T3CODE_MAX_HEAVY_CONCURRENT;
  } else {
    process.env.T3CODE_MAX_HEAVY_CONCURRENT = value;
  }
}

function heavySelection(model = "claude-opus-4-6", effort?: string) {
  return {
    instanceId: INSTANCE_ID,
    model,
    ...(effort === undefined ? {} : { options: [{ id: "reasoningEffort", value: effort }] }),
  };
}

function buildRouteTestHandler(
  service: HeavyLoadQueueService["Service"],
  credential: "operate" | "read" | "none",
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("hlq-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const services = Layer.mergeAll(
    Layer.succeed(HeavyLoadQueueService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    makeHeavyLoadQueueRoutes().pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("heavy-load classification and config", () => {
  it("parses and clamps T3CODE_MAX_HEAVY_CONCURRENT with default 3", () => {
    expect(DEFAULT_MAX_HEAVY_CONCURRENT).toBe(3);
    expect(parseMaxHeavyConcurrent(undefined)).toBe(3);
    expect(parseMaxHeavyConcurrent("")).toBe(3);
    expect(parseMaxHeavyConcurrent("abc")).toBe(3);
    expect(parseMaxHeavyConcurrent("0")).toBe(1);
    expect(parseMaxHeavyConcurrent("1")).toBe(1);
    expect(parseMaxHeavyConcurrent("4")).toBe(4);
    expect(parseMaxHeavyConcurrent("99")).toBe(8);
  });

  it("classifies high-effort, extended-thinking, and flagship models as heavy while bypassing light models", () => {
    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "claude-sonnet-4-5",
          options: [{ id: "reasoningEffort", value: "xhigh" }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "high_effort", effort: "xhigh" });

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "gemini-2.5-flash",
          options: [{ id: "thinkingLevel", value: "medium-high" }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "high_effort", effort: "medium-high" });

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "claude-sonnet-4-5",
          options: [{ id: "extendedThinking", value: true }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "extended_thinking" });

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "claude-sonnet-4-5",
          options: [{ id: "thinkingBudget", value: "16000" }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "extended_thinking" });

    for (const model of [
      "claude-opus-4-6",
      "gpt-6.2-astra",
      "gemini-2.5-pro",
      "gemini-pro-orchestrator-neon",
      "o1",
      "o3",
      "gpt-5.4",
    ]) {
      expect(classifyHeavyLoadRun({ modelSelection: { model } }).isHeavy).toBe(true);
    }

    for (const model of [
      "claude-haiku-4-5",
      "gpt-5-mini",
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "o3-mini",
      "replay",
      "claude-sonnet-4-5",
    ]) {
      expect(classifyHeavyLoadRun({ modelSelection: { model } }).isHeavy).toBe(false);
    }

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "claude-opus-4-6",
          options: [{ id: "effort", value: "low" }],
        },
      }).isHeavy,
    ).toBe(false);

    // gpt-6.2-sol is exempt at default/low/medium effort, but still protected on high effort or extended thinking.
    for (const options of [
      undefined,
      [{ id: "reasoningEffort", value: "low" }],
      [{ id: "reasoningEffort", value: "minimal" }],
      [{ id: "reasoningEffort", value: "medium" }],
    ]) {
      expect(
        classifyHeavyLoadRun({
          modelSelection: {
            model: "gpt-6.2-sol",
            ...(options === undefined ? {} : { options }),
          },
        }),
      ).toMatchObject({ isHeavy: false, reason: null, model: "gpt-6.2-sol" });
    }

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "high_effort", effort: "high", model: "gpt-6.2-sol" });

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "xhigh" }],
        },
      }),
    ).toMatchObject({
      isHeavy: true,
      reason: "high_effort",
      effort: "xhigh",
      model: "gpt-6.2-sol",
    });

    expect(
      classifyHeavyLoadRun({
        modelSelection: {
          model: "gpt-6.2-sol",
          options: [{ id: "extendedThinking", value: true }],
        },
      }),
    ).toMatchObject({ isHeavy: true, reason: "extended_thinking", model: "gpt-6.2-sol" });

    // Other flagship models keep flagship protection at medium/default effort.
    for (const model of ["claude-opus-4-6", "gpt-6.2-astra"]) {
      expect(
        classifyHeavyLoadRun({
          modelSelection: {
            model,
            options: [{ id: "reasoningEffort", value: "medium" }],
          },
        }),
      ).toMatchObject({ isHeavy: true, reason: "flagship_model", effort: "medium", model });
    }
  });

  it("exempts Antigravity (AGY) runs regardless of flagship model or extra thinking effort", () => {
    for (const selection of [
      {
        provider: "antigravity",
        model: "gemini-pro-orchestrator-neon",
        options: [{ id: "thinkingLevel", value: "extra" }],
      },
      {
        provider: "Antigravity",
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      {
        instanceId: "antigravity",
        model: "claude-opus-4-6",
        options: [{ id: "extendedThinking", value: true }],
      },
      {
        instanceId: "antigravity-personal",
        model: "gemini-pro-orchestrator",
        options: [{ id: "effort", value: "extra" }],
      },
      {
        instanceId: "provider-instance:antigravity:work",
        model: "gemini-pro-orchestrator-neon",
        options: [{ id: "thinkingLevel", value: "extra" }],
      },
    ]) {
      expect(classifyHeavyLoadRun({ modelSelection: selection })).toEqual({
        isHeavy: false,
        reason: null,
        effort: null,
        model: selection.model,
      });
    }
  });
});

describe("HeavyLoadQueueService", () => {
  it.effect("bypasses Antigravity (AGY) runs without consuming concurrency slots", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });
        const heavy = yield* queue.acquire({
          threadId: ThreadId.make("t-heavy-slot"),
          runId: RunId.make("r-heavy-slot"),
          title: "Codex heavy",
          modelSelection: heavySelection("gpt-6.2-astra"),
        });
        expect(heavy.status).toBe("acquired");

        const agyByProvider = yield* queue.acquire({
          threadId: ThreadId.make("t-agy-1"),
          runId: RunId.make("r-agy-1"),
          title: "AGY neon extra",
          modelSelection: {
            provider: "antigravity",
            instanceId: "provider-instance:antigravity:default",
            model: "gemini-pro-orchestrator-neon",
            options: [{ id: "thinkingLevel", value: "extra" }],
          },
        });
        expect(agyByProvider).toEqual({
          status: "bypassed",
          ticketId: null,
          classification: {
            isHeavy: false,
            reason: null,
            effort: null,
            model: "gemini-pro-orchestrator-neon",
          },
        });

        const snapshot = yield* queue.getStatus;
        expect(snapshot.active).toHaveLength(1);
        expect(snapshot.queued).toHaveLength(0);
      }),
    ),
  );
  it.effect("enforces maxConcurrent=2 and promotes waiting runs in FIFO order", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 2 });

        const light = yield* queue.acquire({
          threadId: ThreadId.make("t-light"),
          runId: RunId.make("r-light"),
          title: "Light task",
          modelSelection: { instanceId: INSTANCE_ID, model: "gpt-5-mini" },
        });
        expect(light.status).toBe("bypassed");

        const first = yield* queue.acquire({
          threadId: ThreadId.make("t-1"),
          runId: RunId.make("r-1"),
          title: "Heavy 1",
          modelSelection: heavySelection("claude-opus-4-6"),
        });
        const second = yield* queue.acquire({
          threadId: ThreadId.make("t-2"),
          runId: RunId.make("r-2"),
          title: "Heavy 2",
          modelSelection: { ...heavySelection("gpt-6.2-astra"), instanceId: "second" },
        });
        expect(first.status).toBe("acquired");
        expect(second.status).toBe("acquired");

        const thirdFiber = yield* Effect.forkChild(
          queue.acquire({
            threadId: ThreadId.make("t-3"),
            runId: RunId.make("r-3"),
            title: "Heavy 3",
            modelSelection: heavySelection("gemini-2.5-pro"),
          }),
        );
        const fourthFiber = yield* Effect.forkChild(
          queue.acquire({
            threadId: ThreadId.make("t-4"),
            runId: RunId.make("r-4"),
            title: "Heavy 4",
            modelSelection: { ...heavySelection("o3"), instanceId: "second" },
          }),
        );
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;

        const queuedStatus = yield* queue.getStatus;
        expect(queuedStatus.maxConcurrent).toBe(2);
        expect(queuedStatus.active).toHaveLength(2);
        expect(queuedStatus.queued.map((item) => [item.threadId, item.position])).toEqual([
          [ThreadId.make("t-3"), 1],
          [ThreadId.make("t-4"), 2],
        ]);

        // Release slot 1 -> Heavy 3 promotes, Heavy 4 moves to position 1
        yield* queue.release({ runId: RunId.make("r-1") });
        const thirdResult = yield* Fiber.join(thirdFiber);
        expect(thirdResult.status).toBe("acquired");

        const afterPromote = yield* queue.getStatus;
        expect(afterPromote.active).toHaveLength(2);
        expect(afterPromote.queued.map((item) => [item.threadId, item.position])).toEqual([
          [ThreadId.make("t-4"), 1],
        ]);

        yield* queue.release({ runId: RunId.make("r-2") });
        const fourthResult = yield* Fiber.join(fourthFiber);
        expect(fourthResult.status).toBe("acquired");

        yield* queue.release({ runId: RunId.make("r-3") });
        yield* queue.release({ runId: RunId.make("r-4") });
        const emptyStatus = yield* queue.getStatus;
        expect(emptyStatus.active).toHaveLength(0);
        expect(emptyStatus.queued).toHaveLength(0);
      }),
    ),
  );

  it.effect("bypasses delegated children when an ancestor holds a heavy slot (no deadlock)", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });
        const parentId = ThreadId.make("t-parent");
        const childId = ThreadId.make("t-child");
        const grandchildId = ThreadId.make("t-grandchild");

        const parent = yield* queue.acquire({
          threadId: parentId,
          runId: RunId.make("r-parent"),
          title: "Parent",
          modelSelection: heavySelection("claude-opus-4-6"),
        });
        expect(parent.status).toBe("acquired");

        const child = yield* queue.acquire({
          threadId: childId,
          runId: RunId.make("r-child"),
          title: "Child",
          modelSelection: heavySelection("gpt-6.2-astra"),
          ancestorThreadIds: [parentId],
        });
        expect(child.status).toBe("acquired");
        if (child.status === "acquired") {
          expect(child.bypassed).toBe(true);
        }

        const grandchild = yield* queue.acquire({
          threadId: grandchildId,
          runId: RunId.make("r-grandchild"),
          title: "Grandchild",
          modelSelection: heavySelection("o3"),
          ancestorThreadIds: [childId, parentId],
        });
        expect(grandchild.status).toBe("acquired");
        if (grandchild.status === "acquired") {
          expect(grandchild.bypassed).toBe(true);
        }

        yield* queue.release({ runId: RunId.make("r-grandchild") });
        yield* queue.release({ runId: RunId.make("r-child") });
        yield* queue.release({ runId: RunId.make("r-parent") });
      }),
    ),
  );

  it.effect(
    "supports prioritize (immediate bypass), cancel, watchAbort, and fiber interruption",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });

          yield* queue.acquire({
            threadId: ThreadId.make("t-active"),
            runId: RunId.make("r-active"),
            title: "Active",
            modelSelection: heavySelection(),
          });

          const abortDeferred = yield* Deferred.make<void>();
          const q1Fiber = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-q1"),
              runId: RunId.make("r-q1"),
              title: "Queued 1",
              modelSelection: heavySelection(),
            }),
          );
          const q2Fiber = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-q2"),
              runId: RunId.make("r-q2"),
              title: "Queued 2",
              modelSelection: { ...heavySelection(), instanceId: "second" },
            }),
          );
          const q3Fiber = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-q3"),
              runId: RunId.make("r-q3"),
              title: "Queued 3",
              modelSelection: heavySelection(),
              watchAbort: Deferred.await(abortDeferred),
            }),
          );
          const q4Fiber = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-q4"),
              runId: RunId.make("r-q4"),
              title: "Queued 4",
              modelSelection: heavySelection(),
            }),
          );
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          // Prioritize q2 directly -> immediate bypass start
          const prioritized = yield* queue.prioritize({ threadId: ThreadId.make("t-q2") });
          expect(prioritized.found).toBe(true);
          const q2Outcome = yield* Fiber.join(q2Fiber);
          expect(q2Outcome.status).toBe("acquired");
          if (q2Outcome.status === "acquired") {
            expect(q2Outcome.bypassed).toBe(true);
          }

          // Cancel q1 -> returns cancelled immediately
          const cancelled = yield* queue.cancel({ threadId: ThreadId.make("t-q1") });
          expect(cancelled.cancelledCount).toBe(1);
          const q1Outcome = yield* Fiber.join(q1Fiber);
          expect(q1Outcome.status).toBe("cancelled");

          // Trigger watchAbort on q3 -> aborts cleanly
          yield* Deferred.succeed(abortDeferred, undefined);
          const q3Outcome = yield* Fiber.join(q3Fiber);
          expect(q3Outcome.status).toBe("cancelled");

          // Interrupt q4 fiber -> cleaned up without hanging or leaking
          yield* Fiber.interrupt(q4Fiber);
          const afterAll = yield* queue.getStatus;
          expect(afterAll.queued).toHaveLength(0);
          expect(afterAll.active).toHaveLength(2);

          yield* queue.release({ threadId: ThreadId.make("t-active") });
          yield* queue.release({ threadId: ThreadId.make("t-q2") });
          expect((yield* queue.getStatus).active).toHaveLength(0);
        }),
      ),
  );

  it.effect("evicts expired active slots via safety TTL and promotes waiters", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 1, slotTtlMs: 5_000 });

        yield* queue.acquire({
          threadId: ThreadId.make("t-stalled"),
          runId: RunId.make("r-stalled"),
          title: "Stalled",
          modelSelection: heavySelection(),
        });

        const waiterFiber = yield* Effect.forkChild(
          queue.acquire({
            threadId: ThreadId.make("t-next"),
            runId: RunId.make("r-next"),
            title: "Next",
            modelSelection: heavySelection(),
          }),
        );
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        expect((yield* queue.getStatus).queued).toHaveLength(1);

        yield* TestClock.adjust(Duration.seconds(6));
        const outcome = yield* Fiber.join(waiterFiber);
        expect(outcome.status).toBe("acquired");

        const status = yield* queue.getStatus;
        expect(status.active.map((item) => item.threadId)).toEqual([ThreadId.make("t-next")]);
        expect(status.queued).toHaveLength(0);
      }),
    ),
  );

  it.effect(
    "renews active slot lease via heartbeat beyond initial slotTtlMs without broadcasting and evicts after heartbeats stop",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const queue = yield* makeHeavyLoadQueueService({
            maxConcurrent: 1,
            leaseTtlMs: 5_000,
          });
          let listenerCalls = 0;
          const unsubscribe = queue.subscribe(() => {
            listenerCalls += 1;
          });

          try {
            // gpt-6.2-sol medium bypasses even when slots are contended; high acquires a slot.
            const solMedium = yield* queue.acquire({
              threadId: ThreadId.make("t-sol-med"),
              runId: RunId.make("r-sol-med"),
              title: "Sol Medium",
              modelSelection: heavySelection("gpt-6.2-sol", "medium"),
            });
            expect(solMedium.status).toBe("bypassed");

            const active = yield* queue.acquire({
              threadId: ThreadId.make("t-hb-1"),
              runId: RunId.make("r-hb-1"),
              title: "Long Running Sol High",
              modelSelection: heavySelection("gpt-6.2-sol", "high"),
            });
            expect(active.status).toBe("acquired");
            const activeTicketId = active.status === "acquired" ? active.ticketId : "";

            const waiterFiber = yield* Effect.forkChild(
              queue.acquire({
                threadId: ThreadId.make("t-hb-2"),
                runId: RunId.make("r-hb-2"),
                title: "Queued Waiter",
                modelSelection: heavySelection("gpt-6.2-astra"),
              }),
            );
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;

            const broadcastCountBeforeHeartbeat = listenerCalls;

            // Renew at 3s and 6s -> survives well past initial 5s leaseTtlMs without extra broadcasts.
            yield* TestClock.adjust(Duration.seconds(3));
            expect(yield* queue.heartbeat({ runId: RunId.make("r-hb-1") })).toBe(true);
            expect(listenerCalls).toBe(broadcastCountBeforeHeartbeat);

            yield* TestClock.adjust(Duration.seconds(3));
            const stillActiveAt6s = yield* queue.getStatus;
            expect(stillActiveAt6s.active.map((item) => item.runId)).toEqual([
              RunId.make("r-hb-1"),
            ]);
            expect(stillActiveAt6s.queued).toHaveLength(1);

            expect(yield* queue.heartbeat({ ticketId: activeTicketId })).toBe(true);
            expect(listenerCalls).toBe(broadcastCountBeforeHeartbeat);

            yield* TestClock.adjust(Duration.seconds(3));
            const stillActiveAt9s = yield* queue.getStatus;
            expect(stillActiveAt9s.active.map((item) => item.runId)).toEqual([
              RunId.make("r-hb-1"),
            ]);
            expect(stillActiveAt9s.queued).toHaveLength(1);

            // Stop heartbeating -> expires 5s after the 6s heartbeat (at t=11s) and promotes waiter.
            yield* TestClock.adjust(Duration.seconds(3));
            const promotedOutcome = yield* Fiber.join(waiterFiber);
            expect(promotedOutcome.status).toBe("acquired");

            const afterExpiry = yield* queue.getStatus;
            expect(afterExpiry.active.map((item) => item.runId)).toEqual([RunId.make("r-hb-2")]);
            expect(afterExpiry.queued).toHaveLength(0);
            expect(afterExpiry.active[0]!.enqueuedAtMs).toBeLessThan(
              afterExpiry.active[0]!.startedAtMs,
            );
            expect(yield* queue.heartbeat({ runId: RunId.make("r-hb-1") })).toBe(false);
          } finally {
            unsubscribe();
          }
        }),
      ),
  );

  it.effect("does not change the queue config or release slots when persistence fails", () =>
    Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hlq-failed-write-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    ).pipe(
      Effect.flatMap((stateDir) =>
        Effect.gen(function* () {
          const queue = yield* makeHeavyLoadQueueService({
            stateDir,
            enabled: true,
            maxConcurrent: 1,
          });
          const before = yield* queue.getStatus;
          yield* Effect.promise(() =>
            NodeFSP.mkdir(NodePath.join(stateDir, "heavy-load-queue.json")),
          );
          const failure = yield* queue
            .updateConfig({ enabled: false, maxConcurrent: 2 })
            .pipe(Effect.flip);
          expect(failure._tag).toBe("HeavyLoadQueuePersistenceError");
          expect(yield* queue.getStatus).toEqual(before);
        }),
      ),
    ),
  );

  it.live(
    "persists config to stateDir, reloads after restart, and degrades gracefully on corrupt JSON",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const tempDir = yield* Effect.promise(() =>
            NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hlq-config-test-")),
          );
          const previousEnv = readMaxHeavyConcurrentEnv();
          try {
            writeMaxHeavyConcurrentEnv(undefined);
            const initialDefault = yield* makeHeavyLoadQueueService({ stateDir: tempDir });
            expect(yield* initialDefault.getConfig).toEqual({
              enabled: true,
              maxConcurrent: 3,
            });

            // Falls back to T3CODE_MAX_HEAVY_CONCURRENT when file does not exist yet
            writeMaxHeavyConcurrentEnv("5");
            const envFallback = yield* makeHeavyLoadQueueService({ stateDir: tempDir });
            expect(yield* envFallback.getConfig).toEqual({
              enabled: true,
              maxConcurrent: 5,
            });

            // Persist updated config and verify file content + reload overrides env var
            const updatedSnapshot = yield* envFallback.updateConfig({
              enabled: false,
              maxConcurrent: 6,
            });
            expect(updatedSnapshot.enabled).toBe(false);
            expect(updatedSnapshot.maxConcurrent).toBe(6);

            const rawDisk = yield* Effect.promise(() =>
              NodeFSP.readFile(NodePath.join(tempDir, "heavy-load-queue.json"), "utf8"),
            );
            expect(JSON.parse(rawDisk)).toEqual({ enabled: false, maxConcurrent: 6 });

            writeMaxHeavyConcurrentEnv("2");
            const reloaded = yield* makeHeavyLoadQueueService({ stateDir: tempDir });
            expect(yield* reloaded.getConfig).toEqual({
              enabled: false,
              maxConcurrent: 6,
            });

            // Corrupt JSON degrades gracefully without crashing
            yield* Effect.promise(() =>
              NodeFSP.writeFile(NodePath.join(tempDir, "heavy-load-queue.json"), "{not-valid-json"),
            );
            writeMaxHeavyConcurrentEnv(undefined);
            const recovered = yield* makeHeavyLoadQueueService({ stateDir: tempDir });
            expect(yield* recovered.getConfig).toEqual({
              enabled: true,
              maxConcurrent: 3,
            });
          } finally {
            writeMaxHeavyConcurrentEnv(previousEnv);
            yield* Effect.promise(() => NodeFSP.rm(tempDir, { recursive: true, force: true }));
          }
        }),
      ),
  );

  it.live("reads stateDir automatically from ServerConfig in layer", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const queue = yield* HeavyLoadQueueService;
      const snapshot = yield* queue.updateConfig({ enabled: true, maxConcurrent: 4 });
      expect(snapshot.maxConcurrent).toBe(4);
      const persisted = yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(serverConfig.stateDir, "heavy-load-queue.json"), "utf8"),
      );
      expect(JSON.parse(persisted)).toEqual({ enabled: true, maxConcurrent: 4 });
    }).pipe(
      Effect.provide(
        heavyLoadQueueLayer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "hlq-layer-" })),
          Layer.provide(NodeServices.layer),
        ),
      ),
    ),
  );

  it.effect(
    "applies live config updates without restart: disabling wakes all waiters, raising promotes FIFO, lowering keeps active runs intact",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const queue = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });

          const r1 = yield* queue.acquire({
            threadId: ThreadId.make("t-live-1"),
            runId: RunId.make("r-live-1"),
            title: "Active 1",
            modelSelection: heavySelection(),
          });
          expect(r1.status).toBe("acquired");

          const f2 = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-live-2"),
              runId: RunId.make("r-live-2"),
              title: "Queued 2",
              modelSelection: { ...heavySelection(), instanceId: "second" },
            }),
          );
          const f3 = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-live-3"),
              runId: RunId.make("r-live-3"),
              title: "Queued 3",
              modelSelection: heavySelection(),
            }),
          );
          const f4 = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-live-4"),
              runId: RunId.make("r-live-4"),
              title: "Queued 4",
              modelSelection: heavySelection(),
            }),
          );
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect((yield* queue.getStatus).queued).toHaveLength(3);

          // Raising maxConcurrent from 1 -> 2 promotes only the first waiter (FIFO)
          const raised = yield* queue.updateConfig({ maxConcurrent: 2 });
          expect(raised.maxConcurrent).toBe(2);
          expect(raised.active).toHaveLength(2);
          expect(raised.queued.map((item) => item.threadId)).toEqual([
            ThreadId.make("t-live-3"),
            ThreadId.make("t-live-4"),
          ]);
          expect((yield* Fiber.join(f2)).status).toBe("acquired");

          // Lowering maxConcurrent from 2 -> 1 keeps both active runs undisturbed
          const lowered = yield* queue.updateConfig({ maxConcurrent: 1 });
          expect(lowered.maxConcurrent).toBe(1);
          expect(lowered.active).toHaveLength(2);
          expect(lowered.queued).toHaveLength(2);

          // Disabling protection wakes all remaining queued waiters immediately
          const disabled = yield* queue.updateConfig({ enabled: false });
          expect(disabled.enabled).toBe(false);
          expect(disabled.queued).toHaveLength(0);
          expect(disabled.active).toHaveLength(4);
          expect((yield* Fiber.join(f3)).status).toBe("acquired");
          expect((yield* Fiber.join(f4)).status).toBe("acquired");

          // New heavy runs while disabled pass through immediately without queueing
          const r5 = yield* queue.acquire({
            threadId: ThreadId.make("t-live-5"),
            runId: RunId.make("r-live-5"),
            title: "Bypassed 5",
            modelSelection: heavySelection(),
          });
          expect(r5.status).toBe("acquired");
          if (r5.status === "acquired") {
            expect(r5.bypassed).toBe(true);
          }

          // Re-enabling protection keeps active runs intact and queues subsequent heavy runs
          const reEnabled = yield* queue.updateConfig({ enabled: true, maxConcurrent: 2 });
          expect(reEnabled.enabled).toBe(true);
          expect(reEnabled.maxConcurrent).toBe(2);
          expect(reEnabled.active).toHaveLength(5);

          const f6 = yield* Effect.forkChild(
            queue.acquire({
              threadId: ThreadId.make("t-live-6"),
              runId: RunId.make("r-live-6"),
              title: "Queued 6",
              modelSelection: heavySelection(),
            }),
          );
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect((yield* queue.getStatus).queued.map((item) => item.threadId)).toEqual([
            ThreadId.make("t-live-6"),
          ]);

          yield* queue.cancel({ threadId: ThreadId.make("t-live-6") });
          expect((yield* Fiber.join(f6)).status).toBe("cancelled");
        }),
      ),
  );
});

describe("HeavyLoadQueueRoute HTTP & SSE", () => {
  it.live("enforces auth scopes, serves status/SSE snapshots, and handles prioritize/cancel", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const service = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });
        const unauth = buildRouteTestHandler(service, "none");
        const readOnly = buildRouteTestHandler(service, "read");
        const operator = buildRouteTestHandler(service, "operate");

        try {
          const unauthRes = yield* Effect.promise(() =>
            unauth.handler(new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/status`)),
          );
          expect(unauthRes.status).toBe(401);

          const readStatusRes = yield* Effect.promise(() =>
            readOnly.handler(new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/status`)),
          );
          expect(readStatusRes.status).toBe(200);
          const initialJson = (yield* Effect.promise(() => readStatusRes.json())) as {
            ok: boolean;
            enabled: boolean;
            maxConcurrent: number;
            active: unknown[];
            queued: unknown[];
          };
          expect(initialJson).toMatchObject({
            ok: true,
            enabled: true,
            maxConcurrent: 1,
            active: [],
            queued: [],
          });

          // PUT /config auth & validation checks
          const unauthPut = yield* Effect.promise(() =>
            unauth.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/config`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ maxConcurrent: 4 }),
              }),
            ),
          );
          expect(unauthPut.status).toBe(401);

          const forbiddenPut = yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/config`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ maxConcurrent: 4 }),
              }),
            ),
          );
          expect(forbiddenPut.status).toBe(403);

          for (const invalidBody of [
            {},
            { maxConcurrent: 0 },
            { maxConcurrent: 9 },
            { maxConcurrent: 2.5 },
            { maxConcurrent: "3" },
            { enabled: "yes" },
          ]) {
            const invalidPut = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/config`, {
                  method: "PUT",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(invalidBody),
                }),
              ),
            );
            expect(invalidPut.status).toBe(400);
          }

          const forbiddenPost = yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/prioritize`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ threadId: "t-1" }),
              }),
            ),
          );
          expect(forbiddenPost.status).toBe(403);

          const badBodyPost = yield* Effect.promise(() =>
            operator.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/cancel`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({}),
              }),
            ),
          );
          expect(badBodyPost.status).toBe(400);

          // Acquire one active slot and queue a second run, then verify SSE & POST cancel
          yield* service.acquire({
            threadId: ThreadId.make("t-http-1"),
            runId: RunId.make("r-http-1"),
            title: "HTTP Active",
            modelSelection: heavySelection(),
          });
          const queuedFiber = yield* Effect.forkChild(
            service.acquire({
              threadId: ThreadId.make("t-http-2"),
              runId: RunId.make("r-http-2"),
              title: "HTTP Queued",
              modelSelection: heavySelection(),
            }),
          );
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          const sseRes = yield* Effect.promise(() =>
            readOnly.handler(new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/events`)),
          );
          expect(sseRes.status).toBe(200);
          expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
          const reader = sseRes.body!.getReader();
          const firstChunk = yield* Effect.promise(() => reader.read());
          const firstText = new TextDecoder().decode(firstChunk.value);
          expect(firstText).toContain("event: snapshot");
          expect(firstText).toContain("t-http-2");

          const cancelRes = yield* Effect.promise(() =>
            operator.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/cancel`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ threadId: "t-http-2" }),
              }),
            ),
          );
          expect(cancelRes.status).toBe(200);
          const cancelJson = (yield* Effect.promise(() => cancelRes.json())) as {
            ok: boolean;
            cancelled: boolean;
            queued: unknown[];
          };
          expect(cancelJson.ok).toBe(true);
          expect(cancelJson.cancelled).toBe(true);
          expect(cancelJson.queued).toHaveLength(0);

          const queuedOutcome = yield* Fiber.join(queuedFiber);
          expect(queuedOutcome.status).toBe("cancelled");

          const secondChunk = yield* Effect.promise(() => reader.read());
          const secondText = new TextDecoder().decode(secondChunk.value);
          expect(secondText).toContain("event: snapshot");
          expect(secondText).toContain('"queued":[]');

          // PUT /config updates live config and broadcasts via SSE immediately
          const validPut = yield* Effect.promise(() =>
            operator.handler(
              new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/config`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ enabled: false, maxConcurrent: 5 }),
              }),
            ),
          );
          expect(validPut.status).toBe(200);
          const putJson = (yield* Effect.promise(() => validPut.json())) as {
            ok: boolean;
            enabled: boolean;
            maxConcurrent: number;
          };
          expect(putJson).toMatchObject({ ok: true, enabled: false, maxConcurrent: 5 });

          const thirdChunk = yield* Effect.promise(() => reader.read());
          const thirdText = new TextDecoder().decode(thirdChunk.value);
          expect(thirdText).toContain("event: snapshot");
          expect(thirdText).toContain('"enabled":false');
          expect(thirdText).toContain('"maxConcurrent":5');

          yield* Effect.promise(() => reader.cancel());
        } finally {
          yield* Effect.promise(() => unauth.dispose());
          yield* Effect.promise(() => readOnly.dispose());
          yield* Effect.promise(() => operator.dispose());
        }
      }),
    ),
  );

  it.live(
    "serves root status alias with complete active/queued item fields and supports cancelling by ticketId",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* makeHeavyLoadQueueService({ maxConcurrent: 1 });
          const unauth = buildRouteTestHandler(service, "none");
          const readOnly = buildRouteTestHandler(service, "read");
          const operator = buildRouteTestHandler(service, "operate");

          try {
            const unauthRoot = yield* Effect.promise(() =>
              unauth.handler(new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}`)),
            );
            expect(unauthRoot.status).toBe(401);

            const activeAcquire = yield* service.acquire({
              threadId: ThreadId.make("t-detail-1"),
              runId: RunId.make("r-detail-1"),
              title: "Active Detail",
              modelSelection: heavySelection("gpt-6.2-astra", "high"),
            });
            expect(activeAcquire.status).toBe("acquired");

            const queuedFiber = yield* Effect.forkChild(
              service.acquire({
                threadId: ThreadId.make("t-detail-2"),
                runId: RunId.make("r-detail-2"),
                title: "Queued Detail",
                modelSelection: heavySelection("claude-opus-4-6", "xhigh"),
              }),
            );
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;

            const rootRes = yield* Effect.promise(() =>
              readOnly.handler(new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}`)),
            );
            expect(rootRes.status).toBe(200);
            const rootJson = (yield* Effect.promise(() => rootRes.json())) as {
              ok: boolean;
              active: Array<Record<string, unknown>>;
              queued: Array<Record<string, unknown>>;
            };
            expect(rootJson.ok).toBe(true);
            expect(rootJson.active).toHaveLength(1);
            expect(rootJson.queued).toHaveLength(1);

            const activeItem = rootJson.active[0]!;
            expect(activeItem.ticketId).toBe(activeItem.queueId);
            expect(activeItem).toMatchObject({
              threadId: "t-detail-1",
              runId: "r-detail-1",
              title: "Active Detail",
              model: "gpt-6.2-astra",
              effort: "high",
              reason: "high_effort",
              bypassed: false,
            });
            expect(typeof activeItem.enqueuedAt).toBe("string");
            expect(typeof activeItem.enqueuedAtMs).toBe("number");
            expect(typeof activeItem.startedAt).toBe("string");
            expect(typeof activeItem.startedAtMs).toBe("number");

            const queuedItem = rootJson.queued[0]!;
            expect(queuedItem.ticketId).toBe(queuedItem.queueId);
            expect(queuedItem).toMatchObject({
              threadId: "t-detail-2",
              runId: "r-detail-2",
              title: "Queued Detail",
              model: "claude-opus-4-6",
              effort: "xhigh",
              reason: "high_effort",
              position: 1,
              activeCountAhead: 1,
            });
            expect(typeof queuedItem.enqueuedAt).toBe("string");
            expect(typeof queuedItem.enqueuedAtMs).toBe("number");

            const cancelByTicket = yield* Effect.promise(() =>
              operator.handler(
                new Request(`http://127.0.0.1${HEAVY_LOAD_QUEUE_API_BASE}/cancel`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ ticketId: queuedItem.ticketId }),
                }),
              ),
            );
            expect(cancelByTicket.status).toBe(200);
            const cancelJson = (yield* Effect.promise(() => cancelByTicket.json())) as {
              ok: boolean;
              cancelled: boolean;
              cancelledCount: number;
              queued: unknown[];
            };
            expect(cancelJson).toMatchObject({
              ok: true,
              cancelled: true,
              cancelledCount: 1,
              queued: [],
            });
            expect((yield* Fiber.join(queuedFiber)).status).toBe("cancelled");
          } finally {
            yield* Effect.promise(() => unauth.dispose());
            yield* Effect.promise(() => readOnly.dispose());
            yield* Effect.promise(() => operator.dispose());
          }
        }),
      ),
  );
});
