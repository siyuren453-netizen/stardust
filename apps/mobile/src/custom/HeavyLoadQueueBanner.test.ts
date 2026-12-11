import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
}));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
  useColorScheme: () => "light",
  View: () => null,
}));
vi.mock("../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: () => null,
}));
vi.mock("../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../state/entities", () => ({
  useThreadShell: () => null,
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));

import { createCustomEventsClient } from "./customEventsClient";
import type { CustomServerConnection } from "./customHttp";
import type {
  FetchMobileHeavyLoadQueueResult,
  MobileHeavyLoadQueueSnapshot,
} from "./heavyLoadQueue";
import {
  HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS,
  HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS,
  createHeavyLoadQueueClockController,
  createHeavyLoadQueuePoller,
  isHeavyLoadQueueBannerActive,
  shouldPollHeavyLoadQueueBanner,
  shouldTickHeavyLoadQueueClock,
  subscribeHeavyLoadQueueBannerEvents,
} from "./HeavyLoadQueueBanner";

function makeConnection(url: string): CustomServerConnection {
  return {
    httpBaseUrl: url,
    bearerToken: "token",
  };
}

function makeSnapshot(version: number): MobileHeavyLoadQueueSnapshot {
  return {
    version,
    enabled: true,
    maxConcurrent: 3,
    active: [],
    queued: [
      {
        queueId: `hlq_${version}`,
        threadId: "thread-1",
        runId: `run_${version}`,
        title: "Heavy task",
        model: "claude-opus-4-6",
        effort: "high",
        reason: "high_effort",
        position: 1,
        enqueuedAt: "2026-11-30T00:00:00.000Z",
        enqueuedAtMs: 1_000,
        activeCountAhead: 3,
      },
    ],
    updatedAt: "2026-11-30T00:00:00.000Z",
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("HeavyLoadQueueBanner gating and controllers", () => {
  it("gates polling and 1s elapsed ticking on active prop, navigation focus, and AppState", () => {
    expect(isHeavyLoadQueueBannerActive({ isFocused: true, appActive: true })).toBe(true);
    expect(isHeavyLoadQueueBannerActive({ active: true, isFocused: true, appActive: true })).toBe(
      true,
    );
    expect(isHeavyLoadQueueBannerActive({ active: false, isFocused: true, appActive: true })).toBe(
      false,
    );
    expect(isHeavyLoadQueueBannerActive({ active: true, isFocused: false, appActive: true })).toBe(
      false,
    );
    expect(isHeavyLoadQueueBannerActive({ active: true, isFocused: true, appActive: false })).toBe(
      false,
    );

    expect(
      shouldPollHeavyLoadQueueBanner({
        threadStatus: "starting",
        hasQueuedEntries: false,
        active: true,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(true);
    expect(
      shouldPollHeavyLoadQueueBanner({
        threadStatus: "starting",
        hasQueuedEntries: true,
        active: false,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(false);
    expect(
      shouldPollHeavyLoadQueueBanner({
        threadStatus: "idle",
        hasQueuedEntries: true,
        active: true,
        isFocused: true,
        appActive: false,
      }),
    ).toBe(false);

    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: true,
        hasQueuedEntry: true,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(true);
    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: true,
        hasQueuedEntry: true,
        active: false,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(false);
    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: true,
        hasQueuedEntry: true,
        active: true,
        isFocused: false,
        appActive: true,
      }),
    ).toBe(false);
    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: true,
        hasQueuedEntry: true,
        active: true,
        isFocused: true,
        appActive: false,
      }),
    ).toBe(false);
    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: true,
        hasQueuedEntry: false,
        active: true,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(false);
    expect(
      shouldTickHeavyLoadQueueClock({
        queueEnabled: false,
        hasQueuedEntry: true,
        active: true,
        isFocused: true,
        appActive: true,
      }),
    ).toBe(false);
  });

  it("pauses 1s clock ticks while inactive and immediately syncs elapsed time on resume", () => {
    vi.useFakeTimers();
    let clock = 10_000;
    const ticks: number[] = [];

    const controller = createHeavyLoadQueueClockController({
      onTick: (ms) => ticks.push(ms),
      now: () => clock,
    });

    controller.start();
    expect(controller.isRunning()).toBe(true);
    expect(ticks).toEqual([10_000]);

    clock += HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS;
    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS);
    clock += HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS;
    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS);
    expect(ticks).toEqual([10_000, 11_000, 12_000]);

    controller.stop();
    expect(controller.isRunning()).toBe(false);

    clock += 15_000;
    vi.advanceTimersByTime(15_000);
    expect(ticks).toEqual([10_000, 11_000, 12_000]);

    // Resuming immediately syncs to 27_000 and resumes 1s ticks.
    controller.start();
    expect(ticks).toEqual([10_000, 11_000, 12_000, 27_000]);

    clock += HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS;
    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS);
    expect(ticks).toEqual([10_000, 11_000, 12_000, 27_000, 28_000]);

    controller.dispose();
    controller.start();
    expect(controller.isRunning()).toBe(false);
    expect(ticks).toEqual([10_000, 11_000, 12_000, 27_000, 28_000]);
  });

  it("aborts in-flight queue refreshes when paused and resumes cleanly", async () => {
    vi.useFakeTimers();
    let clock = 20_000;
    const requests: Array<{
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<typeof createDeferred<FetchMobileHeavyLoadQueueResult>>;
    }> = [];
    const updates: Array<{
      readonly version: number;
      readonly nowMs: number;
    }> = [];

    const poller = createHeavyLoadQueuePoller({
      fetchStatus: ({ signal }) => {
        const deferred = createDeferred<FetchMobileHeavyLoadQueueResult>();
        requests.push({ signal, deferred });
        return deferred.promise;
      },
      onSnapshot: ({ snapshot, nowMs }) => updates.push({ version: snapshot.version, nowMs }),
      now: () => clock,
    });

    const connection = makeConnection("https://host.local");
    poller.start(connection);
    expect(poller.isRunning()).toBe(true);
    expect(requests).toHaveLength(1);

    requests[0]!.deferred.resolve({ ok: true, snapshot: makeSnapshot(1) });
    await Promise.resolve();
    expect(updates).toEqual([{ version: 1, nowMs: 20_000 }]);

    clock += HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS;
    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.signal.aborted).toBe(false);

    poller.stop();
    expect(poller.isRunning()).toBe(false);
    expect(requests[1]?.signal.aborted).toBe(true);

    requests[1]!.deferred.resolve({ ok: true, snapshot: makeSnapshot(99) });
    await Promise.resolve();
    expect(updates).toEqual([{ version: 1, nowMs: 20_000 }]);

    clock += HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS * 4;
    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS * 4);
    expect(requests).toHaveLength(2);

    poller.start(connection);
    expect(requests).toHaveLength(3);
    requests[2]!.deferred.resolve({ ok: true, snapshot: makeSnapshot(2) });
    await Promise.resolve();
    expect(updates).toEqual([
      { version: 1, nowMs: 20_000 },
      { version: 2, nowMs: 20_000 + HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS * 5 },
    ]);

    poller.dispose();
    poller.start(connection);
    expect(poller.isRunning()).toBe(false);
    expect(requests).toHaveLength(3);
  });

  it("stops polling immediately on 401 unauthorized and notifies onAuthExpired", async () => {
    vi.useFakeTimers();
    const fetchStatus = vi.fn(async () => ({
      ok: false as const,
      status: 401,
      error: "Unauthorized",
    }));
    const onAuthExpired = vi.fn();

    const poller = createHeavyLoadQueuePoller({
      fetchStatus,
      onSnapshot: vi.fn(),
      onAuthExpired,
    });

    poller.start(makeConnection("https://host.local"));
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(poller.isRunning()).toBe(false);
    expect(onAuthExpired).toHaveBeenCalledWith(401);

    vi.advanceTimersByTime(HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS * 5);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it("subscribes to customEventsClient load-queue SSE push first and falls back cleanly on 404/401", async () => {
    vi.useFakeTimers();
    const snapshots: MobileHeavyLoadQueueSnapshot[] = [];
    const fetchStatus = vi.fn(async () => ({
      ok: true as const,
      snapshot: makeSnapshot(9),
    }));
    const open = vi.fn(
      async (
        _connection: CustomServerConnection,
        topics: string[],
        _signal: AbortSignal,
        deliver: (topic: "load-queue", payload: unknown) => void,
      ) => {
        expect(topics).toEqual(["load-queue"]);
        deliver("load-queue", makeSnapshot(7));
        await new Promise(() => undefined);
      },
    );
    const client = createCustomEventsClient({
      open: open as Parameters<typeof createCustomEventsClient>[0]["open"],
      active: () => true,
      onActiveChange: () => () => {},
    });

    const release = subscribeHeavyLoadQueueBannerEvents(
      makeConnection("https://host.local"),
      (snapshot) => snapshots.push(snapshot),
      { subscribe: client, fetchStatus },
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(open).toHaveBeenCalledTimes(1);
    expect(fetchStatus).not.toHaveBeenCalled();
    expect(snapshots.map((item) => item.version)).toEqual([7]);

    release();
    await vi.advanceTimersByTimeAsync(0);

    // On a legacy host (SSE 404), it falls back to polling and stops after 401.
    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true as const, snapshot: makeSnapshot(10) })
      .mockResolvedValueOnce({ ok: false as const, status: 401, error: "Unauthorized" });
    const legacyClient = createCustomEventsClient({
      open: vi.fn(async () => {
        throw Object.assign(new Error("HTTP 404"), { status: 404 });
      }),
      active: () => true,
      onActiveChange: () => () => {},
    });
    const fallbackSnapshots: MobileHeavyLoadQueueSnapshot[] = [];
    const releaseLegacy = subscribeHeavyLoadQueueBannerEvents(
      makeConnection("https://legacy.local"),
      (snapshot) => fallbackSnapshots.push(snapshot),
      { subscribe: legacyClient, fetchStatus: fallbackFetch },
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(fallbackSnapshots.map((item) => item.version)).toEqual([10]);
    expect(fallbackFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS);
    expect(fallbackFetch).toHaveBeenCalledTimes(2);

    // 401 stops any further fallback polls.
    await vi.advanceTimersByTimeAsync(HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS * 4);
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    releaseLegacy();
  });
});
