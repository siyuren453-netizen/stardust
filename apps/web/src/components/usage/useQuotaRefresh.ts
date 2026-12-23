import { useRef, useState } from "react";
import { AuthProvidersManageScope, type EnvironmentId } from "@t3tools/contracts";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";

import { environmentIdsKey } from "../../state/environmentAtomList";
import { environmentPresentations } from "../../state/presentation";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

const QUOTA_REFRESH_TIMEOUT_MS = 25_000;

export function useQuotaRefresh(
  onSettled?: () => void,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
) {
  const refreshLimitsCommand = useAtomCommand(serverEnvironment.refreshUsageLimits, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const selectionKey =
    selectedEnvironmentIds === null ? "*" : environmentIdsKey([...selectedEnvironmentIds].sort());
  const active = useRef<{ key: string } | null>(null);
  const [status, setStatus] = useState({ key: selectionKey, refreshing: false, failed: false });

  async function refresh(automatic = false) {
    if (active.current?.key === selectionKey) return;
    const request = { key: selectionKey };
    active.current = request;
    setStatus({ ...request, refreshing: true, failed: false });
    const presentations = appAtomRegistry.get(
      environmentPresentations.presentationsWithProvidersAtom,
    );
    const refreshes = Promise.allSettled(
      [...presentations].flatMap(([environmentId, presentation]) =>
        (selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId)) &&
        presentation.connection.phase === "connected" &&
        readEnvironmentScope(environmentId, AuthProvidersManageScope)
          ? [
              refreshUsageLimits<AtomCommandResult<unknown, unknown>>(
                environmentId,
                () =>
                  presentation.serverConfig?.environment.capabilities.usageLimitsRefresh === true
                    ? refreshLimitsCommand({ environmentId, input: {} })
                    : refreshProviders({ environmentId, input: {} }),
                automatic,
              ),
            ]
          : [],
      ),
    );
    let timedOut = false;
    let timeout: number | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = window.setTimeout(
        () => reject(new Error("Quota refresh timed out")),
        QUOTA_REFRESH_TIMEOUT_MS,
      );
    });
    let results: PromiseSettledResult<AtomCommandResult<unknown, unknown> | undefined>[];
    try {
      results = await Promise.race([refreshes, timeoutPromise]);
    } catch {
      timedOut = true;
      results = [];
    } finally {
      if (timeout !== undefined) window.clearTimeout(timeout);
    }
    if (active.current !== request) return;
    active.current = null;
    setStatus({
      ...request,
      refreshing: false,
      failed:
        timedOut ||
        results.some((result) => result.status === "rejected" || result.value?._tag === "Failure"),
    });
    onSettled?.();
  }

  return {
    refresh,
    selectionKey,
    refreshing: status.key === selectionKey && status.refreshing,
    failed: status.key === selectionKey && status.failed,
  };
}
