import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";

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
>;

export const ASSISTANT_FILTERS = ["All", "Assistant", "Delegated tasks"] as const;
export type AssistantFilter = (typeof ASSISTANT_FILTERS)[number];

export function assistantThreadKey(thread: HubThread) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

export function isAvailableAssistant(thread: HubThread, environmentId: EnvironmentId | null) {
  return (
    thread.environmentId === environmentId &&
    thread.assistantProfile !== undefined &&
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.delegatedFrom == null &&
    thread.deletedAt == null &&
    thread.archivedAt == null
  );
}

export function hasUnreadAssistantReply(thread: HubThread, localVisit?: string) {
  const updatedAt = thread.assistantReply?.updatedAt;
  return (
    updatedAt !== undefined &&
    updatedAt > (thread.lastVisitedAt ?? "") &&
    updatedAt > (localVisit ?? "")
  );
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
  environmentId: EnvironmentId | null,
) {
  const conversations = new Map<string, T[]>();
  for (const thread of threads) {
    if (
      thread.environmentId !== environmentId ||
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
    .filter((thread) => isAvailableAssistant(thread, environmentId))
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
