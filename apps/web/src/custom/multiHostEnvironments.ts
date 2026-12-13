import { resolveEnvironmentMachineKind, type AuthEnvironmentScope, type EnvironmentId } from "@t3tools/contracts";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../state/environments";
import { useEnvironmentsWithScope } from "../state/session";

export interface MultiHostEnvironmentTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isPrimary: boolean;
  readonly connected: boolean;
  readonly presentation: EnvironmentPresentation | null;
}

export interface MultiHostEnvironmentsResult {
  readonly targets: readonly MultiHostEnvironmentTarget[];
  readonly allTargets: readonly MultiHostEnvironmentTarget[];
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly isMultiHost: boolean;
  readonly labelById: ReadonlyMap<EnvironmentId, string>;
}

export function useMultiHostEnvironments(): MultiHostEnvironmentsResult {
  const envSnapshot = useEnvironments();
  const environments = Array.isArray(envSnapshot?.environments) ? envSnapshot.environments : [];
  const presentationById =
    envSnapshot?.presentationById instanceof Map ? envSnapshot.presentationById : new Map();
  const connectedIds = useConnectedEnvironmentIds();
  const storedPrimaryEnvironmentId = usePrimaryEnvironmentId();

  const connectedSet = new Set<EnvironmentId>(connectedIds);
  const preferredMac =
    environments.find((environment) => {
      const machine = resolveEnvironmentMachineKind(environment.serverConfig);
      return (machine === "mac-mini" || machine === "mac-studio") && connectedSet.has(environment.environmentId);
    })?.environmentId ??
    environments.find((environment) => {
      const machine = resolveEnvironmentMachineKind(environment.serverConfig);
      return machine === "mac-mini" || machine === "mac-studio";
    })?.environmentId ??
    null;
  const primaryEnvironmentId = preferredMac ?? storedPrimaryEnvironmentId;
  const labelById = new Map<EnvironmentId, string>();
  const envById = new Map<EnvironmentId, EnvironmentPresentation>();

  for (const env of environments) {
    envById.set(env.environmentId, env);
    labelById.set(env.environmentId, env.label || env.environmentId);
  }

  const orderedConnectedIds: EnvironmentId[] = [];
  const seenConnected = new Set<EnvironmentId>();
  const addConnected = (id: EnvironmentId) => {
    if (seenConnected.has(id)) return;
    seenConnected.add(id);
    orderedConnectedIds.push(id);
    if (!labelById.has(id)) {
      const presentation = presentationById.get(id);
      labelById.set(id, presentation?.entry.target.label || id);
    }
  };

  if (primaryEnvironmentId && (connectedSet.size === 0 || connectedSet.has(primaryEnvironmentId))) {
    addConnected(primaryEnvironmentId);
  }
  for (const id of connectedIds) {
    addConnected(id);
  }
  if (orderedConnectedIds.length === 0 && primaryEnvironmentId) {
    addConnected(primaryEnvironmentId);
  }

  const targets: MultiHostEnvironmentTarget[] = orderedConnectedIds.map((environmentId) => ({
    environmentId,
    label: labelById.get(environmentId) ?? environmentId,
    isPrimary: environmentId === primaryEnvironmentId,
    connected: connectedSet.size === 0 || connectedSet.has(environmentId),
    presentation: envById.get(environmentId) ?? null,
  }));

  const allIds: EnvironmentId[] = [];
  const seenAll = new Set<EnvironmentId>();
  for (const target of targets) {
    seenAll.add(target.environmentId);
    allIds.push(target.environmentId);
  }
  for (const env of environments) {
    if (seenAll.has(env.environmentId)) continue;
    seenAll.add(env.environmentId);
    allIds.push(env.environmentId);
  }

  const allTargets: MultiHostEnvironmentTarget[] = allIds.map((environmentId) => ({
    environmentId,
    label: labelById.get(environmentId) ?? environmentId,
    isPrimary: environmentId === primaryEnvironmentId,
    connected:
      connectedSet.size === 0
        ? environmentId === primaryEnvironmentId
        : connectedSet.has(environmentId),
    presentation: envById.get(environmentId) ?? null,
  }));

  return {
    targets,
    allTargets,
    primaryEnvironmentId,
    isMultiHost: targets.length > 1 || allTargets.length > 1,
    labelById,
  };
}

export function useScopedMultiHostTargets(
  targets: readonly MultiHostEnvironmentTarget[],
  scope: AuthEnvironmentScope,
): {
  readonly allowedTargets: readonly MultiHostEnvironmentTarget[];
  readonly allowedIds: ReadonlySet<EnvironmentId>;
} {
  const allowedIds = useEnvironmentsWithScope(targets, scope);
  const allowedTargets = targets.filter((target) => allowedIds.has(target.environmentId));
  return { allowedTargets, allowedIds };
}
