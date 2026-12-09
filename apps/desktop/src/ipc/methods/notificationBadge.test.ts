import * as Effect from "effect/Effect";
import { beforeEach, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";

const native = vi.hoisted(() => {
  const activeBlockers = new Set<number>();
  let nextBlockerId = 1;
  return {
    setBadgeCount: vi.fn(),
    setOverlayIcon: vi.fn(),
    setProgressBar: vi.fn(),
    flashFrame: vi.fn(),
    isDestroyed: vi.fn(() => false),
    getFocusedWindow: vi.fn(() => null as object | null),
    image: { isEmpty: vi.fn(() => false) },
    createFromDataURL: vi.fn(),
    webContents: { send: vi.fn() },
    listeners: new Map<string, (...args: readonly unknown[]) => void>(),
    activeBlockers,
    powerSaveStart: vi.fn((_type: string) => {
      const id = nextBlockerId++;
      activeBlockers.add(id);
      return id;
    }),
    powerSaveStop: vi.fn((id: number) => {
      activeBlockers.delete(id);
    }),
    powerSaveIsStarted: vi.fn((id: number) => activeBlockers.has(id)),
  };
});
vi.mock("electron", () => ({
  app: {
    setBadgeCount: native.setBadgeCount,
    on: (event: string, listener: (...args: readonly unknown[]) => void) =>
      native.listeners.set(event, listener),
    removeListener: (event: string) => native.listeners.delete(event),
  },
  BrowserWindow: {
    getFocusedWindow: native.getFocusedWindow,
    getAllWindows: () => [native],
  },
  nativeImage: { createFromDataURL: native.createFromDataURL },
  powerSaveBlocker: {
    start: native.powerSaveStart,
    stop: native.powerSaveStop,
    isStarted: native.powerSaveIsStarted,
  },
}));

import * as ElectronApp from "../../electron/ElectronApp.ts";
import { getDesktopActiveTaskCount } from "../../updates/desktopUpdateActiveTasks.ts";
import {
  formatWindowsTrayTooltip,
  sharedWindowsTrayStatus,
} from "../../window/WindowsDesktopPolish.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { installNotificationBadge } from "./notificationBadge.ts";

const badge = { count: 2, image: "data:image/png;base64,aGVsbG8=" };

beforeEach(() => {
  vi.clearAllMocks();
  native.getFocusedWindow.mockReturnValue(null);
  native.isDestroyed.mockReturnValue(false);
  native.image.isEmpty.mockReturnValue(false);
  native.createFromDataURL.mockReturnValue(native.image);
  native.setBadgeCount.mockImplementation(() => true);
  native.listeners.clear();
  native.activeBlockers.clear();
  sharedWindowsTrayStatus.reset();
});

it.effect("tracks active tasks on macOS while keeping notification focus and quit behavior", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installNotificationBadge();
        const handler = handlers.get("desktop:set-notification-badge")!;
        const event = { sender: { id: 1 } };
        for (const invalid of [
          { ...badge, count: -1 },
          { ...badge, count: 0.5 },
          { ...badge, count: Infinity },
          { ...badge, image: "https://example.com/icon.png" },
          { ...badge, image: `data:image/png;base64,${"a".repeat(16_384)}` },
        ]) {
          yield* Effect.promise(() => expect(handler(event, invalid)).rejects.toBeDefined());
        }
        expect(native.setBadgeCount).not.toHaveBeenCalled();
        yield* Effect.promise(() => Promise.resolve(handler(event, { ...badge, activeTasks: 3 })));
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(2);
        expect(getDesktopActiveTaskCount()).toBe(3);
        expect(native.powerSaveStart).not.toHaveBeenCalled();
        expect(native.setOverlayIcon).not.toHaveBeenCalled();
        native.listeners.get("browser-window-focus")!();
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
        expect(getDesktopActiveTaskCount()).toBe(3);
        expect(native.webContents.send).toHaveBeenCalledWith("desktop:set-notification-badge");
        native.getFocusedWindow.mockReturnValue({});
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
        expect(native.webContents.send).toHaveBeenCalledTimes(2);
        yield* Effect.promise(() => Promise.resolve(handler(event, { count: 0, image: null })));
        expect(native.webContents.send).toHaveBeenCalledTimes(2);
        expect(getDesktopActiveTaskCount()).toBe(3);
        yield* Effect.promise(() => Promise.resolve(handler(event, null)));
        expect(getDesktopActiveTaskCount()).toBe(0);
        native.getFocusedWindow.mockReturnValue(null);
        yield* Effect.promise(() => Promise.resolve(handler(event, { ...badge, activeTasks: 3 })));
        expect(native.listeners.has("before-quit")).toBe(false);
        native.listeners.get("will-quit")!({ defaultPrevented: true });
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(2);
        expect(getDesktopActiveTaskCount()).toBe(3);
        const badgeCallsBeforeQuit = native.setBadgeCount.mock.calls.length;
        native.listeners.get("will-quit")!({ defaultPrevented: false });
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
        expect(getDesktopActiveTaskCount()).toBe(0);
        expect(native.setBadgeCount).toHaveBeenCalledTimes(badgeCallsBeforeQuit + 1);
        native.listeners.get("will-quit")!({ defaultPrevented: false });
        expect(native.setBadgeCount).toHaveBeenCalledTimes(badgeCallsBeforeQuit + 1);
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );
    expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
    expect(native.listeners.size).toBe(0);
    expect(handlers.size).toBe(0);
  }),
);

