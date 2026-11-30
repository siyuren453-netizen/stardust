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
import * as DateTime from "effect/DateTime";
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
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { Toolbar } from "../../components/ui/Toolbar";
import { useBarOverlap } from "../../components/ui/useBarInset";
import {
  AssistantAvatarSvg,
  AssistantHubPanel,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom/AssistantHubPanel";
import {
  buildMobileAssistantCards,
  collectMobileAssistantFamilyRoots,
  createAssistantPresetDraft,
  type AssistantMood,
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
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, useThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { environmentSession, usePreparedConnection } from "../../state/session";
import {
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

interface ActiveMobileAssistantChat {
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

interface ButlerHeroTonePalette {
  readonly dot: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillText: string;
  readonly haloBg: string;
  readonly haloBorder: string;
}

function getButlerHeroTonePalette(
  tone: ButlerHeroStatusTone,
  isDark: boolean,
): ButlerHeroTonePalette {
  switch (tone) {
    case "running":
      return isDark
        ? {
            dot: "#34D399",
            pillBg: "rgba(16, 185, 129, 0.16)",
            pillBorder: "rgba(52, 211, 153, 0.28)",
            pillText: "#6EE7B7",
            haloBg: "rgba(52, 211, 153, 0.14)",
            haloBorder: "rgba(52, 211, 153, 0.28)",
          }
        : {
            dot: "#10B981",
            pillBg: "rgba(16, 185, 129, 0.12)",
            pillBorder: "rgba(16, 185, 129, 0.24)",
            pillText: "#047857",
            haloBg: "rgba(16, 185, 129, 0.10)",
            haloBorder: "rgba(16, 185, 129, 0.22)",
          };
    case "waiting":
      return isDark
        ? {
            dot: "#FBBF24",
            pillBg: "rgba(245, 158, 11, 0.16)",
            pillBorder: "rgba(251, 191, 36, 0.28)",
            pillText: "#FCD34D",
            haloBg: "rgba(251, 191, 36, 0.14)",
            haloBorder: "rgba(251, 191, 36, 0.28)",
          }
        : {
            dot: "#F59E0B",
            pillBg: "rgba(245, 158, 11, 0.12)",
            pillBorder: "rgba(217, 119, 6, 0.24)",
            pillText: "#B45309",
            haloBg: "rgba(245, 158, 11, 0.10)",
            haloBorder: "rgba(217, 119, 6, 0.22)",
          };
    case "error":
      return isDark
        ? {
            dot: "#F87171",
            pillBg: "rgba(248, 113, 113, 0.16)",
            pillBorder: "rgba(248, 113, 113, 0.28)",
            pillText: "#FCA5A5",
            haloBg: "rgba(248, 113, 113, 0.14)",
            haloBorder: "rgba(248, 113, 113, 0.28)",
          }
        : {
            dot: "#EF4444",
            pillBg: "rgba(239, 68, 68, 0.10)",
            pillBorder: "rgba(239, 68, 68, 0.22)",
            pillText: "#B91C1C",
            haloBg: "rgba(239, 68, 68, 0.09)",
            haloBorder: "rgba(239, 68, 68, 0.20)",
          };
    case "unread":
      return isDark
        ? {
            dot: "#818CF8",
            pillBg: "rgba(129, 140, 248, 0.18)",
            pillBorder: "rgba(129, 140, 248, 0.30)",
            pillText: "#C7D2FE",
            haloBg: "rgba(139, 148, 255, 0.16)",
            haloBorder: "rgba(167, 178, 255, 0.26)",
          }
        : {
            dot: "#6366F1",
            pillBg: "rgba(99, 102, 241, 0.11)",
            pillBorder: "rgba(99, 102, 241, 0.24)",
            pillText: "#4338CA",
            haloBg: "rgba(112, 64, 246, 0.10)",
            haloBorder: "rgba(112, 64, 246, 0.18)",
          };
    case "idle":
    default:
      return isDark
        ? {
            dot: "#94A3C8",
            pillBg: "rgba(148, 163, 200, 0.14)",
            pillBorder: "rgba(148, 163, 200, 0.22)",
            pillText: "#CBD5E1",
            haloBg: "rgba(139, 148, 255, 0.15)",
            haloBorder: "rgba(167, 178, 255, 0.24)",
          }
        : {
            dot: "#64748B",
            pillBg: "rgba(100, 116, 139, 0.10)",
            pillBorder: "rgba(100, 116, 139, 0.18)",
            pillText: "#475569",
            haloBg: "rgba(112, 64, 246, 0.09)",
            haloBorder: "rgba(112, 64, 246, 0.16)",
          };
  }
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

function formatRunDurationText(
  startedAt: DateTime.Utc | null | undefined,
  completedAt: DateTime.Utc | null | undefined,
): string | null {
  if (!startedAt || !completedAt) return null;
  const startMs = DateTime.toEpochMillis(startedAt);
  const endMs = DateTime.toEpochMillis(completedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const totalSec = Math.max(1, Math.round((endMs - startMs) / 1000));
  if (totalSec < 60) return `处理了 ${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `处理了 ${mins}m${String(secs).padStart(2, "0")}s`;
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
    if (entry.type === "thinking") {
      return entry.providerStartingLabel ? "正在启动…" : "正在思考…";
    }
    if (entry.type === "activity-group") {
      for (let subIndex = entry.activities.length - 1; subIndex >= 0; subIndex -= 1) {
        const activity = entry.activities[subIndex];
        if (!activity || activity.live !== true) continue;
        if (activity.projectedItem.item.type === "reasoning") {
          return "正在思考…";
        }
        if (activity.toolLike) {
          return "正在执行工具…";
        }
      }
    }
    if (entry.type === "work-toggle" && entry.live) {
      if (
        entry.hiddenCount === 0 &&
        typeof entry.thought === "string" &&
        entry.thought.trim().length > 0
      ) {
        return "正在思考…";
      }
      return "正在执行工具…";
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
    return { label: "正在思考…", tone: "active", spinning: true };
  }
  if (boardStatus?.status === "running") {
    return { label: `${boardStatus.label}…`, tone: "active", spinning: true };
  }
  return { label: "正在处理…", tone: "active", spinning: true };
}

type MobileChatBubbleEntry = Extract<ThreadFeedEntry, { type: "message" | "sent-message" }>;

function isVisibleChatBubbleEntry(entry: ThreadFeedEntry): entry is MobileChatBubbleEntry {
  return (
    (entry.type === "message" && entry.message.text.trim().length > 0) ||
    (entry.type === "sent-message" && entry.text.trim().length > 0)
  );
}

export function formatAssistantUserMessageMarkdown(text: string): string {
  return replaceComposerContextReferences(
    text,
    (ref) => `[${ref.label}](t3-context://v1/${ref.kind}/${ref.contextId})`,
  );
}

function MobileAssistantConversationView(props: {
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
  const markdownStyles = useMarkdownPreviewStyles();
  const threadId = ThreadId.make(props.chat.conversationThreadId);
  const threadShell = useThreadShell({ environmentId: props.chat.environmentId, threadId });
  const threadState = useEnvironmentThread(props.chat.environmentId, threadId);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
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

  const durationByRunId = new Map<string, string>();
  if (projection) {
    for (const run of projection.runs) {
      const label = formatRunDurationText(run.startedAt ?? run.requestedAt, run.completedAt);
      if (label) durationByRunId.set(String(run.id), label);
    }
  }

  const activeRun =
    projection?.runs.find(
      (run) =>
        run.status === "preparing" ||
        run.status === "queued" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting",
    ) ?? null;
  const runtimeActive = threadRuntimeIsActive(threadShell?.runtime) || activeRun !== null;
  const activeRunId = threadShell?.runtime?.activeRunId ?? activeRun?.id ?? null;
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
  const chatBubbles = feed.filter(isVisibleChatBubbleEntry);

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maps Android hardware back to closing the inline assistant conversation back to the list
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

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

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || sending) return;
    const modelSelection: ModelSelection | undefined = projection?.thread.modelSelection;
    const runtimeMode: RuntimeMode = projection?.thread.runtimeMode ?? DEFAULT_RUNTIME_MODE;
    if (!modelSelection) {
      Dialog.alert("无法发送", "会话仍在加载，请稍候再试或点击右上角打开完整会话。");
      return;
    }
    setSending(true);
    setDraft("");
    stickToBottomRef.current = true;
    userDraggingRef.current = false;
    scheduleScrollToBottom(true);
    const result = await startTurn({
      environmentId: props.chat.environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        message: {
          messageId: MessageId.make(uuidv4()),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    setSending(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setDraft(trimmed);
      const error = squashAtomCommandFailure(result);
      Dialog.alert("发送失败", errorDisplayMessage(error, m) ?? "请稍后重试。");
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
  const composerBottomPad =
    props.mode === "workspace"
      ? Math.max(insets.bottom + 12, props.bottomClearance)
      : Math.max(insets.bottom + 12, 16);
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();
  const composerContainerStyle = useAnimatedStyle(() => {
    const keyboardHeight = Math.max(0, -keyboardTranslation.value);
    return {
      paddingBottom: Math.max(composerBottomPad, keyboardHeight + 8),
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
                <View className="rounded bg-subtle-strong px-1.5 py-0.5">
                  <AppText
                    textRole="micro"
                    className="text-[10px] font-t3-medium text-foreground-muted"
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
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={handleScroll}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onContentSizeChange={handleContentSizeChange}
          contentContainerClassName="gap-4 px-4 py-4"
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
                <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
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
                              borderColor:
                                props.themeAppearance === "dark"
                                  ? "rgba(170, 184, 232, 0.22)"
                                  : "rgba(120, 108, 92, 0.14)",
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
              const runId = entry.type === "sent-message" ? entry.runId : entry.message.runId;
              const durationText = runId ? (durationByRunId.get(String(runId)) ?? null) : null;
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
                        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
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
                      {durationText ? (
                        <View className="mb-1.5 flex-row items-center gap-1">
                          <SymbolView
                            name="checkmark"
                            size={11}
                            tintColorClassName="accent-icon-muted"
                          />
                          <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                            {durationText}
                          </AppText>
                        </View>
                      ) : null}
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
              <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-foreground" />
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
        </ScrollView>

        <Animated.View className="px-3.5 pt-2" style={composerContainerStyle}>
          <View
            className={cn(
              "flex-row items-end gap-2 rounded-3xl border px-3 py-2",
              !props.inputStyle && "border-input-border bg-input",
            )}
            style={props.inputStyle}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="更多功能或附件（打开完整会话）"
              onPress={props.onOpenFullThread}
              hitSlop={6}
              className="mb-0.5 h-8 w-8 items-center justify-center rounded-full active:opacity-65"
            >
              <SymbolView name="plus" size={17} tintColorClassName="accent-icon-muted" />
            </Pressable>
            <AppTextInput
              multiline
              accessibilityLabel={`发消息到 ${props.chat.name}`}
              value={draft}
              onChangeText={setDraft}
              placeholder={`发消息到 ${props.chat.name}`}
              className="max-h-28 min-h-8 flex-1 border-0 bg-transparent px-0 py-1 text-sm"
            />
            {runtimeActive && activeRunId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="停止回复"
                onPress={() => void handleStop()}
                className="mb-0.5 h-8 w-8 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
              >
                <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送消息"
                disabled={sending || draft.trim().length === 0}
                onPress={() => void handleSend()}
                className={cn(
                  "mb-0.5 h-8 w-8 items-center justify-center rounded-full active:opacity-75",
                  draft.trim().length > 0 && !sending
                    ? "bg-primary"
                    : "bg-subtle-strong opacity-60",
                )}
              >
                {sending ? (
                  <AppActivityIndicator colorClassName="accent-primary-foreground" />
                ) : (
                  <SymbolView
                    name="arrow.up"
                    size={15}
                    tintColorClassName={
                      draft.trim().length > 0 ? "accent-primary-foreground" : "accent-icon-muted"
                    }
                  />
                )}
              </Pressable>
            )}
          </View>
        </Animated.View>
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
  const [activeChat, setActiveChat] = useState<ActiveMobileAssistantChat | null>(null);
  const localVisitsByKey = useMobileAssistantVisits();
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const prevResumeActiveRef = useRef(isFocused && AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";

  const surfaceStyles: {
    readonly cardStyle: ViewStyle | undefined;
    readonly butlerCardStyle: ViewStyle | undefined;
    readonly inputStyle: ViewStyle | undefined;
    readonly sheetStyle: ViewStyle | undefined;
  } = !isRainyWindow
    ? {
        cardStyle: undefined,
        butlerCardStyle: {
          borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
        },
        inputStyle: undefined,
        sheetStyle: undefined,
      }
    : {
        cardStyle: {
          backgroundColor: isDark ? "rgba(22, 26, 52, 0.74)" : "rgba(250, 247, 241, 0.84)",
          borderColor: isDark ? "rgba(170, 184, 232, 0.16)" : "rgba(120, 108, 92, 0.14)",
        },
        butlerCardStyle: {
          backgroundColor: isDark ? "rgba(30, 35, 70, 0.82)" : "rgba(253, 250, 244, 0.90)",
          borderColor: isDark ? "rgba(178, 192, 244, 0.24)" : "rgba(120, 108, 92, 0.18)",
        },
        inputStyle: {
          backgroundColor: isDark ? "rgba(22, 26, 52, 0.78)" : "rgba(250, 247, 241, 0.88)",
          borderColor: isDark ? "rgba(170, 184, 232, 0.20)" : "rgba(120, 108, 92, 0.16)",
        },
        sheetStyle: {
          backgroundColor: isDark ? "rgba(20, 23, 46, 0.96)" : "rgba(251, 248, 242, 0.97)",
          borderColor: isDark ? "rgba(170, 184, 232, 0.22)" : "rgba(120, 108, 92, 0.16)",
        },
      };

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
    setActiveChat(chat);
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

  if (activeChat !== null) {
    const activeChatEnvironment =
      environments.find((entry) => entry.environmentId === activeChat.environmentId) ??
      activeEnvironment;
    return (
      <MobileAssistantConversationView
        key={`${activeChat.environmentId}:${activeChat.conversationThreadId}`}
        mode={props.mode}
        chat={activeChat}
        connectionPhase={activeChatEnvironment?.connection.phase ?? null}
        isRainyWindow={isRainyWindow}
        themeAppearance={themeAppearance}
        cardStyle={surfaceStyles.cardStyle}
        inputStyle={surfaceStyles.inputStyle}
        bottomClearance={workspace?.bottomClearance ?? 24}
        topOverlap={barOverlap}
        onBack={() => setActiveChat(null)}
        onOpenFullThread={() =>
          openFullThread(activeChat.environmentId, activeChat.conversationThreadId)
        }
      />
    );
  }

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
  const butlerPalette = getButlerHeroTonePalette(butlerPresentation?.statusTone ?? "idle", isDark);
  const butlerTagStyle: ViewStyle = isDark
    ? {
        backgroundColor: "rgba(139, 148, 255, 0.16)",
        borderColor: "rgba(167, 178, 255, 0.24)",
      }
    : {
        backgroundColor: "rgba(112, 64, 246, 0.09)",
        borderColor: "rgba(112, 64, 246, 0.18)",
      };
  const butlerTagTextColor = isDark ? "#C7D2FE" : "#5B3CE0";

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

  const butlerHero = (
    <View className="px-4 pb-3 pt-1">
      {existingButler && butlerPresentation ? (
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
          className={cn(
            "flex-row items-center gap-3 rounded-[20px] border px-3.5 py-3.5 active:opacity-80",
            !isRainyWindow && "bg-card",
          )}
          style={surfaceStyles.butlerCardStyle}
        >
          <View
            className="h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border"
            style={{
              backgroundColor: butlerPalette.haloBg,
              borderColor: butlerPalette.haloBorder,
            }}
          >
            <AssistantAvatarSvg
              preset="butler"
              seed={existingButler.thread.id}
              mood={existingButler.mood}
              appearance={themeAppearance}
              size={50}
              hideStatusDot
            />
          </View>

          <View className="min-w-0 flex-1 gap-1.5">
            <View className="flex-row items-center gap-1.5">
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-[16px] text-foreground"
              >
                {existingButler.name}
              </AppText>
              <View className="shrink-0 rounded-md border px-1.5 py-[1px]" style={butlerTagStyle}>
                <AppText
                  textRole="micro"
                  className="text-[10px] font-t3-medium"
                  style={{ color: butlerTagTextColor }}
                >
                  常驻
                </AppText>
              </View>
              <View
                className="shrink-0 flex-row items-center gap-1 rounded-full border px-2 py-[2px]"
                style={{
                  backgroundColor: butlerPalette.pillBg,
                  borderColor: butlerPalette.pillBorder,
                }}
              >
                <View
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: butlerPalette.dot }}
                />
                <AppText
                  textRole="micro"
                  className="text-[11px] font-t3-medium"
                  style={{ color: butlerPalette.pillText }}
                >
                  {butlerPresentation.statusLabel}
                </AppText>
              </View>
            </View>

            <AppText
              textRole="caption"
              numberOfLines={2}
              className="text-[13px] leading-[18px] text-foreground-muted"
              style={
                butlerPresentation.statusTone === "error"
                  ? { color: butlerPalette.pillText }
                  : undefined
              }
            >
              {butlerPresentation.summaryText}
            </AppText>
          </View>

          <View className="shrink-0 flex-row items-center gap-1.5">
            {butlerPresentation.timeLabel ? (
              <AppText
                textRole="micro"
                className="tabular-nums text-[11px] text-foreground-tertiary"
              >
                {butlerPresentation.timeLabel}
              </AppText>
            ) : null}
            <SymbolView name="chevron.right" size={11} tintColorClassName="accent-chevron" />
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
          className={cn(
            "flex-row items-center gap-3 rounded-[20px] border px-3.5 py-3.5 active:opacity-80",
            !isRainyWindow && "bg-card",
            creatingPreset !== null && !butlerCreating && "opacity-60",
          )}
          style={surfaceStyles.butlerCardStyle}
        >
          <View
            className="h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border"
            style={{
              backgroundColor: butlerPalette.haloBg,
              borderColor: butlerPalette.haloBorder,
            }}
          >
            <AssistantAvatarSvg
              preset="butler"
              appearance={themeAppearance}
              size={50}
              hideStatusDot
            />
          </View>

          <View className="min-w-0 flex-1 gap-1.5">
            <View className="flex-row items-center gap-1.5">
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-[16px] text-foreground"
              >
                {butlerDraft.name}
              </AppText>
              <View className="shrink-0 rounded-md border px-1.5 py-[1px]" style={butlerTagStyle}>
                <AppText
                  textRole="micro"
                  className="text-[10px] font-t3-medium"
                  style={{ color: butlerTagTextColor }}
                >
                  常驻
                </AppText>
              </View>
            </View>
            <AppText
              textRole="caption"
              numberOfLines={2}
              className="text-[13px] leading-[18px] text-foreground-muted"
            >
              {butlerDraft.profile.role}
            </AppText>
          </View>

          <View className="shrink-0 items-center justify-center rounded-full bg-primary px-3.5 py-1.5">
            {butlerCreating ? (
              <AppActivityIndicator colorClassName="accent-primary-foreground" />
            ) : (
              <AppText
                textRole="micro"
                className="text-[12px] font-t3-semibold text-primary-foreground"
              >
                启用
              </AppText>
            )}
          </View>
        </Pressable>
      )}
    </View>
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
            tintColor={searchOpen ? themeVariables?.["--color-primary"] : undefined}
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
          paddingTop: showIosWorkspaceBar ? barOverlap + 8 : 0,
        }}
      >
        {environments.length > 1 ? (
          <View className="pb-1 pt-1">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2 px-4 py-1"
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
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          header={butlerHero}
          excludeButler
          cardStyle={surfaceStyles.cardStyle}
          inputStyle={surfaceStyles.inputStyle}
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
        <View className="flex-1 justify-end bg-black/45">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭专长助手菜单"
            onPress={closePresetPicker}
            className="flex-1"
          />
          <View
            className={cn(
              "max-h-[76%] rounded-t-[26px] border-t px-4 pt-2",
              !surfaceStyles.sheetStyle && "border-border-subtle bg-sheet",
            )}
            style={[surfaceStyles.sheetStyle, { paddingBottom: Math.max(insets.bottom + 16, 24) }]}
          >
            <View className="items-center pb-3 pt-1">
              <View
                className="h-1 w-9 rounded-full"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.18)",
                }}
              />
            </View>

            <View className="mb-3 flex-row items-center justify-between px-1">
              <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
                添置专长助手
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={closePresetPicker}
                hitSlop={8}
                className="h-8 w-8 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView name="xmark" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
            </View>

            {hubSnapshot.presets.length === 0 ? (
              <View className="items-center py-8">
                <AppText textRole="footnote" className="text-foreground-muted">
                  内置专长助手均已添置完毕
                </AppText>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View className="gap-1">
                  {hubSnapshot.presets.map((card) => {
                    const isCreating = creatingPreset === card.preset;
                    return (
                      <Pressable
                        key={card.key}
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
                        className={cn(
                          "flex-row items-center gap-3 rounded-2xl px-3 py-3 active:bg-subtle active:opacity-80",
                          creatingPreset !== null && !isCreating && "opacity-55",
                        )}
                      >
                        <AssistantAvatarSvg
                          preset={card.preset}
                          appearance={themeAppearance}
                          size={38}
                          hideStatusDot
                        />
                        <View className="min-w-0 flex-1 gap-0.5">
                          <AppText
                            textRole="body"
                            numberOfLines={1}
                            className="font-t3-medium text-sm text-foreground"
                          >
                            {card.name}
                          </AppText>
                          <AppText
                            textRole="caption"
                            numberOfLines={1}
                            className="text-foreground-muted"
                          >
                            {card.role}
                          </AppText>
                        </View>
                        {isCreating ? (
                          <AppActivityIndicator colorClassName="accent-primary" />
                        ) : (
                          <SymbolView name="plus" size={15} tintColorClassName="accent-primary" />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
