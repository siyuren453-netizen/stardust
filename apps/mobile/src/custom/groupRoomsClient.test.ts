import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { DiscussionRoom } from "../features/assistants/room-store";
import type { CustomServerConnection } from "./customHttp";
import {
  MOBILE_GROUP_ROOMS_PATH,
  createGroupRoomsSyncCoordinator,
  mapRemoteRecordToDiscussionRoom,
} from "./groupRoomsClient";

const ENV_ID = EnvironmentId.make("env-1");

const CONNECTION: CustomServerConnection = {
  httpBaseUrl: "http://127.0.0.1:3773",
  bearerToken: "token-abc",
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRoom(
  overrides: Partial<DiscussionRoom> & { id: string; title: string },
): DiscussionRoom {
  return {
    members: [
      {
        assistantId: ThreadId.make("assistant-1"),
        threadId: ThreadId.make("thread-1"),
        name: "Architect",
      },
    ],
    rounds: [],
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    ...overrides,
  };
}

describe("groupRoomsClient cross-device sync", () => {
  it("pulls 200 remote rooms (including web GroupChatRoom payloads), merges by updatedAt, and pushes local-only rooms", async () => {
    const coordinator = createGroupRoomsSyncCoordinator();
    let localRooms: readonly DiscussionRoom[] = [
      makeRoom({
        id: "room-shared",
        title: "Old local title",
        updatedAt: "2026-12-05T09:00:00.000Z",
      }),
      makeRoom({
        id: "room-local-offline",
        title: "Offline draft room",
        updatedAt: "2026-12-05T11:30:00.000Z",
      }),
    ];

    const putPayloads: Array<{ expectedVersion?: number; rooms: Array<Record<string, unknown>> }> =
      [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe(`http://127.0.0.1:3773${MOBILE_GROUP_ROOMS_PATH}`);
      const method = init?.method ?? "GET";

      if (method === "GET") {
        return makeJsonResponse({
          ok: true,
          version: 3,
          updatedAt: "2026-12-05T11:00:00.000Z",
          rooms: [
            {
              id: "room-shared",
              title: "Newer remote title",
              createdAt: "2026-12-05T08:00:00.000Z",
              updatedAt: "2026-12-05T11:00:00.000Z",
              projectKey: "proj-alpha",
              mode: "parallel",
              members: [{ assistantId: "assistant-1", threadId: "thread-1", name: "Architect" }],
              rounds: [],
            },
            {
              id: "room-web-1",
              name: "Web Strategy Council",
              projectKey: "proj-web",
              mode: "turn-based",
              executionMode: "readonly",
              maxRounds: 2,
              createdAt: "2026-12-05T10:10:00.000Z",
              updatedAt: "2026-12-05T10:20:00.000Z",
              participants: [
                {
                  id: "part-1",
                  name: "Researcher",
                  handle: "researcher",
                  assistantRef: { environmentId: "env-1", threadId: "assistant-r1" },
                  threadRef: { environmentId: "env-1", threadId: "thread-r1" },
                },
              ],
              messages: [
                {
                  id: "u-1",
                  role: "user",
                  authorName: "User",
                  text: "Compare sync strategies",
                  round: 1,
                  createdAt: "2026-12-05T10:15:00.000Z",
                  updatedAt: "2026-12-05T10:15:00.000Z",
                  status: "done",
                },
                {
                  id: "a-1",
                  role: "assistant",
                  participantId: "part-1",
                  authorName: "Researcher",
                  text: "Use optimistic concurrency with updatedAt merge.",
                  round: 1,
                  createdAt: "2026-12-05T10:18:00.000Z",
                  updatedAt: "2026-12-05T10:18:00.000Z",
                  status: "done",
                },
                {
                  id: "s-1",
                  role: "assistant",
                  kind: "summary",
                  participantId: "part-1",
                  authorName: "Researcher",
                  text: "Consensus: versioned PUT with 409 retry.",
                  round: 1,
                  createdAt: "2026-12-05T10:20:00.000Z",
                  updatedAt: "2026-12-05T10:20:00.000Z",
                  status: "done",
                },
              ],
            },
          ],
        });
      }

      if (method === "PUT") {
        const body = JSON.parse(String(init?.body)) as {
          expectedVersion?: number;
          rooms: Array<Record<string, unknown>>;
        };
        putPayloads.push(body);
        return makeJsonResponse({
          ok: true,
          version: 4,
          updatedAt: "2026-12-05T11:31:00.000Z",
          rooms: body.rooms,
        });
      }

      return makeJsonResponse({ ok: false }, 500);
    }) as unknown as typeof fetch;

    const result = await coordinator.syncFromServer({
      environmentId: ENV_ID,
      connection: CONNECTION,
      readLocalRooms: () => localRooms,
      applyMergedRooms: (rooms) => {
        localRooms = rooms;
      },
      fetchImpl: fetchMock,
    });

    expect(result.ok).toBe(true);
    expect(result.mode).toBe("synced");
    expect(result.version).toBe(4);
    expect(result.changedLocal).toBe(true);
    expect(result.pushedRemote).toBe(true);

    expect(localRooms.map((room) => room.id)).toEqual([
      "room-local-offline",
      "room-shared",
      "room-web-1",
    ]);
    expect(localRooms.find((room) => room.id === "room-shared")?.title).toBe("Newer remote title");

    const webRoom = localRooms.find((room) => room.id === "room-web-1");
    expect(webRoom?.title).toBe("Web Strategy Council");
    expect(webRoom?.members).toEqual([
      {
        assistantId: ThreadId.make("assistant-r1"),
        threadId: ThreadId.make("thread-r1"),
        name: "Researcher",
      },
    ]);
    expect(webRoom?.rounds).toHaveLength(1);
    expect(webRoom?.rounds[0]?.prompt).toBe("Compare sync strategies");
    expect(webRoom?.rounds[0]?.replies[0]).toEqual({
      memberId: ThreadId.make("assistant-r1"),
      memberName: "Researcher",
      messageId: MessageId.make("a-1"),
      text: "Use optimistic concurrency with updatedAt merge.",
    });
    expect(webRoom?.rounds[0]?.summaryText).toBe("Consensus: versioned PUT with 409 retry.");

    // Web-specific fields like projectKey/mode are preserved when pushing merged rooms back.
    expect(putPayloads).toHaveLength(1);
    expect(putPayloads[0]?.expectedVersion).toBe(3);
    const pushedWeb = putPayloads[0]?.rooms.find((r) => r.id === "room-web-1");
    expect(pushedWeb?.projectKey).toBe("proj-web");
    expect(pushedWeb?.mode).toBe("turn-based");
  });

  it("falls back silently to local-only mode on 404 from older servers and skips subsequent requests", async () => {
    const coordinator = createGroupRoomsSyncCoordinator();
    const localRooms = [makeRoom({ id: "room-1", title: "Local only" })];
    const applyMergedRooms = vi.fn();

    const fetchMock = vi.fn(async () =>
      makeJsonResponse({ ok: false, error: "Not found" }, 404),
    ) as unknown as typeof fetch;

    const syncRes = await coordinator.syncFromServer({
      environmentId: ENV_ID,
      connection: CONNECTION,
      readLocalRooms: () => localRooms,
      applyMergedRooms,
      fetchImpl: fetchMock,
    });

    expect(syncRes).toEqual({
      ok: true,
      mode: "local-only",
      rooms: localRooms,
      changedLocal: false,
      pushedRemote: false,
    });
    expect(applyMergedRooms).not.toHaveBeenCalled();
    expect(coordinator.isUnsupportedForTests(ENV_ID)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Subsequent push on the same connection stays local-only without hitting the 404 endpoint again.
    const pushRes = await coordinator.pushToServer({
      environmentId: ENV_ID,
      connection: CONNECTION,
      rooms: localRooms,
      fetchImpl: fetchMock,
    });
    expect(pushRes).toEqual({
      ok: true,
      mode: "local-only",
      rooms: localRooms,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("merges snapshot by updatedAt and retries PUT once on 409 version_conflict", async () => {
    const coordinator = createGroupRoomsSyncCoordinator();
    let localRooms: readonly DiscussionRoom[] = [
      makeRoom({
        id: "room-a",
        title: "Local newer A",
        updatedAt: "2026-12-05T12:05:00.000Z",
      }),
      makeRoom({
        id: "room-b",
        title: "Local stale B",
        updatedAt: "2026-12-05T11:00:00.000Z",
      }),
    ];

    const seenExpectedVersions: Array<number | undefined> = [];
    let putCalls = 0;

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        expectedVersion?: number;
        rooms: Array<Record<string, unknown>>;
      };
      seenExpectedVersions.push(body.expectedVersion);
      putCalls += 1;

      if (putCalls === 1) {
        return makeJsonResponse(
          {
            ok: false,
            errorCode: "version_conflict",
            snapshot: {
              version: 9,
              updatedAt: "2026-12-05T12:04:00.000Z",
              rooms: [
                {
                  id: "room-a",
                  title: "Remote older A",
                  createdAt: "2026-12-05T10:00:00.000Z",
                  updatedAt: "2026-12-05T11:50:00.000Z",
                  members: [
                    { assistantId: "assistant-1", threadId: "thread-1", name: "Architect" },
                  ],
                  rounds: [],
                },
                {
                  id: "room-b",
                  title: "Remote newer B",
                  createdAt: "2026-12-05T10:00:00.000Z",
                  updatedAt: "2026-12-05T12:04:00.000Z",
                  members: [
                    { assistantId: "assistant-1", threadId: "thread-1", name: "Architect" },
                  ],
                  rounds: [],
                },
                {
                  id: "room-c",
                  title: "Remote peer room C",
                  createdAt: "2026-12-05T12:01:00.000Z",
                  updatedAt: "2026-12-05T12:02:00.000Z",
                  members: [{ assistantId: "assistant-2", threadId: "thread-2", name: "Reviewer" }],
                  rounds: [],
                },
              ],
            },
          },
          409,
        );
      }

      return makeJsonResponse({
        ok: true,
        version: 10,
        updatedAt: "2026-12-05T12:06:00.000Z",
        rooms: body.rooms,
      });
    }) as unknown as typeof fetch;

    const pushRes = await coordinator.pushToServer({
      environmentId: ENV_ID,
      connection: CONNECTION,
      rooms: localRooms,
      applyMergedRooms: (merged) => {
        localRooms = merged;
      },
      fetchImpl: fetchMock,
    });

    expect(pushRes.ok).toBe(true);
    expect(pushRes.mode).toBe("synced");
    expect(pushRes.retriedConflict).toBe(true);
    expect(pushRes.version).toBe(10);
    expect(putCalls).toBe(2);
    expect(seenExpectedVersions).toEqual([undefined, 9]);

    expect(localRooms.map((room) => [room.id, room.title])).toEqual([
      ["room-a", "Local newer A"],
      ["room-b", "Remote newer B"],
      ["room-c", "Remote peer room C"],
    ]);
    expect(coordinator.getVersionForTests(ENV_ID)).toBe(10);
  });

  it("ignores malformed remote entries safely when mapping remote records", () => {
    expect(mapRemoteRecordToDiscussionRoom({})).toBeNull();
    expect(mapRemoteRecordToDiscussionRoom({ id: "only-id" })).toBeNull();
    expect(mapRemoteRecordToDiscussionRoom({ id: "r1", title: "Valid" })?.title).toBe("Valid");
  });
});
