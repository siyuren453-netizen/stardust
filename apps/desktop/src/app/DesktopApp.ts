import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Electron from "electron";

import * as NetService from "@t3tools/shared/Net";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import { installDesktopIpcHandlers } from "../ipc/DesktopIpcHandlers.ts";
import * as DesktopAppActivation from "./DesktopAppActivation.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopAppIdentity from "./DesktopAppIdentity.ts";
import * as DesktopClerk from "./DesktopClerk.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopCliCommand from "./DesktopCliCommand.ts";
import * as DesktopConnectionCatalogStore from "./DesktopConnectionCatalogStore.ts";
import * as DesktopApplicationMenu from "../window/DesktopApplicationMenu.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  createWindowsTrayController,
  formatWindowsTrayTooltip,
  sharedWindowsPowerSaveBlocker,
  sharedWindowsTrayKeepAlive,
  shouldStartHiddenToTray,
} from "../window/WindowsDesktopPolish.ts";
import * as PreviewPasskeys from "../preview/Passkeys.ts";
import * as DesktopBackendManager from "../backend/DesktopBackendManager.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopHomeOwner from "../backend/DesktopHomeOwner.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import * as DesktopLinuxUrlHandler from "./DesktopLinuxUrlHandler.ts";
import * as DesktopObservability from "./DesktopObservability.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";
import * as DesktopShutdown from "./DesktopShutdown.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopStartupRecovery from "./DesktopStartupRecovery.ts";
import * as DesktopState from "./DesktopState.ts";
import * as DesktopRemoteUpdates from "../updates/DesktopRemoteUpdates.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import * as DesktopWslBackend from "../wsl/DesktopWslBackend.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { msg } from "gt-i18n";
import { m, onLocaleChange } from "../i18n/messages.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";

// Glimmer phones, remote clients and release scripts are saved against 3773; upstream moved to 3774.
export const DEFAULT_DESKTOP_BACKEND_PORT = 3773;
const MAX_TCP_PORT = 65_535;
const DESKTOP_BACKEND_PORT_PROBE_HOSTS = ["127.0.0.1", "0.0.0.0", "::"] as const;

const LinuxDesktopSessionConfig = Config.all({
  current: Config.String("XDG_CURRENT_DESKTOP").pipe(Config.option),
  session: Config.String("XDG_SESSION_DESKTOP").pipe(Config.option),
});

const makeDesktopRunId = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.uuidV4()),
  Effect.map((value) => value.replaceAll("-", "").slice(0, 12)),
);

export class DesktopBackendPortUnavailableError extends Schema.TaggedError<DesktopBackendPortUnavailableError>()(
  "DesktopBackendPortUnavailableError",
  {
    startPort: Schema.Int,
    maxPort: Schema.Int,
    hosts: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `No desktop backend port is available on hosts ${this.hosts.join(", ")} between ${this.startPort} and ${this.maxPort}.`;
  }
}

export class DesktopDevelopmentBackendPortRequiredError extends Schema.TaggedError<DesktopDevelopmentBackendPortRequiredError>()(
  "DesktopDevelopmentBackendPortRequiredError",
  {},
) {
  override get message(): string {
    return "T3CODE_PORT is required in desktop development.";
  }
}

const { logInfo: logBootstrapInfo, logWarning: logBootstrapWarning } =
  DesktopObservability.makeComponentLogger("desktop-bootstrap");

const { logInfo: logStartupInfo, logError: logStartupError } =
  DesktopObservability.makeComponentLogger("desktop-startup");

const resolveDesktopBackendPort = Effect.fn("resolveDesktopBackendPort")(function* (
  configuredPort: Option.Option<number>,
) {
  if (Option.isSome(configuredPort)) {
    return {
      port: configuredPort.value,
      selectedByScan: false,
    } as const;
  }

  const net = yield* NetService.NetService;
  for (let port = DEFAULT_DESKTOP_BACKEND_PORT; port <= MAX_TCP_PORT; port += 1) {
    let availableOnEveryHost = true;

    for (const host of DESKTOP_BACKEND_PORT_PROBE_HOSTS) {
      if (!(yield* net.canListenOnHost(port, host))) {
        availableOnEveryHost = false;
        break;
      }
    }

    if (availableOnEveryHost) {
      return {
        port,
        selectedByScan: true,
      } as const;
    }
  }

  return yield* new DesktopBackendPortUnavailableError({
    startPort: DEFAULT_DESKTOP_BACKEND_PORT,
    maxPort: MAX_TCP_PORT,
    hosts: DESKTOP_BACKEND_PORT_PROBE_HOSTS,
  });
});

