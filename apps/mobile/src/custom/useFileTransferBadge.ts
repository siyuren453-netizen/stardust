import * as Option from "effect/Option";
import { useAtomValue } from "@effect/atom-react";
import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useAppActive } from "../lib/appState";
import { environmentPresentations } from "../state/presentation";
import { environmentSession } from "../state/session";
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

const hostUnreadCount = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const prepared = get(environmentSession.preparedConnectionValueAtom(environmentId));
    const connection = resolveMobileFileTransferConnection(Option.getOrNull(prepared));
    const key = resolveFileTransferHostKey(environmentId, connection);
    if (!connection || !key) return 0;
    get.addFinalizer(acquireFileTransferBadgeSubscription(key, connection));
    get.addFinalizer(
      subscribeHostBadgeCount(key, () => get.setSelf(getUnreadFileTransferCountSnapshot(key))),
    );
    return getUnreadFileTransferCountSnapshot(key);
  }).pipe(Atom.setIdleTTL(0)),
);

export const unreadFileTransferCountAtom = Atom.make((get) => {
  let total = 0;
  for (const [id, entry] of get(environmentPresentations.presentationsAtom)) {
    if (!isPhoneLocalEnvironmentId(id) && entry.connection.phase === "connected")
      total += get(hostUnreadCount(id));
  }
  return total;
}).pipe(Atom.setIdleTTL(0));

const inactiveCount = Atom.make(0);

export function useUnreadFileTransferCount(visible: boolean): number {
  const active = useAppActive();
  return useAtomValue(visible && active ? unreadFileTransferCountAtom : inactiveCount);
}

export function useFileTransferBadge(visible: boolean) {
  return useUnreadFileTransferCount(visible) > 0;
}
