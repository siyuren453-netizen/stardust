import {
  resolveEnvironmentMachineName,
  type EnvironmentServerConfig,
} from "@t3tools/client-runtime/connection";
import { resolveToolHost } from "../../lib/tool-host";
import type { EnvironmentId, AssistantPreset, OrchestrationV2RunStatus } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";

import { msg } from "gt-react-native";
import { m, type MessageResolver } from "../../i18n/messages";
import { getGlimmerDepthTokens, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import { resolveAssistantThreadRunStartedAtMs } from "../../custom/AssistantHubPanel";
import { classifyBoardStatus } from "../../custom/panoramicBoard";
import {
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
  type AssistantMood,
} from "../../custom/assistantProfiles";
import type { ThreadFeedEntry } from "../../lib/threadActivity";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { MenuProps } from "../../components/ui/Menu.types";

export interface AssistantCardAction {
  readonly id: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly destructive?: boolean;
  readonly onPress: () => void;
}

export function buildAssistantCardMenu(
  options: readonly AssistantCardAction[],
): Pick<MenuProps, "actions" | "onPressAction"> {
  return {
    actions: options.map(({ id, label, icon, destructive }) => ({
      id,
      title: label,
      image: typeof icon === "string" ? icon : icon.ios,
      ...(destructive ? { attributes: { destructive: true } } : {}),
    })),
    onPressAction: ({ nativeEvent }) => {
      options.find(({ id }) => id === nativeEvent.event)?.onPress();
    },
  };
}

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

export function formatMessageTime(iso: string, locale: string): string {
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
      title: thread.title.trim()
        ? displayThreadTitle(thread.title.trim(), resolve)
        : resolve(msg("Subtask")),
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
  if (isAttachmentOnlyBootstrapPrompt(text)) {
    return "";
  }
  return replaceComposerContextReferences(
    text,
    (ref) => `[${ref.label}](t3-context://v1/${ref.kind}/${ref.contextId})`,
  );
}

export function countCrossProjectBoardStatuses(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  activeEnvironmentId: EnvironmentId | null,
): { needs_you: number; running: number; error: number; done: number } {
  const counts = { needs_you: 0, running: 0, error: 0, done: 0 };
  for (const thread of threads) {
    if (activeEnvironmentId !== null && thread.environmentId !== activeEnvironmentId) continue;
    if (thread.deletedAt !== null && thread.deletedAt !== undefined) continue;
    if (thread.archivedAt !== null && thread.archivedAt !== undefined) continue;
    counts[classifyBoardStatus(thread).status] += 1;
  }
  return counts;
}

export function resolveAssistantHubSheetAppearance(input: {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly themeVariables?: MobileThemeVariables | undefined;
}): {
  readonly depthTokens: GlimmerDepthTokens;
  readonly activeAccentColor: string;
  readonly presetSheetStyle: {
    readonly backgroundColor: string;
    readonly borderTopLeftRadius: number;
    readonly borderTopRightRadius: number;
  };
  readonly presetScrimColor: string;
} {
  const isDark = input.appearance === "dark";
  const depthTokens = getGlimmerDepthTokens(input.appearance);
  return {
    depthTokens,
    activeAccentColor: input.isRainyWindow
      ? depthTokens.lampText
      : (input.themeVariables?.["--color-primary"] ?? depthTokens.lampText),
    presetSheetStyle: {
      backgroundColor: input.isRainyWindow
        ? depthTokens.sheet
        : (input.themeVariables?.["--color-card"] ?? depthTokens.sheet),
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
    },
    presetScrimColor: isDark ? "rgba(4, 9, 18, 0.58)" : "rgba(14, 26, 32, 0.28)",
  };
}

export function resolveActiveAssistantEnvironment<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly connection: { readonly phase: string };
  },
>(environments: ReadonlyArray<T>, selectedEnvironmentId: EnvironmentId | null): T | null {
  const { selected, hosts } = resolveToolHost(environments, selectedEnvironmentId);
  return selected ?? (hosts.length === 1 ? (hosts[0] ?? null) : null);
}

export function formatPreparedConnectionKey(
  prepared: {
    readonly httpBaseUrl: string;
    readonly httpAuthorization?:
      | { readonly _tag: "Dpop"; readonly accessToken: string }
      | { readonly _tag: "Bearer"; readonly token: string }
      | { readonly _tag: string }
      | null
      | undefined;
  } | null,
): string | null {
  if (!prepared) return null;
  const auth = prepared.httpAuthorization;
  const credential =
    auth?._tag === "Dpop" && "accessToken" in auth
      ? auth.accessToken
      : auth?._tag === "Bearer" && "token" in auth
        ? auth.token
        : "";
  return `${prepared.httpBaseUrl}\0${credential}`;
}

export function buildAssistantHubLookupMaps(input: {
  readonly projects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: string;
    readonly title: string;
  }>;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly serverConfig?: EnvironmentServerConfig | null | undefined;
  }>;
}): {
  readonly projectTitleByKey: Map<string, string>;
  readonly environmentLabelById: Map<EnvironmentId, string>;
} {
  return {
    projectTitleByKey: new Map(
      input.projects.map(
        (project) => [`${project.environmentId}:${project.id}`, project.title] as const,
      ),
    ),
    environmentLabelById: new Map(
      input.environments.map(
        (entry) => [entry.environmentId, resolveEnvironmentMachineName(entry)] as const,
      ),
    ),
  };
}
