import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import { useAtomValue, useAtomSet } from "@effect/atom-react";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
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
  ThreadId,
  type AssistantPreset,
  type ChatAttachment,
  type ChatFileAttachment,
  type OrchestrationV2RunStatus,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { imageMimeType } from "@t3tools/shared/image";
import { videoMimeType } from "@t3tools/shared/video";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { Effect } from "effect";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { use, useEffect, useEffectEvent, useRef, useState, type ComponentRef } from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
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
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { GlimmerHeaderTitle } from "../../components/ui/GlimmerHeaderTitle";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { Sheet } from "../../components/ui/Sheet";
import { Toolbar } from "../../components/ui/Toolbar";
import {
  AssistantAvatarSvg,
  AssistantHubPanel,
  resolveAssistantThreadRunStartedAtMs,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom/AssistantHubPanel";
import {
  buildAssistantConversationItems,
  buildMobileAssistantCards,
  collectMobileAssistantFamilyRoots,
  createAssistantPresetDraft,
  resolveFallbackConversationId,
  type AssistantConversationItem,
  type AssistantConversationStatus,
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
import { m, type MessageResolver } from "../../i18n/messages";
import { assetImageSource } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { isPdfFile } from "../../lib/filePreview";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import {
  formatGlimmerClockDuration,
  getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import {
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { attachmentVideoPreviewSource } from "../../lib/videoPreviewSource";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAssetUrl, useRefreshAssetUrl } from "../../state/assets";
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
  childThreadApprovalsAtom,
  environmentThreadDetails,
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { ComposerCommandPopover } from "../threads/ComposerCommandPopover";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import {
  normalizeMobileSlashCommandText,
  useComposerCommandMenu,
} from "../threads/use-composer-command-menu";
import { prepareAssistantMessage } from "./assistant-message";
import {
  resolveAssistantTurnAttempt,
  sameAssistantDraftContent,
  type AssistantTurnAttempt,
} from "./assistant-turn";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { panoramicBoardSegmentAtom } from "../board/boardHelpers";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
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
  readonly locale?: string | undefined;
}

function formatCompactActivityTime(iso: string, now: Date = new Date(), locale = "en"): string {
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
  return parsed.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export function resolveButlerHeroPresentation(
  input: ButlerHeroPresentationInput,
  resolve: MessageResolver = m,
): ButlerHeroPresentation {
  const cleanedSubtitle = input.subtitle.replace(/\s+/g, " ").trim();
  const cleanedRole = input.role.replace(/\s+/g, " ").trim();
  const defaultSummary =
    cleanedSubtitle || cleanedRole || resolve(msg("Coordinate tasks across projects"));
  const timeLabel = formatCompactActivityTime(input.latestActivityAt, input.now, input.locale);

  if (input.connectionPhase === "offline" || input.connectionPhase === "error") {
    return {
      statusLabel: resolve(msg("Connection lost")),
      statusTone: "error",
      summaryText:
        input.mood === "error" || input.errorCount > 0
          ? resolve(msg("Open the conversation to review the last error"))
          : resolve(msg("Open to check the host connection")),
      timeLabel,
    };
  }

  if (input.mood === "waiting" || input.waitingCount > 0) {
    return {
      statusLabel: resolve(msg("Needs attention")),
      statusTone: "waiting",
      summaryText:
        cleanedSubtitle || cleanedRole || resolve(msg("Open to review pending requests")),
      timeLabel,
    };
  }

  if (input.mood === "error" || input.errorCount > 0) {
    return {
      statusLabel: resolve(msg("Conversation error")),
      statusTone: "error",
      summaryText: resolve(msg("Open the conversation to review the last error")),
      timeLabel,
    };
  }

  if (input.mood === "working" || input.runningCount > 0) {
    return {
      statusLabel: resolve(msg("Running")),
      statusTone: "running",
      summaryText: cleanedSubtitle || cleanedRole || resolve(msg("Open to view task progress")),
      timeLabel,
    };
  }

  if (input.mood === "unread" || input.unreadCount > 0) {
    return {
      statusLabel:
        input.unreadCount > 1
          ? resolve(msg("{count} unread"), { count: input.unreadCount })
          : resolve(msg("New activity")),
      statusTone: "unread",
      summaryText: cleanedSubtitle || cleanedRole || resolve(msg("Open to read the latest reply")),
      timeLabel,
    };
  }

  return {
    statusLabel: resolve(msg("Ready")),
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

function formatMessageTime(iso: string, locale: string): string {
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
  return parsed.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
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
  resolve: MessageResolver,
  feed: ReadonlyArray<ThreadFeedEntry> | undefined,
): string | null {
  if (!feed || feed.length === 0) return null;
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (!entry) continue;
    if (entry.type === "message" && entry.message.role === "assistant" && entry.message.streaming) {
      return resolve(msg("Replying…"));
    }
    if (entry.type === "thinking" && entry.providerStartingLabel) {
      return resolve(msg("Starting…"));
    }
  }
  return null;
}

export function resolveAssistantRuntimeStatus(
  input: AssistantRuntimeStatusInput,
  resolve: MessageResolver = m,
): AssistantRuntimeStatusPresentation | null {
  if (input.connectionPhase === "reconnecting") {
    return { label: resolve(msg("Reconnecting…")), tone: "warning", spinning: true };
  }
  if (input.connectionPhase === "connecting") {
    return { label: resolve(msg("Connecting to host…")), tone: "warning", spinning: true };
  }
  if (input.connectionPhase === "offline") {
    return {
      label: resolve(msg("Offline, waiting for connection")),
      tone: "warning",
      spinning: false,
    };
  }
  if (input.connectionPhase === "error") {
    return {
      label: resolve(msg("Connection lost, reconnecting…")),
      tone: "warning",
      spinning: false,
    };
  }

  const pendingApproval =
    input.pendingRequestKind === "approval" ||
    input.threadShell?.hasPendingApprovals === true ||
    input.threadShell?.pendingSubagentRequest === "approval";
  if (pendingApproval) {
    return { label: resolve(msg("Waiting for approval…")), tone: "waiting", spinning: true };
  }

  const pendingUserInput =
    input.pendingRequestKind === "user_input" ||
    input.threadShell?.hasPendingUserInput === true ||
    input.threadShell?.pendingSubagentRequest === "user_input";
  if (pendingUserInput) {
    return { label: resolve(msg("Waiting for your reply…")), tone: "waiting", spinning: true };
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
    return { label: resolve(msg("Preparing the environment…")), tone: "active", spinning: true };
  }
  if (phase === "starting") {
    return { label: resolve(msg("Starting…")), tone: "active", spinning: true };
  }
  if (phase === "queued") {
    return { label: resolve(msg("Queued…")), tone: "active", spinning: true };
  }
  if (phase === "waiting" || input.threadShell?.blockedOnThreadWait === true) {
    return { label: resolve(msg("Waiting for a response…")), tone: "waiting", spinning: true };
  }

  const liveFeedPhase = resolveLiveFeedPhaseLabel(resolve, input.feed);
  if (liveFeedPhase !== null) {
    return { label: liveFeedPhase, tone: "active", spinning: true };
  }

  if (phase === "running") {
    return { label: resolve(msg("Working…")), tone: "active", spinning: true };
  }
  if (boardStatus?.status === "running") {
    return { label: `${boardStatus.label}…`, tone: "active", spinning: true };
  }
  return { label: resolve(msg("Working…")), tone: "active", spinning: true };
}

export type MobileChatBubbleEntry = Extract<ThreadFeedEntry, { type: "message" | "sent-message" }>;

/**
 * Keeps assistant chats focused on user messages, image/file attachments, and final assistant
 * replies. Pre-tool assistant narration is only collapsed when a later non-empty assistant text
 * reply actually arrives in the same response segment, so tool calls or failures never swallow
 * prior explanations.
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
    if (entry.type !== "message") {
      continue;
    }
    const hasText = entry.message.text.trim().length > 0;
    const hasAttachments = entry.message.attachments.length > 0;
    if (!hasText && !hasAttachments) {
      continue;
    }
    if (entry.message.role === "user") {
      result.push(entry);
      continue;
    }
    if (hasAttachments) {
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
        next.type === "message" &&
        next.message.role === "assistant" &&
        next.message.text.trim().length > 0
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

export interface AssistantPendingSubagentTask {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly title: string;
  readonly kind: "approval" | "user_input" | "plan";
}

export function selectAssistantPendingSubagentTasks(
  input: {
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly environmentId: EnvironmentId;
    readonly assistantThreadId: string;
    readonly conversationThreadId: string;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<AssistantPendingSubagentTask> {
  const ownerIds = new Set([input.assistantThreadId, input.conversationThreadId]);
  const results: AssistantPendingSubagentTask[] = [];
  for (const thread of input.threads) {
    if (thread.environmentId !== input.environmentId) continue;
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const threadId = String(thread.id);
    if (ownerIds.has(threadId)) continue;
    const belongsToAssistant =
      (thread.lineage.parentThreadId !== null &&
        ownerIds.has(String(thread.lineage.parentThreadId))) ||
      ownerIds.has(String(thread.lineage.rootThreadId)) ||
      (thread.delegatedFrom != null && ownerIds.has(String(thread.delegatedFrom.threadId)));
    if (!belongsToAssistant) continue;
    const kind: AssistantPendingSubagentTask["kind"] | null =
      thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval"
        ? "approval"
        : thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input"
          ? "user_input"
          : thread.hasActionableProposedPlan
            ? "plan"
            : null;
    if (kind === null) continue;
    results.push({
      environmentId: thread.environmentId,
      threadId,
      title: thread.title.trim() || resolve(msg("Subtask")),
      kind,
    });
  }
  return results;
}

export function shouldRunAssistantElapsedClock(input: {
  readonly focused: boolean;
  readonly appActive: boolean;
  readonly hasLiveRunningClock: boolean;
  readonly connectionPhase?: EnvironmentConnectionPhase | null | undefined;
}): boolean {
  if (!input.focused || !input.appActive || !input.hasLiveRunningClock) return false;
  if (input.connectionPhase === "offline" || input.connectionPhase === "error") return false;
  return true;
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

function isAssistantImageAttachment(attachment: ChatAttachment): boolean {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function AssistantAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const previewSource = remoteAttachmentImageSource(
    props.environmentId,
    props.attachment.id,
    props.attachment,
  );
  const { resource } = previewSource;
  const sourceIdentifier = filePreviewSourceIdentifier(previewSource);
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedRef = useRef(false);
  const source = uri !== null ? assetImageSource(props.environmentId, resource, uri) : null;

  if (source === null) {
    return (
      <View className="h-[156px] w-[220px] items-center justify-center rounded-2xl border border-border-subtle bg-subtle">
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Preview image {name}", { name: props.attachment.name })}
      onPress={() => props.onPressPreview({ ...previewSource, sourceIdentifier })}
      className="overflow-hidden rounded-2xl border border-border-subtle bg-subtle active:opacity-80"
    >
      <ExpoImage
        source={source}
        contentFit="cover"
        style={{ width: 220, height: 156 }}
        onLoad={() => {
          retriedRef.current = false;
        }}
        onError={() => {
          if (retriedRef.current) return;
          retriedRef.current = true;
          void refreshAssetUrl();
        }}
      />
    </Pressable>
  );
}

function AssistantAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachment: ChatFileAttachment;
  readonly alignEnd: boolean;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onOpenAttachment: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const { attachment } = props;
  const isPdf = isPdfFile(attachment);
  const isVideo = videoMimeType(attachment) !== null;
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes, m);
  const sourceIdentifier = `assistant-file:${attachment.id}`;

  const handlePress = () => {
    if (isPdf) {
      props.onPressPreview({
        kind: "pdf",
        name: attachment.name,
        environmentId: props.environmentId,
        resource: {
          _tag: "attachment",
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: "application/pdf",
        },
        sourceIdentifier,
      });
      return;
    }
    if (isVideo) {
      props.onPressVideo(
        attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier),
      );
      return;
    }
    props.onOpenAttachment(attachment);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Open attachment {name}", { name: attachment.name })}
      onPress={handlePress}
      className={cn(
        "flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-3 py-2 active:opacity-75",
        props.alignEnd && "self-end",
      )}
    >
      <View className="h-8 w-8 items-center justify-center rounded-xl bg-subtle">
        <SymbolView
          name={isVideo ? "play" : isPdf ? "doc.text" : "doc"}
          size={15}
          tintColorClassName="accent-foreground"
        />
      </View>
      <View className="min-w-0 max-w-[196px] gap-0.5">
        <AppText textRole="caption" numberOfLines={1} className="font-t3-medium text-foreground">
          {attachment.name}
        </AppText>
        <AppText textRole="micro" className="text-foreground-muted">
          {sizeLabel}
        </AppText>
      </View>
    </Pressable>
  );
}

function AssistantMessageAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly alignEnd: boolean;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onOpenAttachment: (attachment: ChatFileAttachment) => void;
}) {
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(isAssistantImageAttachment);
  const files = props.attachments.filter(
    (attachment): attachment is ChatFileAttachment =>
      attachment.type === "file" && !isAssistantImageAttachment(attachment),
  );
  return (
    <View className={cn("gap-2", props.alignEnd ? "items-end" : "items-start")}>
      {images.map((attachment) => (
        <AssistantAttachmentImage
          key={attachment.id}
          environmentId={props.environmentId}
          attachment={attachment}
          onPressPreview={props.onPressPreview}
        />
      ))}
      {files.map((attachment) => (
        <AssistantAttachmentFile
          key={attachment.id}
          environmentId={props.environmentId}
          threadId={props.threadId}
          attachment={attachment}
          alignEnd={props.alignEnd}
          onPressPreview={props.onPressPreview}
          onPressVideo={props.onPressVideo}
          onOpenAttachment={props.onOpenAttachment}
        />
      ))}
    </View>
  );
}

export {
  buildAssistantConversationItems,
  resolveFallbackConversationId,
  type AssistantConversationItem,
  type AssistantConversationStatus,
};

function resolveConversationHistoryIcon(): AppSymbolName {
  return Platform.OS === "android"
    ? "clock"
    : {
        ios: "clock.arrow.circlepath",
        android: "chat",
      };
}

function ConversationStatusDot(props: {
  readonly status: AssistantConversationStatus;
  readonly appearance: MobileThemeAppearance;
  readonly accentColor: string;
  readonly warnColor: string;
  readonly errorColor: string;
  readonly idleColor: string;
  readonly isRainyWindow: boolean;
}) {
  if (props.status === "running") {
    return (
      <GlimmerLampDot
        appearance={props.appearance}
        size="sm"
        style={!props.isRainyWindow ? { backgroundColor: props.accentColor } : undefined}
      />
    );
  }
  if (props.status === "waiting") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.warnColor,
        }}
      />
    );
  }
  if (props.status === "error") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.errorColor,
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        borderWidth: 1.5,
        borderColor: props.idleColor,
      }}
    />
  );
}

interface AssistantConversationSheetProps {
  readonly open: boolean;
  readonly assistantName: string;
  readonly conversations: ReadonlyArray<AssistantConversationItem>;
  readonly currentConversationId?: string | null | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly themeVariables?: MobileThemeVariables | undefined;
  readonly canOperate: boolean;
  readonly startingConversation?: boolean | undefined;
  readonly deletingConversationId?: string | null | undefined;
  readonly onSelectConversation: (conversationId: string) => void;
  readonly onStartNewConversation: () => void;
  readonly onDeleteConversation?: ((item: AssistantConversationItem) => void) | undefined;
  readonly onClose: () => void;
}

function AssistantConversationSheet(props: AssistantConversationSheetProps) {
  const gt = useGT();
  if (!props.open) return null;

  const depthTokens = getGlimmerDepthTokens(props.appearance);
  const vars = props.isRainyWindow ? undefined : props.themeVariables;
  const primaryText = vars?.["--color-foreground"] ?? depthTokens.t1;
  const secondaryText = vars?.["--color-foreground-secondary"] ?? depthTokens.t2;
  const mutedText = vars?.["--color-foreground-muted"] ?? depthTokens.t3;
  const borderColor = vars?.["--color-border-subtle"] ?? depthTokens.line;
  const badgeBorderColor = vars?.["--color-border"] ?? depthTokens.t4;
  const cardBg = vars?.["--color-card"] ?? depthTokens.sheet;
  const accentColor =
    vars?.["--color-primary-text"] ?? vars?.["--color-primary"] ?? depthTokens.lampText;
  const accentBg = vars?.["--color-primary"] ?? depthTokens.accent;
  const accentInk = vars?.["--color-primary-foreground"] ?? "#FFFFFF";
  const selectedRowBg = props.isRainyWindow
    ? depthTokens.statusAccentBg
    : (vars?.["--color-subtle"] ?? depthTokens.seg);
  const warnColor = vars?.["--color-warning-foreground"] ?? depthTokens.statusWarnColor;
  const errorColor = vars?.["--color-danger-foreground"] ?? depthTokens.bad;
  const minTouchHeight = Platform.OS === "android" ? 48 : 44;
  const trimmedAssistantName = props.assistantName.trim();

  return (
    <Sheet title={trimmedAssistantName || gt("Conversation history")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 36,
          gap: 14,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingHorizontal: 2,
          }}
        >
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "600",
                color: secondaryText,
              },
            ]}
          >
            {gt("Conversation history · {count}", { count: props.conversations.length })}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("New conversation")}
            disabled={!props.canOperate || props.startingConversation}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onStartNewConversation();
            }}
            style={({ pressed }) => ({
              minHeight: minTouchHeight,
              paddingHorizontal: 14,
              borderRadius: 22,
              backgroundColor: accentBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              opacity: !props.canOperate || props.startingConversation ? 0.55 : pressed ? 0.72 : 1,
            })}
          >
            {props.startingConversation ? (
              <AppActivityIndicator size="small" color={accentInk} />
            ) : (
              <SymbolView name="square.and.pencil" size={14} tintColor={accentInk} />
            )}
            <AppText
              style={{
                fontSize: 14,
                lineHeight: 18,
                fontWeight: "600",
                color: accentInk,
                includeFontPadding: false,
              }}
            >
              {gt("New conversation")}
            </AppText>
          </Pressable>
        </View>

        <View
          style={{
            borderRadius: 16,
            backgroundColor: cardBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor,
            overflow: "hidden",
          }}
        >
          {props.conversations.length === 0 ? (
            <View style={{ alignItems: "center", paddingHorizontal: 16, paddingVertical: 28 }}>
              <AppText style={{ fontSize: 14, color: secondaryText, includeFontPadding: false }}>
                {gt("No conversation history yet")}
              </AppText>
            </View>
          ) : (
            props.conversations.map((item, index) => {
              const isCurrent =
                props.currentConversationId != null && item.id === props.currentConversationId;
              const isDeleting = props.deletingConversationId === item.id;
              const canDelete =
                !item.isRoot && props.canOperate && props.onDeleteConversation !== undefined;
              const displayTitle =
                item.isRoot && item.title === "主对话" && trimmedAssistantName.length > 0
                  ? trimmedAssistantName
                  : item.title;
              const showRootBadge = item.isRoot && displayTitle !== "主对话";

              return (
                <View
                  key={item.id}
                  style={[
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      minHeight: Platform.OS === "android" ? 56 : 52,
                      backgroundColor: isCurrent ? selectedRowBg : undefined,
                    },
                    index > 0
                      ? {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: borderColor,
                        }
                      : undefined,
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    accessibilityLabel={
                      item.isRoot
                        ? gt("Switch to main conversation {title}", { title: displayTitle })
                        : gt("Switch to {title}", { title: displayTitle })
                    }
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      props.onSelectConversation(item.id);
                    }}
                    style={({ pressed }) => ({
                      flex: 1,
                      minWidth: 0,
                      minHeight: minTouchHeight,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingVertical: 11,
                      paddingLeft: 14,
                      paddingRight: canDelete ? 6 : 14,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 16,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <ConversationStatusDot
                        status={item.status}
                        appearance={props.appearance}
                        accentColor={accentColor}
                        warnColor={warnColor}
                        errorColor={errorColor}
                        idleColor={mutedText}
                        isRainyWindow={props.isRainyWindow}
                      />
                    </View>

                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          minWidth: 0,
                        }}
                      >
                        <AppText
                          numberOfLines={1}
                          style={{
                            flexShrink: 1,
                            fontSize: 15,
                            lineHeight: 20,
                            fontWeight: isCurrent ? "600" : "500",
                            color: isCurrent ? accentColor : primaryText,
                            includeFontPadding: false,
                          }}
                        >
                          {displayTitle}
                        </AppText>
                        {showRootBadge ? (
                          <View
                            style={{
                              height: 19,
                              paddingHorizontal: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: badgeBorderColor,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <AppText
                              style={{
                                fontSize: 10.5,
                                lineHeight: 13,
                                fontWeight: "500",
                                color: secondaryText,
                                includeFontPadding: false,
                              }}
                            >
                              {gt("Main conversation")}
                            </AppText>
                          </View>
                        ) : null}
                      </View>
                      {item.preview ? (
                        <AppText
                          numberOfLines={1}
                          style={{
                            fontSize: 12.5,
                            lineHeight: 17,
                            color: secondaryText,
                            includeFontPadding: false,
                          }}
                        >
                          {item.preview}
                        </AppText>
                      ) : null}
                    </View>

                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        flexShrink: 0,
                      }}
                    >
                      {item.relativeTime ? (
                        <AppText
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 12.5,
                              lineHeight: 17,
                              color: item.status === "running" ? accentColor : mutedText,
                            },
                          ]}
                        >
                          {item.relativeTime}
                        </AppText>
                      ) : null}
                      {isCurrent ? (
                        <SymbolView
                          name="checkmark"
                          size={14}
                          tintColor={accentColor}
                          weight="semibold"
                        />
                      ) : null}
                    </View>
                  </Pressable>

                  {canDelete ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Delete conversation {title}", {
                        title: displayTitle,
                      })}
                      disabled={props.deletingConversationId != null}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        props.onDeleteConversation?.(item);
                      }}
                      hitSlop={4}
                      style={({ pressed }) => ({
                        width: minTouchHeight,
                        height: minTouchHeight,
                        marginRight: 4,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity:
                          props.deletingConversationId != null && !isDeleting
                            ? 0.4
                            : pressed
                              ? 0.6
                              : 1,
                      })}
                    >
                      {isDeleting ? (
                        <AppActivityIndicator size="small" color={mutedText} />
                      ) : (
                        <SymbolView name="trash" size={15} tintColor={mutedText} />
                      )}
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </Sheet>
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
  readonly onOpenFullThread: (environmentId?: EnvironmentId, threadId?: string) => void;
  readonly onSwitchConversation?: ((conversationThreadId: string) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { themeVariables } = useAppearancePreferences();
  const depthTokens = getGlimmerDepthTokens(props.themeAppearance);
  const markdownStyles = useMarkdownPreviewStyles();
  const threadId = ThreadId.make(props.chat.conversationThreadId);
  const assistantThreadId = ThreadId.make(props.chat.assistantThreadId);
  const environmentId = props.chat.environmentId;
  const threadShell = useThreadShell({ environmentId, threadId });
  const assistantShell = useThreadShell({ environmentId, threadId: assistantThreadId });
  const allThreadShells = useThreadShells();
  const threadState = useEnvironmentThread(environmentId, threadId);
  const pendingRequests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  const childApprovals = useAtomValue(childThreadApprovalsAtom({ environmentId, threadId }));
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const draftKey = scopedThreadKey(environmentId, threadId);
  const draft = useComposerDraft(draftKey);
  const serverConfig = useServerConfigs().get(environmentId);
  const capabilities = serverConfig?.environment.capabilities;
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const sendingRef = useRef(false);
  const pendingTurnRef = useRef<AssistantTurnAttempt | null>(null);
  const [sending, setSending] = useState(false);
  const [startingConversation, setStartingConversation] = useState(false);
  const [deletingAssistant, setDeletingAssistant] = useState(false);
  const [conversationSheetOpen, setConversationSheetOpen] = useState(false);
  const [sheetOpenedAtMs, setSheetOpenedAtMs] = useState(() => Date.now());
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [userInputDrafts, setUserInputDrafts] = useState<
    Record<string, Record<string, PendingUserInputDraftAnswer>>
  >({});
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
  const activePendingApproval = pendingRequests?.approvals[0] ?? null;
  const activePendingUserInput = pendingRequests?.userInputs[0] ?? null;
  const pendingSubagentTasks = selectAssistantPendingSubagentTasks(
    {
      threads: allThreadShells,
      environmentId,
      assistantThreadId: props.chat.assistantThreadId,
      conversationThreadId: props.chat.conversationThreadId,
    },
    messages,
  );
  const firstChildApproval = childApprovals[0] ?? null;
  const subagentJumpBanner = (() => {
    if (firstChildApproval) {
      return {
        environmentId: firstChildApproval.thread.environmentId,
        threadId: String(firstChildApproval.thread.threadId),
        label:
          childApprovals.length > 1
            ? gt("{count} subtasks need approval. Open {title}.", {
                count: childApprovals.length,
                title: firstChildApproval.title,
              })
            : gt("Open {title} to review its approval request", {
                title: firstChildApproval.title,
              }),
      };
    }
    const firstPendingChild = pendingSubagentTasks[0];
    if (firstPendingChild) {
      const kindText =
        firstPendingChild.kind === "approval"
          ? gt("Awaiting approval")
          : firstPendingChild.kind === "user_input"
            ? gt("Waiting for your reply")
            : gt("Plan awaiting confirmation");
      return {
        environmentId: firstPendingChild.environmentId,
        threadId: firstPendingChild.threadId,
        label:
          pendingSubagentTasks.length > 1
            ? gt("{count} subtasks need attention. Open {title}.", {
                count: pendingSubagentTasks.length,
                title: firstPendingChild.title,
              })
            : gt("{title}: {status}", { title: firstPendingChild.title, status: kindText }),
      };
    }
    if (
      threadShell?.pendingSubagentRequest === "approval" ||
      threadShell?.pendingSubagentRequest === "user_input"
    ) {
      return {
        environmentId,
        threadId: props.chat.conversationThreadId,
        label:
          threadShell.pendingSubagentRequest === "approval"
            ? gt("Open the full conversation to review a subtask approval")
            : gt("Open the full conversation to answer a subtask"),
      };
    }
    return null;
  })();
  const pendingRuntimeRequest =
    projection?.runtimeRequests.find((req) => req.status === "pending") ?? null;
  const pendingRequestKind: "approval" | "user_input" | null =
    activePendingApproval !== null
      ? "approval"
      : activePendingUserInput !== null
        ? "user_input"
        : pendingRuntimeRequest === null
          ? null
          : pendingRuntimeRequest.kind === "user_input"
            ? "user_input"
            : "approval";
  const hasUnhandledPendingRequest =
    activePendingApproval === null &&
    activePendingUserInput === null &&
    (pendingRuntimeRequest !== null ||
      threadShell?.hasPendingApprovals === true ||
      threadShell?.hasPendingUserInput === true);
  const runtimeStatus = resolveAssistantRuntimeStatus(
    {
      threadShell,
      activeRunStatus: activeRun?.status ?? null,
      pendingRequestKind,
      connectionPhase: props.connectionPhase,
      feed,
    },
    messages,
  );
  const runtimeStatusIndicatorColor =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "accent-warning-foreground"
      : "accent-icon-muted";
  const runtimeStatusTextClassName =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "text-warning-foreground"
      : "text-foreground-muted";
  const chatBubbles = selectAssistantChatBubbles(feed);

  const selectedModelInstanceId =
    projection?.thread.modelSelection.instanceId ??
    threadShell?.modelSelection.instanceId ??
    assistantShell?.modelSelection.instanceId ??
    null;
  const selectedProviderStatus =
    (selectedModelInstanceId !== null
      ? serverConfig?.providers.find((provider) => provider.instanceId === selectedModelInstanceId)
      : undefined) ?? null;
  const projectCwd = projection?.thread.worktreePath ?? threadShell?.worktreePath ?? null;
  const composerMenu = useComposerCommandMenu({
    draftMessage: draft.text,
    ownerKey: draftKey,
    environmentId,
    threadShells: allThreadShells,
    currentThreadId: threadId,
    projectCwd,
    selectedProviderStatus,
    hasThread: true,
    hasCompactableConversation: chatBubbles.length > 0,
    enabled: isFocused && !sending && !operateDenied,
    onChangeDraftMessage: (text) => setComposerDraftText(draftKey, text),
    onOpenModelPicker: () => props.onOpenFullThread(),
  });
  const showSlashCommandPopover =
    composerMenu.trigger !== null &&
    (composerMenu.items.length > 0 || composerMenu.isLoading || composerMenu.error !== null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any pending auto-scroll animation frame when losing focus or unmounting
  useEffect(() => {
    const frameRef = pendingScrollFrameRef;
    if (!isFocused && frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [isFocused]);

  const scheduleScrollToBottom = (animated: boolean) => {
    if (!isFocused) return;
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
    const threadSettings = projection?.thread;
    if (!threadSettings) {
      Dialog.alert(
        gt("Could not send"),
        gt("The conversation is loading. Try again or open the full conversation."),
      );
      return;
    }
    const dispatchMode = resolveAssistantComposerDispatchMode({
      runtimeActive,
      activeRunStatus,
      preferredFollowUp: overrideMode ?? effectiveFollowUpMode,
    });
    sendingRef.current = true;
    setSending(true);
    const send = async () => {
      await editorRef.current?.flushPendingInput();
      const snapshot = getComposerDraftSnapshot(draftKey);
      if (!snapshot.text.trim() && snapshot.attachments.length === 0) return;
      void Haptics.selectionAsync();
      const attempt = await resolveAssistantTurnAttempt(pendingTurnRef.current, {
        threadId,
        draft: snapshot,
        settings: threadSettings,
        dispatchMode,
        prepareMessage: () => {
          const text = normalizeMobileSlashCommandText(
            snapshot.text,
            selectedProviderStatus?.slashCommands.map((cmd) => cmd.name),
          );
          return Effect.runPromise(
            prepareAssistantMessage(text === snapshot.text ? snapshot : { ...snapshot, text }, {
              environmentId,
              supportsImageUploads: capabilities !== undefined,
              uploadAttachment: (attachment) =>
                uploadComposerAttachmentShared(environmentId, attachment),
            }),
          );
        },
      });
      pendingTurnRef.current = attempt;
      if (attempt === null) return;
      const result = await startTurn({ environmentId, input: attempt.input });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) throw squashAtomCommandFailure(result);
        return;
      }
      pendingTurnRef.current = null;
      if (sameAssistantDraftContent(getComposerDraftSnapshot(draftKey), snapshot)) {
        clearComposerDraftContent(draftKey);
      }
      stickToBottomRef.current = true;
      userDraggingRef.current = false;
      scheduleScrollToBottom(true);
    };
    await send()
      .catch((error: unknown) => {
        Dialog.alert(
          gt("Message failed to send"),
          errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
        );
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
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

  const handleRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => {
    if (operateDenied || respondingApprovalId !== null) return;
    setRespondingApprovalId(requestId);
    const result = await respondToApproval({
      environmentId,
      input: { threadId, requestId, decision },
    });
    setRespondingApprovalId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not submit approval"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
    }
    return result;
  };

  const activeUserInputDraftMap = activePendingUserInput
    ? (userInputDrafts[activePendingUserInput.requestId] ?? {})
    : {};
  const activeUserInputAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activeUserInputDraftMap)
    : null;

  const handleSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: NonNullable<typeof activePendingUserInput>["questions"][number],
    optionValue: string,
  ) => {
    setUserInputDrafts((current) => {
      const reqDrafts = current[requestId] ?? {};
      const existing = reqDrafts[question.id];
      const nextQuestionDraft = togglePendingUserInputOptionSelection(
        question,
        existing,
        optionValue,
      );
      return {
        ...current,
        [requestId]: {
          ...reqDrafts,
          [question.id]: nextQuestionDraft,
        },
      };
    });
  };

  const handleChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    setUserInputDrafts((current) => {
      const reqDrafts = current[requestId] ?? {};
      const existing = reqDrafts[questionId] ?? {};
      return {
        ...current,
        [requestId]: {
          ...reqDrafts,
          [questionId]: { ...existing, customAnswer },
        },
      };
    });
  };

  const handleSubmitUserInput = async () => {
    if (
      operateDenied ||
      !activePendingUserInput ||
      activeUserInputAnswers === null ||
      respondingUserInputId !== null
    ) {
      return;
    }
    const requestId = activePendingUserInput.requestId;
    setRespondingUserInputId(requestId);
    const result = await respondToUserInput({
      environmentId,
      input: {
        threadId,
        requestId,
        answers: activeUserInputAnswers,
      },
    });
    setRespondingUserInputId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not submit reply"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
      return;
    }
    setUserInputDrafts((current) => {
      const next = { ...current };
      delete next[requestId];
      return next;
    });
  };

  const handleDismissUserInput = async () => {
    if (operateDenied || !activePendingUserInput || respondingUserInputId !== null) {
      return;
    }
    const requestId = activePendingUserInput.requestId;
    setRespondingUserInputId(requestId);
    const result = await dismissUserInput({
      environmentId,
      input: { threadId, requestId },
    });
    setRespondingUserInputId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not dismiss"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
    }
  };

  const conversations = buildAssistantConversationItems({
    threads: allThreadShells,
    environmentId,
    assistantThreadId: props.chat.assistantThreadId,
    assistantName: props.chat.name,
    nowMs: sheetOpenedAtMs,
  });
  const hasMultipleConversations = conversations.length > 1;
  const conversationCountBadge = hasMultipleConversations
    ? String(conversations.length)
    : undefined;
  const historyConversationIcon = resolveConversationHistoryIcon();
  const headerBadgeBg = props.isRainyWindow
    ? depthTokens.accent
    : (themeVariables?.["--color-primary"] ?? depthTokens.accent);
  const headerBadgeInk = props.isRainyWindow
    ? "#FFFFFF"
    : (themeVariables?.["--color-primary-foreground"] ?? "#FFFFFF");

  const openConversationSheet = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setSheetOpenedAtMs(Date.now());
    setConversationSheetOpen(true);
  };

  const switchToConversation = (nextConversationThreadId: string) => {
    setConversationSheetOpen(false);
    if (nextConversationThreadId === props.chat.conversationThreadId) return;
    if (props.onSwitchConversation) {
      props.onSwitchConversation(nextConversationThreadId);
    } else {
      props.onOpenFullThread(environmentId, nextConversationThreadId);
    }
  };

  const handleStartNewConversation = async () => {
    if (operateDenied || startingConversation) return;
    const targetProjectId =
      assistantShell?.projectId ?? threadShell?.projectId ?? projection?.thread.projectId ?? null;
    const targetModelSelection =
      assistantShell?.modelSelection ??
      threadShell?.modelSelection ??
      projection?.thread.modelSelection ??
      null;
    const targetRuntimeMode =
      assistantShell?.runtimeMode ??
      threadShell?.runtimeMode ??
      projection?.thread.runtimeMode ??
      DEFAULT_RUNTIME_MODE;
    if (!targetProjectId || !targetModelSelection) {
      Dialog.alert(
        gt("Could not start a conversation"),
        gt("Assistant settings are still syncing. Try again in a moment."),
      );
      return;
    }
    void Haptics.selectionAsync();
    setStartingConversation(true);
    const nextThreadId = ThreadId.make(uuidv4());
    const result = await createThread({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId: nextThreadId,
        projectId: targetProjectId,
        title: props.chat.name,
        assistantConversationOf: assistantThreadId,
        modelSelection: targetModelSelection,
        runtimeMode: targetRuntimeMode,
        interactionMode:
          assistantShell?.interactionMode ??
          threadShell?.interactionMode ??
          projection?.thread.interactionMode ??
          DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    setStartingConversation(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Could not start a conversation"),
          errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
        );
      }
      return;
    }
    setConversationSheetOpen(false);
    if (props.onSwitchConversation) {
      props.onSwitchConversation(String(nextThreadId));
    } else {
      props.onOpenFullThread(environmentId, String(nextThreadId));
    }
  };

  const handleDeleteConversation = (item: AssistantConversationItem) => {
    if (
      operateDenied ||
      item.isRoot ||
      item.id === props.chat.assistantThreadId ||
      deletingConversationId !== null
    ) {
      return;
    }
    Dialog.confirm({
      title: gt("Delete conversation {title}?", { title: item.title || gt("Conversation") }),
      message: gt(
        "This permanently deletes this conversation. Other conversations and the assistant are kept.",
      ),
      confirmText: gt("Delete conversation"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingConversationId(item.id);
          const result = await deleteThread({
            environmentId,
            input: { threadId: ThreadId.make(item.id) },
          });
          setDeletingConversationId((current) => (current === item.id ? null : current));
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              Dialog.alert(
                gt("Could not delete the conversation"),
                errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
              );
            }
            return;
          }
          const fallbackConversationId = resolveFallbackConversationId({
            conversations,
            currentConversationId: props.chat.conversationThreadId,
            deletedConversationId: item.id,
            assistantThreadId: props.chat.assistantThreadId,
          });
          if (
            fallbackConversationId !== null &&
            fallbackConversationId !== props.chat.conversationThreadId
          ) {
            switchToConversation(fallbackConversationId);
          }
        })();
      },
    });
  };

  const confirmDeleteAssistant = () => {
    if (operateDenied || deletingAssistant) return;
    Dialog.confirm({
      title: props.chat.isButler
        ? gt("Delete butler {name}?", { name: props.chat.name })
        : gt("Delete assistant {name}?", { name: props.chat.name }),
      message: gt("This permanently deletes the assistant and its conversation history."),
      confirmText: gt("Delete assistant"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingAssistant(true);
          const relatedConversationIds = allThreadShells
            .filter(
              (shell) =>
                shell.environmentId === environmentId &&
                shell.deletedAt == null &&
                shell.assistantConversationOf === assistantThreadId &&
                shell.id !== assistantThreadId,
            )
            .map((shell) => shell.id);
          for (const convId of relatedConversationIds) {
            await deleteThread({
              environmentId,
              input: { threadId: convId },
            });
          }
          const rootResult = await deleteThread({
            environmentId,
            input: { threadId: assistantThreadId },
          });
          setDeletingAssistant(false);
          if (rootResult._tag === "Failure" && !isAtomCommandInterrupted(rootResult)) {
            const error = squashAtomCommandFailure(rootResult);
            Dialog.alert(
              gt("Could not delete the assistant"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
            return;
          }
          onBack();
        })();
      },
    });
  };

  const historyConversationAction: AppBarAction = {
    accessibilityLabel: gt("Switch conversation"),
    icon: historyConversationIcon,
    badgeText: conversationCountBadge,
    selected: conversationSheetOpen,
    onPress: openConversationSheet,
  };

  const newConversationAction: AppBarAction = {
    accessibilityLabel: gt("Start a new assistant conversation"),
    icon: "square.and.pencil",
    disabled: operateDenied || startingConversation,
    loading: startingConversation,
    onPress: () => void handleStartNewConversation(),
  };

  const assistantManageMenu: AppBarMenu = {
    title: gt("Assistant actions"),
    icon: "ellipsis.circle",
    items: [
      {
        id: "switch-conversation",
        title: gt("Switch conversation ({count})", { count: Math.max(1, conversations.length) }),
        icon: "clock.arrow.circlepath",
        onPress: openConversationSheet,
      },
      {
        id: "new-conversation",
        title: gt("Start a new conversation"),
        icon: "square.and.pencil",
        disabled: operateDenied || startingConversation,
        onPress: () => void handleStartNewConversation(),
      },
      {
        id: "open-full",
        title: gt("Open full conversation"),
        icon: "arrow.up.right",
        onPress: () => props.onOpenFullThread(),
      },
      {
        id: "delete-assistant",
        title: gt("Delete assistant"),
        icon: "trash",
        destructive: true,
        disabled: operateDenied || deletingAssistant,
        onPress: confirmDeleteAssistant,
      },
    ],
  };

  const openMessageFileAttachment = (attachment: ChatFileAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(environmentId),
      threadId: String(threadId),
      attachmentId: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
    });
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

  const appBarTitleInner = (
    <>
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
      {hasMultipleConversations ? (
        <View className="flex-row items-center gap-0.5">
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 12,
                lineHeight: 15,
                fontWeight: "600",
                color: depthTokens.t3,
              },
            ]}
          >
            {conversationCountBadge}
          </AppText>
          <SymbolView name="chevron.down" size={11} tintColor={depthTokens.t3} />
        </View>
      ) : null}
    </>
  );

  const appBarTitleNode = hasMultipleConversations ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Switch conversation")}
      onPress={openConversationSheet}
      hitSlop={6}
      className="min-h-11 flex-row items-center gap-2 active:opacity-70"
    >
      {appBarTitleInner}
    </Pressable>
  ) : (
    <View className="flex-row items-center gap-2">{appBarTitleInner}</View>
  );

  const customIosTitleInner = (
    <>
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
      {hasMultipleConversations ? (
        <SymbolView name="chevron.down" size={11} tintColor={depthTokens.t3} />
      ) : null}
    </>
  );

  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      {!showCustomIosBar ? (
        <AppBar
          title={props.chat.name}
          titleContent={appBarTitleNode}
          iosTitleContent={appBarTitleNode}
          optionsVersion={[
            conversations.length,
            props.chat.conversationThreadId,
            props.chat.isButler,
          ]}
          onBack={props.onBack}
          actions={[historyConversationAction, newConversationAction]}
          menus={[assistantManageMenu]}
          hideBottomBorder
        />
      ) : null}

      <View className="flex-1" style={{ paddingTop: showCustomIosBar ? props.topOverlap : 0 }}>
        {showCustomIosBar ? (
          <View className="flex-row items-center justify-between border-b border-border-subtle/50 px-3 py-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Back to assistants")}
                onPress={props.onBack}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
              </Pressable>
              {hasMultipleConversations ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Switch conversation")}
                  onPress={openConversationSheet}
                  hitSlop={6}
                  className="min-h-11 min-w-0 shrink flex-row items-center gap-2 active:opacity-70"
                >
                  {customIosTitleInner}
                </Pressable>
              ) : (
                <View className="min-w-0 shrink flex-row items-center gap-2">
                  {customIosTitleInner}
                </View>
              )}
            </View>
            <View className="flex-row items-center gap-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Switch conversation")}
                onPress={openConversationSheet}
                hitSlop={8}
                className="relative h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView
                  name={historyConversationIcon}
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
                {conversationCountBadge ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: 1,
                      right: 0,
                      minWidth: 16,
                      height: 16,
                      paddingHorizontal: 4,
                      borderRadius: 8,
                      backgroundColor: headerBadgeBg,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 10,
                          lineHeight: 12,
                          fontWeight: "700",
                          color: headerBadgeInk,
                        },
                      ]}
                    >
                      {conversationCountBadge}
                    </AppText>
                  </View>
                ) : null}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Start a new assistant conversation")}
                disabled={operateDenied || startingConversation}
                onPress={() => void handleStartNewConversation()}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                {startingConversation ? (
                  <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                ) : (
                  <SymbolView
                    name="square.and.pencil"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Open full conversation")}
                onPress={() => props.onOpenFullThread()}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView
                  name="arrow.up.right"
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Delete assistant")}
                disabled={operateDenied || deletingAssistant}
                onPress={confirmDeleteAssistant}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="trash" size={15} tintColorClassName="accent-danger-foreground" />
              </Pressable>
            </View>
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
                  const hasUserText = entry.message.text.trim().length > 0;
                  const userMarkdown = hasUserText
                    ? formatAssistantUserMessageMarkdown(entry.message.text)
                    : "";
                  return (
                    <View key={entry.id} className="max-w-[85%] items-end gap-2 self-end">
                      <AssistantMessageAttachments
                        environmentId={environmentId}
                        threadId={threadId}
                        attachments={entry.message.attachments}
                        alignEnd
                        onPressPreview={setPreviewFile}
                        onPressVideo={setPreviewVideo}
                        onOpenAttachment={openMessageFileAttachment}
                      />
                      {hasUserText ? (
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
                      ) : null}
                    </View>
                  );
                }
                const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
                const hasBodyText = bodyText.trim().length > 0;
                const assistantAttachments =
                  entry.type === "message" ? entry.message.attachments : [];
                const timeLabel = formatMessageTime(entry.createdAt, locale);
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
                    <View className="min-w-0 flex-1 gap-1.5">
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
                      <AssistantMessageAttachments
                        environmentId={environmentId}
                        threadId={threadId}
                        attachments={assistantAttachments}
                        alignEnd={false}
                        onPressPreview={setPreviewFile}
                        onPressVideo={setPreviewVideo}
                        onOpenAttachment={openMessageFileAttachment}
                      />
                      {hasBodyText ? (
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
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}

            {subagentJumpBanner ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={subagentJumpBanner.label}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onOpenFullThread(
                    subagentJumpBanner.environmentId,
                    subagentJumpBanner.threadId,
                  );
                }}
                className="flex-row items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 active:opacity-75"
                style={{
                  backgroundColor: depthTokens.statusWarnBg,
                  borderColor: depthTokens.statusWarnColor,
                }}
              >
                <View className="min-w-0 flex-1 flex-row items-center gap-2">
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={14}
                    tintColor={depthTokens.statusWarnColor}
                  />
                  <AppText
                    textRole="caption"
                    numberOfLines={2}
                    className="flex-1 font-t3-medium"
                    style={{ color: depthTokens.statusWarnColor }}
                  >
                    {subagentJumpBanner.label}
                  </AppText>
                </View>
                <SymbolView
                  name="arrow.up.right"
                  size={14}
                  tintColor={depthTokens.statusWarnColor}
                />
              </Pressable>
            ) : null}

            {activePendingApproval ? (
              <PendingApprovalCard
                canOperateThread={!operateDenied}
                approval={activePendingApproval}
                respondingApprovalId={respondingApprovalId}
                onRespond={handleRespondToApproval}
              />
            ) : null}

            {activePendingUserInput ? (
              <View className="gap-3 rounded-[20px] border border-warning-border bg-card-alt p-4">
                <View className="gap-1">
                  <AppText
                    textRole="micro"
                    className="font-t3-bold uppercase tracking-[1px] text-warning-foreground"
                  >
                    {gt("Waiting for your reply")}
                  </AppText>
                  <AppText textRole="body" className="font-t3-semibold text-foreground">
                    {gt("Answer the questions below to continue")}
                  </AppText>
                </View>
                {activePendingUserInput.questions.map((question) => {
                  const questionDraft = activeUserInputDraftMap[question.id];
                  const responseDisabled =
                    operateDenied ||
                    activePendingUserInput.responseCapability === "not_resumable" ||
                    respondingUserInputId === activePendingUserInput.requestId;
                  return (
                    <View key={question.id} className="gap-2">
                      {question.header ? (
                        <AppText
                          textRole="micro"
                          className="font-t3-semibold text-foreground-muted"
                        >
                          {question.header}
                        </AppText>
                      ) : null}
                      <AppText textRole="caption" className="leading-5 text-foreground">
                        {question.question}
                      </AppText>
                      {question.options.length > 0 ? (
                        <View className="gap-1.5">
                          {question.options.map((option) => {
                            const optionValue = option.value ?? option.label.trim();
                            const selected = isPendingUserInputOptionSelected(
                              question,
                              questionDraft,
                              optionValue,
                            );
                            return (
                              <Pressable
                                key={optionValue}
                                accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                                accessibilityState={{
                                  checked: selected,
                                  disabled: responseDisabled,
                                }}
                                disabled={responseDisabled}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  handleSelectUserInputOption(
                                    activePendingUserInput.requestId,
                                    question,
                                    optionValue,
                                  );
                                }}
                                className={cn(
                                  "min-h-11 justify-center rounded-xl border px-3 py-2",
                                  selected
                                    ? "border-primary bg-primary/10"
                                    : "border-border bg-input",
                                )}
                              >
                                <AppText
                                  textRole="caption"
                                  className={cn(
                                    "font-t3-semibold",
                                    selected ? "text-foreground" : "text-foreground-secondary",
                                  )}
                                >
                                  {option.label}
                                </AppText>
                                {option.description && option.description !== option.label ? (
                                  <AppText
                                    textRole="micro"
                                    className="mt-0.5 text-foreground-muted"
                                  >
                                    {option.description}
                                  </AppText>
                                ) : null}
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}
                      {question.allowCustomAnswer !== false ? (
                        <AppTextInput
                          editable={!responseDisabled}
                          value={questionDraft?.customAnswer ?? ""}
                          onChangeText={(value) =>
                            handleChangeUserInputCustomAnswer(
                              activePendingUserInput.requestId,
                              question.id,
                              value,
                            )
                          }
                          placeholder={gt("Enter your own answer…")}
                          className="min-h-10 rounded-xl border border-input-border bg-input px-3 py-2 text-sm text-foreground"
                        />
                      ) : null}
                    </View>
                  );
                })}
                <View className="flex-row items-center gap-2">
                  <View className="flex-1">
                    <Button
                      label={gt("Submit reply")}
                      fullWidth
                      tone={activeUserInputAnswers ? "primary" : "secondary"}
                      disabled={
                        operateDenied ||
                        activePendingUserInput.responseCapability === "not_resumable" ||
                        respondingUserInputId === activePendingUserInput.requestId ||
                        activeUserInputAnswers === null
                      }
                      loading={respondingUserInputId === activePendingUserInput.requestId}
                      onPress={() => void handleSubmitUserInput()}
                    />
                  </View>
                  {activePendingUserInput.dismissible ? (
                    <Button
                      label={gt("Skip")}
                      tone="secondary"
                      disabled={
                        operateDenied || respondingUserInputId === activePendingUserInput.requestId
                      }
                      onPress={() => void handleDismissUserInput()}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {hasUnhandledPendingRequest ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => props.onOpenFullThread()}
                className="flex-row items-center justify-between rounded-2xl border border-warning/40 bg-warning/12 px-3.5 py-2.5 active:opacity-75"
              >
                <AppText textRole="caption" className="font-t3-medium text-warning-foreground">
                  {gt("Open the full conversation to review pending actions")}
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
          {showSlashCommandPopover ? (
            <View className="mb-2">
              <ComposerCommandPopover
                items={composerMenu.items}
                triggerKind={composerMenu.trigger?.kind ?? null}
                isLoading={composerMenu.isLoading}
                error={composerMenu.error}
                onSelect={composerMenu.onSelect}
              />
            </View>
          ) : null}
          {queuedRunCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("View {count} queued messages", { count: queuedRunCount })}
              onPress={() => props.onOpenFullThread()}
              className="mb-1.5 flex-row items-center justify-between rounded-2xl border border-border-subtle/70 bg-card/85 px-3 py-1.5 active:opacity-75"
              style={props.cardStyle}
            >
              <View className="flex-row items-center gap-1.5">
                <SymbolView name="list.number" size={12} tintColorClassName="accent-icon-muted" />
                <AppText textRole="micro" className="text-foreground-secondary">
                  {gt("Queued · {count} messages waiting", { count: queuedRunCount })}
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
                  {gt("Steer")}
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
                  {gt("Queue message")}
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
              onSelectionChange={composerMenu.onSelectionChange}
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
                  ? gt("Steer {name}", { name: props.chat.name })
                  : gt("Send a message to {name}", { name: props.chat.name })
              }
              style={{ flex: 1, minHeight: 36, maxHeight: 112 }}
            />
            <View className="mb-0.5 flex-row items-center gap-1.5">
              {runtimeActive && activeRunId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Stop reply")}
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
                        ? gt("Steer")
                        : gt("Queue message")
                      : gt("Send message")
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
        <AssistantConversationSheet
          open={conversationSheetOpen}
          assistantName={props.chat.name}
          conversations={conversations}
          currentConversationId={props.chat.conversationThreadId}
          appearance={props.themeAppearance}
          isRainyWindow={props.isRainyWindow}
          themeVariables={themeVariables}
          canOperate={!operateDenied}
          startingConversation={startingConversation}
          deletingConversationId={deletingConversationId}
          onSelectConversation={switchToConversation}
          onStartNewConversation={() => void handleStartNewConversation()}
          onDeleteConversation={handleDeleteConversation}
          onClose={() => setConversationSheetOpen(false)}
        />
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
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const selectWorkspaceTab = useSelectWorkspaceTab();
  const selectBoardSegment = useAtomSet(panoramicBoardSegmentAtom);
  const [showTasksOnly, setShowTasksOnly] = useState(false);

  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const viewVisible = isFocused && !headerOnly;
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs();
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();
  const boardCounts = { needs_you: 0, running: 0, error: 0, done: 0 };
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt != null) continue;
    boardCounts[classifyBoardStatus(thread).status] += 1;
  }

  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () => props.initialEnvironmentId ?? null,
  );
  const [creatingPreset, setCreatingPreset] = useState<AssistantPreset | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [historySheetTarget, setHistorySheetTarget] = useState<{
    readonly environmentId: EnvironmentId;
    readonly assistantThreadId: string;
  } | null>(null);
  const [historySheetOpenedAtMs, setHistorySheetOpenedAtMs] = useState(() => Date.now());
  const [startingHubConversation, setStartingHubConversation] = useState(false);
  const [deletingHubConversationId, setDeletingHubConversationId] = useState<string | null>(null);
  const [androidLongPressPayload, setAndroidLongPressPayload] =
    useState<OpenAssistantPayload<EnvironmentThreadShell> | null>(null);
  const localVisitsByKey = useMobileAssistantVisits();
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const prevResumeActiveRef = useRef(isFocused && AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const depthTokens = getGlimmerDepthTokens(themeAppearance);
  const activeAccentColor = isRainyWindow
    ? depthTokens.lampText
    : (themeVariables?.["--color-primary"] ?? depthTokens.lampText);
  const activePrimaryBg = isRainyWindow
    ? depthTokens.accent
    : (themeVariables?.["--color-primary"] ?? depthTokens.accent);
  const activePrimaryInk = isRainyWindow
    ? "#FFFFFF"
    : (themeVariables?.["--color-primary-foreground"] ?? "#FFFFFF");
  const presetSheetStyle: ViewStyle = {
    backgroundColor: isRainyWindow
      ? depthTokens.sheet
      : (themeVariables?.["--color-card"] ?? depthTokens.sheet),
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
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

  const clockEnabled = shouldRunAssistantElapsedClock({
    focused: viewVisible,
    appActive,
    hasLiveRunningClock,
    connectionPhase: activeEnvironment?.connection.phase ?? null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates tabular elapsed clocks once per second only while this screen is visible in the foreground with a live connected task
  useEffect(() => {
    if (!clockEnabled) {
      return;
    }
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [clockEnabled]);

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
    if (!viewVisible || !appActive || !activeEnvironmentId || !activeCustomConnectionKey) {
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
  }, [activeCustomConnectionKey, activeEnvironmentId, appActive, viewVisible]);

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
    const activeNow = viewVisible && appActive;
    const wasActive = prevResumeActiveRef.current;
    prevResumeActiveRef.current = activeNow;
    if (!activeNow || wasActive) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    for (const ref of roots) {
      threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
    }
  }, [appActive, familyRootsKey, viewVisible]);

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

  const historySheetOperateDenied = useEnvironmentScopeDenied(
    historySheetTarget?.environmentId ?? activeEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const historySheetAssistant =
    historySheetTarget !== null
      ? (threads.find(
          (shell) =>
            shell.environmentId === historySheetTarget.environmentId &&
            String(shell.id) === historySheetTarget.assistantThreadId &&
            shell.deletedAt == null,
        ) ?? null)
      : null;
  const historySheetConversations =
    historySheetTarget !== null
      ? buildAssistantConversationItems({
          threads,
          environmentId: historySheetTarget.environmentId,
          assistantThreadId: historySheetTarget.assistantThreadId,
          assistantName: historySheetAssistant?.title,
          nowMs: historySheetOpenedAtMs,
        })
      : [];

  const openAssistantHistorySheet = (environmentId: EnvironmentId, assistantThreadId: string) => {
    setHistorySheetOpenedAtMs(Date.now());
    setHistorySheetTarget({ environmentId, assistantThreadId });
  };

  const handleStartNewAssistantConversation = async (assistant: EnvironmentThreadShell) => {
    if (startingHubConversation) return;
    const profile = assistant.assistantProfile;
    const isButler = profile?.kind === "butler";
    const nextThreadId = ThreadId.make(uuidv4());
    setStartingHubConversation(true);
    const result = await createThread({
      environmentId: assistant.environmentId,
      input: {
        creationSource: "mobile",
        threadId: nextThreadId,
        projectId: assistant.projectId,
        title: assistant.title,
        assistantConversationOf: assistant.id,
        modelSelection: assistant.modelSelection,
        runtimeMode: assistant.runtimeMode,
        interactionMode: assistant.interactionMode,
        branch: null,
        worktreePath: null,
      },
    });
    setStartingHubConversation(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Could not start a conversation"),
          errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
        );
      }
      return;
    }
    setHistorySheetTarget(null);
    openAssistantChat({
      environmentId: assistant.environmentId,
      assistantThreadId: String(assistant.id),
      conversationThreadId: String(nextThreadId),
      name: assistant.title,
      role: profile?.role ?? "",
      preset: isButler ? "butler" : profile?.preset,
      isButler,
    });
  };

  const handleDeleteHubConversation = (item: AssistantConversationItem) => {
    if (
      !historySheetTarget ||
      historySheetOperateDenied ||
      item.isRoot ||
      item.id === historySheetTarget.assistantThreadId ||
      deletingHubConversationId !== null
    ) {
      return;
    }
    const targetEnvironmentId = historySheetTarget.environmentId;
    Dialog.confirm({
      title: gt("Delete conversation {title}?", { title: item.title || gt("Conversation") }),
      message: gt(
        "This permanently deletes this conversation. Other conversations and the assistant are kept.",
      ),
      confirmText: gt("Delete conversation"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingHubConversationId(item.id);
          const result = await deleteThread({
            environmentId: targetEnvironmentId,
            input: { threadId: ThreadId.make(item.id) },
          });
          setDeletingHubConversationId((current) => (current === item.id ? null : current));
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            Dialog.alert(
              gt("Could not delete the conversation"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
          }
        })();
      },
    });
  };

  const handleDeleteAssistantFromHub = (assistant: EnvironmentThreadShell) => {
    const isButler = assistant.assistantProfile?.kind === "butler";
    Dialog.confirm({
      title: isButler
        ? gt("Delete butler {name}?", { name: assistant.title })
        : gt("Delete assistant {name}?", { name: assistant.title }),
      message: gt("This permanently deletes the assistant and its conversation history."),
      confirmText: gt("Delete assistant"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          const relatedConversationIds = threads
            .filter(
              (shell) =>
                shell.environmentId === assistant.environmentId &&
                shell.deletedAt == null &&
                shell.assistantConversationOf === assistant.id &&
                shell.id !== assistant.id,
            )
            .map((shell) => shell.id);
          for (const convId of relatedConversationIds) {
            await deleteThread({
              environmentId: assistant.environmentId,
              input: { threadId: convId },
            });
          }
          const result = await deleteThread({
            environmentId: assistant.environmentId,
            input: { threadId: assistant.id },
          });
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            Dialog.alert(
              gt("Could not delete the assistant"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
          }
        })();
      },
    });
  };

  const buildLongPressOptions = (payload: OpenAssistantPayload<EnvironmentThreadShell>) => {
    const assistantConversations = buildAssistantConversationItems({
      threads,
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      assistantName: payload.assistant.title,
      nowMs,
    });
    const historyIcon = resolveConversationHistoryIcon();
    return [
      ...(assistantConversations.length > 1
        ? [
            {
              id: "switch-conversation",
              label: gt("Switch conversation ({count})", { count: assistantConversations.length }),
              icon: historyIcon,
              destructive: false,
              onPress: () => openAssistantHistorySheet(payload.environmentId, payload.threadId),
            },
          ]
        : []),
      {
        id: "new-conversation",
        label: gt("Start a new conversation"),
        icon: "square.and.pencil" as AppSymbolName,
        destructive: false,
        onPress: () => void handleStartNewAssistantConversation(payload.assistant),
      },
      {
        id: "open-full",
        label: gt("Open full conversation"),
        icon: "arrow.up.right" as AppSymbolName,
        destructive: false,
        onPress: () => openFullThread(payload.environmentId, payload.latestConversationId),
      },
      {
        id: "delete-assistant",
        label: gt("Delete assistant"),
        icon: "trash" as AppSymbolName,
        destructive: true,
        onPress: () => handleDeleteAssistantFromHub(payload.assistant),
      },
    ];
  };

  const handleLongPressAssistant = (payload: OpenAssistantPayload<EnvironmentThreadShell>) => {
    if (Platform.OS === "android") {
      setAndroidLongPressPayload(payload);
      return;
    }
    const options = buildLongPressOptions(payload);
    Dialog.alert(payload.assistant.title, gt("Choose an action"), [
      ...options.map((option) => ({
        text: option.label,
        ...(option.destructive ? { style: "destructive" as const } : {}),
        onPress: option.onPress,
      })),
      { text: gt("Cancel"), style: "cancel" },
    ]);
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    markVisited(payload.environmentId, [payload.threadId]);
    openFullThread(payload.environmentId, payload.threadId);
  };

  const handleCreateAssistant = async (payload: CreateAssistantPayload) => {
    if (creatingPreset !== null) return;
    if (!activeEnvironment || activeEnvironment.connection.phase !== "connected") {
      Dialog.alert(gt("Could not create the assistant"), gt("Connect to a Glimmer host first."));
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
          gt("Could not create the assistant"),
          errorDisplayMessage(error, m) ??
            gt("Could not prepare the workspace. Try again in a moment."),
        );
      }
      return;
    }

    const serverConfig = serverConfigs.get(environmentId) ?? null;
    const modelSelection = scheduledTaskDefaultModel(serverConfig, scratchResult.value);
    if (!modelSelection) {
      setCreatingPreset(null);
      Dialog.alert(
        gt("Could not create the assistant"),
        gt("No models are available on this host. Check providers in Settings."),
      );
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
          gt("Could not create the assistant"),
          errorDisplayMessage(error, m) ??
            gt("Could not create the assistant conversation. Try again in a moment."),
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
    props.mode === "workspace" || workspace !== null
      ? Math.max(insets.bottom + 24, (workspace?.bottomClearance ?? 0) + 24, 96)
      : Math.max(insets.bottom + 28, 36);

  const butlerDraft = butlerPreset ?? createAssistantPresetDraft("butler");
  const butlerCreating = creatingPreset === "butler";
  const butlerPresentation = existingButler
    ? resolveButlerHeroPresentation(
        {
          mood: existingButler.mood,
          subtitle: existingButler.subtitle,
          role: existingButler.role,
          latestActivityAt: existingButler.latestActivityAt,
          runningCount: existingButler.runningCount,
          waitingCount: existingButler.waitingCount,
          errorCount: existingButler.errorCount,
          unreadCount: existingButler.unreadCount,
          connectionPhase: activeEnvironment?.connection.phase ?? null,
          locale,
        },
        messages,
      )
    : null;
  const butlerRunningClockLabel =
    butlerRunningStartedAtMs !== null
      ? formatGlimmerClockDuration(Math.max(0, nowMs - butlerRunningStartedAtMs))
      : (butlerPresentation?.statusLabel ?? gt("Running"));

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
      accessibilityLabel: searchOpen
        ? gt("Close search")
        : gt("Search assistants or delegated tasks"),
      icon: searchOpen ? "xmark" : "magnifyingglass",
      selected: searchOpen,
      onPress: toggleSearch,
    },
    {
      accessibilityLabel: gt("Add a specialist assistant"),
      icon: "plus",
      onPress: openPresetPicker,
    },
  ];

  const butlerCardBorderColor =
    butlerPresentation?.statusTone === "waiting"
      ? isDark
        ? "rgba(251, 191, 36, 0.32)"
        : "rgba(154, 67, 6, 0.24)"
      : butlerPresentation?.statusTone === "error"
        ? isDark
          ? "rgba(249, 112, 102, 0.32)"
          : "rgba(185, 28, 28, 0.22)"
        : butlerPresentation?.statusTone === "running" && isRainyWindow
          ? isDark
            ? "rgba(59, 158, 255, 0.24)"
            : "rgba(0, 113, 227, 0.18)"
          : depthTokens.line;

  const butlerCardSurfaceStyle: ViewStyle = {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    ...(isRainyWindow
      ? { backgroundColor: depthTokens.sheet, borderWidth: 1, borderColor: butlerCardBorderColor }
      : {}),
  };

  const boardSummary = (
    <AppText
      textRole="micro"
      numberOfLines={1}
      style={[GLIMMER_TABULAR_NUM_STYLE, { marginTop: 6, color: depthTokens.t2 }]}
    >
      {gt("{waiting} waiting · {running} running · {errors} errors", {
        waiting: boardCounts.needs_you,
        running: boardCounts.running,
        errors: boardCounts.error,
      })}
    </AppText>
  );

  const butlerHero =
    existingButler && butlerPresentation ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Open butler {name}", { name: existingButler.name })}
        className={!isRainyWindow ? "border border-border-subtle/80 bg-card" : undefined}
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
        onLongPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          const targetConversationId = existingButler.history[0]?.id ?? existingButler.thread.id;
          handleLongPressAssistant({
            threadId: existingButler.thread.id,
            environmentId: existingButler.thread.environmentId,
            assistant: existingButler.thread,
            latestConversationId: targetConversationId,
          });
        }}
        style={({ pressed }) => [
          butlerCardSurfaceStyle,
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            opacity: pressed ? 0.72 : 1,
          },
        ]}
      >
        <AssistantAvatarSvg
          preset="butler"
          seed={existingButler.thread.id}
          mood={existingButler.mood}
          appearance={themeAppearance}
          eyeColor={isRainyWindow ? depthTokens.sheet : undefined}
          size={58}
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
            </View>

            {butlerPresentation.statusTone === "waiting" ? (
              <View
                style={{
                  height: 22,
                  paddingHorizontal: 9,
                  borderRadius: 11,
                  backgroundColor: depthTokens.statusWarnBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: depthTokens.statusWarnColor,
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
                    color: depthTokens.statusWarnColor,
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
                <GlimmerLampDot
                  appearance={themeAppearance}
                  size="sm"
                  style={!isRainyWindow ? { backgroundColor: activeAccentColor } : undefined}
                />
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 14,
                      lineHeight: 20,
                      fontWeight: "500",
                      color: activeAccentColor,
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
                  accessibilityLabel={gt("New activity")}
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
          {boardSummary}
        </View>
      </Pressable>
    ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Enable the butler")}
        className={!isRainyWindow ? "border border-border-subtle/80 bg-card" : undefined}
        disabled={creatingPreset !== null}
        onPress={() => {
          void Haptics.selectionAsync();
          void handleCreateAssistant({
            preset: "butler",
            name: butlerDraft.name,
            profile: butlerDraft.profile,
          });
        }}
        style={({ pressed }) => [
          butlerCardSurfaceStyle,
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            opacity: creatingPreset !== null && !butlerCreating ? 0.55 : pressed ? 0.72 : 1,
          },
        ]}
      >
        <AssistantAvatarSvg
          preset="butler"
          appearance={themeAppearance}
          eyeColor={isRainyWindow ? depthTokens.sheet : undefined}
          size={58}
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
                {butlerDraft.name}
              </AppText>
            </View>

            <View
              style={{
                height: 28,
                paddingHorizontal: 13,
                borderRadius: 14,
                backgroundColor: activePrimaryBg,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {butlerCreating ? (
                <AppActivityIndicator color={activePrimaryInk} />
              ) : (
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: activePrimaryInk,
                    includeFontPadding: false,
                  }}
                >
                  {gt("Enable")}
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
          {boardSummary}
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
            accessibilityLabel={gt("Add a specialist assistant")}
            icon="plus"
            onPress={openPresetPicker}
          />
          <Toolbar.Button
            identifier="assistants-search"
            accessibilityLabel={
              searchOpen ? gt("Close search") : gt("Search assistants or delegated tasks")
            }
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
          title={gt("Assistant")}
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          onBack={props.onBack}
          actions={listBarActions}
          hideBottomBorder
        />
      ) : Platform.OS === "android" ? (
        <AppBar
          title={gt("Assistant")}
          titleContent={
            isRainyWindow ? (
              <GlimmerHeaderTitle title={gt("Assistant")} appearance={themeAppearance} fit />
            ) : undefined
          }
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          actions={listBarActions}
          hideBottomBorder
        />
      ) : null}

      <View className="flex-1">
        <AssistantHubPanel
          threads={threads}
          environmentId={activeEnvironmentId}
          localVisitsByKey={localVisitsByKey}
          appearance={themeAppearance}
          isRainyWindow={isRainyWindow}
          accentColor={activeAccentColor}
          nowMs={nowMs}
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          titleHeader={
            environments.length > 1 ? (
              <View className="pb-1 pt-1">
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 16,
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
            ) : undefined
          }
          header={
            <>
              {butlerHero}
              <View className="mx-4 my-2 flex-row gap-2">
                <Chip
                  label={gt("Delegated tasks")}
                  selected={showTasksOnly}
                  onPress={() => setShowTasksOnly(!showTasksOnly)}
                />
                <Chip
                  label={gt("Collaboration rooms")}
                  onPress={() => {
                    selectBoardSegment("collaboration");
                    selectWorkspaceTab("board");
                  }}
                />
              </View>
            </>
          }
          showTasksOnly={showTasksOnly}
          excludeButler
          bottomPadding={bottomPadding}
          onOpenPresets={openPresetPicker}
          onOpenAssistant={handleOpenAssistant}
          onLongPressAssistant={handleLongPressAssistant}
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
            accessibilityLabel={gt("Close specialist assistant menu")}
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
                  {gt("Add a specialist assistant")}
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
                accessibilityLabel={gt("Close")}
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
                  {gt("All built-in specialist assistants have been added")}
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
                        accessibilityLabel={gt("Create and open {name}", { name: card.name })}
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

      <AssistantConversationSheet
        open={historySheetTarget !== null && historySheetAssistant !== null}
        assistantName={historySheetAssistant?.title ?? gt("Assistant")}
        conversations={historySheetConversations}
        appearance={themeAppearance}
        isRainyWindow={isRainyWindow}
        themeVariables={themeVariables}
        canOperate={!historySheetOperateDenied}
        startingConversation={startingHubConversation}
        deletingConversationId={deletingHubConversationId}
        onSelectConversation={(conversationId) => {
          const assistant = historySheetAssistant;
          setHistorySheetTarget(null);
          if (!assistant) return;
          const profile = assistant.assistantProfile;
          const isButler = profile?.kind === "butler";
          openAssistantChat({
            environmentId: assistant.environmentId,
            assistantThreadId: String(assistant.id),
            conversationThreadId: conversationId,
            name: assistant.title,
            role: profile?.role ?? "",
            preset: isButler ? "butler" : profile?.preset,
            isButler,
          });
        }}
        onStartNewConversation={() => {
          if (historySheetAssistant) {
            void handleStartNewAssistantConversation(historySheetAssistant);
          }
        }}
        onDeleteConversation={handleDeleteHubConversation}
        onClose={() => setHistorySheetTarget(null)}
      />

      {androidLongPressPayload !== null ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setAndroidLongPressPayload(null)}
        >
          <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close assistant actions")}
              onPress={() => setAndroidLongPressPayload(null)}
              style={{ flex: 1 }}
            />
            <View
              style={[
                presetSheetStyle,
                {
                  paddingTop: 10,
                  paddingBottom: Math.max(insets.bottom + 16, 24),
                },
              ]}
            >
              <View style={{ alignItems: "center", paddingBottom: 12 }}>
                <View
                  style={{
                    width: 36,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: depthTokens.t4,
                  }}
                />
              </View>
              <AppText
                numberOfLines={1}
                style={{
                  paddingHorizontal: 20,
                  paddingBottom: 10,
                  fontSize: 17,
                  lineHeight: 22,
                  fontWeight: "600",
                  color: depthTokens.t1,
                  includeFontPadding: false,
                }}
              >
                {androidLongPressPayload.assistant.title}
              </AppText>
              {buildLongPressOptions(androidLongPressPayload).map((option, index) => (
                <View key={option.id}>
                  {index > 0 ? (
                    <View
                      style={{
                        marginHorizontal: 20,
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: depthTokens.line,
                      }}
                    />
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={option.label}
                    onPress={() => {
                      setAndroidLongPressPayload(null);
                      option.onPress();
                    }}
                    style={({ pressed }) => ({
                      minHeight: 50,
                      paddingHorizontal: 20,
                      paddingVertical: 12,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <SymbolView
                      name={option.icon}
                      size={17}
                      tintColor={option.destructive ? depthTokens.bad : depthTokens.t2}
                    />
                    <AppText
                      style={{
                        fontSize: 16,
                        lineHeight: 21,
                        fontWeight: "500",
                        color: option.destructive ? depthTokens.bad : depthTokens.t1,
                        includeFontPadding: false,
                      }}
                    >
                      {option.label}
                    </AppText>
                  </Pressable>
                </View>
              ))}
              <View
                style={{
                  marginTop: 6,
                  marginHorizontal: 20,
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: depthTokens.line,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Cancel")}
                onPress={() => setAndroidLongPressPayload(null)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <AppText
                  style={{
                    fontSize: 15,
                    lineHeight: 20,
                    fontWeight: "600",
                    color: depthTokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {gt("Cancel")}
                </AppText>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
