import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  AssistantPreset,
  AssistantProfile,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";

import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { assistantPresetText } from "./i18n/assistantText";

export const SPECIALIST_PRESETS = [
  "intelligence",
  "development",
  "design",
  "writing",
  "slides",
  "research",
] as const satisfies ReadonlyArray<AssistantPreset>;

export function createAssistantPreset(preset: AssistantPreset, locale: "en" | "zh") {
  const { name, role, instructions } = assistantPresetText(preset, locale);
  const profile: AssistantProfile = {
    kind: preset === "butler" ? "butler" : "assistant",
    preset,
    role,
    instructions,
  };
  return { name, profile };
}

type HubThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "title"
  | "createdAt"
  | "updatedAt"
  | "latestUserMessageAt"
  | "lastVisitedAt"
  | "deletedAt"
  | "archivedAt"
  | "lineage"
  | "delegatedFrom"
  | "assistantProfile"
  | "assistantConversationOf"
  | "assistantReply"
  | "modelSelection"
> &
  Partial<
    Pick<
      EnvironmentThreadShell,
      | "projectId"
      | "settledOverride"
      | "hasPendingApprovals"
      | "hasPendingUserInput"
      | "pendingSubagentRequest"
      | "pendingGuestMessageCount"
      | "hasActionableProposedPlan"
      | "interactionMode"
      | "blockedOnThreadWait"
      | "pendingBackgroundTasks"
      | "latestRun"
      | "runtime"
    >
  >;

export type AssistantLiveMood = "idle" | "working" | "waiting" | "error" | "unread";

export type AssistantHubBadgeKind = "waiting" | "error" | "working" | "unread" | "none";

export interface AssistantGroupStatusSummary {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
  readonly delegatedCount: number;
  readonly delegatedRunningCount: number;
  readonly delegatedWaitingCount: number;
  readonly delegatedErrorCount: number;
  readonly delegatedUnreadCount: number;
  readonly mood: AssistantLiveMood;
}

export interface AssistantHubStatusSummary<T extends HubThread = HubThread> {
  readonly groups: ReadonlyArray<AssistantGroup<T>>;
  readonly tasks: ReadonlyArray<{ readonly thread: T; readonly assistant: T }>;
  readonly byAssistantKey: ReadonlyMap<string, AssistantGroupStatusSummary>;
  readonly tasksByAssistantKey: ReadonlyMap<string, ReadonlyArray<T>>;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
  readonly delegatedCount: number;
  readonly badgeKind: AssistantHubBadgeKind;
}

const ASSISTANT_FILTERS = ["All", "Assistant", "Delegated tasks"] as const;
export type AssistantFilter = (typeof ASSISTANT_FILTERS)[number];

