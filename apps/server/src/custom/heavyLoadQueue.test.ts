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
import { HEAVY_LOAD_QUEUE_API_BASE, makeHeavyLoadQueueRoutes } from "./heavyLoadQueueRoute.ts";
import {
  DEFAULT_MAX_HEAVY_CONCURRENT,
  HeavyLoadQueueService,
  classifyHeavyLoadRun,
  makeHeavyLoadQueueService,
  parseMaxHeavyConcurrent,
} from "./heavyLoadQueueService.ts";

const INSTANCE_ID = ProviderInstanceId.make("provider_test");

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
  it("parses and clamps T3CODE_MAX_HEAVY_CONCURRENT", () => {
    expect(parseMaxHeavyConcurrent(undefined)).toBe(DEFAULT_MAX_HEAVY_CONCURRENT);
    expect(parseMaxHeavyConcurrent("")).toBe(2);
    expect(parseMaxHeavyConcurrent("abc")).toBe(2);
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
  });
});

describe("HeavyLoadQueueService", () => {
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
          modelSelection: heavySelection("gpt-6.2-astra"),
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
            modelSelection: heavySelection("o3"),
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
              modelSelection: heavySelection(),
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
            maxConcurrent: number;
            active: unknown[];
            queued: unknown[];
          };
          expect(initialJson).toMatchObject({
            ok: true,
            maxConcurrent: 1,
            active: [],
            queued: [],
          });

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

          yield* Effect.promise(() => reader.cancel());
        } finally {
          yield* Effect.promise(() => unauth.dispose());
          yield* Effect.promise(() => readOnly.dispose());
          yield* Effect.promise(() => operator.dispose());
        }
      }),
    ),
  );
});
