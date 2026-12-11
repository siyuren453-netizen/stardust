import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { useIsFocused } from "@react-navigation/native";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { hasQuestionAnswer } from "@t3tools/client-runtime/work-log/user-input";
import type { MessageId, RunId } from "@t3tools/contracts";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "@t3tools/shared/chatList";
import { htmlRenderFrameHeight } from "@t3tools/shared/htmlRender";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";

import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useBarInset, useContentTopInset } from "../../components/ui/useBarInset";
import { VideoPreviewModal } from "../../components/ui/VideoPreviewModal";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useReduceMotionEnabled } from "../../lib/appState";
import { isDuoDevice } from "../../lib/device-type";
import { FONT_FAMILIES } from "../../lib/fontFamilies";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadWorkLogSizing,
} from "../../lib/layout";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  createThreadFeedCache,
  deriveThreadFeedPresentation,
  failedFeedRunIds,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  messageFoldRunId,
  threadFeedCompactionLabels,
  threadFeedRunIsUnsettled,
} from "../../lib/threadActivity";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { perfProbe } from "../development/perf-probe-hooks";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { useReviewCommentColors } from "../review/ReviewCommentCard";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  DisclosureRow,
  PerfContentMark,
  ThreadFeedLoadEarlierControl,
  ThreadFeedPlaceholder,
  ThreadFeedScrollView,
  ThreadMediaVisibility,
} from "./feed/FeedChrome";
import { renderFeedEntry } from "./feed/FeedRowRenderers";
import { MessageImageGalleryScope } from "./feed/MessageAttachments";
import {
  deriveRunMetricsByRunId,
  resolveCollapsedCompletedRunIds,
  resolveFirstAssistantMessageIdsByRun,
  resolveLastCompletedAssistantMessageId,
  resolveTerminalAssistantMessageIds,
  useCompletedRunSummaries,
} from "./feed/threadFeedDerivations";
import {
  ASSISTANT_ROW_HORIZONTAL_PADDING,
  FEED_PADDING_TOP,
  RAINY_WINDOW_BUBBLE_PALETTE,
  THREAD_MEDIA_VIEWABILITY_CONFIG,
  type MarkdownStyleSets,
  type ThreadFeedHistoryControls,
  type ThreadFeedProps,
} from "./feed/types";
import {
  createInitialInteractionState,
  useThreadFeedDisclosure,
} from "./feed/useThreadFeedDisclosure";
import { useThreadFeedLinkAndMedia } from "./feed/useThreadFeedLinkAndMedia";
import {
  useThreadFeedMessageJump,
  useThreadFeedViewportScroll,
} from "./feed/useThreadFeedViewportScroll";
import { htmlRenderRowHeight } from "./HtmlRenderWebView";
import {
  appendGuestPendingMessages,
  appendPendingThreadMessages,
  createPendingTurnAppender,
  createThreadFeedGrouping,
  isCompactionCommandFeedEntry,
  type GroupedThreadFeedRow,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { ThreadContextDivider, ThreadStatusLine } from "./thread-context-divider";
import { hasVariableRunFoldContent, resolveThreadFeedFixedItemSize } from "./thread-feed-item-size";
import type { ThreadWorkGroupScrollPosition } from "./thread-feed-scroll-position";
import { ThreadHandoffDivider, ThreadModelSwitchDivider } from "./thread-handoff-row";
import { collapsedWorkLogHeight, WORK_GROUP_TOGGLE_HEIGHT } from "./thread-work-log";
import { useWorkflowOpening } from "./thread-workflow-opening";
import { ThreadChangesSummaryCard } from "./ThreadChangesSummaryCard";
import {
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
} from "./threadFeedEndFollow";
import { useThreadGuestShare } from "./ThreadGuestShareBar";
import { ThreadInlineQueuedMessages } from "./ThreadInlineQueuedMessages";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";
import {
  WorktreePreparingHeader,
  WorktreeSetupCard,
  WorktreeSetupDetails,
  worktreeSetupHandedOff,
} from "./worktree-setup-card";

export { resolveFirstAssistantMessageIdsByRun };
export type { ThreadFeedHistoryControls, ThreadFeedProps };

function useMarkdownStyles(options?: {
  readonly isRainyWindow?: boolean;
  readonly themeAppearance?: "light" | "dark";
}): MarkdownStyleSets {
  const { appearance } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const appleLightSurface = options?.isRainyWindow !== true && options?.themeAppearance === "light";
  const markdownBodyColor = theme["--color-md-body"];
  const markdownStrongColor = theme["--color-md-strong"];
  const markdownLinkColor = theme["--color-md-link"];
  const markdownBlockquoteBorder = theme["--color-md-blockquote-border"];
  const markdownCodeBg = appleLightSurface ? "#FFFFFF" : theme["--color-md-code-bg"];
  const markdownCodeText = theme["--color-md-code-text"];
  const markdownInlineCodeText = theme["--color-foreground-secondary"];
  const markdownHrColor = theme["--color-md-hr"];
  // Native chip drawing parses opaque hex only, and this role is translucent.
  const contextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-user-bubble"],
  );
  const markdownUserBodyColor = theme["--color-user-bubble-foreground"];
  const markdownUserCodeBg = theme["--color-md-user-code-bg"];
  const markdownUserCodeText = theme["--color-md-user-code-text"];
  const markdownUserInlineCodeText = theme["--color-user-bubble-foreground-muted"];
  const markdownUserFenceBg = theme["--color-md-user-fence-bg"];
  const markdownUserDividerColor = flattenThemeColor(
    themeColorWithAlpha(markdownUserBodyColor, 0.18),
    theme["--color-user-bubble"],
  );
  const markdownUserQuoteMarkerColor = flattenThemeColor(
    themeColorWithAlpha(markdownUserBodyColor, 0.3),
    theme["--color-user-bubble"],
  );
  const regularFontFamily = FONT_FAMILIES.regular;
  const boldFontFamily = FONT_FAMILIES.bold;

  return {
    user: {
      nativeTextStyle: {
        color: markdownUserBodyColor,
        strongColor: markdownUserBodyColor,
        mutedColor: markdownUserBodyColor,
        linkColor: themeColorWithContrast(markdownLinkColor, theme["--color-user-bubble"]),
        inlineCodeColor: markdownUserInlineCodeText,
        codeColor: markdownUserCodeText,
        codeBackgroundColor: markdownUserCodeBg,
        codeBlockBackgroundColor: markdownUserFenceBg,
        fileTextColor: markdownUserBodyColor,
        quoteMarkerColor: markdownUserQuoteMarkerColor,
        dividerColor: markdownUserDividerColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
      },
    },
    assistant: {
      nativeTextStyle: {
        color: markdownBodyColor,
        strongColor: markdownStrongColor,
        mutedColor: markdownBodyColor,
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownCodeText,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
      },
    },
  };
}

