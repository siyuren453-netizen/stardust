import { maskMarkdownCodeAndQuotes } from "../markdownPlainText.ts";
import { isBotMascotAvatar } from "./orcaBotMascots.ts";
import type { BotAvatar } from "./orcaBotTypes.ts";
import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  type ProviderOptionSelection,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const Delivery = Schema.Struct({
  id: Schema.String,
  memberId: Schema.String,
  round: Schema.Int,
  kind: Schema.Literals(["turn", "handoff", "question", "answer", "summary"]),
  visited: Schema.Array(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
  sourceMessageId: Schema.optionalKey(Schema.String),
  threadRef: Schema.optionalKey(
    Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId }),
  ),
  sourceRunId: Schema.optionalKey(Schema.String),
});
const PeerRequest = Schema.Struct({
  id: Schema.String,
  from: Schema.String,
  to: Schema.String,
  question: Schema.String,
  status: Schema.Literals(["pending", "answered", "cancelled"]),
  answer: Schema.optionalKey(Schema.String),
});
export const BotGroupRuntime = Schema.Struct({
  runId: Schema.String,
  status: Schema.Literals(["running", "completed", "interrupted"]),
  round: Schema.Int,
  hops: Schema.Int,
  active: Schema.Array(Delivery),
  queue: Schema.Array(Delivery),
  peerRequests: Schema.Array(PeerRequest),
});
export type BotGroupRuntime = typeof BotGroupRuntime.Type;
export type GroupDelivery = typeof Delivery.Type;
export type GroupPeerRequest = typeof PeerRequest.Type;
const isRuntime = Schema.is(BotGroupRuntime);

const Member = Schema.Struct({
  assistantId: ThreadId,
  environmentId: Schema.optionalKey(EnvironmentId),
  participantId: Schema.optionalKey(Schema.String),
  threadId: ThreadId,
  name: Schema.String,
  muted: Schema.optionalKey(Schema.Boolean),
});
const Reply = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentId),
  memberId: ThreadId,
  threadId: Schema.optionalKey(ThreadId),
  memberName: Schema.optionalKey(Schema.String),
  messageId: MessageId,
  error: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
});
const Round = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  createdAt: Schema.String,
  replies: Schema.Array(Reply),
  summaryMessageId: Schema.optionalKey(MessageId),
  summaryThreadId: Schema.optionalKey(ThreadId),
  topicId: Schema.optionalKey(Schema.String),
  summaryText: Schema.optionalKey(Schema.String),
});
const Room = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  members: Schema.Array(Member),
  rounds: Schema.Array(Round),
  runtime: Schema.optionalKey(BotGroupRuntime),
  topicId: Schema.optionalKey(Schema.String),
  createdAt: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(Schema.String),
});
export const DiscussionRoomSchema = Room;
export type DiscussionRoomMember = typeof Member.Type;
export type DiscussionRoomReply = typeof Reply.Type;
export type DiscussionRoomRound = typeof Round.Type;
export type DiscussionRoom = typeof Room.Type;

export interface GroupRoomsRemoteSnapshot {
  readonly version: number;
  readonly updatedAt: string;
  readonly rooms: ReadonlyArray<Record<string, unknown>>;
}

export interface GroupRoomsUpdate {
  readonly expectedVersion?: number;
  readonly rooms: GroupRoomsRemoteSnapshot["rooms"];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseIsoMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

export const GROUP_ROOMS_API_PATH = "/api/custom/group-rooms";

export function buildGroupRoomsPutPayload(
  rooms: readonly Record<string, unknown>[],
  expectedVersion?: number | null,
) {
  return { ...(expectedVersion != null ? { expectedVersion } : {}), rooms };
}

export function parseGroupRoomsSnapshotRecord(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.version !== "number" || !Number.isSafeInteger(raw.version) || raw.version < 0) {
    return null;
  }
  if (!Array.isArray(raw.rooms)) return null;
  const rooms = raw.rooms.filter((entry): entry is Record<string, unknown> => isRecord(entry));
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  return {
    version: Math.trunc(raw.version),
    updatedAt,
    rooms,
  };
}

export function parseGroupRoomsSnapshotPayload(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  return parseGroupRoomsSnapshotRecord(raw);
}

export function parseGroupRoomsConflictPayload(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw) || raw.ok !== false || raw.errorCode !== "version_conflict") {
    return null;
  }
  return parseGroupRoomsSnapshotRecord(raw.snapshot);
}

function readThreadBindingId(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return nonEmptyString(value.threadId);
}

function mapNativeMembers(raw: unknown): DiscussionRoomMember[] | null {
  if (!Array.isArray(raw)) return null;
  const members: DiscussionRoomMember[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const assistantId = nonEmptyString(item.assistantId);
    const threadId = nonEmptyString(item.threadId);
    const name = nonEmptyString(item.name);
    if (!assistantId || !threadId || !name) continue;
    members.push({
      assistantId: ThreadId.make(assistantId),
      ...(typeof item.environmentId === "string"
        ? { environmentId: EnvironmentId.make(item.environmentId) }
        : {}),
      ...(typeof item.participantId === "string" ? { participantId: item.participantId } : {}),
      threadId: ThreadId.make(threadId),
      name,
      ...(typeof item.muted === "boolean" ? { muted: item.muted } : {}),
    });
  }
  return members;
}

