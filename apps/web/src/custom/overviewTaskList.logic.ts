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

function completedSortKey(thread: EnvironmentThreadShell): string {
  return thread.latestRun?.completedAt ?? thread.updatedAt;
}

function isAssistantThread(thread: EnvironmentThreadShell): boolean {
  return thread.assistantProfile !== undefined || thread.assistantConversationOf !== undefined;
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
    if (thread.archivedAt !== null || isAssistantThread(thread)) continue;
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

  groups.done.sort((a, b) => {
    const byCompletion = completedSortKey(b.thread).localeCompare(completedSortKey(a.thread));
    return byCompletion !== 0 ? byCompletion : b.thread.updatedAt.localeCompare(a.thread.updatedAt);
  });

  return {
    ...groups,
    activeProjectCount: activeProjects.size,
  };
}
