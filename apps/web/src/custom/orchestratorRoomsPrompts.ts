import {
  type GroupRoomExecutionMode,
  type GroupRoomMessageKind,
  type GroupRoomParticipant,
  type GroupRoomMessage,
  type GroupChatRoom,
} from "@t3tools/shared/custom/group-rooms";
import { readUiLocale, type UiLocale } from "~/i18n";
import { GROUP_ROOM_ALL_MENTION_TOKENS, orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { MAX_ASSISTANT_ROLE_PROMPT_CHARS, clampGroupRoomMaxRounds } from "./orchestratorRoomsModel";

const MAX_TRANSCRIPT_ITEMS = 8;
const MAX_TRANSCRIPT_ENTRY_CHARS = 800;

export interface GroupRoomRoundGuardInput {
  readonly currentRound: number;
  readonly maxRounds: number;
  readonly aborted: boolean;
}

export interface BuildRoomTurnPromptInput {
  readonly room: Pick<GroupChatRoom, "name" | "mode" | "maxRounds" | "participants"> & {
    readonly executionMode?: GroupRoomExecutionMode | undefined;
  };
  readonly participant: Pick<
    GroupRoomParticipant,
    "id" | "name" | "handle" | "model" | "rolePrompt"
  > & {
    readonly lastSeenMessageId?: string | undefined;
  };
  readonly userMessage: string;
  readonly recentTranscript: readonly (Pick<
    GroupRoomMessage,
    "role" | "participantId" | "authorName" | "handle" | "model" | "text" | "round" | "status"
  > & {
    readonly id?: string | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
    readonly isPass?: true | undefined;
  })[];
  readonly round: number;
  readonly reuseThread?: boolean | undefined;
  readonly isContinueRound?: boolean | undefined;
  readonly isScoutTurn?: boolean | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly locale?: UiLocale | undefined;
}

export interface BuildRoomSummaryPromptInput {
  readonly room: Pick<GroupChatRoom, "name" | "mode" | "maxRounds" | "participants"> & {
    readonly executionMode?: GroupRoomExecutionMode | undefined;
  };
  readonly host: Pick<GroupRoomParticipant, "id" | "name" | "handle" | "model" | "rolePrompt"> & {
    readonly lastSeenMessageId?: string | undefined;
  };
  readonly userMessage: string;
  readonly discussionMessages: readonly (Pick<
    GroupRoomMessage,
    "role" | "participantId" | "authorName" | "handle" | "model" | "text" | "round" | "status"
  > & {
    readonly id?: string | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
    readonly isPass?: true | undefined;
  })[];
  readonly totalRounds: number;
  readonly reuseThread?: boolean | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly locale?: UiLocale | undefined;
}

export interface ActiveMentionQuery {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export interface OrchestratorSituationItem {
  readonly kind: "running" | "attention" | "error";
  readonly projectTitle: string;
  readonly threadTitle: string;
}

export interface OrchestratorSituationSummary {
  readonly runningCount: number;
  readonly attentionCount: number;
  readonly errorCount: number;
  readonly items: readonly OrchestratorSituationItem[];
}

const ALL_MENTION_TOKENS = new Set(GROUP_ROOM_ALL_MENTION_TOKENS);

export function buildOrchestratorDispatchPrompt(input: {
  readonly templateContent: string;
  readonly includeSituationContext: boolean;
  readonly situation: OrchestratorSituationSummary;
  readonly locale?: UiLocale | undefined;
}): string {
  const content = input.templateContent.trim();
  if (!input.includeSituationContext) {
    return content;
  }
  const locale = input.locale ?? readUiLocale();
  const lines: string[] = [
    orchestratorRoomsText("Situation snapshot heading", undefined, locale),
    orchestratorRoomsText(
      "Situation counts line",
      {
        running: input.situation.runningCount,
        attention: input.situation.attentionCount,
        error: input.situation.errorCount,
      },
      locale,
    ),
  ];

  if (input.situation.items.length === 0) {
    lines.push(orchestratorRoomsText("Situation all idle line", undefined, locale));
  } else {
    for (const item of input.situation.items.slice(0, 12)) {
      const statusLabel =
        item.kind === "attention"
          ? orchestratorRoomsText("Needs attention", undefined, locale)
          : item.kind === "error"
            ? orchestratorRoomsText("Status error", undefined, locale)
            : orchestratorRoomsText("Status running", undefined, locale);
      lines.push(
        orchestratorRoomsText(
          "Situation item line",
          {
            status: statusLabel,
            project: item.projectTitle,
            title: item.threadTitle,
          },
          locale,
        ),
      );
    }
  }

  return content.length > 0 ? `${content}\n\n${lines.join("\n")}` : lines.join("\n");
}

/**
 * Hard anti-infinite-loop guardrail.
 * Every round transition must pass this check; once aborted or the clamped budget
 * (1..6, default 2) is reached, no further model turn may be scheduled.
 */
export function canAdvanceGroupRoomRound(input: GroupRoomRoundGuardInput): boolean {
  if (input.aborted) {
    return false;
  }
  if (!Number.isFinite(input.currentRound) || !Number.isFinite(input.maxRounds)) {
    return false;
  }
  if (input.currentRound < 0) {
    return false;
  }
  const effectiveMax = clampGroupRoomMaxRounds(input.maxRounds);
  return Math.floor(input.currentRound) < effectiveMax;
}

/**
 * Resolves @mentions (@name, @handle, @all) in user text.
 * - Matches @all / @everyone / @所有人 / @全员 -> returns all participants.
 * - Matches @handle or @name (case-insensitive, supports names with spaces and CJK) -> returns matched participants deduplicated in mention order.
 * - When no participant is mentioned -> falls back to all participants.
 */
export function resolveMentionedParticipants<
  T extends Pick<GroupRoomParticipant, "id" | "name" | "handle"> & {
    readonly muted?: boolean | undefined;
  },
>(text: string, participants: readonly T[]): readonly T[] {
  if (participants.length === 0) {
    return [];
  }
  const unmutedParticipants = participants.filter((member) => member.muted !== true);
  const trimmed = text.trim();
  if (trimmed.length === 0 || !trimmed.includes("@")) {
    return unmutedParticipants;
  }

  const boundaryPrefix = /(?:^|[\s,，。:：;；!?！？(（[【])/;
  const tokenPattern = /(?:^|[\s,，。:：;；!?！？(（[【])@([^\s@,;，。:：;；!?！？)）\]】]+)/gu;

  let mentionAll = false;
  const matchedById = new Map<string, T>();
  const matchedOrder: T[] = [];
  const recordMatch = (member: T) => {
    if (matchedById.has(member.id)) return;
    matchedById.set(member.id, member);
    matchedOrder.push(member);
  };

  // Match @token occurrences (handles @all, @handle, and single-token @name).
  for (const match of trimmed.matchAll(tokenPattern)) {
    const rawToken = match[1]?.trim();
    if (!rawToken) continue;
    const lowered = rawToken.toLowerCase();
    if (ALL_MENTION_TOKENS.has(lowered)) {
      mentionAll = true;
      break;
    }
    const exactMatches = participants.filter(
      (member) =>
        member.handle.toLowerCase() === lowered || member.name.trim().toLowerCase() === lowered,
    );
    for (const exactMatch of exactMatches) {
      recordMatch(exactMatch);
    }
  }

  if (mentionAll) {
    return unmutedParticipants;
  }

  // Also support multi-word participant names such as "@Architect Claude".
  const lowerText = trimmed.toLowerCase();
  const multiWordMembers = participants
    .filter((member) => member.name.trim().includes(" "))
    .toSorted((left, right) => right.name.trim().length - left.name.trim().length);
  for (const member of multiWordMembers) {
    const target = `@${member.name.trim().toLowerCase()}`;
    let searchFrom = 0;
    while (searchFrom < lowerText.length) {
      const foundAt = lowerText.indexOf(target, searchFrom);
      if (foundAt < 0) break;
      const preceding = foundAt === 0 ? "" : trimmed.slice(foundAt - 1, foundAt);
      const after = trimmed.slice(foundAt + target.length, foundAt + target.length + 1);
      const validBefore = foundAt === 0 || boundaryPrefix.test(preceding);
      const validAfter = after.length === 0 || /[\s,，。:：;；!?！？)）\]】]/.test(after);
      if (validBefore && validAfter) {
        recordMatch(member);
        break;
      }
      searchFrom = foundAt + target.length;
    }
  }

  return matchedOrder.length > 0 ? matchedOrder : unmutedParticipants;
}

export function isGroupRoomPassReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  return /^`?\[PASS\]`?[.。!！\s]*$/i.test(trimmed);
}

export function buildAssistantRoomRolePrompt(
  profile: {
    readonly role?: string | undefined;
    readonly instructions?: string | undefined;
    readonly rules?: string | undefined;
    readonly references?: string | undefined;
  },
  locale: UiLocale = readUiLocale(),
): string {
  const role = profile.role?.trim() ?? "";
  const instructions = profile.instructions?.trim() ?? "";
  const rules = profile.rules?.trim() ?? "";
  const references = profile.references?.trim() ?? "";

  const parts: string[] = [];
  if (role.length > 0 && !instructions.startsWith(role)) {
    parts.push(role);
  }
  if (instructions.length > 0) {
    parts.push(instructions);
  }
  if (rules.length > 0) {
    const label = orchestratorRoomsText("Prompt rules heading", undefined, locale);
    parts.push(`${label}\n${rules}`);
  }
  if (references.length > 0) {
    const label = orchestratorRoomsText("Prompt references heading", undefined, locale);
    parts.push(`${label}\n${references}`);
  }
  const combined = parts.join("\n\n").trim();
  if (combined.length <= MAX_ASSISTANT_ROLE_PROMPT_CHARS) {
    return combined;
  }
  return `${combined.slice(0, MAX_ASSISTANT_ROLE_PROMPT_CHARS).trimEnd()}…`;
}

export function findActiveMentionQuery(
  text: string,
  caretPosition: number,
): ActiveMentionQuery | null {
  const safeCaret = Math.max(0, Math.min(text.length, Math.floor(caretPosition)));
  const beforeCaret = text.slice(0, safeCaret);
  const atIndex = beforeCaret.lastIndexOf("@");
  if (atIndex < 0) return null;
  if (atIndex > 0) {
    const prevChar = beforeCaret.slice(atIndex - 1, atIndex);
    if (!/[\s,，。:：;；!?！？(（[【]/.test(prevChar)) {
      return null;
    }
  }
  const query = beforeCaret.slice(atIndex + 1);
  if (/[\s@,;，。:：;；!?！？)）\]】]/.test(query)) {
    return null;
  }
  return {
    start: atIndex,
    end: safeCaret,
    query,
  };
}

export function applyMentionSuggestion(
  text: string,
  match: Pick<ActiveMentionQuery, "start" | "end">,
  token: string,
): { readonly text: string; readonly caretPosition: number } {
  const prefix = text.slice(0, match.start);
  const suffix = text.slice(match.end);
  const inserted = `@${token} `;
  const normalizedSuffix = suffix.startsWith(" ") ? suffix.slice(1) : suffix;
  return {
    text: `${prefix}${inserted}${normalizedSuffix}`,
    caretPosition: prefix.length + inserted.length,
  };
}

function truncateTranscriptText(text: string, maxChars = MAX_TRANSCRIPT_ENTRY_CHARS): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizePeerMessageBody(text: string): string {
  return text.replace(/<\/peer_message\s*>/gi, "&lt;/peer_message&gt;");
}

function formatPeerMessageXml(entry: {
  readonly authorName: string;
  readonly handle?: string | undefined;
  readonly round: number;
  readonly text: string;
}): string {
  const speaker = escapeXmlAttr(entry.authorName || "Peer");
  const handle = escapeXmlAttr(entry.handle ?? "");
  const round = escapeXmlAttr(String(entry.round));
  const body = sanitizePeerMessageBody(truncateTranscriptText(entry.text));
  return `<peer_message speaker="${speaker}" handle="${handle}" round="${round}">\n${body}\n</peer_message>`;
}

function sliceTranscriptAfterCursor<
  T extends {
    readonly id?: string | undefined;
    readonly role: GroupRoomMessage["role"];
    readonly participantId?: string | undefined;
  },
>(entries: readonly T[], participantId: string, cursorId: string | undefined): readonly T[] {
  if (cursorId) {
    const cursorIndex = entries.findIndex((entry) => entry.id === cursorId);
    if (cursorIndex >= 0) {
      return entries.slice(cursorIndex + 1);
    }
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry && entry.role === "assistant" && entry.participantId === participantId) {
      return entries.slice(index + 1);
    }
  }
  return entries;
}