function mapWebParticipantsToMembers(
  raw: unknown,
  projectKey: unknown,
  hasRuntime: boolean,
): {
  readonly members: DiscussionRoomMember[];
  readonly assistantIdByParticipantId: ReadonlyMap<string, ThreadId>;
} {
  if (!Array.isArray(raw)) {
    return { members: [], assistantIdByParticipantId: new Map() };
  }
  const members: DiscussionRoomMember[] = [];
  const assistantIdByParticipantId = new Map<string, ThreadId>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const participantId = nonEmptyString(item.id);
    const assistantRefId = readThreadBindingId(item.assistantRef);
    const threadRefId = readThreadBindingId(item.threadRef);
    const resolvedAssistantId = assistantRefId ?? threadRefId ?? participantId;
    const resolvedThreadId = threadRefId ?? assistantRefId ?? participantId;
    const name =
      nonEmptyString(item.name) ?? nonEmptyString(item.handle) ?? resolvedAssistantId ?? null;
    if (!resolvedAssistantId || !resolvedThreadId || !name) continue;
    const assistantId = ThreadId.make(resolvedAssistantId);
    const threadId = ThreadId.make(resolvedThreadId);
    const ref = item.assistantRef ?? item.threadRef;
    const owner =
      typeof projectKey === "string" ? parseRoomProjectKey(projectKey)?.environmentId : undefined;
    const linked = isRecord(ref) ? ref.environmentId : undefined;
    const env = item.environmentId ?? (owner && linked !== owner ? linked : undefined);
    members.push({
      ...(typeof env === "string" ? { environmentId: EnvironmentId.make(env) } : {}),
      ...(hasRuntime && participantId && participantId !== assistantId ? { participantId } : {}),
      assistantId,
      threadId,
      name,
      ...(typeof item.muted === "boolean" ? { muted: item.muted } : {}),
    });
    if (participantId) {
      assistantIdByParticipantId.set(participantId, assistantId);
    }
  }
  return { members, assistantIdByParticipantId };
}

function mapNativeRounds(raw: unknown): DiscussionRoomRound[] | null {
  if (!Array.isArray(raw)) return null;
  const rounds: DiscussionRoomRound[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = nonEmptyString(item.id);
    const prompt = typeof item.prompt === "string" ? item.prompt : null;
    const createdAt = nonEmptyString(item.createdAt);
    if (!id || prompt === null || !createdAt) continue;
    const replies: DiscussionRoomReply[] = [];
    if (Array.isArray(item.replies)) {
      for (const reply of item.replies) {
        if (!isRecord(reply)) continue;
        const memberId = nonEmptyString(reply.memberId);
        const messageId = nonEmptyString(reply.messageId);
        if (!memberId || !messageId) continue;
        const threadId = nonEmptyString(reply.threadId);
        const memberName = nonEmptyString(reply.memberName);
        const error = nonEmptyString(reply.error);
        const text = nonEmptyString(reply.text);
        replies.push({
          memberId: ThreadId.make(memberId),
          ...(typeof reply.environmentId === "string"
            ? { environmentId: EnvironmentId.make(reply.environmentId) }
            : {}),
          ...(threadId ? { threadId: ThreadId.make(threadId) } : {}),
          ...(memberName ? { memberName } : {}),
          messageId: MessageId.make(messageId),
          ...(error ? { error } : {}),
          ...(text ? { text } : {}),
        });
      }
    }
    const summaryMessageId = nonEmptyString(item.summaryMessageId);
    const summaryText = nonEmptyString(item.summaryText);
    const summaryThreadId = nonEmptyString(item.summaryThreadId);
    const topicId = nonEmptyString(item.topicId);
    rounds.push({
      id,
      prompt,
      createdAt,
      replies,
      ...(summaryMessageId ? { summaryMessageId: MessageId.make(summaryMessageId) } : {}),
      ...(summaryText ? { summaryText } : {}),
      ...(summaryThreadId ? { summaryThreadId: ThreadId.make(summaryThreadId) } : {}),
      ...(topicId ? { topicId } : {}),
    });
  }
  return rounds;
}

function mapWebMessagesToRounds(
  rawMessages: unknown,
  members: readonly DiscussionRoomMember[],
  assistantIdByParticipantId: ReadonlyMap<string, ThreadId>,
): DiscussionRoomRound[] {
  if (!Array.isArray(rawMessages)) return [];
  const rounds: Array<{
    id: string;
    prompt: string;
    createdAt: string;
    replies: DiscussionRoomReply[];
    summaryMessageId?: MessageId;
    summaryText?: string;
    summaryThreadId?: ThreadId;
    topicId?: string;
  }> = [];

  let topicId: string | undefined;
  for (const [index, raw] of rawMessages.entries()) {
    if (!isRecord(raw)) continue;
    const role = raw.role;
    const id = nonEmptyString(raw.id) ?? `remote-msg-${index + 1}`;
    const createdAt =
      nonEmptyString(raw.createdAt) ?? nonEmptyString(raw.updatedAt) ?? "1970-01-01T00:00:00.000Z";
    const text = typeof raw.text === "string" ? raw.text : "";

    if (role === "system" && raw.topicReset === true) {
      topicId = id;
      continue;
    }
    if (role === "user") {
      rounds.push({
        id,
        prompt: text,
        createdAt,
        replies: [],
        ...(topicId ? { topicId } : {}),
      });
      continue;
    }

    if (role !== "assistant") continue;
    let currentRound = rounds.at(-1);
    if (!currentRound) {
      currentRound = {
        id: `remote-round-${index + 1}`,
        prompt: "",
        createdAt,
        replies: [],
        ...(topicId ? { topicId } : {}),
      };
      rounds.push(currentRound);
    }

    if (raw.kind === "summary") {
      currentRound.summaryMessageId = MessageId.make(id);
      const threadId = readThreadBindingId(raw.threadRef);
      if (threadId) currentRound.summaryThreadId = ThreadId.make(threadId);
      if (text.trim().length > 0) {
        currentRound.summaryText = text;
      }
      continue;
    }

    const participantId = nonEmptyString(raw.participantId);
    const threadRefId = readThreadBindingId(raw.threadRef);
    const authorName = nonEmptyString(raw.authorName);
    const matchedMemberId =
      (participantId ? assistantIdByParticipantId.get(participantId) : undefined) ??
      (threadRefId
        ? members.find(
            (m) => String(m.threadId) === threadRefId || String(m.assistantId) === threadRefId,
          )?.assistantId
        : undefined) ??
      (authorName ? members.find((m) => m.name === authorName)?.assistantId : undefined) ??
      (participantId ? ThreadId.make(participantId) : undefined) ??
      members[0]?.assistantId ??
      (threadRefId ? ThreadId.make(threadRefId) : undefined);

    if (!matchedMemberId) continue;
    const error = nonEmptyString(raw.error);
    const replyText = text.trim().length > 0 ? text : undefined;
    currentRound.replies.push({
      memberId: matchedMemberId,
      ...(isRecord(raw.threadRef) &&
      typeof raw.threadRef.environmentId === "string" &&
      members.find((m) => m.assistantId === matchedMemberId)?.environmentId
        ? { environmentId: EnvironmentId.make(raw.threadRef.environmentId) }
        : {}),
      messageId: MessageId.make(id),
      ...(threadRefId ? { threadId: ThreadId.make(threadRefId) } : {}),
      ...(authorName ? { memberName: authorName } : {}),
      ...(error ? { error } : {}),
      ...(replyText ? { text: replyText } : {}),
    });
  }

  return rounds.map((round) => ({
    id: round.id,
    prompt: round.prompt,
    createdAt: round.createdAt,
    replies: round.replies,
    ...(round.summaryMessageId ? { summaryMessageId: round.summaryMessageId } : {}),
    ...(round.summaryText ? { summaryText: round.summaryText } : {}),
    ...(round.summaryThreadId ? { summaryThreadId: round.summaryThreadId } : {}),
    ...(round.topicId ? { topicId: round.topicId } : {}),
  }));
}

