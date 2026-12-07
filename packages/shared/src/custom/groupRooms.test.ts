import { expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  mapRemoteRecordToDiscussionRoom,
  serializeDiscussionRoomToRemoteRecord,
  mergeGroupRoomsByUpdatedAt,
  parseGroupRoomsSnapshotPayload,
  parseGroupRoomsConflictPayload,
  normalizeWebGroupRoom,
  serializeWebGroupRoom,
} from "@t3tools/shared/custom/group-rooms";
const record = {
  id: "r",
  name: "Room",
  projectKey: "project",
  updatedAt: "2026-01-02",
  participants: [
    { id: "person", name: "A", assistantRef: { threadId: "a" }, threadRef: { threadId: "t" } },
  ],
  messages: [
    { id: "q", role: "user", text: "Question" },
    { id: "reply", role: "assistant", participantId: "person", text: "Answer" },
    { id: "sum", role: "assistant", kind: "summary", text: "Summary" },
  ],
};
it("maps web rooms to mobile rounds with preserved bindings and summary", () => {
  const room = mapRemoteRecordToDiscussionRoom(record)!;
  expect(room.title).toBe("Room");
  expect(room.members).toEqual([{ name: "A", assistantId: "a", threadId: "t" }]);
  expect(room.rounds[0]).toMatchObject({
    prompt: "Question",
    replies: [{ memberId: "a", messageId: "reply", text: "Answer" }],
    summaryMessageId: "sum",
    summaryText: "Summary",
  });
  const data = serializeDiscussionRoomToRemoteRecord(
    { ...room, title: "Renamed" },
    EnvironmentId.make("env"),
    record,
  );
  expect(data).toMatchObject({ projectKey: "project", name: "Renamed", title: "Renamed" });
  const web = normalizeWebGroupRoom(data)!;
  expect(web.participants[0]?.name).toBe("A");
  expect(web.messages.map((message) => message.text)).toEqual(["Question", "Answer", "Summary"]);
  expect(mapRemoteRecordToDiscussionRoom(serializeWebGroupRoom(web))?.rounds).toEqual(room.rounds);
  expect(mapRemoteRecordToDiscussionRoom(data)).toEqual({ ...room, title: "Renamed" });
});
it("round-trips a muted member, a new topic, and links to replies from earlier topics", () => {
  const room = mapRemoteRecordToDiscussionRoom(record)!;
  const original = room.rounds[0]!;
  const previousThreadId = ThreadId.make("previous-thread");
  const next = {
    ...room,
    topicId: "reset-1",
    members: room.members.map((member) => ({
      ...member,
      muted: true,
      threadId: ThreadId.make("fresh"),
    })),
    rounds: [
      {
        ...original,
        replies: original.replies.map((reply) => ({
          ...reply,
          memberName: "A",
          threadId: previousThreadId,
        })),
      },
      {
        id: "question-2",
        prompt: "Second question",
        createdAt: room.updatedAt!,
        replies: [],
        topicId: "reset-1",
      },
    ],
  };
  const remote = serializeDiscussionRoomToRemoteRecord(next, EnvironmentId.make("env"), record);
  const web = normalizeWebGroupRoom(remote)!;
  expect(web.participants[0]?.muted).toBe(true);
  expect(web.messages.find((message) => message.topicReset)?.id).toBe("reset-1");
  expect(mapRemoteRecordToDiscussionRoom(serializeWebGroupRoom(web))).toMatchObject({
    members: next.members,
    topicId: "reset-1",
    rounds: next.rounds,
  });
});

it("merges newest rooms and honors deletions on either device", () => {
  const room = mapRemoteRecordToDiscussionRoom(record)!;
  const next = { ...room, title: "New", updatedAt: "2026-02-01" };
  const deleted = { ...room, id: "deleted" };
  const snapshot = { version: 3, updatedAt: next.updatedAt, rooms: [record] };
  expect(
    parseGroupRoomsConflictPayload({ ok: false, errorCode: "version_conflict", snapshot }),
  ).toEqual(snapshot);
  expect(parseGroupRoomsSnapshotPayload({ ok: true, ...snapshot, version: -1 })).toBeNull();
  expect(
    mergeGroupRoomsByUpdatedAt({
      localRooms: [room, deleted],
      remoteRooms: [next, { ...room, id: "old" }],
      deletedAtById: new Map([["old", Date.parse(next.updatedAt)]]),
      previouslySyncedIds: new Set(["deleted"]),
      remoteSnapshotUpdatedAtMs: Date.parse(next.updatedAt),
    }).merged,
  ).toEqual([next]);
});

it("retains web-only message attachments, member selection and execution settings", () => {
  const room = normalizeWebGroupRoom({
    ...record,
    name: "",
    title: "Legacy title",
    executionMode: "collaborative",
    participants: [
      {
        ...record.participants[0],
        providerInstanceId: "host",
        model: "model",
        modelOptions: [{ id: "effort", value: "high" }],
      },
    ],
    messages: [
      {
        ...record.messages[0],
        attachments: [{ id: "file", name: "photo", mimeType: "image/png", sizeBytes: 4 }],
      },
    ],
  });
  expect(room).toMatchObject({
    name: "Legacy title",
    executionMode: "collaborative",
    participants: [{ modelOptions: [{ id: "effort", value: "high" }] }],
    messages: [{ attachments: [{ id: "file", sizeBytes: 4 }] }],
  });
});
