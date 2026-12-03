import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  formatModelSelectionEffort,
  REASONING_EFFORT_OPTION_IDS,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId, ServerProviderModel, ThreadId } from "@t3tools/contracts";

import { getDisplayModelName } from "../components/chat/providerIconUtils";
import type { UiLocale } from "~/i18n";

import {
  classifyPersonalActiveThread,
  type ActiveThreadHierarchyInput,
} from "./activeThreadStatus";
import { overviewText, type OverviewCopyKey } from "./i18n/overviewText";

export type PanoramicColumnId = "running" | "needs_you" | "done" | "error";

export type PanoramicBucketFilter = "all" | "needs_you" | "running" | "error" | "done";

export type PanoramicBucket = "needs_you" | "running" | "error" | "done";

export type PanoramicTab = "sessions" | "assistants" | "swarm";

export type PanoramicSessionGroupBy = "project" | "conversation";

export type PanoramicTimeRange = "today" | "7d" | "30d" | "all";

export const OPEN_IN_SPLIT_EVENT = "stardust:open-in-split";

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

const DAY_MS = 86_400_000;

export function shortModelName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const segments = trimmed.split("/");
  return segments.at(-1) ?? trimmed;
}

export function extractModelEffort(
  selection: EnvironmentThreadShell["modelSelection"] | null | undefined,
): string | null {
  const options = selection?.options;
  if (!options || options.length === 0) return null;
  for (const option of options) {
    if (
      REASONING_EFFORT_OPTION_IDS.includes(option.id) &&
      typeof option.value === "string" &&
      option.value.trim().length > 0
    ) {
      return option.value.trim();
    }
  }
  return null;
}

export function formatCanvasTimestamp(
  isoTimestamp: string | null | undefined,
  nowMs: number,
): string {
  const targetMs = parseTimestampMs(isoTimestamp);
  if (targetMs <= 0) return "";
  const target = new Date(targetMs);
  const now = new Date(nowMs);
  const hours = String(target.getHours()).padStart(2, "0");
  const minutes = String(target.getMinutes()).padStart(2, "0");
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) {
    return `${hours}:${minutes}`;
  }
  const month = String(target.getMonth() + 1).padStart(2, "0");
  const day = String(target.getDate()).padStart(2, "0");
  return `${month}-${day} ${hours}:${minutes}`;
}

