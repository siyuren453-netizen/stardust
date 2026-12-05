import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { DesktopEnvironmentBootstrap, ManagedPolicyLimits } from "@t3tools/contracts";
import { EDITORS, REMOTE_CAPABLE_EDITOR_IDS } from "@t3tools/contracts";
import { DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS } from "@t3tools/shared/desktopBootstrapToken";
import { resolveEditorCommand } from "@t3tools/shared/editor";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { makePathDirectoryListings, PathDirectoryListings } from "@t3tools/shared/shell";
import { ManagedPolicyFileError } from "@t3tools/shared/managedPolicyFile";
import * as Clock from "effect/Clock";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";
import type * as Electron from "electron";

const { focusedWebContents, ownerWindow } = vi.hoisted(() => ({
  focusedWebContents: vi.fn(),
  ownerWindow: vi.fn(),
}));
vi.mock("electron", () => ({
  webContents: { getFocusedWebContents: focusedWebContents },
  BrowserWindow: { fromWebContents: ownerWindow },
}));

import * as DesktopBackendConfiguration from "../../backend/DesktopBackendConfiguration.ts";
import * as DesktopBackendManager from "../../backend/DesktopBackendManager.ts";
import * as DesktopBackendPool from "../../backend/DesktopBackendPool.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../../shell/DesktopShellEnvironment.ts";
import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import * as DesktopWslEnvironment from "../../wsl/DesktopWslEnvironment.ts";
import * as ElectronDialog from "../../electron/ElectronDialog.ts";
import * as ElectronPowerMonitor from "../../electron/ElectronPowerMonitor.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  getLocalEnvironmentBootstraps,
  installLocalBootstrapForwarding,
  installRelayTelemetryEnabled,
  pickProjectFavicon,
  probeRemoteEditors,
  readMedia,
  syncHtmlFullscreen,
  toLocalBackendPath,
} from "./window.ts";

const readyWslConfig: DesktopBackendManager.DesktopBackendStartConfig = {
  executablePath: "wsl.exe",
  args: ["-d", "Ubuntu", "--", "node", "/app/bin.mjs"],
  entryPath: "/app/bin.mjs",
  cwd: "/app",
  env: {},
  extendEnv: false,
  bootstrap: {
    mode: "desktop",
    noBrowser: true,
    port: 3774,
    host: "0.0.0.0",
    desktopBootstrapToken: "bootstrap-token",
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
  },
  bootstrapDelivery: "stdin",
  httpBaseUrl: new URL("http://127.0.0.1:3774"),
  captureOutput: true,
  preflightFailure: Option.none(),
  runningDistro: "Ubuntu",
};

const defaultWslInstance: DesktopBackendManager.DesktopBackendInstance = {
  id: DesktopBackendManager.BackendInstanceId("wsl:default"),
  label: Effect.succeed("WSL (default distro)"),
  start: Effect.void,
  stop: () => Effect.void,
  currentConfig: Effect.succeedSome(readyWslConfig),
  snapshot: Effect.succeed({
    desiredRunning: true,
    ready: true,
    activePid: Option.some(123),
    restartAttempt: 0,
    restartScheduled: false,
  }),
  bootstrapChanges: Stream.empty,
  waitForReady: () => Effect.succeed(true),
};

const backendConfigurationLayer = Layer.succeed(
  DesktopBackendConfiguration.DesktopBackendConfiguration,
  {
    resolvePrimary: Effect.die("unexpected resolvePrimary"),
    resolvePrimaryLabel: Effect.succeed("Windows"),
    primaryLabelChanges: Stream.succeed("Windows"),
    resolveWsl: () => Effect.die("unexpected resolveWsl"),
    currentBootstrapToken: Effect.succeed("current-window-token"),
  } satisfies DesktopBackendConfiguration.DesktopBackendConfiguration["Service"],
);

const bootstrapsLayer = (instances: ReadonlyArray<DesktopBackendManager.DesktopBackendInstance>) =>
  Layer.merge(DesktopBackendPool.layerTest([...instances]), backendConfigurationLayer);

