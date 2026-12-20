import * as Option from "effect/Option";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { useAppActive } from "../lib/appState";
import { resolveToolHost } from "../lib/tool-host";
import { useEnvironments } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import { resolveMobileCustomApiConnection } from "./customApiClient";
import { getMailButlerStatus } from "./mailButlerClient";
import type { EnvironmentId } from "@t3tools/contracts";

const listeners = new Set<() => void>();
const REFRESH_INTERVAL_MS = 30_000;
let unreadCount = 0;
let revision = 0;
let lastRefresh: { readonly host: EnvironmentId; readonly at: number } | null = null;

export function publishMailButlerUnread(count: number): void {
  revision += 1;
  const next = Math.max(0, Math.floor(count));
  if (next === unreadCount) return;
  unreadCount = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => unreadCount;
const zero = () => 0;

export function useMailButlerUnreadCount(enabled: boolean): number {
  const active = useAppActive();
  const { environments } = useEnvironments();
  const { selected } = resolveToolHost(
    environments.filter((host) => host.connection.phase === "connected"),
    null,
  );
  const host = enabled ? (selected?.environmentId ?? null) : null;
  const prepared = Option.getOrNull(usePreparedConnection(host));
  const connection = useMemo(() => resolveMobileCustomApiConnection(prepared), [prepared]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared badge in sync with the host on connection and app foregrounding
  useEffect(() => {
    if (!enabled || !active) return;
    if (!host || !connection) {
      lastRefresh = null;
      publishMailButlerUnread(0);
      return;
    }
    const now = Date.now();
    if (lastRefresh?.host === host && now - lastRefresh.at < REFRESH_INTERVAL_MS) return;
    const refresh = { host, at: now };
    lastRefresh = refresh;
    const startedAtRevision = revision;
    const complete = (count: number) => {
      // An action or a newer refresh can finish before this request.
      if (lastRefresh === refresh && revision === startedAtRevision) publishMailButlerUnread(count);
    };
    void getMailButlerStatus(connection).then(
      (status) => complete(status.installed ? status.totalUnread : 0),
      () => complete(0),
    );
  }, [active, connection, enabled, host]);

  return useSyncExternalStore(subscribe, enabled && connection ? snapshot : zero, zero);
}
