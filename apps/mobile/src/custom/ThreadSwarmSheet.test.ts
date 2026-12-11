import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: () => null,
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
vi.mock("../features/layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../features/threads/ThreadSubagentsBar", () => ({
  ThreadSubagentRowCard: () => null,
}));
vi.mock("../lib/useTabScreenActive", () => ({
  useTabScreenActive: () => true,
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "default",
    themeAppearance: "dark",
    themeVariables: {},
  }),
}));
vi.mock("../state/entities", () => ({
  useEnvironmentServerConfig: () => null,
  useThreadShell: () => null,
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));

import type { CustomServerConnection } from "./customHttp";
import {
  fetchMobileSubagentStatuses,
  filterSubagentsForThread,
  isBoostSubagentEntry,
  selectRelevantSwarmBoardForReview,
  type FetchMobileSwarmBoardsResult,
  type MobileSubagentStatusEntry,
  type MobileSwarmBoardSummary,
} from "./threadSwarm";
import {
  SWARM_BOARDS_QUERY_LIMIT,
  SWARM_BOARDS_QUERY_TAIL,
  SWARM_OPEN_POLL_MS,
  createThreadSwarmPoller,
  formatSwarmProviderInstanceLabel,
  resolveThreadSwarmPillSummary,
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
  });

  it("stops polling, aborts in-flight requests on pause, and triggers a smooth refresh on resume", async () => {
    vi.useFakeTimers();
    const calls: Array<{
      readonly activeOnly: boolean;
      readonly limit: number;
      readonly boardTail: number;
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<typeof createDeferred<FetchMobileSwarmBoardsResult>>;
    }> = [];
    const delivered: Array<{
      readonly connectionKey: string;
      readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
    }> = [];

    const poller = createThreadSwarmPoller({
      fetchBoards: ({ activeOnly, limit, boardTail, signal }) => {
        const deferred = createDeferred<FetchMobileSwarmBoardsResult>();
        calls.push({ activeOnly, limit, boardTail, signal, deferred });
        return deferred.promise;
      },
      onBoards: (payload) => delivered.push(payload),
    });

    const connection = makeConnection("https://host.local");
    poller.start({ connection, connectionKey: "k1", sheetOpen: false });
    expect(poller.isRunning()).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.activeOnly).toBe(false);
    expect(calls[0]?.limit).toBe(SWARM_BOARDS_QUERY_LIMIT);
    expect(calls[0]?.boardTail).toBe(SWARM_BOARDS_QUERY_TAIL);

    calls[0]!.deferred.resolve({
      ok: true,
      scannedAt: "2026-11-30T00:00:00.000Z",
      boards: [makeBoard("s1")],
    });
    await Promise.resolve();
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.boards[0]?.swarmId).toBe("s1");

    vi.advanceTimersByTime(SWARM_OPEN_POLL_MS * 3);
    expect(calls).toHaveLength(1);

    poller.start({ connection, connectionKey: "k1", sheetOpen: true });
    expect(poller.isRunning()).toBe(true);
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
    vi.advanceTimersByTime(SWARM_OPEN_POLL_MS * 3);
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

  it("retains a read-only review board after Swarm completes and supports /boost nested subagents", () => {
    const completedBoard: MobileSwarmBoardSummary = {
      ...makeBoard("s-done"),
      conversationId: "thread-main",
      status: "completed",
      counts: {
        ...makeBoard("s-done").counts,
        activeMembers: 0,
        runningMembers: 0,
        killedMembers: 1,
        activeWorkers: 0,
        runningWorkers: 0,
      },
    };
    expect(selectRelevantSwarmBoardForReview([completedBoard], "thread-main")?.swarmId).toBe(
      "s-done",
    );
    expect(selectRelevantSwarmBoardForReview([completedBoard], "other-thread")).toBeNull();

    const completedPill = resolveThreadSwarmPillSummary({
      relevantBoard: completedBoard,
      threadSubagents: [],
    });
    expect(completedPill).toMatchObject({
      visible: true,
      live: false,
      label: "Swarm · Completed",
    });

    const subagents: MobileSubagentStatusEntry[] = [
      {
        subagentId: "sub-1",
        parentThreadId: "thread-main",
        childThreadId: "thread-child-1",
        origin: "boost",
        status: "running",
        title: "深度架构排查",
        role: "research",
        providerInstanceId: "codex",
        startedAt: "2026-12-01T10:00:00.000Z",
        completedAt: null,
        updatedAt: "2026-12-01T10:01:00.000Z",
        depth: 1,
        parentSubagentId: null,
      },
      {
        subagentId: "sub-2",
        parentThreadId: "thread-child-1",
        childThreadId: "thread-grandchild-1",
        origin: "boost",
        status: "completed",
        title: "叶子核验",
        role: "test",
        providerInstanceId: "codex",
        startedAt: "2026-12-01T10:00:10.000Z",
        completedAt: "2026-12-01T10:00:50.000Z",
        updatedAt: "2026-12-01T10:00:50.000Z",
        depth: 1,
        parentSubagentId: "sub-1",
      },
    ];
    const nested = filterSubagentsForThread(subagents, "thread-main");
    expect(nested.map((entry) => ({ id: entry.subagentId, depth: entry.depth }))).toEqual([
      { id: "sub-1", depth: 1 },
      { id: "sub-2", depth: 2 },
    ]);

    const boostPill = resolveThreadSwarmPillSummary({
      relevantBoard: null,
      threadSubagents: nested,
    });
    expect(boostPill).toMatchObject({
      visible: true,
      live: true,
      label: "Boost · 1",
      runningCount: 1,
    });

    const sharedRowsPill = resolveThreadSwarmPillSummary({
      relevantBoard: null,
      threadSubagents: [],
      subagentRows: [
        { isActive: true, origin: "app_owned" },
        { isActive: false, origin: "provider_native" },
      ],
    });
    expect(sharedRowsPill).toMatchObject({
      visible: true,
      live: true,
      label: "Collaboration · 1",
      runningCount: 1,
    });
  });

  it("formats raw provider instance identifiers into readable display names", () => {
    expect(formatSwarmProviderInstanceLabel("claudeAgent:work")).toBe("Claude · Work");
    expect(formatSwarmProviderInstanceLabel("acpRegistry_devin")).toBe("Devin");
    expect(
      formatSwarmProviderInstanceLabel("claudeAgent:work", [
        {
          instanceId: "claudeAgent:work" as never,
          driver: "claudeAgent" as never,
          displayName: "Work Claude",
        },
      ]),
    ).toBe("Work Claude");
  });

  it("queries /api/custom/subagent-statuses with rootThreadId, recognizes Boost markers, preserves L2/L3 nested subagents, and stops Swarm polling on 401", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          scannedAt: "2026-12-01T10:02:00.000Z",
          subagents: [
            {
              subagentId: "sub-l1",
              parentThreadId: "root-boost",
              childThreadId: "thread-l1",
              origin: "orchestrator",
              status: "completed",
              title: "Boost Planner",
              role: "planner",
              providerInstanceId: "codex",
              startedAt: "2026-12-01T10:00:00.000Z",
              completedAt: "2026-12-01T10:01:00.000Z",
              updatedAt: "2026-12-01T10:01:00.000Z",
              depth: 1,
              parentSubagentId: null,
            },
            {
              subagentId: "sub-l2",
              parentThreadId: "thread-l1",
              childThreadId: "thread-l2",
              origin: "orchestrator",
              status: "running",
              title: "Implementation Worker",
              role: "implementation",
              providerInstanceId: "codex",
              startedAt: "2026-12-01T10:01:05.000Z",
              completedAt: null,
              updatedAt: "2026-12-01T10:01:30.000Z",
              depth: 2,
              parentSubagentId: "sub-l1",
            },
            {
              subagentId: "sub-l3",
              parentThreadId: "thread-l2",
              childThreadId: "thread-l3",
              origin: "orchestrator",
              status: "running",
              title: "Leaf Verifier",
              role: "test",
              providerInstanceId: "codex",
              startedAt: "2026-12-01T10:01:10.000Z",
              completedAt: null,
              updatedAt: "2026-12-01T10:01:45.000Z",
              depth: 3,
              parentSubagentId: "sub-l2",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await fetchMobileSubagentStatuses({
      connection: makeConnection("https://host.local"),
      rootThreadId: "root-boost",
      limit: 120,
      fetchImpl: fetchMock,
    });
    expect(requestedUrls[0]).toContain("rootThreadId=root-boost");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const filtered = filterSubagentsForThread(result.subagents, "root-boost", {
      scopedToRoot: true,
    });
    expect(
      filtered.map((entry) => ({
        id: entry.subagentId,
        depth: entry.depth,
        boost: isBoostSubagentEntry(entry),
      })),
    ).toEqual([
      { id: "sub-l1", depth: 1, boost: true },
      { id: "sub-l2", depth: 2, boost: true },
      { id: "sub-l3", depth: 3, boost: true },
    ]);

    // Bridges L2 subagents whose L1 parent only lives in sharedSubagentRows (lineage thread).
    const bridged = filterSubagentsForThread(
      [
        {
          subagentId: "sub-deep",
          parentThreadId: "lineage-mid",
          childThreadId: "leaf-thread",
          origin: "app_owned",
          status: "running",
          title: "Deep Worker",
          role: null,
          providerInstanceId: "codex",
          startedAt: null,
          completedAt: null,
          updatedAt: "2026-12-01T10:02:00.000Z",
          depth: 1,
          parentSubagentId: null,
        },
      ],
      "root-lineage",
      {
        extraRootThreadIds: ["lineage-mid"],
        scopedToRoot: true,
        parentBoostByThreadId: new Map([["lineage-mid", true]]),
      },
    );
    expect(bridged).toHaveLength(1);
    expect(bridged[0]).toMatchObject({ subagentId: "sub-deep", depth: 2, isBoost: true });

    // Recognizes Boost from sharedSubagentRows title even when origin is app_owned.
    const boostFromSharedRow = resolveThreadSwarmPillSummary({
      relevantBoard: null,
      threadSubagents: [],
      subagentRows: [{ isActive: true, origin: "app_owned", title: "/boost Planner" }],
    });
    expect(boostFromSharedRow).toMatchObject({ visible: true, live: true, label: "Boost · 1" });

    // Stops polling immediately on 401 unauthorized.
    vi.useFakeTimers();
    const fetchBoards = vi.fn(async () => ({
      ok: false as const,
      status: 401,
      error: "Unauthorized",
    }));
    const poller = createThreadSwarmPoller({ fetchBoards, onBoards: vi.fn() });
    poller.start({
      connection: makeConnection("https://host.local"),
      connectionKey: "k-401",
      sheetOpen: true,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(poller.isRunning()).toBe(false);
    vi.advanceTimersByTime(SWARM_OPEN_POLL_MS * 5);
    expect(fetchBoards).toHaveBeenCalledTimes(1);
    poller.dispose();
  });
});
