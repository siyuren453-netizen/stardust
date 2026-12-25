import { useSyncExternalStore } from "react";
import { consumeCustomEvents } from "./customEventsClient";
import { getMailButlerStatus, type MailStatus } from "./mailButlerClient";

const listeners = new Set<() => void>();
const refreshListeners = new Set<(status: MailStatus) => void>();
let currentBadge = { unreadCount: 0 };
const BADGE_REFRESH_INTERVAL_MS = 3 * 60_000;

export function publishMailButlerBadge(unreadCount: number): void {
  const next = Math.max(0, Math.trunc(unreadCount));
  if (next === currentBadge.unreadCount) return;
  currentBadge = { unreadCount: next };
  for (const listener of listeners) listener();
}

let stop: (() => void) | undefined;

function ensureWatching() {
  stop ??= watchMail();
}

function stopWatchingIfIdle() {
  if (listeners.size === 0 && refreshListeners.size === 0) {
    stop?.();
    stop = undefined;
  }
}

export function subscribeMailRefresh(listener: (status: MailStatus) => void) {
  refreshListeners.add(listener);
  ensureWatching();
  return () => {
    refreshListeners.delete(listener);
    stopWatchingIfIdle();
  };
}

function watchMail() {
  const controller = new AbortController();
  let refreshing = false;
  let pending = false;
  const refresh = async () => {
    if (document.visibilityState !== "visible") return;
    if (refreshing) {
      pending = true;
      return;
    }
    refreshing = true;
    try {
      const status = await getMailButlerStatus();
      if (controller.signal.aborted) return;
      publishMailButlerBadge(status.totalUnread);
      for (const listener of refreshListeners) listener(status);
    } catch (error) {
      console.warn("Mail status refresh failed", error);
    } finally {
      refreshing = false;
      if (pending && !controller.signal.aborted) {
        pending = false;
        void refresh();
      }
    }
  };
  void refresh();
  void consumeCustomEvents({
    topic: "mail-butler",
    signal: controller.signal,
    onMessage: (_payload, kind) => {
      if (kind === "update") void refresh();
    },
    onReconnect: refresh,
  }).catch((error) => {
    if (!controller.signal.aborted) console.warn("Mail events unavailable", error);
  });
  const interval = window.setInterval(refresh, BADGE_REFRESH_INTERVAL_MS);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    controller.abort();
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", refresh);
  };
}

function subscribeMailButlerBadge(listener: () => void) {
  listeners.add(listener);
  ensureWatching();
  return () => {
    listeners.delete(listener);
    stopWatchingIfIdle();
  };
}

export function useMailButlerBadge() {
  return useSyncExternalStore(subscribeMailButlerBadge, () => currentBadge);
}
