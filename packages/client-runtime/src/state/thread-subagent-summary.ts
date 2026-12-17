import { scopeThreadRef, scopedThreadKey } from "../environment/index.ts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { EnvironmentThreadShell } from "./models.ts";
import { threadRuntimeIsActive } from "./models.ts";
import { isThreadFailureActionable } from "./threadSettled.ts";

export interface ThreadSubagentSummary {
  readonly total: number;
  readonly running: number;
  readonly failed: number;
}

type SummaryThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "lineage"
  | "delegatedFrom"
  | "archivedAt"
  | "deletedAt"
  | "runtime"
  | "latestRun"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "blockedOnThreadWait"
  | "pendingBackgroundTasks"
  | "settledAt"
  | "settledOverride"
>;

function threadKeyOf(thread: Pick<SummaryThread, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function parentKeyOf(thread: SummaryThread): string | null {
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

function isRunning(thread: SummaryThread): boolean {
  if (threadRuntimeIsActive(thread.runtime)) return true;
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return false;
  if (thread.pendingSubagentRequest !== null && thread.pendingSubagentRequest !== undefined) {
    return false;
  }
  return backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
}

function addCount(
  counts: Map<string, { total: number; running: number; failed: number }>,
  key: string,
  thread: SummaryThread,
  running: boolean,
): void {
  const current = counts.get(key) ?? { total: 0, running: 0, failed: 0 };
  current.total += 1;
  if (running) current.running += 1;
  if (isThreadFailureActionable(thread)) current.failed += 1;
  counts.set(key, current);
}

/** Counts each child once and rolls nested children up through every loaded ancestor. */
export function summarizeThreadSubagents(
  threads: ReadonlyArray<SummaryThread>,
): ReadonlyMap<string, ThreadSubagentSummary> {
  const activeByKey = new Map<string, SummaryThread>();
  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    activeByKey.set(threadKeyOf(thread), thread);
  }

  const counts = new Map<string, { total: number; running: number; failed: number }>();
  for (const [childKey, child] of activeByKey) {
    let parentKey = parentKeyOf(child);
    if (!parentKey) continue;
    const running = isRunning(child);
    const seen = new Set([childKey]);
    while (parentKey && !seen.has(parentKey)) {
      seen.add(parentKey);
      addCount(counts, parentKey, child, running);
      const parent = activeByKey.get(parentKey);
      parentKey = parent ? parentKeyOf(parent) : null;
    }
  }

  for (const [ownerKey, owner] of activeByKey) {
    const seenTasks = new Set<string>();
    for (const task of owner.pendingBackgroundTasks) {
      if (task.kind !== "subagent") continue;
      const taskKey = task.childThreadId
        ? `thread:${scopedThreadKey(scopeThreadRef(owner.environmentId, task.childThreadId))}`
        : `task:${task.taskId}`;
      if (seenTasks.has(taskKey)) continue;
      seenTasks.add(taskKey);
      if (
        task.childThreadId &&
        activeByKey.has(scopedThreadKey(scopeThreadRef(owner.environmentId, task.childThreadId)))
      )
        continue;
      let parentKey: string | null = ownerKey;
      const seenAncestors = new Set<string>();
      while (parentKey && !seenAncestors.has(parentKey) && activeByKey.has(parentKey)) {
        seenAncestors.add(parentKey);
        const current = counts.get(parentKey) ?? { total: 0, running: 0, failed: 0 };
        current.total += 1;
        current.running += 1;
        counts.set(parentKey, current);
        parentKey = parentKeyOf(activeByKey.get(parentKey)!);
      }
    }
  }

  return counts;
}