export function isWithinTimeRange(
  timestampMs: number,
  timeRange: PanoramicTimeRange,
  nowMs: number,
): boolean {
  if (timeRange === "all") return true;
  if (timestampMs <= 0) return false;
  if (timeRange === "today") {
    const startOfDay = new Date(nowMs);
    startOfDay.setHours(0, 0, 0, 0);
    return timestampMs >= startOfDay.getTime();
  }
  const windowDays = timeRange === "7d" ? 7 : 30;
  return timestampMs >= nowMs - windowDays * DAY_MS;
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

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

const FALLBACK_ACTIVE_STATUS: Readonly<Record<PanoramicColumnId, PanoramicThreadStatus>> = {
  running: { column: "running", labelKey: "Running" },
  needs_you: { column: "needs_you", labelKey: "Pending" },
  done: { column: "done", labelKey: "Completed" },
  error: { column: "error", labelKey: "Run failed" },
};

function resolveActiveStatus(labelKey: string, column: PanoramicColumnId): PanoramicThreadStatus {
  switch (labelKey) {
    case "Needs approval":
    case "Needs answer":
    case "Plan review":
    case "Pending":
    case "Starting":
    case "Queued":
    case "Waiting":
    case "Running":
    case "Background":
    case "Run failed":
    case "Connection error":
      return { column, labelKey };
    default:
      return FALLBACK_ACTIVE_STATUS[column];
  }
}

export function classifyPanoramicThreadStatus(
  thread: PanoramicThreadInput,
  options?: { readonly includeArchived?: boolean | undefined },
): PanoramicThreadStatus | null {
  if (thread.deletedAt != null) {
    return null;
  }
  if (thread.archivedAt != null) {
    return options?.includeArchived === true ? { column: "done", labelKey: "Archived" } : null;
  }

  const active = classifyPersonalActiveThread(thread);
  if (active !== null) {
    if (active.kind === "attention") {
      return resolveActiveStatus(active.labelKey, "needs_you");
    }
    if (active.kind === "running") {
      return resolveActiveStatus(active.labelKey, "running");
    }
    return resolveActiveStatus(active.labelKey, "error");
  }

  if (thread.settledOverride === "settled") {
    return { column: "done", labelKey: "Settled" };
  }
  const runStatus = thread.latestRun?.status ?? null;
  if (runStatus === "completed") {
    return { column: "done", labelKey: "Completed" };
  }
  if (runStatus === "interrupted" || runStatus === "cancelled" || runStatus === "rolled_back") {
    return { column: "done", labelKey: "Stopped" };
  }
  return { column: "done", labelKey: "Idle" };
}

function columnToBucket(column: PanoramicColumnId): PanoramicBucket {
  if (column === "running") return "running";
  if (column === "needs_you") return "needs_you";
  if (column === "error") return "error";
  return "done";
}

function resolveChildParentKey(thread: PanoramicThreadInput): string | null {
  const lineage = thread.lineage;
  if (
    lineage &&
    lineage.parentThreadId !== null &&
    (lineage.relationshipToParent === "subagent" ||
      lineage.sideChat === true ||
      lineage.workflowStep === true)
  ) {
    return scopedThreadKey(scopeThreadRef(thread.environmentId, lineage.parentThreadId));
  }
  if (thread.delegatedFrom != null) {
    return scopedThreadKey(
      scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
    );
  }
  return null;
}

function resolveChildKind(thread: PanoramicThreadInput): "subagent" | "child_session" {
  if (thread.lineage?.sideChat === true || thread.lineage?.workflowStep === true) {
    return "child_session";
  }
  return "subagent";
}

function isUnusedAssistantPlaceholder(thread: PanoramicThreadInput): boolean {
  if (thread.assistantProfile === undefined) return false;
  return (
    thread.latestRun === null &&
    (thread.latestUserMessageAt ?? null) === null &&
    thread.assistantReply === undefined &&
    (thread.visibleItemCount ?? 0) === 0
  );
}

function columnPriorityRank(column: PanoramicColumnId): number {
  if (column === "needs_you") return 0;
  if (column === "error") return 1;
  if (column === "running") return 2;
  return 3;
}

function deriveEffectiveColumn(
  ownColumn: PanoramicColumnId,
  descendants: PanoramicDescendantCounts,
): PanoramicColumnId {
  if (ownColumn === "needs_you" || descendants.needsYou > 0) return "needs_you";
  if (ownColumn === "running") return "running";
  if (ownColumn === "error") return "error";
  if (descendants.running > 0) return "running";
  if (descendants.error > 0) return "error";
  return "done";
}

function matchesSingleThread<T extends PanoramicThreadInput>(
  node: {
    readonly thread: T;
    readonly projectKey: string;
    readonly projectTitle: string | null;
    readonly agentLabel?: string | undefined;
  },
  normalizedQuery: string,
): boolean {
  if (normalizedQuery.length === 0) return true;
  const haystacks = [
    node.thread.title,
    node.projectTitle ?? "",
    node.thread.branch ?? "",
    node.thread.modelSelection?.model ?? "",
    node.thread.runtime?.providerName ?? "",
    node.thread.runtime?.lastError ?? "",
    node.agentLabel ?? "",
  ];
  return haystacks.some((field) => field.toLowerCase().includes(normalizedQuery));
}

function matchesBucketFilter(bucket: PanoramicBucket, filter: PanoramicBucketFilter): boolean {
  return filter === "all" || bucket === filter;
}

function defaultAgentIdentity(thread: PanoramicThreadInput): {
  readonly id: string;
  readonly label: string;
} {
  const instanceId =
    thread.runtime?.providerInstanceId ??
    thread.modelSelection?.instanceId ??
    thread.providerInstanceId ??
    "unknown";
  const label = thread.runtime?.providerName?.trim() || String(instanceId);
  return { id: String(instanceId), label };
}

function normalizeSubagentHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^@+/, "").toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function statusFromSwarmMember(member: PanoramicSwarmMemberStatus): PanoramicThreadStatus {
  const phase = member.phase.trim().toUpperCase();
  if (member.boardStatus === "completed" || member.killed || phase === "KILLED") {
    return { column: "done", labelKey: "Phase KILLED" };
  }
  if (phase === "RUNNING") {
    return { column: "running", labelKey: "Running" };
  }
  if (phase === "WAITING") {
    return { column: "done", labelKey: "Phase WAITING" };
  }
  if (phase === "STOPPED") {
    return { column: "done", labelKey: "Stopped" };
  }
  return { column: "done", labelKey: "Idle" };
}

function statusFromExternalSubagent(rawStatus: string): PanoramicThreadStatus | null {
  const status = rawStatus.trim().toLowerCase();
  if (status === "running") return { column: "running", labelKey: "Running" };
  if (status === "starting" || status === "pending") {
    return { column: "running", labelKey: "Starting" };
  }
  if (status === "waiting") return { column: "running", labelKey: "Waiting" };
  if (status === "failed") return { column: "error", labelKey: "Run failed" };
  if (status === "cancelled" || status === "interrupted") {
    return { column: "done", labelKey: "Stopped" };
  }
  if (status === "completed") return { column: "done", labelKey: "Completed" };
  return null;
}

function indexExternalSubagents(
  items: readonly PanoramicExternalSubagentStatus[] | undefined,
): ReadonlyMap<string, PanoramicExternalSubagentStatus> {
  const map = new Map<string, PanoramicExternalSubagentStatus>();
  for (const item of items ?? []) {
    if (!item.childThreadId) continue;
    const key = JSON.stringify([item.environmentId, item.childThreadId]);
    if (!map.has(key)) map.set(key, item);
  }
  return map;
}

function indexSwarmMembers(
  items: readonly PanoramicSwarmMemberStatus[] | undefined,
): ReadonlyMap<string, PanoramicSwarmMemberStatus> {
  const map = new Map<string, PanoramicSwarmMemberStatus>();
  for (const member of items ?? []) {
    const name = normalizeSubagentHandle(member.name);
    if (!name) continue;
    const key = JSON.stringify([member.environmentId, name]);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, member);
      continue;
    }
    const existingMs = parseTimestampMs(existing.updatedAt);
    const nextMs = parseTimestampMs(member.updatedAt);
    if (nextMs > existingMs) {
      map.set(key, member);
    }
  }
  return map;
}