const handleFatalStartupError = Effect.fn("desktop.startup.handleFatalStartupError")(function* (
  stage: string,
  error: unknown,
): Effect.fn.Return<
  void,
  never,
  | DesktopShutdown.DesktopShutdown
  | DesktopState.DesktopState
  | ElectronApp.ElectronApp
  | ElectronDialog.ElectronDialog
> {
  const shutdown = yield* DesktopShutdown.DesktopShutdown;
  const state = yield* DesktopState.DesktopState;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const message = error instanceof Error ? error.message : String(error);
  const detail =
    error instanceof Error && typeof error.stack === "string" ? `\n${error.stack}` : "";
  yield* logStartupError("fatal startup error", {
    stage,
    message,
    ...(detail.length > 0 ? { detail } : {}),
  });
  const wasQuitting = yield* Ref.getAndSet(state.quitting, true);
  if (!wasQuitting) {
    yield* electronDialog.showErrorBox(
      m(msg("Stardust failed to start")),
      `${m(msg("Stage: {stage}"), { stage })}\n${message}${detail}`,
    );
  }
  yield* shutdown.request;
  yield* electronApp.quit;
});

const fatalStartupCause = <E>(stage: string, cause: Cause.Cause<E>) =>
  handleFatalStartupError(stage, Cause.pretty(cause)).pipe(Effect.andThen(Effect.failCause(cause)));

const stopAllPoolInstances = Effect.fn("desktop.app.stopAllPoolInstances")(
  function* (): Effect.fn.Return<void, never, DesktopBackendPool.DesktopBackendPool> {
    const pool = yield* DesktopBackendPool.DesktopBackendPool;
    const instances = yield* pool.list;
    yield* Effect.forEach(
      instances,
      (instance) => instance.stop({ timeout: DesktopBackendManager.BACKEND_QUIT_STOP_TIMEOUT }),
      { concurrency: "unbounded" },
    );
  },
);

// Spawns the local backend as soon as the protocol, IPC, and legacy storage that every window needs exist.
/**
 * The server reads T3CODE_FEATURE_FLAGS once at start, from the value cached at the last
 * discovery. When the login shell now sets different flags, restart it so they apply.
 */
const restartOnFeatureFlagChange = Effect.fn("desktop.restartOnFeatureFlagChange")(function* (
  backend: DesktopBackendManager.DesktopBackendInstance,
) {
  const state = yield* DesktopState.DesktopState;
  const shellEnvironment = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  let startedWith = (yield* HostProcess.Environment).T3CODE_FEATURE_FLAGS;
  yield* shellEnvironment.updates.pipe(
    Stream.filter((snapshot) => snapshot.discovered),
    Stream.runForEach(
      Effect.fnUntraced(function* (snapshot) {
        const flags = snapshot.environment.T3CODE_FEATURE_FLAGS ?? undefined;
        if (flags === startedWith || (yield* Ref.get(state.quitting))) return;
        startedWith = flags;
        yield* logBootstrapInfo("restarting backend for changed T3CODE_FEATURE_FLAGS");
        yield* backend.stop();
        yield* backend.start;
      }),
    ),
  );
});

function readWasOpenedAsHidden(): boolean {
  try {
    const getLoginItemSettings = Electron.app?.getLoginItemSettings;
    if (typeof getLoginItemSettings !== "function") return false;
    const settings = getLoginItemSettings.call(Electron.app) as {
      readonly wasOpenedAsHidden?: unknown;
    };
    return settings.wasOpenedAsHidden === true;
  } catch {
    return false;
  }
}

function writeClipboardText(text: string): boolean {
  try {
    const writeText = Electron.clipboard?.writeText;
    if (typeof writeText !== "function") return false;
    writeText.call(Electron.clipboard, text);
    return true;
  } catch {
    return false;
  }
}