describe("getLocalEnvironmentBootstraps", () => {
  it.effect("hands out the current window's token to a backend launched with the secret", () =>
    Effect.gen(function* () {
      const result = yield* getLocalEnvironmentBootstraps.handler();

      assert.deepEqual(result, [
        {
          id: "wsl:default",
          label: "WSL (Ubuntu)",
          runningDistro: "Ubuntu",
          httpBaseUrl: "http://127.0.0.1:3774/",
          wsBaseUrl: "ws://127.0.0.1:3774/",
          bootstrapToken: "current-window-token",
        },
      ]);
    }).pipe(
      Effect.provide(
        bootstrapsLayer([
          {
            ...defaultWslInstance,
            currentConfig: Effect.succeedSome({
              ...readyWslConfig,
              bootstrap: {
                ...readyWslConfig.bootstrap,
                desktopBootstrapSecret: "desktop-secret",
              },
            }),
          },
        ]),
      ),
    ),
  );

  it.effect("includes the token only once the backend has reported ready", () =>
    Effect.gen(function* () {
      const result = yield* getLocalEnvironmentBootstraps.handler();

      assert.deepEqual(result, [
        {
          id: "wsl:default",
          label: "WSL (Ubuntu)",
          runningDistro: "Ubuntu",
          httpBaseUrl: "http://127.0.0.1:3774/",
          wsBaseUrl: "ws://127.0.0.1:3774/",
        },
      ]);
    }).pipe(
      Effect.provide(
        bootstrapsLayer([
          {
            ...defaultWslInstance,
            snapshot: Effect.succeed({
              desiredRunning: true,
              ready: false,
              activePid: Option.some(123),
              restartAttempt: 0,
              restartScheduled: false,
            }),
          },
        ]),
      ),
    ),
  );

  it.effect("publishes a pending bootstrap only while a transient retry is scheduled", () => {
    const retryingConfig: DesktopBackendManager.DesktopBackendStartConfig = {
      ...readyWslConfig,
      preflightFailure: Option.some({
        reason: "WSL probe timed out",
        fatal: false,
        retryLimit: 12,
      }),
    };
    const retryingInstance: DesktopBackendManager.DesktopBackendInstance = {
      ...defaultWslInstance,
      currentConfig: Effect.succeedSome(retryingConfig),
      snapshot: Effect.succeed({
        desiredRunning: true,
        ready: false,
        activePid: Option.none(),
        restartAttempt: 2,
        restartScheduled: true,
      }),
    };

    return Effect.gen(function* () {
      const result = yield* getLocalEnvironmentBootstraps.handler();
      assert.deepEqual(result, [
        {
          id: "wsl:default",
          label: "WSL (default distro)",
          runningDistro: null,
          httpBaseUrl: null,
          wsBaseUrl: null,
        },
      ]);
    }).pipe(Effect.provide(bootstrapsLayer([retryingInstance])));
  });

  it.effect("omits a bounded transient bootstrap after retries stop", () => {
    const stoppedInstance: DesktopBackendManager.DesktopBackendInstance = {
      ...defaultWslInstance,
      currentConfig: Effect.succeedSome({
        ...readyWslConfig,
        preflightFailure: Option.some({
          reason: "WSL probe timed out",
          fatal: false,
          retryLimit: 12,
        }),
      }),
      snapshot: Effect.succeed({
        desiredRunning: false,
        ready: false,
        activePid: Option.none(),
        restartAttempt: 12,
        restartScheduled: false,
      }),
    };

    return Effect.gen(function* () {
      const result = yield* getLocalEnvironmentBootstraps.handler();
      assert.deepEqual(result, []);
    }).pipe(Effect.provide(bootstrapsLayer([stoppedInstance])));
  });
});

