import { subscribeCustomEvents } from "../../custom/customEventsClient";
import {
  fetchMobileGroupRooms,
  parseGroupRoomsSnapshotPayload,
} from "../../custom/groupRoomsClient";
import Storage from "expo-sqlite/kv-store";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import { EnvironmentId, ThreadId, MessageId } from "@t3tools/contracts";

import type { CustomServerConnection } from "../../custom/customHttp";
import {
  mobileGroupRoomsSync,
  type GroupRoomsPushResult,
  type GroupRoomsSyncResult,
} from "../../custom/groupRoomsClient";

const Member = Schema.Struct({ assistantId: ThreadId, threadId: ThreadId, name: Schema.String });
const Reply = Schema.Struct({
  memberId: ThreadId,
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
  summaryText: Schema.optionalKey(Schema.String),
});
const Room = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  members: Schema.Array(Member),
  rounds: Schema.Array(Round),
  createdAt: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(Schema.String),
});
export type DiscussionRoomMember = typeof Member.Type;
export type DiscussionRoomReply = typeof Reply.Type;
export type DiscussionRoomRound = typeof Round.Type;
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
function writeLocal(environmentId: EnvironmentId, rooms: readonly DiscussionRoom[]) {
  try {
    Storage.setItemSync(key(environmentId), JSON.stringify(rooms));
  } catch (error) {
    console.warn("[discussion-rooms] failed to persist rooms locally", error);
  }
  cached.set(environmentId, rooms);
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getDiscussionRoomsSnapshot(
  environmentId: EnvironmentId,
): readonly DiscussionRoom[] {
  return read(environmentId);
}
export function replaceDiscussionRooms(
  environmentId: EnvironmentId,
  rooms: readonly DiscussionRoom[],
) {
  writeLocal(environmentId, rooms);
}
export function useDiscussionRooms(environmentId: EnvironmentId | null) {
  return useSyncExternalStore(subscribe, () => read(environmentId));
}
export function editDiscussionRooms(
  environmentId: EnvironmentId,
  edit: (rooms: readonly DiscussionRoom[]) => readonly DiscussionRoom[],
  options?: {
    readonly connection?: CustomServerConnection | null | undefined;
    readonly fetchImpl?: typeof fetch | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<GroupRoomsPushResult> | undefined {
  const previous = read(environmentId);
  const edited = edit(previous);
  const nowIso = new Date().toISOString();
  const previousById = new Map(previous.map((room) => [room.id, room]));
  const next = edited.map((room) => {
    const prior = previousById.get(room.id);
    if (prior === room) return room;
    return {
      ...room,
      createdAt: room.createdAt ?? prior?.createdAt ?? room.rounds[0]?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  });
  const nextIds = new Set(next.map((room) => room.id));
  const deletedRoomIds = previous.filter((room) => !nextIds.has(room.id)).map((room) => room.id);

  writeLocal(environmentId, next);

  if (options?.connection) {
    return mobileGroupRoomsSync.pushToServer({
      environmentId,
      connection: options.connection,
      rooms: next,
      deletedRoomIds,
      applyMergedRooms: (merged) => replaceDiscussionRooms(environmentId, merged),
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    });
  }
  return undefined;
}
export function syncDiscussionRoomsForEnvironment(input: {
  readonly environmentId: EnvironmentId;
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<GroupRoomsSyncResult> {
  return mobileGroupRoomsSync.syncFromServer({
    environmentId: input.environmentId,
    connection: input.connection,
    readLocalRooms: () => getDiscussionRoomsSnapshot(input.environmentId),
    applyMergedRooms: (merged) => replaceDiscussionRooms(input.environmentId, merged),
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
}
export function __resetDiscussionRoomsCacheForTests() {
  cached.clear();
  mobileGroupRoomsSync.resetForTests();
}

export function watchDiscussionRooms(
  environmentId: EnvironmentId,
  connection: CustomServerConnection,
) {
  let version: number | undefined;
  return subscribeCustomEvents(connection, "group-rooms", {
    interval: () => 15000,
    poll: async (signal) => {
      const result = await fetchMobileGroupRooms({ connection, signal });
      return result.ok ? result.snapshot : null;
    },
    receive: (raw, signal) => {
      const snapshot =
        raw && typeof raw === "object"
          ? parseGroupRoomsSnapshotPayload({ ...raw, ok: true })
          : null;
      if (!snapshot || version === snapshot.version) return;
      version = snapshot.version;
      void mobileGroupRoomsSync
        .syncFromServer({
          environmentId,
          connection,
          snapshot,
          signal,
          readLocalRooms: () => getDiscussionRoomsSnapshot(environmentId),
          applyMergedRooms: (rooms) => replaceDiscussionRooms(environmentId, rooms),
        })
        .then((result) => {
          if (!result.ok && version === snapshot.version) version = undefined;
        });
    },
  });
}
