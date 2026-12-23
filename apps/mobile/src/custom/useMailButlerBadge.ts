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
const badges = new Map<EnvironmentId, { count: number }>();
const refreshes = new Map<EnvironmentId, { subscribers: number; stop: () => void }>();

export function publishMailButlerUnread(host: EnvironmentId, count: number): void {
  badges.set(host, { count: Math.max(0, Math.floor(count)) });
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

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
    if (!active || !host || !connection) return;
    let polling = refreshes.get(host);
    if (!polling) {
      const controller = new AbortController();
      const refresh = () => {
        const previous = badges.get(host);
        void getMailButlerStatus(connection, controller.signal).then(
          (status) => {
            if (!controller.signal.aborted && badges.get(host) === previous) {
              publishMailButlerUnread(host, status.installed ? status.totalUnread : 0);
            }
          },
          // A failed poll leaves the last known badge until the next successful refresh.
          () => undefined,
        );
      };
      refresh();
      const interval = setInterval(refresh, 60_000);
      polling = {
        subscribers: 0,
        stop: () => {
          clearInterval(interval);
          controller.abort();
        },
      };
      refreshes.set(host, polling);
    }
    const current = polling;
    current.subscribers++;
    return () => {
      if (--current.subscribers === 0) {
        current.stop();
        refreshes.delete(host);
      }
    };
  }, [active, connection, host]);

  return useSyncExternalStore(
    subscribe,
    () => (host && connection ? (badges.get(host)?.count ?? 0) : 0),
    zero,
  );
}
