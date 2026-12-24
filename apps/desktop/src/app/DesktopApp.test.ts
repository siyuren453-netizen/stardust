import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import { ChildProcessSpawner } from "effect/process";
import * as NetService from "@t3tools/shared/Net";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

const electronMock = vi.hoisted(() => {
  interface MockTrayInstance {
    readonly setToolTip: ReturnType<typeof vi.fn>;
    readonly setContextMenu: ReturnType<typeof vi.fn>;
    readonly on: ReturnType<typeof vi.fn>;
    readonly destroy: ReturnType<typeof vi.fn>;
    readonly isDestroyed: () => boolean;
    readonly listeners: Map<string, () => void>;
  }
  const trays: MockTrayInstance[] = [];
  const menuTemplates: Electron.MenuItemConstructorOptions[][] = [];
  const activeBlockers = new Set<number>();
  let nextBlockerId = 1;

  class MockTray {
    private destroyed = false;
    readonly listeners = new Map<string, () => void>();
    readonly setToolTip = vi.fn();
    readonly setContextMenu = vi.fn();
    readonly on = vi.fn((event: string, listener: () => void) => {
      this.listeners.set(event, listener);
    });
    readonly destroy = vi.fn(() => {
      this.destroyed = true;
    });
    readonly isDestroyed = () => this.destroyed;

    constructor(_image: unknown) {
      trays.push(this);
    }
  }

  return {
    trays,
    menuTemplates,
    activeBlockers,
    MockTray,
    createFromPath: vi.fn(() => ({ isEmpty: () => false })),
    buildFromTemplate: vi.fn((template: Electron.MenuItemConstructorOptions[]) => {
      menuTemplates.push(template);
      return { template };
    }),
    powerSaveStart: vi.fn((_type: string) => {
      const id = nextBlockerId++;
      activeBlockers.add(id);
      return id;
    }),
    powerSaveStop: vi.fn((id: number) => {
      activeBlockers.delete(id);
    }),
    powerSaveIsStarted: vi.fn((id: number) => activeBlockers.has(id)),
    showNotification: vi.fn(),
    clipboardWriteText: vi.fn(),
    getLoginItemSettings: vi.fn(() => ({ wasOpenedAsHidden: false, openAtLogin: false })),
    setLoginItemSettings: vi.fn(),
    reset() {
      trays.length = 0;
      menuTemplates.length = 0;
      activeBlockers.clear();
      this.createFromPath.mockClear();
      this.buildFromTemplate.mockClear();
      this.powerSaveStart.mockClear();
      this.powerSaveStop.mockClear();
      this.powerSaveIsStarted.mockClear();
      this.showNotification.mockClear();
      this.clipboardWriteText.mockClear();
      this.getLoginItemSettings.mockReset();
      this.getLoginItemSettings.mockReturnValue({ wasOpenedAsHidden: false, openAtLogin: false });
      this.setLoginItemSettings.mockClear();
    },
  };
});

vi.mock("electron", () => ({
  app: {
    getLoginItemSettings: electronMock.getLoginItemSettings,
    setLoginItemSettings: electronMock.setLoginItemSettings,
  },
  Notification: class {
    static isSupported() {
      return true;
    }
    readonly options: Electron.NotificationConstructorOptions;
    constructor(options: Electron.NotificationConstructorOptions) {
      this.options = options;
    }
    show() {
      electronMock.showNotification(this.options);
    }
  },
  clipboard: {
    writeText: electronMock.clipboardWriteText,
  },
  Tray: electronMock.MockTray,
  Menu: { buildFromTemplate: electronMock.buildFromTemplate },
  nativeImage: { createFromPath: electronMock.createFromPath },
  powerSaveBlocker: {
    start: electronMock.powerSaveStart,
    stop: electronMock.powerSaveStop,
    isStarted: electronMock.powerSaveIsStarted,
  },
}));
vi.mock("@clerk/electron", () => ({ createClerkBridge: vi.fn() }));
vi.mock("@clerk/electron/storage", () => ({ storage: vi.fn() }));
vi.mock("../ipc/DesktopIpcHandlers.ts", () => ({
  installDesktopIpcHandlers: () => Effect.void,
}));
vi.mock("../updates/DesktopRemoteUpdates.ts", () => ({ listen: Effect.void }));
vi.mock("./DesktopStartupRecovery.ts", () => ({ listen: Effect.void }));
vi.mock("../backend/DesktopBackendRecoveryProcess.ts", () => ({
  make: () => ({ recover: () => Promise.resolve() }),
}));