export function mapRemoteRecordToDiscussionRoom(
  raw: Record<string, unknown>,
): DiscussionRoom | null {
  const id = nonEmptyString(raw.id);
  if (!id) return null;
  const title = nonEmptyString(raw.title) ?? nonEmptyString(raw.name);
  if (!title) return null;

  const nativeMembers = mapNativeMembers(raw.members);
  const webParticipants = mapWebParticipantsToMembers(
    raw.participants,
    raw.projectKey,
    isRuntime(raw.runtime),
  );
  const members =
    nativeMembers && nativeMembers.length > 0
      ? nativeMembers
      : webParticipants.members.length > 0
        ? webParticipants.members
        : (nativeMembers ?? []);

  const nativeRounds = mapNativeRounds(raw.rounds);
  const rounds =
    nativeRounds !== null
      ? nativeRounds
      : mapWebMessagesToRounds(raw.messages, members, webParticipants.assistantIdByParticipantId);

  const latestTopic = Array.isArray(raw.messages)
    ? raw.messages.findLast(
        (message) => isRecord(message) && message.role === "system" && message.topicReset === true,
      )
    : null;
  const topicId =
    nonEmptyString(raw.topicId) ?? (isRecord(latestTopic) ? nonEmptyString(latestTopic.id) : null);
  const createdAt = nonEmptyString(raw.createdAt) ?? rounds[0]?.createdAt ?? undefined;
  const updatedAt =
    nonEmptyString(raw.updatedAt) ?? rounds.at(-1)?.createdAt ?? createdAt ?? undefined;

  return {
    id,
    title,
    ...(isRuntime(raw.runtime) ? { runtime: raw.runtime } : {}),
    members,
    rounds,
    ...(topicId ? { topicId } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function serializeDiscussionRoomToRemoteRecord(
  room: DiscussionRoom,
  environmentId: EnvironmentId,
  previousRemoteRecord?: Record<string, unknown>,
): Record<string, unknown> {
  const createdAt =
    room.createdAt ??
    nonEmptyString(previousRemoteRecord?.createdAt) ??
    room.rounds[0]?.createdAt ??
    DateTime.formatIso(DateTime.nowUnsafe());
  const updatedAt =
    room.updatedAt ??
    room.rounds.at(-1)?.createdAt ??
    nonEmptyString(previousRemoteRecord?.updatedAt) ??
    createdAt;

  const base = previousRemoteRecord ?? {};
  const oldParticipants: readonly unknown[] = Array.isArray(base.participants)
    ? base.participants
    : [];
  const participants = room.members.map((member) => {
    const old = oldParticipants.find(
      (p) =>
        isRecord(p) &&
        (readThreadBindingId(p.assistantRef) ?? readThreadBindingId(p.threadRef) ?? p.id) ===
          member.assistantId,
    );
    const fields = isRecord(old) ? old : {};
    return {
      ...fields,
      id: member.participantId ?? nonEmptyString(fields.id) ?? member.assistantId,
      ...(member.environmentId ? { environmentId: member.environmentId } : {}),
      name: member.name,
      handle: nonEmptyString(fields.handle) ?? member.name,
      threadRef: {
        environmentId: member.environmentId ?? environmentId,
        threadId: member.threadId,
      },
      assistantRef: {
        environmentId: member.environmentId ?? environmentId,
        threadId: member.assistantId,
      },
      ...(member.muted !== undefined ? { muted: member.muted } : {}),
    };
  });
  const originalMessages = Array.isArray(base.messages) ? base.messages.filter(isRecord) : [];
  const oldById = new Map(originalMessages.map((message) => [message.id, message]));
  const messages: Record<string, unknown>[] = [];
  let lastTopic: string | undefined;
  const appendTopic = (id: string | undefined, time: string) => {
    if (!id || id === lastTopic) return;
    lastTopic = id;
    messages.push({
      round: 0,
      createdAt: time,
      updatedAt: time,
      status: "done",
      ...oldById.get(id),
      id,
      role: "system",
      topicReset: true,
    });
  };
  for (const [index, round] of room.rounds.entries()) {
    appendTopic(round.topicId, round.createdAt);
    const append = (id: string, role: "user" | "assistant", fields: Record<string, unknown>) => {
      const old = oldById.get(id);
      messages.push({
        round: index + 1,
        createdAt: round.createdAt,
        updatedAt: round.createdAt,
        status: "done",
        ...old,
        id,
        role,
        ...fields,
      });
    };
    append(round.id, "user", { text: round.prompt });
    for (const reply of round.replies) {
      const participant = participants.find((p) => p.assistantRef.threadId === reply.memberId);
      append(reply.messageId, "assistant", {
        participantId: participant?.id ?? reply.memberId,
        ...(reply.memberName ? { authorName: reply.memberName } : {}),
        ...(reply.threadId
          ? {
              threadRef: {
                environmentId:
                  reply.environmentId ?? participant?.threadRef.environmentId ?? environmentId,
                threadId: reply.threadId,
              },
            }
          : {}),
        ...(reply.text !== undefined ? { text: reply.text } : {}),
        ...(reply.error !== undefined ? { error: reply.error, status: "error" } : {}),
      });
    }
    if (round.summaryMessageId || round.summaryText) {
      append(round.summaryMessageId ?? round.id + "-summary", "assistant", {
        kind: "summary",
        ...(round.summaryThreadId
          ? { threadRef: { environmentId, threadId: round.summaryThreadId } }
          : {}),
        ...(round.summaryText !== undefined ? { text: round.summaryText } : {}),
      });
    }
  }
  appendTopic(room.topicId, updatedAt);
  // Keep web-only system notices in transcript order.
  for (const [index, message] of originalMessages.entries()) {
    if (message.role === "system" && message.topicReset !== true)
      messages.splice(index, 0, message);
  }
  return {
    ...base,
    ...(room.runtime ? { runtime: room.runtime } : {}),
    participants,
    messages,
    id: room.id,
    title: room.title,
    name: room.title,
    createdAt,
    updatedAt,
    members: room.members,
    rounds: room.rounds,
    ...(room.topicId ? { topicId: room.topicId } : {}),
  };
}

export function resolveDiscussionRoomUpdatedAtMs(room: DiscussionRoom): number {
  const explicit = parseIsoMs(room.updatedAt);
  if (explicit > 0) return explicit;
  let latestRound = 0;
  for (const round of room.rounds) {
    const ms = parseIsoMs(round.createdAt);
    if (ms > latestRound) latestRound = ms;
  }
  if (latestRound > 0) return latestRound;
  return parseIsoMs(room.createdAt);
}

function roomCompletenessScore(room: DiscussionRoom): number {
  let score = room.rounds.length * 10 + room.members.length;
  for (const round of room.rounds) {
    score += round.replies.length * 2;
    if (round.summaryMessageId || round.summaryText) score += 3;
  }
  return score;
}

export function mergeGroupRoomsByUpdatedAt(input: {
  readonly localRooms: readonly DiscussionRoom[];
  readonly remoteRooms: readonly DiscussionRoom[];
  readonly deletedAtById?: ReadonlyMap<string, number> | undefined;
  readonly previouslySyncedIds?: ReadonlySet<string> | undefined;
  readonly remoteSnapshotUpdatedAtMs?: number | undefined;
  readonly preferLocalOnTie?: boolean | undefined;
}): {
  readonly merged: readonly DiscussionRoom[];
  readonly changedLocal: boolean;
  readonly differsFromRemote: boolean;
} {
  const localById = new Map<string, DiscussionRoom>();
  for (const room of input.localRooms) {
    localById.set(room.id, room);
  }
  const remoteById = new Map<string, DiscussionRoom>();
  for (const room of input.remoteRooms) {
    remoteById.set(room.id, room);
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const room of input.localRooms) {
    if (!seen.has(room.id)) {
      seen.add(room.id);
      orderedIds.push(room.id);
    }
  }
  for (const room of input.remoteRooms) {
    if (!seen.has(room.id)) {
      seen.add(room.id);
      orderedIds.push(room.id);
    }
  }

  const merged: DiscussionRoom[] = [];
  for (const id of orderedIds) {
    const local = localById.get(id);
    const remote = remoteById.get(id);
    const deletedAtMs = input.deletedAtById?.get(id);

    if (!local && remote) {
      const remoteMs = resolveDiscussionRoomUpdatedAtMs(remote);
      if (deletedAtMs !== undefined && remoteMs <= deletedAtMs) {
        continue;
      }
      merged.push(remote);
      continue;
    }

    if (local && !remote) {
      const localMs = resolveDiscussionRoomUpdatedAtMs(local);
      const wasSyncedBefore = input.previouslySyncedIds?.has(id) === true;
      const snapshotMs = input.remoteSnapshotUpdatedAtMs ?? 0;
      if (wasSyncedBefore && snapshotMs > 0 && localMs <= snapshotMs) {
        continue;
      }
      merged.push(local);
      continue;
    }

    if (local && remote) {
      const localMs = resolveDiscussionRoomUpdatedAtMs(local);
      const remoteMs = resolveDiscussionRoomUpdatedAtMs(remote);
      if (remoteMs > localMs) {
        merged.push(remote);
      } else if (localMs > remoteMs) {
        merged.push(local);
      } else {
        const localScore = roomCompletenessScore(local);
        const remoteScore = roomCompletenessScore(remote);
        if (remoteScore > localScore) {
          merged.push(remote);
        } else if (localScore > remoteScore) {
          merged.push(local);
        } else {
          merged.push(input.preferLocalOnTie ? local : remote);
        }
      }
    }
  }

  merged.sort((left, right) => {
    const delta = resolveDiscussionRoomUpdatedAtMs(right) - resolveDiscussionRoomUpdatedAtMs(left);
    if (delta !== 0) return delta;
    return left.id.localeCompare(right.id);
  });

  const changedLocal = JSON.stringify(merged) !== JSON.stringify(input.localRooms);
  const differsFromRemote = JSON.stringify(merged) !== JSON.stringify(input.remoteRooms);
  return { merged, changedLocal, differsFromRemote };
}

const GROUP_ROOM_MIN_ROUNDS = 1;
const GROUP_ROOM_DEFAULT_ROUNDS = 2;
const GROUP_ROOM_MAX_ROUNDS = 6;
const GROUP_ROOM_MAX_PARTICIPANTS = 5;

const MAX_ROOM_MESSAGES = 200;

interface ScopedThreadBinding {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectKey?: string | undefined;
  readonly title?: string | undefined;
}

export type GroupRoomMode = "parallel" | "turn-based";

export type GroupRoomExecutionMode = "readonly" | "collaborative";

export type GroupRoomMessageStatus = "pending" | "streaming" | "done" | "error" | "aborted";

export type GroupRoomMessageKind = "reply" | "summary" | "notice";

export interface GroupRoomThreadBinding {
  readonly environmentId: string;
  readonly threadId: string;
}

export interface GroupRoomMessageAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewDataUrl?: string | undefined;
}

export interface GroupRoomParticipant {
  readonly environmentId?: string | undefined;
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly modelOptions?: readonly ProviderOptionSelection[] | undefined;
  readonly rolePrompt: string;
  readonly threadRef?: GroupRoomThreadBinding | undefined;
  readonly assistantRef?: GroupRoomThreadBinding | undefined;
  readonly assistantThreadId?: string | undefined;
  readonly botId?: string | undefined;
  readonly botAvatar?: BotAvatar | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly muted?: boolean | undefined;
}

export interface GroupRoomMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly kind?: GroupRoomMessageKind | undefined;
  readonly participantId?: string | undefined;
  readonly authorName: string;
  readonly handle?: string | undefined;
  readonly model?: string | undefined;
  readonly text: string;
  readonly round: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly status: GroupRoomMessageStatus;
  readonly error?: string | undefined;
  readonly threadRef?: GroupRoomThreadBinding | undefined;
  readonly sourceRunId?: string | undefined;
  readonly discussionCompleted?: true | undefined;
  readonly topicReset?: true | undefined;
  readonly isPass?: true | undefined;
  readonly attachments?: readonly GroupRoomMessageAttachment[] | undefined;
}

export interface GroupChatRoom {
  readonly runtime?: BotGroupRuntime | undefined;
  readonly id: string;
  readonly name: string;
  readonly projectKey: string;
  readonly mode: GroupRoomMode;
  readonly executionMode: GroupRoomExecutionMode;
  readonly scoutFirst?: boolean | undefined;
  readonly maxRounds: number;
  readonly participants: readonly GroupRoomParticipant[];
  readonly messages: readonly GroupRoomMessage[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

const VALID_MODES = new Set<GroupRoomMode>(["parallel", "turn-based"]);
const VALID_EXECUTION_MODES = new Set<GroupRoomExecutionMode>(["readonly", "collaborative"]);
const VALID_MESSAGE_ROLES = new Set<GroupRoomMessage["role"]>(["user", "assistant", "system"]);
const VALID_MESSAGE_KINDS = new Set<GroupRoomMessageKind>(["reply", "summary", "notice"]);
const VALID_MESSAGE_STATUSES = new Set<GroupRoomMessageStatus>([
  "pending",
  "streaming",
  "done",
  "error",
  "aborted",
]);
const MAX_PERSISTED_ATTACHMENT_PREVIEW_CHARS = 48_000;

function clampGroupRoomMaxRounds(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return GROUP_ROOM_DEFAULT_ROUNDS;
  }
  const rounded = Math.floor(raw);
  if (rounded < GROUP_ROOM_MIN_ROUNDS) return GROUP_ROOM_MIN_ROUNDS;
  if (rounded > GROUP_ROOM_MAX_ROUNDS) return GROUP_ROOM_MAX_ROUNDS;
  return rounded;
}

function normalizeParticipantHandle(raw: string, fallbackName = ""): string {
  const cleaned = raw
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, "-")
    .replace(/[,，。:：;；!?！？()（）[\]【】@]/g, "")
    .toLowerCase();
  if (cleaned.length > 0) {
    return cleaned.slice(0, 32);
  }
  const fallback = fallbackName
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, "-")
    .replace(/[,，。:：;；!?！？()（）[\]【】@]/g, "")
    .toLowerCase();
  return fallback.length > 0 ? fallback.slice(0, 32) : "member";
}