export function buildRoomTurnPrompt(input: BuildRoomTurnPromptInput): string {
  const locale = input.locale ?? readUiLocale();
  const baseMaxRounds = clampGroupRoomMaxRounds(input.room.maxRounds);
  const rawRound = Math.max(1, Math.floor(input.round));
  const effectiveMaxRounds = input.isContinueRound
    ? Math.max(baseMaxRounds, rawRound)
    : baseMaxRounds;
  const clampedRound = Math.min(effectiveMaxRounds, rawRound);
  const executionMode: GroupRoomExecutionMode = input.room.executionMode ?? "readonly";

  const isUsablePeerEntry = (
    entry: BuildRoomTurnPromptInput["recentTranscript"][number],
  ): boolean =>
    entry.role === "assistant" &&
    entry.kind !== "summary" &&
    entry.participantId !== input.participant.id &&
    entry.status !== "error" &&
    entry.status !== "aborted" &&
    entry.isPass !== true &&
    entry.text.trim().length > 0 &&
    !isGroupRoomPassReply(entry.text);

  // Reused threads already have the static identity, role, rules, and self turns in provider history.
  if (input.reuseThread) {
    const cursorId = input.lastSeenMessageId ?? input.participant.lastSeenMessageId;
    const unseen = sliceTranscriptAfterCursor(
      input.recentTranscript,
      input.participant.id,
      cursorId,
    );
    const unseenUserMessages = unseen.filter(
      (entry) => entry.role === "user" && entry.text.trim().length > 0,
    );
    const unseenPeers = unseen.filter(isUsablePeerEntry).slice(-MAX_TRANSCRIPT_ITEMS);

    const sections: string[] = [];
    const latestNewUser = unseenUserMessages.at(-1);
    if (latestNewUser) {
      sections.push(
        orchestratorRoomsText(
          "Prompt new user topic",
          { userMessage: latestNewUser.text.trim() },
          locale,
        ),
      );
    }

    if (unseenPeers.length > 0) {
      if (sections.length > 0) sections.push("");
      sections.push(orchestratorRoomsText("Prompt delta heading", undefined, locale));
      for (const entry of unseenPeers) {
        sections.push(formatPeerMessageXml(entry));
      }
    }

    if (sections.length > 0) sections.push("");
    sections.push(
      orchestratorRoomsText(
        "Prompt round status",
        { round: clampedRound, maxRounds: effectiveMaxRounds },
        locale,
      ),
    );
    if (input.isScoutTurn) {
      sections.push(orchestratorRoomsText("Prompt scout cue", undefined, locale));
    } else if (input.isContinueRound) {
      sections.push(orchestratorRoomsText("Prompt continue cue", { round: clampedRound }, locale));
    } else if (unseenPeers.length > 0) {
      sections.push(
        orchestratorRoomsText("Prompt rule follow up", { round: clampedRound }, locale),
      );
    } else {
      sections.push(orchestratorRoomsText("Prompt rule round 1", undefined, locale));
    }
    if (clampedRound >= effectiveMaxRounds) {
      sections.push(orchestratorRoomsText("Prompt rule final round", undefined, locale));
    }
    return sections.join("\n");
  }

  const modeLabel =
    input.room.mode === "parallel"
      ? orchestratorRoomsText("Mode parallel", undefined, locale)
      : orchestratorRoomsText("Mode turn-based", undefined, locale);
  const executionModeLabel =
    executionMode === "collaborative"
      ? orchestratorRoomsText("Execution mode collaborative", undefined, locale)
      : orchestratorRoomsText("Execution mode readonly", undefined, locale);

  const peers = input.room.participants
    .filter((member) => member.id !== input.participant.id)
    .map((member) => `${member.name} (@${member.handle}, ${member.model})`)
    .join(" / ");

  // Layer 1 (Stable): room identity, member identity, role instructions, and static safety/protocol rules.
  const sections: string[] = [
    orchestratorRoomsText(
      "Prompt static header",
      {
        roomName: input.room.name,
        mode: modeLabel,
        executionMode: executionModeLabel,
      },
      locale,
    ),
    orchestratorRoomsText(
      "Prompt identity",
      {
        name: input.participant.name,
        handle: input.participant.handle,
        model: input.participant.model,
      },
      locale,
    ),
  ];

  if (input.participant.rolePrompt.trim().length > 0) {
    sections.push(
      orchestratorRoomsText(
        "Prompt role",
        { rolePrompt: input.participant.rolePrompt.trim() },
        locale,
      ),
    );
  }

  sections.push(
    orchestratorRoomsText(
      executionMode === "collaborative" ? "Prompt rule collaborative" : "Prompt rule readonly",
      undefined,
      locale,
    ),
    orchestratorRoomsText("Prompt rule xml isolation", undefined, locale),
    orchestratorRoomsText("Prompt rule pass protocol", undefined, locale),
  );

  // Layer 2 (Context): room peer roster and current user topic.
  sections.push("");
  if (peers.length > 0) {
    sections.push(orchestratorRoomsText("Prompt peers", { peers }, locale));
  }
  sections.push(
    orchestratorRoomsText("Prompt user topic", { userMessage: input.userMessage.trim() }, locale),
  );

  // Layer 3 (Volatile): latest peer messages wrapped in XML tags and dynamic round cue.
  const peerEntries = input.recentTranscript.filter(isUsablePeerEntry).slice(-MAX_TRANSCRIPT_ITEMS);

  if (peerEntries.length > 0) {
    sections.push("", orchestratorRoomsText("Prompt transcript heading", undefined, locale));
    for (const entry of peerEntries) {
      sections.push(formatPeerMessageXml(entry));
    }
  }

  sections.push(
    "",
    orchestratorRoomsText(
      "Prompt round status",
      { round: clampedRound, maxRounds: effectiveMaxRounds },
      locale,
    ),
  );
  if (input.isScoutTurn) {
    sections.push(orchestratorRoomsText("Prompt scout cue", undefined, locale));
  } else if (input.isContinueRound) {
    sections.push(orchestratorRoomsText("Prompt continue cue", { round: clampedRound }, locale));
  } else if (clampedRound <= 1 && peerEntries.length === 0) {
    sections.push(orchestratorRoomsText("Prompt rule round 1", undefined, locale));
  } else {
    sections.push(orchestratorRoomsText("Prompt rule follow up", { round: clampedRound }, locale));
  }
  if (clampedRound >= effectiveMaxRounds) {
    sections.push(orchestratorRoomsText("Prompt rule final round", undefined, locale));
  }

  return sections.join("\n");
}

