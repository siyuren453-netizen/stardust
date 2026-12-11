import * as Electron from "electron";

import {
  createFileWindowsTrayPreferencesStore,
  DEFAULT_WINDOWS_TRAY_PREFERENCES,
  type WindowsTrayPreferencesStore,
} from "./WindowsTrayPreferences.ts";

const WINDOWS_TITLEBAR_OVERLAY_COLOR = "#00000000";
const WINDOWS_TITLEBAR_LIGHT_SYMBOL_COLOR = "#3A474E";
const WINDOWS_TITLEBAR_DARK_SYMBOL_COLOR = "#C8D8EC";
const DEFAULT_WINDOWS_TITLEBAR_HEIGHT = 46;

interface WindowsTitleBarOverlayConfig {
  readonly color: string;
  readonly height: number;
  readonly symbolColor: string;
}

export function resolveWindowsTitleBarOverlay(
  shouldUseDarkColors: boolean,
  height = DEFAULT_WINDOWS_TITLEBAR_HEIGHT,
): WindowsTitleBarOverlayConfig {
  return {
    color: WINDOWS_TITLEBAR_OVERLAY_COLOR,
    height,
    symbolColor: shouldUseDarkColors
      ? WINDOWS_TITLEBAR_DARK_SYMBOL_COLOR
      : WINDOWS_TITLEBAR_LIGHT_SYMBOL_COLOR,
  };
}

type WindowsProgressBarMode = "none" | "normal" | "indeterminate" | "paused" | "error";

interface WindowsTaskbarFeedbackInput {
  readonly activeTaskCount: number;
  readonly attentionCount: number;
  readonly progress?: number | null | undefined;
  readonly isWindowFocused: boolean;
  readonly previousAttentionCount: number;
}

interface WindowsTaskbarFeedback {
  readonly progressValue: number;
  readonly progressMode: WindowsProgressBarMode;
  readonly flashFrame: boolean | null;
}

export interface WindowsTaskbarWindowLike {
  readonly isDestroyed: () => boolean;
  readonly setProgressBar?: (
    progress: number,
    options?: { readonly mode: WindowsProgressBarMode },
  ) => void;
  readonly flashFrame?: (flag: boolean) => void;
}

function normalizeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

function normalizeProgress(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.min(1, value);
}

export function computeWindowsTaskbarFeedback(
  input: WindowsTaskbarFeedbackInput,
): WindowsTaskbarFeedback {
  const activeTaskCount = normalizeCount(input.activeTaskCount);
  const attentionCount = normalizeCount(input.attentionCount);
  const previousAttentionCount = normalizeCount(input.previousAttentionCount);
  const progress = normalizeProgress(input.progress);

  if (attentionCount > 0 && !input.isWindowFocused) {
    return {
      progressValue: 1,
      progressMode: "paused",
      // Flash once when attention newly arrives or increases; avoid repeatedly spamming the taskbar.
      flashFrame: attentionCount > previousAttentionCount ? true : null,
    };
  }

  if (progress !== null) {
    return {
      progressValue: progress,
      progressMode: "normal",
      flashFrame: false,
    };
  }

  if (activeTaskCount > 0) {
    return {
      progressValue: 2,
      progressMode: "indeterminate",
      flashFrame: false,
    };
  }

  return {
    progressValue: -1,
    progressMode: "none",
    flashFrame: false,
  };
}

function applyWindowsTaskbarFeedback(
  windows: ReadonlyArray<WindowsTaskbarWindowLike>,
  feedback: WindowsTaskbarFeedback,
): void {
  for (const window of windows) {
    if (window.isDestroyed()) continue;
    if (typeof window.setProgressBar === "function") {
      if (feedback.progressValue < 0 || feedback.progressMode === "none") {
        window.setProgressBar(-1);
      } else {
        window.setProgressBar(feedback.progressValue, { mode: feedback.progressMode });
      }
    }
    if (feedback.flashFrame !== null && typeof window.flashFrame === "function") {
      window.flashFrame(feedback.flashFrame);
    }
  }
}

