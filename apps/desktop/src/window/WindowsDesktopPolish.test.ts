// @effect-diagnostics nodeBuiltinImport:off -- Unit tests verify synchronous userData preference persistence against temporary directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  computeWindowsTaskbarFeedback,
  createPowerSaveBlockerController,
  createWindowsTaskbarController,
  createWindowsTrayController,
  createWindowsTrayKeepAliveController,
  createWindowsTrayStatusController,
  formatWindowsTrayTooltip,
  resolveWindowsTitleBarOverlay,
  shouldStartHiddenToTray,
  syncWindowsLoginItemSettings,
  type PowerSaveBlockerApi,
  type TrayLike,
  type WindowsLoginItemSettingsPayload,
  type WindowsTaskbarWindowLike,
} from "./WindowsDesktopPolish.ts";
import {
  createFileWindowsTrayPreferencesStore,
  WINDOWS_TRAY_PREFERENCES_FILE_NAME,
} from "./WindowsTrayPreferences.ts";

describe("WindowsDesktopPolish", () => {
  it("resolves Glimmer Windows titleBarOverlay with transparent surface and dark/light symbol colors", () => {
    expect(resolveWindowsTitleBarOverlay(false)).toEqual({
      color: "#00000000",
      height: 46,
      symbolColor: "#3A474E",
    });
    expect(resolveWindowsTitleBarOverlay(true, 44)).toEqual({
      color: "#00000000",
      height: 44,
      symbolColor: "#C8D8EC",
    });
  });

  it("computes taskbar progress, flashes once on new unfocused attention, and clears on focus/idle", () => {
    const controller = createWindowsTaskbarController();
    const setProgressBar = vi.fn();
    const flashFrame = vi.fn();
    const destroyedProgress = vi.fn();
    const windows: WindowsTaskbarWindowLike[] = [
      { isDestroyed: () => false, setProgressBar, flashFrame },
      { isDestroyed: () => true, setProgressBar: destroyedProgress, flashFrame: vi.fn() },
    ];

    // Indeterminate progress while active tasks run.
    controller.update(windows, {
      activeTaskCount: 2,
      attentionCount: 0,
      isWindowFocused: true,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(2, { mode: "indeterminate" });
    expect(flashFrame).toHaveBeenLastCalledWith(false);
    expect(destroyedProgress).not.toHaveBeenCalled();

    // Determinate progress clamped to [0, 1].
    controller.update(windows, {
      activeTaskCount: 1,
      attentionCount: 0,
      progress: 0.65,
      isWindowFocused: false,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(0.65, { mode: "normal" });

    // Attention while unfocused flashes once with paused progress.
    flashFrame.mockClear();
    controller.update(windows, {
      activeTaskCount: 1,
      attentionCount: 1,
      isWindowFocused: false,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(1, { mode: "paused" });
    expect(flashFrame).toHaveBeenCalledTimes(1);
    expect(flashFrame).toHaveBeenCalledWith(true);

    // Same attention count does not spam flashFrame again.
    flashFrame.mockClear();
    controller.update(windows, {
      activeTaskCount: 1,
      attentionCount: 1,
      isWindowFocused: false,
    });
    expect(flashFrame).not.toHaveBeenCalled();

    // Focusing window stops flash immediately; idle clears progress bar to -1.
    controller.update(windows, {
      activeTaskCount: 0,
      attentionCount: 0,
      isWindowFocused: true,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(-1);
    expect(flashFrame).toHaveBeenLastCalledWith(false);

    // Controller returns clear state directly when idle.
    expect(
      controller.update(windows, {
        activeTaskCount: 0,
        attentionCount: 0,
        isWindowFocused: false,
      }),
    ).toEqual({
      progressValue: -1,
      progressMode: "none",
      flashFrame: false,
    });

    // Determinate build progress renders even when activeTaskCount === 0, unless unfocused attention takes precedence.
    expect(
      computeWindowsTaskbarFeedback({
        activeTaskCount: 0,
        attentionCount: 0,
        progress: 0.68,
        isWindowFocused: true,
        previousAttentionCount: 0,
      }),
    ).toEqual({
      progressValue: 0.68,
      progressMode: "normal",
      flashFrame: false,
    });

    controller.update(windows, {
      activeTaskCount: 0,
      attentionCount: 0,
      progress: 0.68,
      isWindowFocused: false,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(0.68, { mode: "normal" });
    expect(flashFrame).toHaveBeenLastCalledWith(false);

    // Unfocused attention still takes precedence over build-only progress.
    controller.update(windows, {
      activeTaskCount: 0,
      attentionCount: 1,
      progress: 0.68,
      isWindowFocused: false,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(1, { mode: "paused" });

    // Clearing progress back to null with activeTaskCount === 0 resets taskbar progress bar to -1.
    controller.update(windows, {
      activeTaskCount: 0,
      attentionCount: 0,
      progress: null,
      isWindowFocused: true,
    });
    expect(setProgressBar).toHaveBeenLastCalledWith(-1);
  });

  it("acquires powerSaveBlocker only for active tasks and always releases cleanly on idle or dispose", () => {
    let nextId = 10;
    const activeIds = new Set<number>();
    const api: PowerSaveBlockerApi = {
      start: vi.fn((_type) => {
        const id = nextId++;
        activeIds.add(id);
        return id;
      }),
      stop: vi.fn((id) => {
        activeIds.delete(id);
      }),
      isStarted: vi.fn((id) => activeIds.has(id)),
    };

    const blocker = createPowerSaveBlockerController(api);
    expect(blocker.isEnabled()).toBe(true);
    expect(blocker.isBlocking()).toBe(false);
    expect(api.start).not.toHaveBeenCalled();

    // Acquires once across multiple active tasks.
    expect(blocker.setActiveTaskCount(1)).toBe(true);
    expect(blocker.setActiveTaskCount(3)).toBe(true);
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(api.start).toHaveBeenCalledWith("prevent-app-suspension");
    expect(blocker.isBlocking()).toBe(true);

    // Disabling releases immediately without losing tracked task count.
    expect(blocker.toggleEnabled()).toBe(false);
    expect(blocker.isBlocking()).toBe(false);
    expect(api.stop).toHaveBeenCalledTimes(1);
    expect(activeIds.size).toBe(0);

    // Re-enabling while tasks are still active re-acquires cleanly.
    expect(blocker.toggleEnabled()).toBe(true);
    expect(blocker.isBlocking()).toBe(true);
    expect(api.start).toHaveBeenCalledTimes(2);

    // Returning to idle releases handle.
    expect(blocker.setActiveTaskCount(0)).toBe(false);
    expect(blocker.isBlocking()).toBe(false);
    expect(activeIds.size).toBe(0);

    // Dispose releases any live handle and prevents future leaks.
    blocker.setActiveTaskCount(2);
    expect(activeIds.size).toBe(1);
    blocker.dispose();
    blocker.dispose();
    expect(activeIds.size).toBe(0);
    expect(blocker.setActiveTaskCount(5)).toBe(false);
    expect(activeIds.size).toBe(0);
  });

  it("uses live backend work while the renderer is hidden", () => {
    const blocker = createPowerSaveBlockerController({
      start: () => 1,
      stop: () => {},
      isStarted: () => true,
    });
    expect(blocker.setBackgroundWorkCount(2)).toBe(true);
    expect(blocker.setActiveTaskCount(0)).toBe(true);
    expect(blocker.setActiveTaskCount(3)).toBe(true);
    expect(blocker.setBackgroundWorkCount(0)).toBe(false);
    expect(blocker.setBackgroundWorkCount(null)).toBe(true);
    blocker.dispose();
  });

  it("creates the Windows tray menu only on win32, wires all actions, and destroys cleanly", () => {
    const activeIds = new Set<number>();
    const powerSave = createPowerSaveBlockerController({
      start: () => {
        activeIds.add(1);
        return 1;
      },
      stop: (id) => {
        activeIds.delete(id);
      },
      isStarted: (id) => activeIds.has(id),
    });

    const macTray = createWindowsTrayController({
      platform: "darwin",
      tooltip: "Stardust",
      iconPath: "C:\\icon.ico",
      powerSaveController: powerSave,
      onShowMainWindow: vi.fn(),
      onQuit: vi.fn(),
    });
    expect(macTray.isCreated).toBe(false);

    const listeners = new Map<string, () => void>();
    let destroyed = false;
    const trayMock: TrayLike = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn((event, listener) => {
        listeners.set(event, listener);
      }),
      destroy: vi.fn(() => {
        destroyed = true;
      }),
      isDestroyed: () => destroyed,
    };
    const templates: Electron.MenuItemConstructorOptions[][] = [];
    const onShowMainWindow = vi.fn();
    const onNewThread = vi.fn();
    const onOpenAssistant = vi.fn();
    const onOpenFileTransfer = vi.fn();
    const onCopyPairingUrl = vi.fn();
    const onQuit = vi.fn();
    const loginItemCalls: WindowsLoginItemSettingsPayload[] = [];

    const keepAlive = createWindowsTrayKeepAliveController();
    const statusController = createWindowsTrayStatusController();
    const controller = createWindowsTrayController({
      platform: "win32",
      tooltip: "微光",
      iconPath: "C:\\app\\icon.ico",
      powerSaveController: powerSave,
      keepAliveController: keepAlive,
      statusController,
      isPackaged: true,
      onShowMainWindow,
      onNewThread,
      onOpenAssistant,
      onOpenFileTransfer,
      onCopyPairingUrl,
      onQuit,
      setLoginItemSettings: (settings) => {
        loginItemCalls.push(settings);
      },
      createTray: () => trayMock,
      buildMenu: (template) => {
        templates.push(template);
        return { template } as unknown as Electron.Menu;
      },
    });

    const itemByLabel = (template: Electron.MenuItemConstructorOptions[], label: string) =>
      template.find((item) => item.label === label);

    expect(controller.isCreated).toBe(true);
    expect(keepAlive.isTrayCreated()).toBe(true);
    expect(keepAlive.isCloseToTrayEnabled()).toBe(true);
    expect(keepAlive.isLaunchHiddenToTrayEnabled()).toBe(false);
    expect(trayMock.setToolTip).toHaveBeenCalledWith("微光");
    expect(templates).toHaveLength(1);
    const initialTemplate = templates[0]!;
    expect(initialTemplate.map((item) => item.label ?? item.type)).toEqual([
      "显示主窗口",
      "新建会话",
      "打开助手",
      "打开文件互传",
      "复制配对地址",
      "separator",
      "长任务防休眠",
      "关闭按钮最小化到托盘",
      "开机静默启动到托盘",
      "separator",
      "退出",
    ]);
    expect(itemByLabel(initialTemplate, "长任务防休眠")?.checked).toBe(true);
    expect(itemByLabel(initialTemplate, "关闭按钮最小化到托盘")?.checked).toBe(true);
    expect(itemByLabel(initialTemplate, "开机静默启动到托盘")?.checked).toBe(false);

    // Dynamic tray tooltip updates live when status changes.
    statusController.update({ activeTaskCount: 2, attentionCount: 1, progress: 0.68 });
    expect(trayMock.setToolTip).toHaveBeenLastCalledWith("微光 · 运行中 2 · 待处理 1 · 构建 68%");
    statusController.clear();
    expect(trayMock.setToolTip).toHaveBeenLastCalledWith("微光");

    // Click show window, quick actions, tray left-click, and tray double-click.
    itemByLabel(initialTemplate, "显示主窗口")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    listeners.get("click")?.();
    listeners.get("double-click")?.();
    expect(onShowMainWindow).toHaveBeenCalledTimes(3);

    itemByLabel(initialTemplate, "新建会话")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    itemByLabel(initialTemplate, "打开助手")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    itemByLabel(initialTemplate, "打开文件互传")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    itemByLabel(initialTemplate, "复制配对地址")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(onNewThread).toHaveBeenCalledTimes(1);
    expect(onOpenAssistant).toHaveBeenCalledTimes(1);
    expect(onOpenFileTransfer).toHaveBeenCalledTimes(1);
    expect(onCopyPairingUrl).toHaveBeenCalledTimes(1);

    // Toggle prevent-sleep checkbox updates controller and rebuilds menu.
    itemByLabel(initialTemplate, "长任务防休眠")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(powerSave.isEnabled()).toBe(false);
    expect(templates).toHaveLength(2);
    expect(itemByLabel(templates[1]!, "长任务防休眠")?.checked).toBe(false);

    // Toggle close-to-tray checkbox updates keepAlive state and rebuilds menu.
    itemByLabel(templates[1]!, "关闭按钮最小化到托盘")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(keepAlive.isCloseToTrayEnabled()).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(false);
    expect(templates).toHaveLength(3);
    expect(itemByLabel(templates[2]!, "关闭按钮最小化到托盘")?.checked).toBe(false);

    // Toggle launch-hidden-to-tray checkbox updates preference and syncs login item settings.
    itemByLabel(templates[2]!, "开机静默启动到托盘")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(keepAlive.isLaunchHiddenToTrayEnabled()).toBe(true);
    expect(itemByLabel(templates[3]!, "开机静默启动到托盘")?.checked).toBe(true);
    expect(loginItemCalls).toEqual([{ openAtLogin: true, openAsHidden: true, args: ["--hidden"] }]);

    itemByLabel(templates[3]!, "开机静默启动到托盘")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(keepAlive.isLaunchHiddenToTrayEnabled()).toBe(false);
    expect(loginItemCalls.at(-1)).toEqual({ openAtLogin: false, openAsHidden: false, args: [] });

    // Re-enable close-to-tray, then click quit menu item -> marks quit requested so close is allowed.
    itemByLabel(templates[4]!, "关闭按钮最小化到托盘")?.click?.(
      {} as Electron.MenuItem,
      undefined,
      {} as Electron.KeyboardEvent,
    );
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(true);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "darwin", isQuitting: false })).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "linux", isQuitting: false })).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: true })).toBe(false);

    const quitItem = itemByLabel(templates[5]!, "退出");
    quitItem?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(onQuit).toHaveBeenCalledTimes(1);
    expect(keepAlive.isQuitRequested()).toBe(true);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(false);

    controller.setLocale("en-US");
    statusController.update({ activeTaskCount: 2, attentionCount: 1, progress: 0.68 });
    expect(trayMock.setToolTip).toHaveBeenLastCalledWith(
      "Glimmer · Running 2 · Needs attention 1 · Build 68%",
    );
    const englishItems = templates.at(-1)?.filter((item) => item.label);
    expect(englishItems?.map((item) => item.label)).toEqual([
      "Show Main Window",
      "New Thread",
      "Open Assistant",
      "Open File Transfer",
      "Copy Pairing URL",
      "Prevent Sleep During Long Tasks",
      "Minimize to Tray on Close",
      "Launch in Tray at Login",
      "Quit",
    ]);

    // Dispose destroys tray idempotently and clears tray/quit state.
    controller.dispose();
    controller.dispose();
    expect(trayMock.destroy).toHaveBeenCalledTimes(1);
    expect(keepAlive.isTrayCreated()).toBe(false);
    expect(keepAlive.isQuitRequested()).toBe(false);
  });

  it("detects hidden-to-tray launches and formats dynamic tray tooltips accurately", () => {
    expect(shouldStartHiddenToTray({ argv: ["Stardust.exe", "--hidden"], platform: "win32" })).toBe(
      true,
    );
    expect(
      shouldStartHiddenToTray({
        argv: ["Stardust.exe"],
        wasOpenedAsHidden: true,
        platform: "win32",
      }),
    ).toBe(true);
    expect(
      shouldStartHiddenToTray({ argv: ["Stardust.exe", "--hidden"], platform: "darwin" }),
    ).toBe(false);
    expect(
      shouldStartHiddenToTray({
        argv: ["Stardust.exe", "--hidden"],
        platform: "win32",
        trayCreated: false,
      }),
    ).toBe(false);
    expect(
      shouldStartHiddenToTray({
        argv: ["Stardust.exe"],
        wasOpenedAsHidden: false,
        platform: "win32",
      }),
    ).toBe(false);

    expect(formatWindowsTrayTooltip("微光")).toBe("微光");
    expect(
      formatWindowsTrayTooltip("微光", {
        activeTaskCount: 0,
        attentionCount: 0,
        progress: null,
      }),
    ).toBe("微光");
    expect(
      formatWindowsTrayTooltip("微光", {
        activeTaskCount: 2,
        attentionCount: 1,
        progress: 0.684,
      }),
    ).toBe("微光 · 运行中 2 · 待处理 1 · 构建 68%");
    expect(
      formatWindowsTrayTooltip("微光", {
        activeTaskCount: 0,
        attentionCount: 0,
        progress: 0.5,
      }),
    ).toBe("微光 · 构建 50%");

    // Unpackaged mode skips login item changes safely unless custom setter is provided.
    expect(syncWindowsLoginItemSettings({ enabled: true, isPackaged: false })).toBe(false);
    expect(
      syncWindowsLoginItemSettings({
        enabled: true,
        isPackaged: true,
        setLoginItemSettings: () => {
          throw new Error("registry denied");
        },
      }),
    ).toBe(false);
  });

  it("persists closeToTray and launchHiddenToTray preferences in userData and handles legacy files safely", () => {
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-tray-prefs-"));
    try {
      const store = createFileWindowsTrayPreferencesStore({ userDataPath: tempDir });
      // Missing file defaults to closeToTray: true, launchHiddenToTray: false.
      expect(store.load()).toEqual({
        closeToTray: true,
        launchHiddenToTray: false,
        preventSleep: true,
      });

      // Legacy JSON with only closeToTray remains compatible and defaults launchHiddenToTray to false.
      const savedPath = NodePath.join(tempDir, WINDOWS_TRAY_PREFERENCES_FILE_NAME);
      NodeFS.writeFileSync(savedPath, JSON.stringify({ closeToTray: false }), "utf8");
      expect(store.load()).toEqual({
        closeToTray: false,
        launchHiddenToTray: false,
        preventSleep: true,
      });
      NodeFS.unlinkSync(savedPath);

      const makeTray = (): TrayLike => ({
        setToolTip: vi.fn(),
        setContextMenu: vi.fn(),
        on: vi.fn(),
        destroy: vi.fn(),
        isDestroyed: () => false,
      });
      const templates: Electron.MenuItemConstructorOptions[][] = [];
      const powerSave = createPowerSaveBlockerController({
        start: () => 1,
        stop: () => undefined,
        isStarted: () => false,
      });

      const firstKeepAlive = createWindowsTrayKeepAliveController();
      const firstTray = createWindowsTrayController({
        platform: "win32",
        tooltip: "Stardust",
        iconPath: "C:\\app\\icon.ico",
        powerSaveController: powerSave,
        keepAliveController: firstKeepAlive,
        preferencesStore: store,
        onShowMainWindow: vi.fn(),
        onQuit: vi.fn(),
        createTray: makeTray,
        buildMenu: (template) => {
          templates.push(template);
          return { template } as unknown as Electron.Menu;
        },
      });
      const closeItem = templates[0]!.find((item) => item.label === "关闭按钮最小化到托盘")!;
      expect(closeItem.checked).toBe(true);

      // Toggle closeToTray off and launchHiddenToTray on via menu and confirm persistence on disk.
      closeItem.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      const launchHiddenItem = templates
        .at(-1)!
        .find((item) => item.label === "开机静默启动到托盘")!;
      launchHiddenItem.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      expect(firstKeepAlive.isCloseToTrayEnabled()).toBe(false);
      expect(firstKeepAlive.isLaunchHiddenToTrayEnabled()).toBe(true);
      const preventSleepItem = templates.at(-1)!.find((item) => item.label === "长任务防休眠")!;
      preventSleepItem.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      expect(JSON.parse(NodeFS.readFileSync(savedPath, "utf8"))).toEqual({
        closeToTray: false,
        launchHiddenToTray: true,
        preventSleep: false,
      });
      firstTray.dispose();

      // A new controller initialized from the same userData directory restores both flags.
      const secondKeepAlive = createWindowsTrayKeepAliveController();
      const secondTray = createWindowsTrayController({
        platform: "win32",
        tooltip: "Stardust",
        iconPath: "C:\\app\\icon.ico",
        powerSaveController: powerSave,
        keepAliveController: secondKeepAlive,
        preferencesStore: store,
        onShowMainWindow: vi.fn(),
        onQuit: vi.fn(),
        createTray: makeTray,
        buildMenu: (template) => {
          templates.push(template);
          return { template } as unknown as Electron.Menu;
        },
      });
      expect(secondKeepAlive.isPreventSleepEnabled()).toBe(false);
      expect(secondKeepAlive.isCloseToTrayEnabled()).toBe(false);
      expect(secondKeepAlive.isLaunchHiddenToTrayEnabled()).toBe(true);
      expect(templates.at(-1)!.find((item) => item.label === "关闭按钮最小化到托盘")?.checked).toBe(
        false,
      );
      expect(templates.at(-1)!.find((item) => item.label === "开机静默启动到托盘")?.checked).toBe(
        true,
      );
      secondTray.dispose();

      // Corrupt JSON falls back safely to defaults.
      NodeFS.writeFileSync(savedPath, "{not-json", "utf8");
      expect(store.load()).toEqual({
        closeToTray: true,
        launchHiddenToTray: false,
        preventSleep: true,
      });
      NodeFS.writeFileSync(
        savedPath,
        JSON.stringify({ closeToTray: "invalid", launchHiddenToTray: 123 }),
        "utf8",
      );
      expect(store.load()).toEqual({
        closeToTray: true,
        launchHiddenToTray: false,
        preventSleep: true,
      });

      // Unwritable userData path (a regular file instead of directory) degrades cleanly without throwing.
      const blockerFile = NodePath.join(tempDir, "not-a-dir");
      NodeFS.writeFileSync(blockerFile, "file", "utf8");
      const unwritableStore = createFileWindowsTrayPreferencesStore({ userDataPath: blockerFile });
      expect(unwritableStore.load()).toEqual({
        closeToTray: true,
        launchHiddenToTray: false,
        preventSleep: true,
      });
      expect(unwritableStore.save({ closeToTray: false })).toBe(false);

      // Throwing store still toggles in-memory state cleanly.
      const throwingStore = {
        load: () => {
          throw new Error("disk read failure");
        },
        save: () => {
          throw new Error("disk write failure");
        },
      };
      const degradedKeepAlive = createWindowsTrayKeepAliveController();
      expect(degradedKeepAlive.loadPreferences(throwingStore)).toBe(true);
      expect(degradedKeepAlive.toggleCloseToTray()).toBe(false);
      expect(degradedKeepAlive.isCloseToTrayEnabled()).toBe(false);
      expect(degradedKeepAlive.toggleLaunchHiddenToTray()).toBe(true);
      expect(degradedKeepAlive.isLaunchHiddenToTrayEnabled()).toBe(true);
    } finally {
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
