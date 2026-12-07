import {
  normalizeWebGroupRoom as sanitizeRoom,
  type GroupRoomMode,
  type GroupRoomExecutionMode,
  type GroupRoomMessageStatus,
  type GroupRoomMessageKind,
  type GroupRoomThreadBinding,
  type GroupRoomParticipant,
  type GroupRoomMessage,
  type GroupChatRoom,
} from "@t3tools/shared/custom/group-rooms";
import type { ProviderOptionSelection } from "@t3tools/contracts";
import { readUiLocale, type UiLocale } from "~/i18n";
import {
  getDefaultOrchestratorTemplates,
  type OrchestratorQuickTemplate,
} from "./i18n/orchestratorRoomsText";
import {
  nextLocalId,
  getMasterOrchestratorSnapshot,
  getGroupRoomsSnapshot,
  commitOrchestratorState,
  commitRoomsState,
} from "./orchestratorRoomsStore";
import {
  GROUP_ROOM_MAX_PARTICIPANTS,
  MAX_ROOM_MESSAGES,
  type ScopedThreadBinding,
  type MasterOrchestratorState,
  type GroupRoomsState,
  VALID_MODES,
  VALID_EXECUTION_MODES,
  clampGroupRoomMaxRounds,
  parseRoomProjectKey,
  normalizeParticipantHandle,
  sanitizeThreadBinding,
  sanitizeRoomThreadRef,
  sanitizeModelOptions,
  sanitizeMessageAttachments,
  sanitizeParticipant,
} from "./orchestratorRoomsModel";

export function setPinnedOrchestratorThread(
  binding: ScopedThreadBinding | null,
): MasterOrchestratorState {
  const current = getMasterOrchestratorSnapshot();
  const sanitized = binding === null ? null : sanitizeThreadBinding(binding);
  return commitOrchestratorState({
    ...current,
    pinnedThreadRef: sanitized,
  });
}

export function addOrchestratorTemplate(input: {
  readonly title: string;
  readonly tag?: string | undefined;
  readonly content: string;
  readonly includeSituationContext?: boolean | undefined;
}): OrchestratorQuickTemplate | null {
  const title = input.title.trim();
  const content = input.content.trim();
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const current = getMasterOrchestratorSnapshot();
  const created: OrchestratorQuickTemplate = Object.freeze({
    id: nextLocalId("orch-tpl"),
    title,
    tag: (input.tag ?? "").trim(),
    content,
    includeSituationContext: input.includeSituationContext ?? true,
  });
  commitOrchestratorState({
    ...current,
    templates: Object.freeze([created, ...current.templates]),
  });
  return created;
}

export function deleteOrchestratorTemplate(templateId: string): boolean {
  const current = getMasterOrchestratorSnapshot();
  const nextTemplates = current.templates.filter((template) => template.id !== templateId);
  if (nextTemplates.length === current.templates.length) {
    return false;
  }
  commitOrchestratorState({
    ...current,
    templates: Object.freeze(nextTemplates),
  });
  return true;
}

export function resetOrchestratorTemplates(
  locale: UiLocale = readUiLocale(),
): readonly OrchestratorQuickTemplate[] {
  const current = getMasterOrchestratorSnapshot();
  const defaults = getDefaultOrchestratorTemplates(locale).map((item) =>
    Object.freeze({ ...item }),
  );
  const next = commitOrchestratorState({
    ...current,
    templates: Object.freeze(defaults),
  });
  return next.templates;
}