describe("installLocalBootstrapForwarding", () => {
  const { runningDistro: _, ...windowsConfig } = readyWslConfig;

  it.effect(
    "leaves an idle bootstrap alone until the token window changes or resume crosses a window",
    () =>
      Effect.gen(function* () {
        const publications = yield* Queue.unbounded<readonly DesktopEnvironmentBootstrap[]>();
        const label = vi.fn(() => "Windows");
        const token = vi.fn(() => "current-window-token");
        let onResume: (() => void) | undefined;
        let wallClockJumpMs = 0;
        const baseClock = yield* Clock.Clock;
        const suspendableClock: Clock.Clock = {
          ...baseClock,
          currentTimeMillis: Effect.map(
            baseClock.currentTimeMillis,
            (now) => now + wallClockJumpMs,
          ),
          currentTimeMillisUnsafe: () => baseClock.currentTimeMillisUnsafe() + wallClockJumpMs,
        };
        const primary = {
          ...defaultWslInstance,
          id: DesktopBackendManager.PRIMARY_INSTANCE_ID,
          label: Effect.sync(label),
          currentConfig: Effect.succeedSome({
            ...windowsConfig,
            bootstrap: { ...windowsConfig.bootstrap, desktopBootstrapSecret: "secret" },
          }),
        };
        yield* installLocalBootstrapForwarding().pipe(
          Effect.provideService(Clock.Clock, suspendableClock),
          Effect.provide(
            Layer.mergeAll(
              DesktopBackendPool.layerTest([primary]),
              Layer.mock(DesktopBackendConfiguration.DesktopBackendConfiguration)({
                currentBootstrapToken: Effect.sync(token),
                primaryLabelChanges: Stream.succeed("Windows"),
              }),
              Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor)({
                onSimpleEvent: (eventName, listener) =>
                  Effect.sync(() => {
                    if (eventName === "resume") onResume = listener;
                  }),
              }),
              Layer.mock(ElectronWindow.ElectronWindow)({
                sendAll: (channel, entries) => {
                  assert.strictEqual(
                    channel,
                    IpcChannels.LOCAL_ENVIRONMENT_BOOTSTRAPS_CHANGED_CHANNEL,
                  );
                  return Queue.offer(
                    publications,
                    entries as readonly DesktopEnvironmentBootstrap[],
                  ).pipe(Effect.asVoid);
                },
              }),
            ),
          ),
        );

        const initial = yield* Queue.take(publications);
        assert.deepInclude(initial[0], {
          id: "primary",
          label: "Windows",
          bootstrapToken: "current-window-token",
        });
        assert.isDefined(onResume);
        yield* TestClock.adjust("8 seconds");
        assert.strictEqual(label.mock.calls.length, 1);
        assert.strictEqual(token.mock.calls.length, 1);
        assert.strictEqual(yield* Queue.size(publications), 0);

        // Resuming within the same token window re-arms the boundary sleep without republishing.
        yield* TestClock.adjust("1 hour");
        onResume?.();
        yield* TestClock.adjust("1 second");
        assert.strictEqual(label.mock.calls.length, 1);
        assert.strictEqual(token.mock.calls.length, 1);
        assert.strictEqual(yield* Queue.size(publications), 0);

        token.mockReturnValue("next-window-token");
        yield* TestClock.adjust(DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS - 3_609_000);
        const rotated = yield* Queue.take(publications);
        assert.deepInclude(rotated[0], { bootstrapToken: "next-window-token" });
        assert.strictEqual(token.mock.calls.length, 2);

        // Advancing inside the new window must not fire a leftover pre-resume timer.
        yield* TestClock.adjust("2 hours");
        assert.strictEqual(token.mock.calls.length, 2);
        assert.strictEqual(yield* Queue.size(publications), 0);

        // Simulate OS suspend advancing wall time across a window while monotonic sleep stayed paused.
        token.mockReturnValue("resumed-window-token");
        wallClockJumpMs += DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS;
        onResume?.();
        const resumed = yield* Queue.take(publications);
        assert.deepInclude(resumed[0], { bootstrapToken: "resumed-window-token" });
        assert.strictEqual(token.mock.calls.length, 3);
      }),
  );

  it.effect(
    "handles empty pools, silent peer streams, dynamic registration, state changes, and unregistration",
    () =>
      Effect.gen(function* () {
        const publications = yield* Queue.unbounded<readonly DesktopEnvironmentBootstrap[]>();
        const instancesRef = yield* SubscriptionRef.make<
          readonly DesktopBackendManager.DesktopBackendInstance[]
        >([]);
        const primaryReady = yield* SubscriptionRef.make(false);
        const wslReady = yield* SubscriptionRef.make(false);

        const primary: DesktopBackendManager.DesktopBackendInstance = {
          ...defaultWslInstance,
          id: DesktopBackendManager.PRIMARY_INSTANCE_ID,
          label: Effect.succeed("Windows"),
          currentConfig: Effect.succeedSome({
            ...windowsConfig,
            bootstrap: { ...windowsConfig.bootstrap, desktopBootstrapSecret: "secret" },
          }),
          snapshot: SubscriptionRef.get(primaryReady).pipe(
            Effect.map((ready) => ({
              desiredRunning: true,
              ready,
              activePid: Option.some(101),
              restartAttempt: 0,
              restartScheduled: false,
            })),
          ),
          bootstrapChanges: SubscriptionRef.changes(primaryReady).pipe(
            Stream.changes,
            Stream.drop(1),
            Stream.as(undefined),
          ),
        };
        const silentPeer: DesktopBackendManager.DesktopBackendInstance = {
          ...defaultWslInstance,
          id: DesktopBackendManager.BackendInstanceId("wsl:silent"),
          currentConfig: Effect.succeedNone,
          snapshot: Effect.succeed({
            desiredRunning: false,
            ready: false,
            activePid: Option.none(),
            restartAttempt: 0,
            restartScheduled: false,
          }),
          bootstrapChanges: Stream.empty,
        };
        const wsl: DesktopBackendManager.DesktopBackendInstance = {
          ...defaultWslInstance,
          id: DesktopBackendManager.BackendInstanceId("wsl:Ubuntu"),
          currentConfig: Effect.succeedSome(readyWslConfig),
          snapshot: SubscriptionRef.get(wslReady).pipe(
            Effect.map((ready) => ({
              desiredRunning: true,
              ready,
              activePid: Option.some(202),
              restartAttempt: 0,
              restartScheduled: false,
            })),
          ),
          bootstrapChanges: SubscriptionRef.changes(wslReady).pipe(
            Stream.changes,
            Stream.drop(1),
            Stream.as(undefined),
          ),
        };

        const dynamicPoolLayer = Layer.succeed(DesktopBackendPool.DesktopBackendPool, {
          get: (id) =>
            SubscriptionRef.get(instancesRef).pipe(
              Effect.map((list) => Option.fromNullishOr(list.find((entry) => entry.id === id))),
            ),
          list: SubscriptionRef.get(instancesRef),
          instanceChanges: SubscriptionRef.changes(instancesRef),
          primary: Effect.succeed(primary),
          register: () => Effect.die("unexpected register"),
          unregister: () => Effect.die("unexpected unregister"),
        } satisfies DesktopBackendPool.DesktopBackendPool["Service"]);

        yield* installLocalBootstrapForwarding().pipe(
          Effect.provide(
            Layer.mergeAll(
              dynamicPoolLayer,
              backendConfigurationLayer,
              Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor)({
                onSimpleEvent: () => Effect.void,
              }),
              Layer.mock(ElectronWindow.ElectronWindow)({
                sendAll: (_channel, entries) =>
                  Queue.offer(publications, entries as readonly DesktopEnvironmentBootstrap[]).pipe(
                    Effect.asVoid,
                  ),
              }),
            ),
          ),
        );

        assert.deepEqual(yield* Queue.take(publications), []);

        // Adding a peer whose bootstrapChanges completes empty must not block or kill primary updates.
        yield* SubscriptionRef.set(instancesRef, [primary, silentPeer]);
        const registeredPrimary = yield* Queue.take(publications);
        assert.deepEqual(
          registeredPrimary.map((entry) => entry.id),
          ["primary", "wsl:silent"],
        );
        assert.isUndefined(registeredPrimary[0]?.bootstrapToken);

        yield* SubscriptionRef.set(primaryReady, true);
        const readyPrimary = yield* Queue.take(publications);
        assert.strictEqual(readyPrimary[0]?.bootstrapToken, "current-window-token");

        yield* SubscriptionRef.set(instancesRef, [primary, silentPeer, wsl]);
        const registeredWsl = yield* Queue.take(publications);
        assert.deepEqual(
          registeredWsl.map((entry) => entry.id),
          ["primary", "wsl:silent", "wsl:Ubuntu"],
        );
        assert.isUndefined(registeredWsl[2]?.bootstrapToken);

        yield* SubscriptionRef.set(wslReady, true);
        const readyWsl = yield* Queue.take(publications);
        assert.strictEqual(readyWsl[2]?.bootstrapToken, "bootstrap-token");

        yield* SubscriptionRef.set(instancesRef, [primary]);
        const unregisteredWsl = yield* Queue.take(publications);
        assert.deepEqual(
          unregisteredWsl.map((entry) => entry.id),
          ["primary"],
        );

        yield* SubscriptionRef.set(instancesRef, []);
        assert.deepEqual(yield* Queue.take(publications), []);
      }),
  );

  it.effect("republishes when the primary label changes", () =>
    Effect.gen(function* () {
      const publications = yield* Queue.unbounded<readonly DesktopEnvironmentBootstrap[]>();
      const labelRef = yield* SubscriptionRef.make("Windows");
      const primary: DesktopBackendManager.DesktopBackendInstance = {
        ...defaultWslInstance,
        id: DesktopBackendManager.PRIMARY_INSTANCE_ID,
        label: SubscriptionRef.get(labelRef),
        currentConfig: Effect.succeedSome(windowsConfig),
      };

      yield* installLocalBootstrapForwarding().pipe(
        Effect.provide(
          Layer.mergeAll(
            DesktopBackendPool.layerTest([primary]),
            Layer.mock(DesktopBackendConfiguration.DesktopBackendConfiguration)({
              currentBootstrapToken: Effect.succeed("current-window-token"),
              primaryLabelChanges: SubscriptionRef.changes(labelRef).pipe(Stream.changes),
            }),
            Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor)({
              onSimpleEvent: () => Effect.void,
            }),
            Layer.mock(ElectronWindow.ElectronWindow)({
              sendAll: (_channel, entries) =>
                Queue.offer(publications, entries as readonly DesktopEnvironmentBootstrap[]).pipe(
                  Effect.asVoid,
                ),
            }),
          ),
        ),
      );

      const initial = yield* Queue.take(publications);
      assert.strictEqual(initial[0]?.label, "Windows");

      yield* SubscriptionRef.set(labelRef, "WSL (Ubuntu)");
      const renamed = yield* Queue.take(publications);
      assert.strictEqual(renamed[0]?.label, "WSL (Ubuntu)");
    }),
  );
});

