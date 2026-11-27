import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DesktopNotificationBadgeSchema } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ElectronApp from "../../electron/ElectronApp.ts";
import {
  createWindowsTaskbarController,
  sharedWindowsPowerSaveBlocker,
  type WindowsTaskbarController,
} from "../../window/WindowsDesktopPolish.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_NOTIFICATION_BADGE_CHANNEL } from "../channels.ts";

const NotificationBadgePayload = Schema.NullOr(DesktopNotificationBadgeSchema);

interface ResolvedNotificationBadge {
  readonly count: number;
  readonly image: string | null;
  readonly activeTasks: number;
  readonly progress: number | null;
}

function applyNotificationBadge(
  platform: NodeJS.Platform,
  badge: ResolvedNotificationBadge,
  taskbarController: WindowsTaskbarController,
): void {
  try {
    const isFocused = Boolean(Electron.BrowserWindow.getFocusedWindow());
    const count = isFocused ? 0 : badge.count;
    const activeTaskCount = badge.activeTasks;
    if (platform === "win32") {
      const overlay =
        count > 0 && badge.image ? Electron.nativeImage.createFromDataURL(badge.image) : null;
      const windows = Electron.BrowserWindow.getAllWindows();
      for (const window of windows) {
        if (!window.isDestroyed()) {
          window.setOverlayIcon(
            overlay?.isEmpty() ? null : overlay,
            count > 0 ? `${count} threads with new notifications` : "",
          );
        }
      }
      taskbarController.update(windows, {
        activeTaskCount,
        attentionCount: count,
        progress: badge.progress,
        isWindowFocused: isFocused,
      });
      sharedWindowsPowerSaveBlocker.setActiveTaskCount(activeTaskCount);
    } else if (platform === "darwin" || platform === "linux") {
      Electron.app.setBadgeCount(count);
    }
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not update notification badge", error));
  }
}

export const installNotificationBadge = Effect.fn("desktop.ipc.installNotificationBadge")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const app = yield* ElectronApp.ElectronApp;
    const platform = yield* HostProcess.Platform;
    const taskbarController = createWindowsTaskbarController();
    let lastActiveTasks = 0;
    let lastProgress: number | null = null;
    const clear = (clearTasks = false) => {
      if (clearTasks) {
        lastActiveTasks = 0;
        lastProgress = null;
      }
      applyNotificationBadge(
        platform,
        {
          count: 0,
          image: null,
          activeTasks: lastActiveTasks,
          progress: lastProgress,
        },
        taskbarController,
      );
      if (clearTasks && platform === "win32") {
        taskbarController.clear(Electron.BrowserWindow.getAllWindows());
        sharedWindowsPowerSaveBlocker.setActiveTaskCount(0);
      }
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
      }
    };
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SET_NOTIFICATION_BADGE_CHANNEL,
        payload: NotificationBadgePayload,
        result: Schema.Void,
        handler: (badge) =>
          Effect.sync(() => {
            if (badge === null) {
              clear(true);
              return;
            }
            if (badge.activeTasks !== undefined) {
              lastActiveTasks = badge.activeTasks ?? 0;
              if (lastActiveTasks === 0 && badge.progress === undefined) {
                lastProgress = null;
              }
            }
            if (badge.progress !== undefined) {
              lastProgress = badge.progress;
            }
            if (badge.count > 0 && Electron.BrowserWindow.getFocusedWindow()) {
              clear(false);
            } else {
              applyNotificationBadge(
                platform,
                {
                  count: badge.count,
                  image: badge.image,
                  activeTasks: lastActiveTasks,
                  progress: lastProgress,
                },
                taskbarController,
              );
            }
          }),
      }),
    );
    yield* app.on("browser-window-focus", () => clear(false));
    yield* app.on("before-quit", () => clear(true));
    yield* Effect.addFinalizer(() => Effect.sync(() => clear(true)));
  },
);
