import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ServerProviderUsageWindow, ThreadId } from "@t3tools/contracts";
import {
  paceOf,
  remainingPercent,
  type LimitPace,
  type QuotaAccount,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";

import type { UiLocale } from "~/i18n";

import {
  classifyPersonalActiveThread,
  type ActiveThreadHierarchyInput,
} from "./activeThreadStatus";
import { overviewText, type OverviewCopyKey } from "./i18n/overviewText";

export type PanoramicColumnId = "running" | "needs_you" | "done" | "error";

export type PanoramicViewMode = "tree" | "flat";

export const PANORAMIC_COLUMN_ORDER: readonly PanoramicColumnId[] = [
  "running",
  "needs_you",
  "done",
  "error",
];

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
}

export interface PanoramicDashboardResult<T extends PanoramicThreadInput = EnvironmentThreadShell> {
  readonly columns: Readonly<Record<PanoramicColumnId, readonly PanoramicThreadNode<T>[]>>;
  readonly counts: Readonly<Record<PanoramicColumnId, number>>;
  readonly totalVisibleThreads: number;
  readonly totalFilteredThreads: number;
  readonly projectOptions: readonly PanoramicProjectOption[];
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

export function buildPanoramicDashboard<T extends PanoramicThreadInput>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "id" | "title">[];
  readonly query?: string | undefined;
  readonly projectKey?: string | null | undefined;
  readonly viewMode?: PanoramicViewMode | undefined;
}): PanoramicDashboardResult<T> {
  const viewMode: PanoramicViewMode = input.viewMode ?? "tree";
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
      columnsMutable[node.effectiveColumn].push(node);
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

  for (const item of visibleByKey.values()) {
    if (attachedChildren.has(item.key)) continue;
    const node = buildNode(item, null, false);
    if (node !== null) {
      columnsMutable[node.effectiveColumn].push(node);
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
    totalVisibleThreads: visibleByKey.size,
    totalFilteredThreads,
    projectOptions,
  };
}

export function groupPanoramicRoots<T extends PanoramicThreadInput>(
  columns: PanoramicDashboardResult<T>["columns"],
): readonly PanoramicRootGroup<T>[] {
  const groups = new Map<string, PanoramicRootGroup<T> & { roots: PanoramicThreadNode<T>[] }>();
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
  return [...groups.values()];
}

export type PanoramicQuotaTone = "healthy" | "warning" | "danger";

export interface PanoramicQuotaWindowItem {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly remainingPercent: number;
  readonly usedPercent: number;
  readonly resetsAt: string | null;
  readonly resetsIn: string | null;
  readonly pace: LimitPace | null;
  readonly windowDurationMins: number | null;
}

export interface PanoramicQuotaAccountItem {
  readonly id: string;
  readonly driver: QuotaAccount["driver"];
  readonly title: string;
  readonly label: string;
  readonly alias: string;
  readonly connected: boolean;
  readonly failed: boolean;
  readonly lowestRemaining: number;
  readonly tone: PanoramicQuotaTone;
  readonly primaryWindow: PanoramicQuotaWindowItem;
  readonly weeklyWindow: PanoramicQuotaWindowItem | null;
  readonly windows: readonly PanoramicQuotaWindowItem[];
}

export interface PanoramicQuotaSummary {
  readonly accounts: readonly PanoramicQuotaAccountItem[];
  readonly accountCount: number;
  readonly lowestRemaining: number | null;
  readonly tightAccountCount: number;
  readonly tone: PanoramicQuotaTone;
}

function quotaToneFromRemaining(remaining: number): PanoramicQuotaTone {
  if (remaining < 15) return "danger";
  if (remaining < 35) return "warning";
  return "healthy";
}

function windowSortRank(window: ServerProviderUsageWindow): number {
  if (window.kind === "session" || (window.windowDurationMins ?? 0) <= 360) return 0;
  if (window.kind === "weekly") return 1;
  if (window.kind === "monthly") return 2;
  return 3;
}

export function buildPanoramicQuotaSummary(
  accounts: readonly QuotaAccount[],
  now: number,
): PanoramicQuotaSummary {
  const items: PanoramicQuotaAccountItem[] = [];

  for (const account of accounts) {
    const rawWindows = account.limits?.windows ?? [];
    if (rawWindows.length === 0 || account.limits?.unavailable?.reason === "unsupported") {
      continue;
    }

    const sortedRaw = rawWindows.toSorted(
      (left, right) => windowSortRank(left) - windowSortRank(right),
    );
    const windows: PanoramicQuotaWindowItem[] = sortedRaw.map((window) => {
      const remaining = remainingPercent(window);
      const used = Math.max(0, Math.min(100, Math.round(window.usedPercent)));
      return {
        id: window.id,
        kind: window.kind,
        label: window.label,
        remainingPercent: remaining,
        usedPercent: used,
        resetsAt: window.resetsAt ?? null,
        resetsIn: formatResetsIn(window, now),
        pace: paceOf(window, now),
        windowDurationMins: window.windowDurationMins ?? null,
      };
    });

    const primaryWindow = windows[0]!;
    const weeklyWindow = windows.find((window) => window.kind === "weekly") ?? null;
    const lowestRemaining = Math.min(...windows.map((window) => window.remainingPercent));

    items.push({
      id: account.id,
      driver: account.driver,
      title: account.title,
      label: account.label,
      alias: account.alias,
      connected: account.connected,
      failed: account.failed,
      lowestRemaining,
      tone: quotaToneFromRemaining(lowestRemaining),
      primaryWindow,
      weeklyWindow,
      windows,
    });
  }

  items.sort(
    (left, right) =>
      left.lowestRemaining - right.lowestRemaining || left.title.localeCompare(right.title),
  );

  const lowestRemaining = items.length > 0 ? items[0]!.lowestRemaining : null;
  const tightAccountCount = items.filter((item) => item.lowestRemaining < 35).length;

  return {
    accounts: items,
    accountCount: items.length,
    lowestRemaining,
    tightAccountCount,
    tone: lowestRemaining === null ? "healthy" : quotaToneFromRemaining(lowestRemaining),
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