import * as DesktopApp from "./DesktopApp.ts";
import * as DesktopAppActivation from "./DesktopAppActivation.ts";
import * as DesktopAppIdentity from "./DesktopAppIdentity.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopClerk from "./DesktopClerk.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import * as DesktopLinuxUrlHandler from "./DesktopLinuxUrlHandler.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";
import * as DesktopShutdown from "./DesktopShutdown.ts";
import * as DesktopState from "./DesktopState.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as PreviewPasskeys from "../preview/Passkeys.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopApplicationMenu from "../window/DesktopApplicationMenu.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  sharedWindowsPowerSaveBlocker,
  sharedWindowsTrayKeepAlive,
} from "../window/WindowsDesktopPolish.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DesktopWslBackend from "../wsl/DesktopWslBackend.ts";

import * as BrowserImport from "../preview/BrowserImport/BrowserImport.ts";
import * as DesktopBackendConfiguration from "../backend/DesktopBackendConfiguration.ts";
import * as DesktopCliCommand from "./DesktopCliCommand.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopConnectionCatalogStore from "./DesktopConnectionCatalogStore.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopManagedPolicy from "./DesktopManagedPolicy.ts";
import * as DesktopPrimaryPaste from "./DesktopPrimaryPaste.ts";
import * as DesktopSshEnvironment from "../ssh/DesktopSshEnvironment.ts";
import * as DesktopSshPasswordPrompts from "../ssh/DesktopSshPasswordPrompts.ts";
import * as DesktopTelemetryPublisher from "../telemetry/DesktopTelemetryPublisher.ts";
import * as DesktopWebLinks from "./DesktopWebLinks.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as MacPermissions from "../permissions/MacPermissions.ts";
import * as LoopbackTunnel from "../preview/LoopbackTunnel.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as AppleSpeech from "../speech/AppleSpeech.ts";

interface StubbedDesktop {
  readonly localEnvironmentEnabled: boolean;
  readonly environment: Partial<DesktopEnvironment.DesktopEnvironment["Service"]>;
  readonly fileSystem: Layer.Layer<FileSystem.FileSystem>;
  readonly record: (event: string) => Effect.Effect<void>;
  readonly windowStarted: Deferred.Deferred<void>;
  readonly firstReveal?: Deferred.Deferred<void>;
  readonly registerLinuxUrlHandler: Effect.Effect<void>;
  readonly backends?: ReadonlyArray<{ readonly stop: () => Effect.Effect<void> }>;
  readonly flushRendererHistory?: Effect.Effect<void>;
  readonly tokenRequested?: Deferred.Deferred<void>;
  readonly readCatalog?: DesktopConnectionCatalogStore.DesktopConnectionCatalogStore["Service"]["get"];
  readonly activationStarted?: Deferred.Deferred<void>;
  readonly iconPaths?: DesktopAssets.DesktopIconPaths;
  readonly onAppEvent?: ElectronApp.ElectronApp["Service"]["on"];
  readonly quitApp?: Effect.Effect<void>;
  readonly lifecycle?: DesktopLifecycle.DesktopLifecycle["Service"];
  readonly prepareForShutdown?: Effect.Effect<boolean>;
  readonly revealOrCreateMain?: Effect.Effect<void>;
  readonly showConnectingSplash?: Effect.Effect<void>;
  readonly dispatchMenuAction?: (
    action: string,
    options?: { readonly reveal?: boolean },
  ) => Effect.Effect<void>;
  readonly serverExposureState?: { readonly endpointUrl: string | null };
  readonly args?: ReadonlyArray<string>;
}

function createAppEventHub() {
  const listeners = new Map<string, Set<(...args: readonly unknown[]) => void>>();
  const on: ElectronApp.ElectronApp["Service"]["on"] = (eventName, listener) => {
    const fn = listener as unknown as (...args: readonly unknown[]) => void;
    return Effect.acquireRelease(
      Effect.sync(() => {
        let set = listeners.get(eventName);
        if (!set) {
          set = new Set();
          listeners.set(eventName, set);
        }
        set.add(fn);
      }),
      () =>
        Effect.sync(() => {
          const set = listeners.get(eventName);
          if (!set) return;
          set.delete(fn);
          if (set.size === 0) listeners.delete(eventName);
        }),
    ).pipe(Effect.asVoid);
  };
  const emit = (eventName: string, ...args: readonly unknown[]) => {
    const registered = listeners.get(eventName);
    if (!registered) return;
    for (const listener of Array.from(registered)) {
      listener(...args);
    }
  };
  const emitCancelable = (eventName: string) => {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    emit(eventName, event);
    return event;
  };
  return { listeners, on, emit, emitCancelable };
}

