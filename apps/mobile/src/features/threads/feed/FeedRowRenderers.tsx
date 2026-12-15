import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  IDLE_COMPACTING_LABELS,
  resolveUserMessagePresentation,
} from "@t3tools/client-runtime/user-message";
import {
  idleCompactionOf,
  type EnvironmentId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { type ColorValue, Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { NeutralStatusMark } from "../../../components/ui/NeutralStatusMark";
import { RunningStatusRing } from "../../../components/ui/RunningStatusRing";
import { cn } from "../../../lib/cn";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";
import type { deriveThreadWorkLogSizing } from "../../../lib/layout";
import {
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  isFeedbackRequestActivityGroup,
  isLinkRequestActivityGroup,
  isSecretRequestActivityGroup,
  type ThreadFeedEntry,
} from "../../../lib/threadActivity";
import { hasWideMarkdownBlock } from "../../../lib/wideMarkdownBlocks";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { CopyTextButton } from "../CopyTextButton";
import { FeedbackRequestCard } from "../FeedbackRequestCard";
import { ThreadHtmlRender } from "../HtmlRenderWebView";
import { LinkRequestCard } from "../LinkRequestCard";
import { ThreadMcpApp } from "../McpAppWebView";
import { isCompactionCommandFeedEntry, type ThreadFeedRow } from "../pending-thread-feed";
import { SecretRequestCard } from "../SecretRequestCard";
import { ThreadContextDivider } from "../thread-context-divider";
import {
  TURN_FOLD_PADDING_BOTTOM,
  TURN_FOLD_PADDING_TOP,
  TURN_FOLD_ROW_MIN_HEIGHT,
} from "../thread-feed-item-size";
import { ThreadHandoffRow } from "../thread-handoff-row";
import { ThreadSubagentGroup } from "../thread-subagent-group";
import {
  ThreadDisclosureChevron,
  ThreadThinkingRow,
  ThreadWorkGroupToggle,
  ThreadWorkLog,
} from "../thread-work-log";
import { ThreadWorkflowOpening } from "../thread-workflow-opening";
import { ThreadGuestPendingMessage } from "../ThreadGuestShareBar";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImageView,
} from "../ThreadMarkdownImage";
import { useVisibleSecondClock } from "../use-visible-second-clock";
import { WorktreeSetupFoldChip } from "../worktree-setup-card";
import { AssistantMarkdownContent } from "./AssistantMarkdownContent";
import {
  AssistantForkButton,
  AssistantRetryButton,
  AssistantShareButton,
} from "./MessageActionButtons";
import { MessageAttachmentList } from "./MessageAttachments";
import { compactionLabel } from "./threadFeedDerivations";
import {
  isFreshTimestamp,
  VIEWED_IMAGE_GAP,
  WIDE_MARKDOWN_BLOCK_OPTIONS,
  type ThreadFeedEntryRenderProps,
} from "./types";
import { renderUserMessageEntry } from "./UserMessageRow";

function RunFoldLiveText(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string;
  readonly preview?: string | undefined;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const showTicker = !props.preview;
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(showTicker));
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(props.startedAt)) / 1_000));
  const detail =
    props.preview ??
    (seconds > 0 ? formatDuration(seconds * 1_000, messages) : gt("{seconds}s", { seconds: 0 }));
  return (
    <Text
      key={props.rowSizing.textSizeKey}
      numberOfLines={1}
      ellipsizeMode="tail"
      className="min-w-0 flex-1 text-sm tabular-nums text-foreground-muted"
    >
      <Text className="font-t3-medium text-sm text-foreground-secondary">
        {gt("Thinking", { $context: "live fold header prefix" })}
      </Text>
      {` · ${detail}`}
    </Text>
  );
}