export interface WindowsTaskbarController {
  readonly update: (
    windows: ReadonlyArray<WindowsTaskbarWindowLike>,
    input: Omit<WindowsTaskbarFeedbackInput, "previousAttentionCount">,
  ) => WindowsTaskbarFeedback;
  readonly clear: (windows: ReadonlyArray<WindowsTaskbarWindowLike>) => void;
  readonly resetAttention: () => void;
}

export function createWindowsTaskbarController(): WindowsTaskbarController {
  let previousAttentionCount = 0;

  return {
    update(windows, input) {
      const feedback = computeWindowsTaskbarFeedback({
        ...input,
        previousAttentionCount,
      });
      previousAttentionCount = input.isWindowFocused ? 0 : normalizeCount(input.attentionCount);
      applyWindowsTaskbarFeedback(windows, feedback);
      return feedback;
    },
    clear(windows) {
      previousAttentionCount = 0;
      applyWindowsTaskbarFeedback(windows, {
        progressValue: -1,
        progressMode: "none",
        flashFrame: false,
      });
    },
    resetAttention() {
      previousAttentionCount = 0;
    },
  };
}

export interface PowerSaveBlockerApi {
  readonly start: (type: "prevent-app-suspension" | "prevent-display-sleep") => number;
  readonly stop: (id: number) => void;
  readonly isStarted: (id: number) => boolean;
}

interface PowerSaveBlockerController {
  readonly setActiveTaskCount: (count: number) => boolean;
  readonly setBackgroundWorkCount: (count: number | null) => boolean;
  readonly setEnabled: (enabled: boolean) => boolean;
  readonly toggleEnabled: () => boolean;
  readonly isEnabled: () => boolean;
  readonly isBlocking: () => boolean;
  readonly getActiveTaskCount: () => number;
  readonly dispose: () => void;
}

const defaultPowerSaveBlockerApi: PowerSaveBlockerApi = {
  start: (type) => Electron.powerSaveBlocker.start(type),
  stop: (id) => {
    Electron.powerSaveBlocker.stop(id);
  },
  isStarted: (id) => Electron.powerSaveBlocker.isStarted(id),
};

export function createPowerSaveBlockerController(
  api: PowerSaveBlockerApi = defaultPowerSaveBlockerApi,
): PowerSaveBlockerController {
  let enabled = true;
  let activeTaskCount = 0;
  let backgroundWorkCount: number | null = null;
  let blockerId: number | null = null;
  let disposed = false;

  const release = () => {
    if (blockerId === null) return;
    const id = blockerId;
    blockerId = null;
    try {
      if (api.isStarted(id)) {
        api.stop(id);
      }
    } catch {
      // Ignore Electron teardown errors when releasing an already-closed blocker.
    }
  };

  const sync = (): boolean => {
    const shouldHold = !disposed && enabled && (backgroundWorkCount ?? activeTaskCount) > 0;
    if (shouldHold) {
      if (blockerId === null) {
        try {
          blockerId = api.start("prevent-app-suspension");
        } catch {
          blockerId = null;
        }
      }
      return blockerId !== null;
    }
    release();
    return false;
  };

  return {
    setActiveTaskCount(count) {
      activeTaskCount = normalizeCount(count);
      return sync();
    },
    setBackgroundWorkCount(count) {
      backgroundWorkCount = count === null ? null : normalizeCount(count);
      return sync();
    },
    setEnabled(next) {
      enabled = next;
      return sync();
    },
    toggleEnabled() {
      enabled = !enabled;
      sync();
      return enabled;
    },
    isEnabled() {
      return enabled;
    },
    isBlocking() {
      return blockerId !== null;
    },
    getActiveTaskCount() {
      return activeTaskCount;
    },
    dispose() {
      disposed = true;
      activeTaskCount = 0;
      release();
    },
  };
}

export const sharedWindowsPowerSaveBlocker = createPowerSaveBlockerController();

export interface StartHiddenToTrayInput {
  readonly argv: ReadonlyArray<string>;
  readonly wasOpenedAsHidden?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly trayCreated?: boolean;
}