const resolveDesktopPairingUrl = Effect.gen(function* () {
  const serverExposureOption = yield* Effect.serviceOption(
    DesktopServerExposure.DesktopServerExposure,
  );
  if (Option.isNone(serverExposureOption)) return null;
  const serverExposure = serverExposureOption.value;
  if (serverExposure.getState) {
    const exposureState = yield* serverExposure.getState.pipe(Effect.orElseSucceed(() => null));
    if (exposureState?.endpointUrl) return exposureState.endpointUrl;
    const customUrl = exposureState?.customHttpsEndpointUrls?.[0];
    if (customUrl) return customUrl;
  }
  if (serverExposure.backendConfig) {
    const config = yield* serverExposure.backendConfig.pipe(Effect.orElseSucceed(() => null));
    if (config?.httpBaseUrl) {
      return config.httpBaseUrl.href.replace(/\/+$/, "");
    }
  }
  return null;
});

const installWindowsTray = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "win32") return false;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const electronApp = yield* ElectronApp.ElectronApp;
  const assetsOption = yield* Effect.serviceOption(DesktopAssets.DesktopAssets);
  const trayRuntimeContext = yield* Effect.context<
    | DesktopWindow.DesktopWindow
    | ElectronApp.ElectronApp
    | DesktopServerExposure.DesktopServerExposure
  >();
  const runTrayEffect = Effect.runForkWith(trayRuntimeContext);
  const iconPaths = Option.isSome(assetsOption)
    ? yield* assetsOption.value.iconPaths
    : { ico: Option.none<string>(), icns: Option.none<string>(), png: Option.none<string>() };
  const iconPath = Option.getOrNull(Option.orElse(iconPaths.ico, () => iconPaths.png));
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const systemLocale = yield* electronApp.systemLocale;
  const trayLocale = clientSettings.get.pipe(
    Effect.orElseSucceed(() => Option.none()),
    Effect.map((saved) => {
      const language = Option.getOrUndefined(saved)?.language ?? "system";
      return language === "system" ? systemLocale : language;
    }),
  );
  let locale = yield* trayLocale;
  const tray = createWindowsTrayController({
    locale,
    platform: environment.platform,
    tooltip: environment.displayName,
    iconPath,
    powerSaveController: sharedWindowsPowerSaveBlocker,
    isPackaged: environment.isPackaged,
    onShowMainWindow: () => {
      sharedWindowsTrayKeepAlive.clearStartHiddenPending();
      runTrayEffect(desktopWindow.revealOrCreateMain.pipe(Effect.ignoreCause));
    },
    onNewThread: () => {
      sharedWindowsTrayKeepAlive.clearStartHiddenPending();
      runTrayEffect(
        desktopWindow.dispatchMenuAction("new-thread", { reveal: true }).pipe(Effect.ignoreCause),
      );
    },
    onOpenAssistant: () => {
      sharedWindowsTrayKeepAlive.clearStartHiddenPending();
      runTrayEffect(
        desktopWindow
          .dispatchMenuAction("open-assistant", { reveal: true })
          .pipe(Effect.ignoreCause),
      );
    },
    onOpenFileTransfer: () => {
      sharedWindowsTrayKeepAlive.clearStartHiddenPending();
      runTrayEffect(
        desktopWindow
          .dispatchMenuAction("open-file-transfer", { reveal: true })
          .pipe(Effect.ignoreCause),
      );
    },
    onCopyPairingUrl: () => {
      runTrayEffect(
        resolveDesktopPairingUrl.pipe(
          Effect.orElseSucceed(() => null),
          Effect.tap((url) =>
            Effect.sync(() => {
              const copied = Boolean(url && writeClipboardText(url));
              if (Electron.Notification.isSupported()) {
                new Electron.Notification({
                  title: formatWindowsTrayTooltip(environment.displayName, null, locale),
                  body: locale.toLowerCase().startsWith("zh")
                    ? copied
                      ? "配对地址已复制。"
                      : "未能复制配对地址，请在连接设置中查看。"
                    : copied
                      ? "Pairing URL copied."
                      : "Could not copy the pairing URL. Check connection settings.",
                }).show();
              }
            }),
          ),
          Effect.ignoreCause,
        ),
      );
    },
    onQuit: () => {
      runTrayEffect(electronApp.quit.pipe(Effect.ignoreCause));
    },
  });
  if (!tray.isCreated) return false;
  const unsubscribeLocale = onLocaleChange(() =>
    runTrayEffect(
      trayLocale.pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            locale = next;
            tray.setLocale(next);
          }),
        ),
      ),
    ),
  );
  let disposed = false;
  const disposeTrayAndPowerSave = () => {
    if (disposed) return;
    disposed = true;
    try {
      unsubscribeLocale();
      tray.dispose();
    } finally {
      sharedWindowsPowerSaveBlocker.dispose();
    }
  };
  // Wait for will-quit or scope shutdown; before-quit can be prevented by unsaved-draft prompts.
  yield* electronApp.on("will-quit", (event?: Electron.Event) => {
    if (event?.defaultPrevented) return;
    disposeTrayAndPowerSave();
  });
  yield* Effect.addFinalizer(() => Effect.sync(disposeTrayAndPowerSave));
  return true;
});

