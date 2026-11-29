import { describe, expect, it, vi } from "vite-plus/test";

import {
  cancelHeavyLoadQueueEntry,
  fetchHeavyLoadQueueStatus,
  findQueuedEntryForThread,
  formatQueueElapsedSeconds,
  parseHeavyLoadQueueSnapshot,
  parseHeavyLoadQueueSseFrames,
  prioritizeHeavyLoadQueueEntry,
} from "./heavyLoadQueueClient";

describe("web heavy-load queue client", () => {
  it("parses snapshots, finds queued thread entries, and formats elapsed wait time", () => {
    const snapshot = parseHeavyLoadQueueSnapshot({
      version: 3,
      maxConcurrent: 2,
      active: [
        {
          queueId: "hlq_1",
          threadId: "t-1",
          runId: "r-1",
          title: "Heavy A",
          model: "claude-opus-4-6",
          effort: "high",
          reason: "high_effort",
          startedAt: "2026-11-29T12:00:00.000Z",
          startedAtMs: 1_764_417_600_000,
          bypassed: false,
        },
      ],
      queued: [
        {
          queueId: "hlq_2",
          threadId: "t-2",
          runId: "r-2",
          title: "Heavy B",
          model: "gpt-6.2-astra",
          effort: "extra",
          reason: "high_effort",
          position: 1,
          enqueuedAt: "2026-11-29T12:00:10.000Z",
          enqueuedAtMs: 1_764_417_610_000,
          activeCountAhead: 2,
        },
      ],
      updatedAt: "2026-11-29T12:00:10.000Z",
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot?.maxConcurrent).toBe(2);
    expect(snapshot?.active).toHaveLength(1);
    expect(findQueuedEntryForThread(snapshot, "t-2")).toMatchObject({
      queueId: "hlq_2",
      position: 1,
      activeCountAhead: 2,
    });
    expect(findQueuedEntryForThread(snapshot, "t-missing")).toBeNull();

    expect(formatQueueElapsedSeconds(1_000, 14_500)).toBe("13s");
    expect(formatQueueElapsedSeconds(1_000, 66_000)).toBe("1m 05s");
  });

  it("parses chunked SSE frames and preserves carry buffer across reads", () => {
    const part1 = parseHeavyLoadQueueSseFrames(
      ': ping\n\nevent: snapshot\ndata: {"version":1,"maxConcurrent":2,"active":[],"queued":[]}\n\nevent: snap',
    );
    expect(part1.events).toHaveLength(1);
    expect(part1.events[0]?.event).toBe("snapshot");
    expect(part1.rest).toBe("event: snap");

    const part2 = parseHeavyLoadQueueSseFrames(
      'shot\ndata: {"version":2,"maxConcurrent":2,"active":[],"queued":[]}\n\n',
      part1.rest,
    );
    expect(part2.events).toHaveLength(1);
    expect(part2.events[0]?.event).toBe("snapshot");
    expect(part2.rest).toBe("");
  });

  it("fetches status and sends prioritize/cancel actions via fetchImpl", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/status")) {
        return new Response(
          JSON.stringify({ ok: true, version: 1, maxConcurrent: 2, active: [], queued: [] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/prioritize")) {
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            ok: true,
            found: true,
            version: 2,
            maxConcurrent: 2,
            active: [],
            queued: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          cancelled: true,
          cancelledCount: 1,
          version: 3,
          maxConcurrent: 2,
          active: [],
          queued: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const status = await fetchHeavyLoadQueueStatus({ fetchImpl: fetchMock });
    expect(status.ok).toBe(true);

    const prioritized = await prioritizeHeavyLoadQueueEntry({
      threadId: "t-2",
      fetchImpl: fetchMock,
    });
    expect(prioritized).toMatchObject({ ok: true, found: true });

    const cancelled = await cancelHeavyLoadQueueEntry({
      queueId: "hlq_2",
      fetchImpl: fetchMock,
    });
    expect(cancelled).toMatchObject({ ok: true, cancelled: true, cancelledCount: 1 });
  });
});
