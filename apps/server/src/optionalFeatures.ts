import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as ServerSettings from "./serverSettings.ts";
import type { ServerSettings as ServerSettingsValue } from "@t3tools/contracts";

type Feature = "pullRequestsEnabled" | "issuesEnabled" | "scheduledTasksEnabled";
type SettingsService = ServerSettings.ServerSettingsService["Service"];
type Settings = ServerSettingsValue;

export const enabled = (settings: SettingsService, key: Feature) =>
  settings.getSettings.pipe(
    Effect.map((current) => current[key]),
    Effect.orElseSucceed(() => false),
  );

// The operation has already committed. A settings write failure must not invite a second create.
export const enable = Effect.fn("OptionalFeatures.enable")(
  function* (settings: SettingsService, key: Feature) {
    if (!(yield* settings.getSettings)[key]) yield* settings.updateSettings({ [key]: true });
  },
  (effect, _settings, key) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not enable optional feature", { key, operation: error.operation }),
      ),
    ),
);

export const startWhileEnabled = Effect.fn("OptionalFeatures.startWhileEnabled")(function* (
  settings: SettingsService,
  key: Feature,
  start: Effect.Effect<void, never, Scope.Scope>,
) {
  return yield* startWhile(settings, (current) => current[key], start);
});

export const startWhile = Effect.fn("OptionalFeatures.startWhile")(function* (
  settings: SettingsService,
  isEnabled: (settings: Settings) => boolean,
  start: Effect.Effect<void, never, Scope.Scope>,
) {
  const outer = yield* Effect.scope;
  const changes = yield* settings.subscribeChanges;
  let running: Scope.Closeable | undefined;
  const turn = Effect.fn("OptionalFeatures.turn")(function* (on: boolean) {
    if (on === (running !== undefined)) return;
    if (running) {
      yield* Scope.close(running, Exit.void);
      running = undefined;
    } else {
      running = yield* Scope.fork(outer);
      yield* start.pipe(Scope.provide(running));
    }
  });
  yield* turn(
    yield* settings.getSettings.pipe(
      Effect.map(isEnabled),
      Effect.orElseSucceed(() => false),
    ),
  );
  yield* changes.pipe(
    Stream.runForEach((next) => turn(isEnabled(next))),
    Effect.forkScoped,
  );
});
