// @effect-diagnostics nodeBuiltinImport:off -- Unit tests verify synchronous userData preference persistence against temporary directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  createPowerSaveBlockerController,
  createWindowsTaskbarController,
  createWindowsTrayController,
  createWindowsTrayKeepAliveController,
  resolveWindowsTitleBarOverlay,
  type PowerSaveBlockerApi,
  type TrayLike,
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
      height: 40,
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
    const onQuit = vi.fn();

    const keepAlive = createWindowsTrayKeepAliveController();
    const controller = createWindowsTrayController({
      platform: "win32",
      tooltip: "Stardust",
      iconPath: "C:\\app\\icon.ico",
      powerSaveController: powerSave,
      keepAliveController: keepAlive,
      onShowMainWindow,
      onQuit,
      createTray: () => trayMock,
      buildMenu: (template) => {
        templates.push(template);
        return { template } as unknown as Electron.Menu;
      },
    });

    expect(controller.isCreated).toBe(true);
    expect(keepAlive.isTrayCreated()).toBe(true);
    expect(keepAlive.isCloseToTrayEnabled()).toBe(true);
    expect(trayMock.setToolTip).toHaveBeenCalledWith("Stardust");
    expect(templates).toHaveLength(1);
    const initialTemplate = templates[0]!;
    expect(initialTemplate.map((item) => item.label ?? item.type)).toEqual([
      "显示主窗口",
      "长任务防休眠",
      "关闭按钮最小化到托盘",
      "separator",
      "退出",
    ]);
    expect(initialTemplate[1]?.checked).toBe(true);
    expect(initialTemplate[2]?.checked).toBe(true);

    // Click show window menu item, tray left-click, and tray double-click.
    initialTemplate[0]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    listeners.get("click")?.();
    listeners.get("double-click")?.();
    expect(onShowMainWindow).toHaveBeenCalledTimes(3);

    // Toggle prevent-sleep checkbox updates controller and rebuilds menu.
    initialTemplate[1]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(powerSave.isEnabled()).toBe(false);
    expect(templates).toHaveLength(2);
    expect(templates[1]?.[1]?.checked).toBe(false);

    // Toggle close-to-tray checkbox updates keepAlive state and rebuilds menu.
    templates[1]?.[2]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(keepAlive.isCloseToTrayEnabled()).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(false);
    expect(templates).toHaveLength(3);
    expect(templates[2]?.[2]?.checked).toBe(false);

    // Re-enable close-to-tray, then click quit menu item -> marks quit requested so close is allowed.
    templates[2]?.[2]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(true);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "darwin", isQuitting: false })).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "linux", isQuitting: false })).toBe(false);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: true })).toBe(false);

    const quitItem = templates[3]?.find((item) => item.label === "退出");
    quitItem?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(onQuit).toHaveBeenCalledTimes(1);
    expect(keepAlive.isQuitRequested()).toBe(true);
    expect(keepAlive.shouldKeepAliveOnClose({ platform: "win32", isQuitting: false })).toBe(false);

    // Dispose destroys tray idempotently and clears tray/quit state.
    controller.dispose();
    controller.dispose();
    expect(trayMock.destroy).toHaveBeenCalledTimes(1);
    expect(keepAlive.isTrayCreated()).toBe(false);
    expect(keepAlive.isQuitRequested()).toBe(false);
  });

  it("persists closeToTray preference in userData and degrades safely on read/write failures", () => {
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-tray-prefs-"));
    try {
      const store = createFileWindowsTrayPreferencesStore({ userDataPath: tempDir });
      // Missing file defaults to closeToTray: true.
      expect(store.load()).toEqual({ closeToTray: true });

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
      expect(templates[0]?.[2]?.checked).toBe(true);

      // Toggle off via menu and confirm persistence on disk.
      templates[0]?.[2]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
      expect(firstKeepAlive.isCloseToTrayEnabled()).toBe(false);
      const savedPath = NodePath.join(tempDir, WINDOWS_TRAY_PREFERENCES_FILE_NAME);
      expect(JSON.parse(NodeFS.readFileSync(savedPath, "utf8"))).toEqual({ closeToTray: false });
      firstTray.dispose();

      // A new controller initialized from the same userData directory restores closeToTray: false.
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
      expect(secondKeepAlive.isCloseToTrayEnabled()).toBe(false);
      expect(templates.at(-1)?.[2]?.checked).toBe(false);
      secondTray.dispose();

      // Corrupt JSON falls back safely to default true.
      NodeFS.writeFileSync(savedPath, "{not-json", "utf8");
      expect(store.load()).toEqual({ closeToTray: true });
      NodeFS.writeFileSync(savedPath, JSON.stringify({ closeToTray: "invalid" }), "utf8");
      expect(store.load()).toEqual({ closeToTray: true });

      // Unwritable userData path (a regular file instead of directory) degrades cleanly without throwing.
      const blockerFile = NodePath.join(tempDir, "not-a-dir");
      NodeFS.writeFileSync(blockerFile, "file", "utf8");
      const unwritableStore = createFileWindowsTrayPreferencesStore({ userDataPath: blockerFile });
      expect(unwritableStore.load()).toEqual({ closeToTray: true });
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
    } finally {
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
