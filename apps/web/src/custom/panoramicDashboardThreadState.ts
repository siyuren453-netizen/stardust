import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";

import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { shortModelName } from "./panoramicDashboardModel";
import { parseTimestampMs } from "./panoramicDashboardTime";
import type {
  PanoramicBucket,
  PanoramicBucketFilter,
  PanoramicColumnId,
  PanoramicDescendantCounts,
  PanoramicExternalSubagentStatus,
  PanoramicSwarmMemberStatus,
  PanoramicThreadInput,
  PanoramicThreadStatus,
} from "./panoramicDashboardTypes";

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

export function columnToBucket(column: PanoramicColumnId): PanoramicBucket {
  if (column === "running") return "running";
  if (column === "needs_you") return "needs_you";
  if (column === "error") return "error";
  return "done";
}

export function resolveChildParentKey(thread: PanoramicThreadInput): string | null {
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

export function resolveChildKind(thread: PanoramicThreadInput): "subagent" | "child_session" {
  if (thread.lineage?.sideChat === true || thread.lineage?.workflowStep === true) {
    return "child_session";
  }
  return "subagent";
}

export function isUnusedAssistantPlaceholder(thread: PanoramicThreadInput): boolean {
  if (thread.assistantProfile === undefined) return false;
  return (
    thread.latestRun === null &&
    (thread.latestUserMessageAt ?? null) === null &&
    thread.assistantReply === undefined &&
    (thread.visibleItemCount ?? 0) === 0
  );
}

export function columnPriorityRank(column: PanoramicColumnId): number {
  if (column === "needs_you") return 0;
  if (column === "error") return 1;
  if (column === "running") return 2;
  return 3;
}

export function deriveEffectiveColumn(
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

export function matchesSingleThread<T extends PanoramicThreadInput>(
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

export function matchesBucketFilter(
  bucket: PanoramicBucket,
  filter: PanoramicBucketFilter,
): boolean {
  return filter === "all" || bucket === filter;
}

export function defaultAgentIdentity(thread: PanoramicThreadInput): {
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

export function indexExternalSubagents(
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

export function indexSwarmMembers(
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

export function resolveEnrichedChildStatus(input: {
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
