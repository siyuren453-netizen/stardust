import type { LegendListRef } from "@legendapp/list/react-native";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import type { WorkflowOpening } from "@t3tools/client-runtime/state/subagentRuntime";
import type {
  AssistantCitation,
  EnvironmentId,
  MessageId,
  OrchestrationV2ProjectedTurnItem,
  RunId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import { hasThreadLinks, threadLinkRefs } from "@t3tools/shared/threadLinks";
import type { useMessages } from "gt-react-native";
import type { ReactNode, RefObject } from "react";
import { Platform, type ColorValue } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import type { SourcePathSpan } from "../../../custom";
import type { deriveThreadWorkLogSizing, LayoutVariant } from "../../../lib/layout";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
  ThreadFeedLatestRun,
  ThreadFeedMessage,
} from "../../../lib/threadActivity";
import type {
  MarkdownFileContextMenu,
  MarkdownImageRenderer,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText";
import type { QueuedThreadMessage } from "../../../state/thread-outbox-model";
import type { ReviewCommentColors } from "../../review/ReviewCommentCard";
import type { GroupedThreadFeedRow } from "../pending-thread-feed";
import type { ThreadStatusLineModel } from "../thread-context-divider";
import type { ThreadWorkGroupScrollPosition } from "../thread-feed-scroll-position";
import type { ThreadChangesSummaryCardProps } from "../ThreadChangesSummaryCard";
import type { ThreadContentPresentation } from "../threadContentPresentation";
import type { WorktreeSetupCardProps } from "../worktree-setup-card";

export const linkedThreadEnvironmentIds = (markdown: string, environmentId: EnvironmentId) =>
  hasThreadLinks(markdown)
    ? threadLinkRefs(markdown, environmentId).map((ref) => ref.environmentId)
    : [];

export const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  // iOS blockquotes and selectable text measure separately; definite bubble width matches UIKit's drawing width.
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

export const FEED_PADDING_TOP = 12;
export const VIEWED_IMAGE_GAP = 8;
export const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
export const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
export const RAINY_WINDOW_BUBBLE_PALETTE = {
  light: {
    userBackground: "#ECECE8",
    userBorder: "transparent",
    userFadeColor: "#ECECE8",
  },
  dark: {
    userBackground: "#1C1C21",
    userBorder: "transparent",
    userFadeColor: "#1C1C21",
  },
} as const;
// Virtualization remounts old rows; only newly created content should replay an entrance.
const FRESH_ENTRY_WINDOW_MS = 3_000;
export function isFreshTimestamp(input: string): boolean {
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ENTRY_WINDOW_MS;
}

// LegendList only computes hook visibility when the list has a viewability config.
export const THREAD_MEDIA_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

export const DISCLOSURE_DETAIL_DELAY_MS = 135;
export const DISCLOSURE_DETAIL_FADE_MS = 70;

export interface ThreadFeedHistoryControls {
  readonly automaticCursor?: string | null;
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: () => void;
  /** Loads earlier history down to the entry, in one request. */
  readonly onLoadThrough: (entryId: string) => void;
}

export interface ThreadFeedProps {
  readonly runLabels?: ReadonlyMap<
    RunId,
    {
      label: string;
      provider: string;
      iconUrl?: string | undefined;
      account: string | undefined;
    }
  >;
  readonly toolCallVisibility?: ToolCallVisibility;
  readonly expandProcessByDefault?: boolean;
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly preparingWorktree?: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly onEditPendingMessage: ((message: QueuedThreadMessage) => void) | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while the thread's creation is queued: reading detail then caches a not-found as deleted. */
  readonly detailRef: ScopedThreadRef | null;
  readonly threadTitle: string;
  readonly workspaceRoot?: string | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingHandoff?: HandoffEndpoints | null;
  /** Thread states that close the feed: background work, then snooze or settle. */
  readonly statusLines?: ReadonlyArray<ThreadStatusLineModel>;
  readonly contentPresentation: ThreadContentPresentation;
  readonly onReconnect?: (() => void) | undefined;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: MessageId | null;
  /** A message to scroll to once it is in the feed; see `onJumpedToMessage`. */
  readonly jumpToMessageId?: MessageId | null;
  readonly onJumpedToMessage?: () => void;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly sendingWithKeyboard?: boolean;
  readonly fitShortFeedToViewport?: boolean;
  readonly topOverlayInset?: number;
  readonly contentBottomInset?: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly stepCount?: number;
  readonly onOpenSteps?: (() => void) | undefined;
  readonly runDurationMsByRunId?: ReadonlyMap<RunId, number>;
  readonly onOpenRunSteps?: ((runId: RunId) => void) | undefined;
  readonly retrySources: ReadonlyMap<RunId, ThreadFeedMessage>;
  readonly retryingMessageId?: MessageId | null;
  readonly onResendUserMessage?: ((message: ThreadFeedMessage) => void) | undefined;
  readonly onInteractiveTouch?: (() => void) | undefined;
  readonly hasPendingApproval?: boolean | undefined;
  readonly changesSummary?: ThreadChangesSummaryCardProps | null | undefined;
  readonly isRainyWindow?: boolean;
  readonly themeAppearance?: "light" | "dark";
}

/** The reply a link sits in; a file it cites may be where the agent worked before writing it. */
export type MarkdownLinkReply = Pick<
  OrchestrationV2ProjectedTurnItem,
  "sourceThreadId" | "sourceItemId"
>;

export interface MarkdownLinkHandlers {
  readonly onLinkPress: (href: string, reply?: MarkdownLinkReply) => void;
  readonly fileContextMenu: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction: (
    href: string,
    actionId: string,
    reply?: MarkdownLinkReply,
  ) => void;
  /** `withGallery` pages the image through its message's images; the feed's viewer sits outside that scope. */
  readonly onImagePress?: (
    href: string,
    withGallery?: (source: FilePreviewSource) => FilePreviewSource,
  ) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
}

export interface MarkdownStyleSets {
  readonly user: MarkdownStyleSet;
  readonly assistant: MarkdownStyleSet;
}

export interface MarkdownStyleSet {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

export interface RunFooterMetric {
  readonly durationMs: number | null;
  readonly stepCount: number;
  readonly foldRunId: RunId | null;
}

export type DisclosureLayout = {
  /** Each row's top relative to the anchor row's top, before the toggle. */
  positions: ReadonlyMap<string, number>;
  anchorIndex: number;
  /** Distance from the anchor's top to the end of the content, before the toggle. */
  anchorToEnd: number;
  list: LegendListRef;
  playing: boolean;
};

export interface ThreadFeedInteractionState {
  readonly copiedRowId: string | null;
  readonly expandedWorkGroups: Record<string, boolean>;
  readonly expandedWorkRows: Record<string, boolean>;
  readonly expandedTurnIds: ReadonlySet<RunId>;
  readonly collapsedRunIds: ReadonlySet<RunId>;
  readonly revealedMessageId: MessageId | null;
}

export type ThreadFeedEntryRenderProps = Pick<
  ThreadFeedProps,
  | "environmentId"
  | "runLabels"
  | "onUseArtifactTemplate"
  | "onCiteAssistantText"
  | "skills"
  | "dispatchingMessageId"
  | "onEditPendingMessage"
  | "threadId"
  | "workspaceRoot"
  | "worktreeSetup"
> & {
  /** The fold row of the turn the worktree setup handed off to. */
  readonly setupFoldRowId: string | null;
  readonly setupDetailsOpen: boolean;
  readonly onOpenSetupDetails: () => void;
  readonly pendingFoldMessageId: string | null;
  readonly formatMessageTime: (input: string) => string;
  readonly copiedRowId: string | null;
  readonly expandedWorkRows: Record<string, boolean>;
  readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly firstAssistantMessageIds: ReadonlySet<string>;
  readonly terminalAssistantMessageIds: ReadonlySet<string>;
  readonly unsettledTurnId: RunId | null;
  readonly compactionLabelsByEntryId: ReadonlyMap<string, { title: string; compacting: string }>;
  readonly failedRunIds: ReadonlySet<RunId>;
  readonly onCopyWorkRow: (rowId: string, value: string) => void;
  readonly onToggleWorkGroup: (groupId: string, anchorKey?: string) => void;
  readonly onToggleWorkRow: (rowId: string, anchorKey?: string, groupId?: string) => void;
  readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
  readonly onToggleTurnFold: (runId: RunId) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly markdownLinkHandlers: MarkdownLinkHandlers;
  readonly renderMarkdownImage: MarkdownImageRenderer;
  readonly renderViewedImage: MarkdownImageRenderer;
  readonly renderReasoning: (text: string) => ReactNode;
  readonly onPressSourcePath: (span: Extract<SourcePathSpan, { readonly kind: "path" }>) => void;
  readonly iconSubtleColor: ColorValue;
  readonly replyActionSize: { readonly button: number; readonly icon: number };
  readonly screenColor: string;
  readonly userBubbleColor: ColorValue;
  readonly userBubbleBorderColor: string | null;
  readonly userBubbleFadeColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSets;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly reviewCommentBubbleWidth: number;
  readonly isRainyWindow: boolean;
  readonly themeAppearance: "light" | "dark";
  readonly reduceMotion: boolean;
  readonly runMetricsByRunId: ReadonlyMap<RunId, RunFooterMetric>;
  readonly completedRunSummaryByRunId: ReadonlyMap<RunId, string>;
  readonly completedSubagentsByRunId: ReadonlyMap<RunId, ReadonlyArray<ThreadFeedActivity>>;
  readonly collapsedCompletedRunIds: ReadonlySet<RunId>;
  readonly hasPendingApproval: boolean;
  readonly onOpenRunSteps?: ((runId: RunId) => void) | undefined;
  readonly retrySources: ReadonlyMap<RunId, ThreadFeedMessage>;
  readonly retryingMessageId: MessageId | null;
  readonly onResendUserMessage?: ((message: ThreadFeedMessage) => void) | undefined;
  readonly onInteractiveTouch?: (() => void) | undefined;
  readonly duoColumns: boolean;
  readonly userBubbleMaxWidth: number;
  readonly markdownContentWidth: number;
  readonly assistantMarkdownContentWidth: number;
  readonly contentWidth: number;
  readonly threadTitle: string;
  readonly workflowOpening: WorkflowOpening | null;
  readonly userMessageGrouping: GroupedThreadFeedRow["userMessageGrouping"];
  readonly m: ReturnType<typeof useMessages>;
};