it.effect("keeps the macOS Dock badge on the waiting count while focused", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installNotificationBadge();
        const handler = handlers.get("desktop:set-notification-badge")!;
        const event = { sender: { id: 1 } };
        yield* Effect.promise(() =>
          Promise.resolve(handler(event, { count: 0, image: null, waiting: 3 })),
        );
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(3);
        native.getFocusedWindow.mockReturnValue({});
        native.listeners.get("browser-window-focus")!();
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(3);
        yield* Effect.promise(() => Promise.resolve(handler(event, { ...badge, waiting: 1 })));
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(1);
        yield* Effect.promise(() =>
          Promise.resolve(handler(event, { count: 0, image: null, waiting: 0 })),
        );
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );
  }),
);

it.effect(
  "keeps Windows badge, taskbar progress, and powerSaveBlocker alive on cancelled quit and clears idempotently on will-quit or scope disposal",
  () =>
    Effect.gen(function* () {
      const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
      const ipcLayer = DesktopIpc.layerTest({
        handle: (channel, handler) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
        on: vi.fn(),
        removeAllListeners: vi.fn(),
      });

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* installNotificationBadge();
          const handler = handlers.get("desktop:set-notification-badge")!;
          const event = { sender: { id: 1 } };

          expect(native.listeners.has("before-quit")).toBe(false);
          expect(native.listeners.has("will-quit")).toBe(true);

          yield* Effect.promise(() =>
            Promise.resolve(
              handler(event, { count: 2, image: badge.image, activeTasks: 2, progress: 0.4 }),
            ),
          );
          expect(native.setOverlayIcon).toHaveBeenLastCalledWith(
            native.image,
            "2 threads with new notifications",
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(1, { mode: "paused" });
          expect(native.activeBlockers.size).toBe(1);

          // Prevented quit must not wipe badge, taskbar progress, or powerSaveBlocker.
          native.listeners.get("will-quit")!({ defaultPrevented: true });
          expect(native.activeBlockers.size).toBe(1);
          expect(native.powerSaveStop).not.toHaveBeenCalled();
          expect(native.webContents.send).not.toHaveBeenCalled();

          // Focusing after a cancelled quit still sees the preserved activeTasks/progress state.
          native.getFocusedWindow.mockReturnValue({});
          native.listeners.get("browser-window-focus")!();
          expect(native.setProgressBar).toHaveBeenLastCalledWith(0.4, { mode: "normal" });
          expect(native.activeBlockers.size).toBe(1);

          // Genuine will-quit clears taskbar/badge and releases powerSaveBlocker once.
          native.setOverlayIcon.mockClear();
          native.setProgressBar.mockClear();
          native.webContents.send.mockClear();
          native.listeners.get("will-quit")!({ defaultPrevented: false });
          expect(native.setOverlayIcon).toHaveBeenLastCalledWith(null, "");
          expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
          expect(native.activeBlockers.size).toBe(0);
          expect(native.powerSaveStop).toHaveBeenCalledTimes(1);
          const overlayCalls = native.setOverlayIcon.mock.calls.length;
          const progressCalls = native.setProgressBar.mock.calls.length;
          const sendCalls = native.webContents.send.mock.calls.length;

          // Repeated will-quit and late IPC updates after will-quit are no-ops.
          native.listeners.get("will-quit")!({ defaultPrevented: false });
          yield* Effect.promise(() =>
            Promise.resolve(handler(event, { count: 1, image: badge.image, activeTasks: 1 })),
          );
          expect(native.setOverlayIcon).toHaveBeenCalledTimes(overlayCalls);
          expect(native.setProgressBar).toHaveBeenCalledTimes(progressCalls);
          expect(native.webContents.send).toHaveBeenCalledTimes(sendCalls);
          expect(native.activeBlockers.size).toBe(0);
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
        Effect.provide([ElectronApp.layer, ipcLayer]),
      );

      // Scope disposal without will-quit also clears and releases powerSaveBlocker cleanly.
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* installNotificationBadge();
          const handler = handlers.get("desktop:set-notification-badge")!;
          yield* Effect.promise(() =>
            Promise.resolve(
              handler({ sender: { id: 1 } }, { count: 0, image: null, activeTasks: 1 }),
            ),
          );
          expect(native.activeBlockers.size).toBe(1);
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
        Effect.provide([ElectronApp.layer, ipcLayer]),
      );
      expect(native.activeBlockers.size).toBe(0);
      expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
    }),
);