describe("toLocalBackendPath", () => {
  const { runningDistro: _, ...windowsConfig } = readyWslConfig;
  it.effect("converts paths through wslpath only for backends running in WSL", () =>
    Effect.gen(function* () {
      const convert = (backendId: string, path = "C:\\Users\\me\\project") =>
        toLocalBackendPath.handler({ backendId, path });
      assert.strictEqual(yield* convert("primary"), "C:\\Users\\me\\project");
      assert.strictEqual(yield* convert("wsl:default"), "/drives/c/Users/me/project");
      assert.strictEqual(yield* convert("wsl:missing"), null);
      assert.strictEqual(
        yield* convert("wsl:default", "\\\\wsl.localhost\\ubuntu\\home\\me\\repo"),
        "/home/me/repo",
      );
      assert.strictEqual(yield* convert("wsl:default", "\\\\wsl$\\Debian\\home\\me\\repo"), null);
      assert.strictEqual(
        yield* convert("primary", "\\\\wsl$\\Debian\\home\\me\\repo"),
        "\\\\wsl$\\Debian\\home\\me\\repo",
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          DesktopBackendPool.layerTest([
            {
              ...defaultWslInstance,
              id: DesktopBackendManager.BackendInstanceId("primary"),
              currentConfig: Effect.succeedSome(windowsConfig),
            },
            defaultWslInstance,
          ]),
          DesktopWslEnvironment.layerTest({
            windowsToWslPath: (distro, windowsPath) =>
              distro === "Ubuntu" && windowsPath === "C:\\Users\\me\\project"
                ? Option.some("/drives/c/Users/me/project")
                : Option.none(),
          }),
        ),
      ),
    ),
  );
});