function parseRoomProjectKey(
  projectKey: string,
): { readonly environmentId: string; readonly projectId: string } | null {
  const trimmed = projectKey.trim();
  const separator = trimmed.indexOf(":");
  if (separator <= 0 || separator >= trimmed.length - 1) {
    return null;
  }
  const environmentId = trimmed.slice(0, separator).trim();
  const projectId = trimmed.slice(separator + 1).trim();
  if (environmentId.length === 0 || projectId.length === 0) {
    return null;
  }
  return { environmentId, projectId };
}

function sanitizeThreadBinding(raw: unknown): ScopedThreadBinding | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const environmentId = typeof record.environmentId === "string" ? record.environmentId.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  if (environmentId.length === 0 || threadId.length === 0) {
    return null;
  }
  const projectKey =
    typeof record.projectKey === "string" && record.projectKey.trim().length > 0
      ? record.projectKey.trim()
      : undefined;
  const title =
    typeof record.title === "string" && record.title.trim().length > 0
      ? record.title.trim()
      : undefined;
  return Object.freeze({
    environmentId,
    threadId,
    ...(projectKey !== undefined ? { projectKey } : {}),
    ...(title !== undefined ? { title } : {}),
  });
}

function sanitizeRoomThreadRef(raw: unknown): GroupRoomThreadBinding | undefined {
  const binding = sanitizeThreadBinding(raw);
  if (binding === null) return undefined;
  return Object.freeze({
    environmentId: binding.environmentId,
    threadId: binding.threadId,
  });
}