function resolveEnrichedChildStatus(input: {
  readonly thread: PanoramicThreadInput;
  readonly ownStatus: PanoramicThreadStatus;
  readonly parentPendingChildIds: ReadonlySet<string>;
  readonly externalByChildId: ReadonlyMap<string, PanoramicExternalSubagentStatus>;
  readonly swarmByName: ReadonlyMap<string, PanoramicSwarmMemberStatus>;
}): {
  readonly status: PanoramicThreadStatus;
  readonly modelLabel: string | null;
  readonly updatedAtMs: number;
} {
  const { environmentId, id, title } = input.thread;
  const external = input.externalByChildId.get(JSON.stringify([environmentId, id]));
  const swarmMatch =
    input.swarmByName.get(JSON.stringify([environmentId, normalizeSubagentHandle(title)])) ??
    input.swarmByName.get(
      JSON.stringify([environmentId, normalizeSubagentHandle(external?.title)]),
    );
  const modelLabel =
    shortModelName(swarmMatch?.model) ?? shortModelName(input.thread.modelSelection?.model);
  const externalUpdatedMs = parseTimestampMs(external?.updatedAt);
  const swarmUpdatedMs = parseTimestampMs(swarmMatch?.updatedAt);
  const baseUpdatedMs = Math.max(
    parseTimestampMs(input.thread.updatedAt),
    parseTimestampMs(input.thread.createdAt),
  );
  const updatedAtMs = Math.max(baseUpdatedMs, externalUpdatedMs, swarmUpdatedMs);

  // Preserve attention / error states directly on the thread shell first.
  if (input.ownStatus.column === "needs_you" || input.ownStatus.column === "error") {
    return { status: input.ownStatus, modelLabel, updatedAtMs };
  }

  // If this subagent maps to a Swarm member, its live phase (RUNNING vs WAITING vs KILLED) is authoritative.
  if (swarmMatch !== undefined) {
    return { status: statusFromSwarmMember(swarmMatch), modelLabel, updatedAtMs };
  }

  if (input.ownStatus.column === "running") {
    return { status: input.ownStatus, modelLabel, updatedAtMs };
  }

  // Native provider subagent threads often have zero local runs; fall back to orchestration_v2_projection_subagents.
  if (external !== undefined) {
    const derived = statusFromExternalSubagent(external.status);
    if (derived !== null) {
      return { status: derived, modelLabel, updatedAtMs };
    }
  }

  if (input.parentPendingChildIds.has(String(input.thread.id))) {
    return { status: { column: "running", labelKey: "Running" }, modelLabel, updatedAtMs };
  }

  return { status: input.ownStatus, modelLabel, updatedAtMs };
}