export function assistantThreadKey(thread: Pick<HubThread, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

type EnvironmentScope = EnvironmentId | ReadonlySet<EnvironmentId> | null;

function matchesEnvironmentScope(environmentId: EnvironmentId, scope: EnvironmentScope): boolean {
  if (scope === null) return false;
  if (typeof scope === "string") return environmentId === scope;
  return scope.has(environmentId);
}

export function isAvailableAssistant(thread: HubThread, environmentScope: EnvironmentScope) {
  return (
    matchesEnvironmentScope(thread.environmentId, environmentScope) &&
    thread.assistantProfile !== undefined &&
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.delegatedFrom == null &&
    thread.deletedAt == null &&
    thread.archivedAt == null
  );
}

function maxIsoTimestamp(left?: string | null, right?: string | null): string {
  const a = left ?? "";
  const b = right ?? "";
  return a >= b ? a : b;
}

export function hasUnreadAssistantReply(thread: HubThread, localVisit?: string) {
  const updatedAt = thread.assistantReply?.updatedAt;
  return (
    updatedAt !== undefined &&
    updatedAt > (thread.lastVisitedAt ?? "") &&
    updatedAt > (localVisit ?? "")
  );
}

export function hasUnreadDelegatedTask(thread: HubThread, localVisit?: string): boolean {
  if (thread.deletedAt != null || thread.archivedAt != null) return false;
  if (thread.settledOverride === "settled") return false;
  if (hasUnreadAssistantReply(thread, localVisit)) return true;
  const runStatus = thread.latestRun?.status ?? null;
  const completedAt = thread.latestRun?.completedAt ?? null;
  if (
    (runStatus === "completed" || runStatus === "failed") &&
    typeof completedAt === "string" &&
    completedAt.length > 0
  ) {
    const visitCutoff = maxIsoTimestamp(thread.lastVisitedAt, localVisit);
    return completedAt > visitCutoff;
  }
  return false;
}

function classifyAssistantThreadWorkState(
  thread: HubThread,
): "waiting" | "error" | "running" | "idle" {
  const active = classifyPersonalActiveThread({
    id: thread.id,
    environmentId: thread.environmentId,
    projectId: thread.projectId ?? ("" as ProjectId),
    title: thread.title,
    updatedAt: thread.updatedAt,
    deletedAt: thread.deletedAt,
    archivedAt: thread.archivedAt,
    settledOverride: thread.settledOverride ?? null,
    hasPendingApprovals: thread.hasPendingApprovals ?? false,
    hasPendingUserInput: thread.hasPendingUserInput ?? false,
    pendingSubagentRequest: thread.pendingSubagentRequest ?? null,
    pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
    hasActionableProposedPlan: thread.hasActionableProposedPlan ?? false,
    interactionMode: thread.interactionMode ?? "default",
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
    pendingBackgroundTasks: thread.pendingBackgroundTasks ?? [],
    latestRun: thread.latestRun ?? null,
    runtime: thread.runtime ?? null,
  });
  if (active === null) return "idle";
  if (active.kind === "attention") return "waiting";
  if (active.kind === "error") return "error";
  return "running";
}

export function latestAssistantReplyPreview(
  history: ReadonlyArray<Pick<HubThread, "assistantReply">>,
): string | null {
  let latest: { text: string; updatedAt: string } | null = null;
  for (const thread of history) {
    const reply = thread.assistantReply;
    const cleaned = reply?.text.replace(/\s+/g, " ").trim();
    if (!reply || !cleaned) continue;
    if (latest === null || reply.updatedAt > latest.updatedAt) {
      latest = { text: cleaned, updatedAt: reply.updatedAt };
    }
  }
  return latest?.text ?? null;
}

const normalizeSearch = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
const matchesSearch = (query: string, ...terms: ReadonlyArray<string | undefined>) =>
  query === "" || terms.some((term) => term !== undefined && normalizeSearch(term).includes(query));
const activityAt = (thread: HubThread) => {
  const replyAt = thread.assistantReply?.updatedAt;
  const userAt = thread.latestUserMessageAt;
  if (!replyAt) return userAt ?? thread.updatedAt;
  return userAt && userAt > replyAt ? userAt : replyAt;
};

export function matchesAssistant(thread: HubThread, query: string) {
  return matchesSearch(
    normalizeSearch(query.trim()),
    thread.title,
    thread.assistantProfile?.role,
    thread.modelSelection.model,
    thread.assistantReply?.text,
  );
}

export function buildAssistantGroups<T extends HubThread>(
  threads: ReadonlyArray<T>,
  environmentScope: EnvironmentScope,
) {
  const conversations = new Map<string, T[]>();
  for (const thread of threads) {
    if (
      !matchesEnvironmentScope(thread.environmentId, environmentScope) ||
      thread.assistantConversationOf === undefined ||
      thread.deletedAt != null ||
      thread.archivedAt != null
    ) {
      continue;
    }
    const key = scopedThreadKey(
      scopeThreadRef(thread.environmentId, thread.assistantConversationOf),
    );
    const group = conversations.get(key);
    if (group) group.push(thread);
    else conversations.set(key, [thread]);
  }
  return threads
    .filter((thread) => isAvailableAssistant(thread, environmentScope))
    .map((assistant) => {
      const history = [assistant, ...(conversations.get(assistantThreadKey(assistant)) ?? [])];
      history.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const latestActivityAt = history.reduce(
        (latest, thread) => (activityAt(thread) > latest ? activityAt(thread) : latest),
        activityAt(assistant),
      );
      return { assistant, history, latestActivityAt };
    })
    .sort(
      (a, b) =>
        Number(b.assistant.assistantProfile?.kind === "butler") -
          Number(a.assistant.assistantProfile?.kind === "butler") ||
        b.latestActivityAt.localeCompare(a.latestActivityAt),
    );
}

type AssistantGroup<T extends HubThread> = ReturnType<typeof buildAssistantGroups<T>>[number];

function listDelegatedTasks<T extends HubThread>(
  threads: ReadonlyArray<T>,
  groups: ReadonlyArray<AssistantGroup<T>>,
) {
  const children = new Map<string, T[]>();
  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const parent =
      thread.delegatedFrom ??
      (thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId !== null
        ? scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId)
        : null);
    if (parent === null) continue;
    const key = scopedThreadKey(parent);
    const siblings = children.get(key);
    if (siblings) siblings.push(thread);
    else children.set(key, [thread]);
  }
  const visited = new Set(groups.flatMap(({ history }) => history.map(assistantThreadKey)));
  const tasks: { thread: T; assistant: T }[] = [];
  for (const { assistant, history } of groups) {
    const queue = history.map(assistantThreadKey);
    for (const parent of queue) {
      for (const thread of children.get(parent) ?? []) {
        const key = assistantThreadKey(thread);
        if (visited.has(key)) continue;
        visited.add(key);
        tasks.push({ thread, assistant });
        queue.push(key);
      }
    }
  }
  return tasks.sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
}