export function createGroupRoom(input: {
  readonly name: string;
  readonly projectKey?: string | undefined;
  readonly mode?: GroupRoomMode | undefined;
  readonly executionMode?: GroupRoomExecutionMode | undefined;
  readonly maxRounds?: number | undefined;
  readonly participants?: readonly Omit<GroupRoomParticipant, "id">[] | undefined;
}): GroupChatRoom | null {
  const name = input.name.trim();
  if (name.length === 0) return null;

  const now = new Date().toISOString();
  const participants: GroupRoomParticipant[] = [];
  for (const raw of (input.participants ?? []).slice(0, GROUP_ROOM_MAX_PARTICIPANTS)) {
    const member = sanitizeParticipant(
      {
        ...raw,
        id: nextLocalId("member"),
      },
      participants.length,
    );
    if (member) {
      participants.push(member);
    }
  }

  const created: GroupChatRoom = Object.freeze({
    id: nextLocalId("room"),
    name,
    projectKey: (input.projectKey ?? "").trim(),
    mode: input.mode && VALID_MODES.has(input.mode) ? input.mode : "parallel",
    executionMode:
      input.executionMode && VALID_EXECUTION_MODES.has(input.executionMode)
        ? input.executionMode
        : "readonly",
    maxRounds: clampGroupRoomMaxRounds(input.maxRounds),
    participants: Object.freeze(participants),
    messages: Object.freeze([]),
    createdAt: now,
    updatedAt: now,
  });

  const current = getGroupRoomsSnapshot();
  commitRoomsState({
    rooms: [created, ...current.rooms],
    activeRoomId: created.id,
  });
  return created;
}

export function updateGroupRoom(
  roomId: string,
  patch: {
    readonly name?: string | undefined;
    readonly projectKey?: string | undefined;
    readonly mode?: GroupRoomMode | undefined;
    readonly executionMode?: GroupRoomExecutionMode | undefined;
    readonly scoutFirst?: boolean | undefined;
    readonly maxRounds?: number | undefined;
  },
): GroupChatRoom | null {
  const current = getGroupRoomsSnapshot();
  const existing = current.rooms.find((room) => room.id === roomId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (nextName.length === 0) return null;

  const nextProjectKey =
    patch.projectKey !== undefined ? patch.projectKey.trim() : existing.projectKey;
  const projectChanged = nextProjectKey !== existing.projectKey;
  const nextScoutFirst = patch.scoutFirst !== undefined ? patch.scoutFirst : existing.scoutFirst;

  const { scoutFirst: _prevScoutFirst, ...baseExisting } = existing;
  const updated: GroupChatRoom = Object.freeze({
    ...baseExisting,
    name: nextName,
    projectKey: nextProjectKey,
    mode: patch.mode && VALID_MODES.has(patch.mode) ? patch.mode : existing.mode,
    executionMode:
      patch.executionMode && VALID_EXECUTION_MODES.has(patch.executionMode)
        ? patch.executionMode
        : existing.executionMode,
    ...(nextScoutFirst === true ? { scoutFirst: true } : {}),
    maxRounds:
      patch.maxRounds !== undefined ? clampGroupRoomMaxRounds(patch.maxRounds) : existing.maxRounds,
    // Project change invalidates bound member threads and delta cursors on the old project.
    participants: projectChanged
      ? Object.freeze(
          existing.participants.map((member) => {
            const { threadRef: _dropped, lastSeenMessageId: _droppedCursor, ...rest } = member;
            return Object.freeze(rest);
          }),
        )
      : existing.participants,
    updatedAt: new Date().toISOString(),
  });

  commitRoomsState({
    ...current,
    rooms: current.rooms.map((room) => (room.id === roomId ? updated : room)),
  });
  return updated;
}

export function collectOrphanedGroupRoomThreadRefs(
  rooms: readonly GroupChatRoom[],
  deletingRoomId: string,
): readonly GroupRoomThreadBinding[] {
  const targetRoom = rooms.find((room) => room.id === deletingRoomId);
  if (!targetRoom) return [];
  const referencedElsewhere = new Set<string>();
  for (const room of rooms) {
    if (room.id === deletingRoomId) continue;
    for (const participant of room.participants) {
      if (participant.threadRef) {
        referencedElsewhere.add(
          `${participant.threadRef.environmentId}:${participant.threadRef.threadId}`,
        );
      }
    }
  }
  const orphaned: GroupRoomThreadBinding[] = [];
  const seen = new Set<string>();
  for (const participant of targetRoom.participants) {
    const ref = participant.threadRef;
    if (
      !ref ||
      (participant.assistantRef?.threadId === ref.threadId &&
        participant.assistantRef.environmentId === ref.environmentId) ||
      (participant.environmentId &&
        participant.environmentId !== parseRoomProjectKey(targetRoom.projectKey)?.environmentId)
    )
      continue;
    const key = `${ref.environmentId}:${ref.threadId}`;
    if (seen.has(key) || referencedElsewhere.has(key)) continue;
    seen.add(key);
    orphaned.push(ref);
  }
  return orphaned;
}

export function deleteGroupRoom(roomId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const nextRooms = current.rooms.filter((room) => room.id !== roomId);
  if (nextRooms.length === current.rooms.length) {
    return false;
  }
  const nextActiveId =
    current.activeRoomId === roomId ? (nextRooms[0]?.id ?? null) : current.activeRoomId;
  commitRoomsState({
    rooms: nextRooms,
    activeRoomId: nextActiveId,
  });
  return true;
}

export function setActiveGroupRoom(roomId: string | null): GroupRoomsState {
  const current = getGroupRoomsSnapshot();
  if (current.activeRoomId === roomId) return current;
  return commitRoomsState({
    ...current,
    activeRoomId: roomId,
  });
}

export function addGroupRoomParticipant(
  roomId: string,
  input: {
    readonly name: string;
    readonly handle?: string | undefined;
    readonly providerInstanceId: string;
    readonly model: string;
    readonly modelOptions?: readonly ProviderOptionSelection[] | undefined;
    readonly assistantRef?: GroupRoomThreadBinding | undefined;
    readonly assistantThreadId?: string | undefined;
    readonly botId?: string | undefined;
    readonly botAvatar?: GroupRoomParticipant["botAvatar"];
    readonly rolePrompt?: string | undefined;
    readonly lastSeenMessageId?: string | undefined;
  },
): GroupRoomParticipant | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room || room.participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) {
    return null;
  }
  const created = sanitizeParticipant(
    {
      id: nextLocalId("member"),
      name: input.name,
      handle: input.handle ?? "",
      providerInstanceId: input.providerInstanceId,
      model: input.model,
      modelOptions: input.modelOptions,
      assistantRef: input.assistantRef,
      assistantThreadId: input.assistantThreadId,
      botId: input.botId,
      botAvatar: input.botAvatar,
      rolePrompt: input.rolePrompt ?? "",
      lastSeenMessageId: input.lastSeenMessageId,
    },
    room.participants.length,
  );
  if (!created) return null;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze([...room.participants, created]),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return created;
}

