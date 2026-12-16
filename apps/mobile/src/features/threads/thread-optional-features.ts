import type { EnvironmentId } from "@t3tools/contracts";
import { useEnvironments } from "../../state/environments";
import {
  isThreadOptionalFeatureEnabled,
  type ThreadOptionalFeature,
} from "./thread-optional-feature-gate";

export type { ThreadOptionalFeature } from "./thread-optional-feature-gate";
export { isThreadOptionalFeatureEnabled } from "./thread-optional-feature-gate";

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