describe("installRelayTelemetryEnabled", () => {
  // The renderer reads this over sync IPC, so the answer must not wait on the filesystem.
  const relayTelemetryEnabled = (
    env: NodeJS.ProcessEnv,
    policy?: Parameters<typeof DesktopManagedPolicy.layerTest>[0],
    loginShellEnv: NodeJS.ProcessEnv = {},
  ) =>
    Effect.gen(function* () {
      const listeners = new Map<string, DesktopIpc.DesktopIpcSyncListener>();
      const ipcMain: DesktopIpc.DesktopIpcMain = {
        removeHandler: () => undefined,
        handle: () => undefined,
        removeAllListeners: (channel) => void listeners.delete(channel),
        on: (channel, listener) => void listeners.set(channel, listener),
      };
      let discoveryFinished = false;
      const ask = () => {
        const event = { returnValue: undefined as unknown };
        listeners.get(IpcChannels.GET_RELAY_TELEMETRY_ENABLED_CHANNEL)?.(event as never);
        return event.returnValue;
      };
      yield* installRelayTelemetryEnabled().pipe(
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(DesktopShellEnvironment.DesktopShellEnvironment, {
          installIntoProcess: Effect.succeed(true),
          awaitDiscovery: Effect.succeed(true),
          awaitUserShellDiscovery: Effect.succeed(true),
          discoveryFinished: Effect.sync(() => discoveryFinished),
          updates: Stream.empty,
        }),
        Effect.provide(
          Layer.mergeAll(DesktopIpc.layerTest(ipcMain), DesktopManagedPolicy.layerTest(policy)),
        ),
      );
      const beforeDiscovery = ask();
      // The login shell's values land in the process env after startup has installed handlers.
      Object.assign(env, loginShellEnv);
      discoveryFinished = true;
      return { beforeDiscovery, afterDiscovery: ask() };
    }).pipe(Effect.scoped);

  it.effect("reads the desktop host opt-out before returning the renderer policy", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* relayTelemetryEnabled({ T3CODE_TELEMETRY_ENABLED: "false" }), {
        beforeDiscovery: false,
        afterDiscovery: false,
      });
      // Undecided until the login shell is read, so the renderer asks again instead of opting out.
      assert.deepEqual(yield* relayTelemetryEnabled({}), {
        beforeDiscovery: null,
        afterDiscovery: true,
      });
      assert.deepEqual(
        yield* relayTelemetryEnabled({}, undefined, { T3CODE_TELEMETRY_ENABLED: "false" }),
        { beforeDiscovery: null, afterDiscovery: false },
      );
    }),
  );

  it.effect("turns relay tracing off when the managed policy turns telemetry off", () =>
    Effect.gen(function* () {
      const policy = (limits: ManagedPolicyLimits) => ({
        schemaVersion: 1 as const,
        organization: "Example Corp",
        limits,
      });
      const after = function* (...args: Parameters<typeof relayTelemetryEnabled>) {
        return (yield* relayTelemetryEnabled(...args)).afterDiscovery;
      };
      assert.isFalse(yield* after({}, policy({ telemetry: false })));
      assert.isTrue(yield* after({}, policy({ webhookTasks: false })));
      // A policy that cannot be read fails closed.
      assert.isFalse(
        yield* after({}, new ManagedPolicyFileError({ path: "/test", reason: "bad JSON" })),
      );
    }),
  );
});

