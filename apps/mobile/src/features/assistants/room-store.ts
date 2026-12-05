import Storage from "expo-sqlite/kv-store";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import { EnvironmentId, ThreadId, MessageId } from "@t3tools/contracts";

const Member = Schema.Struct({ assistantId: ThreadId, threadId: ThreadId, name: Schema.String });
const Reply = Schema.Struct({
  memberId: ThreadId,
  messageId: MessageId,
  error: Schema.optionalKey(Schema.String),
});
const Round = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  createdAt: Schema.String,
  replies: Schema.Array(Reply),
  summaryMessageId: Schema.optionalKey(MessageId),
});
const Room = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  members: Schema.Array(Member),
  rounds: Schema.Array(Round),
});
export type DiscussionRoom = typeof Room.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Room)));
const empty: readonly DiscussionRoom[] = [];
const listeners = new Set<() => void>();
const cached = new Map<EnvironmentId, readonly DiscussionRoom[]>();
function key(environmentId: EnvironmentId) {
  return `glimmer.discussions.v1.${environmentId}`;
}
export function decodeDiscussionRoomsJson(raw: string | null): readonly DiscussionRoom[] {
  if (!raw) return empty;
  try {
    return decode(raw);
  } catch (error) {
    console.warn("[discussion-rooms] failed to decode stored rooms; resetting to empty", error);
    return empty;
  }
}
function read(environmentId: EnvironmentId | null): readonly DiscussionRoom[] {
  if (!environmentId) return empty;
  const saved = cached.get(environmentId);
  if (saved) return saved;
  let raw: string | null = null;
  try {
    raw = Storage.getItemSync(key(environmentId));
  } catch (error) {
    console.warn("[discussion-rooms] failed to read stored rooms", error);
  }
  const rooms = decodeDiscussionRoomsJson(raw);
  cached.set(environmentId, rooms);
  return rooms;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDiscussionRooms(environmentId: EnvironmentId | null) {
  return useSyncExternalStore(subscribe, () => read(environmentId));
}
export function editDiscussionRooms(
  environmentId: EnvironmentId,
  edit: (rooms: readonly DiscussionRoom[]) => readonly DiscussionRoom[],
) {
  const next = edit(read(environmentId));
  Storage.setItemSync(key(environmentId), JSON.stringify(next));
  cached.set(environmentId, next);
  for (const listener of listeners) listener();
}
