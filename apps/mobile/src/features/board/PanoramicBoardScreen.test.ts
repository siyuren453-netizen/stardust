import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@legendapp/list/react-native", () => ({
  LegendList: () => null,
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Modal: () => null,
  Platform: { OS: "ios" },
  Pressable: () => null,
  ScrollView: () => null,
  Text: () => null,
  View: () => null,
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: () => null },
  FadeIn: {
    duration: () => ({
      reduceMotion: () => undefined,
    }),
  },
  ReduceMotion: { System: "system" },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: () => null,
  AppTextInput: () => null,
}));
vi.mock("../../components/ui/GlimmerLampDot", () => ({
  GlimmerLampDot: () => null,
}));
vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: () => null,
}));
vi.mock("../../components/ui/Toolbar", () => ({
  Toolbar: Object.assign(() => null, {
    Button: () => null,
  }),
}));
vi.mock("../../components/ui/useBarInset", () => ({
  useBarOverlap: () => 0,
  useContentBottomInset: () => 0,
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { retryNow: {} },
}));
vi.mock("../../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../../lib/cn", () => ({
  cn: (...values: ReadonlyArray<string | false | null | undefined>) =>
    values.filter(Boolean).join(" "),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: () => null,
}));
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: () => null,
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: vi.fn(),
    refresh: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [],
  useThreadShells: () => [],
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../../state/shell", () => ({
  environmentShell: {
    stateAtom: vi.fn(),
    stateValueAtom: vi.fn(),
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(async () => ({ _tag: "Success" })),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeId: "rainy-window", themeAppearance: "dark" }),
}));
vi.mock("../threads/RainyWindowBackground", () => ({
  RainyWindowBackground: () => null,
}));
vi.mock("../threads/use-visible-second-clock", () => ({
  useVisibleSecondClock: () => Date.parse("2026-11-30T10:00:00.000Z"),
}));

import type { CustomServerConnection } from "../../custom/customHttp";
import {
  buildPanoramicBoard,
  type BoardChildItem,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { getGlimmerDepthTokens, getGlimmerLargeTitleStyle } from "../../lib/glimmerDepthSurface";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  TASK_REFRESH_TIMEOUT_MS,
  createSwarmSnapshotController,
  createTaskBoardRefreshController,
  formatBoardChildSourceLabel,
  formatBoardTreeSummary,
  hasTaskShellRefreshSettled,
  resolveBoardItemRunningStartedAt,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardTallyItems,
  selectTaskRefreshEnvironmentIds,
  selectVisibleStatusBuckets,
  shouldShowProjectFilterRow,
  shouldShowSearchInput,
  type SwarmSnapshotFetchResult,
  type TaskShellObservation,
} from "./PanoramicBoardScreen";

function makeSwarmBoard(swarmId: string): BoardSwarmSummary {
  return {
    swarmId,
    conversationId: `conv-${swarmId}`,
    title: `协作 ${swarmId}`,
    status: "active",
    updatedAt: "2026-11-30T00:00:00.000Z",
    updatedAtMs: Date.parse("2026-11-30T00:00:00.000Z"),
    goalTitle: null,
    goalLine: null,
    members: [],
    latestMessage: null,
    recentMessages: [],
    runningMembers: 1,
    waitingMembers: 0,
    activeMembers: 1,
    totalMembers: 1,
    totalWorkers: 1,
    activeWorkers: 1,
    runningWorkers: 1,
    killedMembers: 0,
    stoppedMembers: 0,
    messageCount: 0,
  };
}

