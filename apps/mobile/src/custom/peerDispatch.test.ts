vi.mock("./customEventsClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./customEventsClient")>();
  return {
    ...original,
    subscribeCustomEvents: original.createCustomEventsClient({
      open: null,
      active: () => true,
      onActiveChange: () => () => {},
    }),
  };
});
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { CustomServerConnection } from "./customHttp";
import {
  PEER_DISPATCH_ACTIVE_POLL_MS,
  PEER_DISPATCH_IDLE_POLL_MS,
  createMobilePeerWaitsStore,
  fetchMobilePeerWaits,
  filterWaitsForThread,
  formatMobileWaitElapsed,
  formatMobileWaitStatus,
  resolveMobilePeerWaitsPollIntervalMs,
  resolvePrimaryWaitJumpThreadId,
  resolveWaitJumpTargets,
  shouldPollMobilePeerWaits,
  unwatchMobilePeerWait,
  type ActivePeerWait,
  type MobilePeerWaitsResponse,
  type UnwatchMobilePeerWaitResponse,
} from "./peerDispatch";

const environmentId = EnvironmentId.make("peer-host");
const connection: CustomServerConnection = {
  httpBaseUrl: "https://peer.example",
  bearerToken: "test-bearer",
};

function makeWait(overrides: Partial<ActivePeerWait> = {}): ActivePeerWait {
  return {
    taskId: "task-1",
    roundId: "round-1",
    sourceThreadId: "thread-source",
    sourceTitle: "主控会话",
    targetThreadId: "thread-target",
    targetTitle: "执行助手",
    status: "waiting",
    depth: 1,
    maxDepth: 3,
    summary: "等待子会话完成排查",
    createdAtMs: 10_000,
    updatedAtMs: 12_000,
    ...overrides,
  };
}

function waitsPayload(
  waits: readonly ActivePeerWait[],
  serverNowMs = 20_000,
): MobilePeerWaitsResponse {
  return {
    ok: true,
    waits,
    serverNowMs,
    updatedAt: "2026-12-01T13:00:00.000Z",
  };
}

function unwatchPayload(
  waits: readonly ActivePeerWait[],
  removed = true,
  serverNowMs = 25_000,
): UnwatchMobilePeerWaitResponse {
  return {
    ok: true,
    removed,
    waits,
    serverNowMs,
    updatedAt: "2026-12-01T13:00:05.000Z",
  };
}

