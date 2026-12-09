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

export function resolveLocalMachineLabel(resolve: MessageResolver): string {
  return resolve(msg("Local", { $context: "machine location" }));
}

export function resolveRemoteMachineFallbackLabel(resolve: MessageResolver): string {
  return resolve(msg("Remote", { $context: "machine location" }));
}

/**
 * Resolves the primary ("local") computer environment and whether multi-machine labels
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

/**
 * Formats a single environment's machine label when multi-machine labels are active:
 * returns "Local" for the primary computer, or the remote machine name otherwise.
 */
export function resolveSingleMachineLabel(
  input: {
    readonly environmentId: EnvironmentId;
    readonly environmentLabel?: string | null | undefined;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  if (!input.context.showMachineLabels) return null;
  if (
    input.context.primaryEnvironmentId !== null &&
    input.environmentId === input.context.primaryEnvironmentId
  ) {
    return resolveLocalMachineLabel(resolve);
  }
  return (
    normalizeMachineLabel(input.environmentLabel) ??
    input.context.environmentLabelById.get(input.environmentId) ??
    resolveRemoteMachineFallbackLabel(resolve)
  );
}

/**
 * Formats a trailing machine badge for a thread row:
 * returns null when only one computer is connected or when the thread belongs to the primary computer.
 */
export function resolveRemoteThreadMachineLabel(
  input: {
    readonly environmentId: EnvironmentId;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  if (!input.context.showMachineLabels) return null;
  if (
    input.context.primaryEnvironmentId !== null &&
    input.environmentId === input.context.primaryEnvironmentId
  ) {
    return null;
  }
  return (
    input.context.environmentLabelById.get(input.environmentId) ??
    resolveRemoteMachineFallbackLabel(resolve)
  );
}

/**
 * Mirrors desktop `resolveProjectMachineLabel` for a project group spanning one or more environments.
 * Returns null when only one computer is connected.
 */
export function resolveProjectGroupMachineLabel(
  input: {
    readonly environmentIds: ReadonlyArray<EnvironmentId>;
    readonly context: MobileMachineContext;
  },
  resolve: MessageResolver,
): string | null {
  if (!input.context.showMachineLabels) return null;
  if (input.environmentIds.length === 0) return null;

  const localLabel = resolveLocalMachineLabel(resolve);
  const remoteFallback = resolveRemoteMachineFallbackLabel(resolve);

  let hasLocal = false;
  const remoteLabels: string[] = [];
  const seenRemoteIds = new Set<EnvironmentId>();

  for (const environmentId of input.environmentIds) {
    if (
      input.context.primaryEnvironmentId !== null &&
      environmentId === input.context.primaryEnvironmentId
    ) {
      hasLocal = true;
      continue;
    }
    if (seenRemoteIds.has(environmentId)) continue;
    seenRemoteIds.add(environmentId);
    const label = input.context.environmentLabelById.get(environmentId) ?? remoteFallback;
    if (!remoteLabels.includes(label)) {
      remoteLabels.push(label);
    }
  }

  if (hasLocal && remoteLabels.length === 0) {
    return localLabel;
  }
  if (!hasLocal && remoteLabels.length === 1) {
    return remoteLabels[0]!;
  }
  if (hasLocal && remoteLabels.length === 1) {
    return resolve(msg("Local + {machine}", { machine: remoteLabels[0]! }));
  }
  if (hasLocal && remoteLabels.length > 1) {
    return resolve(msg("Local +{count}", { count: remoteLabels.length }));
  }
  if (remoteLabels.length === 2) {
    const [first, second] = remoteLabels as [string, string];
    return resolve(msg("{first} + {second}", { first, second }));
  }
  if (remoteLabels.length > 2) {
    const first = remoteLabels[0]!;
    return resolve(msg("{first} +{count}", { first, count: remoteLabels.length - 1 }));
  }
  return localLabel;
}
