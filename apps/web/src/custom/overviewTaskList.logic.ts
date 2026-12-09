import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

export type OverviewGroup = "needs_you" | "running" | "done" | "error";

export interface OverviewTaskRowData {
  readonly thread: EnvironmentThreadShell;
  readonly status: NonNullable<ReturnType<typeof classifyPanoramicThreadStatus>>;
}

export interface OverviewTaskGroups {
  readonly needs_you: OverviewTaskRowData[];
  readonly running: OverviewTaskRowData[];
  readonly done: OverviewTaskRowData[];
  readonly error: OverviewTaskRowData[];
  readonly activeProjectCount: number;
}

function assistantFamilyKey(thread: EnvironmentThreadShell): string | null {
  if (thread.assistantConversationOf) {
    return `${thread.environmentId}:${thread.assistantConversationOf}`;
  }
  if (thread.assistantProfile) {
    return `${thread.environmentId}:${thread.id}`;
  }
  return null;
}

function completedSortKey(thread: EnvironmentThreadShell): string {
  return thread.latestRun?.completedAt ?? thread.updatedAt;
}

export function buildOverviewTaskGroups(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): OverviewTaskGroups {
  const groups: Record<OverviewGroup, OverviewTaskRowData[]> = {
    needs_you: [],
    running: [],
    done: [],
    error: [],
  };
  const activeProjects = new Set<string>();

  for (const thread of threads) {
    const status = classifyPanoramicThreadStatus(thread);
    if (!status || (status.column === "done" && thread.latestRun?.status !== "completed")) continue;
    groups[status.column].push({ thread, status });
    if (status.column !== "done") {
      activeProjects.add(JSON.stringify([thread.environmentId, thread.projectId]));
    }
  }

  for (const key of ["needs_you", "running", "error"] as const) {
    groups[key].sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
  }

  // Sort completed tasks newest-first, then keep only the latest row per assistant family
  // so an assistant anchor thread and its conversation history do not appear twice.
  groups.done.sort((a, b) => {
    const byCompletion = completedSortKey(b.thread).localeCompare(completedSortKey(a.thread));
    return byCompletion !== 0 ? byCompletion : b.thread.updatedAt.localeCompare(a.thread.updatedAt);
  });

  const seenAssistantFamilies = new Set<string>();
  const dedupedDone: OverviewTaskRowData[] = [];
  for (const row of groups.done) {
    const familyKey = assistantFamilyKey(row.thread);
    if (familyKey !== null) {
      if (seenAssistantFamilies.has(familyKey)) continue;
      seenAssistantFamilies.add(familyKey);
    }
    dedupedDone.push(row);
  }
  groups.done = dedupedDone;

  return {
    ...groups,
    activeProjectCount: activeProjects.size,
  };
}
