import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { SidebarThreadSummary } from "../../types";
import { resolveSidebarThreadStatus } from "../Sidebar.logic";

export interface ThreadSubagentSummary {
  readonly total: number;
  readonly running: number;
}

export type SubagentCountThread = Pick<
  SidebarThreadSummary,
  "id" | "environmentId" | "lineage" | "delegatedFrom" | "archivedAt" | "deletedAt"
> &
  Partial<
    Pick<
      SidebarThreadSummary,
      | "runtime"
      | "latestRun"
      | "hasPendingApprovals"
      | "hasPendingUserInput"
      | "pendingSubagentRequest"
      | "pendingGuestMessageCount"
      | "blockedOnThreadWait"
      | "pendingBackgroundTasks"
    >
  >;

function threadKeyOf(thread: Pick<SubagentCountThread, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function parentKeyOf(thread: SubagentCountThread): string | null {
  if (thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId) {
    return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId));
  }
  if (thread.delegatedFrom) {
    return scopedThreadKey(
      scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
    );
  }
  return null;
}

function isSubagentRunning(thread: SubagentCountThread): boolean {
  const status = resolveSidebarThreadStatus({
    hasPendingApprovals: thread.hasPendingApprovals ?? false,
    hasPendingUserInput: thread.hasPendingUserInput ?? false,
    pendingSubagentRequest: thread.pendingSubagentRequest ?? null,
    pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
    runtime: thread.runtime ?? null,
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
  });
  return status === "working" || status === "preparing";
}

function addCount(
  counts: Map<string, { total: number; running: number }>,
  key: string,
  runningDelta: number,
): void {
  const current = counts.get(key) ?? { total: 0, running: 0 };
  current.total += 1;
  current.running += runningDelta;
  counts.set(key, current);
}

/**
 * Counts active child and descendant subagents (plus unmaterialized subagent
 * background tasks) for each thread, guarding against cyclic lineage.
 */
export function summarizeThreadSubagents(
  threads: ReadonlyArray<SubagentCountThread>,
): ReadonlyMap<string, ThreadSubagentSummary> {
  const activeByKey = new Map<string, SubagentCountThread>();
  for (const thread of threads) {
    if (thread.deletedAt !== null || thread.archivedAt !== null) {
      continue;
    }
    activeByKey.set(threadKeyOf(thread), thread);
  }

  const counts = new Map<string, { total: number; running: number }>();

  for (const [childKey, childThread] of activeByKey) {
    let parentKey = parentKeyOf(childThread);
    if (!parentKey || !activeByKey.has(parentKey)) {
      continue;
    }
    const runningDelta = isSubagentRunning(childThread) ? 1 : 0;
    const seen = new Set<string>([childKey]);
    while (parentKey && !seen.has(parentKey) && activeByKey.has(parentKey)) {
      seen.add(parentKey);
      addCount(counts, parentKey, runningDelta);
      const parentThread = activeByKey.get(parentKey);
      parentKey = parentThread ? parentKeyOf(parentThread) : null;
    }
  }

  for (const [ownerKey, ownerThread] of activeByKey) {
    const tasks = ownerThread.pendingBackgroundTasks;
    if (!tasks || tasks.length === 0) {
      continue;
    }
    const seenTasks = new Set<string>();
    for (const task of tasks) {
      if (task.kind !== "subagent") {
        continue;
      }
      const taskIdentity = task.childThreadId
        ? `thread:${scopedThreadKey(scopeThreadRef(ownerThread.environmentId, task.childThreadId))}`
        : `task:${task.taskId}`;
      if (seenTasks.has(taskIdentity)) {
        continue;
      }
      seenTasks.add(taskIdentity);
      if (
        task.childThreadId &&
        activeByKey.has(
          scopedThreadKey(scopeThreadRef(ownerThread.environmentId, task.childThreadId)),
        )
      ) {
        continue;
      }
      const seenAncestors = new Set<string>([ownerKey]);
      addCount(counts, ownerKey, 1);
      let ancestorKey = parentKeyOf(ownerThread);
      while (ancestorKey && !seenAncestors.has(ancestorKey) && activeByKey.has(ancestorKey)) {
        seenAncestors.add(ancestorKey);
        addCount(counts, ancestorKey, 1);
        const ancestor = activeByKey.get(ancestorKey);
        ancestorKey = ancestor ? parentKeyOf(ancestor) : null;
      }
    }
  }

  return counts;
}