const runStubbedDesktop = (stub: StubbedDesktop) =>
  Effect.gen(function* () {
    const quitting = yield* Ref.make(false);
    const baseApp = DesktopApp.program
      .pipe(
        Effect.provide(NodeCrypto.layer),
        Effect.provideService(DesktopAppIdentity.DesktopAppIdentity, {
          configure: stub.record("identity"),
        } as DesktopAppIdentity.DesktopAppIdentity["Service"]),
        Effect.provideService(ElectronApp.ElectronApp, {
          setPath: () => Effect.void,
          systemLocale: Effect.succeed("en-US"),
          whenReady: stub.record("ready"),
          on: stub.onAppEvent ?? (() => Effect.void),
          onBeforeQuitForUpdate: () => Effect.void,
          quit: stub.quitApp ?? Effect.void,
        } as unknown as ElectronApp.ElectronApp["Service"]),
        Effect.provideService(ElectronDialog.ElectronDialog, {
          showErrorBox: () => Effect.die("unexpected fatal startup error"),
        } as unknown as ElectronDialog.ElectronDialog["Service"]),
        Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
          platform: "linux",
          displayName: "Stardust",
          isDevelopment: false,
          isPackaged: true,
          stateDir: "/isolated/userdata",
          configuredBackendPort: Option.some(3773),
          defaultDesktopSettings: { serverExposureMode: "local-only" },
          ...stub.environment,
        } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
        Effect.provideService(DesktopPreReadyPlatform.DesktopPreReadyElectronOptions, {
          linux: null,
          linuxPasswordStoreCommandLine: "basic",
        }),
        Effect.provideService(DesktopShellEnvironment.DesktopShellEnvironment, {
          installIntoProcess: Effect.succeed(true),
          awaitDiscovery: Effect.succeed(true),
          awaitUserShellDiscovery: Effect.succeed(true),
          awaitSettledDiscovery: Effect.void,
          discoveryFinished: Effect.succeed(true),
          updates: Stream.empty,
        }),
        Effect.provideService(DesktopAppSettings.DesktopAppSettings, {
          load: Effect.void,
          get: Effect.succeed({
            localEnvironmentEnabled: stub.localEnvironmentEnabled,
            serverExposureMode: "local-only",
          }),
        } as unknown as DesktopAppSettings.DesktopAppSettings["Service"]),
        Effect.provideService(
          DesktopLifecycle.DesktopLifecycle,
          stub.lifecycle ??
            DesktopLifecycle.DesktopLifecycle.of({
              register: () => Effect.void,
              relaunch: () => Effect.void,
            }),
        ),
        Effect.provideService(DesktopClerk.DesktopClerk, {
          userDataPath: "/isolated/userdata",
          configure: Effect.void,
        } as DesktopClerk.DesktopClerk["Service"]),
        Effect.provideService(ElectronSafeStorage.ElectronSafeStorage, {
          selectedStorageBackend: Effect.succeedNone,
        } as unknown as ElectronSafeStorage.ElectronSafeStorage["Service"]),
        Effect.provideService(PreviewPasskeys.PreviewPasskeys, {
          configure: Effect.void,
        } as PreviewPasskeys.PreviewPasskeys["Service"]),
        Effect.provideService(DesktopApplicationMenu.DesktopApplicationMenu, {
          configure: stub.record("menu"),
        }),
        Effect.provideService(DesktopLinuxUrlHandler.DesktopLinuxUrlHandler, {
          register: stub.registerLinuxUrlHandler,
        }),
      )
      .pipe(
        Effect.provideService(ElectronProtocol.ElectronProtocol, {
          registerDesktopProtocol: () => Effect.void,
        } as unknown as ElectronProtocol.ElectronProtocol["Service"]),
        Effect.provideService(DesktopLegacyLocalStorage.DesktopLegacyLocalStorage, {
          load: () => Effect.void,
        } as unknown as DesktopLegacyLocalStorage.DesktopLegacyLocalStorage["Service"]),
        Effect.provideService(DesktopSnapShot.DesktopSnapShot, {
          initialize: Effect.void,
        } as DesktopSnapShot.DesktopSnapShot["Service"]),
        Effect.provideService(DesktopState.DesktopState, {
          quitting,
        } as DesktopState.DesktopState["Service"]),
        Effect.provideService(DesktopWindow.DesktopWindow, {
          ensureMain: stub
            .record("window")
            .pipe(Effect.andThen(Deferred.succeed(stub.windowStarted, undefined))),
          createMainIfBackendReady: stub
            .record("window")
            .pipe(Effect.andThen(Deferred.succeed(stub.windowStarted, undefined))),
          revealOrCreateMain: stub.revealOrCreateMain ?? Effect.void,
          prepareForShutdown: stub.prepareForShutdown ?? Effect.succeed(true),
          flushMainWindowBounds: Effect.void,
          showConnectingSplash: stub.showConnectingSplash ?? Effect.void,
          awaitFirstReveal: Deferred.await(stub.firstReveal ?? stub.windowStarted),
          dispatchMenuAction: stub.dispatchMenuAction ?? (() => Effect.void),
        } as unknown as DesktopWindow.DesktopWindow["Service"]),
        Effect.provideService(DesktopBackendPool.DesktopBackendPool, {
          primary: Effect.succeed({
            start: stub.record("backend"),
            currentConfig: Effect.succeedSome({ preflightFailure: Option.none() }),
          }),
          list: Effect.succeed(stub.backends ?? []),
        } as unknown as DesktopBackendPool.DesktopBackendPool["Service"]),
        Effect.provideService(DesktopServerExposure.DesktopServerExposure, {
          getState: Effect.succeed({
            mode: stub.serverExposureState?.endpointUrl ? "network-accessible" : "local-only",
            endpointUrl: stub.serverExposureState?.endpointUrl ?? null,
            advertisedHost: null,
            tailscaleServeEnabled: false,
            tailscaleServePort: 443,
          }),
          configureFromSettings: () => Effect.succeed({ mode: "local-only" }),
          backendConfig: Effect.succeed({ httpBaseUrl: new URL("http://127.0.0.1:3773") }),
        } as unknown as DesktopServerExposure.DesktopServerExposure["Service"]),
        Effect.provideService(DesktopWslBackend.DesktopWslBackend, {
          reconcile: Effect.void,
        } as DesktopWslBackend.DesktopWslBackend["Service"]),
        Effect.provideService(DesktopAppActivation.DesktopAppActivation, {
          start: stub.activationStarted
            ? Deferred.succeed(stub.activationStarted, undefined)
            : Effect.void,
        } as unknown as DesktopAppActivation.DesktopAppActivation["Service"]),
        Effect.provideService(DesktopRendererHistory.DesktopRendererHistory, {
          shutdown: stub.flushRendererHistory ?? Effect.void,
        } as DesktopRendererHistory.DesktopRendererHistory["Service"]),
      );
    const runApp = stub.iconPaths
      ? baseApp.pipe(
          Effect.provideService(DesktopAssets.DesktopAssets, {
            iconPaths: Effect.succeed(stub.iconPaths),
          } as DesktopAssets.DesktopAssets["Service"]),
        )
      : baseApp;
    const withArgs = stub.args
      ? runApp.pipe(Effect.provideService(HostProcess.Arguments, stub.args))
      : runApp;
    return yield* withArgs.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(BrowserImport.BrowserImport, {}),
          Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {}),
          Layer.mock(DesktopBackendConfiguration.DesktopBackendConfiguration, {}),
          Layer.mock(DesktopCliCommand.DesktopCliCommand, {
            installOnFirstLaunch: Effect.void,
          }),
          Layer.mock(DesktopClientSettings.DesktopClientSettings, {
            get: Effect.succeedNone,
          }),
          Layer.succeed(DesktopConnectionCatalogStore.DesktopConnectionCatalogStore, {
            get: stub.readCatalog ?? Effect.succeedNone,
            set: () => Effect.succeed(true),
          }),
          Layer.mock(DesktopIpc.DesktopIpc, {}),
          Layer.mock(DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth, {
            getBearerToken: stub
              .record("token")
              .pipe(
                Effect.andThen(
                  stub.tokenRequested
                    ? Deferred.succeed(stub.tokenRequested, undefined)
                    : Effect.void,
                ),
                Effect.as("token"),
              ),
          }),
          Layer.mock(DesktopManagedPolicy.DesktopManagedPolicy, {}),
          Layer.succeed(DesktopPrimaryPaste.DesktopPrimaryPaste, { enabled: true }),
          Layer.mock(DesktopSshEnvironment.DesktopSshEnvironment, {}),
          Layer.mock(DesktopSshPasswordPrompts.DesktopSshPasswordPrompts, {}),
          Layer.mock(DesktopTelemetryPublisher.DesktopTelemetryPublisher, {}),
          Layer.mock(DesktopUpdates.DesktopUpdates, {
            configure: Effect.void,
            prepareInstallOnQuit: Effect.succeed(true),
          }),
          Layer.mock(DesktopWebLinks.DesktopWebLinks, {}),
          Layer.mock(DesktopWslEnvironment.DesktopWslEnvironment, {}),
          Layer.mock(ElectronMenu.ElectronMenu, {}),
          Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor, {}),
          Layer.mock(ElectronShell.ElectronShell, {}),
          Layer.mock(ElectronTheme.ElectronTheme, {
            onUpdated: () => Effect.void,
          }),
          Layer.mock(ElectronWindow.ElectronWindow, {
            destroyAll: Effect.void,
          }),
          Layer.mock(MacPermissions.MacPermissions, {}),
          Layer.mock(AppleSpeech.AppleSpeech, {}),
          Layer.mock(LoopbackTunnel.LoopbackTunnel, {}),
          Layer.mock(PreviewManager.PreviewManager, {
            isBrowserPartition: () => {
              throw new Error("unexpected browser partition lookup");
            },
          }),
          stub.fileSystem,
          Layer.mock(NetService.NetService, {}),
          Path.layer,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("unexpected HTTP request")),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  });