export function buildRoomSummaryPrompt(input: BuildRoomSummaryPromptInput): string {
  const locale = input.locale ?? readUiLocale();
  const rounds = Math.max(1, Math.floor(input.totalRounds));
  const isUsableDiscussionReply = (
    entry: BuildRoomSummaryPromptInput["discussionMessages"][number],
  ): boolean =>
    entry.role === "assistant" &&
    entry.kind !== "summary" &&
    entry.status === "done" &&
    entry.isPass !== true &&
    entry.text.trim().length > 0 &&
    !isGroupRoomPassReply(entry.text);

  if (input.reuseThread) {
    const cursorId = input.lastSeenMessageId ?? input.host.lastSeenMessageId;
    const unseen = sliceTranscriptAfterCursor(
      input.discussionMessages,
      input.host.id,
      cursorId,
    ).filter((entry) => isUsableDiscussionReply(entry) && entry.participantId !== input.host.id);

    const sections: string[] = [];
    if (unseen.length > 0) {
      sections.push(orchestratorRoomsText("Prompt delta heading", undefined, locale));
      for (const entry of unseen.slice(-MAX_TRANSCRIPT_ITEMS)) {
        sections.push(formatPeerMessageXml(entry));
      }
      sections.push("");
    }
    sections.push(
      orchestratorRoomsText("Prompt summary intro", { rounds }, locale),
      orchestratorRoomsText("Prompt summary template", undefined, locale),
    );
    return sections.join("\n");
  }

  const modeLabel =
    input.room.mode === "parallel"
      ? orchestratorRoomsText("Mode parallel", undefined, locale)
      : orchestratorRoomsText("Mode turn-based", undefined, locale);
  const executionModeLabel = orchestratorRoomsText("Execution mode readonly", undefined, locale);

  const sections: string[] = [
    orchestratorRoomsText(
      "Prompt static header",
      {
        roomName: input.room.name,
        mode: modeLabel,
        executionMode: executionModeLabel,
      },
      locale,
    ),
    orchestratorRoomsText(
      "Prompt identity",
      {
        name: input.host.name,
        handle: input.host.handle,
        model: input.host.model,
      },
      locale,
    ),
    orchestratorRoomsText("Prompt rule readonly", undefined, locale),
    orchestratorRoomsText("Prompt rule xml isolation", undefined, locale),
    "",
    orchestratorRoomsText("Prompt user topic", { userMessage: input.userMessage.trim() }, locale),
  ];

  const replies = input.discussionMessages.filter(isUsableDiscussionReply);
  if (replies.length > 0) {
    sections.push("", orchestratorRoomsText("Prompt transcript heading", undefined, locale));
    for (const entry of replies.slice(-(MAX_TRANSCRIPT_ITEMS * 2))) {
      sections.push(formatPeerMessageXml(entry));
    }
  }

  sections.push(
    "",
    orchestratorRoomsText("Prompt summary intro", { rounds }, locale),
    orchestratorRoomsText("Prompt summary template", undefined, locale),
  );
  return sections.join("\n");
}
