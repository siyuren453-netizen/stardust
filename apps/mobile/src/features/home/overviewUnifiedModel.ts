import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { classifyBoardStatus } from "../../custom/panoramicBoardLabels";
import {
  classifyDrawerThreadStatus,
  isDrawerSubtaskThread,
} from "../layout/workspace/workspace-drawer-model";

export type OverviewBucketKind = "waiting" | "running" | "completed";

export interface OverviewMainSessionItem {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly subtasks: readonly EnvironmentThreadShell[];
  readonly bucket: OverviewBucketKind;
  readonly hasError: boolean;
  readonly hasApproval: boolean;
  readonly approvalThread: EnvironmentThreadShell | null;
  readonly updatedAtMs: number;
}

export interface OverviewUnifiedCounts {
  readonly total: number;
  readonly waiting: number;
  readonly running: number;
  readonly completed: number;
  readonly subtaskTotal: number;
}

export interface OverviewUnifiedSnapshot {
  readonly all: readonly OverviewMainSessionItem[];
  readonly waiting: readonly OverviewMainSessionItem[];
  readonly running: readonly OverviewMainSessionItem[];
  readonly completed: readonly OverviewMainSessionItem[];
  readonly counts: OverviewUnifiedCounts;
}

function isAssistantOwned(thread: EnvironmentThreadShell): boolean {
  return thread.assistantProfile != null || thread.assistantConversationOf != null;
}

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return `${String(thread.environmentId)}:${String(thread.id)}`;
}

function parentKeyOf(thread: EnvironmentThreadShell): string | null {
  if (thread.delegatedFrom) {
    return `${String(thread.delegatedFrom.environmentId)}:${String(thread.delegatedFrom.threadId)}`;
  }
  const source = thread.source as
    | { readonly lineage?: { readonly parentThreadId?: string | null } }
    | undefined;
  const parentId = source?.lineage?.parentThreadId ?? null;
  return parentId ? `${String(thread.environmentId)}:${parentId}` : null;
}

/**
 * Single source of truth for both Overview List view and merged Overview Board view.
 * Each non-assistant main session counts as 1 item; subtasks attach underneath their parent.
 */
export function buildOverviewUnifiedSnapshot(
  threads: readonly EnvironmentThreadShell[],
): OverviewUnifiedSnapshot {
  const visible = threads.filter(
    (thread) => thread.archivedAt == null && thread.deletedAt == null && !isAssistantOwned(thread),
  );

  const subtasksByParent = new Map<string, EnvironmentThreadShell[]>();
  const mainRaw: EnvironmentThreadShell[] = [];
  let subtaskTotal = 0;

  for (const thread of visible) {
    if (isDrawerSubtaskThread(thread)) {
      subtaskTotal += 1;
      const pKey = parentKeyOf(thread);
      if (pKey) {
        const list = subtasksByParent.get(pKey);
        if (list) list.push(thread);
        else subtasksByParent.set(pKey, [thread]);
      }
    } else {
      mainRaw.push(thread);
    }
  }

  const all: OverviewMainSessionItem[] = mainRaw.map((thread) => {
    const key = threadKeyOf(thread);
    const subtasks = (subtasksByParent.get(key) ?? []).sort(
      (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
    );
    const mainBoard = classifyBoardStatus(thread).status;
    const mainDrawer = classifyDrawerThreadStatus(thread);

    let hasError = mainBoard === "error";
    let hasApproval = mainDrawer === "approval";
    let hasRunning = mainBoard === "running" || mainDrawer === "running";
    let approvalThread: EnvironmentThreadShell | null =
      thread.hasPendingApprovals || mainDrawer === "approval" ? thread : null;
    let updatedAtMs = Date.parse(thread.updatedAt) || 0;

    for (const child of subtasks) {
      const childBoard = classifyBoardStatus(child).status;
      const childDrawer = classifyDrawerThreadStatus(child);
      if (childBoard === "error") hasError = true;
      if (childDrawer === "approval") {
        hasApproval = true;
        if (!approvalThread) approvalThread = child;
      }
      if (childBoard === "running" || childDrawer === "running") hasRunning = true;
      const childMs = Date.parse(child.updatedAt) || 0;
      if (childMs > updatedAtMs) updatedAtMs = childMs;
    }

    const bucket: OverviewBucketKind =
      hasApproval || hasError ? "waiting" : hasRunning ? "running" : "completed";

    return {
      key,
      thread,
      subtasks,
      bucket,
      hasError,
      hasApproval,
      approvalThread,
      updatedAtMs,
    };
  });

  all.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  const waiting = all.filter((item) => item.bucket === "waiting");
  const running = all.filter((item) => item.bucket === "running");
  const completed = all.filter((item) => item.bucket === "completed");

  return {
    all,
    waiting,
    running,
    completed,
    counts: {
      total: all.length,
      waiting: waiting.length,
      running: running.length,
      completed: completed.length,
      subtaskTotal,
    },
  };
}