it.effect.each([false, true])(
  "stops backends together before flushing history and cancels Linux registration, stop defect=%s",
  (stopDefect) =>
    Effect.gen(function* () {
      const registrationStarted = yield* Deferred.make<void>();
      const releaseRegistration = yield* Deferred.make<void>();
      const registrationStopped = yield* Deferred.make<void>();
      const windowStarted = yield* Deferred.make<void>();
      const firstReveal = yield* Deferred.make<void>();
      const firstStopStarted = yield* Deferred.make<void>();
      const secondStopStarted = yield* Deferred.make<void>();
      const releaseStops = yield* Deferred.make<void>();
      const historyStarted = yield* Deferred.make<void>();
      const releaseHistory = yield* Deferred.make<void>();
      const tokenRequested = yield* Deferred.make<void>();
      const catalogStarted = yield* Deferred.make<void>();
      const events: string[] = [];
      const app = yield* runStubbedDesktop({
        localEnvironmentEnabled: true,
        environment: {},
        fileSystem: FileSystem.layerNoop({}),
        record: (event) =>
          Effect.sync(() => {
            events.push(event);
          }),
        windowStarted,
        firstReveal,
        tokenRequested,
        readCatalog: Effect.gen(function* () {
          assert.include(events, "ready");
          yield* Deferred.succeed(catalogStarted, undefined);
          return yield* Effect.never;
        }),
        registerLinuxUrlHandler: Deferred.succeed(registrationStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseRegistration)),
          Effect.ensuring(Deferred.succeed(registrationStopped, undefined)),
        ),
        backends: [
          {
            stop: () =>
              Deferred.succeed(firstStopStarted, undefined).pipe(
                Effect.andThen(Deferred.await(releaseStops)),
                Effect.andThen(stopDefect ? Effect.die("stop defect") : Effect.void),
              ),
          },
          {
            stop: () =>
              Deferred.succeed(secondStopStarted, undefined).pipe(
                Effect.andThen(Deferred.await(releaseStops)),
              ),
          },
        ],
        flushRendererHistory: Deferred.succeed(historyStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseHistory)),
          Effect.asVoid,
        ),
      });
      yield* Deferred.await(windowStarted);
      yield* Deferred.await(catalogStarted);
      assert.isFalse(yield* Deferred.isDone(registrationStarted));
      yield* Deferred.succeed(firstReveal, undefined);
      yield* Deferred.await(registrationStarted);
      yield* Deferred.await(tokenRequested);
      // The backend spawns before menus, and its token is minted without waiting for the renderer.
      assert.deepEqual(
        events.filter((event) => event !== "token"),
        ["identity", "ready", "backend", "menu", "window"],
      );
      assert.isAbove(events.indexOf("token"), events.indexOf("backend"));
      assert.isFalse(yield* Deferred.isDone(registrationStopped));
      const shutdown = yield* DesktopShutdown.DesktopShutdown;
      yield* shutdown.request;
      yield* Deferred.await(firstStopStarted);
      yield* Deferred.await(secondStopStarted);
      assert.isFalse(yield* Deferred.isDone(historyStarted));
      assert.isFalse(yield* shutdown.isComplete);
      yield* Deferred.succeed(releaseStops, undefined);
      yield* Deferred.await(historyStarted);
      assert.isFalse(yield* shutdown.isComplete);
      yield* Deferred.succeed(releaseHistory, undefined);
      const result = yield* Fiber.await(app);
      assert.equal(Exit.isFailure(result), stopDefect);
      assert.isTrue(yield* shutdown.isComplete);
      assert.isTrue(yield* Deferred.isDone(registrationStopped));
    }).pipe(Effect.provide(DesktopShutdown.layer)),
);