export function shouldStartHiddenToTray(input: StartHiddenToTrayInput): boolean {
  if (input.platform !== undefined && input.platform !== "win32") {
    return false;
  }
  if (input.trayCreated === false) {
    return false;
  }
  if (input.wasOpenedAsHidden === true) {
    return true;
  }
  return input.argv.some((arg) => arg.trim() === "--hidden");
}

export interface WindowsTrayStatusSnapshot {
  readonly activeTaskCount: number;
  readonly attentionCount: number;
  readonly progress: number | null;
}

export function formatWindowsTrayTooltip(
  appName: string,
  status?: Partial<WindowsTrayStatusSnapshot> | null,
  locale = "zh-CN",
): string {
  const chinese = locale.toLowerCase().startsWith("zh");
  const localizedBrand = chinese ? appName : appName.replace(/^微光(?=\s|$)/, "Glimmer");
  const baseName = localizedBrand.trim() || (chinese ? "微光" : "Glimmer");
  if (!status) return baseName;
  const parts: string[] = [baseName];
  const activeTaskCount = normalizeCount(status.activeTaskCount ?? 0);
  const attentionCount = normalizeCount(status.attentionCount ?? 0);
  const progress = normalizeProgress(status.progress);
  if (activeTaskCount > 0) {
    parts.push(`${chinese ? "运行中" : "Running"} ${activeTaskCount}`);
  }
  if (attentionCount > 0) {
    parts.push(`${chinese ? "待处理" : "Needs attention"} ${attentionCount}`);
  }
  if (progress !== null) {
    parts.push(`${chinese ? "构建" : "Build"} ${Math.round(progress * 100)}%`);
  }
  return parts.join(" · ");
}

export interface WindowsTrayStatusController {
  readonly getSnapshot: () => WindowsTrayStatusSnapshot;
  readonly update: (patch: Partial<WindowsTrayStatusSnapshot>) => WindowsTrayStatusSnapshot;
  readonly clear: () => WindowsTrayStatusSnapshot;
  readonly subscribe: (listener: (snapshot: WindowsTrayStatusSnapshot) => void) => () => void;
  readonly reset: () => void;
}

const IDLE_TRAY_STATUS: WindowsTrayStatusSnapshot = {
  activeTaskCount: 0,
  attentionCount: 0,
  progress: null,
};

export function createWindowsTrayStatusController(): WindowsTrayStatusController {
  let snapshot: WindowsTrayStatusSnapshot = IDLE_TRAY_STATUS;
  const listeners = new Set<(next: WindowsTrayStatusSnapshot) => void>();

  const emit = () => {
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate tray tooltip update failures from IPC notification handlers.
      }
    }
  };

  return {
    getSnapshot: () => snapshot,
    update(patch) {
      const next: WindowsTrayStatusSnapshot = {
        activeTaskCount:
          patch.activeTaskCount !== undefined
            ? normalizeCount(patch.activeTaskCount)
            : snapshot.activeTaskCount,
        attentionCount:
          patch.attentionCount !== undefined
            ? normalizeCount(patch.attentionCount)
            : snapshot.attentionCount,
        progress:
          patch.progress !== undefined ? normalizeProgress(patch.progress) : snapshot.progress,
      };
      const changed =
        next.activeTaskCount !== snapshot.activeTaskCount ||
        next.attentionCount !== snapshot.attentionCount ||
        next.progress !== snapshot.progress;
      snapshot = next;
      if (changed) emit();
      return snapshot;
    },
    clear() {
      const changed =
        snapshot.activeTaskCount !== 0 ||
        snapshot.attentionCount !== 0 ||
        snapshot.progress !== null;
      snapshot = IDLE_TRAY_STATUS;
      if (changed) emit();
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      listeners.clear();
      snapshot = IDLE_TRAY_STATUS;
    },
  };
}

export const sharedWindowsTrayStatus = createWindowsTrayStatusController();

export interface WindowsLoginItemSettingsPayload {
  readonly openAtLogin: boolean;
  readonly openAsHidden: boolean;
  readonly args: string[];
}

