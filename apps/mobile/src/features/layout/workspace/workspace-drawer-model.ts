import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isProviderNativeSubagentThread } from "@t3tools/contracts";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { classifyBoardStatus } from "../../../custom/panoramicBoardLabels";
import type { OverviewProjectLike } from "../../home/overviewActivity";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import type { ConnectedFeatures } from "./optional-features";

function isAssistantOwnedThreadShell(thread: EnvironmentThreadShell): boolean {
  if (
    isDrawerSubtaskThread(thread) ||
    thread.lineage?.relationshipToParent === "subagent" ||
    thread.lineage?.sideChat === true
  ) {
    return false;
  }
  return thread.assistantProfile != null || thread.assistantConversationOf != null;
}

export type DrawerFilterId = "approval" | "all" | "running" | "subtasks" | "archived";
export type DrawerGroupMode = "project" | "time";

interface DrawerEntry {
  readonly id: string;
  readonly icon: AppSymbolName;
  readonly setting?: keyof ConnectedFeatures;
}

export const DRAWER_PRIMARY_ENTRIES = [
  { id: "fileTransfer", icon: "arrow.left.arrow.right" },
  { id: "usage", icon: "chart.bar.xaxis" },
  { id: "aiGuard", icon: "checkmark.shield" },
] as const satisfies readonly DrawerEntry[];

const DRAWER_MORE_ENTRIES = [
  { id: "discussionRoom", icon: "bubble.left.and.bubble.right" },
  { id: "systemMetrics", icon: "bolt.circle" },
  { id: "scheduledTasks", icon: "clock", setting: "scheduledTasksEnabled" },
  { id: "workflows", icon: "point.3.connected.trianglepath.dotted", setting: "workflowsEnabled" },
  { id: "pullRequests", icon: PullRequestGlyph.pullRequest, setting: "pullRequestsEnabled" },
  { id: "issues", icon: "git.issue", setting: "issuesEnabled" },
] as const satisfies readonly DrawerEntry[];

export type DrawerEntryId =
  | (typeof DRAWER_PRIMARY_ENTRIES)[number]["id"]
  | (typeof DRAWER_MORE_ENTRIES)[number]["id"];

export function drawerMoreEntries(features: ConnectedFeatures) {
  return DRAWER_MORE_ENTRIES.filter((entry) => !("setting" in entry) || features[entry.setting]);
}

export const DRAWER_FILTER_ORDER: readonly DrawerFilterId[] = [
  "approval",
  "all",
  "running",
  "subtasks",
  "archived",
] as const;

export type DrawerThreadStatusKind = "approval" | "running" | "done" | "idle";

export interface DrawerThreadItem {
  readonly thread: EnvironmentThreadShell;
  readonly key: string;
  readonly statusKind: DrawerThreadStatusKind;
  readonly isSubtask: boolean;
  readonly subtaskCount: number;
  readonly updatedAtMs: number;
  readonly projectGroupTitle: string;
}

export interface DrawerThreadGroup {
  readonly id: string;
  readonly title: string;
  readonly items: readonly DrawerThreadItem[];
}

export interface DrawerThreadSummary {
  readonly mainThreads: readonly DrawerThreadItem[];
  readonly subtaskThreads: readonly DrawerThreadItem[];
  readonly archivedThreads: readonly DrawerThreadItem[];
  readonly approvalCount: number;
  readonly runningCount: number;
  readonly archivedCount: number;
  readonly groups: readonly DrawerThreadGroup[];
}

export function isDrawerSubtaskThread(thread: EnvironmentThreadShell): boolean {
  if (thread.delegatedFrom != null) return true;
  const source = thread.source as
    | (EnvironmentThreadShell["source"] & {
        readonly lineage?: {
          readonly relationshipToParent?: string | null;
          readonly parentThreadId?: string | null;
        };
      })
    | undefined;
  if (!source?.lineage) return false;
  return (
    isProviderNativeSubagentThread(source) || source.lineage.relationshipToParent === "subagent"
  );
}

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return `${String(thread.environmentId)}:${String(thread.id)}`;
}

function parentKeyOf(thread: EnvironmentThreadShell): string | null {
  if (thread.delegatedFrom) {
    return `${String(thread.delegatedFrom.environmentId)}:${String(thread.delegatedFrom.threadId)}`;
  }
  const source = thread.source as
    | { readonly lineage?: { readonly parentThreadId?: string | null } }
    | undefined;
  const parentId = source?.lineage?.parentThreadId ?? null;
  if (parentId) {
    return `${String(thread.environmentId)}:${parentId}`;
  }
  return null;
}

