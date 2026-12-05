import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type ProviderOptionSelection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import type { UiLocale } from "~/i18n";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadStateAtom } from "../state/threads";
import { assistantPresetText } from "./i18n/assistantText";
import { orchestratorRoomsText, type OrchestratorRoomsCopyKey } from "./i18n/orchestratorRoomsText";
import {
  buildAssistantRoomRolePrompt,
  getGroupRoomsSnapshot,
  isGroupRoomPassReply,
  updateGroupRoomParticipant,
  type GroupRoomMessage,
  type GroupRoomMessageStatus,
} from "./orchestratorRooms";

const ROOM_TIME_FORMATTERS: Record<UiLocale, Intl.DateTimeFormat> = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }),
  en: new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }),
};

export function formatRoomMessageTime(iso: string, locale: UiLocale): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return ROOM_TIME_FORMATTERS[locale].format(parsed);
}

export function formatBytesShort(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes}B`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)}KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)}MB`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function readAssistantDetailRolePrompt(
  assistant: EnvironmentThreadShell,
  locale: UiLocale,
): { readonly rolePrompt: string; readonly hasFullProfile: boolean } {
  const detailState = appAtomRegistry.get(
    environmentThreadStateAtom(assistant.environmentId, assistant.id),
  );
  if (AsyncResult.isSuccess(detailState)) {
    const projection = Option.getOrNull(detailState.value.data);
    const fullProfile = projection?.thread.assistantProfile;
    if (fullProfile) {
      return {
        rolePrompt: buildAssistantRoomRolePrompt(fullProfile, locale),
        hasFullProfile: true,
      };
    }
  }
  const summary = assistant.assistantProfile;
  const presetInstructions = summary?.preset
    ? assistantPresetText(summary.preset, locale === "zh-CN" ? "zh" : "en").instructions
    : undefined;
  return {
    rolePrompt: buildAssistantRoomRolePrompt(
      {
        role: summary?.role,
        instructions: presetInstructions,
      },
      locale,
    ),
    hasFullProfile: false,
  };
}

export function hydrateParticipantAssistantInstructions(params: {
  readonly roomId: string;
  readonly participantId: string;
  readonly initialRolePrompt: string;
  readonly assistant: EnvironmentThreadShell;
  readonly locale: UiLocale;
}): void {
  const { roomId, participantId, initialRolePrompt, assistant, locale } = params;
  const stateAtom = environmentThreadStateAtom(assistant.environmentId, assistant.id);
  let settled = false;
  let unsubscribe: (() => void) | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    unsubscribe?.();
  };

  unsubscribe = appAtomRegistry.subscribe(stateAtom, (nextState) => {
    if (settled || !AsyncResult.isSuccess(nextState)) return;
    const projection = Option.getOrNull(nextState.value.data);
    const fullProfile = projection?.thread.assistantProfile;
    if (!fullProfile) return;
    const richPrompt = buildAssistantRoomRolePrompt(fullProfile, locale);
    const liveMember = getGroupRoomsSnapshot()
      .rooms.find((room) => room.id === roomId)
      ?.participants.find((member) => member.id === participantId);
    if (
      liveMember &&
      liveMember.rolePrompt === initialRolePrompt &&
      richPrompt.length > 0 &&
      richPrompt !== liveMember.rolePrompt
    ) {
      updateGroupRoomParticipant(roomId, participantId, { rolePrompt: richPrompt });
    }
    cleanup();
  });

  timeoutId = setTimeout(cleanup, 3000);
}

export function formatParticipantEffortLabel(
  options: readonly ProviderOptionSelection[] | undefined,
): string | null {
  if (!options || options.length === 0) return null;
  const priorityIds = new Set([
    "reasoningEffort",
    "effort",
    "thought_level",
    "variant",
    "thinking",
  ]);
  const primary = options.find((item) => priorityIds.has(item.id)) ?? options[0];
  if (!primary) return null;
  return typeof primary.value === "boolean"
    ? `${primary.id}: ${primary.value ? "on" : "off"}`
    : primary.value;
}

interface DiscussionContextMeta {
  readonly topic: string;
  readonly replies: readonly GroupRoomMessage[];
  readonly hasRealSummary: boolean;
}

export function buildDiscussionMetaMap(messages: readonly GroupRoomMessage[]): {
  readonly byCompletionId: ReadonlyMap<string, DiscussionContextMeta>;
  readonly topicBySummaryId: ReadonlyMap<string, string>;
} {
  const byCompletionId = new Map<string, DiscussionContextMeta>();
  const topicBySummaryId = new Map<string, string>();
  let topic = "";
  let replies: GroupRoomMessage[] = [];
  let hasRealSummary = false;

  for (const message of messages) {
    if (message.role === "user") {
      topic = message.text;
      replies = [];
      hasRealSummary = false;
    } else if (message.role === "assistant" && message.kind === "summary") {
      hasRealSummary = true;
      topicBySummaryId.set(message.id, topic);
    } else if (
      message.role === "assistant" &&
      message.status === "done" &&
      message.isPass !== true &&
      message.text.trim().length > 0 &&
      !isGroupRoomPassReply(message.text)
    ) {
      replies.push(message);
    } else if (
      message.role === "system" &&
      (message.discussionCompleted ||
        (["en", "zh-CN"] as const).some(
          (loc) =>
            message.text ===
            orchestratorRoomsText("System budget finished notice", { max: message.round }, loc),
        ))
    ) {
      const finalRound = Math.max(0, ...replies.map((reply) => reply.round));
      byCompletionId.set(message.id, {
        topic,
        replies: replies.filter((reply) => reply.round === finalRound),
        hasRealSummary,
      });
    }
  }
  return { byCompletionId, topicBySummaryId };
}

export function statusBadgeMeta(status: GroupRoomMessageStatus): {
  readonly variant: "secondary" | "info" | "success" | "error" | "warning";
  readonly labelKey: OrchestratorRoomsCopyKey;
} {
  switch (status) {
    case "pending":
      return { variant: "secondary", labelKey: "Message status pending" };
    case "streaming":
      return { variant: "info", labelKey: "Message status streaming" };
    case "done":
      return { variant: "success", labelKey: "Message status done" };
    case "error":
      return { variant: "error", labelKey: "Message status error" };
    case "aborted":
      return { variant: "warning", labelKey: "Message status aborted" };
  }
}

export function memberAvatarChar(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "?";
  return Array.from(trimmed)[0]!.toUpperCase();
}