export function syncWindowsLoginItemSettings(options: {
  readonly enabled: boolean;
  readonly isPackaged: boolean;
  readonly setLoginItemSettings?: (settings: WindowsLoginItemSettingsPayload) => void;
}): boolean {
  const apply =
    options.setLoginItemSettings ??
    (options.isPackaged
      ? (settings: WindowsLoginItemSettingsPayload) => {
          const setter = Electron.app?.setLoginItemSettings;
          if (typeof setter === "function") {
            setter.call(Electron.app, settings);
          }
        }
      : null);
  if (!apply) return false;
  try {
    apply({
      openAtLogin: options.enabled,
      openAsHidden: options.enabled,
      args: options.enabled ? ["--hidden"] : [],
    });
    return true;
  } catch {
    return false;
  }
}

export interface WindowsTrayKeepAliveController {
  readonly isTrayCreated: () => boolean;
  readonly isCloseToTrayEnabled: () => boolean;
  readonly isPreventSleepEnabled: () => boolean;
  readonly setPreventSleepEnabled: (enabled: boolean) => void;
  readonly isLaunchHiddenToTrayEnabled: () => boolean;
  readonly isStartHiddenPending: () => boolean;
  readonly isQuitRequested: () => boolean;
  readonly attachTray: (isAlive: () => boolean) => () => void;
  readonly setCloseToTrayEnabled: (enabled: boolean) => boolean;
  readonly toggleCloseToTray: () => boolean;
  readonly setLaunchHiddenToTrayEnabled: (enabled: boolean) => boolean;
  readonly toggleLaunchHiddenToTray: () => boolean;
  readonly setStartHiddenPending: (pending: boolean) => void;
  readonly clearStartHiddenPending: () => void;
  readonly loadPreferences: (store?: WindowsTrayPreferencesStore) => boolean;
  readonly markQuitRequested: () => void;
  readonly clearQuitRequested: () => void;
  readonly shouldKeepAliveOnClose: (input: {
    readonly platform: NodeJS.Platform;
    readonly isQuitting: boolean;
  }) => boolean;
  readonly reset: () => void;
}

