import * as Option from "effect/Option";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { useAppActive } from "../lib/appState";
import { useEnvironments } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import type { CustomServerConnection } from "./customHttp";
import {
  subscribeTransferList,
  resolveMobileFileTransferConnection,
  type FileTransferItem,
} from "./fileTransfer";
import { resolveFileTransferHostKey } from "./fileTransferManager";
const seenByHost = new Map<string, number>();
const latestTimesByHost = new Map<string, readonly number[]>();
const listenersByHost = new Map<string, Set<() => void>>();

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

export function acquireFileTransferBadgeSubscription(
  hostKey: string,
  connection: CustomServerConnection,
) {
  return subscribeTransferList(connection, (list) => {
    if (!list.ok) return;
    if (!seenByHost.has(hostKey)) seenByHost.set(hostKey, newestItemTime(list.items));
    latestTimesByHost.set(
      hostKey,
      list.items.map((item) => Date.parse(item.createdAt) || 0),
    );
    emitHostBadgeChange(hostKey);
  });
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shared file list while visible and foregrounded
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