function hasApproval(thread: EnvironmentThreadShell) {
  return thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval";
}

function isVisibleSession(thread: EnvironmentThreadShell) {
  return (
    thread.archivedAt == null && thread.deletedAt == null && !isAssistantOwnedThreadShell(thread)
  );
}

export function pendingApprovalSessionKeys(threads: readonly EnvironmentThreadShell[]) {
  const visibleByKey = new Map(
    threads.filter(isVisibleSession).map((thread) => [threadKeyOf(thread), thread]),
  );
  const keys = new Set<string>();
  for (const thread of visibleByKey.values()) {
    if (!hasApproval(thread)) continue;
    let root: EnvironmentThreadShell | undefined = thread;
    const visited = new Set<string>();
    while (root && isDrawerSubtaskThread(root)) {
      const parent = parentKeyOf(root);
      if (!parent || visited.has(parent)) break;
      visited.add(parent);
      root = visibleByKey.get(parent);
    }
    if (root) keys.add(threadKeyOf(root));
  }
  return keys;
}

export function classifyDrawerThreadStatus(thread: EnvironmentThreadShell): DrawerThreadStatusKind {
  const boardStatus = classifyBoardStatus(thread).status;
  if (hasApproval(thread)) {
    return "approval";
  }
  if (boardStatus === "running") {
    return "running";
  }
  if (
    boardStatus === "done" ||
    thread.runtime?.status === "completed" ||
    thread.source?.latestVisibleMessage != null
  ) {
    return "done";
  }
  return "idle";
}

function mergeParentAndChildStatus(
  parent: DrawerThreadStatusKind,
  child: DrawerThreadStatusKind,
): DrawerThreadStatusKind {
  const rank: Readonly<Record<DrawerThreadStatusKind, number>> = {
    approval: 4,
    running: 3,
    done: 2,
    idle: 1,
  };
  return rank[child] > rank[parent] ? child : parent;
}

export type DrawerTimeBucketKey = "today" | "yesterday" | "last7Days" | "earlier";

export function resolveDrawerTimeBucket(timestampMs: number, nowMs: number): DrawerTimeBucketKey {
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();
  if (timestampMs >= startOfToday) return "today";
  const startOfYesterday = startOfToday - 86_400_000;
  if (timestampMs >= startOfYesterday) return "yesterday";
  const startOf7Days = startOfToday - 6 * 86_400_000;
  if (timestampMs >= startOf7Days) return "last7Days";
  return "earlier";
}

/**
 * Unified counting and grouping model for the Sidebar Drawer:
 * every main session counts as 1 item with subtasks attached underneath it.
 */
