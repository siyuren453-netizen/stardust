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
  useContentTopInset: () => 0,
  useContentBottomInset: () => 0,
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
  useEnvironments: () => ({ isReady: true, environments: [] }),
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
    const combinedBoardSource = `${screenSource}\n${cardSource}\n${helpersSource}`;

    // Zero continuous looping animations.
    expect(combinedBoardSource).not.toContain("withRepeat");
    expect(combinedBoardSource).not.toContain("Animated.loop");
    expect(combinedBoardSource).not.toContain("useAnimatedValue");

    // Unified native AppBar + FormSheet Sheet (no fake Modal, no hand-rolled iOS Toolbar, no empty-title hack).
    expect(screenSource).toContain("<AppBar");
    expect(screenSource).not.toContain("<Modal");
    expect(screenSource).not.toContain("<Toolbar");
    expect(screenSource).not.toContain('title: ""');

    // iOS scroll container uses NativeScrollView + contentInset (never top padding wrapper clipping Liquid Glass).
    expect(screenSource).toContain("<NativeScrollView");
    expect(screenSource).toContain("contentInset={iosTopContentInset}");
    expect(screenSource).not.toContain("headerTopPadding");

    // Zero nonsense copy or redundant status filter pill bar.
    expect(combinedBoardSource).not.toContain("没有子任务");
    expect(combinedBoardSource).not.toContain("筛选：{activeTallyItem.label}");

    // Strict 16pt horizontal margins and >=44pt touch target baseline.
    expect(BOARD_HORIZONTAL_INSET).toBe(16);
    expect(MIN_TOUCH_TARGET_HEIGHT).toBeGreaterThanOrEqual(44);

    // WCAG 2.1 AA exact palette verification.
    const light = getGlimmerDepthTokens("light");
    const dark = getGlimmerDepthTokens("dark");
    expect(light.warn).toBe("#9A4306");
    expect(dark.warn).toBe("#FBBF24");
    expect(light.bad).toBe("#B91C1C");
    expect(dark.bad).toBe("#F97066");
    expect(light.lampText).toBe("#0066CC");
    expect(dark.lampText).toBe("#3B9EFF");
    expect(light.t3).toBe("#5E6674");
    expect(dark.t3).toBe("#858E9E");
    expect(light.t4).toBe("#8891A0");
    expect(dark.t4).toBe("#555E6E");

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

      // Running Swarm badge must never pair green statusLiveBg with blue lampText.
      const runningTone = resolveSwarmMemberToneColors({ state: "running" }, glimmerSurface);
      expect(runningTone.bg).toBe(glimmerTokens.statusAccentBg);
      expect(runningTone.bg).not.toBe(glimmerTokens.statusLiveBg);
      expect(runningTone.fg).toBe(glimmerTokens.lampText);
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
      rangeShortLabel: "7天",
    });
    expect(tiles).toEqual([
      { bucket: "needs_you", label: "待确认", count: 2, tone: "warn", subtitle: "需要你处理" },
      { bucket: "running", label: "运行中", count: 3, tone: "live", subtitle: "含 4 个活跃子任务" },
      { bucket: "error", label: "异常", count: 0, tone: "error", subtitle: "运行健康" },
      {
        bucket: "done",
        label: "已完成",
        count: 6,
        totalCount: 11,
        tone: "done",
        badge: "7天",
        subtitle: "总计 11 项",
      },
    ]);
    expect(tiles.reduce((sum, tile) => sum + tile.count, 0)).toBe(11);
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
    ).toEqual(["状态：异常", "时间：近 7 天", "主机：MacBook", "项目：stardust", "关键词：“超时”"]);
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
      "Surge Verge · claude-opus-4 · feat/cobalt · MacBook",
    );
    expect(formatBoardMetaLine({ item: soloItem })).not.toContain("没有子任务");

    expect(formatBoardSubtaskProgress(rootItem)).toEqual({
      total: 2,
      done: 1,
      running: 1,
      needsYou: 0,
      error: 0,
      summaryText: "子任务 1/2 · 1 运行中",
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
  });

  it("aggregates Swarm boards across all online hosts, uses lightweight initial fetch, and aborts stale batches", async () => {
    const calls: Array<{
      readonly url: string;
      readonly limit: number;
      readonly boardTail: number;
      readonly signal: AbortSignal;
      readonly deferred: ReturnType<typeof createDeferred<SwarmSnapshotFetchResult>>;
    }> = [];
    const results: Array<{
      readonly batchKey: string;
      readonly boards: readonly BoardSwarmSummary[];
      readonly error: string | null;
      readonly anySucceeded: boolean;
    }> = [];

    const controller = createMultiHostSwarmController({
      fetchSnapshot: ({ connection, limit, boardTail, signal }) => {
        const deferred = createDeferred<SwarmSnapshotFetchResult>();
        calls.push({ url: connection.httpBaseUrl, limit, boardTail, signal, deferred });
        return deferred.promise;
      },
      onLoadingStart: vi.fn(),
      onLoadingCancel: vi.fn(),
      onResult: ({ batchKey, boards, error, anySucceeded }) =>
        results.push({ batchKey, boards, error, anySucceeded }),
      now: () => 5_000,
    });

    const hostA = makeHostTarget("env-a", "Mac Studio", "https://mac.local");
    const hostB = makeHostTarget("env-b", "Win Desk", "https://win.local");

    // Initial lightweight fetch across both online hosts.
    const initialLoad = controller.load({
      targets: [hostA, hostB],
      batchKey: "batch-1",
      mode: "initial",
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.boardTail).toBe(6);
    expect(calls[1]?.boardTail).toBe(6);

    calls[0]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("swarm-mac")] });
    calls[1]!.deferred.resolve({ ok: false, error: "超时" });
    await initialLoad;

    expect(results).toHaveLength(1);
    expect(results[0]?.anySucceeded).toBe(true);
    expect(results[0]?.error).toBeNull();
    expect(results[0]?.boards.map((b) => `${b.environmentLabel}:${b.swarmId}`)).toEqual([
      "Mac Studio:swarm-mac",
    ]);

    // Poll mode fetches deeper tail (30 messages) and aborts if disposed mid-flight.
    const pollLoad = controller.load({
      targets: [hostA, hostB],
      batchKey: "batch-1",
      mode: "poll",
    });
    expect(calls[2]?.boardTail).toBe(30);
    expect(calls[3]?.boardTail).toBe(30);
    controller.dispose();
    expect(calls[2]?.signal.aborted).toBe(true);
    expect(calls[3]?.signal.aborted).toBe(true);
    calls[2]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("stale")] });
    calls[3]!.deferred.resolve({ ok: true, boards: [makeSwarmBoard("stale-2")] });
    await pollLoad;
    expect(results).toHaveLength(1);
  });
});
