import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { parseTimestampMs } from "./panoramicDashboardTime";
import type {
  PanoramicFlowEdge,
  PanoramicFlowPoint,
  PanoramicHoverChain,
  PanoramicSwarmBoardActivityInput,
} from "./panoramicDashboardTypes";

export { buildAssistantsPanoramicData, buildSessionsPanoramicData } from "./panoramicDashboardData";
export {
  extractModelEffort,
  panoramicModelPresentation,
  shortModelName,
} from "./panoramicDashboardModel";
export { classifyPanoramicThreadStatus } from "./panoramicDashboardThreadState";
export {
  formatCanvasTimestamp,
  formatCompactRelativeTime,
  isWithinTimeRange,
} from "./panoramicDashboardTime";
export type {
  AssistantsPanoramicResult,
  PanoramicAgentOption,
  PanoramicAssistantRow,
  PanoramicAssistantSessionItem,
  PanoramicBucket,
  PanoramicBucketCounts,
  PanoramicBucketFilter,
  PanoramicColumnId,
  PanoramicDescendantCounts,
  PanoramicExternalSubagentStatus,
  PanoramicFlowEdge,
  PanoramicFlowPoint,
  PanoramicGroupRoomInput,
  PanoramicHoverChain,
  PanoramicInitiatorNode,
  PanoramicSessionChildItem,
  PanoramicSessionGroup,
  PanoramicSessionGroupBy,
  PanoramicSessionItem,
  PanoramicSubagentSummary,
  PanoramicSwarmBoardActivityInput,
  PanoramicSwarmMemberStatus,
  PanoramicTab,
  PanoramicThreadInput,
  PanoramicThreadStatus,
  PanoramicTimeRange,
  SessionsPanoramicResult,
} from "./panoramicDashboardTypes";

export const OPEN_IN_SPLIT_EVENT = "stardust:open-in-split";

const SWARM_ACTIVE_IDLE_TIMEOUT_MS = 30 * 60_000;
const SWARM_COORDINATOR_ONLY_IDLE_TIMEOUT_MS = 15 * 60_000;

export function isPanoramicSwarmBoardActive(
  board: PanoramicSwarmBoardActivityInput,
  nowMs: number,
): boolean {
  if (board.status === "active") return true;
  if (board.status === "completed") return false;

  const workers = board.members.filter((member) => member.role !== "coordinator");
  const totalWorkers = board.counts?.totalWorkers ?? workers.length;
  const activeWorkers =
    board.counts?.activeWorkers ?? workers.filter((member) => !member.killed).length;
  if (totalWorkers > 0 && activeWorkers === 0) {
    return false;
  }

  const runningMembers =
    board.counts?.runningMembers ??
    board.members.filter((member) => {
      if (member.killed) return false;
      const phase = member.phase.trim().toUpperCase();
      return phase === "RUNNING" || phase === "WORKING" || phase === "ACTIVE";
    }).length;
  if (runningMembers > 0) {
    return true;
  }

  if (
    board.members.length > 0 &&
    board.members.every(
      (member) => member.killed || member.phase.trim().toUpperCase() === "STOPPED",
    )
  ) {
    return false;
  }

  const updatedAtMs = parseTimestampMs(board.updatedAt);
  if (updatedAtMs > 0) {
    const threshold =
      totalWorkers === 0 ? SWARM_COORDINATOR_ONLY_IDLE_TIMEOUT_MS : SWARM_ACTIVE_IDLE_TIMEOUT_MS;
    if (nowMs - updatedAtMs > threshold) {
      return false;
    }
  }
  return true;
}

