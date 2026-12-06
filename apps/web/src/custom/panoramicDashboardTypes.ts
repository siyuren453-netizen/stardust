import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { ActiveThreadHierarchyInput } from "./activeThreadStatus";
import type { OverviewCopyKey } from "./i18n/overviewText";

export type PanoramicColumnId = "running" | "needs_you" | "done" | "error";

export type PanoramicBucketFilter = "all" | "needs_you" | "running" | "error" | "done";

export type PanoramicBucket = "needs_you" | "running" | "error" | "done";

export type PanoramicTab = "sessions" | "assistants" | "swarm";

export type PanoramicSessionGroupBy = "project" | "conversation";

export type PanoramicTimeRange = "today" | "7d" | "30d" | "all";

export type PanoramicThreadInput = ActiveThreadHierarchyInput & {
  readonly modelSelection?: EnvironmentThreadShell["modelSelection"] | null | undefined;
  readonly providerInstanceId?: EnvironmentThreadShell["providerInstanceId"] | undefined;
  readonly branch?: string | null | undefined;
  readonly createdAt?: string | undefined;
  readonly latestUserMessageAt?: string | null | undefined;
  readonly visibleItemCount?: number | undefined;
  readonly itemCount?: number | undefined;
  readonly assistantProfile?: EnvironmentThreadShell["assistantProfile"] | undefined;
  readonly assistantConversationOf?: EnvironmentThreadShell["assistantConversationOf"] | undefined;
  readonly assistantReply?: EnvironmentThreadShell["assistantReply"] | undefined;
  readonly workflowRun?: EnvironmentThreadShell["workflowRun"] | undefined;
};

export interface PanoramicThreadStatus {
  readonly column: PanoramicColumnId;
  readonly labelKey: OverviewCopyKey;
}

export interface PanoramicDescendantCounts {
  readonly total: number;
  readonly running: number;
  readonly needsYou: number;
  readonly done: number;
  readonly error: number;
}

export interface PanoramicAgentOption {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface PanoramicFlowEdge {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly stage: "left-to-mid" | "mid-to-right";
  // Initiator->assistant edges are shared across sessions, so hover follows only
  // the initiator recorded on each assistant->session edge.
  readonly initiatorNodeId?: string | undefined;
  readonly isRunning?: boolean | undefined;
}

export interface PanoramicFlowPoint {
  readonly x: number;
  readonly y: number;
}

export interface PanoramicHoverChain {
  readonly activeNodeIds: ReadonlySet<string>;
  readonly activeEdgeIds: ReadonlySet<string>;
}

export interface PanoramicExternalSubagentStatus {
  readonly environmentId: string;
  readonly childThreadId: string;
  readonly parentThreadId?: string | null | undefined;
  readonly status: string;
  readonly title?: string | null | undefined;
  readonly role?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
}

export interface PanoramicSwarmMemberStatus {
  readonly environmentId: string;
  readonly swarmId: string;
  readonly swarmTitle?: string | undefined;
  readonly boardStatus?: "active" | "completed" | undefined;
  readonly name: string;
  readonly conversationId?: string | null | undefined;
  readonly role: string;
  readonly model?: string | null | undefined;
  readonly phase: string;
  readonly killed: boolean;
  readonly updatedAt?: string | undefined;
}

export interface PanoramicSwarmBoardActivityInput {
  readonly status?: string | undefined;
  readonly updatedAt?: string | null | undefined;
  readonly members: readonly {
    readonly role: string;
    readonly phase: string;
    readonly killed: boolean;
  }[];
  readonly counts?: {
    readonly runningMembers?: number | undefined;
    readonly activeWorkers?: number | undefined;
    readonly totalWorkers?: number | undefined;
  };
}

export interface PanoramicSubagentSummary {
  readonly total: number;
  readonly running: number;
  readonly waiting: number;
  readonly needsYou: number;
  readonly error: number;
  readonly done: number;
}

export interface PanoramicSessionChildItem<
  T extends PanoramicThreadInput = EnvironmentThreadShell,
> {
  readonly nodeId: string;
  readonly threadKey: string;
  readonly thread: T;
  readonly status: PanoramicThreadStatus;
  readonly bucket: PanoramicBucket;
  readonly kind: "subagent" | "child_session";
  readonly modelLabel?: string | null | undefined;
  readonly updatedAtMs: number;
}

export interface PanoramicSessionItem<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly nodeId: string;
  readonly threadKey: string;
  readonly thread: T;
  readonly projectKey: string;
  readonly projectTitle: string | null;
  readonly agentId: string;
  readonly agentLabel: string;
  readonly ownStatus: PanoramicThreadStatus;
  readonly effectiveColumn: PanoramicColumnId;
  readonly effectiveBucket: PanoramicBucket;
  readonly startedAt: string | null;
  readonly updatedAt: string;
  readonly effectiveUpdatedAtMs: number;
  readonly subagents: readonly PanoramicSessionChildItem<T>[];
  readonly subagentSummary: PanoramicSubagentSummary;
}