function makeConnection(url: string): CustomServerConnection {
  return {
    httpBaseUrl: url,
    bearerToken: "token",
    authorizationHeader: "Bearer token",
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

describe("PanoramicBoardScreen Fable 5.2 Teal Glimmer helpers and controllers", () => {
  it("eliminates all continuous looping animations and card boxes while enforcing Teal Glimmer tokens", () => {
    const source = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./PanoramicBoardScreen.tsx"),
      "utf8",
    );

    // Zero continuous looping animations (static GlimmerLampDot + 1s text-only timer).
    expect(source).not.toContain("withRepeat");
    expect(source).not.toContain("Animated.loop");
    expect(source).not.toContain("useAnimatedValue");

    // Zero card boxes around KPI tally or task rows.
    expect(source).not.toContain("getGlimmerDepthCardStyle");

    // Required Teal Glimmer primitives and layout tokens.
    expect(source).toContain("GlimmerHeaderTitle");
    expect(source).toContain("GlimmerLampDot");
    expect(source).toContain("getGlimmerLargeTitleStyle");
    expect(source).toContain("GLIMMER_TABULAR_NUM_STYLE");
    expect(source).toContain("formatGlimmerClockDuration");
    expect(source).toContain("tokens.seg");
    expect(source).toContain("tokens.segOn");
    expect(source).toContain("tokens.sheet");
    expect(source).toContain("tokens.line");
    expect(source).toContain("tokens.t4");
  });

  it("resolves cardless Teal Glimmer board surfaces in both dark and light modes", () => {
    for (const appearance of ["dark", "light"] as const) {
      const surface = resolveBoardSurface(appearance, true);
      const tokens = getGlimmerDepthTokens(appearance);
      expect(surface.tokens).toEqual(tokens);
      expect(surface.largeTitleStyle).toEqual(getGlimmerLargeTitleStyle(appearance));
      expect(surface.segmentedTrackStyle.backgroundColor).toBe(tokens.seg);
      expect(surface.segmentedSelectedStyle.backgroundColor).toBe(tokens.segOn);
      expect(surface.sheetStyle.backgroundColor).toBe(tokens.sheet);
      expect(surface.sheetStyle.borderWidth).toBeUndefined();
    }
  });

  it("hides zero-count secondary status buckets unless selected and gates search/project rows", () => {
    const counts = { total: 4, running: 3, needsYou: 0, error: 1, done: 0 };
    expect(selectVisibleStatusBuckets(counts, "all").map((item) => item.bucket)).toEqual([
      "all",
      "running",
      "error",
    ]);
    expect(selectVisibleStatusBuckets(counts, "done").map((item) => item.bucket)).toEqual([
      "all",
      "running",
      "error",
      "done",
    ]);
    expect(
      selectVisibleStatusBuckets(
        { total: 0, running: 0, needsYou: 0, error: 0, done: 0 },
        "all",
      ).map((item) => item.bucket),
    ).toEqual(["all", "running"]);

    expect(shouldShowProjectFilterRow(0, null)).toBe(false);
    expect(shouldShowProjectFilterRow(1, null)).toBe(false);
    expect(shouldShowProjectFilterRow(1, "proj-1")).toBe(true);
    expect(shouldShowProjectFilterRow(2, null)).toBe(true);

    expect(shouldShowSearchInput(false, "")).toBe(false);
    expect(shouldShowSearchInput(true, "")).toBe(true);
    expect(shouldShowSearchInput(false, "codex")).toBe(true);
  });

  it("renders 3 borderless tally columns by default, expands to 4 with errors, and conserves total counts", () => {
    const healthyCounts = { total: 9, running: 2, needsYou: 1, error: 0, done: 6 };
    const healthyColumns = selectBoardTallyItems(healthyCounts, "all");
    expect(healthyColumns).toEqual([
      { bucket: "running", label: "运行中", count: 2, tone: "live" },
      { bucket: "needs_you", label: "待确认", count: 1, tone: "warn" },
      { bucket: "done", label: "已完成", count: 6, tone: "done" },
    ]);
    expect(healthyColumns.reduce((sum, item) => sum + item.count, 0)).toBe(healthyCounts.total);

    const errorCounts = { total: 11, running: 3, needsYou: 2, error: 1, done: 5 };
    const errorColumns = selectBoardTallyItems(errorCounts, "all");
    expect(errorColumns).toEqual([
      { bucket: "running", label: "运行中", count: 3, tone: "live" },
      { bucket: "needs_you", label: "待确认", count: 2, tone: "warn" },
      { bucket: "error", label: "异常", count: 1, tone: "error" },
      { bucket: "done", label: "已完成", count: 5, tone: "done" },
    ]);
    expect(errorColumns.reduce((sum, item) => sum + item.count, 0)).toBe(errorCounts.total);

    // Keeps the error tally column visible while filtered on error even after error count clears to 0.
    expect(selectBoardTallyItems(healthyCounts, "error").map((item) => item.bucket)).toEqual([
      "running",
      "needs_you",
      "error",
      "done",
    ]);

    const emptyCounts = { total: 0, running: 0, needsYou: 0, error: 0, done: 0 };
    expect(selectBoardTallyItems(emptyCounts, "all").map((item) => item.bucket)).toEqual([
      "running",
      "needs_you",
      "done",
    ]);
  });

  it("formats delegation tree summaries, child short source names, and running timer start timestamps", () => {
    const envId = EnvironmentId.make("env-1");
    const projectId = ProjectId.make("proj-surge");
    const rootId = ThreadId.make("root-1");
    const childRunningId = ThreadId.make("child-run");
    const childDoneId = ThreadId.make("child-done");
    const soloId = ThreadId.make("solo-1");

    const rootThread = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: rootId,
      title: "Surge Verge 魔改开发",
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as never,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T09:00:00.000Z",
      },
    });
    const childRunning = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: childRunningId,
      title: "Surge Verge 适配审查员",
      lineage: {
        parentThreadId: rootId,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
      } as never,
      runtime: {
        status: "running",
        activeRunId: null,
        activityStartedAt: "2026-11-30T09:51:48.000Z",
        providerInstanceId: "claudeAgent" as never,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T09:52:00.000Z",
      },
    });
    const childDone = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: childDoneId,
      title: "Surge Verge 前端视觉改造",
      settledOverride: "settled",
      lineage: {
        parentThreadId: rootId,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
      } as never,
      modelSelection: {
        ...rootThread.modelSelection,
        model: "google/gemini-pro-orchestrator-neon",
      },
    });
    const soloThread = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: soloId,
      title: "Claude 守卫全量重构",
      hasPendingApprovals: true,
    });

    const board = buildPanoramicBoard({
      threads: [rootThread, childRunning, childDone, soloThread],
      projects: [{ environmentId: envId, id: projectId, title: "Surge Verge" }],
      range: "all",
      bucket: "all",
      now: Date.parse("2026-11-30T10:00:00.000Z"),
    });

    const rootItem = board.items.find((entry) => entry.thread.id === rootId)!;
    const soloItem = board.items.find((entry) => entry.thread.id === soloId)!;

    expect(formatBoardTreeSummary(rootItem)).toBe("Surge Verge，2 个子任务，1 个在跑");
    expect(formatBoardTreeSummary(soloItem)).toBe("Surge Verge，没有子任务");

    // Root is idle while its child runs -> timer start falls back to running child's activity start.
    expect(resolveThreadRunningStartedAt(childRunning)).toBe("2026-11-30T09:51:48.000Z");
    expect(resolveBoardItemRunningStartedAt(rootItem)).toBe("2026-11-30T09:51:48.000Z");
    expect(resolveBoardItemRunningStartedAt(soloItem)).toBeNull();

    const doneChildItem = rootItem.childItems.find((child) => child.thread.id === childDoneId)!;
    const runningChildItem = rootItem.childItems.find(
      (child) => child.thread.id === childRunningId,
    )!;
    expect(formatBoardChildSourceLabel(doneChildItem)).toBe("Gemini");
    expect(formatBoardChildSourceLabel(runningChildItem)).toBe("Claude");

    const codexChild: BoardChildItem = {
      ...doneChildItem,
      modelLabel: "gpt-5.4-codex",
      thread: {
        ...doneChildItem.thread,
        runtime: null,
        providerInstanceId: "codex" as never,
      },
    };
    expect(formatBoardChildSourceLabel(codexChild)).toBe("Codex");

    const fallbackChild: BoardChildItem = {
      ...doneChildItem,
      relation: "delegated",
      modelLabel: null,
      thread: {
        ...doneChildItem.thread,
        runtime: null,
        providerInstanceId: "custom-local" as never,
      },
    };
    expect(formatBoardChildSourceLabel(fallbackChild)).toBe("交办任务");
  });

  it("selects only enabled and supported environments for task refresh", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const envC = EnvironmentId.make("env-c");

    expect(
      selectTaskRefreshEnvironmentIds([
        { environmentId: envA, entry: { enabled: true } },
        { environmentId: envB, entry: { enabled: false } },
        { environmentId: envC, entry: { enabled: true, unsupportedReason: "outdated" } },
      ]),
    ).toEqual([envA]);
  });

  it("evaluates shell refresh settlement across live generation, fallback, and error states", () => {
    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: false,
        current: { status: "live", generation: 2, hasError: false },
      }),
    ).toBe(false);
    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: false,
        current: { status: "live", generation: 3, hasError: false },
      }),
    ).toBe(true);
    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: true,
        current: { status: "cached", generation: 2, hasError: false },
      }),
    ).toBe(true);
    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: true,
        current: { status: "synchronizing", generation: 2, hasError: false },
      }),
    ).toBe(false);
    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: false,
        current: { status: "cached", generation: 2, hasError: true },
      }),
    ).toBe(true);
  });

  it("completes task refresh once enabled environments finish syncing and unsubscribes cleanly", async () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const states = new Map<EnvironmentId, TaskShellObservation>([
      [envA, { status: "live", generation: 1, hasError: false }],
      [envB, { status: "cached", generation: 0, hasError: false }],
    ]);
    const listeners = new Map<EnvironmentId, Set<(obs: TaskShellObservation) => void>>();
    const refreshed: EnvironmentId[] = [];
    const refreshingChanges: boolean[] = [];
    const timestamps: number[] = [];
    let clock = 1_000;

    const emit = (envId: EnvironmentId, next: TaskShellObservation) => {
      states.set(envId, next);
      for (const listener of listeners.get(envId) ?? []) {
        listener(next);
      }
    };

    const retryA = createDeferred<void>();
    const retryB = createDeferred<void>();

    const controller = createTaskBoardRefreshController({
      readShell: (envId) => states.get(envId)!,
      refreshShell: (envId) => {
        refreshed.push(envId);
      },
      subscribeShell: (envId, listener) => {
        let bucket = listeners.get(envId);
        if (!bucket) {
          bucket = new Set();
          listeners.set(envId, bucket);
        }
        bucket.add(listener);
        return () => {
          bucket.delete(listener);
        };
      },
      onRefreshingChange: (value) => refreshingChanges.push(value),
      onTimestamp: (ms) => timestamps.push(ms),
      now: () => {
        clock += 50;
        return clock;
      },
    });

    controller.start({
      environmentIds: [envA, envB, envA],
      retryEnvironment: (envId) => (envId === envA ? retryA.promise : retryB.promise),
    });

    expect(refreshed).toEqual([envA, envB]);
    expect(refreshingChanges).toEqual([true]);

    // envA advances to a new live generation; envB enters synchronizing and drops back to cached.
    emit(envA, { status: "synchronizing", generation: 1, hasError: false });
    emit(envA, { status: "live", generation: 2, hasError: false });
    emit(envB, { status: "synchronizing", generation: 0, hasError: false });
    emit(envB, { status: "cached", generation: 0, hasError: false });

    // Still waits for retryEnvironment promises to settle.
    expect(refreshingChanges).toEqual([true]);

    retryA.resolve();
    retryB.reject(new Error("offline"));
    await Promise.resolve();
    await Promise.resolve();

    expect(refreshingChanges).toEqual([true, false]);
    expect(timestamps).toHaveLength(2);
    expect(listeners.get(envA)?.size).toBe(0);
    expect(listeners.get(envB)?.size).toBe(0);
  });

  it("clears task refresh spinner immediately when no enabled environments exist or on timeout", async () => {
    vi.useFakeTimers();
    const envA = EnvironmentId.make("env-a");
    const refreshingChanges: boolean[] = [];
    const unsubscribed = vi.fn();

    const controller = createTaskBoardRefreshController({
      readShell: () => ({ status: "synchronizing", generation: 1, hasError: false }),
      refreshShell: vi.fn(),
      subscribeShell: () => unsubscribed,
      onRefreshingChange: (value) => refreshingChanges.push(value),
      onTimestamp: vi.fn(),
    });

    controller.start({
      environmentIds: [],
      retryEnvironment: async () => undefined,
    });
    expect(refreshingChanges).toEqual([false]);

    controller.start({
      environmentIds: [envA],
      retryEnvironment: async () => undefined,
    });
    expect(refreshingChanges).toEqual([false, true]);

    await vi.advanceTimersByTimeAsync(TASK_REFRESH_TIMEOUT_MS);
    expect(refreshingChanges).toEqual([false, true, false]);
    expect(unsubscribed).toHaveBeenCalledTimes(1);
  });

  it("aborts stale Swarm requests and ignores out-of-order responses across env switches and disposal", async () => {
    const requests: Array<{
      readonly url: string;
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<typeof createDeferred<SwarmSnapshotFetchResult>>;
    }> = [];
    const loadingStarts: string[] = [];
    const loadingCancels = vi.fn();
    const results: Array<{
      readonly connectionKey: string;
      readonly result: SwarmSnapshotFetchResult;
    }> = [];

    const controller = createSwarmSnapshotController({
      fetchSnapshot: ({ connection, signal }) => {
        const deferred = createDeferred<SwarmSnapshotFetchResult>();
        requests.push({ url: connection.httpBaseUrl, signal, deferred });
        return deferred.promise;
      },
      onLoadingStart: (key) => loadingStarts.push(key),
      onLoadingCancel: loadingCancels,
      onResult: ({ connectionKey, result }) => results.push({ connectionKey, result }),
      now: () => 5_000,
    });

    // Manual refresh with no connection clears loading without sending a request.
    await controller.load({ connection: null, connectionKey: null, manual: true });
    expect(loadingCancels).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);

    // Start request 1 on env-1 (manual), then switch to env-2 and start request 2.
    const load1 = controller.load({
      connection: makeConnection("https://env-1.local"),
      connectionKey: "env-1:https://env-1.local",
      manual: true,
    });
    expect(loadingStarts).toEqual(["env-1:https://env-1.local"]);
    expect(requests[0]?.signal.aborted).toBe(false);

    const load2 = controller.load({
      connection: makeConnection("https://env-2.local"),
      connectionKey: "env-2:https://env-2.local",
      manual: false,
    });
    expect(requests[0]?.signal.aborted).toBe(true);
    expect(requests[1]?.signal.aborted).toBe(false);

    // Request 2 completes first with env-2 data.
    requests[1]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("swarm-env-2")] });
    await load2;

    // Request 1 resolves late (simulating a transport that ignores AbortSignal) -> must be ignored.
    requests[0]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("swarm-env-1-stale")] });
    await load1;

    expect(results).toHaveLength(1);
    expect(results[0]?.connectionKey).toBe("env-2:https://env-2.local");
    expect(results[0]?.result.ok && results[0].result.boards[0]?.swarmId).toBe("swarm-env-2");

    // Start request 3 then dispose (unmount) before it settles -> aborted and ignored.
    const load3 = controller.load({
      connection: makeConnection("https://env-2.local"),
      connectionKey: "env-2:https://env-2.local",
      manual: true,
    });
    expect(requests[2]?.signal.aborted).toBe(false);
    controller.dispose();
    expect(requests[2]?.signal.aborted).toBe(true);

    requests[2]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("after-unmount")] });
    await load3;
    expect(results).toHaveLength(1);
  });

  it("clears Swarm loading on cancel and falls back cleanly if fetch rejects", async () => {
    const loadingCancels = vi.fn();
    const results: SwarmSnapshotFetchResult[] = [];
    const deferred = createDeferred<SwarmSnapshotFetchResult>();
    const capturedSignals: AbortSignal[] = [];

    const controller = createSwarmSnapshotController({
      fetchSnapshot: ({ signal }) => {
        capturedSignals.push(signal);
        return deferred.promise;
      },
      onLoadingStart: vi.fn(),
      onLoadingCancel: loadingCancels,
      onResult: ({ result }) => results.push(result),
    });

    const loadA = controller.load({
      connection: makeConnection("https://env-1.local"),
      connectionKey: "env-1:https://env-1.local",
      manual: true,
    });
    controller.cancel({ clearLoading: true });
    expect(capturedSignals[0]?.aborted).toBe(true);
    expect(loadingCancels).toHaveBeenCalledTimes(1);
    deferred.reject(new Error("aborted"));
    await loadA;
    expect(results).toHaveLength(0);

    const controller2 = createSwarmSnapshotController({
      fetchSnapshot: () => Promise.reject(new Error("network down")),
      onLoadingStart: vi.fn(),
      onLoadingCancel: vi.fn(),
      onResult: ({ result }) => results.push(result),
    });
    await controller2.load({
      connection: makeConnection("https://env-1.local"),
      connectionKey: "env-1:https://env-1.local",
      manual: true,
    });
    expect(results).toEqual([{ ok: false, error: "无法连接协作服务" }]);
  });
});
