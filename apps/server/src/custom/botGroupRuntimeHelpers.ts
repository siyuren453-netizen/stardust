import type { EnvironmentId } from "@t3tools/contracts";
import {
  type GroupChatRoom,
  GROUP_ROOM_ALL_MENTION_TOKENS,
  groupMentionMatches,
  interruptGroupRuntime,
  mapRemoteRecordToDiscussionRoom,
  normalizeWebGroupRoom,
  serializeDiscussionRoomToRemoteRecord,
} from "@t3tools/shared/custom/group-rooms";

import type * as Rooms from "./groupRoomsService.ts";

type SavedRoom = (typeof Rooms.Update.Type.rooms)[number];

export function readRuntimeRoom(record: SavedRoom, localId: EnvironmentId) {
  const native = !Array.isArray(record.participants) && mapRemoteRecordToDiscussionRoom(record);
  return normalizeWebGroupRoom(
    native ? serializeDiscussionRoomToRemoteRecord(native, localId, record) : record,
    0,
    true,
  );
}

export const stopState = (room: GroupChatRoom): GroupChatRoom =>
  room.runtime?.status === "running" ||
  room.runtime?.peerRequests.some((r) => r.status === "pending")
    ? { ...room, runtime: interruptGroupRuntime(room.runtime) }
    : room;

export function resolveRoundParticipants(
  room: GroupChatRoom,
  input: {
    readonly messageId: string;
    readonly message: string;
    readonly continueRound?: boolean | undefined;
  },
) {
  if (
    room.runtime?.status === "running" ||
    room.runtime?.runId === input.messageId ||
    room.messages.some((m) => m.id === input.messageId)
  )
    return;
  const topic = room.messages.findLast((m) => m.role === "user" || m.topicReset);
  if (input.continueRound && (!topic || topic.role !== "user" || topic.text !== input.message))
    return;
  const round = input.continueRound
    ? Math.max(
        0,
        ...room.messages
          .slice(room.messages.findLastIndex((m) => m.role === "user"))
          .map((m) => m.round),
      ) + 1
    : 1;
  const everyone = GROUP_ROOM_ALL_MENTION_TOKENS.map((handle) => ({
    id: "",
    name: "",
    handle,
  }));
  const mentioned = groupMentionMatches(input.message, [...everyone, ...room.participants]);
  const all = mentioned.some(({ member }) => member.id === "");
  const members = room.participants.filter(
    (m) => !m.muted && (all || !mentioned.length || mentioned.some((x) => x.member.id === m.id)),
  );
  if (!members.length) return;
  return { round, members };
}

export function mergeClientRooms(incoming: readonly SavedRoom[], saved: readonly SavedRoom[]) {
  const byId = new Map(saved.map((room) => [room.id, room]));
  const records = incoming.map((record) => {
    const { runtime: _clientState, ...fields } = record;
    const previous = byId.get(record.id);
    if (!previous?.runtime) return fields;
    const current = normalizeWebGroupRoom(previous);
    const state = current?.runtime;
    if (!state) return fields;
    if (
      state.status === "running" ||
      typeof record.updatedAt !== "string" ||
      record.updatedAt <= current.updatedAt
    )
      return previous;
    return {
      ...fields,
      runtime: state,
    };
  });
  const ids = new Set(incoming.map((room) => room.id));
  for (const previous of saved) {
    if (!ids.has(previous.id) && normalizeWebGroupRoom(previous)?.runtime?.status === "running")
      records.push(previous);
  }
  return records;
}
