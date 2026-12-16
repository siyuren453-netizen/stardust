import { DESKTOP_BACKEND_STOP_MARKER_FILE, type ServerSafeMode } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import packageJson from "../package.json" with { type: "json" };

const disabledFeatures = [
  "artifacts",
  "usage-history",
  "storage-cleanup",
  "session-data-cleanup",
  "cache-cleanup",
  "database-maintenance",
  "workspace-search",
] as const;
const inactive: ServerSafeMode = { active: false, disabledFeatures: [] };

export class SafeMode extends Context.Reference<{
  readonly status: Effect.Effect<ServerSafeMode>;
  readonly active: Effect.Effect<boolean>;
  readonly awaitExit: Effect.Effect<void>;
  readonly exit: Effect.Effect<ServerSafeMode>;
}>("t3/SafeMode", {
  defaultValue: () => ({
    status: Effect.succeed(inactive),
    active: Effect.succeed(false),
    awaitExit: Effect.void,
    exit: Effect.succeed(inactive),
  }),
}) {}

const timestamp = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 8_640_000_000_000_000 }),
);
const record = Schema.Struct({
  version: Schema.String,
  crashes: Schema.Array(timestamp).check(Schema.isMaxLength(3)),
  enteredAt: Schema.NullOr(timestamp),
  running: Schema.NullOr(Schema.Struct({ ownerId: Schema.String, pid: Schema.Int })),
});
type History = Omit<typeof record.Type, "running">;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(record));
const encode = Schema.encodeSync(Schema.fromJsonString(record));
const empty = (version: string): History => ({ version, crashes: [], enteredAt: null });

export function nextRecord(
  previous: History,
  now: number,
  version: string,
  crashed: boolean,
): History {
  if (previous.version !== version) return empty(version);
  if (previous.enteredAt !== null) return previous;
  const crashes = previous.crashes.filter((at) => at <= now && now - at <= 600_000);
  if (crashed) crashes.push(now);
  return { version, crashes: crashes.slice(-3), enteredAt: crashes.length >= 3 ? now : null };
}

// Called only by the real server while it holds the ownership lock. The public runtime
// file is published after activation, too late to detect a crash during startup.
export const start = Effect.fn("SafeMode.start")(function* (stateDir: string, ownerId: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(stateDir, "safe-mode.json");
  const marker = path.join(stateDir, DESKTOP_BACKEND_STOP_MARKER_FILE);
  const readSmall = Effect.fn("SafeMode.readSmall")(function* (file: string) {
    return yield* fs.stat(file).pipe(
      Effect.flatMap((info) =>
        info.type !== "File" || info.size > 4096 ? Effect.succeed("") : fs.readFileString(file),
      ),
      Effect.orElseSucceed(() => ""),
    );
  });
  const previous = Option.getOrUndefined(decode(yield* readSmall(filePath)));
  const running = { ownerId, pid: process.pid };
  const last = previous?.running;
  const stopMarker = yield* readSmall(marker);
  // The marker is single-use. Keeping it would make a later crash look like a
  // requested stop when the same owner was terminated again.
  yield* fs.remove(marker).pipe(Effect.ignore);
  const crashed = last != null && stopMarker !== last.ownerId;
  const version = packageJson.version;
  const history = nextRecord(
    previous ?? empty(version),
    yield* Clock.currentTimeMillis,
    version,
    crashed,
  );
  const persist = (value: History, run: typeof running | null) =>
    writeFileStringAtomically({ filePath, contents: encode({ ...value, running: run }) }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.as(true),
      Effect.catch(() =>
        Effect.logWarning("Could not save server crash history").pipe(Effect.as(false)),
      ),
    );

  const exited = yield* Deferred.make<void>();
  if (history.enteredAt === null) yield* Deferred.succeed(exited, undefined);
  const exitStarted = yield* Ref.make(false);
  const active = Effect.map(Deferred.isDone(exited), (done) => !done);
  const status = Effect.map(active, (enabled): ServerSafeMode =>
    enabled && history.enteredAt !== null
      ? {
          active: true,
          reason: "crash-loop",
          enteredAt: DateTime.formatIso(DateTime.makeUnsafe(history.enteredAt)),
          disabledFeatures,
        }
      : inactive,
  );
  yield* Effect.addFinalizer((result) => {
    if (Exit.isFailure(result) && !Cause.hasInterruptsOnly(result.cause)) return Effect.void;
    return Effect.flatMap(active, (enabled) =>
      persist(history.enteredAt !== null && !enabled ? empty(version) : history, null),
    );
  });
  yield* persist(history, running);
  if (history.enteredAt !== null) {
    yield* Effect.logWarning("Safe mode enabled", { reason: "crash-loop", disabledFeatures });
  } else if (previous?.enteredAt != null && previous.version !== version) {
    yield* Effect.logInfo("Safe mode disabled", { reason: "version-change", disabledFeatures });
  }
  const exit = Effect.gen(function* () {
    if (!(yield* active)) return inactive;
    if (yield* Ref.getAndSet(exitStarted, true)) return yield* status;
    const saved = yield* persist(empty(version), running);
    if (!saved) {
      yield* Ref.set(exitStarted, false);
      return yield* status;
    }
    yield* Deferred.succeed(exited, undefined);
    yield* Effect.logInfo("Safe mode disabled", { reason: "manual", disabledFeatures });
    return inactive;
  }).pipe(Effect.uninterruptible, Effect.withSpan("SafeMode.exit"));
  return SafeMode.of({ active, status, awaitExit: Deferred.await(exited), exit });
});
