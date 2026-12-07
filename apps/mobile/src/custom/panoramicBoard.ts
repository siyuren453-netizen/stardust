import {
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2RunStatus,
  type ServerProvider,
} from "@t3tools/contracts";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";
import { formatMobileModelDisplayName } from "../lib/modelOptions";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";
import {
  BOARD_NO_PROJECT_KEY,
  boardShortTitle,
  classifyBoardStatus,
  classifySwarmMemberState,
  isNoProjectLabel,
  parseTimestampMs,
  type BoardBucket,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardStatusInfo,
  type BoardSwarmMemberState,
  type BoardSwarmStatus,
} from "./panoramicBoardLabels";

export {
  BOARD_NO_PROJECT_KEY,
  boardShortModelName,
  boardShortTitle,
  boardStatus,
  classifyBoardStatus,
  classifySwarmMemberState,
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  isNoProjectLabel,
  projectDisplayName,
  summarizeBoardError,
  type BoardBucket,
  type BoardErrorSummary,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardStatusInfo,
  type BoardSwarmMemberState,
  type BoardSwarmStatus,
} from "./panoramicBoardLabels";

const DAY_MS = 86_400_000;

export interface BoardChildItem {
  readonly threadKey: string;
  readonly parentKey: string;
  readonly parentShortTitle: string;
  readonly depth: number;
  readonly relation: BoardRelationKind;
  readonly thread: EnvironmentThreadShell;
  readonly status: BoardStatus;
  readonly statusLabel: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly isScratchProject: boolean;
  readonly modelLabel: string | null;
  readonly updatedAtMs: number;
}

export interface BoardItem {
  readonly threadKey: string;
  readonly thread: EnvironmentThreadShell;
  readonly ownStatus: BoardStatus;
  readonly status: BoardStatus;
  readonly statusLabel: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly isScratchProject: boolean;
  readonly modelLabel: string | null;
  readonly updatedAtMs: number;
  readonly effectiveUpdatedAtMs: number;
  readonly children: readonly EnvironmentThreadShell[];
  readonly childItems: readonly BoardChildItem[];
  readonly activeChildren: number;
  readonly needsYouChildren: number;
  readonly errorChildren: number;
}

export interface BoardDelegationTree {
  readonly root: BoardItem;
  readonly children: readonly BoardChildItem[];
  readonly totalChildren: number;
  readonly runningChildren: number;
  readonly needsYouChildren: number;
  readonly errorChildren: number;
  readonly doneChildren: number;
}

export interface BoardProjectOption {
  readonly projectKey: string;
  readonly name: string;
  readonly count: number;
}

export interface BoardCounts {
  readonly total: number;
  readonly needsYou: number;
  readonly running: number;
  readonly done: number;
  readonly error: number;
}

export interface PanoramicBoardResult {
  readonly counts: BoardCounts;
  readonly items: readonly BoardItem[];
  readonly delegationTrees: readonly BoardDelegationTree[];
  readonly projectOptions: readonly BoardProjectOption[];
  readonly totalActiveSubagents: number;
}

export const EMPTY_PANORAMIC_BOARD: PanoramicBoardResult = {
  counts: { total: 0, needsYou: 0, running: 0, done: 0, error: 0 },
  items: [],
  delegationTrees: [],
  projectOptions: [],
  totalActiveSubagents: 0,
};

type BoardProviderCatalog = ReadonlyArray<{
  readonly instanceId: ServerProvider["instanceId"];
  readonly models: ReadonlyArray<
    Pick<ServerProvider["models"][number], "slug" | "aliases" | "name">
  >;
}>;

export interface BoardSubagentStatusRecord {
  readonly environmentId: string;
  readonly subagentId: string;
  readonly parentThreadId: string;
  readonly childThreadId: string;
  readonly origin: string;
  readonly status: string;
  readonly title: string | null;
  readonly role: string | null;
  readonly providerInstanceId: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string;
}

export interface BuildPanoramicBoardInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly Pick<
    EnvironmentProject,
    "environmentId" | "id" | "title" | "isScratch"
  >[];
  readonly subagentStatuses?: readonly BoardSubagentStatusRecord[] | undefined;
  readonly providersByEnvironment?: ReadonlyMap<string, BoardProviderCatalog> | undefined;
  readonly range: BoardRange;
  readonly bucket: BoardBucket;
  readonly environmentId?: string | null | undefined;
  readonly environmentLabels?:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | undefined;
  readonly projectKey?: string | null | undefined;
  readonly query?: string | undefined;
  readonly now?: number | undefined;
  readonly resolve?: MessageResolver | undefined;
}

export function boardThreadKey(environmentId: string, threadId: string): string {
  return JSON.stringify([environmentId, threadId]);
}

export function boardProjectKey(environmentId: string, projectId: string): string {
  return JSON.stringify([environmentId, projectId]);
}

export function boardThreadModelName(
  thread: EnvironmentThreadShell,
  providers: BoardProviderCatalog = [],
): string | null {
  const selection = thread.modelSelection;
  if (!selection) return null;
  const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
  const model = provider?.models.find(
    ({ slug, aliases }) => slug === selection.model || aliases?.includes(selection.model),
  );
  return formatMobileModelDisplayName(selection.model, model);
}

