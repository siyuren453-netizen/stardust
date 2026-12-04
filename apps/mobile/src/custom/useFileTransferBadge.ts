import * as Option from "effect/Option";
import { useEffect, useMemo, useState } from "react";

import { useAppActive } from "../lib/appState";
import { useEnvironments } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import {
  listMobileFileTransferItems,
  resolveMobileFileTransferConnection,
  waitForMobileFileTransferChange,
  type FileTransferItem,
} from "./fileTransfer";
import { resolveFileTransferHostKey } from "./fileTransferManager";

const seenByHost = new Map<string, number>();

function newestItemTime(items: readonly FileTransferItem[]): number {
  return items.reduce((latest, item) => Math.max(latest, Date.parse(item.createdAt) || 0), 0);
}

export function markFileTransferItemsSeen(hostKey: string, items: readonly FileTransferItem[]) {
  seenByHost.set(hostKey, Math.max(seenByHost.get(hostKey) ?? 0, newestItemTime(items)));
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
  const [latest, setLatest] = useState<{ hostKey: string; times: readonly number[] } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the connected host's inbox only while its Home is visible
  useEffect(() => {
    if (!visible || !active || !connection || !hostKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    const followInbox = async () => {
      let version: number | null = null;
      while (!signal.aborted) {
        if (version === null) {
          const list = await listMobileFileTransferItems({ connection, signal });
          if (signal.aborted || !list.ok) return;
          version = list.version;
          const timestamp = newestItemTime(list.items);
          if (!seenByHost.has(hostKey)) seenByHost.set(hostKey, timestamp);
          setLatest({ hostKey, times: list.items.map((item) => Date.parse(item.createdAt)) });
        }
        const update = await waitForMobileFileTransferChange({
          connection,
          sinceVersion: version,
          signal,
        });
        if (!update.ok) return;
        if (update.changed || update.version !== version) version = null;
      }
    };
    void followInbox();
    return () => controller.abort();
  }, [active, connection, hostKey, visible]);

  if (!hostKey || latest?.hostKey !== hostKey) return 0;
  const seen = seenByHost.get(hostKey) ?? 0;
  return latest.times.filter((time) => time > seen).length;
}
export function useFileTransferBadge(visible: boolean) {
  return useUnreadFileTransferCount(visible) > 0;
}
