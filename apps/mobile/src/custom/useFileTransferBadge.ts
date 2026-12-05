import * as Option from "effect/Option";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { useAppActive } from "../lib/appState";
import { useEnvironments } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import type { CustomServerConnection } from "./customHttp";
import {
  listMobileFileTransferItems,
  resolveMobileFileTransferConnection,
  waitForMobileFileTransferChange,
  type FileTransferItem,
  type MobileFileTransferListResult,
  type MobileFileTransferWaitResult,
} from "./fileTransfer";
import { resolveFileTransferHostKey } from "./fileTransferManager";

export const FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS = 2_000;
export const FILE_TRANSFER_BADGE_MAX_BACKOFF_MS = 10_000;

export function nextFileTransferBadgeBackoffMs(currentMs: number): number {
  const safeCurrent =
    Number.isFinite(currentMs) && currentMs > 0
      ? currentMs
      : FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS;
  return Math.min(FILE_TRANSFER_BADGE_MAX_BACKOFF_MS, safeCurrent * 2);
}

export interface FileTransferBadgeRuntimeDeps {
  readonly listItems: (input: {
    readonly connection: CustomServerConnection;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<MobileFileTransferListResult>;
  readonly waitForChange: (input: {
    readonly connection: CustomServerConnection;
    readonly sinceVersion: number;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<MobileFileTransferWaitResult>;
}

const DEFAULT_RUNTIME_DEPS: FileTransferBadgeRuntimeDeps = {
  listItems: listMobileFileTransferItems,
  waitForChange: waitForMobileFileTransferChange,
};

let runtimeDeps: FileTransferBadgeRuntimeDeps = DEFAULT_RUNTIME_DEPS;

const seenByHost = new Map<string, number>();
const latestTimesByHost = new Map<string, readonly number[]>();
const listenersByHost = new Map<string, Set<() => void>>();

interface HostBadgeSubscription {
  readonly hostKey: string;
  connection: CustomServerConnection;
  refCount: number;
  controller: AbortController | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  backoffMs: number;
  running: boolean;
}

const activeSubscriptions = new Map<string, HostBadgeSubscription>();

function newestItemTime(items: readonly FileTransferItem[]): number {
  return items.reduce((latest, item) => Math.max(latest, Date.parse(item.createdAt) || 0), 0);
}

function emitHostBadgeChange(hostKey: string): void {
  const listeners = listenersByHost.get(hostKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

export function getUnreadFileTransferCountSnapshot(hostKey: string | null): number {
  if (!hostKey) return 0;
  const times = latestTimesByHost.get(hostKey);
  if (!times || times.length === 0) return 0;
  const seen = seenByHost.get(hostKey) ?? 0;
  let unread = 0;
  for (const time of times) {
    if (time > seen) unread += 1;
  }
  return unread;
}

export function markFileTransferItemsSeen(hostKey: string, items: readonly FileTransferItem[]) {
  const nextSeen = Math.max(seenByHost.get(hostKey) ?? 0, newestItemTime(items));
  if (seenByHost.get(hostKey) === nextSeen) return;
  seenByHost.set(hostKey, nextSeen);
  emitHostBadgeChange(hostKey);
}

function stopSubscriptionTransport(sub: HostBadgeSubscription): void {
  if (sub.retryTimer !== null) {
    clearTimeout(sub.retryTimer);
    sub.retryTimer = null;
  }
  if (sub.controller !== null) {
    sub.controller.abort();
    sub.controller = null;
  }
  sub.running = false;
}

function scheduleSubscriptionRetry(sub: HostBadgeSubscription): void {
  if (sub.refCount <= 0 || sub.retryTimer !== null) return;
  const delayMs = sub.backoffMs;
  sub.backoffMs = nextFileTransferBadgeBackoffMs(delayMs);
  sub.retryTimer = setTimeout(() => {
    sub.retryTimer = null;
    if (sub.refCount > 0 && !sub.running) {
      startSubscriptionLoop(sub);
    }
  }, delayMs);
}

function startSubscriptionLoop(sub: HostBadgeSubscription): void {
  if (sub.running || sub.refCount <= 0) return;
  const controller = new AbortController();
  const { signal } = controller;
  sub.controller = controller;
  sub.running = true;

  const followInbox = async (): Promise<void> => {
    let version: number | null = null;
    while (!signal.aborted && sub.refCount > 0) {
      const connection = sub.connection;
      if (version === null) {
        let list: MobileFileTransferListResult;
        try {
          list = await runtimeDeps.listItems({ connection, signal });
        } catch {
          list = { ok: false, error: "network_error" };
        }
        if (signal.aborted || sub.refCount <= 0) return;
        if (!list.ok) {
          sub.running = false;
          if (sub.controller === controller) sub.controller = null;
          scheduleSubscriptionRetry(sub);
          return;
        }
        sub.backoffMs = FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS;
        version = list.version;
        const timestamp = newestItemTime(list.items);
        if (!seenByHost.has(sub.hostKey)) {
          seenByHost.set(sub.hostKey, timestamp);
        }
        latestTimesByHost.set(
          sub.hostKey,
          list.items.map((item) => Date.parse(item.createdAt) || 0),
        );
        emitHostBadgeChange(sub.hostKey);
      }

      let update: MobileFileTransferWaitResult;
      try {
        update = await runtimeDeps.waitForChange({
          connection: sub.connection,
          sinceVersion: version,
          signal,
        });
      } catch {
        update = { ok: false, error: "network_error" };
      }
      if (signal.aborted || sub.refCount <= 0) return;
      if (!update.ok) {
        sub.running = false;
        if (sub.controller === controller) sub.controller = null;
        scheduleSubscriptionRetry(sub);
        return;
      }
      sub.backoffMs = FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS;
      if (update.changed || update.version !== version) {
        version = null;
      }
    }
  };

  void followInbox().finally(() => {
    if (sub.controller === controller) {
      sub.controller = null;
      sub.running = false;
    }
  });
}

export function acquireFileTransferBadgeSubscription(
  hostKey: string,
  connection: CustomServerConnection,
): () => void {
  let sub = activeSubscriptions.get(hostKey);
  if (!sub) {
    sub = {
      hostKey,
      connection,
      refCount: 0,
      controller: null,
      retryTimer: null,
      backoffMs: FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS,
      running: false,
    };
    activeSubscriptions.set(hostKey, sub);
  }
  sub.connection = connection;
  sub.refCount += 1;
  if (!sub.running && sub.retryTimer === null) {
    startSubscriptionLoop(sub);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = activeSubscriptions.get(hostKey);
    if (!current) return;
    current.refCount = Math.max(0, current.refCount - 1);
    if (current.refCount === 0) {
      stopSubscriptionTransport(current);
      activeSubscriptions.delete(hostKey);
    }
  };
}

function subscribeHostBadgeCount(hostKey: string | null, listener: () => void): () => void {
  if (!hostKey) return () => {};
  let listeners = listenersByHost.get(hostKey);
  if (!listeners) {
    listeners = new Set();
    listenersByHost.set(hostKey, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = listenersByHost.get(hostKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByHost.delete(hostKey);
    }
  };
}

export function __configureFileTransferBadgeForTests(
  deps: FileTransferBadgeRuntimeDeps | null,
): void {
  for (const sub of activeSubscriptions.values()) {
    stopSubscriptionTransport(sub);
  }
  activeSubscriptions.clear();
  seenByHost.clear();
  latestTimesByHost.clear();
  listenersByHost.clear();
  runtimeDeps = deps ?? DEFAULT_RUNTIME_DEPS;
}

export function useUnreadFileTransferCount(visible: boolean): number {
  const { environments } = useEnvironments();
  const host = environments.find((entry) => entry.connection.phase === "connected");
  const environmentId = host?.environmentId ?? null;
  const prepared = usePreparedConnection(environmentId);
  const connection = useMemo(
    () => resolveMobileFileTransferConnection(Option.getOrNull(prepared)),
    [prepared],
  );
  const hostKey = resolveFileTransferHostKey(environmentId, connection);
  const active = useAppActive();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- joins a reference-counted singleton long-poll per hostKey while visible and foregrounded
  useEffect(() => {
    if (!visible || !active || !connection || !hostKey) return;
    return acquireFileTransferBadgeSubscription(hostKey, connection);
  }, [active, connection, hostKey, visible]);

  return useSyncExternalStore(
    (listener) => subscribeHostBadgeCount(hostKey, listener),
    () => getUnreadFileTransferCountSnapshot(hostKey),
    () => 0,
  );
}

export function useFileTransferBadge(visible: boolean) {
  return useUnreadFileTransferCount(visible) > 0;
}
