import * as Electron from "electron";

const WINDOWS_TITLEBAR_OVERLAY_COLOR = "#00000000";
const WINDOWS_TITLEBAR_LIGHT_SYMBOL_COLOR = "#1f2937";
const WINDOWS_TITLEBAR_DARK_SYMBOL_COLOR = "#f8fafc";
const DEFAULT_WINDOWS_TITLEBAR_HEIGHT = 40;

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

function computeWindowsTaskbarFeedback(input: WindowsTaskbarFeedbackInput): WindowsTaskbarFeedback {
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

  if (activeTaskCount > 0) {
    return {
      progressValue: progress !== null ? progress : 2,
      progressMode: progress !== null ? "normal" : "indeterminate",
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
    const shouldHold = !disposed && enabled && activeTaskCount > 0;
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
  readonly dispose: () => void;
}

interface CreateWindowsTrayControllerOptions {
  readonly platform: NodeJS.Platform;
  readonly tooltip: string;
  readonly iconPath: string | null;
  readonly powerSaveController: PowerSaveBlockerController;
  readonly onShowMainWindow: () => void;
  readonly onQuit: () => void;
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
  readonly powerSaveEnabled: boolean;
  readonly onShowMainWindow: () => void;
  readonly onTogglePowerSave: () => void;
  readonly onQuit: () => void;
}): Electron.MenuItemConstructorOptions[] {
  return [
    {
      label: "显示主窗口",
      click: () => {
        options.onShowMainWindow();
      },
    },
    {
      label: "长任务防休眠",
      type: "checkbox",
      checked: options.powerSaveEnabled,
      click: () => {
        options.onTogglePowerSave();
      },
    },
    { type: "separator" },
    {
      label: "退出",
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
      dispose: () => undefined,
    };
  }

  let disposed = false;

  const refreshMenu = () => {
    if (disposed || tray.isDestroyed?.()) return;
    const template = buildWindowsTrayMenuTemplate({
      powerSaveEnabled: options.powerSaveController.isEnabled(),
      onShowMainWindow: options.onShowMainWindow,
      onTogglePowerSave: () => {
        options.powerSaveController.toggleEnabled();
        refreshMenu();
      },
      onQuit: options.onQuit,
    });
    tray.setContextMenu(buildMenu(template));
  };

  tray.setToolTip(options.tooltip);
  tray.on("click", options.onShowMainWindow);
  tray.on("double-click", options.onShowMainWindow);
  refreshMenu();

  return {
    isCreated: true,
    refreshMenu,
    dispose() {
      if (disposed) return;
      disposed = true;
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