export function updateGroupRoomParticipant(
  roomId: string,
  participantId: string,
  patch: {
    readonly name?: string | undefined;
    readonly handle?: string | undefined;
    readonly providerInstanceId?: string | undefined;
    readonly model?: string | undefined;
    readonly modelOptions?: readonly ProviderOptionSelection[] | null | undefined;
    readonly rolePrompt?: string | undefined;
    readonly threadRef?: GroupRoomThreadBinding | null | undefined;
    readonly assistantRef?: GroupRoomThreadBinding | null | undefined;
    readonly assistantThreadId?: string | null | undefined;
    readonly botId?: string | null | undefined;
    readonly botAvatar?: GroupRoomParticipant["botAvatar"] | null;
    readonly lastSeenMessageId?: string | null | undefined;
    readonly muted?: boolean | undefined;
  },
): GroupRoomParticipant | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;
  const existing = room.participants.find((member) => member.id === participantId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextProviderInstanceId =
    patch.providerInstanceId !== undefined
      ? patch.providerInstanceId.trim()
      : existing.providerInstanceId;
  const nextModel = patch.model !== undefined ? patch.model.trim() : existing.model;
  if (nextName.length === 0 || nextProviderInstanceId.length === 0 || nextModel.length === 0) {
    return null;
  }

  const nextHandle =
    patch.handle !== undefined
      ? normalizeParticipantHandle(patch.handle, nextName)
      : existing.handle;
  const nextRolePrompt =
    patch.rolePrompt !== undefined ? patch.rolePrompt.trim() : existing.rolePrompt;
  const nextModelOptions =
    patch.modelOptions === null
      ? undefined
      : patch.modelOptions !== undefined
        ? sanitizeModelOptions(patch.modelOptions)
        : existing.modelOptions;
  const nextAssistantRef =
    patch.assistantRef === null
      ? undefined
      : patch.assistantRef !== undefined
        ? sanitizeRoomThreadRef(patch.assistantRef)
        : existing.assistantRef;
  const nextThreadRef =
    patch.threadRef === null
      ? undefined
      : patch.threadRef !== undefined
        ? sanitizeRoomThreadRef(patch.threadRef)
        : existing.threadRef;
  const threadChanged =
    patch.threadRef !== undefined &&
    (nextThreadRef?.environmentId !== existing.threadRef?.environmentId ||
      nextThreadRef?.threadId !== existing.threadRef?.threadId);
  const nextLastSeenMessageId =
    patch.lastSeenMessageId === null
      ? undefined
      : patch.lastSeenMessageId !== undefined
        ? patch.lastSeenMessageId.trim() || undefined
        : threadChanged
          ? undefined
          : existing.lastSeenMessageId;

  const nextMuted = patch.muted !== undefined ? (patch.muted ? true : undefined) : existing.muted;

  const updatedMember: GroupRoomParticipant = Object.freeze({
    id: existing.id,
    name: nextName,
    handle: nextHandle,
    providerInstanceId: nextProviderInstanceId,
    model: nextModel,
    ...(nextModelOptions !== undefined ? { modelOptions: nextModelOptions } : {}),
    rolePrompt: nextRolePrompt,
    ...(nextAssistantRef !== undefined ? { assistantRef: nextAssistantRef } : {}),
    assistantThreadId:
      patch.assistantThreadId === undefined
        ? existing.assistantThreadId
        : (patch.assistantThreadId ?? undefined),
    botId: patch.botId === undefined ? existing.botId : (patch.botId ?? undefined),
    botAvatar: patch.botAvatar === undefined ? existing.botAvatar : (patch.botAvatar ?? undefined),
    ...(nextThreadRef !== undefined ? { threadRef: nextThreadRef } : {}),
    ...(nextLastSeenMessageId !== undefined ? { lastSeenMessageId: nextLastSeenMessageId } : {}),
    ...(nextMuted !== undefined ? { muted: nextMuted } : {}),
  });

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(
      room.participants.map((member) => (member.id === participantId ? updatedMember : member)),
    ),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return updatedMember;
}

