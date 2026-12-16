import type { ServerSettings } from "@t3tools/contracts";

type FeatureSettings = Pick<
  ServerSettings,
  "pullRequestsEnabled" | "issuesEnabled" | "scheduledTasksEnabled" | "workflowsEnabled"
>;

export function connectedFeatures(
  environments: Iterable<{
    readonly connection: { readonly phase: string };
    readonly serverConfig?: { readonly settings?: Partial<FeatureSettings> } | null;
  }>,
) {
  const features = {
    pullRequestsEnabled: false,
    issuesEnabled: false,
    scheduledTasksEnabled: false,
    workflowsEnabled: false,
  };
  for (const environment of environments) {
    if (environment.connection.phase !== "connected") continue;
    const settings = environment.serverConfig?.settings;
    features.pullRequestsEnabled ||= settings?.pullRequestsEnabled === true;
    features.issuesEnabled ||= settings?.issuesEnabled === true;
    features.scheduledTasksEnabled ||= settings?.scheduledTasksEnabled === true;
    features.workflowsEnabled ||= settings?.workflowsEnabled === true;
  }
  return features;
}

export type ConnectedFeatures = ReturnType<typeof connectedFeatures>;