it.effect(
  "points a stale t3 launcher at the updated AppImage and accepts t3 <dir> with Local environment off",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-desktop-app-" });
      const launcher = DesktopCliShim.launcherPath({
        path,
        baseDir,
        platform: "linux",
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      const removedAppImage = path.join(baseDir, "T3-Code-0.1.6-x86_64.AppImage");
      const updatedAppImage = path.join(baseDir, "T3-Code-0.1.7-x86_64.AppImage");
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(
        launcher,
        DesktopCliShim.renderCliShim({
          target: { kind: "appimage", appImage: removedAppImage, executableName: "t3code" },
          shimPath: launcher,
          t3Home: baseDir,
        }),
      );
      yield* fs.writeFileString(updatedAppImage, "", { mode: 0o755 });
      const windowStarted = yield* Deferred.make<void>();
      const activationStarted = yield* Deferred.make<void>();

      const app = yield* runStubbedDesktop({
        localEnvironmentEnabled: false,
        activationStarted,
        environment: {
          path,
          baseDir,
          serverRoot: path.join(baseDir, "resources", "app.asar"),
          appImagePath: Option.some(updatedAppImage),
        },
        fileSystem: Layer.succeed(FileSystem.FileSystem, fs),
        record: () => Effect.void,
        windowStarted,
        registerLinuxUrlHandler: Effect.void,
      });
      yield* Deferred.await(windowStarted);
      yield* (yield* DesktopShutdown.DesktopShutdown).request;
      yield* Fiber.join(app);

      const content = yield* fs.readFileString(launcher);
      assert.include(
        content,
        `app='${updatedAppImage}'`,
        "startup left the t3 launcher pointing at the removed AppImage",
      );
      assert.isTrue(
        yield* Deferred.isDone(activationStarted),
        "startup left the t3 <dir> control socket closed",
      );
    }).pipe(Effect.provide(Layer.mergeAll(DesktopShutdown.layer, NodeServices.layer))),
);

