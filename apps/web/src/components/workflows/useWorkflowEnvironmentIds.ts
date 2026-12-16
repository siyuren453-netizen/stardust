import type { EnvironmentId } from "@t3tools/contracts";

import { useOptionalFeatureEnvironmentIds } from "../optionalFeatures";

/** The connected environments whose server has workflows turned on in Labs. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useOptionalFeatureEnvironmentIds("workflows");
}
