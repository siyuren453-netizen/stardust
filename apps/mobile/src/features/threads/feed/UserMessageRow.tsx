import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveUserMessageFileCards,
  type resolveUserMessagePresentation,
} from "@t3tools/client-runtime/user-message";
import type {
  EnvironmentId,
  OrchestrationMessageContext,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  parseComposerContextHref,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { PROMPT_LINK_MAX_PROMPT_LENGTH } from "@t3tools/shared/promptLinks";
import { hasThreadLinks } from "@t3tools/shared/threadLinks";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { type ColorValue, Image, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { ComposerContextSheet } from "../../../components/ComposerContextSheet";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { cn } from "../../../lib/cn";
import { composerDocumentAttachmentRecord } from "../../../lib/composerContext";
import { writeComposerContextClipboard } from "../../../lib/composerContextClipboard";
import { composerImageGallery } from "../../../lib/composerImageGallery";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { hasWideMarkdownBlock } from "../../../lib/wideMarkdownBlocks";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText";
import {
  enrichedContextLinkCustomization,
  withChipIcon,
} from "../../../native/useEnrichedLinkVariants";
import {
  useLiveThreadLinkLabels,
  useQuietThreadShell,
  useThreadChipIcons,
} from "../../../state/entities";
import { useModelMentions } from "../../../state/model-mentions";
import { useLinkedEnvironments } from "../../../state/peerLinks";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { copyPromptLink } from "../../prompt-links/prompt-link-actions";
import { ReviewCommentCard, type ReviewCommentColors } from "../../review/ReviewCommentCard";
import { parseReviewCommentMessageSegments } from "../../review/reviewCommentSelection";
import { pushSettings } from "../../settings/push-settings";
import { CollapsibleUserMessageBody } from "../CollapsibleUserMessageBody";
import { GuestBubbleTint, GuestMessageName } from "../guestMessageStyle";
import type { ThreadFeedRow } from "../pending-thread-feed";
import { ThreadDisclosureChevron } from "../thread-work-log";
import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import { useOpenThreadLink } from "../useOpenThreadLink";
import { resolveUserMessageIntentBadge } from "../userMessageIntentBadge";
import { OpenSenderThreadButton, UserMessageCopyButton } from "./MessageActionButtons";
import {
  isFileAttachment,
  isImageAttachment,
  isMediaAttachment,
  MessageAttachmentFile,
  MessageAttachmentImage,
  MessageAttachmentUnknown,
  UserMessageMedia,
} from "./MessageAttachments";
import {
  isFreshTimestamp,
  linkedThreadEnvironmentIds,
  USER_BUBBLE_HORIZONTAL_PADDING,
  WIDE_MARKDOWN_BLOCK_OPTIONS,
  type MarkdownLinkHandlers,
  type MarkdownStyleSet,
  type ThreadFeedEntryRenderProps,
} from "./types";

/** Messages from other agents fold to one line so the user's own messages stay easy to find. */
function AgentMessageFoldHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId?: ThreadId;
  /** A linked environment's sender title, for when this client cannot reach it. */
  readonly senderTitle?: string;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly iconSubtleColor: ColorValue;
}) {
  const senderShell = useQuietThreadShell(
    props.senderThreadId ? scopeThreadRef(props.environmentId, props.senderThreadId) : null,
  );
  const gt = useGT();
  const label = senderShell?.title.trim() || props.senderTitle?.trim() || gt("Agent");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("{label}: {summary}", { label, summary: props.summary })}
      accessibilityHint={
        props.expanded
          ? gt("Double tap to hide the message.")
          : gt("Double tap to show the message.")
      }
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={4}
      className="min-h-[44px] flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className="max-w-[50%] shrink-0 font-t3-medium text-sm text-user-bubble-foreground-muted"
      >
        {label}
      </Text>
      <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
        {props.summary}
      </Text>
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function ThreadAutomationMessageRow(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
  readonly timestampLabel: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly bubbleColor: ColorValue;
  readonly bubbleBorderColor: string | null;
  readonly bubbleMaxWidth: number | "85%";
  readonly contentMaxWidth: number;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const tasks = useEnvironmentQuery(
    props.scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const taskTitle = tasks.data?.tasks.find((task) => task.id === props.scheduledTaskId)?.title;
  const summary = taskTitle ?? props.text.trim().split(/\r?\n/, 1)[0] ?? "";

  return (
    <View className="mb-2 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: props.bubbleColor,
          borderCurve: "continuous",
          ...(props.bubbleBorderColor !== null
            ? { borderWidth: StyleSheet.hairlineWidth, borderColor: props.bubbleBorderColor }
            : null),
          maxWidth: props.bubbleMaxWidth,
          ...(props.expanded ? { width: props.bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Automation: {summary}", { summary })}
          accessibilityHint={
            props.expanded
              ? gt("Double tap to hide the prompt.")
              : gt("Double tap to show the prompt.")
          }
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={4}
          className="min-h-[44px] flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={14}
            weight="medium"
            tintColorClassName="accent-user-bubble-foreground-muted"
            type="monochrome"
          />
          <Text
            numberOfLines={1}
            className="max-w-[50%] font-t3-medium text-sm text-user-bubble-foreground-muted"
          >
            <T>Automation</T>
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
        {props.expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext value={props.contentMaxWidth}>
              <UserMessageContent
                text={props.text}
                environmentId={props.environmentId}
                context={props.context}
                markdownStyles={props.markdownStyles}
                reviewCommentColors={props.reviewCommentColors}
                skills={props.skills}
                linkHandlers={props.linkHandlers}
                renderImage={props.renderImage}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {props.expanded ? (
        <View className="mt-1 max-w-full flex-row flex-wrap items-center justify-end gap-2 pr-0.5">
          {props.scheduledTaskId ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => pushSettings(navigation, "SettingsScheduledTasks")}
            >
              <Text className="font-t3-medium text-xs text-foreground-secondary">
                <T>Open automation</T>
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {props.timestampLabel}
          </Text>
          <UserMessageCopyButton
            text={props.text}
            onCopy={undefined}
            tintColor={props.iconSubtleColor}
          />
        </View>
      ) : null}
    </View>
  );
}

type UserMessageContentProps = {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly context?: OrchestrationMessageContext;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
};

function UserMessageContent(props: UserMessageContentProps) {
  const gt = useGT();
  const [selected, setSelected] = useState<{ contextId: string; label: string } | null>(null);
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const { selectedThread } = useThreadSelection();
  const liveText = useLiveThreadLinkLabels(
    props.text,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.text) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.text, props.environmentId),
    ),
  );
  const threadIcons = useThreadChipIcons(props.environmentId, liveText, props.context?.records);
  const text = replaceComposerContextReferences(liveText, (ref) => {
    const available = props.context?.records.some((record) => record.contextId === ref.contextId);
    const label = available ? ref.label : gt("{label} (unavailable)", { label: ref.label });
    return `[${label}](t3-context://v1/${ref.kind}/${ref.contextId})`;
  });
  const onLinkPress = (href: string) => {
    const reference = parseComposerContextHref(href);
    if (!reference) return props.linkHandlers.onLinkPress?.(href);
    const record = props.context?.records.find(
      (record) => record.contextId === reference.contextId,
    );
    if (record?.kind === "mention" && "path" in record) {
      props.linkHandlers.onLinkPress?.(record.path);
      return;
    }
    if (record?.kind === "thread" && "threadId" in record) {
      openThreadLink(scopeThreadRef(record.environmentId, record.threadId));
      return;
    }
    const document = composerDocumentAttachmentRecord(record);
    if (document) {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
        attachmentId: document.attachmentId,
        name: document.name,
        mimeType: document.mimeType,
        sizeBytes: String(document.sizeBytes),
      });
      return;
    }
    setSelected({
      contextId: reference.contextId,
      label: record?.label ?? gt("Context unavailable"),
    });
  };
  return (
    <>
      <UserMessageMarkdownContent
        {...props}
        text={text}
        linkHandlers={{
          ...props.linkHandlers,
          onLinkPress,
          fileContextMenu: (href) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.fileContextMenu(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            return {
              title: record?.label ?? gt("Context unavailable"),
              actions: [
                { id: "open-context", title: gt("Open context") },
                { id: "copy-context", title: gt("Copy context"), disabled: !record },
              ],
            };
          },
          onFileContextMenuAction: (href, actionId) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.onFileContextMenuAction(href, actionId);
            if (actionId === "open-context") return onLinkPress(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            if (actionId === "copy-context" && record) {
              void writeComposerContextClipboard(
                formatComposerContextReference({
                  ...reference,
                  label: record.label,
                }),
                {
                  version: 1,
                  source: { environmentId: props.environmentId },
                  records: [record],
                },
              )
                .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
                .catch(() => {
                  Dialog.alert(gt("Could not copy context"), gt("Try copying this context again."));
                });
            }
          },
          linkCustomization: (href) =>
            withChipIcon(
              enrichedContextLinkCustomization(href, props.context?.records ?? []) ??
                props.linkHandlers.linkCustomization?.(href),
              threadIcons.get(href),
            ),
        }}
      />
      {selected ? (
        <ComposerContextSheet
          label={selected.label}
          environmentId={props.environmentId}
          records={props.context?.records}
          record={props.context?.records.find((record) => record.contextId === selected.contextId)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function UserMessageMarkdownContent(props: UserMessageContentProps) {
  const text = props.text;
  const models = useModelMentions(props.environmentId, text);
  const messages = useMessages();
  const segments = parseReviewCommentMessageSegments(text, messages);
  const hasReviewComment = segments.some((segment) => segment.kind === "review-comment");
  const contextClipboardFragment = props.context
    ? (encodeComposerContextFragment({
        version: 1,
        source: { environmentId: props.environmentId },
        records: props.context.records,
      }) ?? undefined)
    : undefined;
  if (!hasReviewComment) {
    return (
      <SelectableMarkdownText
        markdown={text}
        contextClipboardFragment={contextClipboardFragment}
        skills={props.skills}
        models={models}
        textStyle={props.markdownStyles.nativeTextStyle}
        preserveSoftBreaks
        {...props.linkHandlers}
        renderImage={props.renderImage}
      />
    );
  }

  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }

        const text = segment.text.trim();
        if (text.length === 0) {
          return null;
        }

        return (
          <SelectableMarkdownText
            key={segment.id}
            markdown={text}
            contextClipboardFragment={contextClipboardFragment}
            skills={props.skills}
            models={models}
            textStyle={props.markdownStyles.nativeTextStyle}
            preserveSoftBreaks
            {...props.linkHandlers}
            renderImage={props.renderImage}
          />
        );
      })}
    </View>
  );
}

