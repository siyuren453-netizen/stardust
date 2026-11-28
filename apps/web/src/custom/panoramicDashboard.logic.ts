import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { UiLocale } from "~/i18n";

import {
  classifyPersonalActiveThread,
  type ActiveThreadHierarchyInput,
} from "./activeThreadStatus";
import { overviewText, type OverviewCopyKey } from "./i18n/overviewText";

export type PanoramicColumnId = "running" | "needs_you" | "done" | "error";

export type PanoramicStatusFilter = "all" | "running" | "attention" | "done";

export type PanoramicViewMode = "tree" | "flat";

export const PANORAMIC_COLUMN_ORDER: readonly PanoramicColumnId[] = [
  "needs_you",
  "error",
  "running",
  "done",
];

export const DEFAULT_VISIBLE_COMPLETED_CHILDREN = 3;

export const OPEN_IN_SPLIT_EVENT = "stardust:open-in-split";

export type PanoramicThreadInput = ActiveThreadHierarchyInput & {
  readonly modelSelection?: EnvironmentThreadShell["modelSelection"] | null | undefined;
  readonly branch?: string | null | undefined;
  readonly createdAt?: string | undefined;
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

export interface PanoramicThreadNode<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly key: string;
  readonly thread: T;
  readonly projectKey: string;
  readonly projectTitle: string | null;
  readonly parentTitle: string | null;
  readonly ownStatus: PanoramicThreadStatus;
  readonly effectiveColumn: PanoramicColumnId;
  readonly effectiveUpdatedAtMs: number;
  readonly children: readonly PanoramicThreadNode<T>[];
  readonly descendantCounts: PanoramicDescendantCounts;
}

export interface PanoramicProjectOption {
  readonly key: string;
  readonly title: string;
  readonly count: number;
}

export interface PanoramicRootGroup<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly key: string;
  readonly title: string | null;
  readonly roots: readonly PanoramicThreadNode<T>[];
  readonly threadCount: number;
}

export interface PanoramicSummaryCounts {
  readonly total: number;
  readonly running: number;
  readonly attention: number;
  readonly needsYou: number;
  readonly error: number;
  readonly done: number;
}

export interface PanoramicDashboardResult<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly columns: Readonly<Record<PanoramicColumnId, readonly PanoramicThreadNode<T>[]>>;
  readonly counts: Readonly<Record<PanoramicColumnId, number>>;
  readonly summaryCounts: PanoramicSummaryCounts;
  readonly archivableCompletedByParent: ReadonlyMap<string, readonly PanoramicThreadNode<T>[]>;
  readonly totalVisibleThreads: number;
  readonly totalFilteredThreads: number;
  readonly projectOptions: readonly PanoramicProjectOption[];
}

export interface PanoramicChildrenSplit<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly active: readonly PanoramicThreadNode<T>[];
  readonly completed: readonly PanoramicThreadNode<T>[];
  readonly visible: readonly PanoramicThreadNode<T>[];
  readonly hiddenCompleted: readonly PanoramicThreadNode<T>[];
  readonly completedCount: number;
}

const EMPTY_DESCENDANT_COUNTS: PanoramicDescendantCounts = Object.freeze({
  total: 0,
  running: 0,
  needsYou: 0,
  done: 0,
  error: 0,
});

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
): PanoramicThreadStatus | null {
  if (thread.deletedAt != null || thread.archivedAt != null) {
    return null;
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
  ];
  return haystacks.some((field) => field.toLowerCase().includes(normalizedQuery));
}

function countTreeThreads<T extends PanoramicThreadInput>(
  nodes: readonly PanoramicThreadNode<T>[],
): number {
  let count = 0;
  for (const node of nodes) {
    count += 1 + countTreeThreads(node.children);
  }
  return count;
}

function sortNodesByRecency<T extends PanoramicThreadInput>(
  nodes: PanoramicThreadNode<T>[],
  preferStatusOrder = false,
): PanoramicThreadNode<T>[] {
  return nodes.toSorted((left, right) => {
    if (preferStatusOrder) {
      const rankDiff =
        columnPriorityRank(left.effectiveColumn) - columnPriorityRank(right.effectiveColumn);
      if (rankDiff !== 0) return rankDiff;
    }
    const timeDiff = right.effectiveUpdatedAtMs - left.effectiveUpdatedAtMs;
    if (timeDiff !== 0) return timeDiff;
    return left.thread.id.localeCompare(right.thread.id);
  });
}

