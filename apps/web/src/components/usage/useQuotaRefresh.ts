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
    const results = await Promise.allSettled(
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
    if (active.current !== request) return;
    active.current = null;
    setStatus({
      ...request,
      refreshing: false,
      failed: results.some(
        (result) => result.status === "rejected" || result.value?._tag === "Failure",
      ),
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