export function buildSessionsPanoramicData<T extends PanoramicThreadInput>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "id" | "title">[];
  readonly groupRooms?: readonly PanoramicGroupRoomInput[] | undefined;
  readonly externalSubagentStatuses?: readonly PanoramicExternalSubagentStatus[] | undefined;
  readonly swarmMembers?: readonly PanoramicSwarmMemberStatus[] | undefined;
  readonly resolveAgent?:
    | ((thread: T) => { readonly id: string; readonly label: string })
    | undefined;
  readonly groupBy: PanoramicSessionGroupBy;
  readonly timeRange: PanoramicTimeRange;
  readonly agentId?: string | null | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly statusFilter?: PanoramicBucketFilter | undefined;
  readonly query?: string | undefined;
  readonly nowMs: number;
}): SessionsPanoramicResult<T> {
  const externalByChildId = indexExternalSubagents(input.externalSubagentStatuses);
  const swarmByName = indexSwarmMembers(input.swarmMembers);
  const includeArchived = input.includeArchived === true;
  const statusFilter: PanoramicBucketFilter = input.statusFilter ?? "all";
  const normalizedQuery = (input.query ?? "").trim().toLowerCase();
  const agentFilter =
    input.agentId && input.agentId.trim().length > 0 ? input.agentId.trim() : null;
  const resolveAgent = input.resolveAgent ?? defaultAgentIdentity;

  const projectTitleByKey = new Map<string, string>();
  for (const project of input.projects) {
    projectTitleByKey.set(`${project.environmentId}:${project.id}`, project.title);
  }

  const roomByThreadKey = new Map<string, { readonly id: string; readonly name: string }>();
  for (const room of input.groupRooms ?? []) {
    for (const participant of room.participants) {
      if (!participant.threadRef) continue;
      const key = `${participant.threadRef.environmentId}:${participant.threadRef.threadId}`;
      roomByThreadKey.set(key, { id: room.id, name: room.name });
    }
  }

  interface Entry {
    readonly key: string;
    readonly thread: T;
    readonly projectKey: string;
    readonly projectTitle: string | null;
    readonly agentId: string;
    readonly agentLabel: string;
    readonly ownStatus: PanoramicThreadStatus;
    readonly parentKey: string | null;
    readonly updatedAtMs: number;
  }

  const entriesByKey = new Map<string, Entry>();
  const assistantsByKey = new Map<string, T>();

  for (const thread of input.threads) {
    if (thread.deletedAt != null) continue;
    if (thread.assistantProfile !== undefined) {
      assistantsByKey.set(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread);
    }
    const ownStatus = classifyPanoramicThreadStatus(thread, { includeArchived });
    if (ownStatus === null) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const agent = resolveAgent(thread);
    entriesByKey.set(key, {
      key,
      thread,
      projectKey,
      projectTitle: projectTitleByKey.get(projectKey) ?? null,
      agentId: agent.id,
      agentLabel: agent.label,
      ownStatus,
      parentKey: resolveChildParentKey(thread),
      updatedAtMs: Math.max(parseTimestampMs(thread.updatedAt), parseTimestampMs(thread.createdAt)),
    });
  }

  const childrenByParent = new Map<string, Entry[]>();
  const attachedChildren = new Set<string>();

  for (const entry of entriesByKey.values()) {
    if (
      entry.parentKey === null ||
      !entriesByKey.has(entry.parentKey) ||
      entry.parentKey === entry.key
    ) {
      continue;
    }
    let cursorKey: string | null = entry.parentKey;
    let createsCycle = false;
    const seen = new Set<string>([entry.key]);
    while (cursorKey !== null) {
      if (seen.has(cursorKey)) {
        createsCycle = true;
        break;
      }
      seen.add(cursorKey);
      cursorKey = entriesByKey.get(cursorKey)?.parentKey ?? null;
    }
    if (createsCycle) continue;

    attachedChildren.add(entry.key);
    const list = childrenByParent.get(entry.parentKey);
    if (list) list.push(entry);
    else childrenByParent.set(entry.parentKey, [entry]);
  }

  const collectDescendants = (parentKey: string): Entry[] => {
    const collected: Entry[] = [];
    const queue = [...(childrenByParent.get(parentKey) ?? [])];
    for (let index = 0; index < queue.length; index += 1) {
      const child = queue[index]!;
      collected.push(child);
      const nested = childrenByParent.get(child.key);
      if (nested && nested.length > 0) {
        queue.push(...nested);
      }
    }
    return collected;
  };

  const agentCounts = new Map<string, { readonly label: string; count: number }>();
  const candidateSessions: PanoramicSessionItem<T>[] = [];
  let totalAvailableSessions = 0;

  for (const entry of entriesByKey.values()) {
    if (attachedChildren.has(entry.key)) continue;
    const descendants = collectDescendants(entry.key);
    // Keep never-used assistant profile stubs out of Sessions overview.
    if (descendants.length === 0 && isUnusedAssistantPlaceholder(entry.thread)) {
      continue;
    }
    totalAvailableSessions += 1;

    const existingAgent = agentCounts.get(entry.agentId);
    if (existingAgent) existingAgent.count += 1;
    else agentCounts.set(entry.agentId, { label: entry.agentLabel, count: 1 });

    let maxUpdatedAtMs = entry.updatedAtMs;
    let runningDesc = 0;
    let waitingDesc = 0;
    let needsYouDesc = 0;
    let errorDesc = 0;
    let doneDesc = 0;

    const parentPendingChildIds = new Set<string>();
    for (const task of entry.thread.pendingBackgroundTasks ?? []) {
      if (task.kind === "subagent" && task.childThreadId) {
        parentPendingChildIds.add(String(task.childThreadId));
      }
    }

    const childItems: PanoramicSessionChildItem<T>[] = descendants
      .map((child) => {
        const enriched = resolveEnrichedChildStatus({
          thread: child.thread,
          ownStatus: child.ownStatus,
          parentPendingChildIds,
          externalByChildId,
          swarmByName,
        });
        if (enriched.updatedAtMs > maxUpdatedAtMs) {
          maxUpdatedAtMs = enriched.updatedAtMs;
        }
        if (enriched.status.column === "running") runningDesc += 1;
        else if (enriched.status.column === "needs_you") needsYouDesc += 1;
        else if (enriched.status.column === "error") errorDesc += 1;
        else if (enriched.status.labelKey === "Phase WAITING") waitingDesc += 1;
        else doneDesc += 1;
        return {
          nodeId: `sub:${child.key}`,
          threadKey: child.key,
          thread: child.thread,
          status: enriched.status,
          bucket: columnToBucket(enriched.status.column),
          kind: resolveChildKind(child.thread),
          modelLabel: enriched.modelLabel,
          updatedAtMs: enriched.updatedAtMs,
        };
      })
      .toSorted((left, right) => {
        const rankDiff =
          columnPriorityRank(left.status.column) - columnPriorityRank(right.status.column);
        if (rankDiff !== 0) return rankDiff;
        const waitingDiff =
          Number(right.status.labelKey === "Phase WAITING") -
          Number(left.status.labelKey === "Phase WAITING");
        if (waitingDiff !== 0) return waitingDiff;
        if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
        return left.thread.id.localeCompare(right.thread.id);
      });

    if (!isWithinTimeRange(maxUpdatedAtMs, input.timeRange, input.nowMs)) {
      continue;
    }
    if (
      agentFilter !== null &&
      entry.agentId !== agentFilter &&
      !descendants.some((child) => child.agentId === agentFilter)
    ) {
      continue;
    }

    const rootMatchesQuery = matchesSingleThread(entry, normalizedQuery);
    const matchingChildKeys = new Set(
      descendants
        .filter((child) => matchesSingleThread(child, normalizedQuery))
        .map((child) => child.key),
    );
    if (normalizedQuery.length > 0 && !rootMatchesQuery && matchingChildKeys.size === 0) {
      continue;
    }

    const filteredChildren =
      normalizedQuery.length === 0 || rootMatchesQuery
        ? childItems
        : childItems.filter((child) => matchingChildKeys.has(child.threadKey));

    const effectiveColumn = deriveEffectiveColumn(entry.ownStatus.column, {
      total: descendants.length,
      running: runningDesc,
      needsYou: needsYouDesc,
      done: doneDesc + waitingDesc,
      error: errorDesc,
    });

    candidateSessions.push({
      nodeId: `session:${entry.key}`,
      threadKey: entry.key,
      thread: entry.thread,
      projectKey: entry.projectKey,
      projectTitle: entry.projectTitle,
      agentId: entry.agentId,
      agentLabel: entry.agentLabel,
      ownStatus: entry.ownStatus,
      effectiveColumn,
      effectiveBucket: columnToBucket(effectiveColumn),
      startedAt: entry.thread.createdAt ?? entry.thread.latestRun?.startedAt ?? null,
      updatedAt: entry.thread.updatedAt,
      effectiveUpdatedAtMs: maxUpdatedAtMs,
      subagents: filteredChildren,
      subagentSummary: {
        total: filteredChildren.length,
        running: filteredChildren.filter((child) => child.status.column === "running").length,
        waiting: filteredChildren.filter((child) => child.status.labelKey === "Phase WAITING")
          .length,
        needsYou: filteredChildren.filter((child) => child.status.column === "needs_you").length,
        error: filteredChildren.filter((child) => child.status.column === "error").length,
        done: filteredChildren.filter(
          (child) => child.status.column === "done" && child.status.labelKey !== "Phase WAITING",
        ).length,
      },
    });
  }

  let needsYouCount = 0;
  let runningCount = 0;
  let errorCount = 0;
  let doneCount = 0;
  for (const session of candidateSessions) {
    if (session.effectiveBucket === "needs_you") needsYouCount += 1;
    else if (session.effectiveBucket === "running") runningCount += 1;
    else if (session.effectiveBucket === "error") errorCount += 1;
    else doneCount += 1;
  }

  const visibleSessions = candidateSessions
    .filter((session) => matchesBucketFilter(session.effectiveBucket, statusFilter))
    .toSorted((left, right) => {
      const rankDiff =
        columnPriorityRank(left.effectiveColumn) - columnPriorityRank(right.effectiveColumn);
      if (rankDiff !== 0) return rankDiff;
      if (right.effectiveUpdatedAtMs !== left.effectiveUpdatedAtMs) {
        return right.effectiveUpdatedAtMs - left.effectiveUpdatedAtMs;
      }
      return left.thread.id.localeCompare(right.thread.id);
    });

  const groupsMap = new Map<
    string,
    {
      readonly key: string;
      readonly kind: PanoramicSessionGroup<T>["kind"];
      readonly title: string | null;
      readonly projectKey: string | null;
      readonly assistantThread: T | null;
      readonly sessions: PanoramicSessionItem<T>[];
    }
  >();

  for (const session of visibleSessions) {
    let groupKey: string;
    let kind: PanoramicSessionGroup<T>["kind"];
    let title: string | null;
    let projectKey: string | null = null;
    let assistantThread: T | null = null;

    if (input.groupBy === "project") {
      groupKey = `project:${session.projectKey}`;
      kind = "project";
      title = session.projectTitle;
      projectKey = session.projectKey;
    } else {
      const room = roomByThreadKey.get(session.threadKey);
      const assistantOwnerId =
        session.thread.assistantConversationOf ??
        (session.thread.assistantProfile !== undefined ? session.thread.id : undefined);
      const assistantOwnerKey =
        assistantOwnerId !== undefined
          ? scopedThreadKey(scopeThreadRef(session.thread.environmentId, assistantOwnerId))
          : null;
      const assistantOwner =
        assistantOwnerKey !== null ? (assistantsByKey.get(assistantOwnerKey) ?? null) : null;

      if (room !== undefined) {
        groupKey = `room:${room.id}`;
        kind = "room";
        title = room.name;
      } else if (assistantOwner !== null && assistantOwnerKey !== null) {
        groupKey = `assistant-conv:${assistantOwnerKey}`;
        kind = "assistant";
        title = assistantOwner.title.trim() || null;
        assistantThread = assistantOwner;
      } else if (session.thread.workflowRun != null) {
        groupKey = `workflow:${session.thread.workflowRun.workflow}`;
        kind = "workflow";
        title = session.thread.workflowRun.workflow;
      } else {
        groupKey = "standalone";
        kind = "standalone";
        title = null;
      }
    }

    const existing = groupsMap.get(groupKey);
    if (existing) {
      existing.sessions.push(session);
    } else {
      groupsMap.set(groupKey, {
        key: groupKey,
        kind,
        title,
        projectKey,
        assistantThread,
        sessions: [session],
      });
    }
  }

  const groups: PanoramicSessionGroup<T>[] = [...groupsMap.values()]
    .map((group) => ({
      nodeId: `group:${group.key}`,
      key: group.key,
      kind: group.kind,
      title: group.title,
      projectKey: group.projectKey,
      assistantThread: group.assistantThread,
      sessions: group.sessions,
      totalSessionCount: group.sessions.length,
    }))
    .toSorted((left, right) => {
      const leftTop = left.sessions[0];
      const rightTop = right.sessions[0];
      const leftRank = leftTop ? columnPriorityRank(leftTop.effectiveColumn) : 4;
      const rightRank = rightTop ? columnPriorityRank(rightTop.effectiveColumn) : 4;
      if (leftRank !== rightRank) return leftRank - rightRank;
      const leftUpdated = leftTop?.effectiveUpdatedAtMs ?? 0;
      const rightUpdated = rightTop?.effectiveUpdatedAtMs ?? 0;
      if (rightUpdated !== leftUpdated) return rightUpdated - leftUpdated;
      return (left.title ?? left.key).localeCompare(right.title ?? right.key);
    });

  const edges: PanoramicFlowEdge[] = [];
  let totalSubagents = 0;
  let runningSubagents = 0;

  for (const group of groups) {
    for (const session of group.sessions) {
      const sessionOwnRunning = session.ownStatus.column === "running";
      const sessionBranchRunning = sessionOwnRunning || session.subagentSummary.running > 0;
      edges.push({
        id: `${group.nodeId}->${session.nodeId}`,
        fromNodeId: group.nodeId,
        toNodeId: session.nodeId,
        stage: "left-to-mid",
        isRunning: sessionBranchRunning,
      });
      for (const child of session.subagents) {
        const childRunning = child.status.column === "running";
        totalSubagents += 1;
        if (childRunning) {
          runningSubagents += 1;
        }
        edges.push({
          id: `${session.nodeId}->${child.nodeId}`,
          fromNodeId: session.nodeId,
          toNodeId: child.nodeId,
          stage: "mid-to-right",
          isRunning: childRunning,
        });
      }
    }
  }

  const agentOptions: PanoramicAgentOption[] = [...agentCounts.entries()]
    .map(([id, info]) => ({ id, label: info.label, count: info.count }))
    .toSorted((left, right) => right.count - left.count || left.label.localeCompare(right.label));

  return {
    groups,
    edges,
    kpi: {
      total: candidateSessions.length,
      needsYou: needsYouCount,
      running: runningCount,
      error: errorCount,
      done: doneCount,
    },
    totalGroups: groups.length,
    totalSessions: visibleSessions.length,
    totalSubagents,
    runningSubagents,
    agentOptions,
    totalAvailableSessions,
  };
}

