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
  for (const thread of threads) {
    if (thread.archivedAt !== null && thread.archivedAt !== undefined) continue;
    const parentKey = resolveParentThreadKey(thread);
    if (!parentKey) continue;
    const current = counts.get(parentKey) ?? { total: 0, running: 0 };
    current.total += 1;
    if (isThreadSubagentActive(thread)) {
      current.running += 1;
    }
    counts.set(parentKey, current);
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

/** Merges all non-rolled-back turn subagents with delegated/subagent child threads of `target`. */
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

  const representedChildKeys = new Set<string>();
  for (const subagent of directSubagents) {
    if (subagent.remoteChild !== undefined) {
      representedChildKeys.add(
        scopedThreadKey(subagent.remoteChild.environmentId, subagent.remoteChild.threadId),
      );
    } else if (subagent.childThreadId !== null) {
      representedChildKeys.add(scopedThreadKey(input.target.environmentId, subagent.childThreadId));
    }
  }

  const childThreads: OrchestrationV2Subagent[] = [];
  for (const shell of input.threads) {
    if (shell.archivedAt !== null && shell.archivedAt !== undefined) continue;
    if (resolveParentThreadKey(shell) !== targetKey) continue;
    const childKey = scopedThreadKey(shell.environmentId, shell.id);
    if (representedChildKeys.has(childKey)) continue;
    representedChildKeys.add(childKey);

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

    childThreads.push({
      id: NodeId.make(`thread-child:${shell.environmentId}:${shell.id}`),
      threadId: input.target.threadId,
      runId: null,
      parentNodeId: NodeId.make(`thread:${input.target.threadId}`),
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
    });
  }

  const subagents = [...directSubagents, ...childThreads].sort((left, right) => {
    const leftActive = isOrchestrationV2WorkActive(left.status) ? 0 : 1;
    const rightActive = isOrchestrationV2WorkActive(right.status) ? 0 : 1;
    if (leftActive !== rightActive) return leftActive - rightActive;
    const updatedDiff =
      DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    return left.id.localeCompare(right.id);
  });

  const liveCount = subagents.reduce(
    (count, subagent) => count + (isOrchestrationV2WorkActive(subagent.status) ? 1 : 0),
    0,
  );
  return {
    subagents,
    totalCount: subagents.length,
    liveCount,
  };
}
