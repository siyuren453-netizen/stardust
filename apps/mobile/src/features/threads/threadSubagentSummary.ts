import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { scopedThreadKey } from "../../lib/scopedEntities";

export interface ThreadSubagentSummary {
  readonly total: number;
  readonly running: number;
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