export function boardParentKey(thread: EnvironmentThreadShell): string | null {
  if (thread.delegatedFrom != null) {
    return boardThreadKey(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId);
  }
  const lineage = thread.lineage;
  if (
    lineage.parentThreadId !== null &&
    (lineage.relationshipToParent === "subagent" ||
      lineage.sideChat === true ||
      lineage.workflowStep === true)
  ) {
    return boardThreadKey(thread.environmentId, lineage.parentThreadId);
  }
  if (thread.assistantConversationOf !== undefined) {
    return boardThreadKey(thread.environmentId, thread.assistantConversationOf);
  }
  return null;
}

export function boardRelationKind(thread: EnvironmentThreadShell): BoardRelationKind {
  if (thread.delegatedFrom != null) return "delegated";
  if (thread.lineage.sideChat === true) return "side_chat";
  if (thread.lineage.workflowStep === true) return "workflow_step";
  if (thread.lineage.relationshipToParent === "subagent") return "subagent";
  return "assistant_conversation";
}

function rangeCutoffMs(range: BoardRange, now: number): number {
  if (range === "all") return -Infinity;
  if (range === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  return now - (range === "7d" ? 7 : 30) * DAY_MS;
}

function statusPriority(status: BoardStatus): number {
  if (status === "needs_you") return 0;
  if (status === "error") return 1;
  if (status === "running") return 2;
  return 3;
}

function isUnusedAssistantPlaceholder(thread: EnvironmentThreadShell): boolean {
  if (thread.assistantProfile === undefined) return false;
  return (
    thread.latestRun === null &&
    thread.latestUserMessageAt === null &&
    thread.assistantReply === undefined &&
    thread.visibleItemCount === 0
  );
}

function deriveEffectiveStatus(
  own: BoardStatusInfo,
  children: readonly BoardChildItem[],
  resolve: MessageResolver = m,
): BoardStatusInfo {
  if (own.status === "needs_you") return own;
  const childNeedsYou = children.find((child) => child.status === "needs_you");
  if (childNeedsYou) return { status: "needs_you", label: childNeedsYou.statusLabel };
  if (own.status === "running") return own;
  if (own.status === "error") return own;
  const childRunning = children.find((child) => child.status === "running");
  if (childRunning) return { status: "running", label: resolve(msg("Subtasks running")) };
  const childError = children.find((child) => child.status === "error");
  if (childError) return { status: "error", label: resolve(msg("Subtask error")) };
  return own;
}

function matchesQuery(
  thread: EnvironmentThreadShell,
  projectName: string,
  environmentLabel: string | null,
  normalizedQuery: string,
  resolve: MessageResolver = m,
): boolean {
  if (normalizedQuery.length === 0) return true;
  const haystacks = [
    thread.title,
    displayThreadTitle(thread.title, resolve),
    projectName,
    environmentLabel ?? "",
    thread.branch ?? "",
    thread.modelSelection?.model ?? "",
    thread.runtime?.providerName ?? "",
    thread.runtime?.lastError ?? "",
    thread.goal?.objective ?? "",
    thread.assistantReply?.text ?? "",
    thread.assistantProfile?.role ?? "",
  ];
  return haystacks.some((field) => field.toLocaleLowerCase().includes(normalizedQuery));
}

function readEnvironmentLabel(
  labels: ReadonlyMap<string, string> | Readonly<Record<string, string>> | undefined,
  environmentId: string,
): string | null {
  if (!labels) return null;
  const raw =
    labels instanceof Map
      ? labels.get(environmentId)
      : (labels as Readonly<Record<string, string>>)[environmentId];
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function matchesBucket(status: BoardStatus, bucket: BoardBucket): boolean {
  if (bucket === "all") return true;
  return status === bucket;
}

function matchesProjectFilter(
  itemProjectKey: string,
  isScratchProject: boolean,
  filterKey: string | null | undefined,
): boolean {
  if (!filterKey) return true;
  if (filterKey === BOARD_NO_PROJECT_KEY) {
    return isScratchProject;
  }
  return itemProjectKey === filterKey;
}

interface IndexedEntry {
  readonly threadKey: string;
  readonly thread: EnvironmentThreadShell;
  readonly ownStatus: BoardStatusInfo;
  readonly projectKey: string;
  readonly projectName: string;
  readonly isScratchProject: boolean;
  readonly parentKey: string | null;
  readonly updatedAtMs: number;
}

function mapSubagentStatusToRunState(rawStatus: string): {
  readonly runtimeStatus: OrchestrationV2RunStatus | "idle";
  readonly latestRunStatus: OrchestrationV2RunStatus;
} {
  const normalized = rawStatus.trim().toLowerCase();
  if (normalized === "pending" || normalized === "starting") {
    return { runtimeStatus: "starting", latestRunStatus: "starting" };
  }
  if (normalized === "running" || normalized === "working") {
    return { runtimeStatus: "running", latestRunStatus: "running" };
  }
  if (normalized === "waiting") {
    return { runtimeStatus: "waiting", latestRunStatus: "waiting" };
  }
  if (normalized === "failed" || normalized === "error") {
    return { runtimeStatus: "failed", latestRunStatus: "failed" };
  }
  if (normalized === "cancelled" || normalized === "interrupted" || normalized === "killed") {
    return { runtimeStatus: "idle", latestRunStatus: "interrupted" };
  }
  return { runtimeStatus: "idle", latestRunStatus: "completed" };
}

function synthesizeSubagentThreadShell(
  record: BoardSubagentStatusRecord,
  anchor: EnvironmentThreadShell,
  resolve: MessageResolver = m,
): EnvironmentThreadShell {
  const childId = ThreadId.make(record.childThreadId);
  const parentId = ThreadId.make(record.parentThreadId);
  const resolvedProviderInstanceId =
    record.providerInstanceId && record.providerInstanceId.trim().length > 0
      ? ProviderInstanceId.make(record.providerInstanceId.trim())
      : anchor.providerInstanceId;
  const title = record.title?.trim() || record.role?.trim() || resolve(msg("Subtask"));
  const createdAt =
    record.startedAt && parseTimestampMs(record.startedAt) > 0
      ? record.startedAt
      : record.updatedAt && parseTimestampMs(record.updatedAt) > 0
        ? record.updatedAt
        : anchor.createdAt;
  const updatedAt =
    record.updatedAt && parseTimestampMs(record.updatedAt) > 0
      ? record.updatedAt
      : record.completedAt && parseTimestampMs(record.completedAt) > 0
        ? record.completedAt
        : createdAt;
  const { runtimeStatus, latestRunStatus } = mapSubagentStatusToRunState(record.status);
  const roleHint =
    record.role && record.role.trim().length > 0 && record.role.trim() !== title
      ? record.role.trim()
      : null;

  return {
    ...anchor,
    id: childId,
    title,
    providerInstanceId: resolvedProviderInstanceId,
    modelSelection: {
      instanceId: resolvedProviderInstanceId,
      model: "",
    },
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: anchor.lineage.rootThreadId,
      parentThreadId: parentId,
      relationshipToParent: "subagent",
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: {
      runId: RunId.make(`subagent:${record.subagentId}`),
      status: latestRunStatus,
      requestedAt: record.startedAt ?? createdAt,
      startedAt: record.startedAt ?? createdAt,
      completedAt: record.completedAt,
      assistantMessageId: null,
    },
    runtime: {
      status: runtimeStatus,
      activeRunId: null,
      activityStartedAt: record.startedAt,
      providerInstanceId: resolvedProviderInstanceId,
      providerName: roleHint,
      lastError: null,
      updatedAt,
    },
    blockedOnThreadWait: false,
    assistantProfile: undefined,
    assistantConversationOf: undefined,
    assistantReply: undefined,
    latestUserMessageAt: null,
    latestUserAuthoredMessageAt: null,
    pendingRequestCreatedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingUserInputAt: null,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [resolvedProviderInstanceId],
    goal: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt,
    updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    linkedPullRequest: null,
    branchPullRequest: null,
    issues: [],
    deletedAt: null,
  };
}

export function buildPanoramicBoard(input: BuildPanoramicBoardInput): PanoramicBoardResult {
  const resolve = input.resolve ?? m;
  const noProjectLabel = resolve(msg("No project"));
  const now = input.now ?? Date.now();
  const cutoff = rangeCutoffMs(input.range, now);
  const normalizedQuery = input.query?.trim().toLocaleLowerCase() ?? "";

  const projectMeta = new Map<string, { readonly name: string; readonly isScratch: boolean }>();
  for (const project of input.projects) {
    const isScratch = isNoProjectLabel(project.title, project.isScratch);
    projectMeta.set(boardProjectKey(project.environmentId, project.id), {
      name: isScratch ? noProjectLabel : project.title.trim(),
      isScratch,
    });
  }

  const excludedThreadKeys = new Set<string>();
  const activeThreads: EnvironmentThreadShell[] = [];
  for (const thread of input.threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) {
      excludedThreadKeys.add(boardThreadKey(thread.environmentId, thread.id));
    } else {
      activeThreads.push(thread);
    }
  }
  const entriesByKey = new Map<string, IndexedEntry>();
  for (const thread of activeThreads) {
    const threadKey = boardThreadKey(thread.environmentId, thread.id);
    const projectKey = boardProjectKey(thread.environmentId, thread.projectId);
    const meta = projectMeta.get(projectKey);
    entriesByKey.set(threadKey, {
      threadKey,
      thread,
      ownStatus: classifyBoardStatus(thread, resolve),
      projectKey,
      projectName: meta ? meta.name : noProjectLabel,
      isScratchProject: meta ? meta.isScratch : true,
      parentKey: boardParentKey(thread),
      updatedAtMs: Math.max(parseTimestampMs(thread.updatedAt), parseTimestampMs(thread.createdAt)),
    });
  }

  // Rehydrate completed/idle subagents omitted by the server shell stream's `omitIdleSubagents` trim
  // whenever they attach to an active thread present in the current board snapshot.
  if (input.subagentStatuses && input.subagentStatuses.length > 0) {
    const missingByKey = new Map<string, BoardSubagentStatusRecord>();
    for (const record of input.subagentStatuses) {
      const childId = record.childThreadId.trim();
      const parentId = record.parentThreadId.trim();
      if (!childId || !parentId || childId === parentId) continue;
      const childKey = boardThreadKey(record.environmentId, childId);
      if (
        entriesByKey.has(childKey) ||
        excludedThreadKeys.has(childKey) ||
        missingByKey.has(childKey)
      ) {
        continue;
      }
      missingByKey.set(childKey, record);
    }

    const anchorCache = new Map<string, IndexedEntry | null>();
    const resolveAnchor = (key: string, visiting: Set<string>): IndexedEntry | null => {
      if (anchorCache.has(key)) return anchorCache.get(key) ?? null;
      const direct = entriesByKey.get(key);
      if (direct) {
        anchorCache.set(key, direct);
        return direct;
      }
      if (excludedThreadKeys.has(key) || visiting.has(key)) {
        anchorCache.set(key, null);
        return null;
      }
      const candidate = missingByKey.get(key);
      if (!candidate) {
        anchorCache.set(key, null);
        return null;
      }
      visiting.add(key);
      const parentKey = boardThreadKey(candidate.environmentId, candidate.parentThreadId);
      const resolved = resolveAnchor(parentKey, visiting);
      visiting.delete(key);
      anchorCache.set(key, resolved);
      return resolved;
    };

    for (const [childKey, record] of missingByKey.entries()) {
      const anchor = resolveAnchor(childKey, new Set());
      if (!anchor) continue;
      const syntheticThread = synthesizeSubagentThreadShell(record, anchor.thread, resolve);
      const parentKey = boardThreadKey(record.environmentId, record.parentThreadId);
      entriesByKey.set(childKey, {
        threadKey: childKey,
        thread: syntheticThread,
        ownStatus: classifyBoardStatus(syntheticThread, resolve),
        projectKey: anchor.projectKey,
        projectName: anchor.projectName,
        isScratchProject: anchor.isScratchProject,
        parentKey,
        updatedAtMs: Math.max(
          parseTimestampMs(syntheticThread.updatedAt),
          parseTimestampMs(syntheticThread.createdAt),
        ),
      });
    }
  }

  const directChildrenByParent = new Map<string, IndexedEntry[]>();
  const attachedChildKeys = new Set<string>();
  for (const entry of entriesByKey.values()) {
    if (
      entry.parentKey === null ||
      entry.parentKey === entry.threadKey ||
      !entriesByKey.has(entry.parentKey)
    ) {
      continue;
    }
    const seen = new Set<string>([entry.threadKey]);
    let cursor: string | null = entry.parentKey;
    let hasCycle = false;
    while (cursor !== null) {
      if (seen.has(cursor)) {
        hasCycle = true;
        break;
      }
      seen.add(cursor);
      cursor = entriesByKey.get(cursor)?.parentKey ?? null;
    }
    if (hasCycle) continue;

    attachedChildKeys.add(entry.threadKey);
    const list = directChildrenByParent.get(entry.parentKey);
    if (list) list.push(entry);
    else directChildrenByParent.set(entry.parentKey, [entry]);
  }

  const compareChildEntries = (left: IndexedEntry, right: IndexedEntry): number => {
    const rankDiff = statusPriority(left.ownStatus.status) - statusPriority(right.ownStatus.status);
    if (rankDiff !== 0) return rankDiff;
    if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
    return left.thread.id.localeCompare(right.thread.id);
  };

  // DFS pre-order keeps each subtree contiguous beneath its parent while ordering siblings by urgency and recency.
  const collectChildItems = (rootKey: string): BoardChildItem[] => {
    const collected: BoardChildItem[] = [];
    const visited = new Set<string>([rootKey]);

    const visitChildren = (parentKey: string, depth: number) => {
      const directChildren = directChildrenByParent.get(parentKey);
      if (!directChildren || directChildren.length === 0) return;
      const rawParentTitle = entriesByKey.get(parentKey)?.thread.title;
      const parentShortTitle = boardShortTitle(
        rawParentTitle === undefined ? undefined : displayThreadTitle(rawParentTitle, resolve),
        22,
        resolve,
      );
      const sortedSiblings = [...directChildren].sort(compareChildEntries);
      for (const entry of sortedSiblings) {
        if (visited.has(entry.threadKey)) continue;
        visited.add(entry.threadKey);
        collected.push({
          threadKey: entry.threadKey,
          parentKey,
          parentShortTitle,
          depth,
          relation: boardRelationKind(entry.thread),
          thread: entry.thread,
          status: entry.ownStatus.status,
          statusLabel: entry.ownStatus.label,
          projectKey: entry.projectKey,
          projectName: entry.projectName,
          isScratchProject: entry.isScratchProject,
          modelLabel: boardThreadModelName(
            entry.thread,
            input.providersByEnvironment?.get(entry.thread.environmentId),
          ),
          updatedAtMs: entry.updatedAtMs,
        });
        visitChildren(entry.threadKey, depth + 1);
      }
    };

    visitChildren(rootKey, 1);
    return collected;
  };

  const rangeAndQueryMatched: BoardItem[] = [];
  for (const entry of entriesByKey.values()) {
    if (attachedChildKeys.has(entry.threadKey)) continue;
    if (input.environmentId && entry.thread.environmentId !== input.environmentId) {
      continue;
    }
    const allChildItems = collectChildItems(entry.threadKey);
    if (allChildItems.length === 0 && isUnusedAssistantPlaceholder(entry.thread)) {
      continue;
    }

    let effectiveUpdatedAtMs = entry.updatedAtMs;
    for (const child of allChildItems) {
      if (child.updatedAtMs > effectiveUpdatedAtMs) {
        effectiveUpdatedAtMs = child.updatedAtMs;
      }
    }
    if (input.range !== "all" && effectiveUpdatedAtMs < cutoff) {
      continue;
    }

    const rootEnvLabel = readEnvironmentLabel(input.environmentLabels, entry.thread.environmentId);
    const rootMatchesQuery = matchesQuery(
      entry.thread,
      entry.projectName,
      rootEnvLabel,
      normalizedQuery,
      resolve,
    );
    const matchingChildren =
      normalizedQuery.length === 0 || rootMatchesQuery
        ? allChildItems
        : allChildItems.filter((child) =>
            matchesQuery(
              child.thread,
              child.projectName,
              readEnvironmentLabel(input.environmentLabels, child.thread.environmentId),
              normalizedQuery,
              resolve,
            ),
          );
    if (normalizedQuery.length > 0 && !rootMatchesQuery && matchingChildren.length === 0) {
      continue;
    }

    const effective = deriveEffectiveStatus(entry.ownStatus, matchingChildren, resolve);
    rangeAndQueryMatched.push({
      threadKey: entry.threadKey,
      thread: entry.thread,
      ownStatus: entry.ownStatus.status,
      status: effective.status,
      statusLabel: effective.label,
      projectKey: entry.projectKey,
      projectName: entry.projectName,
      isScratchProject: entry.isScratchProject,
      modelLabel: boardThreadModelName(
        entry.thread,
        input.providersByEnvironment?.get(entry.thread.environmentId),
      ),
      updatedAtMs: entry.updatedAtMs,
      effectiveUpdatedAtMs,
      children: matchingChildren.map((child) => child.thread),
      childItems: matchingChildren,
      activeChildren: matchingChildren.filter((child) => child.status === "running").length,
      needsYouChildren: matchingChildren.filter((child) => child.status === "needs_you").length,
      errorChildren: matchingChildren.filter((child) => child.status === "error").length,
    });
  }

  const projectCountMap = new Map<
    string,
    { readonly name: string; readonly environmentId: string; count: number }
  >();
  for (const item of rangeAndQueryMatched) {
    const optionKey = item.isScratchProject ? BOARD_NO_PROJECT_KEY : item.projectKey;
    const existing = projectCountMap.get(optionKey);
    if (existing) {
      existing.count += 1;
    } else {
      projectCountMap.set(optionKey, {
        name: item.projectName,
        environmentId: item.thread.environmentId,
        count: 1,
      });
    }
  }
  const projectNameFrequency = new Map<string, number>();
  for (const [optionKey, info] of projectCountMap.entries()) {
    if (optionKey === BOARD_NO_PROJECT_KEY) continue;
    projectNameFrequency.set(info.name, (projectNameFrequency.get(info.name) ?? 0) + 1);
  }
  const projectOptions: BoardProjectOption[] = [...projectCountMap.entries()]
    .map(([projectKey, info]) => {
      const hasDuplicateName =
        projectKey !== BOARD_NO_PROJECT_KEY && (projectNameFrequency.get(info.name) ?? 0) > 1;
      const envLabel = hasDuplicateName
        ? readEnvironmentLabel(input.environmentLabels, info.environmentId)
        : null;
      return {
        projectKey,
        name: envLabel ? `${info.name} · ${envLabel}` : info.name,
        count: info.count,
      };
    })
    .sort((left, right) => {
      if (left.projectKey === BOARD_NO_PROJECT_KEY) return 1;
      if (right.projectKey === BOARD_NO_PROJECT_KEY) return -1;
      if (right.count !== left.count) return right.count - left.count;
      return left.name.localeCompare(right.name);
    });

  const projectFiltered = rangeAndQueryMatched.filter((item) =>
    matchesProjectFilter(item.projectKey, item.isScratchProject, input.projectKey),
  );

  let needsYou = 0;
  let running = 0;
  let done = 0;
  let error = 0;
  for (const item of projectFiltered) {
    if (item.status === "needs_you") {
      needsYou += 1;
    } else if (item.status === "error") {
      error += 1;
    } else if (item.status === "running") {
      running += 1;
    } else {
      done += 1;
    }
  }
  const counts: BoardCounts = {
    total: projectFiltered.length,
    needsYou,
    running,
    done,
    error,
  };

  const compareItems = (left: BoardItem, right: BoardItem): number => {
    const rankDiff = statusPriority(left.status) - statusPriority(right.status);
    if (rankDiff !== 0) return rankDiff;
    if (right.effectiveUpdatedAtMs !== left.effectiveUpdatedAtMs) {
      return right.effectiveUpdatedAtMs - left.effectiveUpdatedAtMs;
    }
    return left.thread.id.localeCompare(right.thread.id);
  };

  const items = projectFiltered
    .filter((item) => matchesBucket(item.status, input.bucket))
    .sort(compareItems);

  const delegationTrees: BoardDelegationTree[] = projectFiltered
    .filter((item) => item.childItems.length > 0)
    .sort(compareItems)
    .map((root) => {
      let runningChildren = 0;
      let needsYouChildren = 0;
      let errorChildren = 0;
      let doneChildren = 0;
      for (const child of root.childItems) {
        if (child.status === "running") runningChildren += 1;
        else if (child.status === "needs_you") needsYouChildren += 1;
        else if (child.status === "error") errorChildren += 1;
        else doneChildren += 1;
      }
      return {
        root,
        children: root.childItems,
        totalChildren: root.childItems.length,
        runningChildren,
        needsYouChildren,
        errorChildren,
        doneChildren,
      };
    });

  const totalActiveSubagents = delegationTrees.reduce((sum, tree) => sum + tree.runningChildren, 0);

  return {
    counts,
    items,
    delegationTrees,
    projectOptions,
    totalActiveSubagents,
  };
}

export const SWARM_BOARDS_API_PATH = "/api/custom/swarm-boards";

const SWARM_IDLE_TIMEOUT_MS = 30 * 60_000;
const SWARM_COORDINATOR_ONLY_TIMEOUT_MS = 15 * 60_000;

export interface BoardSwarmMember {
  readonly name: string;
  readonly conversationId: string | null;
  readonly role: string;
  readonly model: string | null;
  readonly phase: string;
  readonly state: BoardSwarmMemberState;
  readonly stateLabel: string;
  readonly killed: boolean;
}

export interface BoardSwarmTask {
  readonly id: string;
  readonly description: string;
}

export interface BoardSwarmThreadGroup {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly tasks: readonly string[];
}

export interface BoardSwarmMessage {
  readonly seq: number;
  readonly agent: string;
  readonly text: string;
  readonly time: string;
  readonly kind: string | null;
}

export interface BoardSwarmSummary {
  readonly swarmId: string;
  readonly conversationId: string;
  readonly environmentId?: string | undefined;
  readonly environmentLabel?: string | undefined;
  readonly title: string;
  readonly status: BoardSwarmStatus;
  readonly updatedAt: string;
  readonly updatedAtMs: number;
  readonly goalTitle: string | null;
  readonly goalLine: string | null;
  readonly tasks: readonly BoardSwarmTask[];
  readonly threads: readonly BoardSwarmThreadGroup[];
  readonly members: readonly BoardSwarmMember[];
  readonly messages: readonly BoardSwarmMessage[];
  readonly latestMessage: BoardSwarmMessage | null;
  readonly recentMessages: readonly BoardSwarmMessage[];
  readonly runningMembers: number;
  readonly waitingMembers: number;
  readonly activeMembers: number;
  readonly totalMembers: number;
  readonly totalWorkers: number;
  readonly activeWorkers: number;
  readonly runningWorkers: number;
  readonly killedMembers: number;
  readonly stoppedMembers: number;
  readonly messageCount: number;
}

export interface PartitionedSwarmBoards {
  readonly active: readonly BoardSwarmSummary[];
  readonly completed: readonly BoardSwarmSummary[];
}

export function deriveSwarmBoardStatus(input: {
  readonly rawStatus?: unknown;
  readonly members: readonly Pick<BoardSwarmMember, "role" | "state" | "killed">[];
  readonly runningMembers: number;
  readonly totalWorkers: number;
  readonly activeWorkers: number;
  readonly updatedAtMs: number;
  readonly nowMs: number;
}): BoardSwarmStatus {
  if (input.rawStatus === "active" || input.rawStatus === "completed") {
    return input.rawStatus;
  }
  if (input.totalWorkers > 0 && input.activeWorkers === 0) {
    return "completed";
  }
  if (
    input.members.length > 0 &&
    input.members.every((member) => member.killed || member.state === "stopped")
  ) {
    return "completed";
  }
  if (input.runningMembers === 0 && input.updatedAtMs > 0) {
    const idleMs = input.nowMs - input.updatedAtMs;
    const threshold =
      input.totalWorkers === 0 ? SWARM_COORDINATOR_ONLY_TIMEOUT_MS : SWARM_IDLE_TIMEOUT_MS;
    if (idleMs > threshold) {
      return "completed";
    }
  }
  return "active";
}

export function partitionSwarmBoards(boards: readonly BoardSwarmSummary[]): PartitionedSwarmBoards {
  const active: BoardSwarmSummary[] = [];
  const completed: BoardSwarmSummary[] = [];
  for (const board of boards) {
    if (board.status === "active") {
      active.push(board);
    } else {
      completed.push(board);
    }
  }
  return { active, completed };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : fallback;
}

function optionalNonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

export function parseSwarmBoardsResponse(
  payload: unknown,
  nowMs = Date.now(),
  resolve: MessageResolver = m,
): readonly BoardSwarmSummary[] {
  if (!isPlainRecord(payload) || !Array.isArray(payload.boards)) {
    return [];
  }

  const parsed: BoardSwarmSummary[] = [];
  for (const rawBoard of payload.boards) {
    if (!isPlainRecord(rawBoard)) continue;
    const swarmId = nonEmptyString(rawBoard.swarmId);
    const conversationId = nonEmptyString(rawBoard.conversationId) ?? "";
    if (!swarmId) continue;

    const rawMembers = Array.isArray(rawBoard.members) ? rawBoard.members : [];
    const members: BoardSwarmMember[] = [];
    for (const rawMember of rawMembers) {
      if (!isPlainRecord(rawMember)) continue;
      const name = nonEmptyString(rawMember.name);
      if (!name) continue;
      const phase = nonEmptyString(rawMember.phase) ?? "WAITING";
      const killed = rawMember.killed === true;
      const classified = classifySwarmMemberState({ phase, killed }, resolve);
      members.push({
        name,
        conversationId: nonEmptyString(rawMember.conversationId),
        role: nonEmptyString(rawMember.role) ?? "worker",
        model: formatMobileModelDisplayName(nonEmptyString(rawMember.model)),
        phase,
        state: classified.state,
        stateLabel: classified.label,
        killed,
      });
    }

    const sortMembers = (list: readonly BoardSwarmMember[]) =>
      [...list].sort((left, right) => {
        const rank = (state: BoardSwarmMemberState) =>
          state === "running" ? 0 : state === "waiting" ? 1 : state === "stopped" ? 2 : 3;
        const diff = rank(left.state) - rank(right.state);
        if (diff !== 0) return diff;
        if (left.role === "coordinator" && right.role !== "coordinator") return -1;
        if (right.role === "coordinator" && left.role !== "coordinator") return 1;
        return left.name.localeCompare(right.name);
      });

    const initialSortedMembers = sortMembers(members);

    const rawMessages = Array.isArray(rawBoard.messages) ? rawBoard.messages : [];
    const messages: BoardSwarmMessage[] = [];
    for (const rawMessage of rawMessages) {
      if (!isPlainRecord(rawMessage)) continue;
      const text = nonEmptyString(rawMessage.text);
      if (!text) continue;
      messages.push({
        seq: nonNegativeInt(rawMessage.seq),
        agent: nonEmptyString(rawMessage.agent) ?? "system",
        text,
        time: nonEmptyString(rawMessage.time) ?? "",
        kind: nonEmptyString(rawMessage.kind),
      });
    }
    const recentMessages = messages.slice(-4).reverse();
    const latestMessage = recentMessages[0] ?? null;

    const rawCounts = isPlainRecord(rawBoard.counts) ? rawBoard.counts : null;
    const workers = initialSortedMembers.filter((member) => member.role !== "coordinator");
    const totalWorkers = optionalNonNegativeInt(rawCounts?.totalWorkers) ?? workers.length;
    const activeWorkers =
      optionalNonNegativeInt(rawCounts?.activeWorkers) ??
      workers.filter((member) => !member.killed).length;
    const runningWorkers =
      optionalNonNegativeInt(rawCounts?.runningWorkers) ??
      workers.filter((member) => member.state === "running").length;

    const rawRunningMembers =
      optionalNonNegativeInt(rawCounts?.runningMembers) ??
      initialSortedMembers.filter((member) => member.state === "running").length;
    const rawWaitingMembers =
      optionalNonNegativeInt(rawCounts?.waitingMembers) ??
      initialSortedMembers.filter((member) => member.state === "waiting").length;
    const rawActiveMembers =
      optionalNonNegativeInt(rawCounts?.activeMembers) ??
      initialSortedMembers.filter((member) => !member.killed).length;
    const totalMembers =
      optionalNonNegativeInt(rawCounts?.totalMembers) ?? initialSortedMembers.length;
    const messageCount = optionalNonNegativeInt(rawCounts?.messageCount) ?? messages.length;

    const rawTasks = rawBoard.tasks;
    const tasks: BoardSwarmTask[] = [];
    if (Array.isArray(rawTasks)) {
      for (const rawTask of rawTasks) {
        if (!isPlainRecord(rawTask)) continue;
        const id = nonEmptyString(rawTask.id) ?? nonEmptyString(rawTask.name);
        if (!id) continue;
        const description =
          nonEmptyString(rawTask.description) ?? nonEmptyString(rawTask.title) ?? "";
        tasks.push({ id, description });
      }
    } else if (isPlainRecord(rawTasks)) {
      for (const [id, value] of Object.entries(rawTasks)) {
        if (typeof value === "string") {
          tasks.push({ id, description: value.trim() });
        } else if (isPlainRecord(value)) {
          tasks.push({
            id,
            description:
              nonEmptyString(value.description) ??
              nonEmptyString(value.title) ??
              nonEmptyString(value.summary) ??
              "",
          });
        }
      }
    }

    const rawThreadGroups = Array.isArray(rawBoard.threads) ? rawBoard.threads : [];
    const threadGroups: BoardSwarmThreadGroup[] = [];
    for (const rawGroup of rawThreadGroups) {
      if (!isPlainRecord(rawGroup)) continue;
      const id = nonEmptyString(rawGroup.id) ?? `group-${threadGroups.length + 1}`;
      const title = nonEmptyString(rawGroup.title) ?? id;
      const goal = nonEmptyString(rawGroup.goal) ?? "";
      const groupTasks = Array.isArray(rawGroup.tasks)
        ? rawGroup.tasks.filter(
            (taskId): taskId is string => typeof taskId === "string" && taskId.trim().length > 0,
          )
        : [];
      threadGroups.push({ id, title, goal, tasks: groupTasks });
    }

    const rawGoal = isPlainRecord(rawBoard.goal) ? rawBoard.goal : null;
    const updatedAt = nonEmptyString(rawBoard.updatedAt) ?? "";
    const updatedAtMs = parseTimestampMs(updatedAt);
    const status = deriveSwarmBoardStatus({
      rawStatus: rawBoard.status,
      members: initialSortedMembers,
      runningMembers: rawRunningMembers,
      totalWorkers,
      activeWorkers,
      updatedAtMs,
      nowMs,
    });

    // Legacy payloads leave the coordinator unkilled after all workers finish; normalize so completed boards never claim active members.
    const normalizeResidualCoordinator =
      status === "completed" && totalWorkers > 0 && activeWorkers === 0;
    const endedLabel = resolve(msg("Ended", { $context: "swarm member state" }));
    const sortedMembers = normalizeResidualCoordinator
      ? sortMembers(
          initialSortedMembers.map((member) =>
            member.role === "coordinator" && !member.killed
              ? { ...member, state: "killed" as const, stateLabel: endedLabel, killed: true }
              : member,
          ),
        )
      : initialSortedMembers;

    const runningMembers = normalizeResidualCoordinator ? 0 : rawRunningMembers;
    const waitingMembers = normalizeResidualCoordinator ? 0 : rawWaitingMembers;
    const activeMembers = normalizeResidualCoordinator ? 0 : rawActiveMembers;
    const killedMembers = normalizeResidualCoordinator
      ? sortedMembers.filter((member) => member.state === "killed").length
      : (optionalNonNegativeInt(rawCounts?.killedMembers) ??
        sortedMembers.filter((member) => member.state === "killed").length);
    const stoppedMembers = sortedMembers.filter((member) => member.state === "stopped").length;

    parsed.push({
      swarmId,
      conversationId,
      title: nonEmptyString(rawBoard.title) ?? resolve(msg("Collaboration team")),
      status,
      updatedAt,
      updatedAtMs,
      goalTitle: rawGoal ? nonEmptyString(rawGoal.title) : null,
      goalLine: rawGoal ? nonEmptyString(rawGoal.line) : null,
      tasks,
      threads: threadGroups,
      members: sortedMembers,
      messages,
      latestMessage,
      recentMessages,
      runningMembers,
      waitingMembers,
      activeMembers,
      totalMembers,
      totalWorkers,
      activeWorkers,
      runningWorkers,
      killedMembers,
      stoppedMembers,
      messageCount,
    });
  }

  return sortSwarmBoards(parsed);
}

function sortSwarmBoards(boards: readonly BoardSwarmSummary[]): readonly BoardSwarmSummary[] {
  return [...boards].sort((left, right) => {
    const leftActive = left.status === "active" ? 1 : 0;
    const rightActive = right.status === "active" ? 1 : 0;
    if (rightActive !== leftActive) return rightActive - leftActive;
    const leftRunning = left.runningMembers > 0 ? 1 : 0;
    const rightRunning = right.runningMembers > 0 ? 1 : 0;
    if (rightRunning !== leftRunning) return rightRunning - leftRunning;
    if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
    const idDiff = left.swarmId.localeCompare(right.swarmId);
    if (idDiff !== 0) return idDiff;
    return (left.environmentId ?? "").localeCompare(right.environmentId ?? "");
  });
}

export function mergeMultiHostSwarmBoards(
  entries: ReadonlyArray<{
    readonly environmentId: string;
    readonly environmentLabel: string;
    readonly boards: readonly BoardSwarmSummary[];
  }>,
): readonly BoardSwarmSummary[] {
  const deduped = new Map<string, BoardSwarmSummary>();
  for (const entry of entries) {
    for (const board of entry.boards) {
      const key = `${entry.environmentId}:${board.swarmId}`;
      const existing = deduped.get(key);
      if (!existing || board.updatedAtMs >= existing.updatedAtMs) {
        deduped.set(key, {
          ...board,
          environmentId: entry.environmentId,
          environmentLabel: entry.environmentLabel,
        });
      }
    }
  }
  return sortSwarmBoards([...deduped.values()]);
}

export function matchSwarmThreadTarget(
  conversationId: string | null | undefined,
  threads: readonly EnvironmentThreadShell[],
  environmentId?: string | null | undefined,
): EnvironmentThreadShell | null {
  const target = conversationId?.trim() ?? "";
  if (target.length === 0) return null;
  return (
    threads.find(
      (thread) =>
        (environmentId == null || thread.environmentId === environmentId) &&
        thread.deletedAt == null &&
        (thread.activeProviderThreadId === target || thread.id === target),
    ) ?? null
  );
}

export async function fetchSwarmBoardsSnapshot(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly limit?: number | undefined;
  readonly boardTail?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly nowMs?: number | undefined;
}): Promise<
  | { readonly ok: true; readonly boards: readonly BoardSwarmSummary[] }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined }
> {
  const limit = input.limit ?? 10;
  const boardTail = input.boardTail ?? 8;
  const pathname = `${SWARM_BOARDS_API_PATH}?limit=${limit}&boardTail=${boardTail}`;
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: m(msg("Not connected to a host environment")) };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: m(
          msg("Failed to load collaboration updates (HTTP {status})", {
            status: response.status,
          }),
        ),
      };
    }
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!isPlainRecord(payload) || !Array.isArray(payload.boards)) {
      return { ok: false, error: m(msg("Could not read collaboration response")) };
    }
    return { ok: true, boards: parseSwarmBoardsResponse(payload, input.nowMs ?? Date.now()) };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: m(msg("Request cancelled")) };
    }
    return { ok: false, error: m(msg("Unable to reach collaboration service")) };
  }
}