export function removeGroupRoomParticipant(roomId: string, participantId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return false;
  const nextParticipants = room.participants.filter((member) => member.id !== participantId);
  if (nextParticipants.length === room.participants.length) return false;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(nextParticipants),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return true;
}

export function bindGroupRoomParticipantThread(
  roomId: string,
  participantId: string,
  threadRef: GroupRoomThreadBinding | null,
): GroupRoomParticipant | null {
  return updateGroupRoomParticipant(roomId, participantId, { threadRef });
}

export function appendGroupRoomMessage(
  roomId: string,
  input: Omit<GroupRoomMessage, "id" | "createdAt" | "updatedAt"> & {
    readonly id?: string | undefined;
    readonly createdAt?: string | undefined;
  },
): GroupRoomMessage | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;

  const now = input.createdAt ?? new Date().toISOString();
  const attachments = sanitizeMessageAttachments(input.attachments);
  const message: GroupRoomMessage = Object.freeze({
    id: input.id ?? nextLocalId("room-msg"),
    role: input.role,
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.participantId !== undefined ? { participantId: input.participantId } : {}),
    authorName: input.authorName,
    ...(input.handle !== undefined ? { handle: input.handle } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
    text: input.text,
    round: input.round,
    createdAt: now,
    updatedAt: now,
    status: input.status,
    ...(input.error !== undefined ? { error: input.error } : {}),
    ...(input.threadRef !== undefined ? { threadRef: input.threadRef } : {}),
    ...(input.sourceRunId !== undefined ? { sourceRunId: input.sourceRunId } : {}),
    ...(input.role === "system" && input.topicReset ? { topicReset: true } : {}),
    ...(input.role === "system" && input.discussionCompleted ? { discussionCompleted: true } : {}),
    ...(input.role === "assistant" && input.isPass ? { isPass: true } : {}),
    ...(attachments !== undefined ? { attachments } : {}),
  });

  const combined = [...room.messages, message];
  const bounded =
    combined.length > MAX_ROOM_MESSAGES ? combined.slice(-MAX_ROOM_MESSAGES) : combined;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: message.topicReset
      ? Object.freeze(
          room.participants.map(({ threadRef: _thread, lastSeenMessageId: _cursor, ...member }) =>
            Object.freeze(member),
          ),
        )
      : room.participants,
    messages: Object.freeze(bounded),
    updatedAt: now,
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return message;
}