// A hook's return value is frozen to the compiler, so ThreadFeed's later
// hooks can't drag this derivation into an uncached scope.
function useThreadFeedPresentation(
  props: ThreadFeedProps,
  expandedTurnIds: ReadonlySet<RunId>,
  collapsedRunIds: ReadonlySet<RunId>,
  expandedWorkGroups: Record<string, boolean>,
  revealedMessageId: MessageId | null,
) {
  const [feedCache] = useState(createThreadFeedCache);
  const messages = useMessages();
  const locale = useLocale();
  return appendPendingThreadMessages(
    deriveThreadFeedPresentation(
      props.feed,
      props.latestRun,
      expandedTurnIds,
      new Set(
        Object.entries(expandedWorkGroups)
          .filter(([, expanded]) => expanded)
          .map(([groupId]) => groupId),
      ),
      props.activeWorkStartedAt,
      props.runlessWorkActive ?? false,
      feedCache,
      {
        toolCallVisibility: props.toolCallVisibility ?? "showAll",
        expandProcessByDefault: props.expandProcessByDefault ?? false,
        collapsedRunIds,
        revealedMessageId,
      },
      messages,
      locale,
    ),
    props.feed,
    props.queuedMessages,
  );
}

export const ThreadFeed = memo(function ThreadFeed(props: ThreadFeedProps) {
  const gt = useGT();
  const m = useMessages();
  const formatMessageTime = useMessageTimeFormatter();
  const { listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange } = props;
  const workflowOpening = useWorkflowOpening(props.detailRef);
  const guestShare = useThreadGuestShare(props.detailRef);
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  // Recycling a row disposes its native audio player, so a started clip's row stays rendered.
  const [retainedMediaRowId, setRetainedMediaRowId] = useState<string | null>(null);
  const focused = useIsFocused();
  if (!focused && retainedMediaRowId !== null) setRetainedMediaRowId(null);
  const { appearance, themeAppearance: preferenceThemeAppearance } = useAppearancePreferences();
  const themeAppearance = props.themeAppearance ?? preferenceThemeAppearance;
  const isRainyWindow = props.isRainyWindow === true;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const workRowSizing = deriveThreadWorkLogSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const splitLayout = (props.layoutVariant ?? "compact") !== "compact";
  const reduceMotion = useReduceMotionEnabled();
  const [interactionState, setInteractionState] = useState(createInitialInteractionState);
  const {
    copiedRowId,
    expandedWorkGroups,
    expandedWorkRows,
    expandedTurnIds,
    collapsedRunIds,
    revealedMessageId,
  } = interactionState;

  const barInset = useBarInset();
  const columnTopInset = useContentTopInset();
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  const extraTopOverlayInset = Math.max(0, props.topOverlayInset ?? 0);
  const baseTopInset = props.topOverlayCoversTop
    ? 0
    : usesNativeAutomaticInsets
      ? barInset
      : columnTopInset;
  const anchorTopInset = baseTopInset + extraTopOverlayInset;
  // Without the native contentInset, a list-header spacer clears the bar the column lays content under.
  const topContentInset = usesNativeAutomaticInsets ? 0 : anchorTopInset;

  const feedThreadKey = scopedThreadKey(props.environmentId, props.threadId);
  const {
    viewportWidth,
    viewportHeight,
    loadedListKey,
    settling,
    handleViewportLayout,
    handleScroll,
    handleMetricsChange,
    attachList,
    handleReady,
  } = useThreadFeedViewportScroll({
    listRef,
    feedThreadKey,
    feedLength: props.feed.length,
    splitLayout,
    windowWidth,
    settledPaneWidth,
    usesNativeAutomaticInsets,
    anchorTopInset,
    jumpToMessageId: props.jumpToMessageId,
    contentInsetEndAdjustment: props.contentInsetEndAdjustment,
    onIsAtEndChange,
    onHeaderMaterialVisibilityChange,
  });

  const horizontalPadding = splitLayout ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const userBubbleMaxWidth = contentWidth * 0.82;
  const markdownContentWidth = Math.max(0, contentWidth - ASSISTANT_ROW_HORIZONTAL_PADDING * 2);
  const assistantMarkdownContentWidth = markdownContentWidth;
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.82), contentWidth);

  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } =
    useAndroidControlSizing();
  const replyActionSize = useMemo(
    () =>
      Platform.OS === "android"
        ? { button: Math.max(30, androidButtonSize), icon: Math.max(16, androidIconSize) }
        : { button: 30, icon: 16 },
    [androidButtonSize, androidIconSize],
  );
  const screenColor =
    !isRainyWindow && themeAppearance === "light" ? "#F2F2F7" : theme["--color-screen"];
  const rainyBubblePalette = isRainyWindow ? RAINY_WINDOW_BUBBLE_PALETTE[themeAppearance] : null;
  const userBubbleColor = rainyBubblePalette?.userBackground ?? theme["--color-user-bubble"];
  const userBubbleBorderColor = rainyBubblePalette?.userBorder ?? null;
  const userBubbleFadeColor = rainyBubblePalette?.userFadeColor ?? theme["--color-user-bubble"];

  const markdownStyles = useMarkdownStyles({ isRainyWindow, themeAppearance });
  const {
    fileShareSourceIdentifier,
    expandedFile,
    expandedVideo,
    closeFilePreview,
    closeVideoPreview,
    onPressPreview,
    onInlinePlaybackStart,
    onMarkdownLinkPress,
    markdownLinkHandlers,
    renderMarkdownImage,
    renderViewedImage,
    renderReasoning,
  } = useThreadFeedLinkAndMedia({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: props.workspaceRoot,
    contentPresentationKind: props.contentPresentation.kind,
    skills: props.skills,
    markdownStyles,
    iconSubtleColor,
  });

  const reviewCommentColors = useReviewCommentColors();
  const unsettledTurnId = threadFeedRunIsUnsettled(props.latestRun) ? props.latestRun.runId : null;
  const compactionLabelsByEntryId = useMemo(
    () => threadFeedCompactionLabels(props.feed, m),
    [props.feed, m],
  );
  // One sheet for the setup's card, chip, and summary row, so it stays open as setup moves between them.
  const [setupDetailsThreadId, setSetupDetailsThreadId] = useState<string | null>(null);
  const setupDetailsOpen = setupDetailsThreadId === props.threadId && !!props.worktreeSetup;
  const openSetupDetails = () => setSetupDetailsThreadId(props.threadId);

  const [workGroupScrollPositions] = useState(
    () => new Map<string, ThreadWorkGroupScrollPosition>(),
  );

  // Opening at a message: once the filled list has loaded, the render that sees
  // the jump unfolds a run hiding the message and stops following the end, so
  // the committed list holds the target row with end maintenance off.
  const { jumpToMessageId } = props;
  const jumpReady = !!jumpToMessageId && loadedListKey === feedThreadKey;
  if (jumpReady && revealedMessageId !== jumpToMessageId) {
    setInteractionState((current) => ({ ...current, revealedMessageId: jumpToMessageId }));
  }
  const effectiveExpandedTurnIds = useMemo(() => {
    if (unsettledTurnId === null || collapsedRunIds.has(unsettledTurnId)) {
      return expandedTurnIds;
    }
    const next = new Set(expandedTurnIds);
    next.add(unsettledTurnId);
    return next;
  }, [collapsedRunIds, expandedTurnIds, unsettledTurnId]);
  const [appendPendingTurn] = useState(createPendingTurnAppender);
  const presentedFeed = appendGuestPendingMessages(
    appendPendingTurn(
      useThreadFeedPresentation(
        props,
        effectiveExpandedTurnIds,
        collapsedRunIds,
        expandedWorkGroups,
        revealedMessageId,
      ),
      { zen: props.toolCallVisibility === "zen" },
      m,
    ),
    guestShare,
    m,
  );
  const pendingFoldMessageId =
    presentedFeed.findLast((entry) => entry.type === "pending-fold")?.messageId ?? null;
  const jumpRunId =
    jumpReady &&
    !presentedFeed.some((entry) => entry.type === "message" && entry.id === jumpToMessageId)
      ? messageFoldRunId(props.feed, jumpToMessageId, presentedFeed)
      : null;
  if (jumpRunId && !expandedTurnIds.has(jumpRunId)) {
    setInteractionState((current) => ({
      ...current,
      expandedTurnIds: new Set(current.expandedTurnIds).add(jumpRunId),
    }));
  }
  const setupAnchorIndex = presentedFeed.findIndex(
    (entry) => entry.type === "message" && entry.message.role === "user",
  );
  // As on web, setup still running after the agent took the turn rides on the live Working row.
  const setupFoldRowId =
    props.worktreeSetup &&
    worktreeSetupHandedOff(props.worktreeSetup) &&
    props.worktreeSetup.snapshot.phase === "running"
      ? (presentedFeed.find(
          (entry, index) =>
            index > setupAnchorIndex &&
            entry.type === "run-fold" &&
            entry.workingSince !== undefined,
        )?.id ?? null)
      : null;
  const [groupFeed] = useState(createThreadFeedGrouping);
  const groupedFeed = groupFeed(presentedFeed, {
    workflowOpeningMessageId: workflowOpening?.messageId,
    setupAnchorIndex: props.worktreeSetup || props.preparingWorktree ? setupAnchorIndex : undefined,
  });

  useThreadFeedMessageJump({
    listRef,
    jumpToMessageId,
    jumpReady,
    presentedFeed,
    onJumpedToMessage: props.onJumpedToMessage,
  });

  const {
    disclosureLayout,
    handleItemSizeChanged,
    onCopyWorkRow,
    onToggleWorkGroup,
    onToggleWorkRow,
    onToggleUserMessage,
    onToggleTurnFold,
  } = useThreadFeedDisclosure({
    listRef,
    groupedFeed,
    latestRun: props.latestRun,
    activeWorkStartedAt: props.activeWorkStartedAt,
    runlessWorkActive: props.runlessWorkActive,
    expandProcessByDefault: props.expandProcessByDefault,
    reduceMotion,
    expandedTurnIds,
    expandedWorkRows,
    setInteractionState,
  });

  // LegendList does not invalidate visible rows when only the renderItem closure changes.
  // Include turn completion so unchanged message rows reveal their footer and spacing
  // even when the final message update arrives before the turn settles.
  const listAppearanceData = {
    gt,
    runLabels: props.runLabels,
    runDurationMsByRunId: props.runDurationMsByRunId,
    onOpenRunSteps: props.onOpenRunSteps,
    onRetryAssistantReply: props.onRetryAssistantReply,
    retryingAssistantReply: props.retryingAssistantReply === true,
    onResendUserMessage: props.onResendUserMessage,
    onInteractiveTouch: props.onInteractiveTouch,
    setupDetailsOpen,
    disclosureLayout,
    reduceMotion,
    onCiteAssistantText: props.onCiteAssistantText,
    formatMessageTime,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree: props.preparingWorktree,
    dispatchingMessageId: props.dispatchingMessageId,
    unsettledTurnId,
    hasPendingApproval: props.hasPendingApproval === true,
    copiedRowId,
    expandedWorkGroups,
    expandedWorkRows,
    workRowSizing,
    iconSubtleColor,
    markdownStyles,
    reviewCommentColors,
    isRainyWindow,
    themeAppearance,
    userBubbleColor,
    userBubbleBorderColor,
    userBubbleFadeColor,
    assistantMarkdownContentWidth,
    viewportWidth,
    contentWidth,
    skills: props.skills,
    workflowOpening,
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(
    presentedFeed,
    props.anchorMessageId,
    (entry) => (entry.type === "message" ? entry.id : null),
    { anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
  );
  const failedRunIds = failedFeedRunIds(props.feed, props.latestRun);
  const firstAssistantMessageIds = resolveFirstAssistantMessageIdsByRun(
    presentedFeed,
    props.runLabels,
  );
  const terminalAssistantMessageIds = resolveTerminalAssistantMessageIds(props.feed);
  const lastCompletedAssistantMessageId = resolveLastCompletedAssistantMessageId(
    presentedFeed,
    unsettledTurnId,
  );
  const runMetricsByRunId = deriveRunMetricsByRunId({
    feed: props.feed,
    presentedFeed,
    latestRun: props.latestRun,
    runDurationMsByRunId: props.runDurationMsByRunId,
  });
  const { completedRunSummaryByRunId, completedSubagentsByRunId } = useCompletedRunSummaries(
    props.feed,
  );
  const collapsedCompletedRunIds = resolveCollapsedCompletedRunIds(presentedFeed);

  // Without this, every row above the viewport is assumed to be
  // estimatedItemSize tall, and scrolling up through unmeasured content
  // corrects each row's height as it mounts — the feed visibly jumps.
  const getFixedItemSize = (entry: ThreadFeedRow) => {
    if (entry.type === "guest-pending") return undefined;
    if (entry.type === "pending-fold") {
      return workRowSizing.fixedRowHeight === undefined
        ? undefined
        : resolveThreadFeedFixedItemSize("run-fold");
    }
    if (entry.type === "html-render") {
      return htmlRenderRowHeight(htmlRenderFrameHeight(entry.render, contentWidth));
    }
    if (workRowSizing.fixedRowHeight === undefined) {
      return undefined;
    }
    switch (entry.type) {
      case "run-fold":
        return resolveThreadFeedFixedItemSize(entry.type, {
          hasVariableContent: hasVariableRunFoldContent(entry),
        });
      case "work-toggle":
        return entry.thought ? undefined : WORK_GROUP_TOGGLE_HEIGHT;
      case "thinking":
        return WORK_GROUP_TOGGLE_HEIGHT;
      case "activity-group":
        if (entry.activities[0]?.projectedItem.item.type === "subagent") {
          return undefined;
        }
        if (isContextCompactionActivityGroup(entry) || isContextHandoffActivityGroup(entry)) {
          return undefined;
        }
        if (
          entry.activities[0]?.groupedToolDetail &&
          entry.activities.every((activity) => activity.workEntry.itemType === "reasoning")
        ) {
          return undefined;
        }
        return entry.activities.some(
          (activity) =>
            activity.prominent ||
            expandedWorkRows[activity.id] ||
            (Boolean(activity.workEntry.questionAnswer) &&
              hasQuestionAnswer(activity.workEntry.questionAnswer!)),
        )
          ? undefined
          : collapsedWorkLogHeight(entry.activities, entry.continuesWorkLog);
      default:
        return undefined;
    }
  };
  // Row geometry inputs mostly arrive as props with no handler here. LegendList
  // reads getFixedItemSize only when it renders, so its size cache is cleared
  // after the commit that hands it rows at the new geometry; clearing earlier
  // re-caches old sizes.
  const { textSizeKey } = workRowSizing;
  const hasHtmlRenders = presentedFeed.some((entry) => entry.type === "html-render");
  const previousRowGeometry = useRef({ textSizeKey, contentWidth });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears LegendList size caches after the commit that brings new row geometry
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (previous.textSizeKey === textSizeKey && previous.contentWidth === contentWidth) return;
    previousRowGeometry.current = { textSizeKey, contentWidth };
    if (previous.textSizeKey !== textSizeKey || hasHtmlRenders) {
      listRef.current?.clearCaches({ mode: "sizes" });
    }
  }, [textSizeKey, contentWidth, hasHtmlRenders, listRef]);

  const renderItem = (info: { item: GroupedThreadFeedRow; index: number }) => (
    <DisclosureRow
      key={info.item.id}
      itemKey={info.item.id}
      index={info.index}
      layout={disclosureLayout}
    >
      <MessageImageGalleryScope
        entry={info.item}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
      >
        <ThreadMediaVisibility rowId={info.item.id} setRetainedRowId={setRetainedMediaRowId}>
          {info.item.type === "message" &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.freshContext ? (
            <ThreadContextDivider
              label={gt("New session")}
              icon="arrow.clockwise"
              iconColor={iconSubtleColor}
            />
          ) : null}
          {info.item.type === "message" &&
          !isCompactionCommandFeedEntry(info.item) &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.modelSwitch ? (
            <ThreadModelSwitchDivider
              environmentId={props.environmentId}
              modelSwitch={info.item.message.projectedItem.item.modelSwitch}
              iconColor={iconSubtleColor}
            />
          ) : null}
          {renderFeedEntry(info, {
            ...(props.runLabels ? { runLabels: props.runLabels } : {}),
            m,
            userMessageGrouping: info.item.userMessageGrouping,
            formatMessageTime,
            environmentId: props.environmentId,
            dispatchingMessageId: props.dispatchingMessageId,
            pendingFoldMessageId,
            setupFoldRowId,
            worktreeSetup: props.worktreeSetup,
            setupDetailsOpen,
            onOpenSetupDetails: openSetupDetails,
            onEditPendingMessage: props.onEditPendingMessage,
            onUseArtifactTemplate: props.onUseArtifactTemplate,
            onCiteAssistantText: props.onCiteAssistantText,
            threadId: props.threadId,
            copiedRowId,
            expandedWorkRows,
            workRowSizing,
            workGroupScrollPositions,
            firstAssistantMessageIds,
            terminalAssistantMessageIds,
            unsettledTurnId,
            compactionLabelsByEntryId,
            failedRunIds,
            onCopyWorkRow,
            onToggleWorkGroup,
            onToggleWorkRow,
            onToggleUserMessage,
            onToggleTurnFold,
            onPressPreview,
            onPlaybackStart: onInlinePlaybackStart,
            markdownLinkHandlers,
            renderMarkdownImage,
            renderViewedImage,
            renderReasoning,
            onPressSourcePath: (span) => onMarkdownLinkPress(span.raw),
            iconSubtleColor,
            replyActionSize,
            screenColor,
            userBubbleColor,
            userBubbleBorderColor,
            userBubbleFadeColor,
            markdownStyles,
            reviewCommentColors,
            reviewCommentBubbleWidth,
            isRainyWindow,
            themeAppearance,
            reduceMotion,
            runMetricsByRunId,
            completedRunSummaryByRunId,
            completedSubagentsByRunId,
            collapsedCompletedRunIds,
            hasPendingApproval: props.hasPendingApproval === true,
            lastCompletedAssistantMessageId,
            onOpenRunSteps: props.onOpenRunSteps,
            onRetryAssistantReply: props.onRetryAssistantReply,
            retryingAssistantReply: props.retryingAssistantReply === true,
            onResendUserMessage: props.onResendUserMessage,
            onInteractiveTouch: props.onInteractiveTouch,
            duoColumns,
            userBubbleMaxWidth,
            markdownContentWidth,
            assistantMarkdownContentWidth,
            contentWidth,
            threadTitle: props.threadTitle,
            skills: props.skills,
            workspaceRoot: props.workspaceRoot,
            workflowOpening,
          })}
          {props.worktreeSetup && info.index === setupAnchorIndex ? (
            <WorktreeSetupCard
              key={props.threadId}
              {...props.worktreeSetup}
              detailsOpen={setupDetailsOpen}
              onOpenDetails={openSetupDetails}
            />
          ) : props.preparingWorktree && info.index === setupAnchorIndex ? (
            <WorktreePreparingHeader />
          ) : null}
        </ThreadMediaVisibility>
      </MessageImageGalleryScope>
    </DisclosureRow>
  );

  if (props.contentPresentation.kind === "unavailable" && props.queuedMessages.length === 0) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <ThreadFeedPlaceholder
          title={props.contentPresentation.title}
          detail={props.contentPresentation.detail}
          topInset={anchorTopInset}
          bottomInset={bottomContentInset}
          horizontalPadding={horizontalPadding}
        />
      </View>
    );
  }

  return (
    <PresentationSource identifier={fileShareSourceIdentifier} style={{ flex: 1 }}>
      <View className="flex-1" onLayout={handleViewportLayout}>
        {/* In a split, rows only re-wrap in the render that hands the list its new width. A native
            column resize would re-wrap them first, and the list would place the taller or shorter
            rows at their old offsets until their measurements came back. */}
        <View
          className="flex-1"
          style={splitLayout && viewportWidth > 0 ? { width: viewportWidth } : undefined}
        >
          {perfProbe && !settling && props.feed.length > 0 ? (
            <PerfContentMark key={feedThreadKey} probe={perfProbe} thread={feedThreadKey} />
          ) : null}
          {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- ThreadFeedScrollView is passed through the iOS-only spread below; the prop rejects undefined. */}
          <KeyboardAwareLegendList
            ref={attachList}
            dataKey={feedThreadKey}
            style={settling ? { flex: 1, opacity: 0 } : { flex: 1 }}
            // RN 0.81+ drops inset-area touches (facebook/react-native#54123), making blank post-send space unscrollable.
            applyWorkaroundForContentInsetHitTestBug
            {...(Platform.OS === "ios" ? { ScrollViewComponent: ThreadFeedScrollView } : {})}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
            scrollIndicatorInsets={{ top: anchorTopInset, bottom: 0 }}
            {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
            contentInsetEndAdjustment={props.contentInsetEndAdjustment}
            keyboardOffset={props.keyboardOffset}
            {...(usesNativeAutomaticInsets ? { contentInset: { top: anchorTopInset } } : {})}
            freeze={props.freeze}
            maintainScrollAtEnd={jumpReady ? false : THREAD_FEED_MAINTAIN_SCROLL_AT_END}
            maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
            maintainVisibleContentPosition
            data={groupedFeed}
            extraData={{
              ...listAppearanceData,
              lastCompletedAssistantMessageId,
              runMetricsByRunId,
            }}
            renderItem={renderItem}
            viewabilityConfig={THREAD_MEDIA_VIEWABILITY_CONFIG}
            keyExtractor={(entry) => entry.id}
            getItemType={(entry) => {
              // Same container as the live fold that replaces it.
              if (entry.type === "pending-fold") return "run-fold";
              if (entry.type === "run-fold" && hasVariableRunFoldContent(entry)) {
                return "run-fold:variable";
              }
              if (entry.type !== "message") return entry.type;
              if (isCompactionCommandFeedEntry(entry)) return "message:compaction";
              if (
                entry.message.role === "assistant" &&
                !terminalAssistantMessageIds.has(entry.message.id)
              ) {
                return "message:assistant-progress";
              }
              const { attribution } = resolveUserMessagePresentation(entry.message);
              return attribution === "automation" || attribution === "agent"
                ? `message:${attribution}`
                : `message:${entry.message.role}`;
            }}
            getFixedItemSize={getFixedItemSize}
            drawDistance={500}
            {...(retainedMediaRowId ? { alwaysRender: { keys: [retainedMediaRowId] } } : {})}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
            // Android scrolls a tapped selectable message into view when it takes focus, which reads
            // as a user scroll and drops end following before the keyboard closes.
            scrollsChildToFocus={false}
            keyboardLiftBehavior={props.sendingWithKeyboard ? "persistent" : "whenAtEnd"}
            // Seed the initial viewport before native onLayout.
            {...(viewportHeight > 0 && viewportWidth > 0
              ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
              : {})}
            scrollToOverflowEnabled
            estimatedItemSize={180}
            initialScrollAtEnd
            onReady={handleReady}
            onLayout={handleMetricsChange}
            onItemSizeChanged={handleItemSizeChanged}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            ListHeaderComponent={
              <>
                {topContentInset > 0 ? <View style={{ height: topContentInset }} /> : null}
                {setupAnchorIndex < 0 && props.worktreeSetup ? (
                  <View onTouchStart={props.onInteractiveTouch}>
                    <WorktreeSetupCard
                      key={props.threadId}
                      {...props.worktreeSetup}
                      detailsOpen={setupDetailsOpen}
                      onOpenDetails={openSetupDetails}
                    />
                  </View>
                ) : setupAnchorIndex < 0 && props.preparingWorktree ? (
                  <WorktreePreparingHeader />
                ) : null}
                {props.historyControls ? (
                  <View onTouchStart={props.onInteractiveTouch}>
                    <ThreadFeedLoadEarlierControl
                      {...props.historyControls}
                      mutedColor={iconSubtleColor}
                    />
                  </View>
                ) : null}
              </>
            }
            ListFooterComponent={
              <View onTouchStart={props.onInteractiveTouch}>
                {props.changesSummary ? (
                  <View style={{ marginTop: 8, marginBottom: 4 }}>
                    <ThreadChangesSummaryCard {...props.changesSummary} />
                  </View>
                ) : null}
                <ThreadInlineQueuedMessages
                  environmentId={props.environmentId}
                  threadId={props.threadId}
                  appearance={themeAppearance}
                />
                {props.pendingHandoff ? (
                  <ThreadHandoffDivider
                    environmentId={props.environmentId}
                    endpoints={props.pendingHandoff}
                    iconColor={iconSubtleColor}
                    surfaceColor={screenColor}
                    label={gt("Context handoff pending")}
                  />
                ) : null}
                {props.statusLines?.map((line) => (
                  <ThreadStatusLine key={line.key} line={line} iconColor={iconSubtleColor} />
                ))}
              </View>
            }
            contentContainerStyle={{
              ...(props.fitShortFeedToViewport ? { minHeight: "100%" } : {}),
              paddingTop: FEED_PADDING_TOP,
              paddingLeft: contentHorizontalPadding + contentLeftInset,
              paddingRight: contentHorizontalPadding + contentRightInset,
            }}
          />
        </View>
        {presentedFeed.length === 0 &&
        !props.worktreeSetup &&
        props.activeWorkStartedAt === null &&
        props.contentPresentation.kind === "ready" ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { left: contentLeftInset, right: contentRightInset }]}
          >
            <ThreadFeedPlaceholder
              title={gt("No conversation yet")}
              detail={gt(
                "Ask the agent to inspect the repo, run a command, or continue the active thread.",
              )}
              topInset={anchorTopInset}
              bottomInset={bottomContentInset}
              horizontalPadding={horizontalPadding}
            />
          </View>
        ) : null}
        <VideoPreviewModal source={expandedVideo} onRequestClose={closeVideoPreview} />
        {setupDetailsOpen && props.worktreeSetup ? (
          <WorktreeSetupDetails
            {...props.worktreeSetup}
            onClose={() => setSetupDetailsThreadId(null)}
          />
        ) : null}
        <FilePreviewModal source={expandedFile} onRequestClose={closeFilePreview} />
      </View>
    </PresentationSource>
  );
});
