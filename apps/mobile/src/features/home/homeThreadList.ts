import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import {
  buildProjectGroups,
  pickableProjectGroups,
  resolveScratchProjectScopeKey,
} from "@t3tools/client-runtime/state/project-grouping";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  isListedThreadLineage,
  type AssistantPreset,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  type SidebarProjectGroupingMode,
  type SidebarProjectSortOrder,
} from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import type { ThreadListV2ListItem } from "../threads/threadListV2";

export type HomeProjectSortOrder = Exclude<SidebarProjectSortOrder, "manual">;

export interface HomeProjectScope {
  readonly key: string;
  readonly title: string;
  readonly representative: EnvironmentProject;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  readonly pinned: boolean;
  readonly archived: boolean;
}

function getProjectSortTimestamp(
  project: EnvironmentProject,
  sortOrder: HomeProjectSortOrder,
): number {
  return sortOrder === "created_at"
    ? (toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY)
    : (toSortableTimestamp(project.updatedAt) ??
        toSortableTimestamp(project.createdAt) ??
        Number.NEGATIVE_INFINITY);
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScope> {
  const projects = input.projects.filter(
    (project) => input.environmentId === null || project.environmentId === input.environmentId,
  );
  return buildProjectGroups(
    {
      projects,
      groupScratchProjects: true,
      settings: {
        sidebarProjectGroupingMode: input.projectGroupingMode,
        sidebarProjectGroupingOverrides: {},
      },
    },
    resolve,
  ).map((group) => {
    const isNoProject = group.representative.isScratch === true || group.label === "No project";
    return {
      key: group.key,
      title: isNoProject ? resolve(msg("No project")) : group.label,
      representative: group.representative,
      projects: group.members.map((member) => member.project),
      projectRefs: group.memberProjectRefs,
      pinned: group.pinned,
      archived: group.archived,
    };
  });
}

export function isAssistantOwnedThread(
  thread: Pick<EnvironmentThreadShell, "assistantProfile" | "assistantConversationOf"> &
    Partial<Pick<EnvironmentThreadShell, "delegatedFrom">>,
): boolean {
  if (thread.assistantConversationOf !== undefined) return true;
  if (thread.delegatedFrom != null) return false;
  return thread.assistantProfile !== undefined;
}

function isRunStatusActive(status: string | null | undefined): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

/**
 * Active assistant threads (running, waiting for approval/input, actionable plan,
 * blocked on a child, or holding background tasks) stay visible even when idle
 * assistant threads are folded away.
 */
export function isAssistantThreadActive(
  thread: Pick<
    EnvironmentThreadShell,
    | "runtime"
    | "latestRun"
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "hasActionableProposedPlan"
    | "pendingBackgroundTasks"
  > &
    Partial<Pick<EnvironmentThreadShell, "blockedOnThreadWait" | "pendingSubagentRequest">>,
): boolean {
  if (threadRuntimeIsActive(thread.runtime)) return true;
  if (thread.latestRun !== null && isRunStatusActive(thread.latestRun.status)) return true;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan
  ) {
    return true;
  }
  if (thread.blockedOnThreadWait === true || thread.pendingSubagentRequest != null) {
    return true;
  }
  if ((thread.pendingBackgroundTasks?.length ?? 0) > 0) {
    return true;
  }
  return false;
}

export function isHomeThreadNeedingAttention(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
    | "pendingGuestMessageCount"
  >,
): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  );
}

export function isGlimmerAttentionThread(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
    | "pendingGuestMessageCount"
  >,
): boolean {
  return isHomeThreadNeedingAttention(thread);
}

export function isGlimmerRunningThread(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
    | "pendingGuestMessageCount"
    | "latestRun"
    | "runtime"
  >,
): boolean {
  return !isGlimmerAttentionThread(thread) && isThreadWorking(thread);
}

export interface HomeGlimmerHeroPartition {
  readonly attentionThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly heroItemKeys: ReadonlySet<string>;
}

export function extractHomeGlimmerHeroThreads(
  items: ReadonlyArray<ThreadListV2ListItem>,
): HomeGlimmerHeroPartition {
  const attentionThreads: EnvironmentThreadShell[] = [];
  const runningThreads: EnvironmentThreadShell[] = [];
  const heroItemKeys = new Set<string>();

  for (const item of items) {
    if (item.type !== "v2-thread" || item.item.variant !== "card") continue;
    const thread = item.item.thread;
    if (isAssistantOwnedThread(thread)) continue;
    if (isGlimmerAttentionThread(thread)) {
      attentionThreads.push(thread);
      heroItemKeys.add(item.key);
    } else if (isGlimmerRunningThread(thread)) {
      runningThreads.push(thread);
      heroItemKeys.add(item.key);
    }
  }

  return {
    attentionThreads,
    runningThreads,
    heroItemKeys,
  };
}

export type HomeThreadListScope = "sessions" | "assistants";

export function filterHomeThreadsByScope(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  scope: HomeThreadListScope,
): ReadonlyArray<EnvironmentThreadShell> {
  if (scope === "assistants") {
    return threads.filter((thread) => isAssistantOwnedThread(thread));
  }
  return threads.filter((thread) => !isAssistantOwnedThread(thread));
}

