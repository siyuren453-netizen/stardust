import { EnvironmentId, type ExecutionEnvironmentDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import type { ConnectionCatalogEntry } from "./catalog.ts";
import * as ConnectionDriver from "./driver.ts";
import { ConnectionTransientError, SshConnectionTarget, type PreparedConnection } from "./model.ts";
import * as ConnectionResolver from "./resolver.ts";

const sshTarget = (connectionId: string) =>
  new SshConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Test environment",
    connectionId,
  });

const ENTRY: ConnectionCatalogEntry = {
  target: sshTarget("ssh-first"),
  profile: Option.none(),
  enabled: true,
  alternateRoutes: [{ target: sshTarget("ssh-second"), profile: Option.none() }],
};

describe("ConnectionDriver", () => {
  it.effect("connects as soon as a late route answers", () =>
    Effect.gen(function* () {
      const first = yield* Deferred.make<void>();
      const second = yield* Deferred.make<ConnectionDriver.RouteCheck>();
      const connection = {
        prepared: {} as PreparedConnection,
        session: {} as RpcSession.RpcSession,
      } satisfies ConnectionDriver.RouteConnection;
      const connecting = yield* Effect.forkChild(
        ConnectionDriver.connectOverRoutes(
          ENTRY,
          (route) =>
            "connectionId" in route.target && route.target.connectionId === "ssh-first"
              ? Deferred.await(first).pipe(Effect.as("silent" as const))
              : Deferred.await(second),
          () => Effect.succeed(connection),
        ),
      );

      yield* TestClock.adjust("500 millis");
      yield* Deferred.succeed(second, "answered");
      expect(yield* Fiber.join(connecting)).toEqual({ ...connection, refusedRouteIds: [] });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("passes a checked descriptor to the route preparation", () =>
    Effect.gen(function* () {
      const checkedDescriptor = {
        environmentId: EnvironmentId.make("environment-1"),
        label: "Test environment",
      } as ExecutionEnvironmentDescriptor;
      const connection = {
        prepared: {} as PreparedConnection,
        session: {} as RpcSession.RpcSession,
      } satisfies ConnectionDriver.RouteConnection;
      const seen = yield* Ref.make<unknown>(undefined);
      yield* ConnectionDriver.connectOverRoutes(
        ENTRY,
        () => Effect.succeed({ check: "answered" as const, descriptor: checkedDescriptor }),
        (_route, descriptor) => Ref.set(seen, descriptor).pipe(Effect.as(connection)),
      );
      expect(yield* Ref.get(seen)).toBe(checkedDescriptor);
    }),
  );

  it.effect("reports preparing before each route it prepares", () =>
    Effect.gen(function* () {
      const stages = yield* Ref.make<ReadonlyArray<string>>([]);
      const driver = yield* ConnectionDriver.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ConnectionResolver.ConnectionResolver)({
              prepare: (entry) =>
                Effect.succeed({
                  environmentId: entry.target.environmentId,
                  label: entry.target.label,
                  httpBaseUrl: "http://127.0.0.1:1",
                  socketUrl: "ws://127.0.0.1:1/ws",
                  httpAuthorization: null,
                  target: entry.target,
                } satisfies PreparedConnection),
            }),
            Layer.mock(RpcSession.RpcSessionFactory)({
              connect: () =>
                Effect.fail(
                  new ConnectionTransientError({ reason: "transport", detail: "Socket closed." }),
                ),
            }),
            Layer.mock(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization)({}),
            // SSH routes have no HTTP check, so the driver never sends a request.
            FetchHttpClient.layer,
          ),
        ),
      );

      yield* driver
        .connect(ENTRY, (progress) => Ref.update(stages, (all) => [...all, progress.stage]))
        .pipe(Effect.scoped, Effect.flip);

      expect(yield* Ref.get(stages)).toEqual([
        "preparing",
        "preparing",
        "opening",
        "preparing",
        "opening",
      ]);
    }),
  );
});
