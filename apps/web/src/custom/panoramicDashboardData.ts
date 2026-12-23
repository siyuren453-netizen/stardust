import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

import {
  classifyPanoramicThreadStatus,
  columnPriorityRank,
  columnToBucket,
  defaultAgentIdentity,
  deriveEffectiveColumn,
  indexExternalSubagents,
  indexSwarmMembers,
  isUnusedAssistantPlaceholder,
  matchesBucketFilter,
  matchesSingleThread,
  resolveChildKind,
  resolveChildParentKey,
  resolveEnrichedChildStatus,
} from "./panoramicDashboardThreadState";
import { isWithinTimeRange, parseTimestampMs } from "./panoramicDashboardTime";
import type {
  AssistantsPanoramicResult,
  PanoramicAgentOption,
  PanoramicAssistantRow,
  PanoramicAssistantSessionItem,
  PanoramicBucket,
  PanoramicBucketFilter,
  PanoramicExternalSubagentStatus,
  PanoramicFlowEdge,
  PanoramicGroupRoomInput,
  PanoramicInitiatorNode,
  PanoramicSessionChildItem,
  PanoramicSessionGroup,
  PanoramicSessionGroupBy,
  PanoramicSessionItem,
  PanoramicSwarmMemberStatus,
  PanoramicThreadInput,
  PanoramicThreadStatus,
  PanoramicTimeRange,
  SessionsPanoramicResult,
} from "./panoramicDashboardTypes";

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
      const isChildSubtask =
        session.thread.delegatedFrom != null ||
        session.thread.lineage?.relationshipToParent === "subagent" ||
        session.thread.lineage?.sideChat === true;
      const assistantOwnerId = isChildSubtask
        ? undefined
        : (session.thread.assistantConversationOf ??
          (session.thread.assistantProfile !== undefined ? session.thread.id : undefined));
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
    if (
      thread.assistantConversationOf !== undefined &&
      thread.delegatedFrom == null &&
      thread.lineage?.relationshipToParent !== "subagent" &&
      thread.lineage?.sideChat !== true
    ) {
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