export function createWindowsTrayKeepAliveController(options?: {
  readonly initialCloseToTray?: boolean;
  readonly initialLaunchHiddenToTray?: boolean;
  readonly preferencesStore?: WindowsTrayPreferencesStore;
}): WindowsTrayKeepAliveController {
  let closeToTrayEnabled =
    options?.initialCloseToTray ?? DEFAULT_WINDOWS_TRAY_PREFERENCES.closeToTray;
  let launchHiddenToTrayEnabled =
    options?.initialLaunchHiddenToTray ?? DEFAULT_WINDOWS_TRAY_PREFERENCES.launchHiddenToTray;
  let preventSleep = DEFAULT_WINDOWS_TRAY_PREFERENCES.preventSleep;
  let startHiddenPending = false;
  let quitRequested = false;
  let store: WindowsTrayPreferencesStore | null = options?.preferencesStore ?? null;
  const activeTrayChecks = new Set<() => boolean>();

  const isTrayCreated = (): boolean => {
    for (const check of activeTrayChecks) {
      try {
        if (check()) return true;
      } catch {
        // Treat a throwing tray handle as destroyed.
      }
    }
    return false;
  };

  const persistPreferences = (): void => {
    try {
      store?.save({
        closeToTray: closeToTrayEnabled,
        launchHiddenToTray: launchHiddenToTrayEnabled,
        preventSleep,
      });
    } catch {
      // Degrade gracefully when preference persistence is unavailable.
    }
  };

  const setCloseToTrayEnabled = (enabled: boolean): boolean => {
    closeToTrayEnabled = enabled;
    persistPreferences();
    return closeToTrayEnabled;
  };

  const setLaunchHiddenToTrayEnabled = (enabled: boolean): boolean => {
    launchHiddenToTrayEnabled = enabled;
    persistPreferences();
    return launchHiddenToTrayEnabled;
  };

  return {
    isTrayCreated,
    isCloseToTrayEnabled: () => closeToTrayEnabled,
    isPreventSleepEnabled: () => preventSleep,
    setPreventSleepEnabled(enabled) {
      preventSleep = enabled;
      persistPreferences();
    },
    isLaunchHiddenToTrayEnabled: () => launchHiddenToTrayEnabled,
    isStartHiddenPending: () => startHiddenPending,
    isQuitRequested: () => quitRequested,
    attachTray(isAlive) {
      quitRequested = false;
      activeTrayChecks.add(isAlive);
      return () => {
        activeTrayChecks.delete(isAlive);
      };
    },
    setCloseToTrayEnabled,
    toggleCloseToTray: () => setCloseToTrayEnabled(!closeToTrayEnabled),
    setLaunchHiddenToTrayEnabled,
    toggleLaunchHiddenToTray: () => setLaunchHiddenToTrayEnabled(!launchHiddenToTrayEnabled),
    setStartHiddenPending(pending) {
      startHiddenPending = pending;
    },
    clearStartHiddenPending() {
      startHiddenPending = false;
    },
    loadPreferences(nextStore) {
      store = nextStore ?? store ?? createFileWindowsTrayPreferencesStore();
      try {
        const loaded = store.load();
        closeToTrayEnabled = loaded.closeToTray;
        launchHiddenToTrayEnabled = loaded.launchHiddenToTray;
        preventSleep = loaded.preventSleep;
      } catch {
        preventSleep = DEFAULT_WINDOWS_TRAY_PREFERENCES.preventSleep;
        closeToTrayEnabled = DEFAULT_WINDOWS_TRAY_PREFERENCES.closeToTray;
        launchHiddenToTrayEnabled = DEFAULT_WINDOWS_TRAY_PREFERENCES.launchHiddenToTray;
      }
      return closeToTrayEnabled;
    },
    markQuitRequested() {
      quitRequested = true;
    },
    clearQuitRequested() {
      quitRequested = false;
    },
    shouldKeepAliveOnClose(input) {
      return (
        input.platform === "win32" &&
        !input.isQuitting &&
        !quitRequested &&
        closeToTrayEnabled &&
        isTrayCreated()
      );
    },
    reset() {
      activeTrayChecks.clear();
      preventSleep = DEFAULT_WINDOWS_TRAY_PREFERENCES.preventSleep;
      closeToTrayEnabled =
        options?.initialCloseToTray ?? DEFAULT_WINDOWS_TRAY_PREFERENCES.closeToTray;
      launchHiddenToTrayEnabled =
        options?.initialLaunchHiddenToTray ?? DEFAULT_WINDOWS_TRAY_PREFERENCES.launchHiddenToTray;
      startHiddenPending = false;
      quitRequested = false;
      store = options?.preferencesStore ?? null;
    },
  };
}

export const sharedWindowsTrayKeepAlive = createWindowsTrayKeepAliveController();

export interface TrayLike {
  readonly setToolTip: (toolTip: string) => void;
  readonly setContextMenu: (menu: Electron.Menu | null) => void;
  readonly on: (event: "click" | "double-click", listener: () => void) => unknown;
  readonly destroy: () => void;
  readonly isDestroyed?: () => boolean;
}

interface WindowsTrayController {
  readonly isCreated: boolean;
  readonly refreshMenu: () => void;
  readonly setLocale: (locale: string) => void;
  readonly updateStatus: (status: Partial<WindowsTrayStatusSnapshot>) => void;
  readonly dispose: () => void;
}

interface CreateWindowsTrayControllerOptions {
  readonly platform: NodeJS.Platform;
  readonly tooltip: string;
  readonly locale?: string;
  readonly iconPath: string | null;
  readonly powerSaveController: PowerSaveBlockerController;
  readonly keepAliveController?: WindowsTrayKeepAliveController;
  readonly statusController?: WindowsTrayStatusController;
  readonly preferencesStore?: WindowsTrayPreferencesStore;
  readonly isPackaged?: boolean;
  readonly onShowMainWindow: () => void;
  readonly onNewThread?: () => void;
  readonly onOpenAssistant?: () => void;
  readonly onOpenFileTransfer?: () => void;
  readonly onCopyPairingUrl?: () => void;
  readonly onQuit: () => void;
  readonly setLoginItemSettings?: (settings: WindowsLoginItemSettingsPayload) => void;
  readonly createTray?: (iconPath: string) => TrayLike | null;
  readonly buildMenu?: (template: Electron.MenuItemConstructorOptions[]) => Electron.Menu;
}