it.effect(
  "keeps Windows tray and powerSaveBlocker alive after a cancelled before-quit and disposes them idempotently on confirmed shutdown",
  () =>
    Effect.gen(function* () {
      electronMock.reset();
      const disposeBlockerSpy = yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(sharedWindowsPowerSaveBlocker, "dispose").mockImplementation(() => undefined),
        ),
        (spy) =>
          Effect.sync(() => {
            spy.mockRestore();
          }),
      );
      const hub = createAppEventHub();
      const windowStarted = yield* Deferred.make<void>();
      const activationStarted = yield* Deferred.make<void>();
      const cancelLogged = yield* Deferred.make<void>();
      const finalQuitCalled = yield* Deferred.make<void>();
      const revealCalled = yield* Deferred.make<void>();
      let quitAttempts = 0;

      const cancelLogger = Logger.make(({ message }) => {
        if (
          message === "quit cancelled because drafts are not saved" ||
          (Array.isArray(message) &&
            message.includes("quit cancelled because drafts are not saved"))
        ) {
          Deferred.doneUnsafe(cancelLogged, Exit.void);
        }
      });

      const app = yield* runStubbedDesktop({
        localEnvironmentEnabled: true,
        environment: { platform: "win32", displayName: "Stardust" },
        fileSystem: FileSystem.layerNoop({}),
        record: () => Effect.void,
        windowStarted,
        activationStarted,
        registerLinuxUrlHandler: Effect.void,
        iconPaths: {
          ico: Option.some("C:\\app\\icon.ico"),
          icns: Option.none(),
          png: Option.none(),
        },
        onAppEvent: hub.on,
        quitApp: Effect.sync(() => {
          const beforeQuit = hub.emitCancelable("before-quit");
          if (beforeQuit.defaultPrevented) return;
          hub.emitCancelable("will-quit");
        }).pipe(
          Effect.andThen(
            Effect.suspend(() =>
              quitAttempts >= 2 ? Deferred.succeed(finalQuitCalled, undefined) : Effect.void,
            ),
          ),
          Effect.asVoid,
        ),
        lifecycle: DesktopLifecycle.make,
        prepareForShutdown: Effect.sync(() => {
          quitAttempts += 1;
          return quitAttempts >= 2;
        }),
        revealOrCreateMain: Deferred.succeed(revealCalled, undefined).pipe(Effect.asVoid),
      }).pipe(Effect.provide(Logger.layer([cancelLogger], { mergeWithExisting: true })));

      yield* Deferred.await(windowStarted);
      yield* Deferred.await(activationStarted);

      assert.equal(electronMock.trays.length, 1);
      const tray = electronMock.trays[0]!;
      assert.isFalse(tray.isDestroyed());
      assert.equal(hub.listeners.get("will-quit")?.size, 1);

      // First quit attempt is cancelled via before-quit preventDefault + prepareForShutdown(false).
      const initialMenu = electronMock.menuTemplates[0]!;
      const quitItem = initialMenu.find((item) => item.label === "Quit");
      assert.isDefined(quitItem);
      quitItem.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      yield* Deferred.await(cancelLogged);
      // Let DesktopLifecycle's .then() continuation reset quit.phase back to "running".
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            queueMicrotask(() => queueMicrotask(resolve));
          }),
      );

      assert.isFalse(tray.isDestroyed());
      assert.equal(tray.destroy.mock.calls.length, 0);
      assert.equal(disposeBlockerSpy.mock.calls.length, 0);

      // Tray menu remains functional after the cancelled quit.
      initialMenu[0]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      yield* Deferred.await(revealCalled);

      // Second quit attempt is confirmed: scope finalizer disposes tray/blocker once, then will-quit fires.
      quitItem.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      yield* Fiber.join(app);
      yield* Deferred.await(finalQuitCalled);

      assert.equal(quitAttempts, 2);
      assert.isTrue(tray.isDestroyed());
      assert.equal(tray.destroy.mock.calls.length, 1);
      assert.equal(disposeBlockerSpy.mock.calls.length, 1);
      assert.isUndefined(hub.listeners.get("will-quit"));
    }).pipe(Effect.provide(DesktopShutdown.layer)),
);

