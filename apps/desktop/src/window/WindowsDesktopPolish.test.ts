import { describe, expect, it, vi } from "vite-plus/test";

import {
  createPowerSaveBlockerController,
  createWindowsTaskbarController,
  createWindowsTrayController,
  resolveWindowsTitleBarOverlay,
  type PowerSaveBlockerApi,
  type TrayLike,
  type WindowsTaskbarWindowLike,
} from "./WindowsDesktopPolish.ts";

describe("WindowsDesktopPolish", () => {
  it("resolves transparent Windows titleBarOverlay with dark/light symbol colors", () => {
    expect(resolveWindowsTitleBarOverlay(false)).toEqual({
      color: "#00000000",
      height: 40,
      symbolColor: "#1f2937",
    });
    expect(resolveWindowsTitleBarOverlay(true, 44)).toEqual({
      color: "#00000000",
      height: 44,
      symbolColor: "#f8fafc",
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

    const controller = createWindowsTrayController({
      platform: "win32",
      tooltip: "Stardust",
      iconPath: "C:\\app\\icon.ico",
      powerSaveController: powerSave,
      onShowMainWindow,
      onQuit,
      createTray: () => trayMock,
      buildMenu: (template) => {
        templates.push(template);
        return { template } as unknown as Electron.Menu;
      },
    });

    expect(controller.isCreated).toBe(true);
    expect(trayMock.setToolTip).toHaveBeenCalledWith("Stardust");
    expect(templates).toHaveLength(1);
    const initialTemplate = templates[0]!;
    expect(initialTemplate.map((item) => item.label ?? item.type)).toEqual([
      "显示主窗口",
      "长任务防休眠",
      "separator",
      "退出",
    ]);
    expect(initialTemplate[1]?.checked).toBe(true);

    // Click show window menu item and tray double-click.
    initialTemplate[0]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    listeners.get("double-click")?.();
    expect(onShowMainWindow).toHaveBeenCalledTimes(2);

    // Toggle prevent-sleep checkbox updates controller and rebuilds menu.
    initialTemplate[1]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(powerSave.isEnabled()).toBe(false);
    expect(templates).toHaveLength(2);
    expect(templates[1]?.[1]?.checked).toBe(false);

    // Click quit menu item.
    templates[1]?.[3]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(onQuit).toHaveBeenCalledTimes(1);

    // Dispose destroys tray idempotently.
    controller.dispose();
    controller.dispose();
    expect(trayMock.destroy).toHaveBeenCalledTimes(1);
  });
});
