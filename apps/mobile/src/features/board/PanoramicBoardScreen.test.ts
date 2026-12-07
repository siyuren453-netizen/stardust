import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => [],
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: () => null,
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ dispatch: vi.fn(), navigate: vi.fn() }),
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Platform: { OS: "ios" },
  Pressable: () => null,
  ScrollView: () => null,
  StyleSheet: { hairlineWidth: 0.5, absoluteFill: {} },
  Text: () => null,
  View: () => null,
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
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
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("../../components/ui/GlimmerHeaderTitle", () => ({
  GlimmerHeaderTitle: () => null,
}));
vi.mock("../../components/ui/GlimmerLampDot", () => ({
  GlimmerLampDot: () => null,
}));
vi.mock("../../components/ui/RunningStatusRing", () => ({
  RunningStatusRing: () => null,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: { readonly children?: unknown }) => children ?? null,
}));
vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: () => null,
}));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: () => null,
}));
vi.mock("../../components/ui/useBarInset", () => ({
  useContentBottomInset: () => 0,
}));
vi.mock("../../custom/threadSwarm", () => ({
  fetchMobileSubagentStatuses: vi.fn(async () => ({
    ok: true,
    scannedAt: "",
    subagents: [],
  })),
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { retryNow: {} },
}));
vi.mock("../../custom/ActiveWaitsBanner", () => ({
  ActiveWaitsBanner: () => null,
}));
vi.mock("../../custom/BuildProgressBanner", () => ({
  BuildProgressBanner: () => null,
}));
vi.mock("../../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-11-30T10:00:00.000Z"),
}));
vi.mock("../../lib/cn", () => ({
  cn: (...values: ReadonlyArray<string | false | null | undefined>) =>
    values.filter(Boolean).join(" "),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: () => null,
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
  useServerConfigs: () => new Map(),
  useThreadShells: () => [],
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ isReady: true, environments: [], presentationById: new Map() }),
}));
vi.mock("../../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: vi.fn() },
  readEnvironmentScope: () => true,
}));
vi.mock("../../state/shell", () => ({
  environmentShell: {
    stateAtom: vi.fn(),
    stateValueAtom: vi.fn(),
  },
  shellCachesReadAtom: {},
}));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { interruptTurn: {} },
  threadFamilies: {
    mount: vi.fn(() => () => {}),
    refresh: vi.fn(),
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(async () => ({ _tag: "Success" })),
}));
vi.mock("../home/thread-swipe-actions", () => ({
  SwipeableScrollGateProvider: ({ children }: { readonly children?: unknown }) => children ?? null,
  ThreadSwipeable: () => null,
  useSwipeableScrollGate: () => ({ swipeEnabled: true, scrollGateHandlers: {} }),
}));
vi.mock("../home/useThreadListActions", () => ({
  useThreadListActions: () => ({
    archiveThread: vi.fn(async () => true),
    confirmDeleteThread: vi.fn(),
    settleThread: vi.fn(async () => true),
    unsettleThread: vi.fn(async () => true),
    pinThread: vi.fn(async () => true),
    unpinThread: vi.fn(async () => true),
    snoozeThread: vi.fn(async () => true),
    unsnoozeThread: vi.fn(async () => true),
    renameThread: vi.fn(),
  }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "rainy-window",
    themeAppearance: "dark",
    themeVariables: {},
  }),
}));
vi.mock("../settings/settings-navigation", () => ({
  openSettings: vi.fn(),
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
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { makeThreadShellFixture } from "../../test-fixtures";
import { resolveSwarmMemberToneColors } from "./BoardSwarmDetailSheet";
import { resolveBoardThreadProviderVisual } from "./BoardTaskCard";
import {
  BOARD_HOST_FAILURE_BACKOFF_BASE_MS,
  createMultiHostSubagentController,
  resolveBoardTreeProjectHeaderLabel,
  selectBoardFamilyMountRoots,
  selectMultiHostSwarmState,
  type BoardSwarmHostSnapshot,
} from "./boardHelpers";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TASK_REFRESH_TIMEOUT_MS,
  createMultiHostSwarmController,
  createTaskBoardRefreshController,
  describeActiveBoardFilters,
  formatBoardChildSourceLabel,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  hasTaskShellRefreshSettled,
  resolveBoardBottomPadding,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardKpiTileColors,
  resolveBoardScreenState,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardKpiTiles,
  selectTaskRefreshEnvironmentIds,
  shouldShowProjectFilterRow,
  splitSearchHighlightSegments,
  type BoardSwarmHostTarget,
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
    tasks: [],
    threads: [],
    members: [],
    messages: [],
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

function makeHostTarget(id: string, label: string, url: string): BoardSwarmHostTarget {
  return {
    environmentId: id,
    environmentLabel: label,
    connection: makeConnection(url),
    connectionKey: `${id}:${url}`,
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

function setupSwarmHosts() {
  const hostA = makeHostTarget("env-a", "Mac Studio", "https://mac.local");
  const hostB = makeHostTarget("env-b", "Win Desk", "https://win.local");
  const calls: Array<{
    readonly url: string;
    readonly boardTail: number;
    readonly signal: AbortSignal;
    readonly deferred: ReturnType<typeof createDeferred<SwarmSnapshotFetchResult>>;
  }> = [];
  let snapshots: ReadonlyMap<string, BoardSwarmHostSnapshot> = new Map();
  const onChange = vi.fn((value: typeof snapshots) => {
    snapshots = value;
  });
  const controller = createMultiHostSwarmController({
    fetchSnapshot: ({ connection, boardTail, signal }) => {
      const deferred = createDeferred<SwarmSnapshotFetchResult>();
      calls.push({ url: connection.httpBaseUrl, boardTail, signal, deferred });
      return deferred.promise;
    },
    onChange,
  });
  async function succeed(index: number, ...ids: string[]) {
    const { deferred } = calls[index]!;
    deferred.resolve({ ok: true, boards: ids.map(makeSwarmBoard) });
    await deferred.promise;
  }
  return {
    hostA,
    hostB,
    calls,
    controller,
    onChange,
    succeed,
    state: (targets = [hostA, hostB]) => selectMultiHostSwarmState(targets, snapshots),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PanoramicBoardScreen Scheme A Apple Cobalt B command console", () => {
  it("enforces Scheme A card architecture, native AppBar/Sheet shell, WCAG AA tokens, and zero looping animations", () => {
    const screenSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./PanoramicBoardScreen.tsx"),
      "utf8",
    );
    const cardSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./BoardTaskCard.tsx"),
      "utf8",
    );
    const helpersSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./boardHelpers.ts"),
      "utf8",
    );
    const androidBarSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "../../components/ui/WorkspaceAppBar.android.tsx"),
      "utf8",
    );
    const listSources = ["BoardTaskLists.tsx", "BoardCollaborationList.tsx"].map((file) =>
      NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, file), "utf8"),
    );
    const components = [
      "BoardFilterControls.tsx",
      "BoardKpiGrid.tsx",
      "BoardSegmentedControl.tsx",
      "BoardStatusCards.tsx",
      "SwarmBoardCard.tsx",
    ].map((file) => NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, file), "utf8"));
    const combinedBoardSource = [
      screenSource,
      cardSource,
      helpersSource,
      ...listSources,
      ...components,
    ].join("\n");

    // Zero continuous looping animations.
    expect(combinedBoardSource).not.toContain("withRepeat");
    expect(combinedBoardSource).not.toContain("Animated.loop");
    expect(combinedBoardSource).not.toContain("useAnimatedValue");

    // Unified native AppBar + FormSheet Sheet (no fake Modal, no hand-rolled iOS Toolbar, no empty-title hack).
    expect(screenSource).toContain("<AppBar");
    expect(screenSource).not.toContain("<Modal");
    expect(screenSource).not.toContain("<Toolbar");
    expect(screenSource).not.toContain('title: ""');

    // iOS scroll containers use NativeScrollView + automatic inset adjustment so the expanded AppBar search bar never covers BoardSegmentedControl.
    for (const source of listSources) {
      expect(source).toContain('contentInsetAdjustmentBehavior="automatic"');
      expect(source).not.toContain('contentInsetAdjustmentBehavior="never"');
    }
    expect(listSources[0]).toContain("renderScrollComponent={NativeScrollView}");
    expect(listSources[1]).toContain("<NativeScrollView");
    expect(combinedBoardSource).not.toContain("iosTopContentInset");
    expect(combinedBoardSource).not.toContain("headerTopPadding");

    // Zero nonsense copy or redundant status filter pill bar, and proper separators in cards and delegation headers.
    expect(combinedBoardSource).not.toContain("没有子任务");
    expect(combinedBoardSource).not.toContain("筛选：{activeTallyItem.label}");
    expect(cardSource).not.toContain('.join(" ? ")');
    expect(listSources[0]).toContain('gt("Delegation filters: {summary}"');
    expect(listSources[0]).not.toContain("item.thread.projectId === null");

    // Strict 16pt horizontal margins and >=44pt touch target baseline.
    expect(BOARD_HORIZONTAL_INSET).toBe(16);
    expect(MIN_TOUCH_TARGET_HEIGHT).toBeGreaterThanOrEqual(44);

    // WCAG 2.1 AA exact palette verification (graphite Night Voyage / Glimmer tokens).
    const light = getGlimmerDepthTokens("light");
    const dark = getGlimmerDepthTokens("dark");
    expect(light.warn).toBe("#92400E");
    expect(dark.warn).toBe("#F0B44C");
    expect(light.bad).toBe("#C81E1E");
    expect(dark.bad).toBe("#F26B60");
    expect(light.lampText).toBe("#2563EB");
    expect(dark.lampText).toBe("#6EA2FF");
    expect(light.t3).toBe("#65676E");
    expect(dark.t3).toBe("#8E9199");
    expect(light.t4).toBe("#90939B");
    expect(dark.t4).toBe("#696C74");

    // Android WorkspaceAppBar fixes rainy-window transparency and action.selected highlight.
    expect(androidBarSource).toContain('isRainyWindow ? "bg-transparent" : "bg-header"');
    expect(androidBarSource).toContain('containerColor: "transparent"');
    expect(androidBarSource).toContain("action.selected");
  });

  it("resolves 16px Scheme A card surfaces in Glimmer and avoids forcing Cobalt blue on non-Glimmer themes", () => {
    for (const appearance of ["dark", "light"] as const) {
      const glimmerSurface = resolveBoardSurface(appearance, true);
      const glimmerTokens = getGlimmerDepthTokens(appearance);
      expect(glimmerSurface.tokens).toEqual(glimmerTokens);
      expect(glimmerSurface.cardStyle.borderRadius).toBe(16);
      expect(glimmerSurface.tileStyle.borderRadius).toBe(16);
      expect(glimmerSurface.cardStyle.backgroundColor).toBe(glimmerTokens.sheet);

      // Running Swarm badge pairs green statusLiveBg with green statusLiveColor consistently.
      const runningTone = resolveSwarmMemberToneColors({ state: "running" }, glimmerSurface);
      expect(runningTone.bg).toBe(glimmerTokens.statusLiveBg);
      expect(runningTone.fg).toBe(glimmerTokens.statusLiveColor);
    }

    const t3CodeVars = getMobileThemeVariables("t3-code", "light");
    const nonGlimmerSurface = resolveBoardSurface("light", false, t3CodeVars);
    expect(nonGlimmerSurface.tokens.sheet).toBe(t3CodeVars["--color-card"]);
    expect(nonGlimmerSurface.tokens.accent).toBe(t3CodeVars["--color-primary"]);
    expect(nonGlimmerSurface.tokens.lampText).toBe(t3CodeVars["--color-primary-text"]);
    expect(nonGlimmerSurface.tokens.accent).not.toBe("#0071E3");
    expect(nonGlimmerSurface.tokens.lampText).not.toBe("#0066CC");
  });

  it("builds 2x2 KPI tiles with active subagent counts, healthy zero-error copy, and total reconciliation", () => {
    const tiles = selectBoardKpiTiles({
      counts: { total: 11, needsYou: 2, running: 3, error: 0, done: 6 },
      totalActiveSubagents: 4,
      rangeShortLabel: "7d",
    });
    expect(tiles).toEqual([
      {
        bucket: "needs_you",
        label: "Needs attention",
        count: 2,
        tone: "warn",
        subtitle: "Waiting on you",
      },
      {
        bucket: "running",
        label: "Running",
        count: 3,
        tone: "live",
        subtitle: "Includes 4 active subtasks",
      },
      { bucket: "error", label: "Errors", count: 0, tone: "error", subtitle: "Healthy" },
      {
        bucket: "done",
        label: "Completed",
        count: 6,
        totalCount: 11,
        tone: "done",
        badge: "7d",
        subtitle: "11 total",
      },
    ]);
    expect(tiles.reduce((sum, tile) => sum + tile.count, 0)).toBe(11);
  });

  it("renders all zero-count KPI tiles including error in uniform neutral gray without green dots", () => {
    for (const appearance of ["light", "dark"] as const) {
      const surface = resolveBoardSurface(appearance, true);
      const { tokens } = surface;
      for (const tone of ["warn", "live", "error", "done"] as const) {
        const zeroColors = resolveBoardKpiTileColors({
          tile: { tone, count: 0 },
          selected: false,
          surface,
        });
        expect(zeroColors.dotColor).toBe(tokens.t4);
        expect(zeroColors.dotColor).not.toBe(tokens.ok);
        expect(zeroColors.countColor).toBe(tokens.t3);
        expect(zeroColors.labelColor).toBe(tokens.t2);
        expect(zeroColors.borderColor).toBe(tokens.line);
      }

      const activeError = resolveBoardKpiTileColors({
        tile: { tone: "error", count: 2 },
        selected: false,
        surface,
      });
      expect(activeError.dotColor).toBe(tokens.bad);
      expect(activeError.countColor).toBe(tokens.bad);
      expect(activeError.labelColor).toBe(tokens.bad);
      expect(activeError.borderColor).toBe(surface.errorBorderColor);
    }
  });

  it("caps 3+ level delegation tree indentation at 36pt with L3/L4 badges and parent hints", () => {
    expect(resolveBoardChildIndentMetrics(0)).toEqual({
      indentLeft: 0,
      showGuideRail: false,
      guideRailWidth: 0,
      depthBadge: null,
      showParentHint: false,
    });
    expect(resolveBoardChildIndentMetrics(1)).toEqual({
      indentLeft: 20,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: null,
      showParentHint: false,
    });
    expect(resolveBoardChildIndentMetrics(2)).toEqual({
      indentLeft: 36,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: null,
      showParentHint: false,
    });
    expect(resolveBoardChildIndentMetrics(3)).toEqual({
      indentLeft: 36,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: "L3",
      showParentHint: true,
    });
    expect(resolveBoardChildIndentMetrics(4)).toEqual({
      indentLeft: 36,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: "L4",
      showParentHint: true,
    });
  });

  it("computes bottom padding with max-not-sum and handles all 6 screen states accurately", () => {
    expect(
      resolveBoardBottomPadding({
        contentBottomInset: 83,
        safeAreaBottom: 34,
        workspaceBottomClearance: 100,
      }),
    ).toBe(124);
    expect(
      resolveBoardBottomPadding({
        contentBottomInset: 0,
        safeAreaBottom: 24,
        workspaceBottomClearance: 96,
      }),
    ).toBe(120);

    // 1. Unpaired
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 0,
        onlineEnvironmentCount: 0,
        totalThreadCount: 0,
        visibleItemCount: 0,
        cachesRead: true,
        anySynchronizing: false,
        hasActiveFilter: false,
        query: "",
      }),
    ).toEqual({ state: "unpaired", showOfflineBanner: false });

    // 2. Initial sync (skeleton)
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 1,
        onlineEnvironmentCount: 1,
        totalThreadCount: 0,
        visibleItemCount: 0,
        cachesRead: false,
        anySynchronizing: true,
        hasActiveFilter: false,
        query: "",
      }),
    ).toEqual({ state: "initial_sync", showOfflineBanner: false });

    // 3. Offline cached
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 1,
        onlineEnvironmentCount: 0,
        totalThreadCount: 5,
        visibleItemCount: 5,
        cachesRead: true,
        anySynchronizing: false,
        hasActiveFilter: false,
        query: "",
      }),
    ).toEqual({ state: "offline_cached", showOfflineBanner: true });

    // 4. Offline empty
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 1,
        onlineEnvironmentCount: 0,
        totalThreadCount: 0,
        visibleItemCount: 0,
        cachesRead: true,
        anySynchronizing: false,
        hasActiveFilter: false,
        query: "",
      }),
    ).toEqual({ state: "offline_empty", showOfflineBanner: false });

    // 5. Filtered empty (preserves offline banner when offline)
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 1,
        onlineEnvironmentCount: 0,
        totalThreadCount: 5,
        visibleItemCount: 0,
        cachesRead: true,
        anySynchronizing: false,
        hasActiveFilter: true,
        query: "nope",
      }),
    ).toEqual({ state: "filtered_empty", showOfflineBanner: true });

    // 6. Searching
    expect(
      resolveBoardScreenState({
        catalogReady: true,
        environmentCount: 1,
        onlineEnvironmentCount: 1,
        totalThreadCount: 5,
        visibleItemCount: 2,
        cachesRead: true,
        anySynchronizing: false,
        hasActiveFilter: true,
        query: "看板",
      }),
    ).toEqual({ state: "searching", showOfflineBanner: false });

    expect(splitSearchHighlightSegments("移动端任务看板重做", "看板")).toEqual([
      { text: "移动端任务", matched: false, offset: 0 },
      { text: "看板", matched: true, offset: 5 },
      { text: "重做", matched: false, offset: 7 },
    ]);
    expect(
      describeActiveBoardFilters({
        filters: {
          range: "7d",
          bucket: "error",
          environmentId: "env-1",
          projectKey: "proj-1",
          query: "超时",
        },
        environmentLabelById: new Map([["env-1", "MacBook"]]),
        projectNameByKey: new Map([["proj-1", "stardust"]]),
      }),
    ).toEqual([
      "Status: Errors",
      "Time: Last 7 days",
      "Host: MacBook",
      "Project: stardust",
      'Query: "超时"',
    ]);
  });

  it("uses isScratchProject and multi-host host names for delegation tree project headers", () => {
    const envMac = EnvironmentId.make("env-mac");
    const envWin = EnvironmentId.make("env-win");
    const scratchProjectId = ProjectId.make("proj-scratch");
    const sharedProjectId = ProjectId.make("proj-stardust");

    const scratchItem = {
      projectKey: JSON.stringify([envMac, scratchProjectId]),
      projectName: "No project",
      isScratchProject: true,
      thread: makeThreadShellFixture({ environmentId: envMac, projectId: scratchProjectId }),
    };
    const macStardust = {
      projectKey: JSON.stringify([envMac, sharedProjectId]),
      projectName: "stardust",
      isScratchProject: false,
      thread: makeThreadShellFixture({ environmentId: envMac, projectId: sharedProjectId }),
    };
    const winStardust = {
      projectKey: JSON.stringify([envWin, sharedProjectId]),
      projectName: "stardust",
      isScratchProject: false,
      thread: makeThreadShellFixture({ environmentId: envWin, projectId: sharedProjectId }),
    };
    const envLabels = new Map<string, string>([
      [envMac, "Mac Studio"],
      [envWin, "Win Desk"],
    ]);
    const allItems = [scratchItem, macStardust, winStardust];

    expect(
      resolveBoardTreeProjectHeaderLabel({
        item: scratchItem,
        allItems,
        environmentLabelById: envLabels,
      }),
    ).toBe("No project");
    expect(
      resolveBoardTreeProjectHeaderLabel({
        item: macStardust,
        allItems,
        environmentLabelById: envLabels,
      }),
    ).toBe("stardust · Mac Studio");
    expect(
      resolveBoardTreeProjectHeaderLabel({
        item: winStardust,
        allItems,
        environmentLabelById: envLabels,
      }),
    ).toBe("stardust · Win Desk");
  });

  it("formats zero-nonsense meta lines, subtask progress, provider icons, and running timer timestamps", () => {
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
      branch: "feat/cobalt",
      modelSelection: {
        instanceId: ProviderInstanceId.make("inst-claude"),
        model: "anthropic/claude-opus-4",
      },
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("inst-claude"),
        providerName: null,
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
        providerInstanceId: ProviderInstanceId.make("inst-claude"),
        providerName: null,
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

    expect(formatBoardMetaLine({ item: rootItem, hostLabel: "MacBook", showHost: true })).toBe(
      "Surge Verge · Claude Opus 4 · feat/cobalt · MacBook",
    );
    expect(formatBoardMetaLine({ item: soloItem })).not.toContain("没有子任务");

    expect(formatBoardSubtaskProgress(rootItem)).toEqual({
      total: 2,
      done: 1,
      running: 1,
      needsYou: 0,
      error: 0,
      summaryText: "Subtasks 1/2 · 1 running",
    });
    expect(formatBoardSubtaskProgress(soloItem)).toBeNull();

    // Resolves ProviderIcon driver via serverConfig.providers by instanceId even when runtime.providerName is null.
    const resolvedProvider = resolveBoardThreadProviderVisual(
      {
        providers: [
          {
            instanceId: ProviderInstanceId.make("inst-claude"),
            driver: "claudeAgent",
            iconUrl: "https://example.test/claude.svg",
          },
        ],
      } as never,
      rootThread,
    );
    expect(resolvedProvider).toEqual({
      driver: "claudeAgent",
      iconUrl: "https://example.test/claude.svg",
    });

    expect(resolveThreadRunningStartedAt(childRunning)).toBe("2026-11-30T09:51:48.000Z");
    expect(resolveBoardItemRunningStartedAt(rootItem)).toBe("2026-11-30T09:51:48.000Z");
    expect(resolveBoardItemRunningStartedAt(soloItem)).toBeNull();

    const doneChildItem = rootItem.childItems.find((child) => child.thread.id === childDoneId)!;
    expect(formatBoardChildSourceLabel(doneChildItem)).toBe("Gemini");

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

    expect(shouldShowProjectFilterRow(0, null, 1)).toBe(false);
    expect(shouldShowProjectFilterRow(1, null, 2)).toBe(true);
    expect(shouldShowProjectFilterRow(2, null, 1)).toBe(true);
  });

  it("selects only enabled environments and settles task refresh cleanly", async () => {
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

    expect(
      hasTaskShellRefreshSettled({
        initialGeneration: 2,
        sawSynchronizing: false,
        current: { status: "live", generation: 3, hasError: false },
      }),
    ).toBe(true);

    vi.useFakeTimers();
    const states = new Map<EnvironmentId, TaskShellObservation>([
      [envA, { status: "synchronizing", generation: 1, hasError: false }],
    ]);
    const refreshingChanges: boolean[] = [];
    const unsubscribed = vi.fn();

    const controller = createTaskBoardRefreshController({
      readShell: (id) => states.get(id)!,
      refreshShell: vi.fn(),
      subscribeShell: () => unsubscribed,
      onRefreshingChange: (value) => refreshingChanges.push(value),
      onTimestamp: vi.fn(),
    });

    controller.start({ environmentIds: [], retryEnvironment: async () => undefined });
    expect(refreshingChanges).toEqual([false]);

    controller.start({ environmentIds: [envA], retryEnvironment: async () => undefined });
    expect(refreshingChanges).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(TASK_REFRESH_TIMEOUT_MS);
    expect(refreshingChanges).toEqual([false, true, false]);
    expect(unsubscribed).toHaveBeenCalledTimes(1);

    controller.start({ environmentIds: [envA], retryEnvironment: async () => undefined });
    controller.dispose();
    expect(refreshingChanges.slice(-2)).toEqual([true, false]);
    expect(unsubscribed).toHaveBeenCalledTimes(2);
  });

  it("refreshes fast hosts while a slow host is pending, backs off failed hosts, and recovers after cooldown", async () => {
    vi.useFakeTimers();
    const { hostA, hostB, calls, controller, succeed, state } = setupSwarmHosts();
    const targets = [hostA, hostB];
    controller.load({ targets, mode: "initial" });
    expect(calls.map(({ boardTail }) => boardTail)).toEqual([6, 6]);
    await succeed(0, "mac-1");
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-1"]);
    await succeed(1, "win-1");

    controller.load({ targets, mode: "poll" });
    expect(calls.slice(2).map(({ boardTail }) => boardTail)).toEqual([30, 30]);
    await succeed(2, "mac-2");
    controller.load({ targets, mode: "poll" });
    expect(calls).toHaveLength(5);
    expect(calls[4]?.url).toBe(hostA.connection.httpBaseUrl);
    expect(calls[3]?.signal.aborted).toBe(false);
    await succeed(4, "mac-3");
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-3", "win-1"]);

    await succeed(3, "win-2");
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-3", "win-2"]);

    controller.load({ targets, mode: "poll" });
    await succeed(5, "mac-4");
    controller.load({ targets, mode: "manual" });
    expect(calls).toHaveLength(8);
    expect(state().refreshing).toBe(true);
    await succeed(7, "mac-5");
    expect(state().refreshing).toBe(true);
    calls[6]!.deferred.resolve({ ok: false, error: "超时" });
    await calls[6]!.deferred.promise;
    expect(state().refreshing).toBe(false);
    expect(state().failedHosts.map((host) => host.environmentId)).toEqual([hostB.environmentId]);
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-5", "win-2"]);

    // Immediate poll skips hostB while it is in failure backoff cooldown, refreshing only hostA.
    controller.load({ targets, mode: "poll" });
    expect(calls).toHaveLength(9);
    expect(calls[8]?.url).toBe(hostA.connection.httpBaseUrl);
    await succeed(8, "mac-5");

    // Once cooldown elapses, poll retries hostB and clears its failure state.
    vi.advanceTimersByTime(BOARD_HOST_FAILURE_BACKOFF_BASE_MS);
    controller.load({ targets, mode: "poll" });
    expect(calls).toHaveLength(11);
    await succeed(10);
    expect(state().failedHosts).toEqual([]);
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-5"]);
    controller.pause();
  });

  it("stops automatic retries on 401 unauthorized and coalesces duplicate in-flight subagent requests", async () => {
    vi.useFakeTimers();
    const { hostA, calls, controller } = setupSwarmHosts();
    controller.load({ targets: [hostA], mode: "poll" });
    calls[0]!.deferred.resolve({ ok: false, status: 401, error: "Unauthorized" });
    await calls[0]!.deferred.promise;

    vi.advanceTimersByTime(120_000);
    controller.load({ targets: [hostA], mode: "poll" });
    controller.load({ targets: [hostA], mode: "resume" });
    expect(calls).toHaveLength(1);
    controller.pause();

    // Coalesce duplicate in-flight subagent fetches & apply exponential failure backoff.
    let nowValue = 1_000;
    const subagentCalls: Array<{
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<
        typeof createDeferred<
          | { ok: true; scannedAt: string; subagents: [] }
          | { ok: false; status?: number; error: string }
        >
      >;
    }> = [];
    const subController = createMultiHostSubagentController({
      now: () => nowValue,
      fetchSubagents: ({ signal }) => {
        const deferred = createDeferred<
          | { ok: true; scannedAt: string; subagents: [] }
          | { ok: false; status?: number; error: string }
        >();
        subagentCalls.push({ signal, deferred });
        return deferred.promise;
      },
      onChange: vi.fn(),
    });

    subController.load({
      targets: [hostA],
      knownEnvironmentIds: new Set([hostA.environmentId]),
      mode: "initial",
    });
    // Duplicate manual load while in-flight coalesces onto the existing request without aborting it.
    subController.load({
      targets: [hostA],
      knownEnvironmentIds: new Set([hostA.environmentId]),
      mode: "manual",
    });
    expect(subagentCalls).toHaveLength(1);
    expect(subagentCalls[0]?.signal.aborted).toBe(false);

    subagentCalls[0]!.deferred.resolve({ ok: false, error: "offline" });
    await subagentCalls[0]!.deferred.promise;

    // Within failure backoff window, refresh/initial skips the offline host.
    nowValue += BOARD_HOST_FAILURE_BACKOFF_BASE_MS - 1;
    subController.load({
      targets: [hostA],
      knownEnvironmentIds: new Set([hostA.environmentId]),
      mode: "refresh",
    });
    expect(subagentCalls).toHaveLength(1);

    // After backoff expires, next refresh retries.
    nowValue += 1;
    subController.load({
      targets: [hostA],
      knownEnvironmentIds: new Set([hostA.environmentId]),
      mode: "refresh",
    });
    expect(subagentCalls).toHaveLength(2);
    subController.pause();
  });

  it("reuses recent boards when resuming and immediately honors a manual refresh", async () => {
    vi.useFakeTimers();
    const { hostA, calls, controller, succeed, state } = setupSwarmHosts();
    const targets = [hostA];
    controller.load({ targets, mode: "initial" });
    await succeed(0, "cached");

    controller.pause();
    controller.load({ targets, mode: "resume" });
    expect(calls).toHaveLength(1);
    expect(state(targets).boards.map((board) => board.swarmId)).toEqual(["cached"]);
    controller.load({ targets, mode: "initial" });
    expect(calls).toHaveLength(1);

    controller.load({ targets, mode: "manual" });
    expect(calls).toHaveLength(2);
    expect(state(targets).refreshing).toBe(true);
    await succeed(1, "manually-refreshed");

    vi.advanceTimersByTime(4_000);
    controller.load({ targets, mode: "initial" });
    expect(calls).toHaveLength(3);
    expect(state(targets).boards.map((board) => board.swarmId)).toEqual(["manually-refreshed"]);
    controller.pause();
  });

  it("prunes removed or replaced hosts and ignores late replies after pausing", async () => {
    const { hostA, hostB, calls, controller, onChange, succeed, state } = setupSwarmHosts();
    const targets = [hostA, hostB];
    controller.load({ targets, mode: "initial" });
    await succeed(0, "mac-1");
    await succeed(1, "win-1");

    controller.load({ targets, mode: "poll" });
    expect(state([hostA]).boards.map((board) => board.swarmId)).toEqual(["mac-1"]);
    controller.load({ targets: [hostA], mode: "poll" });
    expect(calls[2]?.signal.aborted).toBe(false);
    expect(calls[3]?.signal.aborted).toBe(true);
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-1"]);
    controller.load({ targets, mode: "poll" });
    await succeed(4, "win-reconnected");
    await succeed(3, "win-stale");
    expect(state().boards.map((board) => board.swarmId)).toEqual(["mac-1", "win-reconnected"]);

    const routedA = makeHostTarget(hostA.environmentId, "Mac over relay", "https://relay.test");
    expect(state([routedA, hostB]).boards.map((board) => board.swarmId)).toEqual([
      "win-reconnected",
    ]);
    controller.load({ targets: [routedA, hostB], mode: "manual" });
    expect(calls[2]?.signal.aborted).toBe(true);
    await succeed(5, "mac-relay");
    await succeed(2, "mac-stale");
    expect(state([routedA, hostB]).boards.map((board) => board.swarmId)).toEqual([
      "mac-relay",
      "win-reconnected",
    ]);

    controller.load({ targets: [], mode: "paused" });
    expect(calls[6]?.signal.aborted).toBe(true);
    expect(state([routedA, hostB])).toEqual({ boards: [], failedHosts: [], refreshing: false });
    onChange.mockClear();
    await succeed(6, "win-after-disconnect");
    expect(onChange).not.toHaveBeenCalled();

    controller.load({ targets: [hostB], mode: "manual" });
    controller.load({ targets: [hostB], mode: "paused" });
    expect(calls[7]?.signal.aborted).toBe(true);
    expect(state().refreshing).toBe(false);
    controller.load({ targets: [hostB], mode: "poll" });
    controller.pause();
    expect(calls[8]?.signal.aborted).toBe(true);
    onChange.mockClear();
    await succeed(7, "win-after-pause");
    await succeed(8, "win-after-hide");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("retains subagent snapshots during temporary offline transitions and prioritizes missing/expanded roots for family mounting", async () => {
    const hostA = makeHostTarget("env-a", "Mac", "https://mac.local");
    let nowValue = 1_000;
    let records: ReadonlyArray<{ readonly environmentId: string; readonly childThreadId: string }> =
      [];
    const signals: AbortSignal[] = [];
    const controller = createMultiHostSubagentController({
      now: () => nowValue,
      fetchSubagents: async ({ signal }) => {
        signals.push(signal);
        return {
          ok: true,
          scannedAt: "2026-11-30T10:00:00.000Z",
          subagents: [
            {
              subagentId: "sub-1",
              parentThreadId: "root-a",
              childThreadId: "child-omitted",
              origin: "subagent",
              status: "completed",
              title: "后台子任务",
              role: null,
              providerInstanceId: "codex",
              startedAt: null,
              completedAt: null,
              updatedAt: "2026-11-30T10:00:00.000Z",
              depth: 1,
              parentSubagentId: null,
            },
          ],
        };
      },
      onChange: (next) => {
        records = next;
      },
    });

    controller.load({
      targets: [hostA],
      knownEnvironmentIds: new Set(["env-a"]),
      mode: "initial",
    });
    await Promise.resolve();
    expect(records.map((entry) => `${entry.environmentId}:${entry.childThreadId}`)).toEqual([
      "env-a:child-omitted",
    ]);

    // Host goes offline temporarily (still in knownEnvironmentIds): snapshot stays for offline cache view.
    controller.load({
      targets: [],
      knownEnvironmentIds: new Set(["env-a"]),
      mode: "initial",
    });
    expect(records).toHaveLength(1);

    // Host removed from knownEnvironmentIds: snapshot pruned.
    controller.load({
      targets: [],
      knownEnvironmentIds: new Set(),
      mode: "initial",
    });
    expect(records).toHaveLength(0);

    // Manual refresh bypasses freshness window.
    nowValue += 500;
    controller.load({
      targets: [hostA],
      knownEnvironmentIds: new Set(["env-a"]),
      mode: "manual",
    });
    await Promise.resolve();
    expect(signals).toHaveLength(2);
    expect(records).toHaveLength(1);

    const envId = EnvironmentId.make("env-a");
    const rootA = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("root-a"),
      updatedAt: "2026-11-30T09:00:00.000Z",
    });
    const rootB = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("root-b"),
      updatedAt: "2026-11-30T10:00:00.000Z",
    });
    const roots = selectBoardFamilyMountRoots({
      threads: [rootA, rootB],
      subagentStatuses: [
        {
          environmentId: envId,
          subagentId: "sub-1",
          parentThreadId: rootA.id,
          childThreadId: "child-omitted",
          origin: "subagent",
          status: "completed",
          title: "补齐子任务",
          role: null,
          providerInstanceId: null,
          startedAt: null,
          completedAt: null,
          updatedAt: "2026-11-30T09:30:00.000Z",
        },
      ],
      expandedThreadKeys: [JSON.stringify([envId, rootB.id])],
    });
    expect(roots.map((item) => item.threadId)).toEqual([rootB.id, rootA.id]);
  });
});
