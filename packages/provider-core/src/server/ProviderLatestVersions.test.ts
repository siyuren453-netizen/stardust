import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderLatestVersions from "./ProviderLatestVersions.ts";

describe("ProviderLatestVersions", () => {
  it.effect("backs off repeated missing versions, caps the delay, and resets after success", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      let lookups = 0;
      let version: string | null = null;
      const lookup = Effect.sync(() => {
        lookups += 1;
        return version;
      });
      const check = latestVersions.cached("cli", lookup);
      const refresh = latestVersions.cached("cli", lookup, { fresh: true });
      for (let minute = 0; minute < 288; minute++) {
        expect(yield* minute % 2 === 0 ? check : refresh).toBeNull();
        yield* TestClock.adjust("1 minute");
      }
      // The attempts fall at minutes 0, 1, 3, 7, 15, 31, 63, 123, 183, and 243.
      expect(lookups).toBe(10);
      version = "2.0.0";
      yield* TestClock.adjust("15 minutes");
      expect(yield* check).toBe("2.0.0");
      version = null;
      yield* TestClock.adjust("59 minutes");
      expect(yield* check).toBe("2.0.0");
      yield* TestClock.adjust("1 minute");
      expect(yield* check).toBeNull();
      yield* TestClock.adjust("1 minute");
      expect(yield* check).toBeNull();
      expect(lookups).toBe(13);
    }),
  );
  it.effect("concurrent misses for one key share a single lookup", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      const release = yield* Deferred.make<void>();
      let lookups = 0;
      const lookup = Effect.suspend(() => {
        lookups += 1;
        return Deferred.await(release).pipe(Effect.as("2.0.0"));
      });

      const callers = yield* Effect.forEach([1, 2, 3], () =>
        Effect.forkChild(latestVersions.cached("@example/cli", lookup), {
          startImmediately: true,
        }),
      );
      yield* Deferred.succeed(release, undefined);
      expect(yield* Effect.forEach(callers, Fiber.join)).toEqual(["2.0.0", "2.0.0", "2.0.0"]);
      expect(lookups).toBe(1);
    }),
  );

  it.effect("interrupting the owner leaves the shared lookup running for its waiters", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      const release = yield* Deferred.make<void>();
      let lookups = 0;
      const lookup = Effect.suspend(() => {
        lookups += 1;
        return Deferred.await(release).pipe(Effect.as("2.0.0"));
      });

      const owner = yield* Effect.forkChild(latestVersions.cached("@example/cli", lookup), {
        startImmediately: true,
      });
      const waiter = yield* Effect.forkChild(latestVersions.cached("@example/cli", lookup), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(owner);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(waiter)).toBe("2.0.0");
      expect(yield* latestVersions.cached("@example/cli", lookup)).toBe("2.0.0");
      expect(lookups).toBe(1);
    }),
  );

  it.effect("a caller interrupted while it claims the lookup still starts it", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      let lookups = 0;
      const lookup = Effect.sync(() => {
        lookups += 1;
        return "2.0.0";
      });
      // `cached` reads `fresh` in the same step that claims the key, so the
      // interrupt arrives after the claim and before the lookup starts.
      const interruptOnClaim = {
        get fresh() {
          Fiber.getCurrent()?.interruptUnsafe();
          return false;
        },
      };

      const owner = yield* Effect.forkChild(
        latestVersions.cached("@example/cli", lookup, interruptOnClaim),
        { startImmediately: true },
      );
      expect(Exit.hasInterrupts(yield* Fiber.await(owner))).toBe(true);
      expect(yield* latestVersions.cached("@example/cli", lookup)).toBe("2.0.0");
      expect(lookups).toBe(1);
    }),
  );
  it.effect("a waiting caller retries with its own lookup after the owner fails", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      const release = yield* Deferred.make<void>();
      const owner = yield* Effect.forkChild(
        latestVersions.cached(
          "cli",
          Deferred.await(release).pipe(Effect.andThen(Effect.fail("offline"))),
        ),
        { startImmediately: true },
      );
      let retries = 0;
      const waiter = yield* Effect.forkChild(
        latestVersions.cached(
          "cli",
          Effect.sync(() => {
            retries += 1;
            return "2.0.0";
          }),
        ),
        { startImmediately: true },
      );
      expect(retries).toBe(0);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Effect.flip(Fiber.join(owner))).toBe("offline");
      expect(yield* Fiber.join(waiter)).toBe("2.0.0");
      expect(retries).toBe(1);
    }),
  );

  it.effect("interrupting a waiter leaves the shared lookup running", () =>
    Effect.gen(function* () {
      const latestVersions = yield* ProviderLatestVersions.make();
      const release = yield* Deferred.make<void>();
      let lookups = 0;
      const lookup = Effect.suspend(() => {
        lookups += 1;
        return Deferred.await(release).pipe(Effect.as("2.0.0"));
      });
      const owner = yield* Effect.forkChild(latestVersions.cached("cli", lookup), {
        startImmediately: true,
      });
      const waiter = yield* Effect.forkChild(latestVersions.cached("cli", lookup), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(waiter);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(owner)).toBe("2.0.0");
      expect(yield* latestVersions.cached("cli", lookup)).toBe("2.0.0");
      expect(lookups).toBe(1);
    }),
  );
});