function defaultCreateTray(iconPath: string): TrayLike | null {
  try {
    const image = Electron.nativeImage.createFromPath(iconPath);
    if (image.isEmpty()) return null;
    const rawTray = new Electron.Tray(image);
    return {
      setToolTip: (toolTip) => {
        rawTray.setToolTip(toolTip);
      },
      setContextMenu: (menu) => {
        rawTray.setContextMenu(menu);
      },
      on: (event, listener) => {
        if (event === "click") {
          rawTray.on("click", () => listener());
        } else {
          rawTray.on("double-click", () => listener());
        }
      },
      destroy: () => {
        rawTray.destroy();
      },
      isDestroyed: () => rawTray.isDestroyed(),
    };
  } catch {
    return null;
  }
}

function buildWindowsTrayMenuTemplate(options: {
  readonly locale: string;
  readonly powerSaveEnabled: boolean;
  readonly closeToTrayEnabled: boolean;
  readonly launchHiddenToTrayEnabled: boolean;
  readonly onShowMainWindow: () => void;
  readonly onNewThread?: (() => void) | undefined;
  readonly onOpenAssistant?: (() => void) | undefined;
  readonly onOpenFileTransfer?: (() => void) | undefined;
  readonly onCopyPairingUrl?: (() => void) | undefined;
  readonly onTogglePowerSave: () => void;
  readonly onToggleCloseToTray: () => void;
  readonly onToggleLaunchHiddenToTray: () => void;
  readonly onQuit: () => void;
}): Electron.MenuItemConstructorOptions[] {
  const chinese = options.locale.toLowerCase().startsWith("zh");
  return [
    {
      label: chinese ? "显示主窗口" : "Show Main Window",
      click: () => {
        options.onShowMainWindow();
      },
    },
    {
      label: chinese ? "新建会话" : "New Thread",
      click: () => {
        options.onNewThread?.();
      },
    },
    {
      label: chinese ? "打开助手" : "Open Assistant",
      click: () => {
        options.onOpenAssistant?.();
      },
    },
    {
      label: chinese ? "打开文件互传" : "Open File Transfer",
      click: () => {
        options.onOpenFileTransfer?.();
      },
    },
    {
      label: chinese ? "复制配对地址" : "Copy Pairing URL",
      click: () => {
        options.onCopyPairingUrl?.();
      },
    },
    { type: "separator" },
    {
      label: chinese ? "长任务防休眠" : "Prevent Sleep During Long Tasks",
      type: "checkbox",
      checked: options.powerSaveEnabled,
      click: () => {
        options.onTogglePowerSave();
      },
    },
    {
      label: chinese ? "关闭按钮最小化到托盘" : "Minimize to Tray on Close",
      type: "checkbox",
      checked: options.closeToTrayEnabled,
      click: () => {
        options.onToggleCloseToTray();
      },
    },
    {
      label: chinese ? "开机静默启动到托盘" : "Launch in Tray at Login",
      type: "checkbox",
      checked: options.launchHiddenToTrayEnabled,
      click: () => {
        options.onToggleLaunchHiddenToTray();
      },
    },
    { type: "separator" },
    {
      label: chinese ? "退出" : "Quit",
      click: () => {
        options.onQuit();
      },
    },
  ];
}

