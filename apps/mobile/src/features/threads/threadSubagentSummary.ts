import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
  type ThreadStructure,
} from "@t3tools/client-runtime/state/models";
import {
  NodeId,
  ProviderDriverKind,
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { m } from "../../i18n/messages";
import { scopedThreadKey } from "../../lib/scopedEntities";

export interface ThreadSubagentSummary {
  readonly total: number;
  readonly running: number;
}

export interface MergedThreadSubagents {
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly totalCount: number;
  readonly liveCount: number;
  readonly depthBySubagentId: ReadonlyMap<string, number>;
  readonly parentSubagentIdBySubagentId: ReadonlyMap<string, string>;
  readonly boostSubagentIds: ReadonlySet<string>;
  readonly hasBoost: boolean;
}

const BOOST_SUBAGENT_TEXT_RE = /(?:^|[\s([{\-_/])\/?boost\b/i;

export function isBoostThreadSubagent(input: {
  readonly origin?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly prompt?: string | null | undefined;
}): boolean {
  const originLower = input.origin?.trim().toLowerCase() ?? "";
  if (originLower.includes("boost") || originLower.includes("workflow")) return true;
  if (input.title && BOOST_SUBAGENT_TEXT_RE.test(input.title.trim())) return true;
  if (input.prompt && BOOST_SUBAGENT_TEXT_RE.test(input.prompt.trim())) return true;
  return false;
}

export function resolveParentThreadKey(thread: EnvironmentThreadShell): string | null {
  if (thread.delegatedFrom != null) {
    return scopedThreadKey(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId);
  }
  const lineage = thread.lineage;
  if (lineage.parentThreadId !== null && lineage.relationshipToParent === "subagent") {
    return scopedThreadKey(thread.environmentId, lineage.parentThreadId);
  }
  return null;
}

export function isThreadSubagentActive(thread: EnvironmentThreadShell): boolean {
  return (
    threadRuntimeIsActive(thread.runtime) ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)
  );
}

export function buildThreadSubagentSummaryByParentKey(
  threads: readonly EnvironmentThreadShell[],
): ReadonlyMap<string, ThreadSubagentSummary> {
  const counts = new Map<string, { total: number; running: number }>();
  const parentByKey = new Map<string, string>();
  const activeShells: EnvironmentThreadShell[] = [];

  for (const thread of threads) {
    if (thread.archivedAt !== null && thread.archivedAt !== undefined) continue;
    const parentKey = resolveParentThreadKey(thread);
    if (!parentKey) continue;
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (parentKey !== key) {
      parentByKey.set(key, parentKey);
    }
    activeShells.push(thread);
  }

  for (const thread of activeShells) {
    const startKey = scopedThreadKey(thread.environmentId, thread.id);
    const active = isThreadSubagentActive(thread);
    const visited = new Set<string>([startKey]);
    let ancestorKey = parentByKey.get(startKey);
    let hops = 0;
    while (ancestorKey !== undefined && !visited.has(ancestorKey) && hops < 8) {
      visited.add(ancestorKey);
      hops += 1;
      const current = counts.get(ancestorKey) ?? { total: 0, running: 0 };
      current.total += 1;
      if (active) {
        current.running += 1;
      }
      counts.set(ancestorKey, current);
      ancestorKey = parentByKey.get(ancestorKey);
    }
  }
  return counts;
}

function parseDateTimeOrNull(iso: string | null | undefined): DateTime.Utc | null {
  if (!iso) return null;
  return Option.getOrNull(DateTime.make(iso));
}

function resolveChildThreadSubagentStatus(
  thread: EnvironmentThreadShell,
): OrchestrationV2Subagent["status"] {
  if (isThreadSubagentActive(thread)) return "running";
  const terminalStatus = thread.latestRun?.status ?? thread.runtime?.status;
  switch (terminalStatus) {
    case "failed":
    case "cancelled":
    case "interrupted":
      return terminalStatus;
    default:
      return "completed";
  }
}

/** Merges all non-rolled-back turn subagents with direct and nested L2+ delegated/subagent child threads of `target`. */
export function mergeThreadAllSubagents(input: {
  readonly target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly projection: Pick<ThreadStructure, "runs" | "subagents"> | null | undefined;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly providersByEnvironment?: ReadonlyMap<
    EnvironmentId,
    ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>
  >;
  readonly environmentLabels?: ReadonlyMap<EnvironmentId, string>;
}): MergedThreadSubagents {
  const targetKey = scopedThreadKey(input.target.environmentId, input.target.threadId);
  const rolledBackRunIds = new Set(
    (input.projection?.runs ?? [])
      .filter((run) => run.status === "rolled_back")
      .map((run) => run.id),
  );
  const directSubagents = (input.projection?.subagents ?? []).filter(
    (subagent) => subagent.runId === null || !rolledBackRunIds.has(subagent.runId),
  );

  const subagentChildKey = (subagent: OrchestrationV2Subagent): string | null => {
    if (subagent.remoteChild !== undefined) {
      return scopedThreadKey(subagent.remoteChild.environmentId, subagent.remoteChild.threadId);
    }
    if (subagent.childThreadId !== null) {
      return scopedThreadKey(input.target.environmentId, subagent.childThreadId);
    }
    return null;
  };

  const representedChildKeys = new Set<string>([targetKey]);
  for (const subagent of directSubagents) {
    const childKey = subagentChildKey(subagent);
    if (childKey !== null) {
      representedChildKeys.add(childKey);
    }
  }

  const childrenByParentKey = new Map<string, EnvironmentThreadShell[]>();
  const sameRootOrphans: EnvironmentThreadShell[] = [];
  for (const shell of input.threads) {
    if (shell.archivedAt !== null && shell.archivedAt !== undefined) continue;
    const parentKey = resolveParentThreadKey(shell);
    if (parentKey !== null) {
      const bucket = childrenByParentKey.get(parentKey);
      if (bucket) bucket.push(shell);
      else childrenByParentKey.set(parentKey, [shell]);
    }
    if (
      shell.environmentId === input.target.environmentId &&
      shell.lineage.rootThreadId === input.target.threadId &&
      shell.lineage.relationshipToParent === "subagent" &&
      shell.id !== input.target.threadId
    ) {
      sameRootOrphans.push(shell);
    }
  }

  const buildShellSubagent = (
    shell: EnvironmentThreadShell,
    parentNodeId: NodeId,
  ): OrchestrationV2Subagent => {
    const matchedProvider = input.providersByEnvironment
      ?.get(shell.environmentId)
      ?.find((provider) => provider.instanceId === shell.modelSelection.instanceId);
    const driver = matchedProvider?.driver ?? ProviderDriverKind.make("codex");
    const status = resolveChildThreadSubagentStatus(shell);
    const isRemote = shell.environmentId !== input.target.environmentId;
    const startedAt =
      parseDateTimeOrNull(shell.runtime?.activityStartedAt) ?? parseDateTimeOrNull(shell.createdAt);
    const updatedAt =
      parseDateTimeOrNull(shell.updatedAt) ?? startedAt ?? DateTime.makeUnsafe(Date.now());
    const completedAt = isOrchestrationV2WorkActive(status)
      ? null
      : (parseDateTimeOrNull(shell.latestRun?.completedAt) ?? updatedAt);

    return {
      id: NodeId.make(`thread-child:${shell.environmentId}:${shell.id}`),
      threadId: input.target.threadId,
      runId: null,
      parentNodeId,
      origin: "app_owned",
      createdBy: "agent",
      driver,
      providerInstanceId: shell.modelSelection.instanceId,
      providerThreadId: shell.activeProviderThreadId,
      childThreadId: shell.id,
      ...(isRemote
        ? {
            remoteChild: {
              environmentId: shell.environmentId,
              threadId: shell.id,
              label:
                input.environmentLabels?.get(shell.environmentId) ??
                shell.linkOrigin?.label ??
                String(shell.environmentId),
              title: displayThreadTitle(shell.title, m),
            },
          }
        : {}),
      nativeTaskRef: null,
      prompt: "",
      title: displayThreadTitle(shell.title, m),
      model: shell.modelSelection.model,
      modelSelection: shell.modelSelection,
      status,
      result: shell.runtime?.lastError ?? null,
      startedAt,
      completedAt,
      updatedAt,
    };
  };

  const compareSubagents = (left: OrchestrationV2Subagent, right: OrchestrationV2Subagent) => {
    const leftActive = isOrchestrationV2WorkActive(left.status) ? 0 : 1;
    const rightActive = isOrchestrationV2WorkActive(right.status) ? 0 : 1;
    if (leftActive !== rightActive) return leftActive - rightActive;
    const updatedDiff =
      DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    return left.id.localeCompare(right.id);
  };

  const directChildThreads: OrchestrationV2Subagent[] = [];
  for (const shell of childrenByParentKey.get(targetKey) ?? []) {
    const childKey = scopedThreadKey(shell.environmentId, shell.id);
    if (representedChildKeys.has(childKey)) continue;
    representedChildKeys.add(childKey);
    directChildThreads.push(
      buildShellSubagent(shell, NodeId.make(`thread:${input.target.threadId}`)),
    );
  }

  const rootLevelSubagents = [...directSubagents, ...directChildThreads].sort(compareSubagents);

  const subagents: OrchestrationV2Subagent[] = [];
  const depthBySubagentId = new Map<string, number>();
  const parentSubagentIdBySubagentId = new Map<string, string>();
  const boostSubagentIds = new Set<string>();

  const walkNestedDescendants = (
    parentKey: string,
    parentSubagentId: NodeId,
    depth: number,
    inheritedBoost: boolean,
  ) => {
    if (depth > 8) return;
    const rawChildren = childrenByParentKey.get(parentKey);
    if (!rawChildren || rawChildren.length === 0) return;
    const converted: Array<{
      readonly childKey: string;
      readonly subagent: OrchestrationV2Subagent;
    }> = [];
    for (const shell of rawChildren) {
      const childKey = scopedThreadKey(shell.environmentId, shell.id);
      if (representedChildKeys.has(childKey)) continue;
      representedChildKeys.add(childKey);
      converted.push({
        childKey,
        subagent: buildShellSubagent(shell, parentSubagentId),
      });
    }
    converted.sort((left, right) => compareSubagents(left.subagent, right.subagent));
    for (const item of converted) {
      const childBoost = inheritedBoost || isBoostThreadSubagent(item.subagent);
      subagents.push(item.subagent);
      depthBySubagentId.set(item.subagent.id, depth);
      parentSubagentIdBySubagentId.set(item.subagent.id, parentSubagentId);
      if (childBoost) boostSubagentIds.add(item.subagent.id);
      walkNestedDescendants(item.childKey, item.subagent.id, depth + 1, childBoost);
    }
  };

  for (const rootSubagent of rootLevelSubagents) {
    const isBoost = isBoostThreadSubagent(rootSubagent);
    subagents.push(rootSubagent);
    depthBySubagentId.set(rootSubagent.id, 1);
    if (isBoost) boostSubagentIds.add(rootSubagent.id);
    const childKey = subagentChildKey(rootSubagent);
    if (childKey !== null) {
      walkNestedDescendants(childKey, rootSubagent.id, 2, isBoost);
    }
  }

  // Catch L2+ subagent shells sharing rootThreadId whose intermediate parent shell isn't loaded yet.
  const orphanSubagents: Array<{
    readonly childKey: string;
    readonly subagent: OrchestrationV2Subagent;
  }> = [];
  for (const shell of sameRootOrphans) {
    const childKey = scopedThreadKey(shell.environmentId, shell.id);
    if (representedChildKeys.has(childKey)) continue;
    representedChildKeys.add(childKey);
    orphanSubagents.push({
      childKey,
      subagent: buildShellSubagent(shell, NodeId.make(`thread:${input.target.threadId}`)),
    });
  }
  orphanSubagents.sort((left, right) => compareSubagents(left.subagent, right.subagent));
  for (const orphan of orphanSubagents) {
    const isBoost = isBoostThreadSubagent(orphan.subagent);
    subagents.push(orphan.subagent);
    depthBySubagentId.set(orphan.subagent.id, 2);
    if (isBoost) boostSubagentIds.add(orphan.subagent.id);
    walkNestedDescendants(orphan.childKey, orphan.subagent.id, 3, isBoost);
  }

  const liveCount = subagents.reduce(
    (count, subagent) => count + (isOrchestrationV2WorkActive(subagent.status) ? 1 : 0),
    0,
  );
  return {
    subagents,
    totalCount: subagents.length,
    liveCount,
    depthBySubagentId,
    parentSubagentIdBySubagentId,
    boostSubagentIds,
    hasBoost: boostSubagentIds.size > 0,
  };
}