export function updateGroupRoomMessage(
  roomId: string,
  messageId: string,
  patch: {
    readonly text?: string | undefined;
    readonly status?: GroupRoomMessageStatus | undefined;
    readonly error?: string | null | undefined;
    readonly threadRef?: GroupRoomThreadBinding | undefined;
    readonly sourceRunId?: string | undefined;
    readonly isPass?: true | null | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
  },
): GroupRoomMessage | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;

  let updatedMessage: GroupRoomMessage | null = null;
  const now = new Date().toISOString();
  const nextMessages = room.messages.map((message) => {
    if (message.id !== messageId) return message;
    const { error: prevError, isPass: prevIsPass, ...baseMessage } = message;
    const nextError =
      patch.error === null ? undefined : patch.error !== undefined ? patch.error : prevError;
    const nextIsPass =
      patch.isPass === null ? undefined : patch.isPass !== undefined ? patch.isPass : prevIsPass;
    updatedMessage = Object.freeze({
      ...baseMessage,
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(nextError !== undefined ? { error: nextError } : {}),
      ...(patch.threadRef !== undefined ? { threadRef: patch.threadRef } : {}),
      ...(patch.sourceRunId !== undefined ? { sourceRunId: patch.sourceRunId } : {}),
      ...(message.role === "assistant" && nextIsPass === true ? { isPass: true } : {}),
      updatedAt: now,
    });
    return updatedMessage;
  });

  if (updatedMessage === null) return null;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    messages: Object.freeze(nextMessages),
    updatedAt: now,
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return updatedMessage;
}

export function clearGroupRoomMessages(roomId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room || room.messages.length === 0) return false;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(
      room.participants.map((member) => {
        if (member.lastSeenMessageId === undefined) return member;
        const { lastSeenMessageId: _cleared, ...rest } = member;
        return Object.freeze(rest);
      }),
    ),
    messages: Object.freeze([]),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return true;
}

function compareIsoTimestampDesc(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  return right.localeCompare(left);
}

/**
 * Merges rooms received from the server `/api/custom/group-rooms` snapshot with local rooms.
 * Newer `updatedAt` wins per room id while preserving local unsynced rooms and active selection.
 */
export function mergeGroupRoomsFromRemoteSnapshot(
  rawRemoteRooms: readonly unknown[],
): GroupRoomsState {
  const current = getGroupRoomsSnapshot();
  const mergedById = new Map<string, GroupChatRoom>();
  for (const localRoom of current.rooms) {
    mergedById.set(localRoom.id, localRoom);
  }
  for (let index = 0; index < rawRemoteRooms.length; index += 1) {
    const remoteRoom = sanitizeRoom(rawRemoteRooms[index], index);
    if (!remoteRoom) continue;
    const localRoom = mergedById.get(remoteRoom.id);
    if (!localRoom) {
      mergedById.set(remoteRoom.id, remoteRoom);
      continue;
    }
    const localMs = Date.parse(localRoom.updatedAt);
    const remoteMs = Date.parse(remoteRoom.updatedAt);
    const remoteIsNewer =
      Number.isFinite(remoteMs) && Number.isFinite(localMs)
        ? remoteMs > localMs
        : remoteRoom.updatedAt > localRoom.updatedAt;
    if (remoteIsNewer) {
      mergedById.set(remoteRoom.id, remoteRoom);
    }
  }
  const mergedRooms = Array.from(mergedById.values()).toSorted((left, right) =>
    compareIsoTimestampDesc(left.updatedAt, right.updatedAt),
  );
  return commitRoomsState({
    rooms: mergedRooms,
    activeRoomId: current.activeRoomId,
  });
}
