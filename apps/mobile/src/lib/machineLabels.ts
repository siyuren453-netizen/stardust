import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

export interface MachineEnvironmentLike {
  readonly environmentId: EnvironmentId;
  readonly label?: string | null | undefined;
  readonly relayManaged?: boolean | undefined;
  readonly connection?: { readonly phase?: string | undefined } | undefined;
  readonly entry?: { readonly enabled?: boolean | undefined } | undefined;
}

export interface MobileMachineContext {
  readonly computerEnvironments: ReadonlyArray<MachineEnvironmentLike>;
  readonly connectedComputerEnvironments: ReadonlyArray<MachineEnvironmentLike>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly showMachineLabels: boolean;
}

function normalizeMachineLabel(label: string | null | undefined): string | null {
  const trimmed = label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function resolveRemoteMachineFallbackLabel(resolve: MessageResolver): string {
  return resolve(msg("Remote", { $context: "machine location" }));
}

/**
 * Resolves the primary computer environment and whether multi-machine labels
 * should be displayed. Excludes the on-device `phone-local` runtime from computer counts.
 */
export function buildMobileMachineContext(
  environments: ReadonlyArray<MachineEnvironmentLike>,
  extraEnvironmentIds?: ReadonlyArray<EnvironmentId>,
): MobileMachineContext {
  const computerEnvironments = environments.filter(
    (env) => !isPhoneLocalEnvironmentId(env.environmentId),
  );
  const connectedComputerEnvironments = computerEnvironments.filter(
    (env) => env.connection?.phase === "connected",
  );
  const enabledComputerEnvironments = computerEnvironments.filter(
    (env) => env.entry?.enabled !== false,
  );

  const primaryCandidates =
    connectedComputerEnvironments.length > 0
      ? connectedComputerEnvironments
      : enabledComputerEnvironments.length > 0
        ? enabledComputerEnvironments
        : computerEnvironments;
  const primaryEnv =
    primaryCandidates.find((env) => env.relayManaged !== true) ?? primaryCandidates[0] ?? null;

  const environmentLabelById = new Map<EnvironmentId, string>();
  for (const env of environments) {
    const normalized = normalizeMachineLabel(env.label);
    if (normalized) {
      environmentLabelById.set(env.environmentId, normalized);
    }
  }

  const distinctComputerIds = new Set<EnvironmentId>();
  for (const env of connectedComputerEnvironments) {
    distinctComputerIds.add(env.environmentId);
  }
  if (extraEnvironmentIds) {
    for (const id of extraEnvironmentIds) {
      if (!isPhoneLocalEnvironmentId(id)) {
        distinctComputerIds.add(id);
      }
    }
  }

  const showMachineLabels =
    connectedComputerEnvironments.length >= 2 || distinctComputerIds.size >= 2;

  return {
    computerEnvironments,
    connectedComputerEnvironments,
    primaryEnvironmentId: primaryEnv?.environmentId ?? null,
    environmentLabelById,
    showMachineLabels,
  };
}

/** Shows the environment's name when multi-machine labels are active. */
export function resolveSingleMachineLabel(
  input: {
    readonly environmentId: EnvironmentId;
    readonly environmentLabel?: string | null | undefined;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  if (!input.context.showMachineLabels) return null;
  return (
    normalizeMachineLabel(input.environmentLabel) ??
    input.context.environmentLabelById.get(input.environmentId) ??
    (isPhoneLocalEnvironmentId(input.environmentId)
      ? resolve(msg("Phone Local"))
      : resolveRemoteMachineFallbackLabel(resolve))
  );
}

/** Hides the primary computer's badge on a thread row to keep the list compact. */
export function resolveRemoteThreadMachineLabel(
  input: {
    readonly environmentId: EnvironmentId;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  if (input.environmentId === input.context.primaryEnvironmentId) return null;
  return resolveSingleMachineLabel(input, resolve);
}

/** Shows the primary computer first in a project group that spans multiple environments. */
export function resolveProjectGroupMachineLabel(
  input: {
    readonly environmentIds: ReadonlyArray<EnvironmentId>;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  const { context, environmentIds } = input;
  if (!context.showMachineLabels || environmentIds.length === 0) return null;

  const orderedIds = new Set<EnvironmentId>();
  const primary = context.primaryEnvironmentId;
  if (primary !== null && environmentIds.includes(primary)) orderedIds.add(primary);
  for (const environmentId of environmentIds) orderedIds.add(environmentId);

  const labels = new Set<string>();
  for (const environmentId of orderedIds) {
    const label = resolveSingleMachineLabel({ environmentId, context }, resolve);
    if (label !== null) labels.add(label);
  }
  const [first, second] = labels;
  if (first === undefined || second === undefined) return first ?? null;
  if (labels.size === 2) return resolve(msg("{first} + {second}", { first, second }));
  return resolve(msg("{first} +{count}", { first, count: labels.size - 1 }));
}
