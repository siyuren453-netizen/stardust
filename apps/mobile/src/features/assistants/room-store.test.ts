import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-sqlite/kv-store", () => ({
  default: {
    getItemSync: vi.fn(() => null),
    setItemSync: vi.fn(),
  },
}));

import {
  __resetDiscussionRoomsCacheForTests,
  decodeDiscussionRoomsJson,
  editDiscussionRooms,
  getDiscussionRoomsSnapshot,
  syncDiscussionRoomsForEnvironment,
} from "./room-store";

beforeEach(() => {
  __resetDiscussionRoomsCacheForTests();
});

describe("discussion room store decoding & sync integration", () => {
  it("falls back to an empty list and logs a warning on malformed or schema-invalid persisted JSON", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect(decodeDiscussionRoomsJson(null)).toEqual([]);
      expect(decodeDiscussionRoomsJson("{corrupted-json")).toEqual([]);
      expect(decodeDiscussionRoomsJson(JSON.stringify([{ broken: true }]))).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(2);

      const valid = [
        {
          id: "room-1",
          title: "Architecture review",
          members: [{ assistantId: "a-1", threadId: "t-1", name: "Architect" }],
          rounds: [],
        },
      ];
      expect(decodeDiscussionRoomsJson(JSON.stringify(valid))).toEqual(valid);
    } finally {
      warn.mockRestore();
    }
  });

  it("persists local edits immediately and syncs bidirectionally with /api/custom/group-rooms", async () => {
    const envId = EnvironmentId.make("env-sync");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { rooms: Array<Record<string, unknown>> };
        return new Response(
          JSON.stringify({
            ok: true,
            version: 1,
            updatedAt: "2026-12-05T12:00:00.000Z",
            rooms: body.rooms,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          version: 2,
          updatedAt: "2026-12-05T12:10:00.000Z",
          rooms: [
            {
              id: "room-from-remote",
              title: "Synced from web",
              createdAt: "2026-12-05T12:05:00.000Z",
              updatedAt: "2026-12-05T12:10:00.000Z",
              members: [{ assistantId: "a-2", threadId: "t-2", name: "Reviewer" }],
              rounds: [],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const connection = { httpBaseUrl: "http://127.0.0.1:3773", bearerToken: "secret" };
    const pushPromise = editDiscussionRooms(
      envId,
      (prev) => [
        {
          id: "room-local",
          title: "Local mobile room",
          members: [
            {
              assistantId: ThreadId.make("a-1"),
              threadId: ThreadId.make("t-1"),
              name: "Architect",
            },
          ],
          rounds: [],
        },
        ...prev,
      ],
      { connection, fetchImpl: fetchMock },
    );

    // Local snapshot updates synchronously before network finishes.
    expect(getDiscussionRoomsSnapshot(envId).map((r) => r.id)).toEqual(["room-local"]);
    const pushed = await pushPromise;
    expect(pushed?.ok).toBe(true);
    expect(pushed?.mode).toBe("synced");

    const synced = await syncDiscussionRoomsForEnvironment({
      environmentId: envId,
      connection,
      fetchImpl: fetchMock,
    });
    expect(synced.ok).toBe(true);
    expect(getDiscussionRoomsSnapshot(envId).some((r) => r.id === "room-from-remote")).toBe(true);
  });
});