describe("readMedia", () => {
  it.effect("reads http(s) media only for the main window", () =>
    Effect.gen(function* () {
      const cancel = vi.fn();
      const mib = new Uint8Array(1024 * 1024);
      const fetch = vi.fn(async (url: string) => {
        if (url.endsWith("/missing.png")) return new Response("Not Found", { status: 404 });
        if (url.endsWith("/small.png")) return new Response(new Uint8Array([1, 2]));
        let sent = 0;
        // Reuse a chunk to exercise the streaming limit without allocating the payload.
        const huge = new ReadableStream<Uint8Array>({
          cancel,
          pull: (controller) => (sent++ < 70 ? controller.enqueue(mib) : controller.close()),
        });
        return new Response(huge, {
          headers: url.endsWith("/declared.mp4") ? { "content-length": "200000000" } : {},
        });
      });
      const main = {
        webContents: { id: 1, session: { fetch } },
      } as unknown as Electron.BrowserWindow;
      const read = (url: string, senderId: number) =>
        readMedia
          .handler(url, { sender: { id: senderId } })
          .pipe(
            Effect.provide(
              Layer.mock(ElectronWindow.ElectronWindow)({ main: Effect.succeedSome(main) }),
            ),
          );

      assert.strictEqual(yield* read("https://example.com/a.png", 2), null);
      assert.strictEqual(yield* read("file:///etc/passwd", 1), null);
      assert.strictEqual(fetch.mock.calls.length, 0);
      assert.deepEqual(yield* read("https://example.com/small.png", 1), {
        status: 200,
        mimeType: "",
        data: Buffer.from([1, 2]),
      });
      assert.deepEqual(yield* read("https://example.com/missing.png", 1), {
        status: 404,
        mimeType: "text/plain;charset=UTF-8",
        data: new Uint8Array(),
      });
      const declared = yield* read("https://example.com/declared.mp4", 1);
      assert.deepEqual(declared, { status: 413, mimeType: "", data: new Uint8Array() });
      assert.equal(cancel.mock.calls.length, 1);
      assert.deepEqual(yield* read("https://example.com/huge.mp4", 1), {
        status: 413,
        mimeType: "",
        data: new Uint8Array(),
      });
      assert.equal(cancel.mock.calls.length, 2);
    }),
  );
});

describe("pickProjectFavicon", () => {
  const pickerLayer = (
    pickFiles: () => Effect.Effect<Array<string>>,
    settings?: DesktopAppSettings.DesktopSettings,
  ) =>
    Layer.mergeAll(
      Layer.mock(ElectronDialog.ElectronDialog)({ pickFiles }),
      Layer.mock(ElectronWindow.ElectronWindow)({
        focusedMainOrFirst: Effect.succeedNone,
      }),
      DesktopAppSettings.layerTest(settings),
    );

  it.effect("opens a single-image picker from the project directory", () =>
    Effect.gen(function* () {
      const pickFiles = vi.fn(() => Effect.succeed(["/pictures/icon.png"]));
      const result = yield* pickProjectFavicon
        .handler("/project")
        .pipe(Effect.provide(pickerLayer(pickFiles)));

      assert.strictEqual(result, "/pictures/icon.png");
      assert.deepEqual(pickFiles.mock.calls, [
        [
          {
            owner: Option.none(),
            defaultPath: Option.some("/project"),
            multiple: false,
            filters: [
              {
                name: "Images",
                extensions: [
                  "avif",
                  "bmp",
                  "gif",
                  "ico",
                  "heic",
                  "heif",
                  "jpeg",
                  "jpg",
                  "png",
                  "svg",
                  "tif",
                  "tiff",
                  "webp",
                  "icns",
                ],
              },
            ],
          },
        ],
      ]);
    }),
  );

  it.effect("does not open a picker while the local environment is off", () =>
    Effect.gen(function* () {
      const pickFiles = vi.fn(() => Effect.succeed(["/pictures/icon.png"]));
      const result = yield* pickProjectFavicon.handler("/project").pipe(
        Effect.provide(
          pickerLayer(pickFiles, {
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            localEnvironmentEnabled: false,
          }),
        ),
      );

      assert.strictEqual(result, null);
      assert.strictEqual(pickFiles.mock.calls.length, 0);
    }),
  );
});

