// @effect-diagnostics nodeBuiltinImport:off -- The persistent scanner uses a dedicated stdio pipe.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../config.ts";
import {
  ArtifactScanError,
  ArtifactScanOptions,
  ScanRequest,
  ScanResult,
} from "./artifactProtocol.ts";

const REQUEST_TIMEOUT_MS = 20_000;
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(ArtifactScanOptions));
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(ScanRequest));
const decodeResult = Schema.decodeSync(Schema.fromJsonString(ScanResult));

export const makeArtifactWorker = Effect.fn("ArtifactWall.makeWorker")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const executable = yield* HostProcess.ExecutablePath;
  const environment = yield* HostProcess.Environment;
  const packaged = yield* HostProcess.IsExecutable;
  const entry = packaged
    ? "__artifact-worker"
    : NodeURL.fileURLToPath(
        import.meta.url.endsWith(".ts")
          ? new URL("../artifact-worker.ts", import.meta.url)
          : new URL("./artifact-worker.mjs", import.meta.url),
      );
  const excluded = yield* Config.String("T3CODE_ARTIFACT_EXCLUDE_DIRS").pipe(
    Config.withDefault(""),
  );
  const options = yield* encodeOptions({
    dbPath: config.dbPath,
    baseDir: config.baseDir,
    attachmentsDir: config.attachmentsDir,
    extraRoots: excluded
      .split(NodePath.delimiter)
      .filter(Boolean)
      .map((root) => NodePath.resolve(root)),
  }).pipe(Effect.orDie);

  // Keep one scan in flight. A crash must not reject or trip the breaker for queued scopes.
  const queue = yield* Semaphore.make(1);
  const lifetime = yield* Effect.scope;
  const failures = new Map<string, number>();
  let idle: Fiber.Fiber<void> | undefined;
  let worker: NodeChildProcess.ChildProcessWithoutNullStreams | undefined;
  let pending:
    | ((result: Effect.Effect<typeof ScanResult.Type, ArtifactScanError>) => void)
    | undefined;

  const stop = (child: typeof worker) => {
    if (!child || child !== worker) return;
    worker = undefined;
    const active = pending;
    pending = undefined;
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    active?.(Effect.fail(new ArtifactScanError({ cause: new Error("Artifact scanner stopped") })));
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => stop(worker)));

  const start = () => {
    const child = NodeChildProcess.spawn(executable, [entry, options], {
      env: {
        ...environment,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_OPTIONS: "--max-old-space-size=256",
      },
      stdio: "pipe",
    });
    worker = child;
    const failed = () => stop(child);
    child.on("error", failed);
    child.on("exit", failed);
    child.stdin.on("error", failed);
    child.stderr.on("error", failed);
    child.stderr.resume();
    const lines = NodeReadline.createInterface({ input: child.stdout });
    lines.on("error", failed);
    lines.on("close", failed);
    lines.on("line", (line) => {
      if (worker !== child || !pending) return;
      try {
        const files = decodeResult(line);
        const active = pending;
        pending = undefined;
        active(Effect.succeed(files));
      } catch {
        failed();
      }
    });
    return child;
  };
  const exchange = (line: string) =>
    Effect.callback<typeof ScanResult.Type, ArtifactScanError>((resume) => {
      try {
        const child = worker ?? start();
        pending = resume;
        child.stdin.write(line + "\n");
        return Effect.sync(() => stop(child));
      } catch (cause) {
        pending = undefined;
        stop(worker);
        resume(Effect.fail(new ArtifactScanError({ cause })));
      }
    });
  return Effect.fn("ArtifactWall.requestScan")(function* (
    threadId: string,
    scope: "thread" | "project",
  ) {
    const line = yield* encodeRequest({ threadId, scope });
    const isBlocked = (now: number) => (failures.get(line) ?? 0) > now;
    const entered = yield* Clock.currentTimeMillis;
    if (isBlocked(entered))
      return yield* new ArtifactScanError({ cause: new Error("Artifact scan paused") });
    yield* queue.takeScoped(1).pipe(Effect.timeout(REQUEST_TIMEOUT_MS));
    const now = yield* Clock.currentTimeMillis;
    const remaining = REQUEST_TIMEOUT_MS - (now - entered);
    if (remaining <= 0 || isBlocked(now))
      return yield* new ArtifactScanError({ cause: new Error("Artifact scan unavailable") });
    if (idle) yield* Fiber.interrupt(idle);
    const files = yield* exchange(line).pipe(
      Effect.timeout(remaining),
      Effect.tapError(() =>
        Effect.gen(function* () {
          const failedAt = yield* Clock.currentTimeMillis;
          failures.set(line, failures.get(line) === 0 ? failedAt + 5 * 60_000 : 0);
        }),
      ),
    );
    failures.delete(line);
    const child = worker;
    idle = yield* Effect.sync(() => stop(child)).pipe(
      Effect.delay("3 minutes"),
      Effect.forkIn(lifetime),
    );
    return files;
  }, Effect.scoped);
});