export function buildAssistantsPanoramicData<T extends PanoramicThreadInput>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "id" | "title">[];
  readonly externalSubagentStatuses?: readonly PanoramicExternalSubagentStatus[] | undefined;
  readonly swarmMembers?: readonly PanoramicSwarmMemberStatus[] | undefined;
  readonly timeRange: PanoramicTimeRange;
  readonly includeAssistantChats: boolean;
  readonly includeIdleAssistants: boolean;
  readonly includeArchived?: boolean | undefined;
  readonly statusFilter?: PanoramicBucketFilter | undefined;
  readonly query?: string | undefined;
  readonly nowMs: number;
}): AssistantsPanoramicResult<T> {
  const externalByChildId = indexExternalSubagents(input.externalSubagentStatuses);
  const swarmByName = indexSwarmMembers(input.swarmMembers);
  const includeArchived = input.includeArchived === true;
  const statusFilter: PanoramicBucketFilter = input.statusFilter ?? "all";
  const normalizedQuery = (input.query ?? "").trim().toLowerCase();

  const projectTitleByKey = new Map<string, string>();
  for (const project of input.projects) {
    projectTitleByKey.set(`${project.environmentId}:${project.id}`, project.title);
  }

  const nonDeleted = input.threads.filter(
    (thread) => thread.deletedAt == null && (includeArchived || thread.archivedAt == null),
  );

  const assistants = nonDeleted
    .filter((thread) => thread.assistantProfile !== undefined)
    .toSorted((left, right) => {
      const butlerDiff =
        Number(right.assistantProfile?.kind === "butler") -
        Number(left.assistantProfile?.kind === "butler");
      if (butlerDiff !== 0) return butlerDiff;
      const timeDiff = parseTimestampMs(right.updatedAt) - parseTimestampMs(left.updatedAt);
      if (timeDiff !== 0) return timeDiff;
      return left.title.localeCompare(right.title);
    });

  const conversationsByAssistantKey = new Map<string, T[]>();
  const childrenByParentKey = new Map<string, T[]>();

  for (const thread of nonDeleted) {
    if (thread.assistantConversationOf !== undefined) {
      const ownerKey = scopedThreadKey(
        scopeThreadRef(thread.environmentId, thread.assistantConversationOf),
      );
      const list = conversationsByAssistantKey.get(ownerKey);
      if (list) list.push(thread);
      else conversationsByAssistantKey.set(ownerKey, [thread]);
    }
    const parentKey = resolveChildParentKey(thread);
    if (parentKey !== null) {
      const list = childrenByParentKey.get(parentKey);
      if (list) list.push(thread);
      else childrenByParentKey.set(parentKey, [thread]);
    }
  }

  const allAssistantHistoryKeys = new Set<string>();
  for (const assistant of assistants) {
    const aKey = scopedThreadKey(scopeThreadRef(assistant.environmentId, assistant.id));
    allAssistantHistoryKeys.add(aKey);
    for (const conv of conversationsByAssistantKey.get(aKey) ?? []) {
      allAssistantHistoryKeys.add(scopedThreadKey(scopeThreadRef(conv.environmentId, conv.id)));
    }
  }

  interface CandidateSession {
    readonly thread: T;
    readonly threadKey: string;
    readonly assistantKey: string;
    readonly kind: "assistant_chat" | "delegated_task";
    readonly projectKey: string;
    readonly projectTitle: string | null;
    readonly initiatorKey: string;
    readonly initiatorKind: "user" | "project";
    readonly initiatorTitle: string | null;
    readonly initiatorProjectKey: string | null;
    readonly status: PanoramicThreadStatus;
    readonly bucket: PanoramicBucket;
    readonly updatedAtMs: number;
  }

  const sessionsByAssistantKey = new Map<string, CandidateSession[]>();
  const allCandidates: CandidateSession[] = [];
  let activeAssistantCount = 0;

  for (const assistant of assistants) {
    const assistantKey = scopedThreadKey(scopeThreadRef(assistant.environmentId, assistant.id));
    const assistantProjectKey = `${assistant.environmentId}:${assistant.projectId}`;
    const history = [assistant, ...(conversationsByAssistantKey.get(assistantKey) ?? [])];
    const rawItems: { readonly thread: T; readonly kind: "assistant_chat" | "delegated_task" }[] =
      [];
    const seen = new Set<string>();

    if (input.includeAssistantChats) {
      for (const conv of history) {
        if (conv === assistant && isUnusedAssistantPlaceholder(conv)) {
          continue;
        }
        const key = scopedThreadKey(scopeThreadRef(conv.environmentId, conv.id));
        if (seen.has(key)) continue;
        seen.add(key);
        rawItems.push({ thread: conv, kind: "assistant_chat" });
      }
    }

    const queue = history.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const visitedDelegated = new Set<string>(allAssistantHistoryKeys);
    for (let index = 0; index < queue.length; index += 1) {
      const parentKey = queue[index]!;
      for (const child of childrenByParentKey.get(parentKey) ?? []) {
        const childKey = scopedThreadKey(scopeThreadRef(child.environmentId, child.id));
        if (visitedDelegated.has(childKey)) continue;
        visitedDelegated.add(childKey);
        queue.push(childKey);
        if (!seen.has(childKey)) {
          seen.add(childKey);
          rawItems.push({ thread: child, kind: "delegated_task" });
        }
      }
    }

    const matched: CandidateSession[] = [];
    const emptyPendingChildIds = new Set<string>();
    for (const item of rawItems) {
      const ownStatus = classifyPanoramicThreadStatus(item.thread, { includeArchived });
      if (ownStatus === null) continue;
      const enriched =
        item.kind === "delegated_task"
          ? resolveEnrichedChildStatus({
              thread: item.thread,
              ownStatus,
              parentPendingChildIds: emptyPendingChildIds,
              externalByChildId,
              swarmByName,
            })
          : null;
      const status = enriched?.status ?? ownStatus;
      const updatedAtMs =
        enriched?.updatedAtMs ??
        Math.max(parseTimestampMs(item.thread.updatedAt), parseTimestampMs(item.thread.createdAt));
      if (!isWithinTimeRange(updatedAtMs, input.timeRange, input.nowMs)) continue;

      const projectKey = `${item.thread.environmentId}:${item.thread.projectId}`;
      const projectTitle = projectTitleByKey.get(projectKey) ?? null;
      const isDistinctProject =
        item.kind === "delegated_task" &&
        projectKey !== assistantProjectKey &&
        projectTitle !== null;
      const initiatorKey = isDistinctProject ? `project:${projectKey}` : "user:me";
      const initiatorKind = isDistinctProject ? "project" : "user";
      const initiatorTitle = isDistinctProject ? projectTitle : null;

      if (normalizedQuery.length > 0) {
        const fields = [
          item.thread.title,
          assistant.title,
          assistant.assistantProfile?.role ?? "",
          item.thread.modelSelection?.model ?? "",
          assistant.modelSelection?.model ?? "",
          projectTitle ?? "",
        ];
        if (!fields.some((field) => field.toLowerCase().includes(normalizedQuery))) {
          continue;
        }
      }

      matched.push({
        thread: item.thread,
        threadKey: scopedThreadKey(scopeThreadRef(item.thread.environmentId, item.thread.id)),
        assistantKey,
        kind: item.kind,
        projectKey,
        projectTitle,
        initiatorKey,
        initiatorKind,
        initiatorTitle,
        initiatorProjectKey: isDistinctProject ? projectKey : null,
        status,
        bucket: columnToBucket(status.column),
        updatedAtMs,
      });
    }

    matched.sort((left, right) => {
      const rankDiff =
        columnPriorityRank(left.status.column) - columnPriorityRank(right.status.column);
      if (rankDiff !== 0) return rankDiff;
      if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
      return left.thread.id.localeCompare(right.thread.id);
    });

    if (matched.length > 0) {
      activeAssistantCount += 1;
    }
    sessionsByAssistantKey.set(assistantKey, matched);
    allCandidates.push(...matched);
  }

  let needsYouCount = 0;
  let runningCount = 0;
  let errorCount = 0;
  let doneCount = 0;
  for (const session of allCandidates) {
    if (session.bucket === "needs_you") needsYouCount += 1;
    else if (session.bucket === "running") runningCount += 1;
    else if (session.bucket === "error") errorCount += 1;
    else doneCount += 1;
  }

  const initiatorMutable = new Map<
    string,
    {
      readonly key: string;
      readonly kind: "user" | "project";
      readonly title: string | null;
      readonly projectKey: string | null;
      sessionCount: number;
    }
  >();

  const rows: PanoramicAssistantRow<T>[] = [];
  const edges: PanoramicFlowEdge[] = [];
  const leftEdgeSet = new Set<string>();
  let visibleSessionCount = 0;

  for (const assistant of assistants) {
    const assistantKey = scopedThreadKey(scopeThreadRef(assistant.environmentId, assistant.id));
    const assistantNodeId = `assistant:${assistantKey}`;
    const candidateList = sessionsByAssistantKey.get(assistantKey) ?? [];
    const filteredSessions = candidateList.filter((session) =>
      matchesBucketFilter(session.bucket, statusFilter),
    );

    const assistantMatchesQuery =
      normalizedQuery.length === 0 ||
      [
        assistant.title,
        assistant.assistantProfile?.role ?? "",
        assistant.modelSelection?.model ?? "",
      ].some((field) => field.toLowerCase().includes(normalizedQuery));

    const shouldShowIdle =
      input.includeIdleAssistants && statusFilter === "all" && assistantMatchesQuery;

    if (filteredSessions.length === 0 && !shouldShowIdle) {
      continue;
    }

    let derivedStatus: PanoramicThreadStatus = classifyPanoramicThreadStatus(assistant, {
      includeArchived,
    }) ?? {
      column: "done",
      labelKey: "Idle",
    };
    if (filteredSessions.length > 0) {
      const topSession = filteredSessions[0]!;
      derivedStatus = topSession.status;
    }

    const runningInitiatorKeys = new Set<string>();
    for (const session of filteredSessions) {
      if (session.status.column === "running") {
        runningInitiatorKeys.add(session.initiatorKey);
      }
    }

    const rowSessions: PanoramicAssistantSessionItem<T>[] = filteredSessions.map((session) => {
      const initiatorNodeId = `initiator:${session.initiatorKey}`;
      const existingInit = initiatorMutable.get(session.initiatorKey);
      if (existingInit) {
        existingInit.sessionCount += 1;
      } else {
        initiatorMutable.set(session.initiatorKey, {
          key: session.initiatorKey,
          kind: session.initiatorKind,
          title: session.initiatorTitle,
          projectKey: session.initiatorProjectKey,
          sessionCount: 1,
        });
      }

      const leftEdgeId = `${initiatorNodeId}->${assistantNodeId}`;
      if (!leftEdgeSet.has(leftEdgeId)) {
        leftEdgeSet.add(leftEdgeId);
        edges.push({
          id: leftEdgeId,
          fromNodeId: initiatorNodeId,
          toNodeId: assistantNodeId,
          stage: "left-to-mid",
          isRunning: runningInitiatorKeys.has(session.initiatorKey),
        });
      }

      const sessionNodeId = `asession:${assistantKey}:${session.threadKey}`;
      edges.push({
        id: `${assistantNodeId}->${sessionNodeId}`,
        fromNodeId: assistantNodeId,
        toNodeId: sessionNodeId,
        stage: "mid-to-right",
        initiatorNodeId,
        isRunning: session.status.column === "running",
      });
      visibleSessionCount += 1;

      return {
        nodeId: sessionNodeId,
        threadKey: session.threadKey,
        thread: session.thread,
        assistantKey,
        initiatorNodeId,
        kind: session.kind,
        projectKey: session.projectKey,
        projectTitle: session.projectTitle,
        status: session.status,
        bucket: session.bucket,
        startedAt: session.thread.createdAt ?? session.thread.latestRun?.startedAt ?? null,
        updatedAt: session.thread.updatedAt,
        updatedAtMs: session.updatedAtMs,
      };
    });

    rows.push({
      nodeId: assistantNodeId,
      assistantKey,
      assistant,
      status: derivedStatus,
      bucket: columnToBucket(derivedStatus.column),
      sessions: rowSessions,
      totalMatchingSessions: candidateList.length,
      isActiveInPeriod: candidateList.length > 0,
    });
  }

  const initiators: PanoramicInitiatorNode[] = [...initiatorMutable.values()]
    .map((item) => ({
      nodeId: `initiator:${item.key}`,
      key: item.key,
      kind: item.kind,
      title: item.title,
      projectKey: item.projectKey,
      sessionCount: item.sessionCount,
    }))
    .toSorted(
      (left, right) =>
        Number(right.kind === "user") - Number(left.kind === "user") ||
        right.sessionCount - left.sessionCount ||
        (left.title ?? left.key).localeCompare(right.title ?? right.key),
    );

  return {
    initiators,
    assistants: rows,
    edges,
    initiatorCount: initiators.length,
    activeAssistantCount,
    totalAssistantCount: assistants.length,
    kpi: {
      total: allCandidates.length,
      needsYou: needsYouCount,
      running: runningCount,
      error: errorCount,
      done: doneCount,
    },
    visibleSessionCount,
  };
}

