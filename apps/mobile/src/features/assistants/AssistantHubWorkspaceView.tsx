/* oxlint-disable t3code/no-untranslated-copy -- custom mobile assistant hub workspace view intentionally renders concise Chinese UI copy */
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  MessageId,
  ThreadId,
  type AssistantPreset,
  type ModelSelection,
  type OrchestrationV2RunStatus,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { Effect } from "effect";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from "react-native";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { GlimmerHeaderTitle } from "../../components/ui/GlimmerHeaderTitle";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { Toolbar } from "../../components/ui/Toolbar";
import { useBarOverlap } from "../../components/ui/useBarInset";
import {
  AssistantAvatarSvg,
  AssistantHubPanel,
  resolveAssistantThreadRunStartedAtMs,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom/AssistantHubPanel";
import {
  buildMobileAssistantCards,
  collectMobileAssistantFamilyRoots,
  createAssistantPresetDraft,
  type AssistantMood,
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
} from "../../custom/assistantProfiles";
import { resolveCustomServerConnectionFromPrepared } from "../../custom/customHttp";
import { classifyBoardStatus } from "../../custom/panoramicBoard";
import {
  pushMobileAssistantReadWatermarks,
  recordMobileAssistantVisits,
  syncMobileAssistantReadWatermarks,
  useMobileAssistantVisits,
} from "../../custom/personalSyncClient";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import {
  formatGlimmerClockDuration,
  getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import {
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, useThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import {
  environmentSession,
  useEnvironmentScopeDenied,
  usePreparedConnection,
} from "../../state/session";
import { uploadComposerAttachmentShared } from "../../state/composer-attachment-uploads";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import {
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { prepareAssistantMessage } from "./assistant-message";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

export interface ActiveMobileAssistantChat {
  readonly environmentId: EnvironmentId;
  readonly assistantThreadId: string;
  readonly conversationThreadId: string;
  readonly name: string;
  readonly role: string;
  readonly preset?: AssistantPreset | undefined;
  readonly isButler: boolean;
}

export type ButlerHeroStatusTone = "running" | "waiting" | "error" | "unread" | "idle";

export interface ButlerHeroPresentation {
  readonly statusLabel: string;
  readonly statusTone: ButlerHeroStatusTone;
  readonly summaryText: string;
  readonly timeLabel: string;
}

export interface ButlerHeroPresentationInput {
  readonly mood: AssistantMood;
  readonly subtitle: string;
  readonly role: string;
  readonly latestActivityAt: string;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
  readonly connectionPhase?: EnvironmentConnectionPhase | null | undefined;
  readonly now?: Date | undefined;
}

function formatCompactActivityTime(iso: string, now: Date = new Date()): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    const hours = String(parsed.getHours()).padStart(2, "0");
    const minutes = String(parsed.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
  }
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
}

export function resolveButlerHeroPresentation(
  input: ButlerHeroPresentationInput,
): ButlerHeroPresentation {
  const cleanedSubtitle = input.subtitle.replace(/\s+/g, " ").trim();
  const cleanedRole = input.role.replace(/\s+/g, " ").trim();
  const defaultSummary = cleanedSubtitle || cleanedRole || "跨项目统筹任务与进度，轻点开始对话";
  const timeLabel = formatCompactActivityTime(input.latestActivityAt, input.now);

  if (input.connectionPhase === "offline" || input.connectionPhase === "error") {
    return {
      statusLabel: "连接中断",
      statusTone: "error",
      summaryText:
        input.mood === "error" || input.errorCount > 0
          ? "上次会话异常，轻点查看与恢复"
          : "主机连接中断，轻点查看与恢复",
      timeLabel,
    };
  }

  if (input.mood === "waiting" || input.waitingCount > 0) {
    return {
      statusLabel: "待确认",
      statusTone: "waiting",
      summaryText: cleanedSubtitle || cleanedRole || "有待确认事项，轻点查看处理",
      timeLabel,
    };
  }

  if (input.mood === "error" || input.errorCount > 0) {
    return {
      statusLabel: "会话异常",
      statusTone: "error",
      summaryText: "上次会话异常，轻点查看与恢复",
      timeLabel,
    };
  }

  if (input.mood === "working" || input.runningCount > 0) {
    return {
      statusLabel: "运行中",
      statusTone: "running",
      summaryText: cleanedSubtitle || cleanedRole || "正在统筹处理任务，轻点查看进度",
      timeLabel,
    };
  }

  if (input.mood === "unread" || input.unreadCount > 0) {
    return {
      statusLabel: input.unreadCount > 1 ? `${input.unreadCount} 条未读` : "有新动态",
      statusTone: "unread",
      summaryText: cleanedSubtitle || cleanedRole || "有新的回复动态，轻点查看",
      timeLabel,
    };
  }

  return {
    statusLabel: "随时待命",
    statusTone: "idle",
    summaryText: defaultSummary,
    timeLabel,
  };
}

export interface ButlerHeroTonePalette {
  readonly dotColor: string;
  readonly textColor: string;
  readonly haloBg: string;
}

export function getButlerHeroTonePalette(
  tone: ButlerHeroStatusTone,
  appearance: MobileThemeAppearance,
): ButlerHeroTonePalette {
  const tokens = getGlimmerDepthTokens(appearance);
  switch (tone) {
    case "running":
      return {
        dotColor: tokens.statusLiveColor,
        textColor: tokens.statusLiveColor,
        haloBg: tokens.statusLiveBg,
      };
    case "waiting":
      return {
        dotColor: tokens.statusWarnColor,
        textColor: tokens.statusWarnColor,
        haloBg: tokens.statusWarnBg,
      };
    case "error":
      return {
        dotColor: tokens.statusErrorColor,
        textColor: tokens.statusErrorColor,
        haloBg: tokens.statusErrorBg,
      };
    case "unread":
    case "idle":
    default:
      return {
        dotColor: tokens.statusAccentColor,
        textColor: tokens.statusAccentColor,
        haloBg: tokens.statusAccentBg,
      };
  }
}

function isAssistantThreadRunning(thread: MobileAssistantThread): boolean {
  const runtimeStatus = thread.runtime?.status ?? null;
  const runStatus = thread.latestRun?.status ?? null;
  return (
    runtimeStatus === "preparing" ||
    runtimeStatus === "queued" ||
    runtimeStatus === "starting" ||
    runtimeStatus === "running" ||
    runStatus === "preparing" ||
    runStatus === "queued" ||
    runStatus === "starting" ||
    runStatus === "running"
  );
}

export function resolveButlerRunningStartedAtMs(input: {
  readonly history: ReadonlyArray<MobileAssistantThread>;
  readonly delegatedTasks: ReadonlyArray<DelegatedAssistantTaskItem>;
}): number | null {
  let earliestMs: number | null = null;
  for (const thread of input.history) {
    if (!isAssistantThreadRunning(thread)) continue;
    const startedAtMs = resolveAssistantThreadRunStartedAtMs(thread);
    if (startedAtMs !== null && (earliestMs === null || startedAtMs < earliestMs)) {
      earliestMs = startedAtMs;
    }
  }
  if (earliestMs !== null) return earliestMs;

  for (const task of input.delegatedTasks) {
    if (task.status !== "running") continue;
    const startedAtMs = resolveAssistantThreadRunStartedAtMs(task.thread);
    if (startedAtMs !== null && (earliestMs === null || startedAtMs < earliestMs)) {
      earliestMs = startedAtMs;
    }
  }
  return earliestMs;
}

function formatMessageTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) return `${hours}:${minutes}`;
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日 ${hours}:${minutes}`;
}

export const ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX = 72;

export interface AssistantScrollMetrics {
  readonly contentOffsetY: number;
  readonly layoutHeight: number;
  readonly contentHeight: number;
  readonly thresholdPx?: number | undefined;
}

export function isAssistantScrollNearBottom(metrics: AssistantScrollMetrics): boolean {
  const threshold = metrics.thresholdPx ?? ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX;
  const distanceFromBottom =
    metrics.contentHeight - (metrics.contentOffsetY + metrics.layoutHeight);
  return distanceFromBottom <= threshold;
}

export function resolveAssistantStickToBottom(input: {
  readonly currentStick: boolean;
  readonly nearBottom: boolean;
  readonly userDragging: boolean;
  readonly contentOffsetY: number;
  readonly previousOffsetY: number;
}): boolean {
  if (input.nearBottom) return true;
  if (input.userDragging || input.contentOffsetY < input.previousOffsetY - 2) {
    return false;
  }
  return input.currentStick;
}

export interface AssistantRuntimeStatusInput {
  readonly threadShell: EnvironmentThreadShell | null | undefined;
  readonly activeRunStatus?: OrchestrationV2RunStatus | null | undefined;
  readonly pendingRequestKind?: "approval" | "user_input" | null | undefined;
  readonly connectionPhase?: EnvironmentConnectionPhase | null | undefined;
  readonly feed?: ReadonlyArray<ThreadFeedEntry> | undefined;
}

export interface AssistantRuntimeStatusPresentation {
  readonly label: string;
  readonly tone: "active" | "waiting" | "warning";
  readonly spinning: boolean;
}

function isRunStatusActive(status: OrchestrationV2RunStatus | null | undefined): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function resolveLiveFeedPhaseLabel(
  feed: ReadonlyArray<ThreadFeedEntry> | undefined,
): string | null {
  if (!feed || feed.length === 0) return null;
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (!entry) continue;
    if (entry.type === "message" && entry.message.role === "assistant" && entry.message.streaming) {
      return "正在输出回复…";
    }
    if (entry.type === "thinking" && entry.providerStartingLabel) {
      return "正在启动…";
    }
  }
  return null;
}

export function resolveAssistantRuntimeStatus(
  input: AssistantRuntimeStatusInput,
): AssistantRuntimeStatusPresentation | null {
  if (input.connectionPhase === "reconnecting") {
    return { label: "重连中…", tone: "warning", spinning: true };
  }
  if (input.connectionPhase === "connecting") {
    return { label: "连接主机中…", tone: "warning", spinning: true };
  }
  if (input.connectionPhase === "offline") {
    return { label: "当前已离线，等待网络恢复", tone: "warning", spinning: false };
  }
  if (input.connectionPhase === "error") {
    return { label: "连接中断，等待重连…", tone: "warning", spinning: false };
  }

  const pendingApproval =
    input.pendingRequestKind === "approval" ||
    input.threadShell?.hasPendingApprovals === true ||
    input.threadShell?.pendingSubagentRequest === "approval";
  if (pendingApproval) {
    return { label: "等待审批…", tone: "waiting", spinning: true };
  }

  const pendingUserInput =
    input.pendingRequestKind === "user_input" ||
    input.threadShell?.hasPendingUserInput === true ||
    input.threadShell?.pendingSubagentRequest === "user_input";
  if (pendingUserInput) {
    return { label: "等待你的回复…", tone: "waiting", spinning: true };
  }

  const boardStatus = input.threadShell ? classifyBoardStatus(input.threadShell) : null;
  const runtimeActive =
    threadRuntimeIsActive(input.threadShell?.runtime) ||
    isRunStatusActive(input.activeRunStatus) ||
    boardStatus?.status === "running";
  if (!runtimeActive) {
    return null;
  }

  const phase = input.threadShell?.runtime?.status ?? input.activeRunStatus ?? null;
  if (phase === "preparing") {
    return { label: "准备环境中…", tone: "active", spinning: true };
  }
  if (phase === "starting") {
    return { label: "正在启动…", tone: "active", spinning: true };
  }
  if (phase === "queued") {
    return { label: "排队等待中…", tone: "active", spinning: true };
  }
  if (phase === "waiting" || input.threadShell?.blockedOnThreadWait === true) {
    return { label: "等待响应中…", tone: "waiting", spinning: true };
  }

  const liveFeedPhase = resolveLiveFeedPhaseLabel(input.feed);
  if (liveFeedPhase !== null) {
    return { label: liveFeedPhase, tone: "active", spinning: true };
  }

  if (phase === "running") {
    return { label: "正在处理…", tone: "active", spinning: true };
  }
  if (boardStatus?.status === "running") {
    return { label: `${boardStatus.label}…`, tone: "active", spinning: true };
  }
  return { label: "正在处理…", tone: "active", spinning: true };
}

export type MobileChatBubbleEntry = Extract<ThreadFeedEntry, { type: "message" | "sent-message" }>;

function isWorkOrThinkingFeedEntry(entry: ThreadFeedEntry): boolean {
  return (
    entry.type === "thinking" ||
    entry.type === "activity-group" ||
    entry.type === "work-toggle" ||
    entry.type === "run-fold"
  );
}

/**
 * Keeps assistant chats focused on final replies by hiding thinking traces, tool logs, and
 * intermediate pre-tool narration bubbles within the same run/turn segment.
 */
export function selectAssistantChatBubbles(
  feed: ReadonlyArray<ThreadFeedEntry>,
): MobileChatBubbleEntry[] {
  const result: MobileChatBubbleEntry[] = [];
  for (let index = 0; index < feed.length; index += 1) {
    const entry = feed[index];
    if (!entry) continue;
    if (entry.type === "sent-message") {
      if (entry.text.trim().length > 0) result.push(entry);
      continue;
    }
    if (entry.type !== "message" || entry.message.text.trim().length === 0) {
      continue;
    }
    if (entry.message.role === "user") {
      result.push(entry);
      continue;
    }
    const currentRunId = entry.message.runId;
    let supersededInSameResponse = false;
    for (let nextIndex = index + 1; nextIndex < feed.length; nextIndex += 1) {
      const next = feed[nextIndex];
      if (!next) continue;
      if (next.type === "message" && next.message.role === "user") {
        break;
      }
      if (next.type === "sent-message") {
        continue;
      }
      const nextRunId = next.type === "message" ? next.message.runId : next.runId;
      if (currentRunId !== null && nextRunId !== null && nextRunId !== currentRunId) {
        break;
      }
      if (
        (next.type === "message" &&
          next.message.role === "assistant" &&
          next.message.text.trim().length > 0) ||
        isWorkOrThinkingFeedEntry(next)
      ) {
        supersededInSameResponse = true;
        break;
      }
    }
    if (!supersededInSameResponse) {
      result.push(entry);
    }
  }
  return result;
}

export type AssistantFollowUpMode = "steer" | "queue";

export function resolveAssistantComposerDispatchMode(input: {
  readonly runtimeActive: boolean;
  readonly activeRunStatus?: OrchestrationV2RunStatus | "idle" | null | undefined;
  readonly preferredFollowUp: AssistantFollowUpMode;
}): "steer" | "queue" | undefined {
  if (!input.runtimeActive) return undefined;
  if (input.activeRunStatus === "preparing" || input.activeRunStatus === "starting") {
    return "queue";
  }
  return input.preferredFollowUp;
}

export function resolveAssistantComposerClosedBottomPad(input: {
  readonly mode: "workspace" | "route";
  readonly bottomInset: number;
  readonly workspaceBottomClearance: number;
  readonly liveKeyboardHeight: number;
}): number {
  if (input.mode !== "workspace") {
    return Math.max(input.bottomInset + 12, 16);
  }
  // WorkspaceRootScreen folds live keyboardHeight into workspace.bottomClearance for scroll lists;
  // strip it out so the composer never stacks tab-bar clearance on top of the open keyboard.
  const restingClearance =
    input.liveKeyboardHeight > 0
      ? Math.max(0, input.workspaceBottomClearance - input.liveKeyboardHeight)
      : input.workspaceBottomClearance;
  return Math.max(input.bottomInset + 12, restingClearance);
}

export function resolveAssistantComposerPaddingBottom(input: {
  readonly closedBottomPad: number;
  readonly keyboardHeight: number;
  readonly keyboardProgress: number;
}): number {
  const progress = Math.max(0, Math.min(1, input.keyboardProgress));
  if (input.keyboardHeight <= 0 || progress <= 0) {
    return input.closedBottomPad;
  }
  const openKeyboardPad = input.keyboardHeight + 8;
  return Math.round(input.closedBottomPad * (1 - progress) + openKeyboardPad * progress);
}

export function formatAssistantUserMessageMarkdown(text: string): string {
  return replaceComposerContextReferences(
    text,
    (ref) => `[${ref.label}](t3-context://v1/${ref.kind}/${ref.contextId})`,
  );
}

export function MobileAssistantConversationView(props: {
  readonly mode: "workspace" | "route";
  readonly chat: ActiveMobileAssistantChat;
  readonly connectionPhase: EnvironmentConnectionPhase | null;
  readonly isRainyWindow: boolean;
  readonly themeAppearance: "light" | "dark";
  readonly cardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly bottomClearance: number;
  readonly topOverlap: number;
  readonly onBack: () => void;
  readonly onOpenFullThread: () => void;
}) {
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const depthTokens = getGlimmerDepthTokens(props.themeAppearance);
  const markdownStyles = useMarkdownPreviewStyles();
  const threadId = ThreadId.make(props.chat.conversationThreadId);
  const threadShell = useThreadShell({ environmentId: props.chat.environmentId, threadId });
  const threadState = useEnvironmentThread(props.chat.environmentId, threadId);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const environmentId = props.chat.environmentId;
  const draftKey = scopedThreadKey(environmentId, threadId);
  const draft = useComposerDraft(draftKey);
  const serverConfig = useServerConfigs().get(environmentId);
  const capabilities = serverConfig?.environment.capabilities;
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig,
    locked: sending || operateDenied,
  });
  const navigation = useNavigation();
  const [followUpMode, setFollowUpMode] = useState<AssistantFollowUpMode>("steer");
  const [feedCache] = useState(() => createThreadFeedCache());
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const stickToBottomRef = useRef(true);
  const userDraggingRef = useRef(false);
  const lastScrollOffsetYRef = useRef(0);
  const hasInitialScrolledRef = useRef(false);
  const pendingScrollFrameRef = useRef<number | null>(null);

  const projection = Option.getOrNull(threadState.data);
  const feed = projection
    ? buildThreadFeed(projection.visibleTurnItems, {
        cache: feedCache,
        attempts: projection.attempts,
        nodes: projection.nodes,
      })
    : [];

  const activeRun =
    projection?.runs.find(
      (run) =>
        run.status === "preparing" ||
        run.status === "queued" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting",
    ) ?? null;
  const queuedRunCount = projection?.runs.filter((run) => run.status === "queued").length ?? 0;
  const runtimeActive = threadRuntimeIsActive(threadShell?.runtime) || activeRun !== null;
  const activeRunId = threadShell?.runtime?.activeRunId ?? activeRun?.id ?? null;
  const activeRunStatus = threadShell?.runtime?.status ?? activeRun?.status ?? null;
  const canSteerActiveTurn =
    runtimeActive && activeRunStatus !== "preparing" && activeRunStatus !== "starting";
  const effectiveFollowUpMode: AssistantFollowUpMode = canSteerActiveTurn ? followUpMode : "queue";
  const hasDraft = draft.text.trim().length > 0 || draft.attachments.length > 0;
  const pendingRuntimeRequest =
    projection?.runtimeRequests.find((req) => req.status === "pending") ?? null;
  const pendingRequestKind: "approval" | "user_input" | null =
    pendingRuntimeRequest === null
      ? null
      : pendingRuntimeRequest.kind === "user_input"
        ? "user_input"
        : "approval";
  const hasPendingApproval =
    pendingRuntimeRequest !== null ||
    threadShell?.hasPendingApprovals === true ||
    threadShell?.hasPendingUserInput === true;
  const runtimeStatus = resolveAssistantRuntimeStatus({
    threadShell,
    activeRunStatus: activeRun?.status ?? null,
    pendingRequestKind,
    connectionPhase: props.connectionPhase,
    feed,
  });
  const runtimeStatusIndicatorColor =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "accent-warning-foreground"
      : "accent-icon-muted";
  const runtimeStatusTextClassName =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "text-warning-foreground"
      : "text-foreground-muted";
  const chatBubbles = selectAssistantChatBubbles(feed);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any pending auto-scroll animation frame on unmount
  useEffect(() => {
    const frameRef = pendingScrollFrameRef;
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, []);

  const scheduleScrollToBottom = (animated: boolean) => {
    if (pendingScrollFrameRef.current !== null) {
      cancelAnimationFrame(pendingScrollFrameRef.current);
    }
    pendingScrollFrameRef.current = requestAnimationFrame(() => {
      pendingScrollFrameRef.current = null;
      scrollRef.current?.scrollToEnd({ animated });
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maps Android hardware back only when rendered inline without a native stack route
  useEffect(() => {
    if (Platform.OS !== "android" || props.mode !== "workspace") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, props.mode]);

  const handleScrollBeginDrag = () => {
    userDraggingRef.current = true;
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    const nearBottom = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    stickToBottomRef.current = resolveAssistantStickToBottom({
      currentStick: stickToBottomRef.current,
      nearBottom,
      userDragging: userDraggingRef.current,
      contentOffsetY: contentOffset.y,
      previousOffsetY: lastScrollOffsetYRef.current,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
  };

  const handleScrollEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    const nearBottom = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    stickToBottomRef.current = resolveAssistantStickToBottom({
      currentStick: stickToBottomRef.current,
      nearBottom,
      userDragging: true,
      contentOffsetY: contentOffset.y,
      previousOffsetY: lastScrollOffsetYRef.current,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
    userDraggingRef.current = false;
  };

  const handleMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    stickToBottomRef.current = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
    userDraggingRef.current = false;
  };

  const handleContentSizeChange = (_width: number, height: number) => {
    if (height <= 0 || projection === null) return;
    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true;
      stickToBottomRef.current = true;
      scheduleScrollToBottom(false);
      return;
    }
    if (!stickToBottomRef.current) return;
    scheduleScrollToBottom(true);
  };

  const handleSend = async (overrideMode?: AssistantFollowUpMode) => {
    if (sendingRef.current || operateDenied) return;
    const modelSelection: ModelSelection | undefined = projection?.thread.modelSelection;
    const runtimeMode: RuntimeMode = projection?.thread.runtimeMode ?? DEFAULT_RUNTIME_MODE;
    if (!modelSelection) {
      Dialog.alert("无法发送", "会话仍在加载，请稍候再试或点击右上角打开完整会话。");
      return;
    }
    const dispatchMode = resolveAssistantComposerDispatchMode({
      runtimeActive,
      activeRunStatus,
      preferredFollowUp: overrideMode ?? effectiveFollowUpMode,
    });
    sendingRef.current = true;
    setSending(true);
    try {
      await editorRef.current?.flushPendingInput();
      const snapshot = getComposerDraftSnapshot(draftKey);
      if (!snapshot.text.trim() && snapshot.attachments.length === 0) return;
      void Haptics.selectionAsync();
      const message = await Effect.runPromise(
        prepareAssistantMessage(snapshot, {
          environmentId,
          supportsImageUploads: capabilities !== undefined,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(environmentId, attachment),
        }),
      );
      if (message === null) return;
      const result = await startTurn({
        environmentId,
        input: {
          creationSource: "mobile",
          threadId,
          message: { messageId: MessageId.make(uuidv4()), role: "user", ...message },
          modelSelection,
          runtimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          ...(dispatchMode ? { dispatchMode } : {}),
          createdAt: new Date().toISOString(),
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) throw squashAtomCommandFailure(result);
        return;
      }
      const current = getComposerDraftSnapshot(draftKey);
      if (
        current.text === snapshot.text &&
        current.attachments.length === snapshot.attachments.length &&
        current.attachments.every(
          (attachment, index) => attachment.id === snapshot.attachments[index]?.id,
        )
      ) {
        clearComposerDraftContent(draftKey);
      }
      stickToBottomRef.current = true;
      userDraggingRef.current = false;
      scheduleScrollToBottom(true);
    } catch (error) {
      Dialog.alert("发送失败", errorDisplayMessage(error, m) ?? "请稍后重试。");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await interruptTurn({
      environmentId: props.chat.environmentId,
      input: {
        threadId,
        runId: activeRunId,
      },
    });
  };

  const openFullAction: AppBarAction = {
    accessibilityLabel: "打开完整会话",
    icon: "arrow.up.right",
    onPress: props.onOpenFullThread,
  };

  const showCustomIosBar = props.mode === "workspace" && Platform.OS === "ios";
  const liveKeyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const composerBottomPad = resolveAssistantComposerClosedBottomPad({
    mode: props.mode,
    bottomInset: insets.bottom,
    workspaceBottomClearance: props.bottomClearance,
    liveKeyboardHeight,
  });
  const { height: keyboardTranslation, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  const composerContainerStyle = useAnimatedStyle(() => {
    const keyboardHeight = Math.max(0, -keyboardTranslation.value);
    const progress = Math.max(0, Math.min(1, keyboardProgress.value));
    if (keyboardHeight <= 0 || progress <= 0) {
      return { paddingBottom: composerBottomPad };
    }
    const openKeyboardPad = keyboardHeight + 8;
    return {
      paddingBottom: Math.round(composerBottomPad * (1 - progress) + openKeyboardPad * progress),
    };
  });
  const handleKeyboardShow = useEffectEvent(() => {
    if (stickToBottomRef.current) {
      scheduleScrollToBottom(true);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest assistant messages above the keyboard when it opens
  useEffect(() => {
    const eventName = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(eventName, () => {
      handleKeyboardShow();
    });
    return () => sub.remove();
  }, []);

  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      {!showCustomIosBar ? (
        <AppBar
          title={props.chat.name}
          titleContent={
            <View className="flex-row items-center gap-2">
              <AssistantAvatarSvg
                preset={props.chat.preset}
                seed={props.chat.assistantThreadId}
                appearance={props.themeAppearance}
                size={26}
                hideStatusDot
              />
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-foreground"
              >
                {props.chat.name}
              </AppText>
              {props.chat.isButler ? (
                <View
                  style={{
                    height: 19,
                    paddingHorizontal: 6,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: depthTokens.t4,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <AppText
                    style={{
                      fontSize: 10.5,
                      lineHeight: 13,
                      fontWeight: "500",
                      color: depthTokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    常驻
                  </AppText>
                </View>
              ) : null}
            </View>
          }
          onBack={props.onBack}
          actions={[openFullAction]}
          hideBottomBorder
        />
      ) : null}

      <View className="flex-1" style={{ paddingTop: showCustomIosBar ? props.topOverlap : 0 }}>
        {showCustomIosBar ? (
          <View className="flex-row items-center justify-between border-b border-border-subtle/50 px-3 py-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回助手列表"
                onPress={props.onBack}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
              </Pressable>
              <AssistantAvatarSvg
                preset={props.chat.preset}
                seed={props.chat.assistantThreadId}
                appearance={props.themeAppearance}
                size={28}
                hideStatusDot
              />
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-base text-foreground"
              >
                {props.chat.name}
              </AppText>
              {props.chat.isButler ? (
                <View
                  style={{
                    height: 20,
                    paddingHorizontal: 7,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: depthTokens.t4,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <AppText
                    style={{
                      fontSize: 11,
                      lineHeight: 14,
                      fontWeight: "500",
                      color: depthTokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    常驻
                  </AppText>
                </View>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开完整会话"
              onPress={props.onOpenFullThread}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
            >
              <SymbolView name="arrow.up.right" size={17} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        ) : null}

        <ScrollView
          ref={scrollRef}
          className="flex-1"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={handleScroll}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onContentSizeChange={handleContentSizeChange}
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 16,
            paddingTop: !showCustomIosBar && Platform.OS === "ios" ? props.topOverlap + 12 : 16,
            paddingBottom: 16,
          }}
        >
          <Pressable
            accessible={false}
            onPress={() => {
              Keyboard.dismiss();
            }}
            style={{ flexGrow: 1, gap: 16 }}
          >
            {projection === null ? (
              <View className="items-center justify-center py-12">
                <AppActivityIndicator colorClassName="accent-primary" />
              </View>
            ) : chatBubbles.length === 0 ? (
              <View className="items-center gap-3 px-4 py-12">
                <AssistantAvatarSvg
                  preset={props.chat.preset}
                  seed={props.chat.assistantThreadId}
                  appearance={props.themeAppearance}
                  size={56}
                  hideStatusDot
                />
                <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
                  {props.chat.name}
                </AppText>
                {props.chat.role.length > 0 ? (
                  <AppText
                    textRole="caption"
                    className="text-center leading-5 text-foreground-muted"
                  >
                    {props.chat.role}
                  </AppText>
                ) : null}
              </View>
            ) : (
              chatBubbles.map((entry) => {
                if (entry.type === "message" && entry.message.role === "user") {
                  const userMarkdown = formatAssistantUserMessageMarkdown(entry.message.text);
                  return (
                    <View key={entry.id} className="max-w-[85%] self-end">
                      <View
                        className="rounded-3xl rounded-tr-md bg-user-bubble px-3.5 py-2.5"
                        style={
                          props.isRainyWindow
                            ? {
                                borderWidth: 1,
                                borderColor: depthTokens.line,
                              }
                            : undefined
                        }
                      >
                        <SelectableMarkdownText
                          markdown={userMarkdown}
                          textStyle={markdownStyles.userBubbleNativeTextStyle}
                          preserveSoftBreaks
                        />
                      </View>
                    </View>
                  );
                }
                const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
                const timeLabel = formatMessageTime(entry.createdAt);
                return (
                  <View key={entry.id} className="flex-row items-start gap-2.5 pr-4">
                    <View className="pt-0.5">
                      <AssistantAvatarSvg
                        preset={props.chat.preset}
                        seed={props.chat.assistantThreadId}
                        appearance={props.themeAppearance}
                        size={28}
                        hideStatusDot
                      />
                    </View>
                    <View className="min-w-0 flex-1 gap-1">
                      <View className="flex-row items-center gap-1.5 px-0.5">
                        <AppText
                          textRole="micro"
                          className="font-t3-medium text-foreground-secondary"
                        >
                          {props.chat.name}
                        </AppText>
                        {timeLabel ? (
                          <AppText
                            textRole="micro"
                            className="tabular-nums text-foreground-tertiary"
                          >
                            {timeLabel}
                          </AppText>
                        ) : null}
                      </View>
                      <View
                        className={cn(
                          "rounded-2xl rounded-tl-md border px-3.5 py-2.5",
                          !props.cardStyle && "border-border-subtle/75 bg-card",
                        )}
                        style={props.cardStyle}
                      >
                        <SelectableMarkdownText
                          markdown={bodyText}
                          textStyle={markdownStyles.nativeTextStyle}
                          preserveSoftBreaks
                        />
                      </View>
                    </View>
                  </View>
                );
              })
            )}

            {hasPendingApproval ? (
              <Pressable
                accessibilityRole="button"
                onPress={props.onOpenFullThread}
                className="flex-row items-center justify-between rounded-2xl border border-warning/40 bg-warning/12 px-3.5 py-2.5 active:opacity-75"
              >
                <AppText textRole="caption" className="font-t3-medium text-warning-foreground">
                  有待确认操作，点此前往完整会话处理
                </AppText>
                <SymbolView
                  name="arrow.up.right"
                  size={14}
                  tintColorClassName="accent-foreground"
                />
              </Pressable>
            ) : null}

            {runtimeStatus ? (
              <View className="flex-row items-center gap-2 pl-10">
                {runtimeStatus.spinning ? (
                  <AppActivityIndicator colorClassName={runtimeStatusIndicatorColor} />
                ) : (
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={13}
                    tintColorClassName={runtimeStatusIndicatorColor}
                  />
                )}
                <AppText textRole="caption" className={runtimeStatusTextClassName}>
                  {runtimeStatus.label}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        </ScrollView>

        <Animated.View className="px-3.5 pt-2" style={composerContainerStyle}>
          {queuedRunCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`查看 ${queuedRunCount} 条排队中的消息`}
              onPress={props.onOpenFullThread}
              className="mb-1.5 flex-row items-center justify-between rounded-2xl border border-border-subtle/70 bg-card/85 px-3 py-1.5 active:opacity-75"
              style={props.cardStyle}
            >
              <View className="flex-row items-center gap-1.5">
                <SymbolView name="list.number" size={12} tintColorClassName="accent-icon-muted" />
                <AppText textRole="micro" className="text-foreground-secondary">
                  {`排队中 · ${queuedRunCount} 条消息等待执行`}
                </AppText>
              </View>
              <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
          {runtimeActive && hasDraft ? (
            <View className="mb-1.5 flex-row items-center gap-1.5 px-1">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  selected: effectiveFollowUpMode === "steer",
                  disabled: !canSteerActiveTurn,
                }}
                disabled={!canSteerActiveTurn}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFollowUpMode("steer");
                }}
                className={cn(
                  "flex-row items-center gap-1 rounded-full px-2.5 py-1",
                  !canSteerActiveTurn && "opacity-45",
                )}
                style={{
                  backgroundColor:
                    effectiveFollowUpMode === "steer" ? depthTokens.inv : depthTokens.seg,
                }}
              >
                <SymbolView
                  name="arrow.turn.left.up"
                  size={11}
                  tintColor={
                    effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2
                  }
                />
                <AppText
                  textRole="micro"
                  style={{
                    color: effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2,
                    fontWeight: effectiveFollowUpMode === "steer" ? "600" : "500",
                  }}
                >
                  引导插话
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveFollowUpMode === "queue" }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFollowUpMode("queue");
                }}
                className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                style={{
                  backgroundColor:
                    effectiveFollowUpMode === "queue" ? depthTokens.inv : depthTokens.seg,
                }}
              >
                <SymbolView
                  name="list.number"
                  size={11}
                  tintColor={
                    effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2
                  }
                />
                <AppText
                  textRole="micro"
                  style={{
                    color: effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2,
                    fontWeight: effectiveFollowUpMode === "queue" ? "600" : "500",
                  }}
                >
                  排队发送
                </AppText>
              </Pressable>
            </View>
          ) : null}
          {draft.attachments.length > 0 ? (
            <View className="mb-2">
              <ComposerAttachmentStrip
                environmentId={environmentId}
                attachments={draft.attachments}
                onRemove={(id) => {
                  if (!sendingRef.current) removeComposerDraftAttachment(draftKey, id);
                }}
                onPressPreview={setPreviewFile}
                onPressVideo={(attachment, sourceIdentifier) =>
                  setPreviewVideo({ type: "local", attachment, sourceIdentifier })
                }
                onPressDocument={(attachment) =>
                  setPreviewFile({
                    kind: "document",
                    attachment,
                    name: attachment.name,
                    mimeType: attachment.mimeType,
                    sourceIdentifier: `draft-file:${attachment.id}`,
                  })
                }
              />
            </View>
          ) : null}
          <View
            className={cn(
              "flex-row items-end gap-2 rounded-3xl border px-3 py-2",
              !props.inputStyle && "border-input-border bg-input",
            )}
            style={props.inputStyle}
          >
            <ComposerAttachmentButton
              disabled={sending || operateDenied}
              supportsFiles={capabilities?.fileAttachments !== undefined}
              onPickMedia={attachmentActions.onPickDraftMedia}
              onTakePhoto={attachmentActions.onTakeDraftPhoto}
              onPickFiles={attachmentActions.onPickDraftFiles}
            />
            <ComposerEditor
              ref={editorRef}
              draftKey={draftKey}
              environmentId={environmentId}
              multiline
              readOnly={sending || operateDenied}
              value={draft.text}
              onChangeText={(text) => setComposerDraftText(draftKey, text)}
              onOpenAttachment={(attachment) => {
                Keyboard.dismiss();
                navigation.navigate("ThreadAttachment", {
                  environmentId,
                  threadId,
                  attachmentId: attachment.attachmentId,
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  sizeBytes: String(attachment.sizeBytes),
                  draftKey,
                });
              }}
              placeholder={
                runtimeActive
                  ? `继续引导或插话给 ${props.chat.name}`
                  : `发消息到 ${props.chat.name}`
              }
              style={{ flex: 1, minHeight: 36, maxHeight: 112 }}
            />
            <View className="mb-0.5 flex-row items-center gap-1.5">
              {runtimeActive && activeRunId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="停止回复"
                  onPress={() => void handleStop()}
                  className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
                >
                  <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
                </Pressable>
              ) : null}
              {!runtimeActive || !activeRunId || hasDraft || sending ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    runtimeActive
                      ? effectiveFollowUpMode === "steer"
                        ? "引导插话"
                        : "排队发送"
                      : "发送消息"
                  }
                  disabled={sending || operateDenied || !hasDraft}
                  onPress={() => void handleSend()}
                  className={cn(
                    "h-8 w-8 items-center justify-center rounded-full active:opacity-75",
                    hasDraft && !sending ? "bg-primary" : "bg-subtle-strong opacity-60",
                  )}
                >
                  {sending ? (
                    <AppActivityIndicator colorClassName="accent-primary-foreground" />
                  ) : (
                    <SymbolView
                      name={
                        runtimeActive
                          ? effectiveFollowUpMode === "steer"
                            ? "arrow.turn.left.up"
                            : "list.number"
                          : "arrow.up"
                      }
                      size={15}
                      tintColorClassName={
                        hasDraft ? "accent-primary-foreground" : "accent-icon-muted"
                      }
                    />
                  )}
                </Pressable>
              ) : null}
            </View>
          </View>
        </Animated.View>
        <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
        <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
      </View>
    </View>
  );
}

export interface AssistantHubWorkspaceViewProps {
  readonly mode: "workspace" | "route";
  readonly initialEnvironmentId?: EnvironmentId | null | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function AssistantHubWorkspaceView(props: AssistantHubWorkspaceViewProps) {
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs();
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();

  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () => props.initialEnvironmentId ?? null,
  );
  const [creatingPreset, setCreatingPreset] = useState<AssistantPreset | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const localVisitsByKey = useMobileAssistantVisits();
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const prevResumeActiveRef = useRef(isFocused && AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const depthTokens = getGlimmerDepthTokens(themeAppearance);
  const presetSheetStyle: ViewStyle = {
    backgroundColor: depthTokens.sheet,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
  };
  const presetScrimColor = isDark ? "rgba(4, 9, 18, 0.58)" : "rgba(14, 26, 32, 0.28)";

  const activeEnvironment =
    (selectedEnvironmentId !== null
      ? environments.find((entry) => entry.environmentId === selectedEnvironmentId)
      : undefined) ??
    environments.find((entry) => entry.connection.phase === "connected") ??
    environments[0] ??
    null;
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const activePreparedOption = usePreparedConnection(activeEnvironmentId);
  const activeCustomConnectionKey = Option.match(activePreparedOption, {
    onNone: () => null,
    onSome: (prepared) =>
      `${prepared.httpBaseUrl}\0${
        prepared.httpAuthorization?._tag === "Dpop"
          ? prepared.httpAuthorization.accessToken
          : prepared.httpAuthorization?._tag === "Bearer"
            ? prepared.httpAuthorization.token
            : ""
      }`,
  });

  const hubSnapshot = buildMobileAssistantCards({
    threads,
    environmentId: activeEnvironmentId,
    localVisitsByKey,
    includeUninstalledPresets: true,
  });
  const existingButler = hubSnapshot.configured.find((card) => card.isButler) ?? null;
  const butlerPreset = hubSnapshot.presets.find((card) => card.isButler) ?? null;
  const familyRootsKey = JSON.stringify(collectMobileAssistantFamilyRoots(hubSnapshot.groups));
  const butlerRunningStartedAtMs = existingButler
    ? resolveButlerRunningStartedAtMs(existingButler)
    : null;
  const hasLiveRunningClock =
    butlerRunningStartedAtMs !== null ||
    hubSnapshot.tasks.some((task) => task.status === "running");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates tabular elapsed clocks once per second only while this screen is visible in the foreground with a live task
  useEffect(() => {
    if (!isFocused || !appActive || !hasLiveRunningClock) {
      return;
    }
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [appActive, hasLiveRunningClock, isFocused]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes AppState foreground transitions to refresh delegated task families on resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs persisted assistant read watermarks bidirectionally with /api/custom/personal-sync when focused and connected
  useEffect(() => {
    if (!isFocused || !appActive || !activeEnvironmentId || !activeCustomConnectionKey) {
      return;
    }
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(activeEnvironmentId)),
    );
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    if (!connection) return;
    const controller = new AbortController();
    void syncMobileAssistantReadWatermarks({
      connection,
      environmentId: activeEnvironmentId,
      signal: controller.signal,
    });
    return () => {
      controller.abort();
    };
  }, [activeCustomConnectionKey, activeEnvironmentId, appActive, isFocused]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts assistant and conversation thread families so delegated child tasks stay hydrated on mobile
  useEffect(() => {
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyRootsKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes assistant delegated task families whenever this view gains focus or returns to foreground
  useEffect(() => {
    const activeNow = isFocused && appActive;
    const wasActive = prevResumeActiveRef.current;
    prevResumeActiveRef.current = activeNow;
    if (!activeNow || wasActive) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    for (const ref of roots) {
      threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
    }
  }, [appActive, familyRootsKey, isFocused]);

  const markVisited = (environmentId: EnvironmentId, threadIds: ReadonlyArray<string>) => {
    const { changedWatermarks } = recordMobileAssistantVisits(
      environmentId,
      threadIds,
      new Date().toISOString(),
    );
    if (Object.keys(changedWatermarks).length === 0) {
      return;
    }
    const targetPrepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    const targetConnection = resolveCustomServerConnectionFromPrepared(targetPrepared);
    if (targetConnection) {
      void pushMobileAssistantReadWatermarks({
        connection: targetConnection,
        watermarks: changedWatermarks,
      });
    }
  };

  const openFullThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    markVisited(environmentId, [threadId]);
    startOpeningEnvironmentThread(environmentId, ThreadId.make(threadId));
    if (props.mode === "workspace" || layout.usesSplitView) {
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(environmentId),
          threadId,
        },
      });
      return;
    }
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(environmentId),
        threadId,
      }),
    );
  };

  const openAssistantChat = (chat: ActiveMobileAssistantChat) => {
    Keyboard.dismiss();
    markVisited(chat.environmentId, [chat.assistantThreadId, chat.conversationThreadId]);
    startOpeningEnvironmentThread(chat.environmentId, ThreadId.make(chat.conversationThreadId));
    if (layout.usesSplitView) {
      openFullThread(chat.environmentId, chat.conversationThreadId);
      return;
    }
    navigation.dispatch(
      StackActions.push("AssistantChat", {
        environmentId: String(chat.environmentId),
        assistantThreadId: chat.assistantThreadId,
        conversationThreadId: chat.conversationThreadId,
        name: chat.name,
        role: chat.role,
        ...(chat.preset ? { preset: chat.preset } : {}),
        isButler: chat.isButler,
      }),
    );
  };

  const handleOpenAssistant = (payload: OpenAssistantPayload) => {
    const profile = payload.assistant.assistantProfile;
    const isButler = profile?.kind === "butler";
    openAssistantChat({
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      conversationThreadId: payload.latestConversationId,
      name: payload.assistant.title,
      role: profile?.role ?? "",
      preset: isButler ? "butler" : profile?.preset,
      isButler,
    });
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    markVisited(payload.environmentId, [payload.threadId]);
    openFullThread(payload.environmentId, payload.threadId);
  };

  const handleCreateAssistant = async (payload: CreateAssistantPayload) => {
    if (creatingPreset !== null) return;
    if (!activeEnvironment || activeEnvironment.connection.phase !== "connected") {
      Dialog.alert("无法创建助手", "请先连接一个可用的微光主机环境。");
      return;
    }

    const environmentId = activeEnvironment.environmentId;
    setCreatingPreset(payload.preset);

    const scratchResult = await openScratch({ environmentId, input: {} });
    if (scratchResult._tag === "Failure") {
      setCreatingPreset(null);
      if (!isAtomCommandInterrupted(scratchResult)) {
        const error = squashAtomCommandFailure(scratchResult);
        Dialog.alert(
          "无法创建助手",
          errorDisplayMessage(error, m) ?? "无法准备无项目工作区，请稍后重试。",
        );
      }
      return;
    }

    const serverConfig = serverConfigs.get(environmentId) ?? null;
    const modelSelection = scheduledTaskDefaultModel(serverConfig, scratchResult.value);
    if (!modelSelection) {
      setCreatingPreset(null);
      Dialog.alert("无法创建助手", "当前环境暂无可用模型，请先在设置里检查模型提供方。");
      return;
    }

    const runtimeMode = serverConfig?.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
    const threadId = ThreadId.make(uuidv4());
    const createResult = await createThread({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        projectId: scratchResult.value.id,
        title: payload.name,
        assistantProfile: payload.profile,
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    setCreatingPreset(null);

    if (createResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(createResult)) {
        const error = squashAtomCommandFailure(createResult);
        Dialog.alert(
          "无法创建助手",
          errorDisplayMessage(error, m) ?? "创建助手会话失败，请稍后重试。",
        );
      }
      return;
    }

    setPresetPickerOpen(false);
    openAssistantChat({
      environmentId,
      assistantThreadId: String(threadId),
      conversationThreadId: String(threadId),
      name: payload.name,
      role: payload.profile.role,
      preset: payload.preset,
      isButler: payload.profile.kind === "butler",
    });
  };

  const bottomPadding =
    props.mode === "workspace"
      ? Math.max(insets.bottom + 36, (workspace?.bottomClearance ?? 96) + 20)
      : Math.max(insets.bottom + 28, 36);

  const butlerDraft = butlerPreset ?? createAssistantPresetDraft("butler");
  const butlerCreating = creatingPreset === "butler";
  const butlerPresentation = existingButler
    ? resolveButlerHeroPresentation({
        mood: existingButler.mood,
        subtitle: existingButler.subtitle,
        role: existingButler.role,
        latestActivityAt: existingButler.latestActivityAt,
        runningCount: existingButler.runningCount,
        waitingCount: existingButler.waitingCount,
        errorCount: existingButler.errorCount,
        unreadCount: existingButler.unreadCount,
        connectionPhase: activeEnvironment?.connection.phase ?? null,
      })
    : null;
  const butlerRunningClockLabel =
    butlerRunningStartedAtMs !== null
      ? formatGlimmerClockDuration(Math.max(0, nowMs - butlerRunningStartedAtMs))
      : (butlerPresentation?.statusLabel ?? "运行中");

  const toggleSearch = () => {
    void Haptics.selectionAsync();
    setSearchOpen((current) => {
      if (current) setSearchQuery("");
      return !current;
    });
  };

  const openPresetPicker = () => {
    void Haptics.selectionAsync();
    setPresetPickerOpen(true);
  };

  const closePresetPicker = () => {
    void Haptics.selectionAsync();
    setPresetPickerOpen(false);
  };

  const listBarActions: ReadonlyArray<AppBarAction> = [
    {
      accessibilityLabel: searchOpen ? "关闭搜索" : "搜索助手或交办任务",
      icon: searchOpen ? "xmark" : "magnifyingglass",
      selected: searchOpen,
      onPress: toggleSearch,
    },
    {
      accessibilityLabel: "添置专长助手",
      icon: "plus",
      onPress: openPresetPicker,
    },
  ];

  const butlerHero =
    existingButler && butlerPresentation ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开常驻管家 ${existingButler.name}`}
        onPress={() => {
          void Haptics.selectionAsync();
          const targetConversationId = existingButler.history[0]?.id ?? existingButler.thread.id;
          openAssistantChat({
            environmentId: existingButler.thread.environmentId,
            assistantThreadId: existingButler.thread.id,
            conversationThreadId: targetConversationId,
            name: existingButler.name,
            role: existingButler.role,
            preset: "butler",
            isButler: true,
          });
        }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
          paddingVertical: 16,
          paddingHorizontal: 20,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <AssistantAvatarSvg
          preset="butler"
          seed={existingButler.thread.id}
          mood={existingButler.mood}
          appearance={themeAppearance}
          size={64}
          hideStatusDot
        />

        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  fontSize: 20,
                  lineHeight: 25,
                  fontWeight: "600",
                  color: depthTokens.t1,
                  includeFontPadding: false,
                }}
              >
                {existingButler.name}
              </AppText>
              <View
                style={{
                  height: 20,
                  paddingHorizontal: 7,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: depthTokens.t4,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <AppText
                  style={{
                    fontSize: 11,
                    lineHeight: 14,
                    fontWeight: "500",
                    color: depthTokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  常驻
                </AppText>
              </View>
            </View>

            {butlerPresentation.statusTone === "waiting" ? (
              <View
                style={{
                  height: 22,
                  paddingHorizontal: 9,
                  borderRadius: 11,
                  backgroundColor: depthTokens.inv,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <AppText
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: depthTokens.invInk,
                    includeFontPadding: false,
                  }}
                >
                  {butlerPresentation.statusLabel}
                </AppText>
              </View>
            ) : butlerPresentation.statusTone === "running" ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  flexShrink: 0,
                }}
              >
                <GlimmerLampDot appearance={themeAppearance} size="sm" />
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 14,
                      lineHeight: 20,
                      fontWeight: "500",
                      color: depthTokens.lampText,
                    },
                  ]}
                >
                  {butlerRunningClockLabel}
                </AppText>
              </View>
            ) : butlerPresentation.statusTone === "error" ? (
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: depthTokens.bad,
                  flexShrink: 0,
                  includeFontPadding: false,
                }}
              >
                {butlerPresentation.statusLabel}
              </AppText>
            ) : butlerPresentation.statusTone === "unread" ? (
              existingButler.unreadCount > 1 ? (
                <View
                  style={{
                    minWidth: 18,
                    height: 18,
                    paddingHorizontal: 5,
                    borderRadius: 9,
                    backgroundColor: depthTokens.t1,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <AppText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 11,
                        lineHeight: 14,
                        fontWeight: "600",
                        color: depthTokens.invInk,
                      },
                    ]}
                  >
                    {existingButler.unreadCount > 99 ? "99+" : String(existingButler.unreadCount)}
                  </AppText>
                </View>
              ) : (
                <View
                  accessibilityLabel="有新动态"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 3.5,
                    backgroundColor: depthTokens.t1,
                    flexShrink: 0,
                  }}
                />
              )
            ) : null}
          </View>

          <AppText
            numberOfLines={2}
            style={{
              marginTop: 4,
              fontSize: 14,
              lineHeight: 20,
              fontWeight: "400",
              color: butlerPresentation.statusTone === "error" ? depthTokens.bad : depthTokens.t2,
              includeFontPadding: false,
            }}
          >
            {butlerPresentation.summaryText}
          </AppText>
        </View>
      </Pressable>
    ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="启用常驻管家"
        disabled={creatingPreset !== null}
        onPress={() => {
          void Haptics.selectionAsync();
          void handleCreateAssistant({
            preset: "butler",
            name: butlerDraft.name,
            profile: butlerDraft.profile,
          });
        }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
          paddingVertical: 16,
          paddingHorizontal: 20,
          opacity: creatingPreset !== null && !butlerCreating ? 0.55 : pressed ? 0.6 : 1,
        })}
      >
        <AssistantAvatarSvg preset="butler" appearance={themeAppearance} size={64} hideStatusDot />

        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  fontSize: 20,
                  lineHeight: 25,
                  fontWeight: "600",
                  color: depthTokens.t1,
                  includeFontPadding: false,
                }}
              >
                {butlerDraft.name}
              </AppText>
              <View
                style={{
                  height: 20,
                  paddingHorizontal: 7,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: depthTokens.t4,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <AppText
                  style={{
                    fontSize: 11,
                    lineHeight: 14,
                    fontWeight: "500",
                    color: depthTokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  常驻
                </AppText>
              </View>
            </View>

            <View
              style={{
                height: 28,
                paddingHorizontal: 13,
                borderRadius: 14,
                backgroundColor: depthTokens.inv,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {butlerCreating ? (
                <AppActivityIndicator color={depthTokens.invInk} />
              ) : (
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: depthTokens.invInk,
                    includeFontPadding: false,
                  }}
                >
                  启用
                </AppText>
              )}
            </View>
          </View>

          <AppText
            numberOfLines={2}
            style={{
              marginTop: 4,
              fontSize: 14,
              lineHeight: 20,
              fontWeight: "400",
              color: depthTokens.t2,
              includeFontPadding: false,
            }}
          >
            {butlerDraft.profile.role}
          </AppText>
        </View>
      </Pressable>
    );

  const showIosWorkspaceBar = props.mode === "workspace" && Platform.OS === "ios";

  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      {showIosWorkspaceBar ? (
        <Toolbar placement="right">
          {/* UIKit lays trailing items out from the trailing edge inward: [🔍 | +]. */}
          <Toolbar.Button
            identifier="assistants-add-preset"
            accessibilityLabel="添置专长助手"
            icon="plus"
            onPress={openPresetPicker}
          />
          <Toolbar.Button
            identifier="assistants-search"
            accessibilityLabel={searchOpen ? "关闭搜索" : "搜索助手或交办任务"}
            icon={searchOpen ? "xmark" : "magnifyingglass"}
            tintColor={
              searchOpen
                ? isRainyWindow
                  ? depthTokens.lampText
                  : themeVariables?.["--color-primary"]
                : undefined
            }
            onPress={toggleSearch}
          />
        </Toolbar>
      ) : null}

      {props.mode === "route" ? (
        <AppBar
          title="助手"
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          onBack={props.onBack}
          actions={listBarActions}
          hideBottomBorder
        />
      ) : Platform.OS === "android" ? (
        <AppBar
          title="助手"
          titleContent={
            isRainyWindow ? (
              <GlimmerHeaderTitle title="助手" appearance={themeAppearance} fit />
            ) : undefined
          }
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          actions={listBarActions}
          hideBottomBorder
        />
      ) : null}

      <View
        className="flex-1"
        style={{
          paddingTop: showIosWorkspaceBar ? barOverlap : 0,
        }}
      >
        {environments.length > 1 ? (
          <View className="pb-1 pt-1">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 20,
                paddingVertical: 4,
              }}
            >
              {environments.map((entry) => (
                <Chip
                  key={entry.environmentId}
                  label={entry.label}
                  selected={entry.environmentId === activeEnvironmentId}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedEnvironmentId(entry.environmentId);
                  }}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        <AssistantHubPanel
          threads={threads}
          environmentId={activeEnvironmentId}
          localVisitsByKey={localVisitsByKey}
          appearance={themeAppearance}
          nowMs={nowMs}
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          header={butlerHero}
          excludeButler
          bottomPadding={bottomPadding}
          onOpenPresets={openPresetPicker}
          onOpenAssistant={handleOpenAssistant}
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </View>

      <Modal
        visible={presetPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={closePresetPicker}
      >
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭专长助手菜单"
            onPress={closePresetPicker}
            style={{ flex: 1 }}
          />
          <View
            style={[
              presetSheetStyle,
              {
                maxHeight: "76%",
                paddingTop: 10,
                paddingBottom: Math.max(insets.bottom + 18, 28),
              },
            ]}
          >
            <View style={{ alignItems: "center", paddingBottom: 14 }}>
              <View
                style={{
                  width: 36,
                  height: 5,
                  borderRadius: 3,
                  backgroundColor: depthTokens.t4,
                }}
              />
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 20,
                paddingBottom: 12,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <AppText
                  style={{
                    fontSize: 22,
                    lineHeight: 28,
                    fontWeight: "700",
                    color: depthTokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  添置专长助手
                </AppText>
                {hubSnapshot.presets.length > 0 ? (
                  <AppText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "500",
                        color: depthTokens.t3,
                      },
                    ]}
                  >
                    {hubSnapshot.presets.length}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={closePresetPicker}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: depthTokens.sheet2,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <SymbolView name="xmark" size={14} tintColor={depthTokens.t2} />
              </Pressable>
            </View>

            {hubSnapshot.presets.length === 0 ? (
              <View style={{ alignItems: "center", paddingHorizontal: 20, paddingVertical: 32 }}>
                <AppText style={{ fontSize: 14, color: depthTokens.t2 }}>
                  内置专长助手均已添置完毕
                </AppText>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                {hubSnapshot.presets.map((card, index) => {
                  const isCreating = creatingPreset === card.preset;
                  return (
                    <View key={card.key}>
                      {index > 0 ? (
                        <View
                          style={{
                            marginLeft: 74,
                            height: 1,
                            backgroundColor: depthTokens.line,
                          }}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`新建并打开${card.name}`}
                        disabled={creatingPreset !== null}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void handleCreateAssistant({
                            preset: card.preset,
                            name: card.name,
                            profile: card.profile,
                          });
                        }}
                        style={({ pressed }) => ({
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 14,
                          paddingVertical: 12,
                          paddingHorizontal: 20,
                          opacity:
                            creatingPreset !== null && !isCreating ? 0.55 : pressed ? 0.6 : 1,
                        })}
                      >
                        <AssistantAvatarSvg
                          preset={card.preset}
                          slotIndex={index}
                          appearance={themeAppearance}
                          eyeColor={depthTokens.sheet}
                          size={40}
                          hideStatusDot
                        />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <AppText
                            numberOfLines={1}
                            style={{
                              fontSize: 17,
                              lineHeight: 22,
                              fontWeight: "500",
                              color: depthTokens.t1,
                              includeFontPadding: false,
                            }}
                          >
                            {card.name}
                          </AppText>
                          <AppText
                            numberOfLines={1}
                            style={{
                              marginTop: 1,
                              fontSize: 13,
                              lineHeight: 18,
                              fontWeight: "400",
                              color: depthTokens.t2,
                              includeFontPadding: false,
                            }}
                          >
                            {card.role}
                          </AppText>
                        </View>
                        <View
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 15,
                            borderWidth: 1.5,
                            borderColor: depthTokens.t4,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {isCreating ? (
                            <AppActivityIndicator color={depthTokens.t2} />
                          ) : (
                            <SymbolView name="plus" size={14} tintColor={depthTokens.t2} />
                          )}
                        </View>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
