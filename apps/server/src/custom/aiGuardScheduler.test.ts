import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";
import * as ServerConfig from "../config.ts";
import { scheduler } from "./aiGuardRoute.ts";
import * as BarkPushService from "./barkPushService.ts";

const guard = vi.hoisted(() => ({ exitAlert: vi.fn(), tick: vi.fn() }));
vi.mock("./aiGuard/service.mjs", () => ({
  InputError: class extends Error {},
  createGuard: () => ({ tick: guard.tick }),
  exitAlert: guard.exitAlert,
  installed: async () => true,
}));
const desktopConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return { ...config, mode: "desktop" as const, desktopBootstrapToken: "fixture" };
  }),
).pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "guard-scheduler-" })),
  Layer.provide(NodeServices.layer),
);

it.effect("pushes a blocked exit through Bark every round until Bark accepts it", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const rounds = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ] as const;
      let finished = 0;
      const tickArgs: Array<ReadonlyArray<unknown>> = [];
      guard.tick.mockImplementation(async (...args: unknown[]) => {
        tickArgs.push(args);
        const round = rounds[finished++];
        if (round) Deferred.doneUnsafe(round, Effect.void);
      });
      const delivered = vi.fn();
      const alert = {
        title: "AI 守卫 · 出口超过 2 分钟不能用",
        body: "Codex 槽位 10：无法完成出口核验",
        delivered,
      };
      guard.exitAlert
        .mockImplementationOnce(() => {
          throw new Error("state unreadable");
        })
        .mockReturnValue(alert);
      const pushes: Array<BarkPushService.BarkNotification> = [];
      let accepted = false;
      yield* Layer.build(
        scheduler.pipe(
          Layer.provide(
            Layer.mergeAll(
              desktopConfig,
              Layer.mock(BarkPushService.BarkPushService)({
                send: (notification) =>
                  Effect.sync(() => {
                    pushes.push(notification);
                    return { ok: accepted, statusCode: accepted ? 200 : null };
                  }),
              }),
            ),
          ),
        ),
      );

      yield* Deferred.await(rounds[0]);
      expect(pushes).toEqual([]);

      yield* TestClock.adjust("30 seconds");
      yield* Deferred.await(rounds[1]);
      expect(pushes).toEqual([{ title: alert.title, body: alert.body, url: "glimmer://" }]);
      expect(delivered).not.toHaveBeenCalled();

      accepted = true;
      yield* TestClock.adjust("30 seconds");
      yield* Deferred.await(rounds[2]);
      expect(pushes).toHaveLength(2);
      expect(delivered).toHaveBeenCalledTimes(1);
      // Scheduler injects unified BarkPushService sender into warm tick.
      const options = tickArgs[0]?.[1] as {
        readonly sendBark?: (notification: BarkPushService.BarkNotification) => Promise<{
          readonly ok: boolean;
        }>;
      };
      expect(typeof options?.sendBark).toBe("function");
      const viaTick = yield* Effect.promise(() =>
        options!.sendBark!({ title: "额度测试", body: "剩余 10%", url: "glimmer://" }),
      );
      expect(viaTick.ok).toBe(true);
      expect(pushes).toHaveLength(3);
    }),
  ),
);
