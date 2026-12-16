vi.mock("@legendapp/list/react-native", () => ({
  LegendList: () => null,
}));
vi.mock("./room-store", () => ({
  watchDiscussionRooms: vi.fn(() => () => {}),
  useDiscussionRooms: () => [],
}));
vi.mock("../../custom/useFileTransferBadge", () => ({ useUnreadFileTransferCount: () => 0 }));
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  ComposerContextId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { formatAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => null,
}));
vi.mock("expo", () => ({
  requireNativeModule: vi.fn(),
  requireNativeView: () => () => null,
  requireOptionalNativeModule: () => null,
}));
vi.mock("../../lib/runtime", async () => ({
  layer: (await import("effect/Layer")).empty,
  runtime: { runPromise: vi.fn() },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("expo-clipboard", () => ({
  getStringAsync: vi.fn().mockResolvedValue(""),
  setStringAsync: vi.fn().mockResolvedValue(true),
}));
vi.mock("uniwind", () => ({
  withUniwind: (component: unknown) => component,
  useResolveClassNames: () => ({}),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("expo-image", () => ({
  Image: () => null,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  Keyboard: { dismiss: vi.fn(), addListener: vi.fn(() => ({ remove: vi.fn() })) },
  Modal: () => null,
  Platform: { OS: "ios" },
  Pressable: (props: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement("button", { "aria-label": props.accessibilityLabel }, props.children),
  ScrollView: () => null,
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 0.5 },
  TextInput: () => null,
  TurboModuleRegistry: { getEnforcing: () => null },
  useColorScheme: () => "light",
  View: (props: { children?: ReactNode; testID?: string }) =>
    createElement("div", { "data-testid": props.testID }, props.children),
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  G: () => null,
  Path: () => null,
  Rect: () => null,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: () => null,
  useKeyboardState: (selector?: (state: { height: number }) => unknown) =>
    selector ? selector({ height: 0 }) : { height: 0 },
  useReanimatedKeyboardAnimation: () => ({ height: { value: 0 }, progress: { value: 0 } }),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: () => null, createAnimatedComponent: (component: unknown) => component },
  useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
  ReduceMotion: { System: 0 },
  Easing: { inOut: (value: unknown) => value, cubic: 0 },
  withTiming: (value: unknown) => value,
  FadeIn: { duration: () => ({}) },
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
  AppText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../components/ComposerModelControl", () => ({ ComposerModelControl: () => null }));
vi.mock("../../custom/ThreadQuotaBar", () => ({ ThreadQuotaSheet: () => null }));
vi.mock("../usage/usageLimitsRefresh", () => ({ refreshEnvironmentLimits: vi.fn() }));
vi.mock("../../components/ComposerEditor", () => ({ ComposerEditor: () => null }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../threads/HtmlRenderWebView", () => ({ ThreadHtmlRender: () => null }));
vi.mock("../threads/McpAppWebView", () => ({ ThreadMcpApp: () => null }));
vi.mock("../threads/ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));
vi.mock("../../state/composer-attachment-uploads", () => ({
  uploadComposerAttachmentShared: vi.fn(),
}));
vi.mock("../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: vi.fn(),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  clearComposerDraftContent: vi.fn(),
  getComposerDraftSnapshot: vi.fn(),
  removeComposerDraftAttachment: vi.fn(),
  setComposerDraftText: vi.fn(),
  useComposerDraft: vi.fn(),
}));
vi.mock("./assistant-message", () => ({ prepareAssistantMessage: vi.fn() }));
vi.mock("../../components/ui/Button", () => ({
  Button: () => null,
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: () => null,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("../../components/ui/GlimmerLampDot", () => ({
  GlimmerLampDot: () => null,
}));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: () => null,
}));
vi.mock("../../components/ui/Toolbar", () => ({
  Toolbar: Object.assign(() => null, {
    Button: () => null,
  }),
}));
vi.mock("../../components/ui/useBarInset", () => ({
  useBarOverlap: () => 0,
}));
vi.mock("../layout/workspace/useWorkspaceScrollInsets", () => ({
  useWorkspaceScrollInsets: () => ({}),
}));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => "test-uuid",
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: (props: { children?: ReactNode }) => props.children,
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: () => null,
}));
vi.mock("../../native/v5-workspace-context", () => ({
  NativeWorkspaceTabActivityContext: { Provider: () => null },
}));
vi.mock("../../state/assets", () => ({
  useAssetUrl: () => null,
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {},
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [],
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
vi.mock("../../state/session", () => ({
  environmentSession: {
    preparedConnectionValueAtom: vi.fn(),
  },
  usePreparedConnection: () => ({ _tag: "None" }),
  useEnvironmentScopeDenied: () => false,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/threads", () => ({
  startOpeningEnvironmentThread: vi.fn(),
  threadEnvironment: {
    create: {},
    delete: {},
    dismissUserInput: {},
    interruptTurn: {},
    respondToApproval: {},
    respondToUserInput: {},
    startTurn: {},
  },
  threadFamilies: { mount: vi.fn(), refresh: vi.fn() },
  useEnvironmentThread: () => ({ data: { _tag: "None" } }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {}, userBubbleNativeTextStyle: {} }),
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "default",
    themeAppearance: "light",
    themeVariables: { "--color-primary": "#5B3CE0" },
  }),
}));
vi.mock("../settings/scheduledTaskDraft", () => ({
  scheduledTaskDefaultModel: () => null,
}));
vi.mock("../threads/ComposerCommandPopover", () => ({
  ComposerCommandPopover: () => null,
}));
vi.mock("../threads/PendingApprovalCard", () => ({
  PendingApprovalCard: () => null,
}));
vi.mock("../threads/RainyWindowBackground", () => ({
  RainyWindowBackground: () => null,
}));
vi.mock("../threads/use-composer-command-menu", () => ({
  normalizeMobileSlashCommandText: (text: string) => text,
  useComposerCommandMenu: () => ({
    trigger: null,
    items: [],
    isLoading: false,
    error: null,
    activeIndex: 0,
    onSelectionChange: vi.fn(),
    onSelectItem: vi.fn(),
  }),
}));

vi.mock("./MobileBotHomeSheet", () => ({ MobileBotHomeSheet: () => null }));
vi.mock("../../custom/use-mobile-bots", () => ({
  useMobileBotClient: () => null,
  useMobileBotDirectory: () => [],
}));
vi.mock("../../custom/AssistantAvatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../custom/AssistantAvatar")>()),
  AssistantAvatarSvg: () => null,
}));

import {
  AssistantHubPanel,
  formatAssistantListTime,
  formatDelegatedTaskPreview,
  resolveAssistantThreadRunStartedAtMs,
  resolveGlimmerAvatarVisual,
  SPECIALIST_AVATAR_SLOTS,
} from "../../custom/AssistantHubPanel";
import {
  buildMobileAssistantCards,
  createAssistantPresetDraft,
  SPECIALIST_PRESETS,
} from "../../custom/assistantProfiles";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import {
  buildThreadFeed,
  deriveThreadFeedPresentation,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";
import { buildAssistantCardMenu, buildAssistantHubLookupMaps } from "./assistantHubWorkspaceLogic";
import { ThreadBotActions, useThreadBotActions } from "./ThreadBotActions";
import {
  buildAssistantConversationItems,
  countCrossProjectBoardStatuses,
  formatAssistantUserMessageMarkdown,
  getButlerHeroTonePalette,
  resolveAssistantComposerClosedBottomPad,
  resolveAssistantComposerDispatchMode,
  resolveAssistantComposerPaddingBottom,
  resolveAssistantRuntimeStatus,
  resolveButlerHeroPresentation,
  resolveButlerRunningStartedAtMs,
  resolveFallbackConversationId,
  selectAssistantChatBubbles,
  selectAssistantPendingSubagentTasks,
  shouldRunAssistantElapsedClock,
} from "./AssistantHubWorkspaceView";
import {
  ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX,
  isAssistantScrollNearBottom,
  resolveAssistantStickToBottom,
} from "./use-assistant-conversation-scroll";

type AssistantFeedTestItem =
  | Pick<
      Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>,
      "type" | "messageId" | "text" | "streaming" | "phase"
    >
  | Pick<
      Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
      "type" | "toolName" | "input" | "output"
    >
  | Pick<
      Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
      "type" | "input" | "output" | "exitCode"
    >
  | Pick<
      Extract<OrchestrationV2TurnItem, { type: "notification" }>,
      "type" | "source" | "outcome" | "summary"
    >
  | Pick<Extract<OrchestrationV2TurnItem, { type: "reasoning" }>, "type" | "text" | "streaming">;

const assistantCommand = {
  type: "command_execution",
  input: "check",
  output: "ok",
  exitCode: 0,
} as const;

function assistantMessage(
  id: string,
  text: string,
  phase?: "commentary" | "partial_answer" | "final_answer",
) {
  return {
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
    ...(phase ? { phase } : {}),
  } as const;
}

function buildAssistantFeed(
  items: readonly AssistantFeedTestItem[],
  times: readonly string[] = [],
) {
  return buildThreadFeed(
    items.map((item, position) => {
      const id = TurnItemId.make(`item-${position}`);
      const threadId = ThreadId.make("assistant-thread");
      const time = DateTime.makeUnsafe(`2026-12-01T${times[position] ?? `01:07:0${position}`}Z`);
      return {
        position,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: id,
        item: {
          id,
          threadId,
          runId: RunId.make("same-run"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: position,
          status: "completed",
          title: null,
          startedAt: time,
          completedAt: time,
          updatedAt: time,
          ...item,
        },
      };
    }),
  );
}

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

function readAssistantWorkspaceSource() {
  return [
    "AssistantHubWorkspaceView.tsx",
    "AssistantHubMenus.tsx",
    "AssistantConversationComposer.tsx",
    "AssistantConversationView.tsx",
    "use-assistant-conversation.ts",
    "AssistantConversationSheet.tsx",
    "AssistantMessageAttachments.tsx",
    "assistantHubWorkspaceLogic.ts",
  ]
    .map((file) => NodeFS.readFileSync(NodePath.resolve(__dirname, file), "utf8"))
    .join("\n");
}

describe("AssistantHubWorkspaceView sticky-bottom scroll & runtime phase helpers", () => {
  it("maps assistant actions to iOS menu items and invokes only the selected action", () => {
    const switchConversation = vi.fn();
    const deleteAssistant = vi.fn();
    const menu = buildAssistantCardMenu([
      {
        id: "switch-conversation",
        label: "Switch conversation (2)",
        icon: { ios: "clock.arrow.circlepath", android: "chat" },
        onPress: switchConversation,
      },
      {
        id: "delete-assistant",
        label: "Delete assistant",
        icon: "trash",
        destructive: true,
        onPress: deleteAssistant,
      },
    ]);
    expect(menu.actions).toEqual([
      {
        id: "switch-conversation",
        title: "Switch conversation (2)",
        image: "clock.arrow.circlepath",
      },
      {
        id: "delete-assistant",
        title: "Delete assistant",
        image: "trash",
        attributes: { destructive: true },
      },
    ]);

    menu.onPressAction?.({ nativeEvent: { event: "unknown" } });
    expect(switchConversation).not.toHaveBeenCalled();
    expect(deleteAssistant).not.toHaveBeenCalled();
    menu.onPressAction?.({ nativeEvent: { event: "delete-assistant" } });
    expect(deleteAssistant).toHaveBeenCalledOnce();
    expect(switchConversation).not.toHaveBeenCalled();
    menu.onPressAction?.({ nativeEvent: { event: "switch-conversation" } });
    expect(switchConversation).toHaveBeenCalledOnce();
  });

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
    ).toEqual({ label: "Reconnecting…", tone: "warning", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell(),
        connectionPhase: "offline",
      }),
    ).toEqual({ label: "Offline, waiting for connection", tone: "warning", spinning: false });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({
          hasPendingApprovals: true,
          runtime: makeRuntime("waiting"),
        }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "Waiting for approval…", tone: "waiting", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({
          hasPendingUserInput: true,
          runtime: makeRuntime("waiting"),
        }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "Waiting for your reply…", tone: "waiting", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("starting") }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "Starting…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("queued") }),
        connectionPhase: "connected",
      }),
    ).toEqual({ label: "Queued…", tone: "active", spinning: true });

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
    ).toEqual({ label: "Working…", tone: "active", spinning: true });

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
    ).toEqual({ label: "Replying…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("running") }),
        connectionPhase: "connected",
        feed: [],
      }),
    ).toEqual({ label: "Working…", tone: "active", spinning: true });

    expect(
      resolveAssistantRuntimeStatus({
        threadShell: makeShell({ runtime: makeRuntime("idle") }),
        connectionPhase: "connected",
      }),
    ).toBeNull();
  });

  it("derives semantic butler hero status capsules, friendly error copy, and compact activity time", () => {
    const now = new Date(2026, 10, 30, 15, 30, 0);
    const sameDayIso = new Date(2026, 10, 30, 9, 5, 0).toISOString();
    const olderDayIso = new Date(2026, 10, 28, 18, 20, 0).toISOString();

    expect(
      resolveButlerHeroPresentation({
        mood: "working",
        subtitle: "正在整理本周各项目进展",
        role: "跨项目统筹工作",
        latestActivityAt: sameDayIso,
        runningCount: 1,
        waitingCount: 0,
        errorCount: 0,
        unreadCount: 0,
        connectionPhase: "connected",
        now,
      }),
    ).toEqual({
      statusLabel: "Running",
      statusTone: "running",
      summaryText: "正在整理本周各项目进展",
      timeLabel: "09:05",
    });

    expect(
      resolveButlerHeroPresentation({
        mood: "waiting",
        subtitle: "请确认是否合并分支",
        role: "跨项目统筹工作",
        latestActivityAt: sameDayIso,
        runningCount: 0,
        waitingCount: 1,
        errorCount: 0,
        unreadCount: 0,
        connectionPhase: "connected",
        now,
      }),
    ).toEqual({
      statusLabel: "Needs attention",
      statusTone: "waiting",
      summaryText: "请确认是否合并分支",
      timeLabel: "09:05",
    });

    expect(
      resolveButlerHeroPresentation({
        mood: "error",
        subtitle: "旧的回复摘要",
        role: "跨项目统筹工作",
        latestActivityAt: olderDayIso,
        runningCount: 0,
        waitingCount: 0,
        errorCount: 1,
        unreadCount: 0,
        connectionPhase: "connected",
        now,
      }),
    ).toEqual({
      statusLabel: "Conversation error",
      statusTone: "error",
      summaryText: "Open the conversation to review the last error",
      timeLabel: "Nov 28",
    });

    expect(
      resolveButlerHeroPresentation({
        mood: "idle",
        subtitle: "",
        role: "跨项目统筹工作",
        latestActivityAt: olderDayIso,
        runningCount: 0,
        waitingCount: 0,
        errorCount: 0,
        unreadCount: 0,
        connectionPhase: "offline",
        now,
      }),
    ).toEqual({
      statusLabel: "Connection lost",
      statusTone: "error",
      summaryText: "Open to check the host connection",
      timeLabel: "Nov 28",
    });

    expect(
      resolveButlerHeroPresentation({
        mood: "idle",
        subtitle: "",
        role: "跨项目统筹工作、将具体任务派发到独立会话并汇总进度",
        latestActivityAt: olderDayIso,
        runningCount: 0,
        waitingCount: 0,
        errorCount: 0,
        unreadCount: 0,
        connectionPhase: "connected",
        now,
      }),
    ).toEqual({
      statusLabel: "Ready",
      statusTone: "idle",
      summaryText: "跨项目统筹工作、将具体任务派发到独立会话并汇总进度",
      timeLabel: "Nov 28",
    });
  });

  it("preserves desktop assistant citation links and formats composer context chips for markdown rendering", () => {
    const href = formatAssistantCitationHref({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("message:provider:antigravity:turn:1:assistant:2"),
      text: "优化 Intel Wi-Fi 6E AX211 网卡 + 3 项高级设置",
      start: 0,
      end: 27,
      prefix: "",
      suffix: "",
    });
    const fileRef = formatComposerContextReference({
      kind: "file",
      contextId: ComposerContextId.make("wifi_report"),
      label: "wifi-report.md",
    });

    const formatted = formatAssistantUserMessageMarkdown(
      `[Assistant quote](${href})\n请对照 ${fileRef} 帮我直接执行`,
    );

    expect(formatted).toContain(`[Assistant quote](${href})`);
    expect(formatted).toContain("[wifi-report.md](t3-context://v1/file/wifi_report)");
    expect(formatAssistantUserMessageMarkdown(ATTACHMENT_ONLY_BOOTSTRAP_PROMPT)).toBe("");
    expect(
      formatAssistantUserMessageMarkdown(`Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`),
    ).toBe("");
  });

  it("maps butler hero status tones to frameless glimmer depth tokens across dark and light themes", () => {
    const darkTokens = getGlimmerDepthTokens("dark");
    const lightTokens = getGlimmerDepthTokens("light");

    expect(getButlerHeroTonePalette("running", "dark")).toEqual({
      dotColor: darkTokens.statusLiveColor,
      textColor: darkTokens.statusLiveColor,
      haloBg: darkTokens.statusLiveBg,
    });
    expect(getButlerHeroTonePalette("waiting", "dark")).toEqual({
      dotColor: darkTokens.statusWarnColor,
      textColor: darkTokens.statusWarnColor,
      haloBg: darkTokens.statusWarnBg,
    });
    expect(getButlerHeroTonePalette("error", "light")).toEqual({
      dotColor: lightTokens.statusErrorColor,
      textColor: lightTokens.statusErrorColor,
      haloBg: lightTokens.statusErrorBg,
    });
    expect(getButlerHeroTonePalette("idle", "light")).toEqual({
      dotColor: lightTokens.statusAccentColor,
      textColor: lightTokens.statusAccentColor,
      haloBg: lightTokens.statusAccentBg,
    });
  });

  it("maps butler and specialist avatars onto Fable 5.2 organic shapes and dual-theme palette tokens", () => {
    const darkTokens = getGlimmerDepthTokens("dark");
    const lightTokens = getGlimmerDepthTokens("light");

    const butlerDark = resolveGlimmerAvatarVisual({ preset: "butler", appearance: "dark" });
    expect(butlerDark.shape.id).toBe("squircle");
    expect(butlerDark.fillColor).toBe(darkTokens.avatarPalette.violet);
    expect(butlerDark.eyeColor).toBe(darkTokens.bg);

    const butlerSheetLight = resolveGlimmerAvatarVisual({
      preset: "butler",
      appearance: "light",
      eyeColor: lightTokens.sheet,
    });
    expect(butlerSheetLight.fillColor).toBe(lightTokens.avatarPalette.violet);
    expect(butlerSheetLight.eyeColor).toBe(lightTokens.sheet);

    const specialistVisuals = SPECIALIST_PRESETS.map((preset) =>
      resolveGlimmerAvatarVisual({ preset, appearance: "dark" }),
    );
    expect(specialistVisuals.map((item) => item.shape.id)).toEqual([
      "hex",
      "capsule",
      "teardrop",
      "star",
      "cloud",
      "clover",
    ]);
    expect(specialistVisuals.map((item) => item.fillColor)).toEqual([
      darkTokens.avatarPalette.green,
      darkTokens.avatarPalette.coral,
      darkTokens.avatarPalette.rose,
      darkTokens.avatarPalette.olive,
      darkTokens.avatarPalette.teal,
      darkTokens.avatarPalette.sky,
    ]);

    const indexedCustomVisuals = SPECIALIST_AVATAR_SLOTS.map((_, index) =>
      resolveGlimmerAvatarVisual({ slotIndex: index, appearance: "light" }),
    );
    expect(new Set(indexedCustomVisuals.map((item) => item.shape.id)).size).toBe(6);
    expect(new Set(indexedCustomVisuals.map((item) => item.fillColor)).size).toBe(6);
  });

  it("resolves live running clock start timestamps and formats concise Chinese list activity time", () => {
    const runningThread = makeShell({
      runtime: {
        ...makeRuntime("running"),
        activityStartedAt: "2026-11-30T05:00:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-1"),
        status: "running",
        requestedAt: "2026-11-30T04:59:00.000Z",
        startedAt: "2026-11-30T05:01:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    expect(resolveAssistantThreadRunStartedAtMs(runningThread)).toBe(
      Date.parse("2026-11-30T05:00:00.000Z"),
    );

    const delegatedThread = makeShell({
      id: ThreadId.make("delegated-1"),
      runtime: makeRuntime("running"),
      updatedAt: "2026-11-30T05:05:00.000Z",
    });
    const idleButler = makeShell({ runtime: makeRuntime("idle") });
    expect(
      resolveButlerRunningStartedAtMs({
        history: [idleButler],
        delegatedTasks: [
          {
            key: "env-1:delegated-1",
            thread: delegatedThread,
            assistant: idleButler,
            status: "running",
            unread: false,
          },
        ],
      }),
    ).toBe(Date.parse("2026-11-30T00:00:00.000Z"));

    expect(
      resolveButlerRunningStartedAtMs({
        history: [idleButler],
        delegatedTasks: [],
      }),
    ).toBeNull();

    const nowMs = new Date(2026, 10, 30, 15, 30, 0).getTime();
    expect(formatAssistantListTime(new Date(nowMs - 20_000).toISOString(), nowMs)).toBe("刚刚");
    expect(formatAssistantListTime(new Date(nowMs - 5 * 60_000).toISOString(), nowMs)).toBe(
      "5 分钟前",
    );
    expect(formatAssistantListTime(new Date(nowMs - 3 * 3_600_000).toISOString(), nowMs)).toBe(
      "3 小时前",
    );
    expect(formatAssistantListTime(new Date(2026, 10, 29, 10, 0, 0).toISOString(), nowMs)).toBe(
      "昨天",
    );
    expect(formatAssistantListTime(new Date(2026, 10, 27, 10, 0, 0).toISOString(), nowMs)).toBe(
      "周五",
    );
    expect(formatAssistantListTime(new Date(2026, 10, 20, 10, 0, 0).toISOString(), nowMs)).toBe(
      "11月20日",
    );
  });

  it("supports steer and queue follow-ups while running and eliminates keyboard bottom gap", () => {
    expect(
      resolveAssistantComposerDispatchMode({
        runtimeActive: false,
        activeRunStatus: null,
        preferredFollowUp: "steer",
      }),
    ).toBeUndefined();
    expect(
      resolveAssistantComposerDispatchMode({
        runtimeActive: true,
        activeRunStatus: "running",
        preferredFollowUp: "steer",
      }),
    ).toBe("steer");
    expect(
      resolveAssistantComposerDispatchMode({
        runtimeActive: true,
        activeRunStatus: "running",
        preferredFollowUp: "queue",
      }),
    ).toBe("queue");
    expect(
      resolveAssistantComposerDispatchMode({
        runtimeActive: true,
        activeRunStatus: "preparing",
        preferredFollowUp: "steer",
      }),
    ).toBe("queue");

    const closedPadResting = resolveAssistantComposerClosedBottomPad({
      mode: "workspace",
      bottomInset: 34,
      workspaceBottomClearance: 114,
      liveKeyboardHeight: 0,
    });
    expect(closedPadResting).toBe(114);

    // When iOS opens a 336px keyboard, workspaceBottomClearance jumps to 416px (64 + 336 + 16).
    // Stripping liveKeyboardHeight and interpolating by keyboardProgress prevents an 80px gap.
    const closedPadWhileOpen = resolveAssistantComposerClosedBottomPad({
      mode: "workspace",
      bottomInset: 34,
      workspaceBottomClearance: 416,
      liveKeyboardHeight: 336,
    });
    expect(closedPadWhileOpen).toBe(80);
    expect(
      resolveAssistantComposerPaddingBottom({
        closedBottomPad: closedPadResting,
        keyboardHeight: 0,
        keyboardProgress: 0,
      }),
    ).toBe(114);
    expect(
      resolveAssistantComposerPaddingBottom({
        closedBottomPad: closedPadWhileOpen,
        keyboardHeight: 336,
        keyboardProgress: 1,
      }),
    ).toBe(344);
  });

  it("labels both butlers and both specialists when two computers use the same assistant names", () => {
    const windows = EnvironmentId.make("windows");
    const mac = EnvironmentId.make("mac");
    const environments = [
      { environmentId: windows, label: "DESKTOP-GKL51MT" },
      { environmentId: mac, label: "Mac mini" },
    ];
    const { environmentLabelById } = buildAssistantHubLookupMaps({ environments, projects: [] });
    const threads = environments.flatMap(({ environmentId }) => [
      makeShell({
        environmentId,
        id: ThreadId.make("butler"),
        title: "大管家",
        assistantProfile: createAssistantPresetDraft("butler").profile,
      }),
      makeShell({
        environmentId,
        id: ThreadId.make("researcher"),
        title: "情报员",
        assistantProfile: createAssistantPresetDraft("intelligence").profile,
      }),
    ]);
    const renderCards = (environmentId: EnvironmentId | null) =>
      renderToStaticMarkup(
        createElement(AssistantHubPanel, {
          appearance: "dark",
          showMachineLabels: true,
          environmentLabelById,
          precomputedData: buildMobileAssistantCards({
            threads,
            environmentId,
            includeUninstalledPresets: false,
          }),
        }),
      );

    const all = renderCards(null);
    for (const { label } of environments) {
      expect(all).toContain(`aria-label="大管家 · ${label}"`);
      expect(all).toContain(`aria-label="情报员 · ${label}"`);
      expect(all.match(new RegExp(`>${label}<`, "g"))).toHaveLength(2);
    }
    const selected = renderCards(mac);
    expect(selected).toContain('aria-label="大管家 · Mac mini"');
    expect(selected).toContain('aria-label="情报员 · Mac mini"');
    expect(selected).not.toContain("DESKTOP-GKL51MT");
  });

  it("puts assistant actions in the iOS conversation menu without rendering the floating action bar", () => {
    const assistant = makeShell({ assistantProfile: createAssistantPresetDraft("butler").profile });
    const Probe = () => {
      const actions = useThreadBotActions(assistant);
      if (!actions) throw new Error("Expected assistant actions");
      expect(actions.menuItems.map(({ title }) => title)).toEqual([
        "New conversation",
        "Conversation history",
        "Files & rules",
        "Edit settings",
      ]);
      return createElement(ThreadBotActions, { thread: assistant, actions, onPrompt: vi.fn() });
    };

    const markup = renderToStaticMarkup(createElement(Probe));
    expect(markup).toBe("");
    const detailSource = NodeFS.readFileSync(
      NodePath.resolve(__dirname, "../threads/ThreadDetailScreen.tsx"),
      "utf8",
    );
    expect(detailSource).toMatch(
      /const conversationTools[^\n]* = \[\s*\.\.\.\(assistantActions\?\.menuItems/,
    );
    expect(detailSource).toContain("conversationTools={conversationTools}");
  });

  it("enforces frameless Teal Glimmer constraints with zero looping animations or legacy card shells", () => {
    const workspaceSource = readAssistantWorkspaceSource();
    const panelSource = NodeFS.readFileSync(
      NodePath.resolve(__dirname, "../../custom/AssistantHubPanel.tsx"),
      "utf8",
    );
    const combined = `${workspaceSource}\n${panelSource}`;

    expect(combined).not.toContain("Animated.loop");
    expect(combined).not.toContain("withRepeat");
    expect(combined).not.toContain("getGlimmerDepthCardStyle");
    expect(combined).not.toContain("rgba(18, 21, 40");
    expect(combined).not.toContain("rgba(170, 184, 232");
    expect(combined).not.toContain("#7692FF");
  });

  it("folds explicit pre-tool commentary only when that response has a later answer", () => {
    const feed = buildAssistantFeed([
      assistantMessage("commentary", "我正在核实线上状态。", "commentary"),
      assistantCommand,
      assistantMessage("final", "线上状态正常。", "final_answer"),
      assistantMessage("last-commentary", "我再查下公网。", "commentary"),
      assistantCommand,
    ]);
    expect(selectAssistantChatBubbles(feed).map((entry) => entry.id)).toEqual([
      "final",
      "last-commentary",
    ]);

    const workspaceSource = readAssistantWorkspaceSource();
    expect(workspaceSource).not.toContain("正在思考");
    expect(workspaceSource).not.toContain("正在执行工具");
    expect(workspaceSource).not.toContain("处理了 ");
    expect(workspaceSource).toContain("<PendingApprovalCard");
    expect(workspaceSource).toContain("<ComposerCommandPopover");
    expect(workspaceSource).toContain("threadEnvironment.delete");
    expect(workspaceSource).toContain("assistantConversationOf");
  });

  it.each(["html-render", "mcp-app"] as const)(
    "keeps the %s card and both replies when background work wakes the same run",
    (card) => {
      const tool =
        card === "html-render"
          ? {
              toolName: "t3-code.html_render",
              output: { htmlRender: { attachmentId: "report", title: "运行报告", height: 320 } },
            }
          : {
              toolName: "reports.summary",
              output: {
                t3McpApp: {
                  attachmentId: "report",
                  server: "reports",
                  tool: "summary",
                  resourceUri: "ui://reports/summary",
                },
              },
            };
      const intro = assistantMessage("intro", "报告放在下面。", "commentary");
      const report = { type: "dynamic_tool", input: {}, ...tool } as const;
      const thought = { type: "reasoning", text: "检查报告里的数字。", streaming: false } as const;
      const reportReply = assistantMessage("assistant:14", "主要结论。".repeat(164) + "核实完毕");
      const wake = {
        type: "notification",
        source: { kind: "background_task" },
        outcome: "completed",
        summary: "后台命令已完成",
      } as const;
      const followUp = assistantMessage("assistant:15", "后台命令已完成。");
      const feed = buildAssistantFeed(
        [intro, report, thought, reportReply, wake, followUp],
        ["01:06:55", "01:07:00", "01:07:02", "01:07:05", "01:14:00", "01:14:05"],
      );

      expect(
        selectAssistantChatBubbles(feed).map((entry) =>
          entry.type === "message" ? entry.id : entry.type,
        ),
      ).toEqual(["intro", card, "assistant:14", "assistant:15"]);

      const zenRows = (entries: ReadonlyArray<ThreadFeedEntry>) =>
        deriveThreadFeedPresentation(entries, null, new Set(), undefined, null, false, undefined, {
          toolCallVisibility: "zen",
          revealedMessageId: null,
        })
          .filter((entry) => entry.type === card || entry.type === "message")
          .map((entry) => (entry.type === "message" ? entry.id : entry.type));
      expect(zenRows(feed)).toEqual([card, "assistant:14", "assistant:15"]);
      expect(
        zenRows(buildAssistantFeed([intro, report, wake, thought, reportReply, followUp])),
      ).toEqual([card, "assistant:15"]);
    },
  );

  it("keeps commentary if a same-run notification starts the next response", () => {
    const feed = buildAssistantFeed([
      assistantMessage("first", "我等命令执行完。", "commentary"),
      assistantCommand,
      {
        type: "notification",
        source: { kind: "background_task" },
        outcome: "completed",
        summary: "后台命令已完成",
      },
      assistantMessage("second", "后台结果已收到。"),
    ]);
    expect(selectAssistantChatBubbles(feed).map((entry) => entry.id)).toEqual(["first", "second"]);
  });

  it.each(["final_answer", "partial_answer", undefined] as const)(
    "keeps a reply with phase %s even when another tool and reply follow immediately",
    (phase) => {
      const feed = buildAssistantFeed([
        assistantMessage("first", "第一项已完成。", phase),
        assistantCommand,
        assistantMessage("second", "第二项也完成了。"),
      ]);
      expect(selectAssistantChatBubbles(feed).map((entry) => entry.id)).toEqual([
        "first",
        "second",
      ]);
    },
  );

  it("preserves attachment-only user/assistant messages and never collapses attachment replies", () => {
    const run1 = RunId.make("run-attach-1");
    const feed: ThreadFeedEntry[] = [
      {
        type: "message",
        id: "u-img-only",
        createdAt: "2026-12-01T04:30:00.000Z",
        message: {
          id: MessageId.make("u-img-only"),
          role: "user",
          text: "   ",
          attachments: [
            {
              type: "image",
              id: "img-1",
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 2048,
            },
          ],
          runId: run1,
          streaming: false,
          visibility: "local",
          sourceThreadId: ThreadId.make("thread-1"),
          createdAt: "2026-12-01T04:30:00.000Z",
          updatedAt: "2026-12-01T04:30:00.000Z",
        },
      },
      {
        type: "message",
        id: "a-file-only",
        createdAt: "2026-12-01T04:30:05.000Z",
        message: {
          id: MessageId.make("a-file-only"),
          role: "assistant",
          text: "",
          attachments: [
            {
              type: "file",
              id: "file-1",
              name: "report.pdf",
              mimeType: "application/pdf",
              sizeBytes: 4096,
            },
          ],
          runId: run1,
          streaming: false,
          visibility: "local",
          sourceThreadId: ThreadId.make("thread-1"),
          createdAt: "2026-12-01T04:30:05.000Z",
          updatedAt: "2026-12-01T04:30:05.000Z",
        },
      },
      {
        type: "message",
        id: "a-after-file",
        createdAt: "2026-12-01T04:30:09.000Z",
        message: {
          id: MessageId.make("a-after-file"),
          role: "assistant",
          text: "已生成报告 PDF。",
          attachments: [],
          runId: run1,
          streaming: false,
          visibility: "local",
          sourceThreadId: ThreadId.make("thread-1"),
          createdAt: "2026-12-01T04:30:09.000Z",
          updatedAt: "2026-12-01T04:30:09.000Z",
        },
      },
    ];

    expect(selectAssistantChatBubbles(feed).map((entry) => entry.id)).toEqual([
      "u-img-only",
      "a-file-only",
      "a-after-file",
    ]);
  });

  it("detects pending subagent tasks and gates the 1s elapsed clock when leaving or backgrounding", () => {
    const parentId = ThreadId.make("assistant-root");
    const childApproval = makeShell({
      id: ThreadId.make("child-approval"),
      title: "部署子任务",
      lineage: {
        parentThreadId: parentId,
        relationshipToParent: "subagent",
        rootThreadId: parentId,
        sideChat: false,
        workflowStep: false,
      },
      hasPendingApprovals: true,
    });
    const childInput = makeShell({
      id: ThreadId.make("child-input"),
      title: "配置确认",
      delegatedFrom: {
        environmentId: EnvironmentId.make("env-1"),
        threadId: parentId,
        title: "常驻管家",
      },
      hasPendingUserInput: true,
    });

    expect(
      selectAssistantPendingSubagentTasks({
        environmentId: EnvironmentId.make("env-1"),
        assistantThreadId: parentId,
        conversationThreadId: parentId,
        threads: [childApproval, childInput],
      }),
    ).toEqual([
      {
        environmentId: EnvironmentId.make("env-1"),
        threadId: "child-approval",
        title: "部署子任务",
        kind: "approval",
      },
      {
        environmentId: EnvironmentId.make("env-1"),
        threadId: "child-input",
        title: "配置确认",
        kind: "user_input",
      },
    ]);

    expect(
      shouldRunAssistantElapsedClock({
        focused: true,
        appActive: true,
        hasLiveRunningClock: true,
        connectionPhase: "connected",
      }),
    ).toBe(true);
    expect(
      shouldRunAssistantElapsedClock({
        focused: false,
        appActive: true,
        hasLiveRunningClock: true,
        connectionPhase: "connected",
      }),
    ).toBe(false);
    expect(
      shouldRunAssistantElapsedClock({
        focused: true,
        appActive: false,
        hasLiveRunningClock: true,
        connectionPhase: "connected",
      }),
    ).toBe(false);
    expect(
      shouldRunAssistantElapsedClock({
        focused: true,
        appActive: true,
        hasLiveRunningClock: true,
        connectionPhase: "offline",
      }),
    ).toBe(false);
  });

  it("opens assistants and their history in the dedicated native chat", () => {
    const stackSource = NodeFS.readFileSync(NodePath.resolve(__dirname, "../../Stack.tsx"), "utf8");
    const workspaceSource = readAssistantWorkspaceSource();
    expect(stackSource).toContain("AssistantChat: createNativeStackScreen");
    expect(stackSource).toContain("AssistantChatRouteScreen");
    expect(workspaceSource).toContain('StackActions.push("AssistantChat"');
    expect(workspaceSource).toContain('StackActions.push("Thread"');
    expect(workspaceSource).toContain(
      "openAssistantChat(payload.environmentId, payload.threadId, payload.latestConversationId)",
    );
    expect(workspaceSource).toContain(
      "openAssistantChat(assistant.environmentId, String(assistant.id), conversationId)",
    );
    expect(workspaceSource).not.toContain("setActiveChat(");
  });

  it("dismisses the keyboard when dragging without capturing selection gestures on messages", () => {
    const workspaceSource = readAssistantWorkspaceSource();
    expect(workspaceSource).toContain(
      'keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}',
    );
    expect(workspaceSource).toContain('<View className="items-end">');
    expect(workspaceSource).toContain("<View style={{ gap: 8 }}>");
  });

  it("supports switching, sorting, and deleting non-root assistant conversations across chat header, native Sheet, and hub long-press", () => {
    const nowMs = Date.parse("2026-12-02T12:00:00.000Z");
    const envId = EnvironmentId.make("env-1");
    const rootId = ThreadId.make("assistant-root");
    const childNewId = ThreadId.make("conv-new");
    const childOldId = ThreadId.make("conv-old");
    const deletedChildId = ThreadId.make("conv-deleted");
    const archivedChildId = ThreadId.make("conv-archived");

    const shells = [
      makeShell({
        environmentId: envId,
        id: rootId,
        title: "常驻管家",
        createdAt: "2026-12-01T08:00:00.000Z",
        updatedAt: "2026-12-02T11:50:00.000Z",
        assistantReply: {
          text: "主对话最新结论",
          updatedAt: "2026-12-02T11:55:00.000Z",
        },
      }),
      makeShell({
        environmentId: envId,
        id: childNewId,
        title: "修复历史对话切换",
        assistantConversationOf: rootId,
        createdAt: "2026-12-02T11:00:00.000Z",
        updatedAt: "2026-12-02T11:59:30.000Z",
        latestUserMessageAt: "2026-12-02T11:59:30.000Z",
        runtime: makeRuntime("running"),
      }),
      makeShell({
        environmentId: envId,
        id: childOldId,
        title: "旧话题讨论",
        assistantConversationOf: rootId,
        createdAt: "2026-12-01T09:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        hasPendingUserInput: true,
      }),
      makeShell({
        environmentId: envId,
        id: deletedChildId,
        title: "已删除子对话",
        assistantConversationOf: rootId,
        deletedAt: "2026-12-02T11:59:50.000Z",
        updatedAt: "2026-12-02T11:59:50.000Z",
      }),
      makeShell({
        environmentId: envId,
        id: archivedChildId,
        title: "已归档子对话",
        assistantConversationOf: rootId,
        archivedAt: "2026-12-02T11:59:50.000Z",
        updatedAt: "2026-12-02T11:59:50.000Z",
      }),
    ];

    const conversations = buildAssistantConversationItems({
      threads: shells,
      environmentId: envId,
      assistantThreadId: String(rootId),
      assistantName: "常驻管家",
      nowMs,
    });

    expect(conversations.map((item) => item.id)).toEqual([
      String(childNewId),
      String(rootId),
      String(childOldId),
    ]);
    expect(conversations.map((item) => item.title)).toEqual([
      "修复历史对话切换",
      "主对话",
      "旧话题讨论",
    ]);
    expect(conversations.map((item) => item.status)).toEqual(["running", "idle", "waiting"]);
    expect(conversations.map((item) => item.isRoot)).toEqual([false, true, false]);
    expect(conversations[0]?.relativeTime).toBe("刚刚");
    expect(conversations[1]?.relativeTime).toBe("5 分钟前");

    // Deleting the active conversation switches cleanly to the next newest remaining conversation (root).
    expect(
      resolveFallbackConversationId({
        conversations,
        currentConversationId: String(childNewId),
        deletedConversationId: String(childNewId),
        assistantThreadId: String(rootId),
      }),
    ).toBe(String(rootId));

    // Deleting a background conversation keeps the currently opened conversation active.
    expect(
      resolveFallbackConversationId({
        conversations,
        currentConversationId: String(childNewId),
        deletedConversationId: String(childOldId),
        assistantThreadId: String(rootId),
      }),
    ).toBe(String(childNewId));

    const workspaceSource = readAssistantWorkspaceSource();

    expect(workspaceSource).toContain('import { Sheet } from "../../components/ui/Sheet";');
    expect(workspaceSource).toContain("clock.arrow.circlepath");
    expect(workspaceSource).toContain('accessibilityLabel: gt("Switch conversation")');
    expect(workspaceSource).toContain("badgeText: conversationCountBadge");
    expect(workspaceSource).toMatch(/id: "conversations",[\s\S]*?onPress: openConversationSheet,/);
    expect(workspaceSource).toContain("Switch conversation ({count})");
    expect(workspaceSource).toContain("Conversation history · {count}");
    expect(workspaceSource).toContain("主对话");
    expect(workspaceSource).toContain("<AssistantConversationSheet");
    expect(workspaceSource).toContain("onSwitchConversation: switchAssistantConversation");
    expect(workspaceSource).toContain("setParams({ conversationThreadId })");
  });

  it("filters cross-project status counts by active environment and excludes deleted or archived threads", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const threads: ReadonlyArray<EnvironmentThreadShell> = [
      makeShell({
        environmentId: envA,
        id: ThreadId.make("t-running"),
        runtime: {
          status: "running",
          activeRunId: RunId.make("run-1"),
          providerInstanceId: ProviderInstanceId.make("prov-1"),
          providerName: "Claude",
          lastError: null,
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      }),
      makeShell({
        environmentId: envA,
        id: ThreadId.make("t-needs-you"),
        hasPendingApprovals: true,
      }),
      makeShell({
        environmentId: envA,
        id: ThreadId.make("t-deleted"),
        hasPendingApprovals: true,
        deletedAt: "2026-12-01T00:05:00.000Z",
      }),
      makeShell({
        environmentId: envA,
        id: ThreadId.make("t-archived"),
        archivedAt: "2026-12-01T00:05:00.000Z",
      }),
      makeShell({
        environmentId: envB,
        id: ThreadId.make("t-other-env"),
        hasPendingApprovals: true,
      }),
    ];

    expect(countCrossProjectBoardStatuses(threads, envA)).toEqual({
      needs_you: 1,
      running: 1,
      error: 0,
      done: 0,
    });
    expect(countCrossProjectBoardStatuses(threads, null)).toEqual({
      needs_you: 2,
      running: 1,
      error: 0,
      done: 0,
    });
  });

  it("includes project title and multi-host label in delegated task previews", () => {
    expect(
      formatDelegatedTaskPreview({
        statusLabel: "Running",
        projectTitle: "stardust",
        environmentLabel: "Mac mini",
        replyText: "Checking narrow layout",
      }),
    ).toBe("Running · stardust · Mac mini · Checking narrow layout");

    expect(
      formatDelegatedTaskPreview({
        statusLabel: "Done",
        projectTitle: "stardust",
        environmentLabel: null,
        replyText: null,
      }),
    ).toBe("Done · stardust");
  });
});