function RunFoldIcon(props: {
  readonly isLive: boolean;
  readonly themeAppearance: "light" | "dark";
}) {
  const tokens = useGlimmerDepthTokens(props.themeAppearance);
  return (
    <View className="h-[18px] w-[18px] shrink-0 items-center justify-center">
      {props.isLive ? (
        <RunningStatusRing
          appearance={props.themeAppearance}
          color={tokens.accentText}
          size={14}
          strokeWidth={1.6}
        />
      ) : (
        <NeutralStatusMark
          kind="done"
          appearance={props.themeAppearance}
          color={tokens.t3}
          size={15}
        />
      )}
    </View>
  );
}

function RunFoldButton({
  entry,
  environmentId,
  threadId,
  onToggle,
  rowSizing,
  iconColor,
  themeAppearance,
  completedSummary,
}: {
  entry: Extract<ThreadFeedEntry, { type: "run-fold" }>;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onToggle: (runId: RunId) => void;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  iconColor: ColorValue;
  themeAppearance: "light" | "dark";
  completedSummary?: string | null | undefined;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(themeAppearance);
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = entry.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (entry.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [entry.expanded, anchorsKey, environmentId, threadId]);
  const error =
    entry.expanded && anchorsKey && failed ? gt("Couldn't load work. Tap to retry.") : null;
  const loading = entry.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error) load();
    else onToggle(entry.runId);
  };
  const isLive = Boolean(entry.workingSince);
  const settledSummary = completedSummary ?? entry.preview ?? entry.durationLabel ?? entry.label;
  const rowMinHeight = Math.max(TURN_FOLD_ROW_MIN_HEIGHT, rowSizing.estimatedRowHeight);

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded, busy: loading }}
        onPress={toggle}
        hitSlop={6}
        className="min-w-0 flex-row items-center justify-between gap-2 active:opacity-65"
        style={{ minHeight: rowMinHeight }}
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          {error ? (
            <SymbolView name="exclamationmark.circle" size={16} tintColor={tokens.bad} />
          ) : (
            <RunFoldIcon isLive={isLive} themeAppearance={themeAppearance} />
          )}
          {error ? (
            <Text className="min-w-0 flex-1 text-sm text-danger-foreground">{error}</Text>
          ) : entry.workingSince ? (
            <RunFoldLiveText
              environmentId={environmentId}
              startedAt={entry.workingSince}
              preview={entry.preview}
              rowSizing={rowSizing}
            />
          ) : (
            <Text
              key={rowSizing.textSizeKey}
              numberOfLines={1}
              ellipsizeMode="tail"
              className="min-w-0 flex-1 text-xs text-foreground-muted"
            >
              {settledSummary
                ? gt("Done: {summary}", { summary: settledSummary })
                : gt("Done", { $context: "completed work fold summary" })}
            </Text>
          )}
        </View>
        <ThreadDisclosureChevron
          expanded={entry.expanded}
          collapsedDirection="down"
          size={11}
          tintColor={iconColor}
        />
      </Pressable>
      {loading ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="ml-2.5 gap-2 pb-1.5 pl-3 pt-1"
        >
          {(["40%", "60%", "33%"] as const).map((width) => (
            <View key={width} className="flex-row items-center gap-2">
              <View className="size-3 rounded bg-subtle-strong" />
              <View className="h-2.5 rounded-full bg-subtle-strong" style={{ width }} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function renderAssistantMessageEntry(
  entry: Extract<ThreadFeedRow, { type: "message" }>,
  renderedText: string,
  props: ThreadFeedEntryRenderProps,
) {
  const { message } = entry;
  const { markdownStyles, iconSubtleColor, m } = props;
  const styles = markdownStyles.assistant;
  const attachments = message.attachments ?? [];

  if (renderedText.trim().length === 0 && attachments.length === 0) {
    return null;
  }

  // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
  const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
  const assistantTurnStillInProgress =
    message.role === "assistant" &&
    props.unsettledTurnId !== null &&
    message.runId === props.unsettledTurnId;
  const showAssistantMeta =
    message.role === "assistant" &&
    props.terminalAssistantMessageIds.has(message.id) &&
    !assistantTurnStillInProgress &&
    !message.streaming;

  const enterAnimated = !props.reduceMotion && isFreshTimestamp(message.createdAt);
  const identity =
    message.runId && props.firstAssistantMessageIds.has(message.id)
      ? props.runLabels?.get(message.runId)
      : null;
  const runMetric = message.runId ? props.runMetricsByRunId.get(message.runId) : undefined;
  const runDurationLabel =
    runMetric?.durationMs != null && runMetric.durationMs > 0
      ? formatDuration(runMetric.durationMs, m)
      : null;
  const runStepLabel =
    runMetric && runMetric.stepCount > 0
      ? m(msg("{count} steps", { count: runMetric.stepCount }))
      : null;
  const runMetaText = [runDurationLabel, runStepLabel].filter(Boolean).join(" · ");
  const canOpenRunMeta =
    message.runId !== null &&
    ((runMetric?.stepCount ?? 0) > 0 && props.onOpenRunSteps !== undefined
      ? true
      : runMetric?.foldRunId != null);
  const handlePressRunMeta = () => {
    if (!message.runId) return;
    void Haptics.selectionAsync();
    if ((runMetric?.stepCount ?? 0) > 0 && props.onOpenRunSteps) {
      props.onOpenRunSteps(message.runId);
    } else if (runMetric?.foldRunId) {
      props.onToggleTurnFold(runMetric.foldRunId);
    }
  };
  const actionSize = Math.max(44, props.replyActionSize.button);
  const showRetryButton =
    props.lastCompletedAssistantMessageId === message.id &&
    props.onRetryAssistantReply !== undefined;
  const assistantContent = (
    <>
      {renderedText.trim().length > 0 ? (
        <MarkdownImageAvailableWidthContext value={props.assistantMarkdownContentWidth}>
          <AssistantMarkdownContent
            markdown={renderedText}
            streaming={message.streaming}
            reduceMotion={props.reduceMotion}
            environmentId={props.environmentId}
            citationSource={{ threadId: props.threadId, messageId: message.id }}
            onCiteAssistantText={props.onCiteAssistantText}
            markdownStyles={styles}
            iconSubtleColor={iconSubtleColor}
            linkHandlers={props.markdownLinkHandlers}
            reply={message.projectedItem}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
          />
        </MarkdownImageAvailableWidthContext>
      ) : null}
      <MessageAttachmentList
        attachments={attachments}
        environmentId={props.environmentId}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
    </>
  );
  const completedSubagentActivities =
    message.runId !== null &&
    props.firstAssistantMessageIds.has(message.id) &&
    props.collapsedCompletedRunIds.has(message.runId)
      ? (props.completedSubagentsByRunId.get(message.runId) ?? null)
      : null;

  return (
    <Animated.View
      className={cn(
        showAssistantMeta && !(message.runId && props.failedRunIds.has(message.runId))
          ? "mb-5 px-1 pt-1"
          : "mb-2 px-1 pt-1",
        hasWideBlock && "w-full",
      )}
      {...(enterAnimated ? { entering: FadeIn.duration(220) } : {})}
    >
      {completedSubagentActivities && completedSubagentActivities.length > 0 ? (
        <View style={{ marginBottom: 8 }}>
          <ThreadSubagentGroup
            activities={completedSubagentActivities}
            environmentId={props.environmentId}
            anchorKey={`completed-subagents:${message.runId}`}
            expandedRows={props.expandedWorkRows}
            iconSubtleColor={iconSubtleColor}
            themeAppearance={props.themeAppearance}
            onToggleRow={props.onToggleWorkRow}
          />
        </View>
      ) : null}
      {identity ? (
        <View className="mb-2 flex-row items-center gap-2">
          <ProviderIcon provider={identity.provider} iconUrl={identity.iconUrl} size={15} />
          <Text
            numberOfLines={1}
            className={cn(
              "font-t3-medium text-xs text-foreground-secondary",
              identity.account ? "max-w-[68%]" : "shrink",
            )}
          >
            {identity.label}
          </Text>
          {identity.account ? (
            <Text numberOfLines={1} className="min-w-0 shrink text-2xs text-foreground-muted">
              {identity.account}
            </Text>
          ) : null}
        </View>
      ) : null}
      {assistantContent}
      {showAssistantMeta ? (
        <View
          onTouchStart={props.onInteractiveTouch}
          className="mt-1 flex-row flex-wrap items-center justify-between gap-x-2"
        >
          <View className="flex-row flex-wrap items-center">
            <CopyTextButton
              accessibilityLabel={m(msg("Copy message"))}
              text={renderedText}
              tintColor={iconSubtleColor}
              buttonSize={actionSize}
              iconSize={props.replyActionSize.icon}
            />
            <AssistantShareButton
              text={renderedText}
              iconColor={iconSubtleColor}
              buttonSize={actionSize}
              iconSize={props.replyActionSize.icon}
            />
            {message.projectedItem ? (
              <AssistantForkButton
                environmentId={props.environmentId}
                iconColor={iconSubtleColor}
                buttonSize={actionSize}
                iconSize={props.replyActionSize.icon}
                projectedItem={message.projectedItem}
                sourceTitle={props.threadTitle}
              />
            ) : null}
            {showRetryButton && props.onRetryAssistantReply ? (
              <AssistantRetryButton
                busy={props.retryingAssistantReply}
                iconColor={iconSubtleColor}
                buttonSize={actionSize}
                iconSize={props.replyActionSize.icon}
                onRetry={props.onRetryAssistantReply}
              />
            ) : null}
          </View>
          {runMetaText ? (
            canOpenRunMeta ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={runMetaText}
                onPress={handlePressRunMeta}
                className="min-h-[44px] shrink flex-row items-center gap-1 active:opacity-60"
              >
                <Text
                  numberOfLines={1}
                  className="shrink text-xs tabular-nums text-foreground-muted"
                >
                  {runMetaText}
                </Text>
                <SymbolView
                  name="chevron.right"
                  size={11}
                  tintColor={iconSubtleColor}
                  type="monochrome"
                />
              </Pressable>
            ) : (
              <Text numberOfLines={1} className="shrink text-xs tabular-nums text-foreground-muted">
                {runMetaText}
              </Text>
            )
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

export function renderFeedEntry(
  info: { item: ThreadFeedRow; index: number },
  props: ThreadFeedEntryRenderProps,
) {
  const entry = info.item;
  const { markdownStyles, iconSubtleColor, m } = props;

  if (entry.type === "guest-pending") {
    return (
      <ThreadGuestPendingMessage
        threadRef={scopeThreadRef(props.environmentId, props.threadId)}
        guestName={entry.guestName}
        message={entry.message}
        bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
        renderAttachments={(attachments) => (
          <MessageAttachmentList
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        )}
      />
    );
  }

  if (entry.type === "pending-fold") {
    return (
      <View
        className="flex-row items-center px-1"
        style={{ paddingTop: TURN_FOLD_PADDING_TOP, paddingBottom: TURN_FOLD_PADDING_BOTTOM }}
      >
        <View
          className="min-w-0 flex-1 flex-row items-center gap-2"
          style={{
            minHeight: Math.max(TURN_FOLD_ROW_MIN_HEIGHT, props.workRowSizing.estimatedRowHeight),
          }}
        >
          <RunFoldIcon isLive themeAppearance={props.themeAppearance} />
          <Text
            key={props.workRowSizing.textSizeKey}
            numberOfLines={1}
            className="min-w-0 flex-1 font-t3-medium text-sm text-foreground-muted"
          >
            {m(msg("Pending", { $context: "message not yet sent" }))}
          </Text>
        </View>
      </View>
    );
  }

  if (entry.type === "run-fold") {
    if (entry.workingSince && entry.livePlaceholder && props.hasPendingApproval) {
      return null;
    }
    const rowMinHeight = Math.max(TURN_FOLD_ROW_MIN_HEIGHT, props.workRowSizing.estimatedRowHeight);
    return (
      <View
        onTouchStart={props.onInteractiveTouch}
        className="flex-row items-center px-1"
        style={{ paddingTop: TURN_FOLD_PADDING_TOP, paddingBottom: TURN_FOLD_PADDING_BOTTOM }}
      >
        {entry.workingSince && entry.livePlaceholder ? (
          <View
            className="min-w-0 flex-1 flex-row items-center gap-2"
            style={{ minHeight: rowMinHeight }}
          >
            <RunFoldIcon isLive themeAppearance={props.themeAppearance} />
            <RunFoldLiveText
              environmentId={props.environmentId}
              startedAt={entry.workingSince}
              preview={entry.preview}
              rowSizing={props.workRowSizing}
            />
          </View>
        ) : (
          <RunFoldButton
            key={entry.id}
            entry={entry}
            environmentId={props.environmentId}
            threadId={props.threadId}
            onToggle={props.onToggleTurnFold}
            rowSizing={props.workRowSizing}
            iconColor={iconSubtleColor}
            themeAppearance={props.themeAppearance}
            completedSummary={props.completedRunSummaryByRunId.get(entry.runId) ?? null}
          />
        )}
        {props.worktreeSetup && entry.id === props.setupFoldRowId ? (
          <WorktreeSetupFoldChip
            {...props.worktreeSetup}
            detailsOpen={props.setupDetailsOpen}
            onOpenDetails={props.onOpenSetupDetails}
          />
        ) : null}
      </View>
    );
  }

  if (entry.type === "thinking") {
    if (props.hasPendingApproval) return null;
    return (
      <ThreadThinkingRow
        rowSizing={props.workRowSizing}
        iconSubtleColor={iconSubtleColor}
        label={entry.label}
        providerStartingLabel={entry.providerStartingLabel}
        providerStartingDriver={entry.providerStartingDriver}
      />
    );
  }

  if (entry.type === "html-render") {
    return (
      <ThreadHtmlRender
        environmentId={props.environmentId}
        threadId={props.threadId}
        render={entry.render}
        frameWidth={props.contentWidth}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "sent-message") {
    return (
      <View className="mb-1 px-1">
        <View className="min-w-0">
          <MarkdownImageAvailableWidthContext value={props.assistantMarkdownContentWidth}>
            <AssistantMarkdownContent
              markdown={entry.text}
              environmentId={props.environmentId}
              markdownStyles={markdownStyles.assistant}
              iconSubtleColor={iconSubtleColor}
              linkHandlers={props.markdownLinkHandlers}
              onUseArtifactTemplate={props.onUseArtifactTemplate}
              renderImage={props.renderMarkdownImage}
              skills={props.skills}
            />
          </MarkdownImageAvailableWidthContext>
        </View>
      </View>
    );
  }

  if (entry.type === "viewed-images") {
    const thumbnailWidth = Math.floor((props.contentWidth - VIEWED_IMAGE_GAP) / 2);
    return (
      <View className="flex-row flex-wrap pb-2" style={{ gap: VIEWED_IMAGE_GAP }}>
        {entry.images.map(({ path, pending }) => (
          <View key={path} style={{ width: thumbnailWidth }}>
            {pending ? (
              // The running Read may not have written the file yet, so hold its frame unrequested.
              <ThreadMarkdownImageView
                uri={null}
                sourceKey={path}
                unavailable={false}
                alt={null}
                onPressPreview={props.onPressPreview}
              />
            ) : (
              props.renderViewedImage({ href: path, alt: null, title: null })
            )}
          </View>
        ))}
      </View>
    );
  }

  if (entry.type === "mcp-app") {
    return (
      <ThreadMcpApp
        key={entry.app.attachmentId}
        environmentId={props.environmentId}
        threadId={entry.sourceThreadId}
        conversationThreadId={props.threadId}
        itemId={entry.itemId}
        revision={entry.revision}
        app={entry.app}
        width={props.contentWidth}
      />
    );
  }

  if (entry.type === "work-toggle") {
    return (
      <View onTouchStart={props.onInteractiveTouch}>
        <ThreadWorkGroupToggle
          environmentId={props.environmentId}
          rowSizing={props.workRowSizing}
          expanded={entry.expanded}
          hiddenCount={entry.hiddenCount}
          iconSubtleColor={iconSubtleColor}
          summary={entry.summary}
          summaryKind={entry.summaryKind}
          themeAppearance={props.themeAppearance}
          toolSurface={entry.toolSurface}
          toolIcon={entry.toolIcon}
          summaryToolIcon={entry.summaryToolIcon}
          hasFailure={entry.hasFailure}
          shimmer={entry.shimmer}
          thought={entry.thought}
          onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
        />
      </View>
    );
  }

  if (entry.type === "activity-group" && isContextHandoffActivityGroup(entry)) {
    return (
      <ThreadHandoffRow
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        surfaceColor={props.screenColor}
      />
    );
  }

  if (entry.type === "activity-group" && isSecretRequestActivityGroup(entry)) {
    return (
      <SecretRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isFeedbackRequestActivityGroup(entry)) {
    return (
      <FeedbackRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isLinkRequestActivityGroup(entry)) {
    return (
      <LinkRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isContextCompactionActivityGroup(entry)) {
    const label = entry.activities[0]!.summary;
    const item = entry.activities[0]!.projectedItem.item;
    const active =
      props.unsettledTurnId !== null &&
      entry.runId === props.unsettledTurnId &&
      item.status === "running";
    const labels = props.compactionLabelsByEntryId.get(entry.id);
    const failure =
      item.type === "compaction" && item.status === "failed" ? item.summary?.trim() : undefined;
    return (
      <ThreadContextDivider
        label={
          failure
            ? `${label} · ${failure}`
            : active && labels
              ? labels.compacting
              : compactionLabel(label, labels?.title, item, m)
        }
        icon={
          item.status === "failed" ? "exclamationmark.circle" : "arrow.down.right.and.arrow.up.left"
        }
        iconColor={iconSubtleColor}
        active={active}
        failed={item.status === "failed"}
      />
    );
  }

  if (entry.type === "message") {
    const { message } = entry;
    const isUser = message.role === "user";
    const presentation = resolveUserMessagePresentation(message);
    const timestampLabel = props.formatMessageTime(isUser ? message.createdAt : message.updatedAt);

    if (isUser && props.workflowOpening?.messageId === message.id) {
      return (
        <ThreadWorkflowOpening
          environmentId={props.environmentId}
          threadId={props.threadId}
          opening={props.workflowOpening}
        />
      );
    }
    if (isCompactionCommandFeedEntry(entry)) {
      // Stands in for the compaction item until the provider reports it.
      const active = props.unsettledTurnId !== null && message.runId === props.unsettledTurnId;
      const reason = idleCompactionOf(message);
      return (
        <ThreadContextDivider
          label={
            !active
              ? m(msg("Context compaction"))
              : reason === undefined
                ? m(msg("Compacting context"))
                : props.m(IDLE_COMPACTING_LABELS[reason])
          }
          icon="arrow.down.right.and.arrow.up.left"
          iconColor={iconSubtleColor}
          active={active}
        />
      );
    }
    if (isUser) {
      return renderUserMessageEntry(entry, presentation, timestampLabel, props);
    }
    return renderAssistantMessageEntry(entry, presentation.text, props);
  }

  return (
    <View onTouchStart={props.onInteractiveTouch}>
      <ThreadWorkLog
        activities={entry.activities}
        continuesWorkLog={entry.continuesWorkLog}
        environmentId={props.environmentId}
        workspaceRoot={props.workspaceRoot}
        anchorKey={entry.id}
        copiedRowId={props.copiedRowId}
        expandedRows={props.expandedWorkRows}
        rowSizing={props.workRowSizing}
        scrollPositions={props.workGroupScrollPositions}
        iconSubtleColor={iconSubtleColor}
        edgeFadeColor={props.screenColor}
        themeAppearance={props.themeAppearance}
        onCopyRow={props.onCopyWorkRow}
        onToggleRow={props.onToggleWorkRow}
        renderImage={props.renderViewedImage}
        renderReasoning={props.renderReasoning}
        onPressSourcePath={props.onPressSourcePath}
        onPressPreview={props.onPressPreview}
      />
    </View>
  );
}