function summarizeAssistantGroupStatus<T extends HubThread>(input: {
  readonly history: ReadonlyArray<T>;
  readonly delegatedTasks: ReadonlyArray<T>;
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
}): AssistantGroupStatusSummary {
  let runningCount = 0;
  let waitingCount = 0;
  let errorCount = 0;
  let unreadCount = 0;
  let delegatedRunningCount = 0;
  let delegatedWaitingCount = 0;
  let delegatedErrorCount = 0;
  let delegatedUnreadCount = 0;

  const seen = new Set<string>();
  for (const thread of input.history) {
    const key = assistantThreadKey(thread);
    if (seen.has(key)) continue;
    seen.add(key);
    const workState = classifyAssistantThreadWorkState(thread);
    if (workState === "waiting") waitingCount += 1;
    else if (workState === "error") errorCount += 1;
    else if (workState === "running") runningCount += 1;
    if (hasUnreadAssistantReply(thread, input.localVisitsByKey?.[key])) {
      unreadCount += 1;
    }
  }

  let delegatedCount = 0;
  for (const thread of input.delegatedTasks) {
    const key = assistantThreadKey(thread);
    if (seen.has(key)) continue;
    seen.add(key);
    delegatedCount += 1;
    const workState = classifyAssistantThreadWorkState(thread);
    if (workState === "waiting") {
      waitingCount += 1;
      delegatedWaitingCount += 1;
    } else if (workState === "error") {
      errorCount += 1;
      delegatedErrorCount += 1;
    } else if (workState === "running") {
      runningCount += 1;
      delegatedRunningCount += 1;
    }
    if (hasUnreadDelegatedTask(thread, input.localVisitsByKey?.[key])) {
      unreadCount += 1;
      delegatedUnreadCount += 1;
    }
  }

  const mood: AssistantLiveMood =
    waitingCount > 0
      ? "waiting"
      : errorCount > 0
        ? "error"
        : runningCount > 0
          ? "working"
          : unreadCount > 0
            ? "unread"
            : "idle";

  return {
    runningCount,
    waitingCount,
    errorCount,
    unreadCount,
    delegatedCount,
    delegatedRunningCount,
    delegatedWaitingCount,
    delegatedErrorCount,
    delegatedUnreadCount,
    mood,
  };
}

