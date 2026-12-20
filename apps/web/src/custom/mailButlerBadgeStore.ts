import { useEffect, useSyncExternalStore } from "react";
import { getMailButlerStatus } from "./mailButlerClient";

interface MailButlerBadgeState {
  readonly unreadCount: number;
}

const INITIAL_MAIL_BADGE: MailButlerBadgeState = Object.freeze({ unreadCount: 0 });
const listeners = new Set<() => void>();
let currentBadge: MailButlerBadgeState = INITIAL_MAIL_BADGE;
let badgeInitialized = false;
let badgeRefreshInFlight: Promise<void> | null = null;
let lastBadgeRefreshAt = 0;
const BADGE_REFRESH_INTERVAL_MS = 30_000;

function refreshMailButlerBadge(force = false): void {
  const now = Date.now();
  if (!force && (now - lastBadgeRefreshAt < BADGE_REFRESH_INTERVAL_MS || badgeRefreshInFlight))
    return;
  lastBadgeRefreshAt = now;
  badgeRefreshInFlight = getMailButlerStatus()
    .then((status) => publishMailButlerBadge(status.totalUnread))
    .catch(() => {})
    .finally(() => {
      badgeRefreshInFlight = null;
    });
}

export function publishMailButlerBadge(unreadCount: number): void {
  const next = Math.max(0, Math.trunc(unreadCount));
  if (next === currentBadge.unreadCount) return;
  currentBadge = { unreadCount: next };
  for (const listener of listeners) listener();
}

function subscribeMailButlerBadge(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getMailButlerBadgeSnapshot(): MailButlerBadgeState {
  return currentBadge;
}

export function useMailButlerBadge(): MailButlerBadgeState {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the external status refresh and visibility listener in sync while the rail is mounted
  useEffect(() => {
    if (!badgeInitialized) {
      badgeInitialized = true;
      refreshMailButlerBadge(true);
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshMailButlerBadge();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);
  return useSyncExternalStore(
    subscribeMailButlerBadge,
    getMailButlerBadgeSnapshot,
    () => INITIAL_MAIL_BADGE,
  );
}