const startLocalBackend = Effect.fn("desktop.startLocalBackend")(function* (
  startHiddenToTray: boolean,
) {
  const state = yield* DesktopState.DesktopState;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* logBootstrapInfo("bootstrap start");

  const settings = yield* desktopSettings.get;
  const electronProtocol = yield* ElectronProtocol.ElectronProtocol;
  yield* electronProtocol.registerDesktopProtocol({
    scheme: ElectronProtocol.getDesktopScheme(environment.isDevelopment),
    ...(environment.isDevelopment
      ? { targetOrigin: Option.getOrThrow(environment.devServerUrl) }
      : { assetDirectory: environment.clientAssetsDir }),
    clerkFrontendApiHostname: DesktopClerk.desktopClerkFrontendApiHostname,
  });
  yield* installDesktopIpcHandlers();
  yield* logBootstrapInfo("bootstrap ipc handlers registered");
  // Before any window: the preload merges these items before the app reads storage.
  yield* (yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage).load(
    (yield* DesktopClerk.DesktopClerk).userDataPath,
  );

  if (!settings.localEnvironmentEnabled) {
    yield* logBootstrapInfo("bootstrap skipping local environment (disabled in settings)");
    return false;
  }

  const primaryBackend = yield* (yield* DesktopBackendPool.DesktopBackendPool).primary;
  const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;

  if (environment.isDevelopment && Option.isNone(environment.configuredBackendPort)) {
    return yield* new DesktopDevelopmentBackendPortRequiredError();
  }

  yield* DesktopBackendPool.recoverLocalBackend;
  // A backend started while another server holds this home's lock can only exit with code 78.
  if (
    !(settings.wslOnly && settings.wslBackendEnabled) &&
    !(yield* DesktopHomeOwner.awaitHomeOwnershipRelease())
  ) {
    const owner = yield* DesktopHomeOwner.readLiveHomeOwner();
    yield* logBootstrapWarning("bootstrap found another server owning the Stardust home", {
      owner: Option.getOrNull(owner),
    });
    yield* (yield* ElectronDialog.ElectronDialog).showErrorBox(
      m(msg("This Stardust home is unavailable")),
      DesktopHomeOwner.homeOwnedMessage(owner),
    );
    yield* (yield* ElectronApp.ElectronApp).quit;
    return false;
  }

  const backendPortSelection = yield* resolveDesktopBackendPort(environment.configuredBackendPort);
  const backendPort = backendPortSelection.port;
  yield* logBootstrapInfo(
    backendPortSelection.selectedByScan
      ? "selected backend port via sequential scan"
      : "using configured backend port",
    {
      port: backendPort,
      ...(backendPortSelection.selectedByScan ? { startPort: DEFAULT_DESKTOP_BACKEND_PORT } : {}),
    },
  );

  if (settings.serverExposureMode !== environment.defaultDesktopSettings.serverExposureMode) {
    yield* logBootstrapInfo("bootstrap restoring persisted server exposure mode", {
      mode: settings.serverExposureMode,
    });
  }
  const serverExposureState = yield* serverExposure.configureFromSettings({ port: backendPort });
  const backendConfig = yield* serverExposure.backendConfig;
  yield* logBootstrapInfo("bootstrap resolved backend endpoint", {
    baseUrl: backendConfig.httpBaseUrl.href,
  });
  if (serverExposureState.endpointUrl) {
    yield* logBootstrapInfo("bootstrap enabled network access", {
      endpointUrl: serverExposureState.endpointUrl,
    });
  } else if (
    settings.serverExposureMode === "network-accessible" &&
    serverExposureState.mode === "local-only"
  ) {
    yield* logBootstrapWarning(
      "bootstrap fell back to local-only because no advertised network host was available",
    );
  }

  if (yield* Ref.get(state.quitting)) {
    return false;
  }
  if (!startHiddenToTray) {
    yield* desktopWindow.showConnectingSplash;
  }
  yield* primaryBackend.start;
  yield* logBootstrapInfo("bootstrap backend start requested");
  yield* Effect.forkScoped(restartOnFeatureFlagChange(primaryBackend));
  // The renderer asks for this token first; minting it at readiness saves a round trip.
  yield* Effect.forkScoped(
    (yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth).getBearerToken.pipe(
      Effect.ignore,
    ),
  );
  return true;
});