it.effect(
  "preserves lastActiveTasks on partial Windows badge updates and clears only on explicit 0 or null",
  () =>
    Effect.gen(function* () {
      const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* installNotificationBadge();
          const handler = handlers.get("desktop:set-notification-badge")!;
          const event = { sender: { id: 1 } };

          for (const invalid of [
            { ...badge, activeTasks: -1 },
            { ...badge, activeTasks: 10_001 },
            { ...badge, activeTasks: 1.5 },
            { ...badge, progress: -0.1 },
            { ...badge, progress: 1.1 },
          ]) {
            yield* Effect.promise(() => expect(handler(event, invalid)).rejects.toBeDefined());
          }

          // Active tasks start taskbar progress and powerSaveBlocker even when count === 0.
          yield* Effect.promise(() =>
            Promise.resolve(
              handler(event, { count: 0, image: null, activeTasks: 2, progress: 0.5 }),
            ),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(0.5, { mode: "normal" });
          expect(native.activeBlockers.size).toBe(1);

          // Partial update omitting activeTasks and progress must keep lastActiveTasks (2) alive.
          yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
          expect(native.activeBlockers.size).toBe(1);
          expect(native.powerSaveStop).not.toHaveBeenCalled();
          expect(native.setProgressBar).toHaveBeenLastCalledWith(1, { mode: "paused" });
          expect(native.flashFrame).toHaveBeenLastCalledWith(true);

          // Focusing window clears attention badge but preserves active progress and powerSaveBlocker.
          native.getFocusedWindow.mockReturnValue({});
          native.listeners.get("browser-window-focus")!();
          expect(native.activeBlockers.size).toBe(1);
          expect(native.setProgressBar).toHaveBeenLastCalledWith(0.5, { mode: "normal" });

          // Explicit activeTasks: 0 clears progress bar and releases powerSaveBlocker.
          yield* Effect.promise(() =>
            Promise.resolve(handler(event, { count: 0, image: null, activeTasks: 0 })),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
          expect(native.activeBlockers.size).toBe(0);

          // Re-activate tasks with indeterminate progress, then clear via explicit activeTasks: null.
          yield* Effect.promise(() =>
            Promise.resolve(handler(event, { count: 0, image: null, activeTasks: 1 })),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(2, { mode: "indeterminate" });
          expect(native.activeBlockers.size).toBe(1);

          yield* Effect.promise(() =>
            Promise.resolve(handler(event, { count: 0, image: null, activeTasks: null })),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
          expect(native.activeBlockers.size).toBe(0);

          // Re-activate tasks, then clear via null payload.
          yield* Effect.promise(() =>
            Promise.resolve(handler(event, { count: 0, image: null, activeTasks: 3 })),
          );
          expect(native.activeBlockers.size).toBe(1);

          yield* Effect.promise(() => Promise.resolve(handler(event, null)));
          expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
          expect(native.activeBlockers.size).toBe(0);
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
        Effect.provide([
          ElectronApp.layer,
          DesktopIpc.layerTest({
            handle: (channel, handler) => {
              handlers.set(channel, handler);
            },
            removeHandler: (channel) => {
              handlers.delete(channel);
            },
            on: vi.fn(),
            removeAllListeners: vi.fn(),
          }),
        ]),
      );
      expect(native.activeBlockers.size).toBe(0);
    }),
);

it.effect(
  "syncs build-only taskbar progress (activeTasks === 0) and live Windows tray tooltip via setNotificationBadge",
  () =>
    Effect.gen(function* () {
      const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
      const tooltips: string[] = [];
      const unsubscribe = sharedWindowsTrayStatus.subscribe((snapshot) => {
        tooltips.push(formatWindowsTrayTooltip("微光", snapshot));
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* installNotificationBadge();
          const handler = handlers.get("desktop:set-notification-badge")!;
          const event = { sender: { id: 1 } };

          // Build progress with zero agent activeTasks still renders normal taskbar progress and updates tray tooltip.
          yield* Effect.promise(() =>
            Promise.resolve(
              handler(event, { count: 0, image: null, activeTasks: 0, progress: 0.68 }),
            ),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(0.68, { mode: "normal" });
          expect(native.activeBlockers.size).toBe(0);
          expect(tooltips.at(-1)).toBe("微光 · 构建 68%");

          // Adding activeTasks and unfocused attention updates both taskbar and tray tooltip.
          yield* Effect.promise(() =>
            Promise.resolve(
              handler(event, { count: 1, image: badge.image, activeTasks: 2, progress: 0.68 }),
            ),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(1, { mode: "paused" });
          expect(tooltips.at(-1)).toBe("微光 · 运行中 2 · 待处理 1 · 构建 68%");

          // Focusing window clears attention but keeps active tasks and build progress on tooltip and taskbar.
          native.getFocusedWindow.mockReturnValue({});
          native.listeners.get("browser-window-focus")!();
          expect(native.setProgressBar).toHaveBeenLastCalledWith(0.68, { mode: "normal" });
          expect(tooltips.at(-1)).toBe("微光 · 运行中 2 · 构建 68%");

          // Clearing activeTasks and progress restores -1 taskbar progress and base tooltip.
          yield* Effect.promise(() =>
            Promise.resolve(
              handler(event, { count: 0, image: null, activeTasks: 0, progress: null }),
            ),
          );
          expect(native.setProgressBar).toHaveBeenLastCalledWith(-1);
          expect(tooltips.at(-1)).toBe("微光");
        }),
      ).pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
        Effect.provide([
          ElectronApp.layer,
          DesktopIpc.layerTest({
            handle: (channel, handler) => {
              handlers.set(channel, handler);
            },
            removeHandler: (channel) => {
              handlers.delete(channel);
            },
            on: vi.fn(),
            removeAllListeners: vi.fn(),
          }),
        ]),
        Effect.ensuring(Effect.sync(unsubscribe)),
      );
    }),
);
