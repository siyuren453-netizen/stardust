import type { EnvironmentId } from "@t3tools/contracts";

import { useServerConfigs } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";

export type OptionalFeature = "pullRequests" | "issues" | "scheduledTasks" | "workflows";

export const CORE_ENTRY_IDS = [
  "threads",
  "new-thread",
  "assistant",
  "transfer",
  "quota",
  "guard",
  "settings",
  "connections",
] as const;

export const OPTIONAL_ENTRY_IDS = [
  "pull-requests",
  "issues",
  "scheduled-tasks",
  "workflows",
] as const;

export function useOptionalFeatureEnvironmentIds(
  feature: OptionalFeature,
): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  const key = (
    {
      pullRequests: "pullRequestsEnabled",
      issues: "issuesEnabled",
      scheduledTasks: "scheduledTasksEnabled",
      workflows: "workflowsEnabled",
    } as const
  )[feature];
  return connectedIds.filter((id) => configs.get(id)?.settings[key] === true);
}

export function useOptionalFeatureEnabled(feature: OptionalFeature): boolean {
  return useOptionalFeatureEnvironmentIds(feature).length > 0;
}
