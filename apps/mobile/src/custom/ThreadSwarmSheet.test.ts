import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
  ScrollView: () => null,
  StyleSheet: { hairlineWidth: 1 },
  View: () => null,
}));
vi.mock("../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: () => null,
}));
vi.mock("../components/ui/Sheet", () => ({
  Sheet: () => null,
}));
vi.mock("../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));

import type { CustomServerConnection } from "./customHttp";
import type { FetchMobileSwarmBoardsResult, MobileSwarmBoardSummary } from "./threadSwarm";
import {
  SWARM_IDLE_POLL_MS,
  SWARM_OPEN_POLL_MS,
  createThreadSwarmPoller,
  resolveThreadSwarmPollIntervalMs,
  shouldPollThreadSwarm,
} from "./ThreadSwarmSheet";

function makeConnection(url: string): CustomServerConnection {
  return {
    httpBaseUrl: url,
    bearerToken: "token",
  };
}

function makeBoard(swarmId: string): MobileSwarmBoardSummary {
  return {
    swarmId,
    conversationId: `conv-${swarmId}`,
    status: "active",
    title: `Swarm ${swarmId}`,
    backend: "native",
    updatedAt: "2026-11-30T00:00:00.000Z",
    goal: null,
    members: [],
    messages: [],
    counts: {
      totalMembers: 1,
      activeMembers: 1,
      runningMembers: 1,
      waitingMembers: 0,
      killedMembers: 0,
      totalWorkers: 1,
      activeWorkers: 1,
      runningWorkers: 1,
      messageCount: 0,
      lastSeq: 0,
    },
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

describe("ThreadSwarmSheet gating and poller", () => {
  it("gates polling on enabled, active prop, AppState, and connection", () => {
    expect(shouldPollThreadSwarm({ enabled: true, appActive: true, hasConnection: true })).toBe(
      true,
    );
    expect(
      shouldPollThreadSwarm({ enabled: true, active: true, appActive: true, hasConnection: true }),
    ).toBe(true);
    expect(
      shouldPollThreadSwarm({ enabled: true, active: false, appActive: true, hasConnection: true }),
    ).toBe(false);
    expect(
      shouldPollThreadSwarm({ enabled: true, active: true, appActive: false, hasConnection: true }),
    ).toBe(false);
    expect(
      shouldPollThreadSwarm({ enabled: false, active: true, appActive: true, hasConnection: true }),
    ).toBe(false);
    expect(
      shouldPollThreadSwarm({ enabled: true, active: true, appActive: true, hasConnection: false }),
    ).toBe(false);

    expect(resolveThreadSwarmPollIntervalMs(false)).toBe(SWARM_IDLE_POLL_MS);
    expect(resolveThreadSwarmPollIntervalMs(true)).toBe(SWARM_OPEN_POLL_MS);
  });

  it("stops polling, aborts in-flight requests on pause, and triggers a smooth refresh on resume", async () => {
    vi.useFakeTimers();
    const calls: Array<{
      readonly activeOnly: boolean;
      readonly limit: number;
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<typeof createDeferred<FetchMobileSwarmBoardsResult>>;
    }> = [];
    const delivered: Array<{
      readonly connectionKey: string;
      readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
    }> = [];

    const poller = createThreadSwarmPoller({
      fetchBoards: ({ activeOnly, limit, signal }) => {
        const deferred = createDeferred<FetchMobileSwarmBoardsResult>();
        calls.push({ activeOnly, limit, signal, deferred });
        return deferred.promise;
      },
      onBoards: (payload) => delivered.push(payload),
    });

    const connection = makeConnection("https://host.local");
    poller.start({ connection, connectionKey: "k1", sheetOpen: false });
    expect(poller.isRunning()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.activeOnly).toBe(true);
    expect(calls[0]?.limit).toBe(8);

    calls[0]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:00.000Z",
      boards: [makeBoard("s1")],
    });
    await Promise.resolve();
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.boards[0]?.swarmId).toBe("s1");

    // Advances 10s to trigger the next idle poll, then pauses while that request is still in-flight.
    vi.advanceTimersByTime(SWARM_IDLE_POLL_MS);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.signal.aborted).toBe(false);

    poller.stop();
    expect(poller.isRunning()).toBe(false);
    expect(calls[1]?.signal.aborted).toBe(true);

    // Late resolution after abort must be ignored.
    calls[1]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:10.000Z",
      boards: [makeBoard("stale-after-pause")],
    });
    await Promise.resolve();
    expect(delivered).toHaveLength(1);

    // While paused, no interval ticks should fire.
    vi.advanceTimersByTime(SWARM_IDLE_POLL_MS * 3);
    expect(calls).toHaveLength(2);

    // Resuming with sheet open triggers an immediate refresh and switches to the 4s cadence.
    poller.start({ connection, connectionKey: "k1", sheetOpen: true });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.activeOnly).toBe(false);
    expect(calls[2]?.limit).toBe(12);

    calls[2]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:40.000Z",
      boards: [makeBoard("resumed")],
    });
    await Promise.resolve();
    expect(delivered).toHaveLength(2);
    expect(delivered[1]?.boards[0]?.swarmId).toBe("resumed");

    vi.advanceTimersByTime(SWARM_OPEN_POLL_MS);
    expect(calls).toHaveLength(4);

    // Manual refresh aborts overlapping in-flight request and ignores stale response.
    const manualPromise = poller.refresh();
    expect(calls).toHaveLength(5);
    expect(calls[3]?.signal.aborted).toBe(true);

    calls[4]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:45.000Z",
      boards: [makeBoard("manual")],
    });
    await manualPromise;
    calls[3]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:44.000Z",
      boards: [makeBoard("out-of-order")],
    });
    await Promise.resolve();
    expect(delivered).toHaveLength(3);
    expect(delivered[2]?.boards[0]?.swarmId).toBe("manual");

    poller.dispose();
    poller.start({ connection, connectionKey: "k1", sheetOpen: true });
    expect(poller.isRunning()).toBe(false);
    expect(calls).toHaveLength(5);
  });
});
