import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  Keyboard: { dismiss: vi.fn(), addListener: vi.fn(() => ({ remove: vi.fn() })) },
  Modal: () => null,
  Platform: { OS: "ios" },
  Pressable: () => null,
  ScrollView: () => null,
  View: () => null,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: () => null,
  useReanimatedKeyboardAnimation: () => ({ height: { value: 0 }, progress: { value: 0 } }),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: () => null },
  useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: vi.fn() },
  useIsFocused: () => true,
  useNavigation: () => ({ dispatch: vi.fn() }),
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
vi.mock("../../components/ui/Chip", () => ({
  Chip: () => null,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));
vi.mock("../../components/ui/useBarInset", () => ({
  useBarOverlap: () => 0,
}));
vi.mock("../../custom/AssistantHubPanel", () => ({
  AssistantAvatarSvg: () => null,
  AssistantHubPanel: () => null,
}));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => "test-uuid",
}));
vi.mock("../../lib/threadActivity", () => ({
  buildThreadFeed: () => [],
  createThreadFeedCache: () => ({}),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: () => null,
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {},
}));
vi.mock("../../state/entities", () => ({
  useServerConfigs: () => new Map(),
  useThreadShell: () => null,
  useThreadShells: () => [],
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: { openScratch: {} },
}));
vi.mock("../../state/threads", () => ({
  startOpeningEnvironmentThread: vi.fn(),
  threadEnvironment: { create: {}, interruptTurn: {}, startTurn: {} },
  threadFamilies: { mount: vi.fn(), refresh: vi.fn() },
  useEnvironmentThread: () => ({ data: { _tag: "None" } }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeId: "default", themeAppearance: "light" }),
}));
vi.mock("../settings/scheduledTaskDraft", () => ({
  scheduledTaskDefaultModel: () => null,
}));
vi.mock("../threads/RainyWindowBackground", () => ({
  RainyWindowBackground: () => null,
}));

import type { ThreadFeedEntry } from "../../lib/threadActivity";
import {
  ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX,
  isAssistantScrollNearBottom,
  resolveAssistantRuntimeStatus,
  resolveAssistantStickToBottom,
} from "./AssistantHubWorkspaceView";

function makeShell(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make("thread-1"),
    projectId: ProjectId.make("proj-1"),
    title: "测试助手",
    providerInstanceId: ProviderInstanceId.make("prov-1"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("prov-1"),
      model: "claude-opus-4",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make("thread-1"),
      sideChat: false,
      workflowStep: false,
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

function makeRuntime(status: NonNullable<EnvironmentThreadShell["runtime"]>["status"]) {
  return {
    status,
    activeRunId: RunId.make("run-1"),
    providerInstanceId: ProviderInstanceId.make("prov-1"),
    providerName: "Claude",
    lastError: null,
    updatedAt: "2026-11-30T00:00:00.000Z",
  };
}

describe("AssistantHubWorkspaceView sticky-bottom scroll & runtime phase helpers", () => {
  it("tracks near-bottom scroll distance and pauses auto-scroll only when the user scrolls up", () => {
    expect(
      isAssistantScrollNearBottom({
        contentOffsetY: 440,
        layoutHeight: 500,
        contentHeight: 1000,
      }),
    ).toBe(true);

    expect(
      isAssistantScrollNearBottom({
        contentOffsetY: 1000 - 500 - ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX - 1,
        layoutHeight: 500,
        contentHeight: 1000,
      }),
    ).toBe(false);

    // Streaming grows content downward while user is not dragging -> keep sticking to bottom.
    expect(
      resolveAssistantStickToBottom({
        currentStick: true,
        nearBottom: false,
        userDragging: false,
        contentOffsetY: 500,
        previousOffsetY: 500,
      }),
    ).toBe(true);

    // User drags upward to inspect history -> pause auto-scroll.
    expect(
      resolveAssistantStickToBottom({
        currentStick: true,
        nearBottom: false,
        userDragging: true,
        contentOffsetY: 320,
        previousOffsetY: 500,
      }),
    ).toBe(false);

    // User momentum-scrolls upward -> pause auto-scroll.
    expect(
      resolveAssistantStickToBottom({
        currentStick: true,
        nearBottom: false,
        userDragging: false,
        contentOffsetY: 300,
        previousOffsetY: 420,
      }),
    ).toBe(false);

    // User scrolls back down near bottom -> resume auto-scroll.
    expect(
      resolveAssistantStickToBottom({
        currentStick: false,
        nearBottom: true,
        userDragging: true,
        contentOffsetY: 480,
        previousOffsetY: 300,
      }),
    ).toBe(true);
  });

  it("derives concise Chinese runtime status labels for connection, approval, tool, thinking, and streaming phases", () => {
    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell(),
        connectionPhase: "reconnecting",
      }),
    ).toEqual({ label: "重连中…", tone: "warning", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell(),
        connectionPhase: "offline",
      }),
    ).toEqual({ label: "当前已离线，等待网络恢复", tone: "warning", spinning: false });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({
          hasPendingApprovals: true,
          runtime: makeRuntime("waiting"),
        }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "等待审批…", tone: "waiting", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({
          hasPendingUserInput: true,
          runtime: makeRuntime("waiting"),
        }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "等待你的回复…", tone: "waiting", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("starting") }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "正在启动…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("queued") }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "排队等待中…", tone: "active", spinning: true });

    const liveToolFeed: ReadonlyArray<ThreadFeedEntry> = [
      {
        type: "work-toggle",
        id: "wt-1",
        createdAt: "2026-11-30T00:00:01.000Z",
        runId: RunId.make("run-1"),
        groupId: "g-1",
        hiddenCount: 1,
        expanded: false,
        summary: "Running command",
        summaryKind: "command",
        hasFailure: false,
        live: true,
        shimmer: true,
      },
    ];
    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("running") }),
        connectionPhase: "connected",
        feed: liveToolFeed,
      }),
    ).toEqual({ label: "正在执行工具…", tone: "active", spinning: true });

    const streamingFeed: ReadonlyArray<ThreadFeedEntry> = [
      {
        type: "message",
        id: "msg-1",
        createdAt: "2026-11-30T00:00:02.000Z",
        message: {
          id: MessageId.make("msg-1"),
          role: "assistant",
          text: "你好，我正在流式输出",
          attachments: [],
          runId: RunId.make("run-1"),
          streaming: true,
          visibility: "local",
          sourceThreadId: ThreadId.make("thread-1"),
          createdAt: "2026-11-30T00:00:02.000Z",
          updatedAt: "2026-11-30T00:00:02.000Z",
        },
      },
    ];
    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("running") }),
        connectionPhase: "connected",
        feed: streamingFeed,
      }),
    ).toEqual({ label: "正在输出回复…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("running") }),
        connectionPhase: "connected",
        feed: [],
      }),
    ).toEqual({ label: "正在思考…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("idle") }),
        connectionPhase: "connected",
      }),
    ).toBeNull();
  });
});