describe("syncHtmlFullscreen", () => {
  const fullscreenWindow = (fullscreen: boolean, { animatedExit = false } = {}) => {
    let current = fullscreen;
    let exiting = false;
    const queued: boolean[] = [];
    const leaveListeners: Array<() => void> = [];
    const leave = () => {
      current = false;
      for (const listener of leaveListeners) listener();
    };
    // Like macOS, an animated exit keeps reporting fullscreen and queues requests until it ends.
    const setFullScreen = vi.fn((next: boolean) => {
      if (exiting) queued.push(next);
      else if (next) current = true;
      else if (!current) return;
      else if (animatedExit) exiting = true;
      else leave();
    });
    const finishExit = () => {
      exiting = false;
      leave();
      for (const next of queued.splice(0)) setFullScreen(next);
    };
    const window = {
      webContents: { id: 1 },
      isDestroyed: () => false,
      isFullScreen: () => current,
      setFullScreen,
      on: (event: string, listener: () => void) => {
        if (event === "leave-full-screen") leaveListeners.push(listener);
      },
    } as unknown as Electron.BrowserWindow;
    const layer = Layer.mock(ElectronWindow.ElectronWindow)({ main: Effect.succeedSome(window) });
    return { window, setFullScreen, finishExit, layer };
  };
  const fromMainRenderer = { sender: { id: 1 } };

  it.effect("takes the screen for the app's own fullscreen element and gives it back", () => {
    const { window, layer } = fullscreenWindow(false);
    return Effect.gen(function* () {
      yield* syncHtmlFullscreen.handler(true, fromMainRenderer);
      assert.isTrue(window.isFullScreen());

      yield* syncHtmlFullscreen.handler(false, fromMainRenderer);
      assert.isFalse(window.isFullScreen());
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a window the user had already made fullscreen", () => {
    const { window, setFullScreen, layer } = fullscreenWindow(true);
    return Effect.gen(function* () {
      yield* syncHtmlFullscreen.handler(true, fromMainRenderer);
      yield* syncHtmlFullscreen.handler(false, fromMainRenderer);

      assert.isTrue(window.isFullScreen());
      assert.strictEqual(setFullScreen.mock.calls.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("hands the window back once the user leaves OS fullscreen during playback", () => {
    const { window, layer } = fullscreenWindow(false);
    return Effect.gen(function* () {
      yield* syncHtmlFullscreen.handler(true, fromMainRenderer);
      window.setFullScreen(false);
      window.setFullScreen(true);
      yield* syncHtmlFullscreen.handler(false, fromMainRenderer);

      assert.isTrue(window.isFullScreen());
    }).pipe(Effect.provide(layer));
  });

  it.effect("takes the screen again when the video returns during an animated exit", () => {
    const { window, finishExit, layer } = fullscreenWindow(false, { animatedExit: true });
    return Effect.gen(function* () {
      yield* syncHtmlFullscreen.handler(true, fromMainRenderer);
      yield* syncHtmlFullscreen.handler(false, fromMainRenderer);
      yield* syncHtmlFullscreen.handler(true, fromMainRenderer);
      finishExit();
      assert.isTrue(window.isFullScreen());

      yield* syncHtmlFullscreen.handler(false, fromMainRenderer);
      finishExit();
      assert.isFalse(window.isFullScreen());
    }).pipe(Effect.provide(layer));
  });
});

it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "finds remote editors installed without PATH launchers",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-remote-editors-" });
      for (const app of ["Cursor", "Visual Studio Code", "WebStorm"]) {
        const executable = path.join(
          home,
          "Applications",
          `${app}.app`,
          app === "WebStorm" ? "Contents/MacOS/webstorm" : "Contents/Resources/app/bin/code",
        );
        yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
        yield* fs.writeFileString(executable, "#!/bin/sh\n");
        yield* fs.chmod(executable, 0o755);
      }
      const editors = yield* probeRemoteEditors.handler(undefined).pipe(
        Effect.provideService(HostProcess.Environment, {
          HOME: home,
          PATH: path.join(home, "empty"),
        }),
        Effect.provideService(HostProcess.Platform, "darwin"),
      );
      assert.include(editors, "cursor");
      assert.include(editors, "vscode");
      assert.include(editors, "webstorm");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

describe("probeRemoteEditors PATH scan", () => {
  const FIXTURE_MTIME = 1_767_225_600;
  const platform = HostProcess.Platform.defaultValue();
  const launcherName = (command: string) => (platform === "win32" ? `${command}.cmd` : command);

  const makeFakePath = Effect.fnUntraced(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-probe-path-" });
    const dirs = ["a", "b", "c", "d"].map((name) => path.join(root, name));
    for (const dir of dirs) yield* fs.makeDirectory(dir, { recursive: true });
    // Launchers in different PATH directories, deliberately not in REMOTE_CAPABLE_EDITOR_IDS order.
    for (const [dir, command] of [
      [dirs[2]!, "webstorm"],
      [dirs[0]!, "cursor"],
      [dirs[3]!, "code"],
      [dirs[1]!, "zeditor"],
    ] as const) {
      const file = path.join(dir, launcherName(command));
      yield* fs.writeFileString(file, "#!/bin/sh\n");
      if (platform !== "win32") yield* fs.chmod(file, 0o755);
    }
    if (platform === "win32") {
      const install = path.join(root, "Programs", "Microsoft VS Code Insiders", "bin");
      yield* fs.makeDirectory(install, { recursive: true });
      yield* fs.writeFileString(path.join(install, "CODE.CMD"), "");
    }
    // A listing of a directory changed moments ago is not kept, so age them past that window.
    for (const dir of dirs) yield* fs.utimes(dir, FIXTURE_MTIME, FIXTURE_MTIME);
    yield* TestClock.setTime((FIXTURE_MTIME + 60) * 1000);
    return {
      root,
      env: {
        HOME: root,
        USERPROFILE: root,
        LOCALAPPDATA: root,
        PATH: dirs.join(platform === "win32" ? ";" : ":"),
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
      },
    };
  });

  const countingFileSystem = (reads: Map<string, number>) =>
    Layer.effect(
      FileSystem.FileSystem,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        return FileSystem.FileSystem.of({
          ...fs,
          readDirectory: (target, options) => {
            reads.set(target, (reads.get(target) ?? 0) + 1);
            return fs.readDirectory(target, options);
          },
        });
      }),
    ).pipe(Layer.provideMerge(NodeServices.layer));

  const serialReference = (env: Record<string, string>) =>
    Effect.gen(function* () {
      const available: Array<string> = [];
      for (const editorId of REMOTE_CAPABLE_EDITOR_IDS) {
        const editor = EDITORS.find((candidate) => candidate.id === editorId);
        if (editor && Option.isSome(yield* resolveEditorCommand(editor, env))) {
          available.push(editorId);
        }
      }
      return available;
    });

  it.effect(
    "finds the same editors with one listing per PATH directory and at most 15 Windows command lookups",
    () =>
      Effect.gen(function* () {
        const { env: baseEnv } = yield* makeFakePath();
        const delimiter = platform === "win32" ? ";" : ":";
        const reads = new Map<string, number>();
        let commandLookups = 0;
        const tracer = Tracer.make({
          span: (options) => {
            if (
              options.name === "shell.resolveCommandPath" ||
              options.name === "shell.resolveCommandPaths"
            ) {
              commandLookups++;
            }
            return new Tracer.NativeSpan(options);
          },
        });
        // Distinct PATH values keep one scan from answering the other out of the resolution cache.
        const serialEnv = { ...baseEnv, PATH: `${baseEnv.PATH}${delimiter}${baseEnv.HOME}x1` };
        const probeEnv = { ...baseEnv, PATH: `${baseEnv.PATH}${delimiter}${baseEnv.HOME}x2` };
        const serial = yield* serialReference(serialEnv).pipe(
          Effect.provideServiceEffect(PathDirectoryListings, makePathDirectoryListings),
          Effect.withTracer(tracer),
        );
        const serialLookups = commandLookups;
        commandLookups = 0;
        const probed = yield* probeRemoteEditors
          .handler(undefined)
          .pipe(
            Effect.provideService(HostProcess.Environment, probeEnv),
            Effect.provideService(HostProcess.Platform, platform),
            Effect.provide(countingFileSystem(reads)),
            Effect.withTracer(tracer),
          );
        // The host can add editors from app folders the fixture can't redirect (e.g. /Applications).
        const fixtureEditors =
          platform === "win32"
            ? ["cursor", "vscode", "vscode-insiders", "zed", "webstorm"]
            : ["cursor", "vscode", "zed", "webstorm"];
        assert.deepStrictEqual(
          serial.filter((id) => fixtureEditors.includes(id)),
          fixtureEditors,
        );
        assert.deepStrictEqual(probed, serial);
        // Only PATH entries count: resolveEditorCommand also reads app folders such as /Applications
        // on macOS. PATH directories are listed on Windows only, once even for concurrent probes.
        const pathReads = probeEnv.PATH.split(delimiter)
          .filter((entry) => entry.length > 0)
          .map((entry) => reads.get(entry) ?? 0);
        assert.strictEqual(Math.max(...pathReads), platform === "win32" ? 1 : 0);
        if (platform === "win32") {
          assert.isAtMost(commandLookups, 15);
          assert.isBelow(commandLookups, serialLookups);
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
