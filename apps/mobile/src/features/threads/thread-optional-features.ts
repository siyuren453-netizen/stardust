import type { EnvironmentId } from "@t3tools/contracts";
import { useEnvironments } from "../../state/environments";

export type ThreadOptionalFeature = "pullRequestsEnabled" | "issuesEnabled";

export function useThreadOptionalFeature(
  environmentId: EnvironmentId | string | null | undefined,
  feature: ThreadOptionalFeature,
): boolean {
  const { environments } = useEnvironments();
  const environment =
    environmentId == null
      ? undefined
      : environments.find((item) => item.environmentId === String(environmentId));
  return isThreadOptionalFeatureEnabled(
    environment?.connection.phase === "connected",
    environment?.serverConfig?.settings,
    feature,
  );
}

export function isThreadOptionalFeatureEnabled(
  connected: boolean,
  settings:
    | { readonly pullRequestsEnabled?: boolean; readonly issuesEnabled?: boolean }
    | undefined,
  feature: ThreadOptionalFeature,
): boolean {
  return connected && settings?.[feature] === true;
}