export function createWindowsTrayController(
  options: CreateWindowsTrayControllerOptions,
): WindowsTrayController {
  if (options.platform !== "win32" || !options.iconPath) {
    return {
      isCreated: false,
      refreshMenu: () => undefined,
      setLocale: () => undefined,
      updateStatus: () => undefined,
      dispose: () => undefined,
    };
  }

  const createTray = options.createTray ?? defaultCreateTray;
  const buildMenu = options.buildMenu ?? ((template) => Electron.Menu.buildFromTemplate(template));
  const tray = createTray(options.iconPath);
  if (!tray) {
    return {
      isCreated: false,
      refreshMenu: () => undefined,
      setLocale: () => undefined,
      updateStatus: () => undefined,
      dispose: () => undefined,
    };
  }

  const keepAliveController = options.keepAliveController ?? sharedWindowsTrayKeepAlive;
  const statusController = options.statusController ?? sharedWindowsTrayStatus;
  if (options.preferencesStore !== undefined || options.keepAliveController === undefined) {
    keepAliveController.loadPreferences(options.preferencesStore);
    options.powerSaveController.setEnabled(keepAliveController.isPreventSleepEnabled());
  }

  if (options.isPackaged) {
    try {
      const openAtLogin = Electron.app?.getLoginItemSettings?.({ args: ["--hidden"] }).openAtLogin;
      if (
        typeof openAtLogin === "boolean" &&
        openAtLogin !== keepAliveController.isLaunchHiddenToTrayEnabled()
      ) {
        keepAliveController.setLaunchHiddenToTrayEnabled(openAtLogin);
      }
    } catch {
      // Windows can deny registry access. Keep the saved preference until it can be read.
    }
  }
  let disposed = false;
  const detachTray = keepAliveController.attachTray(() => !disposed && !tray.isDestroyed?.());

  let locale = options.locale ?? "zh-CN";
  const applyTooltip = (snapshot: WindowsTrayStatusSnapshot) => {
    if (disposed || tray.isDestroyed?.()) return;
    tray.setToolTip(formatWindowsTrayTooltip(options.tooltip, snapshot, locale));
  };

  const unsubscribeStatus = statusController.subscribe(applyTooltip);

  const refreshMenu = () => {
    if (disposed || tray.isDestroyed?.()) return;
    const template = buildWindowsTrayMenuTemplate({
      locale,
      powerSaveEnabled: options.powerSaveController.isEnabled(),
      closeToTrayEnabled: keepAliveController.isCloseToTrayEnabled(),
      launchHiddenToTrayEnabled: keepAliveController.isLaunchHiddenToTrayEnabled(),
      onShowMainWindow: options.onShowMainWindow,
      onNewThread: options.onNewThread,
      onOpenAssistant: options.onOpenAssistant,
      onOpenFileTransfer: options.onOpenFileTransfer,
      onCopyPairingUrl: options.onCopyPairingUrl,
      onTogglePowerSave: () => {
        keepAliveController.setPreventSleepEnabled(options.powerSaveController.toggleEnabled());
        refreshMenu();
      },
      onToggleCloseToTray: () => {
        keepAliveController.toggleCloseToTray();
        refreshMenu();
      },
      onToggleLaunchHiddenToTray: () => {
        const next = keepAliveController.toggleLaunchHiddenToTray();
        syncWindowsLoginItemSettings({
          enabled: next,
          isPackaged: options.isPackaged ?? false,
          ...(options.setLoginItemSettings
            ? { setLoginItemSettings: options.setLoginItemSettings }
            : {}),
        });
        refreshMenu();
      },
      onQuit: () => {
        keepAliveController.markQuitRequested();
        options.onQuit();
      },
    });
    tray.setContextMenu(buildMenu(template));
  };

  applyTooltip(statusController.getSnapshot());
  tray.on("click", options.onShowMainWindow);
  tray.on("double-click", options.onShowMainWindow);
  refreshMenu();

  return {
    isCreated: true,
    refreshMenu,
    setLocale(nextLocale) {
      if (locale === nextLocale) return;
      locale = nextLocale;
      applyTooltip(statusController.getSnapshot());
      refreshMenu();
    },
    updateStatus(patch) {
      statusController.update(patch);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeStatus();
      detachTray();
      keepAliveController.clearQuitRequested();
      keepAliveController.clearStartHiddenPending();
      try {
        if (!tray.isDestroyed?.()) {
          tray.destroy();
        }
      } catch {
        // Ignore teardown errors if Electron already closed the tray handle.
      }
    },
  };
}
