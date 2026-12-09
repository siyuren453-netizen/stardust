import { useState } from "react";
import { AuthProvidersManageScope } from "@t3tools/contracts";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";

import { environmentPresentations } from "../../state/presentation";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

export function useQuotaRefresh(onSettled?: () => void) {
  const refreshLimitsCommand = useAtomCommand(serverEnvironment.refreshUsageLimits, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  async function refresh(automatic = false) {
    if (refreshing) return;
    setRefreshing(true);
    setFailed(false);
    const presentations = appAtomRegistry.get(
      environmentPresentations.presentationsWithProvidersAtom,
    );
    const results = await Promise.allSettled(
      [...presentations].flatMap(([environmentId, presentation]) =>
        presentation.connection.phase === "connected" &&
        readEnvironmentScope(environmentId, AuthProvidersManageScope)
          ? [
              refreshUsageLimits(
                environmentId,
                () => refreshLimitsCommand({ environmentId, input: {} }),
                automatic,
              ),
            ]
          : [],
      ),
    );
    setFailed(
      results.some((result) => result.status === "rejected" || result.value?._tag === "Failure"),
    );
    setRefreshing(false);
    onSettled?.();
  }

  return { refresh, refreshing, failed };
}
