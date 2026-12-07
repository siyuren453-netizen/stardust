import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, ProviderSetupError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  buildCodexCliLoginEnvironment,
  extractCodexLoginAuthorizationUrl,
  makeCodexCliAuth,
} from "./CodexCliAuth.ts";

const testLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

describe("CodexCliAuth helpers", () => {
  it("strips ambient proxy and Electron variables while preserving explicit instance overrides", () => {
    const env = buildCodexCliLoginEnvironment({
      processEnv: {
        PATH: "/usr/bin",
        CODEX_HOME: "/ambient/.codex",
        HTTP_PROXY: "http://127.0.0.1:12451",
        https_proxy: "http://127.0.0.1:12451",
        ALL_PROXY: "socks5://127.0.0.1:12451",
        ELECTRON_RUN_AS_NODE: "1",
        MISE_OFFLINE: "1",
      },
      explicitEnvironment: [
        { name: "HTTPS_PROXY", value: "http://corp-proxy:8080", sensitive: false },
      ],
      codexHomePath: "C:\\Users\\test\\.stardust\\codex-account-1",
      platform: "win32",
    });

    assert.strictEqual(env.CODEX_HOME, "C:\\Users\\test\\.stardust\\codex-account-1");
    assert.strictEqual(env.PATH, "/usr/bin");
    assert.isUndefined(env.HTTP_PROXY);
    assert.isUndefined(env.ALL_PROXY);
    assert.isUndefined(env.ELECTRON_RUN_AS_NODE);
    assert.isUndefined(env.MISE_OFFLINE);
    assert.strictEqual(env.https_proxy, "http://127.0.0.1:12451");
  });

  it("extracts OpenAI authorization URLs from ANSI login output and ignores unrelated URLs", () => {
    assert.strictEqual(
      extractCodexLoginAuthorizationUrl(
        "Starting local login server on http://localhost:1455.\nOpen \u001b[34mhttps://auth.openai.com/oauth/authorize?client_id=abc&state=123\u001b[0m.",
      ),
      "https://auth.openai.com/oauth/authorize?client_id=abc&state=123",
    );
    assert.strictEqual(
      extractCodexLoginAuthorizationUrl("Visit http://localhost:1455 or https://example.com/auth"),
      null,
    );
  });
});

