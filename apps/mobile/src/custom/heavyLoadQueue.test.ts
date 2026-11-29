import { describe, expect, it, vi } from "vite-plus/test";

import {
  cancelMobileHeavyLoadQueueEntry,
  fetchMobileHeavyLoadQueueStatus,
  findMobileQueuedEntryForThread,
  formatMobileQueueElapsed,
  parseMobileHeavyLoadQueueSnapshot,
  prioritizeMobileHeavyLoadQueueEntry,
  shouldPollMobileHeavyLoadQueue,
} from "./heavyLoadQueue";

describe("mobile heavy-load queue client", () => {
  it("only polls when screen is focused, app is active, and thread is starting/pending or queue is non-empty", () => {
    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "idle",
        hasQueuedEntries: false,
        appActive: true,
        isFocused: true,
      }),
    ).toBe(false);

    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "running",
        hasQueuedEntries: false,
        appActive: true,
        isFocused: true,
      }),
    ).toBe(false);

    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "starting",
        hasQueuedEntries: false,
        appActive: true,
        isFocused: true,
      }),
    ).toBe(true);

    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "idle",
        hasQueuedEntries: true,
        appActive: true,
        isFocused: true,
      }),
    ).toBe(true);

    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "starting",
        hasQueuedEntries: true,
        appActive: false,
        isFocused: true,
      }),
    ).toBe(false);

    expect(
      shouldPollMobileHeavyLoadQueue({
        threadStatus: "starting",
        hasQueuedEntries: true,
        appActive: true,
        isFocused: false,
      }),
    ).toBe(false);
  });

  it("parses snapshots, finds queued thread entries, and executes DPoP-authenticated actions", async () => {
    const createDpopProof = vi.fn(async () => "mock-dpop-proof");
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("DPoP tok-1");
      expect(headers.get("DPoP")).toBe("mock-dpop-proof");

      const target = String(url);
      if (target.endsWith("/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            version: 2,
            maxConcurrent: 2,
            active: [
              {
                queueId: "hlq_1",
                threadId: "t-a",
                runId: "r-a",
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
                threadId: "t-b",
                runId: "r-b",
                title: "Heavy B",
                model: "gpt-6.2-astra",
                effort: "extra",
                reason: "high_effort",
                position: 1,
                enqueuedAt: "2026-11-29T12:00:05.000Z",
                enqueuedAtMs: 1_764_417_605_000,
                activeCountAhead: 2,
              },
            ],
            updatedAt: "2026-11-29T12:00:05.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target.endsWith("/prioritize")) {
        return new Response(
          JSON.stringify({
            ok: true,
            found: true,
            version: 3,
            maxConcurrent: 2,
            active: [],
            queued: [],
            updatedAt: "2026-11-29T12:00:08.000Z",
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
          maxConcurrent: 2,
          active: [],
          queued: [],
          updatedAt: "2026-11-29T12:00:09.000Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const connection = {
      httpBaseUrl: "https://host.example.test",
      dpop: { accessToken: "tok-1" },
      createDpopProof,
    };

    const status = await fetchMobileHeavyLoadQueueStatus({ connection, fetchImpl: fetchMock });
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(findMobileQueuedEntryForThread(status.snapshot, "t-b")?.position).toBe(1);
    }

    const prioritized = await prioritizeMobileHeavyLoadQueueEntry({
      connection,
      threadId: "t-b",
      fetchImpl: fetchMock,
    });
    expect(prioritized).toMatchObject({ ok: true, found: true });

    const cancelled = await cancelMobileHeavyLoadQueueEntry({
      connection,
      queueId: "hlq_2",
      fetchImpl: fetchMock,
    });
    expect(cancelled).toMatchObject({ ok: true, cancelled: true, cancelledCount: 1 });

    expect(parseMobileHeavyLoadQueueSnapshot(null)).toBeNull();
    expect(formatMobileQueueElapsed(10_000, 22_500)).toBe("12s");
    expect(formatMobileQueueElapsed(10_000, 75_000)).toBe("1m 05s");
  });
});