const bootstrap = Effect.fn("desktop.bootstrap")(function* (
  backendStarted: boolean,
  options: { readonly startHiddenToTray: boolean; readonly trayInstalled: boolean },
) {
  const state = yield* DesktopState.DesktopState;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const linuxUrlHandler = yield* DesktopLinuxUrlHandler.DesktopLinuxUrlHandler;
  const appActivation = yield* DesktopAppActivation.DesktopAppActivation;
  const settings = yield* desktopSettings.get;
  const ensureWindowsTray = options.trayInstalled ? Effect.succeed(true) : installWindowsTray;
  const startAppActivation = appActivation.start.pipe(
    Effect.tap(() => logBootstrapInfo("desktop app control socket ready")),
    Effect.catch((error) => logStartupError("desktop app control socket unavailable", { error })),
  );
  if (settings.localEnvironmentEnabled && (!backendStarted || (yield* Ref.get(state.quitting)))) {
    return;
  }

  // Only the user's own login shell PATH shows every t3 a new terminal runs; a fresh install has
  // no cached one. Without it, the command is left to Settings.
  const installCli = (yield* DesktopCliCommand.DesktopCliCommand).installOnFirstLaunch;
  const shellEnvironment = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  const refreshCli = shellEnvironment.awaitUserShellDiscovery.pipe(
    Effect.flatMap((found) =>
      found || environment.platform === "win32"
        ? installCli
        : logBootstrapInfo("skipped installing the t3 command without the shell PATH"),
    ),
  );
  const afterFirstReveal = options.startHiddenToTray ? Effect.void : desktopWindow.awaitFirstReveal;
  const deferredTasks: Array<Effect.Effect<void>> = [
    snapShot.initialize,
    refreshCli,
    linuxUrlHandler.register,
  ];
  if (!settings.localEnvironmentEnabled) {
    if (!(yield* Ref.get(state.quitting))) {
      if (!options.startHiddenToTray) {
        yield* desktopWindow.createMainIfBackendReady;
      }
      yield* ensureWindowsTray;
    }
    // An AppImage update may move the app. Refresh the launcher before accepting its requests.
    yield* DesktopCliShim.install;
    // `t3 <dir>` still reaches the renderer, which opens it on this machine's connected service.
    yield* startAppActivation;
  } else {
    const primaryBackend = yield* (yield* DesktopBackendPool.DesktopBackendPool).primary;
    const config = yield* primaryBackend.currentConfig;
    if (
      !options.startHiddenToTray &&
      !environment.isDevelopment &&
      Option.isSome(config) &&
      Option.isNone(config.value.preflightFailure)
    ) {
      yield* desktopWindow.ensureMain;
    }
    yield* ensureWindowsTray;
    yield* startAppActivation;
    deferredTasks.push((yield* DesktopWslBackend.DesktopWslBackend).reconcile);
  }

  for (const task of deferredTasks) {
    yield* Effect.forkScoped(afterFirstReveal.pipe(Effect.andThen(task)));
  }
});