export function renderUserMessageEntry(
  entry: Extract<ThreadFeedRow, { type: "message" }>,
  presentation: ReturnType<typeof resolveUserMessagePresentation>,
  timestampLabel: string,
  props: ThreadFeedEntryRenderProps,
) {
  const { message } = entry;
  const { markdownStyles, iconSubtleColor, userBubbleColor, m } = props;
  const renderedText = presentation.text;
  const styles = markdownStyles.user;
  const attachments = message.attachments ?? [];
  const hasReviewCommentContext = presentation.text.includes("<review_comment");
  // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
  const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);

  if (presentation.attribution === "automation") {
    const rowId = `automation:${message.id}`;
    return (
      <ThreadAutomationMessageRow
        environmentId={props.environmentId}
        text={presentation.text}
        context={message.context}
        scheduledTaskId={presentation.scheduledTaskId}
        timestampLabel={timestampLabel}
        expanded={props.expandedWorkRows[rowId] ?? false}
        onToggle={() => props.onToggleWorkRow(rowId, entry.id)}
        bubbleColor={userBubbleColor}
        bubbleBorderColor={props.userBubbleBorderColor}
        bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
        contentMaxWidth={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
        iconSubtleColor={iconSubtleColor}
        markdownStyles={markdownStyles.user}
        reviewCommentColors={props.reviewCommentColors}
        skills={props.skills}
        linkHandlers={props.markdownLinkHandlers}
        renderImage={props.renderMarkdownImage}
      />
    );
  }

  const enterAnimated = !props.reduceMotion && isFreshTimestamp(message.createdAt);
  const foldRowId = presentation.attribution === "agent" ? `agent:${message.id}` : null;
  // A linked environment's agent sent it from a thread there.
  const senderRef =
    message.linkedSender ??
    (message.senderThreadId ? scopeThreadRef(props.environmentId, message.senderThreadId) : null);
  const foldExpanded = foldRowId !== null && (props.expandedWorkRows[foldRowId] ?? false);
  const bubbleBodyVisible = foldRowId === null || foldExpanded;
  const intentBadge = props.userMessageGrouping.continuesSteer
    ? null
    : resolveUserMessageIntentBadge(
        message.inputIntent,
        message.projectedItem?.item.status === "pending",
        props.m,
      );
  const referenceIds = new Set(
    collectComposerContextReferences(message.text).map((reference) => reference.contextId),
  );
  const inlineAttachmentIds = new Set(
    message.context?.records.flatMap((record) =>
      "attachmentId" in record && referenceIds.has(record.contextId) ? [record.attachmentId] : [],
    ),
  );
  const standaloneMedia = foldRowId === null && presentation.attribution !== "guest";
  const mediaAttachments = standaloneMedia ? attachments.filter(isMediaAttachment) : [];
  const visibleAttachments = attachments.filter(
    (attachment) =>
      !(standaloneMedia && isMediaAttachment(attachment)) &&
      (isImageAttachment(attachment) || !inlineAttachmentIds.has(attachment.id)),
  );
  const pendingAttachments = entry.pendingMessage?.attachments ?? [];
  const pendingMedia = standaloneMedia ? pendingAttachments.filter(isMediaAttachment) : [];
  const pendingBubbleAttachments = standaloneMedia
    ? pendingAttachments.filter(
        (attachment) => !isMediaAttachment(attachment) && !inlineAttachmentIds.has(attachment.id),
      )
    : pendingAttachments;
  const fileCards = standaloneMedia
    ? resolveUserMessageFileCards({
        text: presentation.text,
        attachments: attachments.length > 0 ? attachments : pendingAttachments,
        context: message.context,
      })
    : null;
  const hasBubble =
    fileCards === null &&
    (foldRowId !== null ||
      presentation.text.trim().length > 0 ||
      visibleAttachments.length + pendingBubbleAttachments.length > 0);

  return (
    <Animated.View
      // A prompt sits close to its own response; the answer's margin separates turns.
      className={cn("items-end", props.userMessageGrouping.groupedWithNext ? "mb-1" : "mb-3")}
      {...(enterAnimated ? { entering: FadeInDown.duration(220) } : {})}
    >
      {presentation.attribution === "t3code" ? (
        <Text className="mb-1 pr-1 font-t3-medium text-2xs text-foreground-muted">
          {m(msg("Sent by Glimmer"))}
        </Text>
      ) : null}
      {presentation.guestName !== undefined ? (
        <GuestMessageName name={presentation.guestName} />
      ) : null}
      {mediaAttachments.length + pendingMedia.length > 0 ? (
        <View
          className={hasBubble ? "mb-2" : undefined}
          style={{ width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
        >
          <UserMessageMedia
            messageId={message.id}
            attachments={mediaAttachments}
            pendingAttachments={pendingMedia}
            environmentId={props.environmentId}
            maxWidth={props.userBubbleMaxWidth}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        </View>
      ) : null}
      {fileCards ? (
        <View
          className="items-end"
          style={{ maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
        >
          {fileCards.map((file) => {
            const pendingFile = pendingAttachments.find((attachment) => attachment.id === file.id);
            return (
              <MessageAttachmentFile
                key={file.id}
                environmentId={props.environmentId}
                attachment={
                  pendingFile?.uploadedAttachmentId
                    ? { ...file, id: pendingFile.uploadedAttachmentId }
                    : file
                }
                available={
                  pendingFile === undefined || pendingFile.uploadedAttachmentId !== undefined
                }
                onPressPreview={props.onPressPreview}
                onPlaybackStart={props.onPlaybackStart}
                standaloneFile
              />
            );
          })}
        </View>
      ) : null}
      {hasBubble
        ? (() => {
            const isPendingUserMessage = Boolean(
              entry.pendingMessage &&
              !entry.acknowledged &&
              entry.id !== props.pendingFoldMessageId,
            );
            const linkText = replaceComposerContextReferences(
              presentation.text,
              (reference) => reference.label,
            );
            const canShowUserMenu =
              foldRowId === null &&
              (presentation.text.trim().length > 0 || props.onResendUserMessage !== undefined);
            const userMenuActions = [
              ...(presentation.text.trim().length > 0
                ? [{ id: "copy", title: m(msg("Copy message")), image: "doc.on.doc" }]
                : []),
              ...(props.onResendUserMessage && !isPendingUserMessage
                ? [{ id: "resend", title: m(msg("Resend")), image: "arrow.clockwise" }]
                : []),
              ...(presentation.text.trim().length > 0 &&
              linkText.length <= PROMPT_LINK_MAX_PROMPT_LENGTH
                ? [{ id: "copy-prompt-link", title: m(msg("Copy prompt link")), image: "link" }]
                : []),
            ];
            const bubbleNode = (
              <Pressable
                onTouchStart={props.onInteractiveTouch}
                className={props.isRainyWindow ? "min-w-0" : "min-w-0 rounded-[20px]"}
                style={{
                  backgroundColor: userBubbleColor,
                  borderCurve: "continuous",
                  ...(props.isRainyWindow
                    ? {
                        borderTopLeftRadius: 20,
                        borderTopRightRadius: 20,
                        borderBottomLeftRadius: 20,
                        borderBottomRightRadius: 6,
                      }
                    : props.userMessageGrouping.groupedWithNext
                      ? { borderBottomRightRadius: 8 }
                      : null),
                  ...(props.userBubbleBorderColor !== null &&
                  props.userBubbleBorderColor !== "transparent"
                    ? {
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: props.userBubbleBorderColor,
                      }
                    : null),
                  maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth,
                  ...(!bubbleBodyVisible
                    ? null
                    : hasReviewCommentContext
                      ? { width: props.reviewCommentBubbleWidth }
                      : hasWideBlock || foldExpanded
                        ? { width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }
                        : null),
                }}
              >
                {presentation.attribution === "guest" ? <GuestBubbleTint /> : null}
                {foldRowId !== null ? (
                  <AgentMessageFoldHeader
                    environmentId={senderRef?.environmentId ?? props.environmentId}
                    senderThreadId={senderRef?.threadId}
                    {...(message.linkedSender ? { senderTitle: message.linkedSender.title } : {})}
                    summary={
                      replaceComposerContextReferences(presentation.text, (ref) => ref.label)
                        .split(/\r?\n/)
                        .find((line) => line.trim().length > 0)
                        ?.trim() ?? ""
                    }
                    expanded={foldExpanded}
                    onToggle={() => props.onToggleWorkRow(foldRowId, entry.id)}
                    iconSubtleColor={iconSubtleColor}
                  />
                ) : null}
                {bubbleBodyVisible ? (
                  <View className={cn("gap-2 px-3.5 pb-2.5", foldRowId === null && "pt-2.5")}>
                    {pendingBubbleAttachments.map((attachment) =>
                      attachment.type === "image" && attachment.uploadedAttachmentId ? (
                        <MessageAttachmentImage
                          key={attachment.id}
                          environmentId={props.environmentId}
                          attachmentId={attachment.uploadedAttachmentId}
                          name={attachment.name}
                          mimeType={attachment.mimeType}
                          className="h-[140px] w-[180px] rounded-[14px]"
                          onPressPreview={props.onPressPreview}
                        />
                      ) : attachment.type === "image" ? (
                        <Pressable
                          key={attachment.id}
                          accessibilityRole="imagebutton"
                          accessibilityLabel={m(msg("Open {name}", { name: attachment.name }))}
                          onPress={() => {
                            const source = composerImageGallery([attachment])[0];
                            if (source)
                              props.onPressPreview({
                                ...source,
                                gallery: composerImageGallery(
                                  entry.pendingMessage?.attachments ?? [],
                                  props.environmentId,
                                ),
                              });
                          }}
                        >
                          <Image
                            source={{ uri: attachment.previewUri }}
                            style={{ width: 180, height: 140, borderRadius: 14 }}
                          />
                        </Pressable>
                      ) : (
                        <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                      ),
                    )}
                    {/* An empty container still takes a gap, which pads every attachment-free bubble. */}
                    {visibleAttachments.length > 0 ? (
                      <View
                        className={inlineAttachmentIds.size ? "flex-row flex-wrap gap-2" : "gap-2"}
                      >
                        {visibleAttachments.map((attachment) => {
                          return isImageAttachment(attachment) ? (
                            <MessageAttachmentImage
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachmentId={attachment.id}
                              name={attachment.name}
                              mimeType={attachment.mimeType}
                              className={
                                inlineAttachmentIds.size
                                  ? "h-24 w-24 rounded-[14px] bg-user-bubble-foreground/15"
                                  : "aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                              }
                              onPressPreview={props.onPressPreview}
                            />
                          ) : isFileAttachment(attachment) ? (
                            <MessageAttachmentFile
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachment={attachment}
                              onPressPreview={props.onPressPreview}
                              onPlaybackStart={props.onPlaybackStart}
                            />
                          ) : (
                            <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                          );
                        })}
                      </View>
                    ) : null}
                    {presentation.text.trim().length > 0 ? (
                      <MarkdownImageAvailableWidthContext
                        value={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
                      >
                        <CollapsibleUserMessageBody
                          collapsible={foldRowId === null}
                          expanded={props.expandedWorkRows[`message:${message.id}`] ?? false}
                          onToggle={() =>
                            props.onToggleUserMessage(`message:${message.id}`, entry.id)
                          }
                          bubbleColor={props.userBubbleFadeColor}
                        >
                          <UserMessageContent
                            text={renderedText}
                            environmentId={props.environmentId}
                            context={message.context}
                            markdownStyles={styles}
                            reviewCommentColors={props.reviewCommentColors}
                            skills={props.skills}
                            linkHandlers={props.markdownLinkHandlers}
                            renderImage={props.renderMarkdownImage}
                          />
                        </CollapsibleUserMessageBody>
                      </MarkdownImageAvailableWidthContext>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
            if (!canShowUserMenu || userMenuActions.length === 0) return bubbleNode;
            return (
              <Menu
                shouldOpenOnLongPress
                actions={userMenuActions}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "copy") {
                    if (message.context && presentation.attribution !== "guest") {
                      void writeComposerContextClipboard(message.text, {
                        version: 1,
                        source: { environmentId: props.environmentId, messageId: message.id },
                        records: message.context.records,
                      }).then(() =>
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
                      );
                    } else {
                      copyTextWithHaptic(presentation.text);
                    }
                    return;
                  }
                  if (nativeEvent.event === "resend") {
                    void Haptics.selectionAsync();
                    props.onResendUserMessage?.(message);
                    return;
                  }
                  if (nativeEvent.event === "copy-prompt-link") {
                    void copyPromptLink(linkText);
                  }
                }}
              >
                {bubbleNode}
              </Menu>
            );
          })()
        : null}
      {(() => {
        const isPendingUserMessage = Boolean(
          entry.pendingMessage && !entry.acknowledged && entry.id !== props.pendingFoldMessageId,
        );
        const isFailedUserMessage = message.projectedItem?.item.status === "failed";
        const isUnreadSteer =
          message.projectedItem?.item.status === "pending" &&
          (message.inputIntent === "steer" || message.inputIntent === "promoted_queued_to_steer");
        const showAgentSenderLink = foldRowId !== null && senderRef !== null;
        const showPendingEdit = Boolean(
          props.onEditPendingMessage !== null &&
          entry.pendingMessage &&
          !entry.acknowledged &&
          !entry.pendingMessage.creation &&
          entry.pendingMessage.messageId !== props.dispatchingMessageId,
        );
        const showUserStatusRow =
          bubbleBodyVisible &&
          (isPendingUserMessage ||
            isFailedUserMessage ||
            isUnreadSteer ||
            showAgentSenderLink ||
            showPendingEdit);
        if (!showUserStatusRow) return null;
        return (
          <View
            onTouchStart={props.onInteractiveTouch}
            className="mt-1 max-w-full flex-row flex-wrap items-center justify-end gap-1.5 pr-0.5"
          >
            {showAgentSenderLink && senderRef ? (
              <OpenSenderThreadButton
                environmentId={senderRef.environmentId}
                senderThreadId={senderRef.threadId}
                linked={message.linkedSender !== undefined}
              />
            ) : null}
            {isUnreadSteer && intentBadge ? (
              <View
                accessible
                accessibilityLabel={intentBadge.accessibilityLabel}
                className="flex-row items-center gap-1"
              >
                <SymbolView name="arrow.uturn.forward" size={11} tintColor={iconSubtleColor} />
                <Text className="font-t3-medium text-xs text-foreground-muted">
                  {intentBadge.label}
                </Text>
              </View>
            ) : null}
            {isPendingUserMessage ? (
              <Text className="font-t3-medium text-xs text-foreground-muted">
                {m(msg("Pending", { $context: "message not yet sent" }))}
              </Text>
            ) : isFailedUserMessage ? (
              <Text className="font-t3-medium text-xs text-danger-foreground">
                {m(msg("Failed"))}
              </Text>
            ) : null}
            {showPendingEdit ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={m(msg("Edit pending message"))}
                hitSlop={8}
                className="size-7 items-center justify-center"
                onPress={() => {
                  if (entry.pendingMessage && props.onEditPendingMessage) {
                    props.onEditPendingMessage(entry.pendingMessage);
                  }
                }}
              >
                <SymbolView name="pencil" size={14} tintColor={iconSubtleColor} />
              </Pressable>
            ) : null}
          </View>
        );
      })()}
    </Animated.View>
  );
}
