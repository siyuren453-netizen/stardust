import { expect, it } from "vite-plus/test";
import { createBotHomeProtocol, readBotResponse } from "./botHomeProtocol.ts";
import { buildGroupRoomsPutPayload, parseGroupRoomsSnapshotRecord } from "./groupRooms.ts";
import {
  buildQueueEntrySelector,
  parseHeavyLoadQueueFrame,
  parseHeavyLoadQueueResult,
} from "./heavyLoadQueueProtocol.ts";
import {
  decodePeerWaitsResponse,
  parsePeerWaitsSnapshot,
  peerWaitUnwatchPath,
} from "./peerDispatchProtocol.ts";
import { parseSystemMetricsFrame, systemMetricsPath } from "./systemMetricsProtocol.ts";

it("encodes bot names and IDs and keeps the request method for deleting memory topics", async () => {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const bots = createBotHomeProtocol(async <T>(path: string, method: string, body?: unknown) => {
    calls.push({ path, method, body });
    return readBotResponse<T>({ ok: true, bot: { name: "Bot" } }, true, () => "Request failed");
  });
  await expect(bots.topic("work/notes", "today #1", null)).resolves.toEqual({ name: "Bot" });
  expect(calls).toEqual([
    {
      path: "/api/custom/bots/work%2Fnotes/memory/topics/today%20%231",
      method: "DELETE",
      body: undefined,
    },
  ]);
  expect(() => readBotResponse({ ok: false, error: "Missing bot" }, true, String)).toThrow(
    "Missing bot",
  );
});

it("keeps version zero in a group rooms update and accepts events without an HTTP envelope", () => {
  const rooms = [{ id: "room" }];
  expect(buildGroupRoomsPutPayload(rooms, 0)).toEqual({ expectedVersion: 0, rooms });
  expect(buildGroupRoomsPutPayload(rooms)).toEqual({ rooms });
  expect(parseGroupRoomsSnapshotRecord({ version: 0, rooms: [null, ...rooms] })).toEqual({
    version: 0,
    rooms,
    updatedAt: "",
  });
});

it("normalizes queue snapshots consistently across action responses and legacy frames", () => {
  const payload = {
    active: [],
    queued: [{ ticketId: "ticket", threadId: "thread" }],
    maxConcurrent: 99,
    cancelled: true,
    cancelledCount: 1,
  };
  const result = parseHeavyLoadQueueResult(payload);
  expect(result).toMatchObject({
    cancelled: true,
    cancelledCount: 1,
    found: false,
    snapshot: { maxConcurrent: 8, queued: [{ queueId: "ticket", threadId: "thread" }] },
  });
  expect(parseHeavyLoadQueueFrame("snapshot", JSON.stringify(payload))).toEqual(result?.snapshot);
  expect(parseHeavyLoadQueueFrame("snapshot", "invalid")).toBeNull();
  expect(buildQueueEntrySelector({ queueId: "ticket", threadId: undefined })).toEqual({
    queueId: "ticket",
  });
});

it("filters bad peer wait events while rejecting malformed REST responses", () => {
  const wait = {
    taskId: "task",
    roundId: "round",
    sourceThreadId: "source",
    sourceTitle: "Source",
    targetThreadId: "target",
    targetTitle: "Target",
    status: "waiting",
    depth: 1,
    maxDepth: 2,
    summary: "",
    createdAtMs: 1,
    updatedAtMs: 2,
  };
  const payload = { waits: [wait, { ...wait, status: "unknown" }], serverNowMs: 9, updatedAt: "" };
  expect(parsePeerWaitsSnapshot(payload)?.waits).toEqual([wait]);
  expect(() => decodePeerWaitsResponse({ ...payload, ok: true })).toThrow();
  expect(peerWaitUnwatchPath("task/1")).toBe("/api/custom/peer-dispatch/tasks/task%2F1/unwatch");
});

it("normalizes incomplete metrics snapshots and gives refresh priority over summary", () => {
  expect(
    parseSystemMetricsFrame(
      "snapshot",
      '{"snapshot":{"cpu":{"usagePercent":12},"memory":{},"network":{}}}',
    ),
  ).toMatchObject({
    snapshot: { cpu: { usagePercent: 12 }, disks: [] },
    history: [],
  });
  expect(parseSystemMetricsFrame("update", '{"snapshot":{}}')).toBeNull();
  expect(systemMetricsPath({ forceRefresh: true, summary: true })).toBe(
    "/api/custom/system-metrics?refresh=1",
  );
});