it.effect(
  "disposes Windows tray and powerSaveBlocker idempotently on unprevented will-quit without leaking across scope close",
  () =>
    Effect.gen(function* () {
      electronMock.reset();
      const hub = createAppEventHub();
      const windowStarted = yield* Deferred.make<void>();
      const activationStarted = yield* Deferred.make<void>();

      const app = yield* runStubbedDesktop({
        localEnvironmentEnabled: true,
        environment: { platform: "win32", displayName: "Stardust" },
        fileSystem: FileSystem.layerNoop({}),
        record: () => Effect.void,
        windowStarted,
        activationStarted,
        registerLinuxUrlHandler: Effect.void,
        iconPaths: {
          ico: Option.some("C:\\app\\icon.ico"),
          icns: Option.none(),
          png: Option.none(),
        },
        onAppEvent: hub.on,
      });

      yield* Deferred.await(windowStarted);
      yield* Deferred.await(activationStarted);

      assert.equal(electronMock.trays.length, 1);
      const tray = electronMock.trays[0]!;
      assert.isUndefined(hub.listeners.get("before-quit"));
      assert.equal(hub.listeners.get("will-quit")?.size, 1);

      assert.isTrue(sharedWindowsPowerSaveBlocker.setActiveTaskCount(2));
      assert.equal(electronMock.activeBlockers.size, 1);

      // Prevented before-quit / will-quit leaves both tray and powerSaveBlocker active and toggleable.
      hub.emitCancelable("before-quit");
      const preventedWillQuit = { defaultPrevented: true, preventDefault() {} };
      hub.emit("will-quit", preventedWillQuit);
      assert.isFalse(tray.isDestroyed());
      assert.equal(electronMock.activeBlockers.size, 1);

      const togglePowerSave = electronMock.menuTemplates[0]!.find(
        (item) => item.label === "Prevent Sleep During Long Tasks",
      )!;
      togglePowerSave.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      assert.equal(electronMock.activeBlockers.size, 0);
      electronMock.menuTemplates[1]!.find(
        (item) => item.label === "Prevent Sleep During Long Tasks",
      )!.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      assert.equal(electronMock.activeBlockers.size, 1);

      // Genuine will-quit disposes tray and powerSaveBlocker once; repeated will-quit and scope close are idempotent.
      hub.emitCancelable("will-quit");
      assert.isTrue(tray.isDestroyed());
      assert.equal(tray.destroy.mock.calls.length, 1);
      assert.equal(electronMock.activeBlockers.size, 0);
      assert.isFalse(sharedWindowsPowerSaveBlocker.setActiveTaskCount(3));

      hub.emitCancelable("will-quit");
      yield* (yield* DesktopShutdown.DesktopShutdown).request;
      yield* Fiber.join(app);

      assert.equal(tray.destroy.mock.calls.length, 1);
      assert.equal(electronMock.activeBlockers.size, 0);
      assert.isUndefined(hub.listeners.get("will-quit"));
    }).pipe(Effect.provide(DesktopShutdown.layer)),
);