describe("makeCodexCliAuth", () => {
  it.effect(
    "runs `codex login` in the isolated CODEX_HOME, publishes the URL, and refreshes on success",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const instanceId = ProviderInstanceId.make("codex-account-1");
          const codexHomePath = "/isolated/codex-account-1";
          const spawned: Array<{
            readonly command: string;
            readonly args: ReadonlyArray<string>;
            readonly env: NodeJS.ProcessEnv | undefined;
            readonly extendEnv: boolean | undefined;
          }> = [];
          const releaseExit = yield* Deferred.make<number>();
          const stdoutQueue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
          const refreshed = yield* Ref.make<Array<boolean>>([]);

          const spawner = ChildProcessSpawner.make((command) =>
            Effect.gen(function* () {
              if (!ChildProcess.isStandardCommand(command)) {
                return yield* Effect.die("Expected standard command");
              }
              spawned.push({
                command: command.command,
                args: command.args.map((arg) =>
                  Redacted.isRedacted(arg) ? Redacted.value(arg) : arg,
                ),
                env: command.options.env
                  ? Object.fromEntries(
                      Object.entries(command.options.env).map(([key, value]) => [
                        key,
                        value !== undefined && Redacted.isRedacted(value)
                          ? Redacted.value(value)
                          : value,
                      ]),
                    )
                  : undefined,
                extendEnv: command.options.extendEnv,
              });
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(42),
                exitCode: Deferred.await(releaseExit).pipe(
                  Effect.map((code) => ChildProcessSpawner.ExitCode(code)),
                ),
                isRunning: Deferred.isDone(releaseExit).pipe(Effect.map((done) => !done)),
                kill: () => Deferred.succeed(releaseExit, 1).pipe(Effect.asVoid),
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: Stream.fromQueue(stdoutQueue),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          );

          const controller = yield* makeCodexCliAuth({
            instanceId,
            enabled: true,
            binaryPath: "codex",
            codexHomePath,
            processEnv: {
              PATH: "/usr/bin",
              HTTP_PROXY: "http://127.0.0.1:12451",
              ELECTRON_RUN_AS_NODE: "1",
            },
            cwd: "/workspace",
            onChanged: (signedIn) => Ref.update(refreshed, (items) => [...items, signedIn]),
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

          const started = yield* controller.start("owner-1");
          assert.strictEqual(started.phase, "starting");
          assert.isNotNull(started.flowId);

          const authUrl = "https://auth.openai.com/oauth/authorize?state=xyz";
          yield* Queue.offer(
            stdoutQueue,
            new TextEncoder().encode(`Navigate to ${authUrl} to finish sign-in.\n`),
          );

          const waiting = Option.getOrThrow(
            yield* controller.subscribe("owner-1").pipe(
              Stream.filter((state) => state.phase === "waiting"),
              Stream.runHead,
            ),
          );
          assert.strictEqual(waiting.authorizationUrl, authUrl);
          assert.deepStrictEqual(waiting.interaction, {
            type: "browser",
            id: started.flowId!,
            url: authUrl,
            requiresConsent: false,
          });

          yield* Queue.end(stdoutQueue);
          yield* Deferred.succeed(releaseExit, 0);

          const finished = Option.getOrThrow(
            yield* controller.subscribe("owner-1").pipe(
              Stream.filter((state) => state.phase === "succeeded"),
              Stream.runHead,
            ),
          );
          assert.strictEqual(finished.phase, "succeeded");
          assert.deepStrictEqual(yield* Ref.get(refreshed), [true]);
          assert.strictEqual(spawned.length, 1);
          assert.strictEqual(spawned[0]!.command, "codex");
          assert.deepStrictEqual(spawned[0]!.args, ["login"]);
          assert.strictEqual(spawned[0]!.extendEnv, false);
          assert.strictEqual(spawned[0]!.env?.CODEX_HOME, codexHomePath);
          assert.isUndefined(spawned[0]!.env?.HTTP_PROXY);
          assert.isUndefined(spawned[0]!.env?.ELECTRON_RUN_AS_NODE);
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(SpawnExecutableResolution, async (command) => command),
        Effect.provide(testLayer),
      ),
  );

  it.effect(
    "kills `codex login` and refreshes snapshot on cancel, and runs `codex logout` on sign-out",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const instanceId = ProviderInstanceId.make("codex-account-2");
          const codexHomePath = "/isolated/codex-account-2";
          const spawnedArgs: Array<ReadonlyArray<string>> = [];
          const loginKilled = yield* Deferred.make<void>();
          const cancelRefreshes = yield* Ref.make(0);
          const logoutChanged = yield* Ref.make<Array<boolean>>([]);

          const spawner = ChildProcessSpawner.make((command) =>
            Effect.gen(function* () {
              if (!ChildProcess.isStandardCommand(command)) {
                return yield* Effect.die("Expected standard command");
              }
              spawnedArgs.push(
                command.args.map((arg) => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg)),
              );
              const isLogout = command.args[0] === "logout";
              const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
              if (isLogout) {
                yield* Deferred.succeed(exited, ChildProcessSpawner.ExitCode(0));
              }
              yield* Effect.addFinalizer(() =>
                isLogout
                  ? Effect.void
                  : Deferred.succeed(loginKilled, undefined).pipe(Effect.asVoid),
              );
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(99),
                exitCode: Deferred.await(exited),
                isRunning: Deferred.isDone(exited).pipe(Effect.map((done) => !done)),
                kill: () =>
                  Deferred.succeed(exited, ChildProcessSpawner.ExitCode(130)).pipe(
                    Effect.andThen(Deferred.succeed(loginKilled, undefined)),
                    Effect.asVoid,
                  ),
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: isLogout
                  ? Stream.empty
                  : Stream.encodeText(
                      Stream.make("Open https://auth.openai.com/oauth/authorize?state=cancel-me\n"),
                    ),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          );

          const controller = yield* makeCodexCliAuth({
            instanceId,
            enabled: true,
            binaryPath: "codex",
            codexHomePath,
            processEnv: { PATH: "/usr/bin" },
            cwd: "/workspace",
            onChanged: (signedIn) => Ref.update(logoutChanged, (items) => [...items, signedIn]),
            onCancelled: Ref.update(cancelRefreshes, (n) => n + 1),
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

          const started = yield* controller.start("owner-1");
          yield* controller.subscribe("owner-1").pipe(
            Stream.filter((state) => state.phase === "waiting"),
            Stream.runHead,
          );

          const cancelled = yield* controller.cancel("owner-1", started.flowId!);
          assert.strictEqual(cancelled.phase, "cancelled");
          yield* Deferred.await(loginKilled);
          assert.strictEqual(yield* Ref.get(cancelRefreshes), 1);

          const loggedOut = yield* controller.logout(Effect.void);
          assert.strictEqual(loggedOut.phase, "idle");
          assert.deepStrictEqual(yield* Ref.get(logoutChanged), [false]);
          assert.deepStrictEqual(spawnedArgs, [["login"], ["logout"]]);
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(SpawnExecutableResolution, async (command) => command),
        Effect.provide(testLayer),
      ),
  );

  it.effect("surfaces verification failures when post-login refresh remains unauthenticated", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const instanceId = ProviderInstanceId.make("codex-account-3");
        const spawner = ChildProcessSpawner.make(() =>
          Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(77),
              exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              unref: Effect.succeed(Effect.void),
              stdin: Sink.drain,
              stdout: Stream.empty,
              stderr: Stream.empty,
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
            }),
          ),
        );

        const controller = yield* makeCodexCliAuth({
          instanceId,
          enabled: true,
          binaryPath: "codex",
          codexHomePath: "/isolated/codex-account-3",
          processEnv: { PATH: "/usr/bin" },
          cwd: "/workspace",
          onChanged: () =>
            Effect.fail(
              new ProviderSetupError({
                instanceId,
                operation: "start",
                detail: "Could not verify the Codex sign-in.",
              }),
            ),
        }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

        const disabledController = yield* makeCodexCliAuth({
          instanceId,
          enabled: false,
          binaryPath: "codex",
          codexHomePath: "/isolated/codex-account-3",
          processEnv: { PATH: "/usr/bin" },
          cwd: "/workspace",
          onChanged: () => Effect.void,
        }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

        yield* controller.start("owner-1");
        const failed = Option.getOrThrow(
          yield* controller.subscribe("owner-1").pipe(
            Stream.filter((state) => state.phase === "failed"),
            Stream.runHead,
          ),
        );
        assert.strictEqual(failed.message, "Could not verify the Codex sign-in.");

        yield* disabledController.start("owner-2");
        const disabledFailed = Option.getOrThrow(
          yield* disabledController.subscribe("owner-2").pipe(
            Stream.filter((state) => state.phase === "failed"),
            Stream.runHead,
          ),
        );
        assert.strictEqual(disabledFailed.message, "Enable Codex before signing in.");

        const invalidCancel = yield* controller.cancel("owner-1", "unknown-flow").pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(invalidCancel));
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(SpawnExecutableResolution, async (command) => command),
      Effect.provide(testLayer),
    ),
  );
});