export function buildDrawerThreadSummary(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly archivedThreads?: readonly EnvironmentThreadShell[] | undefined;
  readonly projectByKey: ReadonlyMap<string, OverviewProjectLike>;
  readonly environmentLabelById?:
    | ReadonlyMap<EnvironmentThreadShell["environmentId"], string>
    | undefined;
  readonly noProjectLabel: string;
  readonly timeBucketLabels: Readonly<Record<DrawerTimeBucketKey, string>>;
  readonly filter: DrawerFilterId;
  readonly groupMode: DrawerGroupMode;
  readonly query: string;
  readonly nowMs: number;
}): DrawerThreadSummary {
  const visible = input.threads.filter(isVisibleSession);
  const approvalSessions = pendingApprovalSessionKeys(visible);
  const archivedByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of input.threads) {
    if (
      thread.archivedAt != null &&
      thread.deletedAt == null &&
      !isAssistantOwnedThreadShell(thread)
    ) {
      archivedByKey.set(threadKeyOf(thread), thread);
    }
  }
  for (const thread of input.archivedThreads ?? []) {
    if (thread.deletedAt == null && !isAssistantOwnedThreadShell(thread)) {
      archivedByKey.set(threadKeyOf(thread), thread);
    }
  }

  const subtasksByParent = new Map<string, EnvironmentThreadShell[]>();
  const mainRaw: EnvironmentThreadShell[] = [];
  const subtaskRaw: EnvironmentThreadShell[] = [];

  for (const thread of visible) {
    if (isDrawerSubtaskThread(thread)) {
      subtaskRaw.push(thread);
      const pKey = parentKeyOf(thread);
      if (pKey) {
        const list = subtasksByParent.get(pKey);
        if (list) list.push(thread);
        else subtasksByParent.set(pKey, [thread]);
      }
    } else {
      mainRaw.push(thread);
    }
  }

  const projectTitleOf = (thread: EnvironmentThreadShell): string => {
    const project = input.projectByKey.get(
      `${String(thread.environmentId)}:${String(thread.projectId)}`,
    );
    if (!project || project.isScratch === true) return input.noProjectLabel;
    const trimmed = project.title.trim();
    if (trimmed.length === 0 || trimmed.toLowerCase() === "no project") return input.noProjectLabel;
    return trimmed;
  };

  const toItem = (thread: EnvironmentThreadShell, isSubtask: boolean): DrawerThreadItem => {
    const key = threadKeyOf(thread);
    let statusKind: DrawerThreadStatusKind = approvalSessions.has(key)
      ? "approval"
      : classifyDrawerThreadStatus(thread);
    const attachedSubtasks = isSubtask ? [] : (subtasksByParent.get(key) ?? []);
    let latestMs = Date.parse(thread.updatedAt) || 0;
    for (const child of attachedSubtasks) {
      statusKind = mergeParentAndChildStatus(statusKind, classifyDrawerThreadStatus(child));
      const childMs = Date.parse(child.updatedAt) || 0;
      if (childMs > latestMs) latestMs = childMs;
    }
    return {
      thread,
      key,
      statusKind,
      isSubtask,
      subtaskCount: attachedSubtasks.length,
      updatedAtMs: latestMs,
      projectGroupTitle: projectTitleOf(thread),
    };
  };

  const mainThreads = mainRaw
    .map((thread) => toItem(thread, false))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const subtaskThreads = subtaskRaw
    .map((thread) => toItem(thread, true))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const archivedThreads = [...archivedByKey.values()]
    .map((thread): DrawerThreadItem => {
      const archivedMs = Date.parse(thread.archivedAt ?? thread.updatedAt) || 0;
      return {
        thread,
        key: threadKeyOf(thread),
        statusKind: "idle",
        isSubtask: isDrawerSubtaskThread(thread),
        subtaskCount: 0,
        updatedAtMs: archivedMs,
        projectGroupTitle: projectTitleOf(thread),
      };
    })
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  const approvalCount = approvalSessions.size;
  const runningCount = mainThreads.filter((item) => item.statusKind === "running").length;
  const archivedCount = archivedThreads.length;

  const baseList =
    input.filter === "archived"
      ? archivedThreads
      : input.filter === "subtasks"
        ? subtaskThreads
        : input.filter === "approval"
          ? mainThreads.filter((item) => item.statusKind === "approval")
          : input.filter === "running"
            ? mainThreads.filter((item) => item.statusKind === "running")
            : mainThreads;

  const normalizedQuery = input.query.trim().toLowerCase();
  const filteredList =
    normalizedQuery.length === 0
      ? baseList
      : baseList.filter((item) => {
          const machineLabel =
            input.environmentLabelById?.get(item.thread.environmentId)?.toLowerCase() ?? "";
          return (
            item.thread.title.toLowerCase().includes(normalizedQuery) ||
            item.projectGroupTitle.toLowerCase().includes(normalizedQuery) ||
            machineLabel.includes(normalizedQuery)
          );
        });

  const groups: DrawerThreadGroup[] = [];
  if (input.groupMode === "project") {
    const map = new Map<string, DrawerThreadItem[]>();
    for (const item of filteredList) {
      const key = `${item.thread.environmentId}:${item.thread.projectId}`;
      const existing = map.get(key);
      if (existing) existing.push(item);
      else map.set(key, [item]);
    }
    for (const [key, items] of map.entries()) {
      groups.push({ id: `project:${key}`, title: items[0]!.projectGroupTitle, items });
    }
  } else {
    const order: readonly DrawerTimeBucketKey[] = ["today", "yesterday", "last7Days", "earlier"];
    const buckets = new Map<DrawerTimeBucketKey, DrawerThreadItem[]>();
    for (const item of filteredList) {
      const bucket = resolveDrawerTimeBucket(item.updatedAtMs, input.nowMs);
      const existing = buckets.get(bucket);
      if (existing) existing.push(item);
      else buckets.set(bucket, [item]);
    }
    for (const bucketKey of order) {
      const items = buckets.get(bucketKey);
      if (items && items.length > 0) {
        groups.push({
          id: `time:${bucketKey}`,
          title: input.timeBucketLabels[bucketKey],
          items,
        });
      }
    }
  }

  return {
    mainThreads,
    subtaskThreads,
    archivedThreads,
    approvalCount,
    runningCount,
    archivedCount,
    groups,
  };
}