export function formatCompactRelativeTime(
  isoTimestamp: string | null | undefined,
  nowMs: number,
  locale: UiLocale,
): string {
  const targetMs = parseTimestampMs(isoTimestamp);
  if (targetMs <= 0) return "";
  const deltaSeconds = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (deltaSeconds < 45) return overviewText("Just now", undefined, locale);
  const minutes = Math.max(1, Math.floor(deltaSeconds / 60));
  if (minutes < 60) return overviewText("{count}m ago", { count: minutes }, locale);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return overviewText("{count}h ago", { count: hours }, locale);
  const days = Math.floor(hours / 24);
  if (days < 30) return overviewText("{count}d ago", { count: days }, locale);
  const months = Math.floor(days / 30);
  return overviewText("{count}mo ago", { count: months }, locale);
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

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
};

export function panoramicModelPresentation(
  selection: EnvironmentThreadShell["modelSelection"] | null | undefined,
  models: readonly ServerProviderModel[] = [],
) {
  const raw = selection?.model;
  const model = models.find(
    (entry) => entry.slug === raw || (raw !== undefined && entry.aliases?.includes(raw)),
  );
  const effort = extractModelEffort(selection);
  return {
    modelDisplayName: model ? getDisplayModelName(model) : shortModelName(raw),
    effortLabel:
      (selection && model
        ? formatModelSelectionEffort({ ...selection, model: model.slug }, models)
        : null) ?? (effort ? (EFFORT_LABELS[effort] ?? null) : null),
  };
}