export function hasHomeListActivity(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pendingTasks: readonly Pick<PendingNewTask, "environmentId" | "projectId">[];
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: readonly ScopedProjectRef[] | null;
  readonly now: string;
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
}): boolean {
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)))
    : null;
  const matches = (entry: Pick<PendingNewTask, "environmentId" | "projectId">) =>
    (input.environmentId === null || entry.environmentId === input.environmentId) &&
    (projectKeys === null ||
      projectKeys.has(scopedProjectKey(entry.environmentId, entry.projectId)));
  if (input.pendingTasks.some(matches)) return true;
  return input.threads.some((thread) => {
    if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage) || !matches(thread))
      return false;
    if (
      input.snoozeEnvironmentIds.has(thread.environmentId) &&
      effectiveSnoozed(thread, { now: input.now })
    )
      return false;
    return (
      !input.settlementEnvironmentIds.has(thread.environmentId) ||
      thread.settledOverride !== "settled" ||
      input.queuedThreadKeys.has(scopedThreadKey(thread.environmentId, thread.id))
    );
  });
}

export interface HomeGlimmerHeroSessionPartition {
  readonly attentionThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly heroThreadKeys: ReadonlySet<string>;
}

/**
 * Extracts active/attention regular sessions for the top Cobalt Hero card independently of
 * whether the lower segmented list is viewing "sessions" or "assistants".
 */
export function extractHomeGlimmerHeroSessions(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly now: string;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): HomeGlimmerHeroSessionPartition {
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const attentionThreads: EnvironmentThreadShell[] = [];
  const runningThreads: EnvironmentThreadShell[] = [];
  const heroThreadKeys = new Set<string>();

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    if (!isListedThreadLineage(thread.lineage)) continue;
    if (isAssistantOwnedThread(thread)) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    if (projectKeys !== null && !projectKeys.has(`${thread.environmentId}:${thread.projectId}`)) {
      continue;
    }
    const supportsSnooze = input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true;
    if (supportsSnooze && effectiveSnoozed(thread, { now: input.now })) continue;
    const threadKey = `${thread.environmentId}:${thread.id}`;
    const hasQueuedMessages = input.queuedThreadKeys?.has(threadKey) === true;
    const supportsSettlement = input.settlementEnvironmentIds?.has(thread.environmentId) ?? true;
    if (supportsSettlement && thread.settledOverride === "settled" && !hasQueuedMessages) continue;

    if (isGlimmerAttentionThread(thread)) {
      attentionThreads.push(thread);
      heroThreadKeys.add(threadKey);
    } else if (isGlimmerRunningThread(thread)) {
      runningThreads.push(thread);
      heroThreadKeys.add(threadKey);
    }
  }

  const sortActiveSessions = (list: ReadonlyArray<EnvironmentThreadShell>) =>
    Arr.sort(
      list,
      Order.mapInput(
        Order.Struct({
          timestamp: Order.flip(Order.Number),
          id: Order.String,
        }),
        (thread: EnvironmentThreadShell) => ({
          timestamp: getThreadSortTimestamp(thread, "updated_at"),
          id: String(thread.id),
        }),
      ),
    );

  return {
    attentionThreads: sortActiveSessions(attentionThreads),
    runningThreads: sortActiveSessions(runningThreads),
    heroThreadKeys,
  };
}

export function collectHomeActiveAssistantThreadKeys(
  partition: HomeActiveAssistantPartition,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const thread of partition.attentionAssistants) {
    keys.add(`${thread.environmentId}:${thread.id}`);
  }
  for (const thread of partition.runningAssistants) {
    keys.add(`${thread.environmentId}:${thread.id}`);
  }
  return keys;
}

/**
 * By default (`includeAssistants === false`), the Home sessions list only keeps regular
 * sessions so assistant threads stay cleanly separated in their own card / tab.
 */
export function filterHomeThreadsByAssistantVisibility(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  includeAssistants: boolean,
): ReadonlyArray<EnvironmentThreadShell> {
  if (includeAssistants) return threads;
  return threads.filter((thread) => !isAssistantOwnedThread(thread));
}

export function resolveHomeGlimmerStatusEnvironment<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly connection: { readonly phase: string };
  },
>(environments: ReadonlyArray<T>, selectedEnvironmentId: EnvironmentId | null): T | null {
  if (selectedEnvironmentId !== null) {
    return (
      environments.find(
        (entry) =>
          entry.environmentId === selectedEnvironmentId && entry.connection.phase === "connected",
      ) ?? null
    );
  }
  return environments.find((entry) => entry.connection.phase === "connected") ?? null;
}

export interface HomeActiveAssistantPartition {
  readonly attentionAssistants: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningAssistants: ReadonlyArray<EnvironmentThreadShell>;
}

export function extractHomeActiveAssistantThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
}): HomeActiveAssistantPartition {
  const attentionAssistants: EnvironmentThreadShell[] = [];
  const runningAssistants: EnvironmentThreadShell[] = [];

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    if (!isAssistantOwnedThread(thread) || !isAssistantThreadActive(thread)) continue;
    if (isHomeThreadNeedingAttention(thread)) {
      attentionAssistants.push(thread);
    } else {
      runningAssistants.push(thread);
    }
  }

  const sortActiveAssistants = (list: ReadonlyArray<EnvironmentThreadShell>) =>
    Arr.sort(
      list,
      Order.mapInput(
        Order.Struct({
          timestamp: Order.flip(Order.Number),
          id: Order.String,
        }),
        (thread: EnvironmentThreadShell) => ({
          timestamp: getThreadSortTimestamp(thread, "updated_at"),
          id: String(thread.id),
        }),
      ),
    );

  return {
    attentionAssistants: sortActiveAssistants(attentionAssistants),
    runningAssistants: sortActiveAssistants(runningAssistants),
  };
}

export interface HomeAssistantChatTarget {
  readonly environmentId: string;
  readonly assistantThreadId: string;
  readonly conversationThreadId: string;
  readonly name: string;
  readonly role: string;
  readonly preset?: AssistantPreset;
  readonly isButler: boolean;
  readonly parentTitle: string | null;
}

export function resolveHomeAssistantChatTarget(
  thread: EnvironmentThreadShell,
  allThreads: ReadonlyArray<EnvironmentThreadShell>,
): HomeAssistantChatTarget {
  const parentThread =
    thread.assistantConversationOf !== undefined
      ? (allThreads.find(
          (candidate) =>
            candidate.environmentId === thread.environmentId &&
            candidate.id === thread.assistantConversationOf,
        ) ?? null)
      : null;
  const profile = parentThread?.assistantProfile ?? thread.assistantProfile;
  const isButler = profile?.kind === "butler";
  const preset: AssistantPreset | undefined =
    profile !== undefined ? (profile.kind === "butler" ? "butler" : profile.preset) : undefined;
  return {
    environmentId: String(thread.environmentId),
    assistantThreadId: String(thread.assistantConversationOf ?? thread.id),
    conversationThreadId: String(thread.id),
    name: displayThreadTitle(parentThread?.title ?? thread.title, m),
    role: profile?.role ?? "",
    ...(preset !== undefined ? { preset } : {}),
    isButler,
    parentTitle: parentThread ? displayThreadTitle(parentThread.title, m) : null,
  };
}

/** The scope the thread list's project filter shows; an archived or unknown key shows all projects. */
export function resolveHomeProjectFilterScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  projects: ReadonlyArray<EnvironmentProject>,
  options: {
    readonly selectedProjectKey: string | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
): HomeProjectScope | null {
  // A legacy per-environment scratch key resolves here; the stored value is only
  // rewritten when the user picks a filter.
  const key = resolveScratchProjectScopeKey(options.selectedProjectKey, projects, {
    sidebarProjectGroupingMode: options.projectGroupingMode,
    sidebarProjectGroupingOverrides: {},
  });
  return pickableProjectGroups(scopes).find((scope) => scope.key === key) ?? null;
}

export function findHomeProjectScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  key: string | null,
): HomeProjectScope | null {
  if (key === null) {
    return null;
  }
  return (
    scopes.find((scope) => scope.key === key) ??
    scopes.find((scope) =>
      scope.projectRefs.some(
        (projectRef) => scopedProjectKey(projectRef.environmentId, projectRef.projectId) === key,
      ),
    ) ??
    null
  );
}

export function shouldCollapseHomeQuotaCard(input: {
  readonly hasHeroCard: boolean;
  readonly hasActiveAssistantsCard: boolean;
}): boolean {
  return input.hasHeroCard || input.hasActiveAssistantsCard;
}

export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectSortOrder;
}): ReadonlyArray<HomeProjectScope> {
  const scopeKeyByProjectRef = new Map(
    input.scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (projectRef) =>
          [scopedProjectKey(projectRef.environmentId, projectRef.projectId), scope.key] as const,
      ),
    ),
  );
  const latestActivityByScope = new Map<string, number>();
  const recordActivity = (scopeKey: string | undefined, timestamp: number) => {
    if (!scopeKey || !Number.isFinite(timestamp)) return;
    latestActivityByScope.set(
      scopeKey,
      Math.max(latestActivityByScope.get(scopeKey) ?? Number.NEGATIVE_INFINITY, timestamp),
    );
  };

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(thread.environmentId, thread.projectId)),
      getThreadSortTimestamp(thread, input.projectSortOrder),
    );
  }
  for (const pendingTask of input.pendingTasks) {
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(pendingTask.environmentId, pendingTask.projectId)),
      Date.parse(pendingTask.createdAt),
    );
  }

  return Arr.sort(
    input.scopes,
    Order.mapInput(
      Order.Struct({
        timestamp: Order.flip(Order.Number),
        title: Order.String,
        key: Order.String,
      }),
      (scope: HomeProjectScope) => ({
        timestamp:
          latestActivityByScope.get(scope.key) ??
          Math.max(
            ...scope.projects.map((project) =>
              getProjectSortTimestamp(project, input.projectSortOrder),
            ),
          ),
        title: scope.title,
        key: scope.key,
      }),
    ),
  );
}