it.effect(
  "starts hidden in Windows system tray on --hidden without showing splash or main window, and wires quick tray actions",
  () =>
    Effect.gen(function* () {
      electronMock.reset();
      sharedWindowsTrayKeepAlive.reset();
      const hub = createAppEventHub();
      const windowStarted = yield* Deferred.make<void>();
      const activationStarted = yield* Deferred.make<void>();
      const revealCalled = yield* Deferred.make<void>();
      const allMenuActionsDispatched = yield* Deferred.make<void>();
      const clipboardWritten = yield* Deferred.make<string>();
      electronMock.getLoginItemSettings.mockReturnValue({
        wasOpenedAsHidden: false,
        openAtLogin: true,
      });
      const splashShown: string[] = [];
      const menuActions: Array<{ readonly action: string; readonly reveal?: boolean }> = [];
      electronMock.clipboardWriteText.mockImplementation((text: string) => {
        Deferred.doneUnsafe(clipboardWritten, Exit.succeed(text));
      });

      const app = yield* runStubbedDesktop({
        localEnvironmentEnabled: true,
        environment: { platform: "win32", displayName: "微光", isPackaged: true },
        fileSystem: FileSystem.layerNoop({}),
        record: () => Effect.void,
        windowStarted,
        activationStarted,
        registerLinuxUrlHandler: Effect.void,
        args: ["Stardust.exe", "--hidden"],
        iconPaths: {
          ico: Option.some("C:\\app\\icon.ico"),
          icns: Option.none(),
          png: Option.none(),
        },
        onAppEvent: hub.on,
        serverExposureState: { endpointUrl: "http://192.168.1.50:3773" },
        showConnectingSplash: Effect.sync(() => {
          splashShown.push("splash");
        }),
        revealOrCreateMain: Deferred.succeed(revealCalled, undefined).pipe(Effect.asVoid),
        dispatchMenuAction: (action, options) =>
          Effect.gen(function* () {
            menuActions.push({
              action,
              ...(options?.reveal === undefined ? {} : { reveal: options.reveal }),
            });
            if (menuActions.length >= 3) {
              yield* Deferred.succeed(allMenuActionsDispatched, undefined);
            }
          }),
      });

      yield* Deferred.await(activationStarted);
      assert.equal(electronMock.trays.length, 1);
      assert.equal(splashShown.length, 0);
      assert.isFalse(yield* Deferred.isDone(windowStarted));
      assert.isTrue(sharedWindowsTrayKeepAlive.isStartHiddenPending());

      const template = electronMock.menuTemplates[0]!;
      template
        .find((item) => item.label === "New Thread")
        ?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      template
        .find((item) => item.label === "Open Assistant")
        ?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      template
        .find((item) => item.label === "Open File Transfer")
        ?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      yield* Deferred.await(allMenuActionsDispatched);
      assert.deepEqual(menuActions, [
        { action: "new-thread", reveal: true },
        { action: "open-assistant", reveal: true },
        { action: "open-file-transfer", reveal: true },
      ]);
      assert.isFalse(sharedWindowsTrayKeepAlive.isStartHiddenPending());

      template
        .find((item) => item.label === "Copy Pairing URL")
        ?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      assert.equal(yield* Deferred.await(clipboardWritten), "http://192.168.1.50:3773");
      assert.deepEqual(electronMock.showNotification.mock.lastCall, [
        { title: "Glimmer", body: "Pairing URL copied." },
      ]);
      assert.isTrue(template.find((item) => item.label === "Launch in Tray at Login")?.checked);

      electronMock.trays[0]!.listeners.get("click")?.();
      yield* Deferred.await(revealCalled);

      yield* (yield* DesktopShutdown.DesktopShutdown).request;
      yield* Fiber.join(app);
      sharedWindowsTrayKeepAlive.reset();
    }).pipe(Effect.provide(DesktopShutdown.layer)),
);

it("keeps Glimmer's backend on port 3773 so saved phone and remote connections still reach it", () => {
  assert.equal(DesktopApp.DEFAULT_DESKTOP_BACKEND_PORT, 3773);
});
