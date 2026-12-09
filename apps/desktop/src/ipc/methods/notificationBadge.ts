import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DesktopNotificationBadgeSchema } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { msg } from "gt-i18n";

import * as ElectronApp from "../../electron/ElectronApp.ts";
import { m } from "../../i18n/messages.ts";
import {
  getDesktopActiveTaskCount,
  setDesktopActiveTaskCount,
} from "../../updates/desktopUpdateActiveTasks.ts";
import {
  createWindowsTaskbarController,
  sharedWindowsPowerSaveBlocker,
  sharedWindowsTrayStatus,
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
  readonly waiting: number | null;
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
            count > 0
              ? m(msg("{count} threads with new notifications", { count: String(count) }))
              : "",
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
      sharedWindowsTrayStatus.update({
        activeTaskCount,
        attentionCount: count,
        progress: badge.progress,
      });
    } else if (platform === "darwin") {
      // Like Mail's unread count, the Dock shows what is waiting for the user until it is
      // handled, focused or not; older renderers that send no count keep the notification count.
      Electron.app.setBadgeCount(badge.waiting ?? count);
    } else if (platform === "linux") {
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
    const runSync = Effect.runSyncWith(yield* Effect.context<never>());
    const taskbarController = createWindowsTaskbarController();
    let lastProgress: number | null = null;
    let lastWaiting: number | null = null;
    let disposed = false;
    const clear = (clearTasks = false) => {
      if (clearTasks) {
        setDesktopActiveTaskCount(0);
        lastProgress = null;
        lastWaiting = null;
      }
      applyNotificationBadge(
        platform,
        {
          count: 0,
          image: null,
          activeTasks: getDesktopActiveTaskCount(),
          progress: lastProgress,
          waiting: lastWaiting,
        },
        taskbarController,
      );
      if (clearTasks && platform === "win32") {
        try {
          taskbarController.clear(Electron.BrowserWindow.getAllWindows());
        } catch (error) {
          runSync(Effect.logWarning("Could not clear Windows taskbar state", error));
        } finally {
          sharedWindowsPowerSaveBlocker.setActiveTaskCount(0);
          sharedWindowsTrayStatus.clear();
        }
      }
      try {
        for (const window of Electron.BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
        }
      } catch (error) {
        runSync(Effect.logWarning("Could not notify windows of cleared badge", error));
      }
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      clear(true);
    };
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SET_NOTIFICATION_BADGE_CHANNEL,
        payload: NotificationBadgePayload,
        result: Schema.Void,
        handler: (badge) =>
          Effect.sync(() => {
            if (disposed) return;
            if (badge === null) {
              clear(true);
              return;
            }
            if (badge.activeTasks !== undefined) {
              setDesktopActiveTaskCount(badge.activeTasks ?? 0);
              if (!badge.activeTasks && badge.progress === undefined) {
                lastProgress = null;
              }
            }
            if (badge.progress !== undefined) {
              lastProgress = badge.progress;
            }
            if (badge.waiting !== undefined) {
              lastWaiting = badge.waiting;
            }
            if (badge.count > 0 && Electron.BrowserWindow.getFocusedWindow()) {
              clear(false);
            } else {
              applyNotificationBadge(
                platform,
                {
                  count: badge.count,
                  image: badge.image,
                  activeTasks: getDesktopActiveTaskCount(),
                  progress: lastProgress,
                  waiting: lastWaiting,
                },
                taskbarController,
              );
            }
          }),
      }),
    );
    yield* app.on("browser-window-focus", () => {
      if (disposed) return;
      clear(false);
    });
    // Wait for will-quit or scope shutdown; before-quit can be prevented by unsaved-draft prompts.
    yield* app.on("will-quit", (event?: Electron.Event) => {
      if (event?.defaultPrevented) return;
      dispose();
    });
    yield* Effect.addFinalizer(() => Effect.sync(dispose));
  },
);