export interface PanoramicSessionGroup<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly nodeId: string;
  readonly key: string;
  readonly kind: "project" | "room" | "assistant" | "workflow" | "standalone";
  readonly title: string | null;
  readonly projectKey: string | null;
  readonly assistantThread: T | null;
  readonly sessions: readonly PanoramicSessionItem<T>[];
  readonly totalSessionCount: number;
}

export interface PanoramicBucketCounts {
  readonly total: number;
  readonly needsYou: number;
  readonly running: number;
  readonly error: number;
  readonly done: number;
}

export interface SessionsPanoramicResult<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly groups: readonly PanoramicSessionGroup<T>[];
  readonly edges: readonly PanoramicFlowEdge[];
  readonly kpi: PanoramicBucketCounts;
  readonly totalGroups: number;
  readonly totalSessions: number;
  readonly totalSubagents: number;
  readonly runningSubagents: number;
  readonly agentOptions: readonly PanoramicAgentOption[];
  readonly totalAvailableSessions: number;
}

export interface PanoramicInitiatorNode {
  readonly nodeId: string;
  readonly key: string;
  readonly kind: "user" | "project";
  readonly title: string | null;
  readonly projectKey: string | null;
  readonly sessionCount: number;
}

export interface PanoramicAssistantSessionItem<
  T extends PanoramicThreadInput = EnvironmentThreadShell,
> {
  readonly nodeId: string;
  readonly threadKey: string;
  readonly thread: T;
  readonly assistantKey: string;
  readonly initiatorNodeId: string;
  readonly kind: "assistant_chat" | "delegated_task";
  readonly projectKey: string;
  readonly projectTitle: string | null;
  readonly status: PanoramicThreadStatus;
  readonly bucket: PanoramicBucket;
  readonly startedAt: string | null;
  readonly updatedAt: string;
  readonly updatedAtMs: number;
}

export interface PanoramicAssistantRow<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly nodeId: string;
  readonly assistantKey: string;
  readonly assistant: T;
  readonly status: PanoramicThreadStatus;
  readonly bucket: PanoramicBucket;
  readonly sessions: readonly PanoramicAssistantSessionItem<T>[];
  readonly totalMatchingSessions: number;
  readonly isActiveInPeriod: boolean;
}

export interface AssistantsPanoramicResult<
  T extends PanoramicThreadInput = EnvironmentThreadShell,
> {
  readonly initiators: readonly PanoramicInitiatorNode[];
  readonly assistants: readonly PanoramicAssistantRow<T>[];
  readonly edges: readonly PanoramicFlowEdge[];
  readonly initiatorCount: number;
  readonly activeAssistantCount: number;
  readonly totalAssistantCount: number;
  readonly kpi: PanoramicBucketCounts;
  readonly visibleSessionCount: number;
}

export interface PanoramicGroupRoomInput {
  readonly id: string;
  readonly name: string;
  readonly participants: readonly {
    readonly threadRef?: { readonly environmentId: string; readonly threadId: string } | undefined;
  }[];
}