describe("mobile peer dispatch active waits", () => {
  it("gates polling strictly on appActive, focused, visible, and connection state", () => {
    const enabled = { appActive: true, focused: true, visible: true, hasConnection: true };
    expect(shouldPollMobilePeerWaits(enabled)).toBe(true);
    for (const key of ["appActive", "focused", "visible", "hasConnection"] as const) {
      expect(shouldPollMobilePeerWaits({ ...enabled, [key]: false })).toBe(false);
    }
  });

  it("switches cadence between 10s idle and 3s active", () => {
    expect(PEER_DISPATCH_IDLE_POLL_MS).toBe(10_000);
    expect(PEER_DISPATCH_ACTIVE_POLL_MS).toBe(3_000);
    expect(resolveMobilePeerWaitsPollIntervalMs([])).toBe(10_000);
    expect(resolveMobilePeerWaitsPollIntervalMs([makeWait()])).toBe(3_000);
  });

  it("filters waits matching either sourceThreadId or targetThreadId", () => {
    const waitA = makeWait({
      taskId: "a",
      sourceThreadId: "thread-1",
      targetThreadId: "thread-2",
    });
    const waitB = makeWait({
      taskId: "b",
      sourceThreadId: "thread-3",
      targetThreadId: "thread-1",
    });
    const waitC = makeWait({
      taskId: "c",
      sourceThreadId: "thread-4",
      targetThreadId: "thread-5",
    });
    const all = [waitA, waitB, waitC];

    expect(filterWaitsForThread(all, "thread-1").map((item) => item.taskId)).toEqual(["a", "b"]);
    expect(filterWaitsForThread(all, " thread-2 ").map((item) => item.taskId)).toEqual(["a"]);
    expect(filterWaitsForThread(all, "thread-9")).toEqual([]);
    expect(filterWaitsForThread(all, "")).toEqual([]);
    expect(filterWaitsForThread(all, null)).toEqual([]);
    expect(filterWaitsForThread(all, undefined)).toEqual([]);
  });

  it("resolves direct source/target jump targets for both in-thread strips and overview cards", () => {
    const wait = makeWait({
      sourceThreadId: "thread-source",
      sourceTitle: "主控",
      targetThreadId: "thread-target",
      targetTitle: "执行者",
    });

    expect(resolveWaitJumpTargets(wait, "thread-source")).toEqual([
      { threadId: "thread-target", label: "执行者", role: "target" },
    ]);
    expect(resolvePrimaryWaitJumpThreadId(wait, "thread-source")).toBe("thread-target");

    expect(resolveWaitJumpTargets(wait, "thread-target")).toEqual([
      { threadId: "thread-source", label: "主控", role: "source" },
    ]);
    expect(resolvePrimaryWaitJumpThreadId(wait, "thread-target")).toBe("thread-source");

    expect(resolveWaitJumpTargets(wait, null)).toEqual([
      { threadId: "thread-target", label: "执行者", role: "target" },
      { threadId: "thread-source", label: "主控", role: "source" },
    ]);
  });

  it("formats elapsed wait durations and Chinese statuses cleanly", () => {
    expect(formatMobileWaitElapsed(0, 10_000)).toBe("0秒");
    expect(formatMobileWaitElapsed(Number.NaN, 10_000)).toBe("0秒");
    expect(formatMobileWaitElapsed(15_000, 10_000)).toBe("0秒");
    expect(formatMobileWaitElapsed(10_000, 55_400)).toBe("45秒");
    expect(formatMobileWaitElapsed(10_000, 70_000)).toBe("1分00秒");
    expect(formatMobileWaitElapsed(10_000, 135_000)).toBe("2分05秒");
    expect(formatMobileWaitElapsed(10_000, 3_610_000)).toBe("1小时00分");
    expect(formatMobileWaitElapsed(10_000, 7_630_000)).toBe("2小时07分");

    expect(formatMobileWaitStatus("dispatched")).toBe("已派发");
    expect(formatMobileWaitStatus("waiting")).toBe("等待回复");
    expect(formatMobileWaitStatus("waking")).toBe("唤醒中");
  });

  it("shares a single poller, dynamically adjusts intervals, and aborts on last unsubscribe", async () => {
    vi.useFakeTimers();
    try {
      const pending = Promise.withResolvers<MobilePeerWaitsResponse>();
      const fetchWaits = vi
        .fn<
          (
            _connection: CustomServerConnection,
            signal?: AbortSignal,
          ) => Promise<MobilePeerWaitsResponse>
        >()
        .mockResolvedValueOnce(waitsPayload([]))
        .mockResolvedValueOnce(waitsPayload([makeWait()]))
        .mockResolvedValueOnce(waitsPayload([]))
        .mockReturnValueOnce(pending.promise);
      const homeChange = vi.fn();
      const threadChange = vi.fn();
      const store = createMobilePeerWaitsStore({
        fetchWaits,
        unwatchWait: vi.fn(),
        now: () => 20_000,
      });

      const stopHome = store.subscribe(environmentId, { connection, onChange: homeChange });
      const stopThread = store.subscribe(environmentId, { connection, onChange: threadChange });
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchWaits).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(9_999);
      expect(fetchWaits).toHaveBeenCalledTimes(1);
      expect(homeChange).toHaveBeenCalledTimes(0);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchWaits).toHaveBeenCalledTimes(2);
      expect(store.getSnapshot(environmentId).waits).toHaveLength(1);
      expect(homeChange).toHaveBeenCalledTimes(1);
      expect(threadChange).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(2_999);
      expect(fetchWaits).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchWaits).toHaveBeenCalledTimes(3);
      expect(store.getSnapshot(environmentId).waits).toEqual([]);

      await vi.advanceTimersByTimeAsync(9_999);
      expect(fetchWaits).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchWaits).toHaveBeenCalledTimes(4);
      const inFlightSignal = fetchWaits.mock.lastCall?.[1];

      stopHome();
      expect(inFlightSignal?.aborted).toBe(false);
      stopThread();
      expect(inFlightSignal?.aborted).toBe(true);

      pending.resolve(waitsPayload([makeWait()]));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(store.getSnapshot(environmentId).waits).toEqual([]);
      expect(fetchWaits).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);

      fetchWaits.mockResolvedValueOnce(waitsPayload([]));
      const stopResume = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchWaits).toHaveBeenCalledTimes(5);
      expect(vi.getTimerCount()).toBe(1);
      stopResume();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("calls authenticated GET/POST endpoints, validates payloads, and prevents stale polls from resurrecting unwatched waits", async () => {
    vi.useFakeTimers();
    try {
      const older = makeWait({ taskId: "task/older", createdAtMs: 5_000 });
      const newer = makeWait({ taskId: "task/newer", createdAtMs: 9_000, status: "waking" });
      const latePoll = Promise.withResolvers<Response>();

      using fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json(waitsPayload([newer, older])))
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockReturnValueOnce(latePoll.promise)
        .mockResolvedValueOnce(Response.json(unwatchPayload([newer], true)))
        .mockResolvedValueOnce(Response.json(waitsPayload([newer])))
        .mockResolvedValueOnce(Response.json(unwatchPayload([], true)))
        .mockResolvedValueOnce(Response.json(waitsPayload([])))
        .mockResolvedValueOnce(Response.json(waitsPayload([])));

      const store = createMobilePeerWaitsStore();
      const stop = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      const ids = () => store.getSnapshot(environmentId).waits.map((item) => item.taskId);

      await vi.advanceTimersByTimeAsync(0);
      expect(ids()).toEqual(["task/older", "task/newer"]);
      expect(fetchSpy).toHaveBeenNthCalledWith(
        1,
        "https://peer.example/api/custom/peer-dispatch/waits",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({ Authorization: "Bearer test-bearer" }),
        }),
      );

      expect(await store.unwatch(environmentId, "task/older")).toBe(false);
      expect(ids()).toEqual(["task/older", "task/newer"]);

      await vi.advanceTimersByTimeAsync(3_000);
      const staleSignal = fetchSpy.mock.lastCall?.[1]?.signal;
      expect(await store.unwatch(environmentId, "task/older")).toBe(true);
      expect(fetchSpy).toHaveBeenNthCalledWith(
        4,
        "https://peer.example/api/custom/peer-dispatch/tasks/task%2Folder/unwatch",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ Authorization: "Bearer test-bearer" }),
        }),
      );
      expect(staleSignal?.aborted).toBe(true);

      latePoll.resolve(Response.json(waitsPayload([older, newer])));
      await vi.advanceTimersByTimeAsync(0);
      expect(ids()).toEqual(["task/newer"]);

      expect(await store.unwatch(environmentId, "task/newer")).toBe(true);
      expect(ids()).toEqual([]);

      await vi.advanceTimersByTimeAsync(0);
      // After removing the last wait, cadence drops back to 10s idle polling.
      await vi.advanceTimersByTimeAsync(9_999);
      expect(fetchSpy).toHaveBeenCalledTimes(7);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchSpy).toHaveBeenCalledTimes(8);

      stop();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("exposes direct fetchMobilePeerWaits and unwatchMobilePeerWait helpers with HTTP error checking", async () => {
    using fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(waitsPayload([makeWait()])))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(unwatchPayload([], true)))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const listed = await fetchMobilePeerWaits(connection);
    expect(listed.waits).toHaveLength(1);
    await expect(fetchMobilePeerWaits(connection)).rejects.toThrow("503");

    const unwatched = await unwatchMobilePeerWait(connection, "task 1");
    expect(unwatched.removed).toBe(true);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      "https://peer.example/api/custom/peer-dispatch/tasks/task%201/unwatch",
      expect.objectContaining({ method: "POST" }),
    );
    await expect(unwatchMobilePeerWait(connection, "missing")).rejects.toThrow("404");
  });
});
