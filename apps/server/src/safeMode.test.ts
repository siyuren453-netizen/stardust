import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as SafeMode from "./safeMode.ts";

it("counts only abnormal stops in the last ten minutes and latches until a version change", () => {
  const now = 900_000;
  const previous = { version: "1", enteredAt: null, crashes: [now - 600_000, now - 1] };
  const boot = (crashed: boolean, crashes = previous.crashes) =>
    SafeMode.nextRecord({ ...previous, crashes }, now, "1", crashed);
  assert.isNull(boot(true, []).enteredAt);
  assert.isNull(boot(true, [now]).enteredAt);
  assert.isNull(boot(false).enteredAt);
  assert.isNull(boot(true, [now - 600_001, now]).enteredAt);
  const active = boot(true);
  assert.equal(active.enteredAt, now);
  assert.equal(SafeMode.nextRecord(active, now + 700_000, "1", false).enteredAt, now);
  assert.deepEqual(SafeMode.nextRecord(active, now, "2", true), {
    version: "2",
    crashes: [],
    enteredAt: null,
  });
});

it.effect("protects the fourth start, survives clean shutdown and clears the history on exit", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const file = (yield* Path.Path).join(root, "safe-mode.json");
    const start = (id: string) => SafeMode.start(root, id);
    for (const id of ["one", "two", "three"]) {
      const crashed = yield* Effect.scoped(
        Effect.gen(function* () {
          const mode = yield* start(id);
          assert.isFalse(yield* mode.active);
          return yield* fs.readFileString(file);
        }),
      );
      yield* fs.writeFileString(file, crashed);
    }
    const first = yield* Effect.scoped(start("four"));
    assert.isTrue(yield* first.active);
    yield* TestClock.adjust("1 day");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const mode = yield* start("five");
        assert.deepEqual(yield* mode.status, yield* first.status);
        yield* mode.exit;
        assert.isFalse(yield* mode.active);
      }),
    );
    assert.isFalse(yield* (yield* start("six")).active);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("ignores damaged records and does not count a normal shutdown", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const file = (yield* Path.Path).join(root, "safe-mode.json");
    yield* fs.writeFileString(file, "{broken");
    yield* Effect.scoped(SafeMode.start(root, "damaged"));
    const clean = yield* Effect.scoped(SafeMode.start(root, "clean"));
    assert.isFalse(yield* clean.active);
    const next = yield* Effect.scoped(SafeMode.start(root, "next"));
    assert.isFalse(yield* next.active);
  }).pipe(Effect.provide(NodeServices.layer)),
);