function sanitizeModelOptions(raw: unknown): readonly ProviderOptionSelection[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const normalized: ProviderOptionSelection[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (id.length === 0 || seen.has(id)) continue;
    if (typeof record.value === "string") {
      const trimmed = record.value.trim();
      if (trimmed.length === 0) continue;
      seen.add(id);
      normalized.push(Object.freeze({ id, value: trimmed }));
    } else if (typeof record.value === "boolean") {
      seen.add(id);
      normalized.push(Object.freeze({ id, value: record.value }));
    }
  }
  return normalized.length > 0 ? Object.freeze(normalized) : undefined;
}

function sanitizeMessageAttachments(
  raw: unknown,
): readonly GroupRoomMessageAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const normalized: GroupRoomMessageAttachment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const mimeType = typeof record.mimeType === "string" ? record.mimeType.trim() : "";
    if (name.length === 0 || mimeType.length === 0) continue;
    const rawId = typeof record.id === "string" ? record.id.trim() : "";
    const id = rawId.length > 0 ? rawId : `att-${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const sizeBytes =
      typeof record.sizeBytes === "number" &&
      Number.isFinite(record.sizeBytes) &&
      record.sizeBytes >= 0
        ? Math.floor(record.sizeBytes)
        : 0;
    const previewDataUrl =
      typeof record.previewDataUrl === "string" &&
      record.previewDataUrl.startsWith("data:image/") &&
      record.previewDataUrl.length <= MAX_PERSISTED_ATTACHMENT_PREVIEW_CHARS
        ? record.previewDataUrl
        : undefined;
    normalized.push(
      Object.freeze({
        id,
        name,
        mimeType,
        sizeBytes,
        ...(previewDataUrl !== undefined ? { previewDataUrl } : {}),
      }),
    );
  }
  return normalized.length > 0 ? Object.freeze(normalized) : undefined;
}

function sanitizeParticipant(raw: unknown, index: number): GroupRoomParticipant | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const providerInstanceId =
    typeof record.providerInstanceId === "string" ? record.providerInstanceId.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  if (
    !name ||
    ((!providerInstanceId || !model) &&
      !sanitizeRoomThreadRef(record.threadRef) &&
      !sanitizeRoomThreadRef(record.assistantRef) &&
      !nonEmptyString(record.botId))
  ) {
    return null;
  }
  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `member-${index + 1}`;
  const rawHandle = typeof record.handle === "string" ? record.handle : "";
  const handle = normalizeParticipantHandle(rawHandle, name);
  const rolePrompt = typeof record.rolePrompt === "string" ? record.rolePrompt.trim() : "";
  const modelOptions = sanitizeModelOptions(record.modelOptions);
  const assistantRef = sanitizeRoomThreadRef(record.assistantRef);
  const assistantThreadId =
    typeof record.assistantThreadId === "string" ? record.assistantThreadId.trim() : "";
  const botId = typeof record.botId === "string" ? record.botId.trim() : "";
  const botAvatar =
    record.botAvatar === "custom" || isBotMascotAvatar(record.botAvatar)
      ? record.botAvatar
      : undefined;
  const threadRef = sanitizeRoomThreadRef(record.threadRef);
  const lastSeenMessageId =
    typeof record.lastSeenMessageId === "string" && record.lastSeenMessageId.trim().length > 0
      ? record.lastSeenMessageId.trim()
      : undefined;
  const muted = record.muted === true ? true : undefined;

  return Object.freeze({
    id,
    name,
    handle,
    providerInstanceId,
    model,
    ...(modelOptions !== undefined ? { modelOptions } : {}),
    rolePrompt,
    ...(typeof record.environmentId === "string" ? { environmentId: record.environmentId } : {}),
    ...(assistantRef !== undefined ? { assistantRef } : {}),
    ...(assistantThreadId ? { assistantThreadId } : {}),
    ...(botId ? { botId } : {}),
    ...(botAvatar ? { botAvatar } : {}),
    ...(threadRef !== undefined ? { threadRef } : {}),
    ...(lastSeenMessageId !== undefined ? { lastSeenMessageId } : {}),
    ...(muted !== undefined ? { muted } : {}),
  });
}

function sanitizeMessage(raw: unknown, index: number): GroupRoomMessage | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const role =
    typeof record.role === "string" &&
    VALID_MESSAGE_ROLES.has(record.role as GroupRoomMessage["role"])
      ? (record.role as GroupRoomMessage["role"])
      : null;
  if (role === null) return null;

  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `room-msg-${index + 1}`;
  const kind =
    typeof record.kind === "string" && VALID_MESSAGE_KINDS.has(record.kind as GroupRoomMessageKind)
      ? (record.kind as GroupRoomMessageKind)
      : undefined;
  const authorName = typeof record.authorName === "string" ? record.authorName.trim() : "";
  const text = typeof record.text === "string" ? record.text : "";
  const round =
    typeof record.round === "number" && Number.isFinite(record.round) && record.round >= 0
      ? Math.floor(record.round)
      : 0;
  const createdAt =
    typeof record.createdAt === "string" && record.createdAt.trim().length > 0
      ? record.createdAt
      : "1970-01-01T00:00:00.000Z";
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.trim().length > 0
      ? record.updatedAt
      : createdAt;
  const status =
    typeof record.status === "string" &&
    VALID_MESSAGE_STATUSES.has(record.status as GroupRoomMessageStatus)
      ? (record.status as GroupRoomMessageStatus)
      : "done";

  const participantId =
    typeof record.participantId === "string" && record.participantId.trim().length > 0
      ? record.participantId.trim()
      : undefined;
  const handle =
    typeof record.handle === "string" && record.handle.trim().length > 0
      ? record.handle.trim()
      : undefined;
  const model =
    typeof record.model === "string" && record.model.trim().length > 0
      ? record.model.trim()
      : undefined;
  const error =
    typeof record.error === "string" && record.error.trim().length > 0
      ? record.error.trim()
      : undefined;
  const sourceRunId =
    typeof record.sourceRunId === "string" && record.sourceRunId.trim().length > 0
      ? record.sourceRunId.trim()
      : undefined;
  const threadRef = sanitizeRoomThreadRef(record.threadRef);
  const attachments = sanitizeMessageAttachments(record.attachments);

  return Object.freeze({
    id,
    role,
    ...(kind !== undefined ? { kind } : {}),
    ...(participantId !== undefined ? { participantId } : {}),
    authorName,
    ...(handle !== undefined ? { handle } : {}),
    ...(model !== undefined ? { model } : {}),
    text,
    round,
    createdAt,
    updatedAt,
    status,
    ...(error !== undefined ? { error } : {}),
    ...(threadRef !== undefined ? { threadRef } : {}),
    ...(sourceRunId !== undefined ? { sourceRunId } : {}),
    ...(role === "system" && record.topicReset === true ? { topicReset: true } : {}),
    ...(role === "system" && record.discussionCompleted === true
      ? { discussionCompleted: true }
      : {}),
    ...(role === "assistant" && record.isPass === true ? { isPass: true } : {}),
    ...(attachments !== undefined ? { attachments } : {}),
  });
}

export function normalizeWebGroupRoom(
  raw: unknown,
  index = 0,
  keepHistory = false,
): GroupChatRoom | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const rawName =
    typeof record.name === "string" && record.name.trim().length > 0
      ? record.name.trim()
      : typeof record.title === "string"
        ? record.title.trim()
        : "";
  const name = rawName;
  if (name.length === 0) return null;

  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `room-${index + 1}`;
  const projectKey = typeof record.projectKey === "string" ? record.projectKey.trim() : "";
  const mode: GroupRoomMode =
    typeof record.mode === "string" && VALID_MODES.has(record.mode as GroupRoomMode)
      ? (record.mode as GroupRoomMode)
      : "parallel";
  const executionMode: GroupRoomExecutionMode =
    typeof record.executionMode === "string" &&
    VALID_EXECUTION_MODES.has(record.executionMode as GroupRoomExecutionMode)
      ? (record.executionMode as GroupRoomExecutionMode)
      : "readonly";
  const scoutFirst = record.scoutFirst === true ? true : undefined;
  const maxRounds = clampGroupRoomMaxRounds(record.maxRounds);

  const parsedProject = parseRoomProjectKey(projectKey);
  const rawParticipants = Array.isArray(record.participants) ? record.participants : [];
  const seenParticipantIds = new Set<string>();
  const participants: GroupRoomParticipant[] = [];
  for (let i = 0; i < rawParticipants.length; i += 1) {
    if (participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) break;
    const member = sanitizeParticipant(rawParticipants[i], i);
    if (!member || seenParticipantIds.has(member.id)) continue;
    seenParticipantIds.add(member.id);
    if (
      parsedProject !== null &&
      member.threadRef !== undefined &&
      member.threadRef.environmentId !==
        (member.environmentId ?? member.assistantRef?.environmentId ?? parsedProject.environmentId)
    ) {
      const { threadRef: _stale, lastSeenMessageId: _staleCursor, ...rest } = member;
      participants.push(Object.freeze(rest));
      continue;
    }
    participants.push(member);
  }

  const rawMessages = Array.isArray(record.messages) ? record.messages : [];
  const seenMessageIds = new Set<string>();
  const messages: GroupRoomMessage[] = [];
  for (let i = 0; i < rawMessages.length; i += 1) {
    const message = sanitizeMessage(rawMessages[i], i);
    if (!message || seenMessageIds.has(message.id)) continue;
    seenMessageIds.add(message.id);
    messages.push(message);
  }
  const trimmedMessages =
    !keepHistory && messages.length > MAX_ROOM_MESSAGES
      ? messages.slice(-MAX_ROOM_MESSAGES)
      : messages;

  const createdAt =
    typeof record.createdAt === "string" && record.createdAt.trim().length > 0
      ? record.createdAt
      : "1970-01-01T00:00:00.000Z";
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.trim().length > 0
      ? record.updatedAt
      : createdAt;

  return Object.freeze({
    id,
    name,
    projectKey,
    ...(isRuntime(record.runtime) ? { runtime: record.runtime } : {}),
    mode,
    executionMode,
    ...(scoutFirst !== undefined ? { scoutFirst } : {}),
    maxRounds,
    participants: Object.freeze(participants),
    messages: Object.freeze(trimmedMessages),
    createdAt,
    updatedAt,
  });
}

export function serializeWebGroupRoom(room: GroupChatRoom): Record<string, unknown> {
  const record = { ...room, title: room.name };
  const native = mapRemoteRecordToDiscussionRoom(record);
  return { ...record, members: native?.members ?? [], rounds: native?.rounds ?? [] };
}

const boundaryBefore = /[\s,，。:：;；!?！？(（[【>]/u;
const boundaryAfter = /[\s,，.。:：;；!?！？)）\]】、]/u;

type MentionMember = { readonly id: string; readonly name: string; readonly handle: string };

const MAX_GROUP_HANDOFF_DEPTH = 4;

export function groupMentionMatches<T extends MentionMember>(
  text: string,
  members: readonly T[],
): { readonly member: T; readonly index: number }[] {
  const matches: { member: T; index: number }[] = [];
  if (!text.includes("@")) return matches;
  const masked = maskMarkdownCodeAndQuotes(text).replace(/^(?: {4}|\t)[^\r\n]*/gmu, (line) =>
    " ".repeat(line.length),
  );
  for (const match of masked.matchAll(/@/gu)) {
    const index = match.index;
    if (index > 0 && !boundaryBefore.test(masked[index - 1]!)) continue;
    const candidates = members.flatMap((member) =>
      [member.handle, member.name.trim()].flatMap((alias) => {
        const token = alias.toLowerCase();
        const end = index + 1 + token.length;
        return token &&
          masked.slice(index + 1, end).toLowerCase() === token &&
          (end === masked.length || boundaryAfter.test(masked[end]!))
          ? [{ member, length: token.length }]
          : [];
      }),
    );
    const longest = Math.max(0, ...candidates.map(({ length }) => length));
    const matchingMembers = new Set(
      candidates.filter(({ length }) => length === longest).map(({ member }) => member),
    );
    for (const member of matchingMembers) matches.push({ member, index });
  }
  return matches;
}

export function resolveGroupHandoffTargets<
  T extends MentionMember & { readonly muted?: boolean | undefined },
>(
  text: string,
  members: readonly T[],
  visited: ReadonlySet<string>,
  unavailable: ReadonlySet<string>,
  depth: number,
): readonly T[] {
  if (depth >= MAX_GROUP_HANDOFF_DEPTH) return [];
  const seen = new Set(visited);
  return groupMentionMatches(text, members).flatMap(({ member }) => {
    if (seen.has(member.id) || unavailable.has(member.id) || member.muted) return [];
    seen.add(member.id);
    return [member];
  });
}

export const GROUP_ROOM_ALL_MENTION_TOKENS: readonly string[] = Object.freeze([
  "all",
  "everyone",
  "所有人",
  "全员",
]);

/** Send the transcript only when the host has not received this room revision yet. */
export async function requestBotGroupRuntime(input: {
  action: string;
  body?: Readonly<Record<string, unknown>> | undefined;
  room?: (() => Record<string, unknown>) | undefined;
  send: (body: Readonly<Record<string, unknown>> | undefined) => Promise<Response>;
}): Promise<boolean> {
  let response = await input.send(input.body);
  if (response.status === 409) {
    const result = await response
      .clone()
      .json()
      .catch(() => null);
    if (isRecord(result) && result.errorCode === "room_missing") {
      if (input.action === "runtime") return true;
      if (input.action === "dispatch" && input.room)
        response = await input.send({ ...input.body, room: input.room() });
    }
  }
  if (response.status === 404) return false;
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(
      isRecord(result) && typeof result.error === "string" ? result.error : String(response.status),
    );
  }
  return true;
}

export function interruptGroupRuntime(state: BotGroupRuntime): BotGroupRuntime {
  return {
    ...state,
    status: "interrupted",
    active: [],
    queue: [],
    peerRequests: state.peerRequests.filter((r) => r.status !== "pending"),
  };
}
export function buildGroupDeliveryPrompt(
  room: GroupChatRoom,
  member: GroupRoomParticipant,
  job: GroupDelivery,
) {
  const history = room.messages
    .slice(room.messages.findLastIndex((m) => m.topicReset) + 1)
    .filter((m) => m.status === "done");
  const req = room.runtime?.peerRequests.find((r) => r.id === job.requestId);
  const source = history.find((m) => m.id === job.sourceMessageId);
  const topic = history.findLast((m) => m.role === "user")?.text;
  return [
    "Group chat: " + room.name + ". You are @" + member.handle + ". Round " + job.round + ".",
    member.rolePrompt,
    room.executionMode === "readonly" ? "Discuss only. Do not modify files or run commands." : "",
    "Members: " +
      room.participants
        .filter((m) => !m.muted)
        .map((m) => "@" + m.handle)
        .join(", "),
    "Address a member with @name to hand off. Use [ASK @name] for a question. When you have nothing to add, reply [PASS]. Reply in the user's language.",
    "Recent conversation:\n" +
      history
        .slice(-20)
        .map((m) => m.authorName + ": " + m.text.slice(-4000))
        .join("\n"),
    job.kind === "summary"
      ? "Summarize the agreements, open questions, and next steps."
      : job.kind === "answer"
        ? req?.question + "\nAnswer: " + req?.answer
        : (req?.question ?? source?.text ?? topic),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function createGroupDeliveries(newId: () => string) {
  const delivery = (
    memberId: string,
    round: number,
    kind: GroupDelivery["kind"],
    visited: readonly string[] = [memberId],
  ): GroupDelivery => ({ id: newId(), memberId, round, kind, visited });
  function answerRequest(
    runtime: BotGroupRuntime,
    request: GroupPeerRequest,
    text: string,
  ): BotGroupRuntime {
    const queue = runtime.queue.filter(
      (job) => job.kind !== "question" || job.requestId !== request.id,
    );
    const canReturn = runtime.hops < MAX_GROUP_HANDOFF_DEPTH;
    if (canReturn)
      queue.unshift({
        ...delivery(request.from, runtime.round, "answer", [request.to, request.from]),
        requestId: request.id,
      });
    return {
      ...runtime,
      queue,
      hops: runtime.hops + Number(canReturn),
      peerRequests: runtime.peerRequests.map((r) =>
        r.id === request.id ? { ...r, status: "answered", answer: text } : r,
      ),
    };
  }

  function enqueueMentions(
    state: BotGroupRuntime,
    job: GroupDelivery,
    members: readonly GroupRoomParticipant[],
    text: string,
    failed: ReadonlySet<string>,
    asked: ReadonlySet<string>,
  ): BotGroupRuntime {
    const handoffs: GroupDelivery[] = [];
    const requests: GroupPeerRequest[] = [];
    const called = new Set<string>();
    const prose = maskMarkdownCodeAndQuotes(text);
    for (const { member: target, index } of groupMentionMatches(text, members)) {
      if (state.hops + handoffs.length >= MAX_GROUP_HANDOFF_DEPTH) break;
      if (target.muted || failed.has(target.id) || job.visited.includes(target.id)) continue;
      const edge = job.memberId + "\n" + target.id;
      if (asked.has(edge) || called.has(target.id)) continue;
      const question =
        /\[ASK\s*$/iu.test(prose.slice(0, index)) ||
        /[?？]/u.test(prose.slice(index).split(/[\n。！!]/u, 1)[0] ?? "");
      const request: GroupPeerRequest | undefined = question
        ? {
            id: newId(),
            from: job.memberId,
            to: target.id,
            question: text,
            status: "pending",
          }
        : undefined;
      const handoff: GroupDelivery = {
        ...delivery(target.id, job.round, question ? "question" : "handoff", [
          ...job.visited,
          target.id,
        ]),
        sourceMessageId: job.id,
        ...(request ? { requestId: request.id } : {}),
      };
      called.add(target.id);
      handoffs.push(handoff);
      if (request) requests.push(request);
    }
    if (!handoffs.length) return state;
    return {
      ...state,
      hops: state.hops + handoffs.length,
      queue: [
        ...state.queue.filter((j) => j.kind !== "turn" || !called.has(j.memberId)),
        ...handoffs,
      ],
      peerRequests: [...state.peerRequests, ...requests],
    };
  }
  return { delivery, answerRequest, enqueueMentions };
}