export function matchesPanoramicStatusFilter(
  column: PanoramicColumnId,
  filter: PanoramicStatusFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "running") return column === "running";
  if (filter === "attention") return column === "needs_you" || column === "error";
  return column === "done";
}

function summarizeNodes<T extends PanoramicThreadInput>(
  nodes: readonly PanoramicThreadNode<T>[],
): PanoramicSummaryCounts {
  let running = 0;
  let needsYou = 0;
  let error = 0;
  let done = 0;

  const visit = (list: readonly PanoramicThreadNode<T>[]) => {
    for (const node of list) {
      const col = node.ownStatus.column;
      if (col === "running") running += 1;
      else if (col === "needs_you") needsYou += 1;
      else if (col === "error") error += 1;
      else done += 1;
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };

  visit(nodes);
  const attention = needsYou + error;
  return {
    total: running + attention + done,
    running,
    attention,
    needsYou,
    error,
    done,
  };
}

function buildArchivableCompletedMap<T extends PanoramicThreadInput>(
  roots: readonly PanoramicThreadNode<T>[],
): ReadonlyMap<string, readonly PanoramicThreadNode<T>[]> {
  const map = new Map<string, readonly PanoramicThreadNode<T>[]>();
  const visit = (node: PanoramicThreadNode<T>) => {
    if (node.children.length > 0) {
      const archivable = collectArchivableCompletedSubtasks(node);
      if (archivable.length > 0) {
        map.set(node.key, archivable);
      }
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  for (const root of roots) {
    visit(root);
  }
  return map;
}

function rebuildNodeWithChildren<T extends PanoramicThreadInput>(
  node: PanoramicThreadNode<T>,
  children: readonly PanoramicThreadNode<T>[],
): PanoramicThreadNode<T> {
  const sortedChildren = sortNodesByRecency([...children], true);
  let total = 0;
  let running = 0;
  let needsYou = 0;
  let done = 0;
  let error = 0;
  let maxUpdatedAtMs = parseTimestampMs(node.thread.updatedAt);

  for (const child of sortedChildren) {
    total += 1 + child.descendantCounts.total;
    running += (child.ownStatus.column === "running" ? 1 : 0) + child.descendantCounts.running;
    needsYou +=
      (child.ownStatus.column === "needs_you" ? 1 : 0) + child.descendantCounts.needsYou;
    done += (child.ownStatus.column === "done" ? 1 : 0) + child.descendantCounts.done;
    error += (child.ownStatus.column === "error" ? 1 : 0) + child.descendantCounts.error;
    if (child.effectiveUpdatedAtMs > maxUpdatedAtMs) {
      maxUpdatedAtMs = child.effectiveUpdatedAtMs;
    }
  }

  const descendantCounts: PanoramicDescendantCounts =
    total === 0 ? EMPTY_DESCENDANT_COUNTS : { total, running, needsYou, done, error };
  const effectiveColumn = deriveEffectiveColumn(node.ownStatus.column, descendantCounts);

  return {
    ...node,
    effectiveColumn,
    effectiveUpdatedAtMs: maxUpdatedAtMs,
    children: sortedChildren,
    descendantCounts,
  };
}

function filterTreeByStatus<T extends PanoramicThreadInput>(
  node: PanoramicThreadNode<T>,
  statusFilter: PanoramicStatusFilter,
): PanoramicThreadNode<T> | null {
  if (statusFilter === "all") return node;
  const filteredChildren: PanoramicThreadNode<T>[] = [];
  for (const child of node.children) {
    const kept = filterTreeByStatus(child, statusFilter);
    if (kept !== null) filteredChildren.push(kept);
  }
  const selfMatches = matchesPanoramicStatusFilter(node.ownStatus.column, statusFilter);
  if (!selfMatches && filteredChildren.length === 0) {
    return null;
  }
  return rebuildNodeWithChildren(node, filteredChildren);
}

export function buildPanoramicDashboard<T extends PanoramicThreadInput>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "id" | "title">[];
  readonly query?: string | undefined;
  readonly projectKey?: string | null | undefined;
  readonly statusFilter?: PanoramicStatusFilter | undefined;
  readonly viewMode?: PanoramicViewMode | undefined;
}): PanoramicDashboardResult<T> {
  const viewMode: PanoramicViewMode = input.viewMode ?? "tree";
  const statusFilter: PanoramicStatusFilter = input.statusFilter ?? "all";
  const normalizedQuery = (input.query ?? "").trim().toLowerCase();
  const projectKeyFilter =
    input.projectKey && input.projectKey.trim().length > 0 ? input.projectKey.trim() : null;

  const projectTitleByKey = new Map<string, string>();
  for (const project of input.projects) {
    projectTitleByKey.set(`${project.environmentId}:${project.id}`, project.title);
  }

  interface BaseItem {
    readonly key: string;
    readonly thread: T;
    readonly projectKey: string;
    readonly projectTitle: string | null;
    readonly ownStatus: PanoramicThreadStatus;
    readonly parentKey: string | null;
    readonly updatedAtMs: number;
  }

  const visibleByKey = new Map<string, BaseItem>();
  const projectCounts = new Map<string, number>();

  for (const thread of input.threads) {
    const ownStatus = classifyPanoramicThreadStatus(thread);
    if (ownStatus === null) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const projectTitle = projectTitleByKey.get(projectKey) ?? null;
    visibleByKey.set(key, {
      key,
      thread,
      projectKey,
      projectTitle,
      ownStatus,
      parentKey: resolveChildParentKey(thread),
      updatedAtMs: parseTimestampMs(thread.updatedAt),
    });
    projectCounts.set(projectKey, (projectCounts.get(projectKey) ?? 0) + 1);
  }

  const projectOptions: PanoramicProjectOption[] = [];
  const seenProjectKeys = new Set<string>();
  for (const project of input.projects) {
    const key = `${project.environmentId}:${project.id}`;
    if (seenProjectKeys.has(key)) continue;
    seenProjectKeys.add(key);
    const count = projectCounts.get(key) ?? 0;
    if (count > 0) {
      projectOptions.push({ key, title: project.title, count });
    }
  }
  projectOptions.sort(
    (left, right) => right.count - left.count || left.title.localeCompare(right.title),
  );

  const columnsMutable: Record<PanoramicColumnId, PanoramicThreadNode<T>[]> = {
    running: [],
    needs_you: [],
    done: [],
    error: [],
  };

  if (viewMode === "flat") {
    const preStatusNodes: PanoramicThreadNode<T>[] = [];
    for (const item of visibleByKey.values()) {
      if (projectKeyFilter !== null && item.projectKey !== projectKeyFilter) continue;
      if (!matchesSingleThread(item, normalizedQuery)) continue;
      const parentItem = item.parentKey ? visibleByKey.get(item.parentKey) : undefined;
      const node: PanoramicThreadNode<T> = {
        key: item.key,
        thread: item.thread,
        projectKey: item.projectKey,
        projectTitle: item.projectTitle,
        parentTitle: parentItem ? parentItem.thread.title.trim() || null : null,
        ownStatus: item.ownStatus,
        effectiveColumn: item.ownStatus.column,
        effectiveUpdatedAtMs: item.updatedAtMs,
        children: [],
        descendantCounts: EMPTY_DESCENDANT_COUNTS,
      };
      preStatusNodes.push(node);
      if (matchesPanoramicStatusFilter(node.effectiveColumn, statusFilter)) {
        columnsMutable[node.effectiveColumn].push(node);
      }
    }

    for (const col of PANORAMIC_COLUMN_ORDER) {
      columnsMutable[col] = sortNodesByRecency(columnsMutable[col]);
    }

    const totalFilteredThreads =
      columnsMutable.running.length +
      columnsMutable.needs_you.length +
      columnsMutable.done.length +
      columnsMutable.error.length;

    return {
      columns: columnsMutable,
      counts: {
        running: columnsMutable.running.length,
        needs_you: columnsMutable.needs_you.length,
        done: columnsMutable.done.length,
        error: columnsMutable.error.length,
      },
      summaryCounts: summarizeNodes(preStatusNodes),
      archivableCompletedByParent: new Map(),
      totalVisibleThreads: visibleByKey.size,
      totalFilteredThreads,
      projectOptions,
    };
  }

  // Tree mode: attach children to visible parents while breaking cycles safely.
  const childrenByParent = new Map<string, BaseItem[]>();
  const attachedChildren = new Set<string>();

  for (const item of visibleByKey.values()) {
    if (
      item.parentKey === null ||
      !visibleByKey.has(item.parentKey) ||
      item.parentKey === item.key
    ) {
      continue;
    }
    // Walk ancestors to prevent cycles from hiding any component.
    let cursorKey: string | null = item.parentKey;
    let createsCycle = false;
    const seen = new Set<string>([item.key]);
    while (cursorKey !== null) {
      if (seen.has(cursorKey)) {
        createsCycle = true;
        break;
      }
      seen.add(cursorKey);
      cursorKey = visibleByKey.get(cursorKey)?.parentKey ?? null;
    }
    if (createsCycle) continue;

    attachedChildren.add(item.key);
    const list = childrenByParent.get(item.parentKey);
    if (list) {
      list.push(item);
    } else {
      childrenByParent.set(item.parentKey, [item]);
    }
  }

  const buildNode = (
    item: BaseItem,
    parentTitle: string | null,
    ancestorMatchesQuery: boolean,
  ): PanoramicThreadNode<T> | null => {
    const branchMatchesQuery = ancestorMatchesQuery || matchesSingleThread(item, normalizedQuery);
    const keepSelf =
      branchMatchesQuery && (projectKeyFilter === null || item.projectKey === projectKeyFilter);

    const rawChildren = childrenByParent.get(item.key) ?? [];
    const builtChildren: PanoramicThreadNode<T>[] = [];
    for (const child of rawChildren) {
      const childNode = buildNode(child, item.thread.title.trim() || null, branchMatchesQuery);
      if (childNode !== null) {
        builtChildren.push(childNode);
      }
    }

    if (!keepSelf && builtChildren.length === 0) {
      return null;
    }

    const sortedChildren = sortNodesByRecency(builtChildren, true);
    let total = 0;
    let running = 0;
    let needsYou = 0;
    let done = 0;
    let error = 0;
    let maxUpdatedAtMs = item.updatedAtMs;

    for (const child of sortedChildren) {
      total += 1 + child.descendantCounts.total;
      running += (child.ownStatus.column === "running" ? 1 : 0) + child.descendantCounts.running;
      needsYou +=
        (child.ownStatus.column === "needs_you" ? 1 : 0) + child.descendantCounts.needsYou;
      done += (child.ownStatus.column === "done" ? 1 : 0) + child.descendantCounts.done;
      error += (child.ownStatus.column === "error" ? 1 : 0) + child.descendantCounts.error;
      if (child.effectiveUpdatedAtMs > maxUpdatedAtMs) {
        maxUpdatedAtMs = child.effectiveUpdatedAtMs;
      }
    }

    const descendantCounts: PanoramicDescendantCounts =
      total === 0 ? EMPTY_DESCENDANT_COUNTS : { total, running, needsYou, done, error };
    const effectiveColumn = deriveEffectiveColumn(item.ownStatus.column, descendantCounts);

    return {
      key: item.key,
      thread: item.thread,
      projectKey: item.projectKey,
      projectTitle: item.projectTitle,
      parentTitle,
      ownStatus: item.ownStatus,
      effectiveColumn,
      effectiveUpdatedAtMs: maxUpdatedAtMs,
      children: sortedChildren,
      descendantCounts,
    };
  };

  const preStatusRoots: PanoramicThreadNode<T>[] = [];
  for (const item of visibleByKey.values()) {
    if (attachedChildren.has(item.key)) continue;
    const node = buildNode(item, null, false);
    if (node !== null) {
      preStatusRoots.push(node);
      const filtered = filterTreeByStatus(node, statusFilter);
      if (filtered !== null) {
        columnsMutable[filtered.effectiveColumn].push(filtered);
      }
    }
  }

  for (const col of PANORAMIC_COLUMN_ORDER) {
    columnsMutable[col] = sortNodesByRecency(columnsMutable[col]);
  }

  const totalFilteredThreads =
    countTreeThreads(columnsMutable.running) +
    countTreeThreads(columnsMutable.needs_you) +
    countTreeThreads(columnsMutable.done) +
    countTreeThreads(columnsMutable.error);

  return {
    columns: columnsMutable,
    counts: {
      running: columnsMutable.running.length,
      needs_you: columnsMutable.needs_you.length,
      done: columnsMutable.done.length,
      error: columnsMutable.error.length,
    },
    summaryCounts: summarizeNodes(preStatusRoots),
    archivableCompletedByParent: buildArchivableCompletedMap(preStatusRoots),
    totalVisibleThreads: visibleByKey.size,
    totalFilteredThreads,
    projectOptions,
  };
}

export function groupPanoramicRoots<T extends PanoramicThreadInput>(
  columns: PanoramicDashboardResult<T>["columns"],
): readonly PanoramicRootGroup<T>[] {
  const groups = new Map<
    string,
    {
      readonly key: string;
      readonly title: string | null;
      readonly roots: PanoramicThreadNode<T>[];
    }
  >();
  for (const column of PANORAMIC_COLUMN_ORDER) {
    for (const node of columns[column]) {
      const group = groups.get(node.projectKey);
      if (group) group.roots.push(node);
      else {
        groups.set(node.projectKey, {
          key: node.projectKey,
          title: node.projectTitle,
          roots: [node],
        });
      }
    }
  }

  const resolvedGroups = [...groups.values()].map((group) => {
    const sortedRoots = sortNodesByRecency(group.roots, true);
    return {
      key: group.key,
      title: group.title,
      roots: sortedRoots,
      threadCount: countTreeThreads(sortedRoots),
    };
  });

  return resolvedGroups.toSorted((left, right) => {
    const leftTop = left.roots[0];
    const rightTop = right.roots[0];
    const leftRank = leftTop ? columnPriorityRank(leftTop.effectiveColumn) : 4;
    const rightRank = rightTop ? columnPriorityRank(rightTop.effectiveColumn) : 4;
    if (leftRank !== rightRank) return leftRank - rightRank;
    const leftUpdated = leftTop?.effectiveUpdatedAtMs ?? 0;
    const rightUpdated = rightTop?.effectiveUpdatedAtMs ?? 0;
    if (leftUpdated !== rightUpdated) return rightUpdated - leftUpdated;
    return (left.title ?? left.key).localeCompare(right.title ?? right.key);
  });
}

export function splitPanoramicChildren<T extends PanoramicThreadInput>(
  children: readonly PanoramicThreadNode<T>[],
  maxVisibleCompleted = DEFAULT_VISIBLE_COMPLETED_CHILDREN,
): PanoramicChildrenSplit<T> {
  const active: PanoramicThreadNode<T>[] = [];
  const completed: PanoramicThreadNode<T>[] = [];
  for (const child of children) {
    if (child.effectiveColumn === "done") {
      completed.push(child);
    } else {
      active.push(child);
    }
  }
  const limit = Math.max(0, maxVisibleCompleted);
  return {
    active,
    completed,
    visible: [...active, ...completed.slice(0, limit)],
    hiddenCompleted: completed.slice(limit),
    completedCount: completed.length,
  };
}

export function collectArchivableCompletedSubtasks<T extends PanoramicThreadInput>(
  parentNode: PanoramicThreadNode<T>,
): readonly PanoramicThreadNode<T>[] {
  const collected: PanoramicThreadNode<T>[] = [];
  const seen = new Set<string>();

  const collectCompletedSubtree = (node: PanoramicThreadNode<T>) => {
    if (node.ownStatus.column !== "done" || node.effectiveColumn !== "done") {
      return;
    }
    for (const child of node.children) {
      collectCompletedSubtree(child);
    }
    if (!seen.has(node.key)) {
      seen.add(node.key);
      collected.push(node);
    }
  };

  for (const child of parentNode.children) {
    collectCompletedSubtree(child);
  }
  return collected;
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
  const minutes = Math.floor(deltaSeconds / 60);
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
