import { isPhoneLocalEnvironmentId, preferredMac, type EnvironmentId } from "@t3tools/contracts";

import { buildMobileMachineContext } from "../../lib/machineLabels";
import type { homeListFilterEnvironments } from "./home-list-filter-menu";

export type HomeDeviceEnvironment = ReturnType<typeof homeListFilterEnvironments>[number];

export function disconnectedHomeComputer(enabled: readonly HomeDeviceEnvironment[]) {
  const computers = enabled.filter((env) => !isPhoneLocalEnvironmentId(env.environmentId));
  if (computers.some((env) => env.connectionState === "connected")) return null;
  return preferredMac(computers) ? "Mac" : computers[0]?.label || null;
}

export function buildHomeListMachineContext(input: {
  readonly environments: readonly HomeDeviceEnvironment[];
  readonly pairedEnvironments: readonly HomeDeviceEnvironment[];
  readonly threads: readonly { readonly environmentId: EnvironmentId }[];
  readonly pendingTasks: readonly { readonly environmentId: EnvironmentId }[];
}) {
  const byId = new Map(input.pairedEnvironments.map((env) => [env.environmentId, env]));
  for (const env of input.environments) {
    const paired = byId.get(env.environmentId);
    byId.set(env.environmentId, {
      ...env,
      label: env.label.trim() ? env.label : (paired?.label ?? env.label),
    });
  }
  return buildMobileMachineContext(
    [...byId.values()].map((env) => ({
      environmentId: env.environmentId,
      label: env.label,
      connection: { phase: env.connectionState },
    })),
    [...input.threads, ...input.pendingTasks].map((row) => row.environmentId),
  );
}
