import { latestAssistantReplyText } from "@t3tools/shared/markdownPlainText";
import type { AssistantPreset, AssistantProfile } from "@t3tools/contracts";

import {
  listDelegatedTasks,
  type AssistantGroup,
  type HubThread,
} from "./assistantHubStatus.logic";
import { assistantPresetText } from "./i18n/assistantText";

export {
  assistantThreadKey,
  buildAssistantGroups,
  collectAssistantFamilyRoots,
  hasUnreadAssistantReply,
  hasUnreadDelegatedTask,
  isAvailableAssistant,
  summarizeAssistantHubStatus,
  type AssistantGroupStatusSummary,
  type AssistantHubBadgeKind,
  type AssistantHubStatusSummary,
  type AssistantLiveMood,
} from "./assistantHubStatus.logic";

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

const ASSISTANT_FILTERS = ["All", "Assistant", "Delegated tasks"] as const;
export type AssistantFilter = (typeof ASSISTANT_FILTERS)[number];

export function latestAssistantReplyPreview(
  history: ReadonlyArray<Pick<HubThread, "assistantReply">>,
): string | null {
  return latestAssistantReplyText(history);
}

const normalizeSearch = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
const matchesSearch = (query: string, ...terms: ReadonlyArray<string | undefined>) =>
  query === "" || terms.some((term) => term !== undefined && normalizeSearch(term).includes(query));

export function matchesAssistant(thread: HubThread, query: string) {
  return matchesSearch(
    normalizeSearch(query.trim()),
    thread.title,
    thread.assistantProfile?.role,
    thread.modelSelection.model,
    thread.assistantReply?.text,
  );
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
