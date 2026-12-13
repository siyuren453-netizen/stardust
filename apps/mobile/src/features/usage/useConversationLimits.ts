import { useAtomMount } from "@effect/atom-react";
import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import { useAppActive } from "../../lib/appState";
import { limitsAutoRefreshSetAtom } from "./usageLimitsRefresh";

export function useConversationLimits(environmentId: EnvironmentId | undefined, enabled: boolean) {
  const active = useAppActive();
  useAtomMount(
    limitsAutoRefreshSetAtom(
      active && enabled && environmentId && !isPhoneLocalEnvironmentId(environmentId)
        ? environmentId
        : "",
    ),
  );
}
