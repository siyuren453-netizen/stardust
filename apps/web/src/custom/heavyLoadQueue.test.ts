import { describe, expect, it, vi } from "vite-plus/test";

import {
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  cancelHeavyLoadQueueEntry,
  fetchHeavyLoadQueueStatus,
  findQueuedEntryForThread,
  formatQueueElapsedSeconds,
  parseHeavyLoadQueueSnapshot,
  parseHeavyLoadQueueSseFrames,
  prioritizeHeavyLoadQueueEntry,
  updateHeavyLoadQueueConfig,
} from "./heavyLoadQueueClient";

describe("web heavy-load queue client", () => {
  it("uses default maxConcurrent=3 and enabled=true for empty/fallback snapshots", () => {
    expect(DEFAULT_HEAVY_LOAD_MAX_CONCURRENT).toBe(3);
    expect(EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT.enabled).toBe(true);
    expect(EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT.maxConcurrent).toBe(3);

    const parsedFallback = parseHeavyLoadQueueSnapshot({
      version: 1,
      active: [],
      queued: [],
    });
    expect(parsedFallback).toMatchObject({
      enabled: true,
      maxConcurrent: 3,
    });

    const parsedDisabled = parseHeavyLoadQueueSnapshot({
      version: 2,
      enabled: false,
      maxConcurrent: 6,
      active: [],
      queued: [],
    });
    expect(parsedDisabled).toMatchObject({
      enabled: false,
      maxConcurrent: 6,
    });
  });

  it("parses snapshots, finds queued thread entries, and formats elapsed wait time", () => {
    const snapshot = parseHeavyLoadQueueSnapshot({
      version: 3,
      enabled: true,
      maxConcurrent: 3,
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
          activeCountAhead: 3,
        },
      ],
      updatedAt: "2026-11-29T12:00:10.000Z",
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot?.enabled).toBe(true);
    expect(snapshot?.maxConcurrent).toBe(3);
    expect(snapshot?.active).toHaveLength(1);
    expect(findQueuedEntryForThread(snapshot, "t-2")).toMatchObject({
      queueId: "hlq_2",
      position: 1,
      activeCountAhead: 3,
    });
    expect(findQueuedEntryForThread(snapshot, "t-missing")).toBeNull();

    expect(formatQueueElapsedSeconds(1_000, 14_500)).toBe("13s");
    expect(formatQueueElapsedSeconds(1_000, 66_000)).toBe("1m 05s");
  });

  it("parses chunked SSE frames and preserves carry buffer across reads", () => {
    const part1 = parseHeavyLoadQueueSseFrames(
      ': ping\n\nevent: snapshot\ndata: {"version":1,"enabled":true,"maxConcurrent":3,"active":[],"queued":[]}\n\nevent: snap',
    );
    expect(part1.events).toHaveLength(1);
    expect(part1.events[0]?.event).toBe("snapshot");
    expect(part1.rest).toBe("event: snap");

    const part2 = parseHeavyLoadQueueSseFrames(
      'shot\ndata: {"version":2,"enabled":false,"maxConcurrent":5,"active":[],"queued":[]}\n\n',
      part1.rest,
    );
    expect(part2.events).toHaveLength(1);
    expect(part2.events[0]?.event).toBe("snapshot");
    expect(part2.rest).toBe("");
  });

  it("fetches status, updates config via PUT, and sends prioritize/cancel actions via fetchImpl", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            version: 1,
            enabled: true,
            maxConcurrent: 3,
            active: [],
            queued: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/config")) {
        expect(init?.method).toBe("PUT");
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
          enabled?: boolean;
          maxConcurrent?: number;
        };
        if (parsedBody.maxConcurrent === 9) {
          return new Response(
            JSON.stringify({ ok: false, error: "并发上限必须为 1～8 之间的整数。" }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            version: 2,
            enabled: parsedBody.enabled ?? true,
            maxConcurrent: parsedBody.maxConcurrent ?? 3,
            active: [],
            queued: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/prioritize")) {
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            ok: true,
            found: true,
            version: 3,
            enabled: true,
            maxConcurrent: 3,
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
          version: 4,
          enabled: true,
          maxConcurrent: 3,
          active: [],
          queued: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const status = await fetchHeavyLoadQueueStatus({ fetchImpl: fetchMock });
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.snapshot.enabled).toBe(true);
      expect(status.snapshot.maxConcurrent).toBe(3);
    }

    const updated = await updateHeavyLoadQueueConfig({
      enabled: false,
      maxConcurrent: 6,
      fetchImpl: fetchMock,
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.snapshot.enabled).toBe(false);
      expect(updated.snapshot.maxConcurrent).toBe(6);
    }

    const rejected = await updateHeavyLoadQueueConfig({
      maxConcurrent: 9,
      fetchImpl: fetchMock,
    });
    expect(rejected).toMatchObject({ ok: false, status: 400 });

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
