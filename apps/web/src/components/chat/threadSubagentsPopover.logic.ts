import type { OrchestrationV2Subagent, OrchestrationV2TurnItemStatus } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { AgentStatus } from "../shell/AgentStatusMark";
import type { OverviewCopyKey } from "../../custom/i18n/overviewText";

export interface ThreadSubagentsSummary {
  readonly total: number;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly failedCount: number;
  readonly sorted: ReadonlyArray<OrchestrationV2Subagent>;
  readonly firstRunning: OrchestrationV2Subagent | null;
}

export function isSubagentRunningStatus(status: OrchestrationV2TurnItemStatus): boolean {
  return status === "running" || status === "pending";
}

export function toSubagentAgentStatus(status: OrchestrationV2TurnItemStatus): AgentStatus {
  if (isSubagentRunningStatus(status)) return "running";
  if (status === "waiting") return "waiting";
  if (status === "failed") return "error";
  return "idle";
}

export function subagentStatusOverviewKey(status: OrchestrationV2TurnItemStatus): OverviewCopyKey {
  switch (status) {
    case "running":
      return "Running";
    case "pending":
      return "Starting";
    case "waiting":
      return "Waiting";
    case "failed":
      return "Run failed";
    case "completed":
      return "Completed";
    case "interrupted":
    case "cancelled":
    case "declined":
      return "Stopped";
    case "idle":
      return "Idle";
  }
}

function subagentSortRank(status: OrchestrationV2TurnItemStatus): number {
  if (status === "running") return 0;
  if (status === "pending") return 1;
  if (status === "waiting") return 2;
  if (status === "failed") return 3;
  return 4;
}

function subagentTimestampMs(agent: OrchestrationV2Subagent): number {
  const ts = agent.completedAt ?? agent.startedAt;
  return ts ? DateTime.toEpochMillis(ts) : 0;
}

export function summarizeThreadSubagents(
  subagents: ReadonlyArray<OrchestrationV2Subagent>,
): ThreadSubagentsSummary {
  let runningCount = 0;
  let waitingCount = 0;
  let failedCount = 0;

  for (const agent of subagents) {
    if (isSubagentRunningStatus(agent.status)) runningCount += 1;
    else if (agent.status === "waiting") waitingCount += 1;
    else if (agent.status === "failed") failedCount += 1;
  }

  const sorted = [...subagents].sort((a, b) => {
    const rankDiff = subagentSortRank(a.status) - subagentSortRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    return subagentTimestampMs(b) - subagentTimestampMs(a);
  });

  const firstRunning = sorted.find((agent) => isSubagentRunningStatus(agent.status)) ?? null;

  return {
    total: subagents.length,
    runningCount,
    waitingCount,
    failedCount,
    sorted,
    firstRunning,
  };
}