const startup = Effect.gen(function* () {
  const appIdentity = yield* DesktopAppIdentity.DesktopAppIdentity;
  const applicationMenu = yield* DesktopApplicationMenu.DesktopApplicationMenu;
  const electronApp = yield* ElectronApp.ElectronApp;
  const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
  const clerk = yield* DesktopClerk.DesktopClerk;
  const shellEnvironment = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const preReadyElectronOptions = yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const connectionCatalogStore = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore;
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const previewPasskeys = yield* PreviewPasskeys.PreviewPasskeys;

  yield* shellEnvironment.installIntoProcess;
  const hasCommandLinePasswordStore =
    preReadyElectronOptions.linuxPasswordStoreCommandLine !== null;
  const linuxElectronOptions =
    environment.platform === "linux" && !hasCommandLinePasswordStore
      ? DesktopPreReadyPlatform.resolveEarlyLinuxElectronOptionsFromProcess(
          yield* HostProcess.HomeDirectory,
        )
      : preReadyElectronOptions.linux;
  if (linuxElectronOptions !== null && !hasCommandLinePasswordStore) {
    if (
      linuxElectronOptions.passwordStore !== null ||
      preReadyElectronOptions.linux?.passwordStore !== null
    ) {
      yield* electronApp.removeCommandLineSwitch("password-store");
    }
    if (linuxElectronOptions.passwordStore !== null) {
      yield* electronApp.appendCommandLineSwitch(
        "password-store",
        linuxElectronOptions.passwordStore,
      );
    }
  }
  yield* logStartupInfo("runtime logging configured", { logDir: environment.logDir });
  yield* desktopSettings.load;

  if (linuxElectronOptions !== null) {
    const xdgDesktop = yield* LinuxDesktopSessionConfig;
    yield* logStartupInfo("linux password store configured", {
      passwordStore: hasCommandLinePasswordStore
        ? "command-line"
        : (linuxElectronOptions.passwordStore ?? "electron-default"),
      xdgCurrentDesktop: Option.getOrNull(xdgDesktop.current),
      xdgSessionDesktop: Option.getOrNull(xdgDesktop.session),
    });
  }

  yield* appIdentity.configure;
  yield* lifecycle.register(updates.prepareInstallOnQuit);
  yield* clerk.configure;

  yield* electronApp.whenReady.pipe(
    Effect.withSpan("desktop.electron.whenReady"),
    Effect.catchCause((cause) => fatalStartupCause("whenReady", cause)),
  );
  yield* connectionCatalogStore.get.pipe(Effect.ignore, Effect.forkScoped);
  yield* logStartupInfo("app ready");
  if (environment.platform === "linux") {
    const selectedBackend = yield* safeStorage.selectedStorageBackend;
    yield* logStartupInfo("safe storage ready", {
      backend: Option.getOrElse(selectedBackend, () => "unknown"),
    });
  }
  const launchArgs = yield* HostProcess.Arguments;
  const wasOpenedAsHidden = readWasOpenedAsHidden();
  const hiddenLaunchRequested = shouldStartHiddenToTray({
    platform: environment.platform,
    argv: launchArgs,
    wasOpenedAsHidden,
  });
  const earlyTrayCreated = hiddenLaunchRequested ? yield* installWindowsTray : false;
  const startHiddenToTray = shouldStartHiddenToTray({
    platform: environment.platform,
    argv: launchArgs,
    wasOpenedAsHidden,
    trayCreated: earlyTrayCreated,
  });
  sharedWindowsTrayKeepAlive.setStartHiddenPending(startHiddenToTray);
  if (startHiddenToTray) {
    yield* logStartupInfo("starting hidden in Windows system tray");
  }
  // Sets canInstallUpdates, which the backend bootstrap payload reads.
  yield* updates.configure;
  yield* DesktopRemoteUpdates.listen;
  yield* DesktopStartupRecovery.listen;
  const backendStarted = yield* startLocalBackend(startHiddenToTray).pipe(
    Effect.catchCause((cause) => fatalStartupCause("bootstrap", cause)),
  );
  yield* previewPasskeys.configure;
  yield* applicationMenu.configure;
  yield* bootstrap(backendStarted, {
    startHiddenToTray,
    trayInstalled: earlyTrayCreated,
  }).pipe(Effect.catchCause((cause) => fatalStartupCause("bootstrap", cause)));
}).pipe(Effect.withSpan("desktop.startup"));

const scopedProgram = Effect.scoped(
  Effect.gen(function* () {
    const runId = yield* makeDesktopRunId;
    yield* Effect.annotateLogsScoped({ scope: "desktop", runId });
    yield* Effect.annotateCurrentSpan({ scope: "desktop", runId });

    const shutdown = yield* DesktopShutdown.DesktopShutdown;
    const rendererHistory = yield* DesktopRendererHistory.DesktopRendererHistory;

    yield* Effect.addFinalizer(() =>
      // Quit can outrun layer finalizers; stop pooled backends here so they receive SIGTERM before OS teardown.
      stopAllPoolInstances().pipe(
        Effect.ensuring(rendererHistory.shutdown),
        Effect.ensuring(shutdown.markComplete),
        Effect.withSpan("desktop.app.shutdown"),
      ),
    );

    yield* startup;
    yield* shutdown.awaitRequest;
  }),
);

export const program = scopedProgram.pipe(Effect.withSpan("desktop.app"));