export function summarizeAssistantHubStatus<T extends HubThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly environmentIds?: ReadonlyArray<EnvironmentId> | ReadonlySet<EnvironmentId> | undefined;
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
}): AssistantHubStatusSummary<T> {
  const environmentScope: EnvironmentScope =
    input.environmentIds !== undefined
      ? input.environmentIds instanceof Set
        ? input.environmentIds
        : new Set(input.environmentIds)
      : input.environmentId;
  const groups = buildAssistantGroups(input.threads, environmentScope);
  const tasks = listDelegatedTasks(input.threads, groups);
  const tasksByAssistantKey = new Map<string, T[]>();
  for (const item of tasks) {
    const key = assistantThreadKey(item.assistant);
    const list = tasksByAssistantKey.get(key);
    if (list) list.push(item.thread);
    else tasksByAssistantKey.set(key, [item.thread]);
  }

  const byAssistantKey = new Map<string, AssistantGroupStatusSummary>();
  let runningCount = 0;
  let waitingCount = 0;
  let errorCount = 0;
  let unreadCount = 0;
  let delegatedCount = 0;

  for (const group of groups) {
    const key = assistantThreadKey(group.assistant);
    const summary = summarizeAssistantGroupStatus({
      history: group.history,
      delegatedTasks: tasksByAssistantKey.get(key) ?? [],
      localVisitsByKey: input.localVisitsByKey,
    });
    byAssistantKey.set(key, summary);
    runningCount += summary.runningCount;
    waitingCount += summary.waitingCount;
    errorCount += summary.errorCount;
    unreadCount += summary.unreadCount;
    delegatedCount += summary.delegatedCount;
  }

  const badgeKind: AssistantHubBadgeKind =
    waitingCount > 0
      ? "waiting"
      : errorCount > 0
        ? "error"
        : runningCount > 0
          ? "working"
          : unreadCount > 0
            ? "unread"
            : "none";

  return {
    groups,
    tasks,
    byAssistantKey,
    tasksByAssistantKey,
    runningCount,
    waitingCount,
    errorCount,
    unreadCount,
    delegatedCount,
    badgeKind,
  };
}

/**
 * Collects thread family roots for every assistant and its recent conversations so delegated
 * child tasks created from follow-up conversations hydrate proactively.
 */
export function collectAssistantFamilyRoots<T extends HubThread>(
  groups: ReadonlyArray<AssistantGroup<T>>,
  maxRoots = 24,
): ScopedThreadRef[] {
  const roots: ScopedThreadRef[] = [];
  const seen = new Set<string>();
  const add = (thread: T) => {
    if (roots.length >= maxRoots) return;
    const key = assistantThreadKey(thread);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push(scopeThreadRef(thread.environmentId, thread.id));
  };
  // First ensure every assistant's root thread and newest conversation are included.
  for (const { assistant, history } of groups) {
    add(assistant);
    if (history[0]) add(history[0]);
  }
  // Then fill remaining budget with recent follow-up conversations across assistants.
  for (const { history } of groups) {
    for (const thread of history) {
      if (roots.length >= maxRoots) break;
      add(thread);
    }
  }
  return roots;
}

export function filterAssistantHub<T extends HubThread>(input: {
  threads: ReadonlyArray<T>;
  groups: ReadonlyArray<AssistantGroup<T>>;
  filter: AssistantFilter;
  query: string;
}) {
  const { threads, groups, filter } = input;
  const query = normalizeSearch(input.query.trim());
  return {
    assistants:
      filter === "Delegated tasks"
        ? []
        : groups.filter(
            ({ assistant, history }) =>
              matchesSearch(
                query,
                assistant.title,
                assistant.assistantProfile?.role,
                assistant.modelSelection.model,
              ) ||
              history.some((thread) =>
                matchesSearch(query, thread.title, thread.assistantReply?.text),
              ),
          ),
    tasks:
      filter === "Assistant"
        ? []
        : listDelegatedTasks(threads, groups).filter(({ thread, assistant }) =>
            matchesSearch(query, thread.title, assistant.title, thread.modelSelection.model),
          ),
  };
}
