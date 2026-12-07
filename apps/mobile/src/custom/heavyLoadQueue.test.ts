import { describe, expect, it, vi } from "vite-plus/test";

import {
  DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  cancelMobileHeavyLoadQueueEntry,
  createMobileHeavyLoadQueueSubscriber,
  fetchMobileHeavyLoadQueueStatus,
  findMobileQueuedEntryForThread,
  formatMobileQueueElapsed,
  parseMobileHeavyLoadQueueSnapshot,
  prioritizeMobileHeavyLoadQueueEntry,
  shouldPollMobileHeavyLoadQueue,
  updateMobileHeavyLoadQueueConfig,
} from "./heavyLoadQueue";

describe("mobile heavy-load queue client", () => {
  it("defaults to maxConcurrent=3 and enabled=true", () => {
    expect(DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT).toBe(3);
    expect(EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT.enabled).toBe(true);
    expect(EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT.maxConcurrent).toBe(3);

    expect(
      parseMobileHeavyLoadQueueSnapshot({
        version: 1,
        active: [],
        queued: [],
      }),
    ).toMatchObject({
      enabled: true,
      maxConcurrent: 3,
    });
  });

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
            enabled: true,
            maxConcurrent: 3,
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
                activeCountAhead: 3,
              },
            ],
            updatedAt: "2026-11-29T12:00:05.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target.endsWith("/config")) {
        expect(init?.method).toBe("PUT");
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
          enabled?: boolean;
          maxConcurrent?: number;
        };
        if (parsedBody.maxConcurrent === 0) {
          return new Response(
            JSON.stringify({ ok: false, error: "并发上限必须为 1～8 之间的整数。" }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            version: 5,
            enabled: parsedBody.enabled ?? true,
            maxConcurrent: parsedBody.maxConcurrent ?? 3,
            active: [],
            queued: [],
            updatedAt: "2026-11-29T12:00:10.000Z",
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
            enabled: true,
            maxConcurrent: 3,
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
          enabled: true,
          maxConcurrent: 3,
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
      expect(status.snapshot.enabled).toBe(true);
      expect(status.snapshot.maxConcurrent).toBe(3);
      expect(findMobileQueuedEntryForThread(status.snapshot, "t-b")?.position).toBe(1);
    }

    const updated = await updateMobileHeavyLoadQueueConfig({
      connection,
      enabled: false,
      maxConcurrent: 7,
      fetchImpl: fetchMock,
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.snapshot.enabled).toBe(false);
      expect(updated.snapshot.maxConcurrent).toBe(7);
    }

    const invalid = await updateMobileHeavyLoadQueueConfig({
      connection,
      maxConcurrent: 0,
      fetchImpl: fetchMock,
    });
    expect(invalid).toMatchObject({
      ok: false,
      status: 400,
      error: "并发上限必须为 1～8 之间的整数。",
    });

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

    const ticketOnlySnapshot = parseMobileHeavyLoadQueueSnapshot({
      version: 3,
      enabled: true,
      maxConcurrent: 2,
      active: [
        {
          ticketId: "tkt_active_1",
          threadId: "t-ticket-a",
          runId: "r-ticket-a",
          title: "Ticket Active",
          model: "gpt-6.2-astra",
          effort: "high",
          reason: "flagship_model",
          startedAt: "2026-12-02T00:00:00.000Z",
          startedAtMs: 1_764_633_600_000,
          bypassed: false,
        },
      ],
      queued: [
        {
          ticketId: "tkt_wait_1",
          threadId: "t-ticket-b",
          runId: "r-ticket-b",
          title: "Ticket Waiting",
          model: "claude-opus-4-6",
          effort: "high",
          reason: "high_effort",
          position: 1,
          enqueuedAt: "2026-12-02T00:00:10.000Z",
          enqueuedAtMs: 1_764_633_610_000,
          activeCountAhead: 1,
        },
      ],
    });
    expect(ticketOnlySnapshot?.active[0]).toMatchObject({
      ticketId: "tkt_active_1",
      queueId: "tkt_active_1",
      threadId: "t-ticket-a",
    });
    expect(ticketOnlySnapshot?.queued[0]).toMatchObject({
      ticketId: "tkt_wait_1",
      queueId: "tkt_wait_1",
      threadId: "t-ticket-b",
    });
  });

  it("shares one SSE stream per host, falls back with background pause, and stops retrying on 401", async () => {
    vi.useFakeTimers();
    try {
      let active = true;
      let wake = () => {};
      const snapshotV1 = { ...EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT, version: 1 };
      const snapshotV2 = { ...EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT, version: 2 };

      const openStream = vi.fn(
        async (
          connection: { readonly bearerToken?: string | null | undefined },
          signal: AbortSignal,
          deliver: (snapshot: typeof snapshotV1) => void,
        ) => {
          if (connection.bearerToken === "expired") {
            throw Object.assign(new Error("HTTP 401"), { status: 401 });
          }
          if (connection.bearerToken === "legacy") {
            throw Object.assign(new Error("Not found"), { status: 404 });
          }
          deliver(snapshotV1);
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        },
      );
      const fetchStatus = vi.fn(async () => ({ ok: true as const, snapshot: snapshotV2 }));
      const subscriber = createMobileHeavyLoadQueueSubscriber({
        openStream,
        fetchStatus,
        active: () => active,
        onActiveChange: (listener) => {
          wake = listener;
          return () => {};
        },
        fallbackActivePollMs: 5_000,
        fallbackIdlePollMs: 12_000,
      });

      // 1. Two listeners on the same host share one SSE stream and receive published updates.
      const conn = { httpBaseUrl: "https://host.test", bearerToken: "ok" };
      const seenA: number[] = [];
      const seenB: number[] = [];
      const unsubA = subscriber.subscribe(conn, { onSnapshot: (s) => seenA.push(s.version) });
      const unsubB = subscriber.subscribe(conn, { onSnapshot: (s) => seenB.push(s.version) });
      await Promise.resolve();
      expect(openStream).toHaveBeenCalledTimes(1);
      expect(seenA).toEqual([1]);
      expect(seenB).toEqual([1]);

      subscriber.publish(conn, snapshotV2);
      expect(seenA).toEqual([1, 2]);
      expect(seenB).toEqual([1, 2]);
      unsubA();
      unsubB();

      // 2. 401 stops retries permanently for that credential.
      const onAuthError = vi.fn();
      const unsubAuth = subscriber.subscribe(
        { httpBaseUrl: "https://host.test", bearerToken: "expired" },
        { onSnapshot: vi.fn(), onError: onAuthError },
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(openStream).toHaveBeenCalledTimes(2);
      expect(onAuthError).toHaveBeenCalledTimes(1);
      expect(onAuthError.mock.calls[0]?.[0]).toMatchObject({ status: 401, authExpired: true });
      unsubAuth();

      // 3. 404 falls back to low-frequency polling and pauses in background.
      const legacySnapshots: number[] = [];
      const unsubLegacy = subscriber.subscribe(
        { httpBaseUrl: "https://host.test", bearerToken: "legacy" },
        { onSnapshot: (s) => legacySnapshots.push(s.version) },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchStatus).toHaveBeenCalledTimes(1);
      expect(legacySnapshots).toEqual([2]);

      active = false;
      wake();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetchStatus).toHaveBeenCalledTimes(1);

      active = true;
      wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchStatus).toHaveBeenCalledTimes(2);
      unsubLegacy();
    } finally {
      vi.useRealTimers();
    }
  });
});