export function buildOrthogonalEdgePath(
  from: PanoramicFlowPoint,
  to: PanoramicFlowPoint,
  cornerRadius = 10,
): string {
  const x1 = Number(from.x.toFixed(1));
  const y1 = Number(from.y.toFixed(1));
  const x2 = Number(to.x.toFixed(1));
  const y2 = Number(to.y.toFixed(1));
  const dy = y2 - y1;
  if (Math.abs(dy) < 1) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const midX = Number(((x1 + x2) / 2).toFixed(1));
  const dx1 = Math.max(0, midX - x1);
  const dx2 = Math.max(0, x2 - midX);
  const r = Number(Math.min(cornerRadius, Math.abs(dy) / 2, dx1, dx2).toFixed(1));
  if (r < 0.5) {
    return `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
  }
  const dir = dy > 0 ? 1 : -1;
  const bend1X = Number((midX - r).toFixed(1));
  const bend1Y = Number((y1 + dir * r).toFixed(1));
  const bend2Y = Number((y2 - dir * r).toFixed(1));
  const bend2X = Number((midX + r).toFixed(1));
  return `M ${x1} ${y1} L ${bend1X} ${y1} Q ${midX} ${y1} ${midX} ${bend1Y} L ${midX} ${bend2Y} Q ${midX} ${y2} ${bend2X} ${y2} L ${x2} ${y2}`;
}

export function resolveHoverChain(
  hoveredNodeId: string | null,
  edges: readonly PanoramicFlowEdge[],
): PanoramicHoverChain {
  if (hoveredNodeId === null) {
    return {
      activeNodeIds: new Set<string>(),
      activeEdgeIds: new Set<string>(),
    };
  }

  const activeNodeIds = new Set<string>([hoveredNodeId]);
  const activeEdgeIds = new Set<string>();

  const outgoing = new Map<string, PanoramicFlowEdge[]>();
  const incoming = new Map<string, PanoramicFlowEdge[]>();
  for (const edge of edges) {
    const out = outgoing.get(edge.fromNodeId);
    if (out) out.push(edge);
    else outgoing.set(edge.fromNodeId, [edge]);

    const inc = incoming.get(edge.toNodeId);
    if (inc) inc.push(edge);
    else incoming.set(edge.toNodeId, [edge]);
  }

  // Walk downstream from hovered node (left -> mid -> right).
  const forwardQueue: { readonly nodeId: string; readonly fromNodeId: string | null }[] = [
    { nodeId: hoveredNodeId, fromNodeId: null },
  ];
  const visitedForward = new Set<string>([hoveredNodeId]);
  for (let index = 0; index < forwardQueue.length; index += 1) {
    const current = forwardQueue[index]!;
    for (const edge of outgoing.get(current.nodeId) ?? []) {
      if (
        edge.initiatorNodeId !== undefined &&
        current.fromNodeId !== null &&
        edge.initiatorNodeId !== current.fromNodeId
      ) {
        continue;
      }
      activeEdgeIds.add(edge.id);
      activeNodeIds.add(edge.toNodeId);
      if (!visitedForward.has(edge.toNodeId)) {
        visitedForward.add(edge.toNodeId);
        forwardQueue.push({ nodeId: edge.toNodeId, fromNodeId: current.nodeId });
      }
    }
  }

  // Walk upstream from hovered node (right -> mid -> left).
  const backwardQueue: { readonly nodeId: string; readonly initiatorNodeId: string | undefined }[] =
    [{ nodeId: hoveredNodeId, initiatorNodeId: undefined }];
  const visitedBackward = new Set<string>([hoveredNodeId]);
  for (let index = 0; index < backwardQueue.length; index += 1) {
    const current = backwardQueue[index]!;
    for (const edge of incoming.get(current.nodeId) ?? []) {
      if (current.initiatorNodeId !== undefined && edge.fromNodeId !== current.initiatorNodeId) {
        continue;
      }
      activeEdgeIds.add(edge.id);
      activeNodeIds.add(edge.fromNodeId);
      if (!visitedBackward.has(edge.fromNodeId)) {
        visitedBackward.add(edge.fromNodeId);
        backwardQueue.push({ nodeId: edge.fromNodeId, initiatorNodeId: edge.initiatorNodeId });
      }
    }
  }

  return { activeNodeIds, activeEdgeIds };
}

export function dispatchOpenInSplitEvent(detail: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title?: string | undefined;
}): boolean {
  if (typeof window === "undefined") return false;
  return window.dispatchEvent(
    new CustomEvent(OPEN_IN_SPLIT_EVENT, {
      detail: {
        environmentId: detail.environmentId,
        threadId: detail.threadId,
        ...(detail.title ? { title: detail.title } : {}),
      },
    }),
  );
}
