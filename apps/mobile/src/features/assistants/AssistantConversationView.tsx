import { ConversationTitleButton } from "../../components/ConversationTitleButton";
import { ContextUsagePill } from "../../custom/ContextUsagePill";
import { deriveMobileContextLiquidState } from "../../custom/contextLiquid";
import { FailureDiagnosticCard } from "../../custom/FailureDiagnosticCard";
import { ModelFallbackBanner } from "../../custom/ModelFallbackBanner";
import { LegendList } from "@legendapp/list/react-native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { AssistantConversationComposer } from "./AssistantConversationComposer";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { AssistantMessageAttachments } from "./AssistantMessageAttachments";

import { ThreadId, type RunId } from "@t3tools/contracts";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

import * as Haptics from "expo-haptics";

import { useNavigation } from "@react-navigation/native";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { useState } from "react";
import Animated from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { VideoPreviewModal } from "../../components/ui/VideoPreviewModal";
import { WorkspacePageBar } from "../layout/workspace/WorkspacePageBar";
import { ThreadQuotaSheet } from "../../custom/ThreadQuotaBar";
import { refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";
import { useEnvironments } from "../../state/environments";
import { appAtomRegistry } from "../../state/atom-registry";

import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";

import { cn } from "../../lib/cn";

import { ReplyActions } from "../threads/feed/MessageActionButtons";
import { ReplyStepsSheet } from "../threads/feed/ReplyStepsSheet";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useThreadShell } from "../../state/entities";

import { PresentationSource } from "../../components/ui/NativePresentation";
import { useReduceMotionEnabled } from "../../lib/appState";
import { MarkdownImageAvailableWidthContext } from "../threads/ThreadMarkdownImage";
import { AssistantMarkdownContent } from "../threads/feed/AssistantMarkdownContent";
import { useThreadFeedLinkAndMedia } from "../threads/feed/useThreadFeedLinkAndMedia";
import { useMessageMarkdownStyles } from "../threads/feed/useMessageMarkdownStyles";
import { ThreadHtmlRender } from "../threads/HtmlRenderWebView";
import { ThreadMcpApp } from "../threads/McpAppWebView";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import { ThreadFeedLoadEarlierControl } from "../threads/feed/ThreadFeedLoadEarlierControl";

import type { ComponentProps } from "react";
import { findAssistantSearchMatches } from "./assistantConversationSearch";
import {
  formatAssistantUserMessageMarkdown,
  formatMessageTime,
  type MobileChatBubbleEntry,
} from "./assistantHubWorkspaceLogic";
import type {
  MobileAssistantConversationViewProps,
  useAssistantConversation,
} from "./use-assistant-conversation";

const CHAT_HORIZONTAL_PADDING = 16;
const EMPTY_MOBILE_CHAT_BUBBLES: ReadonlyArray<MobileChatBubbleEntry> = [];

function AssistantChatBubbleSeparator() {
  return <View className="h-4" />;
}

export function AssistantConversationView({
  view: props,
  conversation,
  composerContainerStyle,
}: {
  readonly view: MobileAssistantConversationViewProps;
  readonly conversation: ReturnType<typeof useAssistantConversation>;
  readonly composerContainerStyle: ComponentProps<typeof Animated.View>["style"];
}) {
  const {
    threadId,
    themeVariables,
    depthTokens,
    environmentId,
    operateDenied,
    startingConversation,
    deletingAssistant,
    conversationSheetOpen,
    setConversationSheetOpen,
    deletingConversationId,
    respondingApprovalId,
    respondingUserInputId,
    previewFile,
    setPreviewFile,
    previewVideo,
    setPreviewVideo,
    projection,
    activePendingApproval,
    activePendingUserInput,
    subagentJumpBanner,
    hasUnhandledPendingRequest,
    runtimeStatus,
    runtimeStatusIndicatorColor,
    runtimeStatusTextClassName,
    chatBubbles,
    historyControls,
    handleRespondToApproval,
    activeUserInputDraftMap,
    activeUserInputAnswers,
    handleSelectUserInputOption,
    handleChangeUserInputCustomAnswer,
    handleSubmitUserInput,
    handleDismissUserInput,
    conversations,
    openConversationSheet,
    switchToConversation,
    handleStartNewConversation,
    handleDeleteConversation,
    confirmDeleteAssistant,
    openMessageFileAttachment,
    currentModelSelection,
    serverConfig,
  } = conversation;
  const {
    scrollRef,
    showScrollToEnd,
    followLatestMessage,
    historyCursor,
    handleHistoryLayout,
    handleScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleContentSizeChange,
    handleLayout,
  } = conversation.scroll;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const navigation = useNavigation();
  const markdownStyles = useMessageMarkdownStyles();
  const [stepsRunId, setStepsRunId] = useState<RunId | null>(null);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCursor, setSearchCursor] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const searchMatches = searchOpen ? findAssistantSearchMatches(chatBubbles, searchQuery) : [];
  const activeSearchMatchPos =
    searchMatches.length > 0 ? Math.min(searchCursor, searchMatches.length - 1) : -1;
  const activeSearchBubbleIndex =
    activeSearchMatchPos >= 0 ? (searchMatches[activeSearchMatchPos] ?? -1) : -1;
  const jumpToSearchMatch = (nextPos: number) => {
    if (searchMatches.length === 0) return;
    const wrapped = (nextPos + searchMatches.length) % searchMatches.length;
    setSearchCursor(wrapped);
    const targetIndex = searchMatches[wrapped];
    if (targetIndex !== undefined) {
      scrollRef.current?.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.3 });
    }
  };
  const openConversationSearch = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSearchOpen(true);
    setSearchCursor(0);
  };
  const closeConversationSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchCursor(0);
  };
  const contentWidth = Math.max(0, viewportWidth - CHAT_HORIZONTAL_PADDING * 2);
  const iconColor = depthTokens.t2;
  const reduceMotion = useReduceMotionEnabled();
  const media = useThreadFeedLinkAndMedia({
    environmentId,
    threadId,
    workspaceRoot: conversation.projectCwd,
    contentPresentationKind: projection === null ? "loading" : "ready",
    markdownStyles,
    iconSubtleColor: iconColor,
  });
  const { environments } = useEnvironments();

  const { assistantThreadId, conversationThreadId, name } = props.chat;
  const isMainConversation = assistantThreadId === conversationThreadId;
  const activeThreadTitle = useThreadShell({
    environmentId,
    threadId: ThreadId.make(conversationThreadId),
  })?.title;
  const conversationTitle = isMainConversation
    ? displayThreadTitle(name, m)
    : activeThreadTitle?.trim()
      ? displayThreadTitle(activeThreadTitle, m)
      : gt("Conversation");
  const hostLabel =
    conversation.projectTitle ||
    serverConfig?.environment.label?.trim() ||
    environments.find((environment) => environment.environmentId === environmentId)?.label ||
    null;
  const openQuota = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setQuotaOpen(true);
    if (props.connectionPhase === "connected")
      void refreshEnvironmentLimits(appAtomRegistry, environmentId, { automatic: true });
  };
  const headerTitle = (
    <ConversationTitleButton
      title={conversationTitle}
      host={hostLabel}
      connected={props.connectionPhase === "connected"}
      onOpen={openQuota}
    />
  );

  const moreActions: AppBarMenu = {
    title: gt("More actions"),
    icon: "ellipsis",
    items: [
      {
        id: "search",
        title: gt("Search in conversation"),
        icon: "magnifyingglass",
        onPress: openConversationSearch,
      },
      {
        id: "conversations",
        title:
          conversations.length > 1
            ? gt("Switch conversation ({count})", { count: conversations.length })
            : gt("Switch conversation"),
        icon: "bubble.left.and.bubble.right",
        onPress: openConversationSheet,
      },
      {
        id: "open-full-thread",
        title: gt("Open in full workspace"),
        icon: "doc.text",
        onPress: props.onOpenFullThread,
      },
      {
        id: "subscription-quota",
        title: gt("Subscription quota"),
        icon: "gauge",
        onPress: openQuota,
      },
      {
        id: "settings",
        title: gt("Edit settings"),
        icon: "pencil",
        onPress: () => {
          Keyboard.dismiss();
          navigation.navigate("AssistantSettings", {
            environmentId,
            threadId: props.chat.assistantThreadId,
          });
        },
      },
      {
        id: "new",
        title: gt("New conversation"),
        icon: "plus.bubble",
        disabled: operateDenied || startingConversation,
        onPress: () => void handleStartNewConversation(),
      },
      {
        id: "delete",
        title: gt("Delete assistant"),
        icon: "trash",
        destructive: true,
        disabled: operateDenied || deletingAssistant,
        onPress: confirmDeleteAssistant,
      },
    ],
  };
  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-card")}
    >
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      <View className="flex-1">
        <WorkspacePageBar
          title={conversationTitle}
          subtitle={hostLabel ?? undefined}
          titleContent={headerTitle}
          optionsVersion={[hostLabel, props.connectionPhase]}
          onBack={props.onBack}
          menus={[moreActions]}
        />
        {searchOpen ? (
          <View
            testID="assistant-search-bar"
            className="mx-4 mt-1 flex-row items-center gap-2 rounded-2xl border border-border-subtle bg-card px-3 py-1.5"
            style={{
              marginTop: props.topOverlap + 6,
              backgroundColor: depthTokens.surfaceCard,
              borderColor: depthTokens.line,
            }}
          >
            <SymbolView name="magnifyingglass" size={15} tintColor={iconColor} />
            <AppTextInput
              testID="assistant-conversation-search"
              autoFocus
              value={searchQuery}
              onChangeText={(next) => {
                setSearchQuery(next);
                setSearchCursor(0);
                const firstMatch = findAssistantSearchMatches(chatBubbles, next)[0];
                if (firstMatch !== undefined) {
                  scrollRef.current?.scrollToIndex({
                    index: firstMatch,
                    animated: true,
                    viewPosition: 0.3,
                  });
                }
              }}
              placeholder={gt("Search messages…")}
              accessibilityLabel={gt("Search messages")}
              className="min-h-9 min-w-0 flex-1 text-sm text-foreground"
            />
            {searchQuery.trim().length > 0 ? (
              <AppText className="text-xs tabular-nums text-foreground-muted">
                {searchMatches.length > 0
                  ? `${activeSearchMatchPos + 1}/${searchMatches.length}`
                  : "0/0"}
              </AppText>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Previous match")}
              disabled={searchMatches.length === 0}
              onPress={() => jumpToSearchMatch(activeSearchMatchPos - 1)}
              className="size-8 items-center justify-center rounded-full active:opacity-70 disabled:opacity-35"
            >
              <SymbolView name="chevron.up" size={14} tintColor={iconColor} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Next match")}
              disabled={searchMatches.length === 0}
              onPress={() => jumpToSearchMatch(activeSearchMatchPos + 1)}
              className="size-8 items-center justify-center rounded-full active:opacity-70 disabled:opacity-35"
            >
              <SymbolView name="chevron.down" size={14} tintColor={iconColor} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close search")}
              onPress={closeConversationSearch}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="xmark" size={14} tintColor={iconColor} />
            </Pressable>
          </View>
        ) : null}
        <PresentationSource identifier={media.fileShareSourceIdentifier} style={{ flex: 1 }}>
          <View className="flex-1">
            <LegendList
              initialScrollAtEnd
              ref={scrollRef}
              renderScrollComponent={NativeScrollView}
              contentInsetAdjustmentBehavior="never"
              className="flex-1"
              data={projection === null ? EMPTY_MOBILE_CHAT_BUBBLES : chatBubbles}
              extraData={{
                assistantName: props.chat.name,
                assistantPreset: props.chat.preset,
                assistantThreadId: props.chat.assistantThreadId,
                themeAppearance: props.themeAppearance,
                isRainyWindow: props.isRainyWindow,
                cardStyle: props.cardStyle,
                locale,
                lineColor: depthTokens.line,
                markdownStyles,
                reduceMotion,
                workspaceRoot: conversation.projectCwd,
                replyMetrics: conversation.replyMetrics,
                activeRun: conversation.activeRunId,
                retryingRun: conversation.retryingRunId,
                operateDenied,
                contentWidth,
                iconColor,
                activeSearchBubbleIndex,
              }}
              keyExtractor={(entry) => entry.id}
              getItemType={(entry) =>
                entry.type === "message" ? `message:${entry.message.role}` : entry.type
              }
              estimatedItemSize={120}
              drawDistance={500}
              alignItemsAtEnd={false}
              maintainVisibleContentPosition
              ItemSeparatorComponent={AssistantChatBubbleSeparator}
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              onScroll={handleScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              onContentSizeChange={handleContentSizeChange}
              onLayout={(event) => {
                setViewportWidth(event.nativeEvent.layout.width);
                handleLayout(event);
              }}
              // The measured content includes the bar overlap; the native scroll offset starts at zero.
              contentContainerStyle={{
                paddingHorizontal: CHAT_HORIZONTAL_PADDING,
                paddingTop: props.topOverlap + 12,
                ...(searchOpen ? { paddingTop: 12 } : null),
                paddingBottom: 16,
              }}
              ListHeaderComponent={
                historyControls ? (
                  // A new page can leave the list height unchanged. Measure its header as it lands.
                  <View key={historyCursor} onLayout={handleHistoryLayout}>
                    <ThreadFeedLoadEarlierControl {...historyControls} mutedColor={iconColor} />
                  </View>
                ) : null
              }
              ListEmptyComponent={
                <Pressable
                  accessible={false}
                  onPress={() => {
                    Keyboard.dismiss();
                  }}
                >
                  {projection === null ? (
                    <View className="items-center justify-center py-12">
                      <AppActivityIndicator colorClassName="accent-primary" />
                    </View>
                  ) : (
                    <View className="items-center gap-3 px-4 py-12">
                      <AssistantAvatarSvg
                        preset={props.chat.preset}
                        seed={props.chat.assistantThreadId}
                        appearance={props.themeAppearance}
                        size={56}
                        hideStatusDot
                      />
                      <AppText
                        textRole="body"
                        className="font-t3-semibold text-base text-foreground"
                      >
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
                  )}
                </Pressable>
              }
              renderItem={({ item: entry, index }) => {
                const isSearchHighlighted = activeSearchBubbleIndex === index;
                const highlightStyle = isSearchHighlighted
                  ? {
                      borderWidth: 1.5,
                      borderColor: depthTokens.accent,
                      borderRadius: 16,
                      padding: 6,
                    }
                  : undefined;
                if (entry.type === "html-render") {
                  return contentWidth > 0 ? (
                    <ThreadHtmlRender
                      environmentId={environmentId}
                      threadId={threadId}
                      render={entry.render}
                      frameWidth={contentWidth}
                      iconColor={iconColor}
                    />
                  ) : null;
                }
                if (entry.type === "mcp-app") {
                  return contentWidth > 0 ? (
                    <ThreadMcpApp
                      key={entry.app.attachmentId}
                      environmentId={environmentId}
                      threadId={entry.sourceThreadId}
                      conversationThreadId={threadId}
                      itemId={entry.itemId}
                      revision={entry.revision}
                      app={entry.app}
                      width={contentWidth}
                    />
                  ) : null;
                }
                if (entry.type === "message" && entry.message.role === "user") {
                  const presentedText = resolveUserMessagePresentation(entry.message).text;
                  const userMarkdown =
                    presentedText.trim().length > 0
                      ? formatAssistantUserMessageMarkdown(presentedText)
                      : "";
                  const hasUserText = userMarkdown.trim().length > 0;
                  return (
                    <View className="items-end" style={highlightStyle}>
                      <View className="max-w-[85%] items-end gap-2 self-end">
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
                            className="px-4 py-3"
                            style={{
                              borderTopLeftRadius: 20,
                              borderTopRightRadius: 20,
                              borderBottomLeftRadius: 20,
                              borderBottomRightRadius: 6,
                              backgroundColor: themeVariables["--color-user-bubble"],
                            }}
                          >
                            <SelectableMarkdownText
                              {...media.markdownLinkHandlers}
                              renderImage={media.renderMarkdownImage}
                              markdown={userMarkdown}
                              textStyle={markdownStyles.user.nativeTextStyle}
                              preserveSoftBreaks
                            />
                          </View>
                        ) : null}
                      </View>
                    </View>
                  );
                }
                const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
                const hasBodyText = bodyText.trim().length > 0;
                const assistantAttachments =
                  entry.type === "message" ? entry.message.attachments : [];
                const timeLabel = formatMessageTime(entry.createdAt, locale);
                const runId = entry.type === "message" ? entry.message.runId : null;
                const metric = runId ? conversation.replyMetrics.get(runId) : undefined;
                const showActions =
                  entry.type === "message" &&
                  !entry.message.streaming &&
                  runId &&
                  runId !== conversation.activeRunId &&
                  conversation.terminalReplies.has(entry.message.id);
                return (
                  <View className="gap-2" style={highlightStyle}>
                    <View className="flex-row items-center gap-2">
                      <AssistantAvatarSvg
                        preset={props.chat.preset}
                        appearance={props.themeAppearance}
                        size={22}
                      />
                      <AppText
                        className="min-w-0 flex-1 font-t3-medium text-base"
                        numberOfLines={1}
                      >
                        {props.chat.name}
                      </AppText>
                      {timeLabel ? (
                        <AppText className="text-xs tabular-nums text-foreground-secondary">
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
                      <MarkdownImageAvailableWidthContext value={contentWidth}>
                        <AssistantMarkdownContent
                          markdown={bodyText}
                          streaming={entry.type === "message" && entry.message.streaming}
                          reduceMotion={reduceMotion}
                          environmentId={environmentId}
                          markdownStyles={markdownStyles.assistant}
                          iconSubtleColor={iconColor}
                          linkHandlers={media.markdownLinkHandlers}
                          reply={entry.type === "message" ? entry.message.projectedItem : undefined}
                          renderImage={media.renderMarkdownImage}
                        />
                      </MarkdownImageAvailableWidthContext>
                    ) : null}
                    {showActions && runId ? (
                      <ReplyActions
                        text={bodyText}
                        iconColor={iconColor}
                        iconSize={20}
                        buttonSize={Platform.OS === "android" ? 48 : 44}
                        metric={metric}
                        onOpen={metric?.stepCount ? () => setStepsRunId(runId) : undefined}
                        busy={conversation.retryingRunId === runId}
                        onRetry={
                          !operateDenied &&
                          !conversation.runtimeActive &&
                          conversation.retrySources.has(runId)
                            ? () => void conversation.retryReply(runId)
                            : undefined
                        }
                      />
                    ) : null}
                  </View>
                );
              }}
              ListFooterComponent={
                subagentJumpBanner ||
                activePendingApproval ||
                activePendingUserInput ||
                hasUnhandledPendingRequest ||
                runtimeStatus ? (
                  <Pressable
                    accessible={false}
                    onPress={() => {
                      Keyboard.dismiss();
                    }}
                    className={cn("gap-4", projection !== null && chatBubbles.length > 0 && "mt-4")}
                  >
                    {subagentJumpBanner ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={subagentJumpBanner.label}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          props.onOpenFullThread(
                            subagentJumpBanner.environmentId,
                            subagentJumpBanner.threadId,
                          );
                        }}
                        style={({ pressed }) => ({
                          backgroundColor: depthTokens.sheet,
                          borderRadius: 16,
                          paddingHorizontal: 16,
                          paddingVertical: 12,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          opacity: pressed ? 0.75 : 1,
                        })}
                      >
                        <View
                          style={{
                            flex: 1,
                            minWidth: 0,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <NeutralStatusMark
                            kind="approval"
                            appearance={props.themeAppearance}
                            size={14}
                          />
                          <AppText
                            numberOfLines={2}
                            style={{
                              fontSize: 15,
                              lineHeight: 20,
                              fontWeight: "500",
                              color: depthTokens.t1,
                              flex: 1,
                            }}
                          >
                            {subagentJumpBanner.label}
                          </AppText>
                        </View>
                        <SymbolView name="chevron.right" size={13} tintColor={depthTokens.t3} />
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
                      <View className="gap-3 rounded-[16px] bg-card p-4">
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
                                        accessibilityRole={
                                          question.multiSelect ? "checkbox" : "radio"
                                        }
                                        accessibilityState={{
                                          checked: selected,
                                          disabled: responseDisabled,
                                        }}
                                        disabled={responseDisabled}
                                        onPress={() => {
                                          void Haptics.selectionAsync().catch(() => undefined);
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
                                            selected
                                              ? "text-foreground"
                                              : "text-foreground-secondary",
                                          )}
                                        >
                                          {option.label}
                                        </AppText>
                                        {option.description &&
                                        option.description !== option.label ? (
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
                                operateDenied ||
                                respondingUserInputId === activePendingUserInput.requestId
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
                        <AppText
                          textRole="caption"
                          className="font-t3-medium text-warning-foreground"
                        >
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
                ) : null
              }
            />

            {showScrollToEnd ? (
              <Pressable
                accessibilityLabel={gt("Scroll to end")}
                accessibilityRole="button"
                className="absolute bottom-3 h-12 w-12 items-center justify-center self-center rounded-full border border-border bg-card active:opacity-70"
                onPress={followLatestMessage}
              >
                <SymbolView name="chevron.down" size={20} tintColor={depthTokens.t1} />
              </Pressable>
            ) : null}
          </View>
        </PresentationSource>
        {conversation.showFailureDiagnosticCard && conversation.activeMobileFailure ? (
          <View className="px-4 pt-2">
            <FailureDiagnosticCard
              failure={conversation.activeMobileFailure}
              fallbackModelLabel={conversation.fallbackModelCandidate?.label ?? null}
              busyAction={conversation.diagnosticBusyAction}
              onSwitchFallbackModel={
                !operateDenied && conversation.fallbackModelCandidate
                  ? () => void conversation.handleSwitchFallbackAndRetry()
                  : undefined
              }
              onRetry={
                !operateDenied && !conversation.runtimeActive
                  ? () => void conversation.handleRetryFailedTurn()
                  : undefined
              }
              onAdjustPermissions={
                !operateDenied ? conversation.handleOpenFailurePermissions : undefined
              }
              onDismiss={conversation.dismissFailureDiagnostic}
            />
          </View>
        ) : !activePendingApproval && !activePendingUserInput ? (
          <ModelFallbackBanner
            runs={projection?.runs}
            turnItems={projection?.turnItems}
            currentModelSelection={currentModelSelection}
            providers={serverConfig?.providers}
            appearance={props.themeAppearance}
            onSwitchBack={conversation.handleSwitchBackFallbackModel}
          />
        ) : null}
        <AssistantConversationComposer
          view={props}
          conversation={conversation}
          style={composerContainerStyle}
        />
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
        <FilePreviewModal
          source={media.expandedFile ?? previewFile}
          onRequestClose={media.expandedFile ? media.closeFilePreview : () => setPreviewFile(null)}
        />
        <VideoPreviewModal
          source={media.expandedVideo ?? previewVideo}
          onRequestClose={
            media.expandedVideo ? media.closeVideoPreview : () => setPreviewVideo(null)
          }
        />
      </View>
      {stepsRunId ? (
        <ReplyStepsSheet
          steps={conversation.steps}
          runId={stepsRunId}
          onClose={() => setStepsRunId(null)}
        />
      ) : null}
      {quotaOpen ? (
        <ThreadQuotaSheet
          environmentId={environmentId}
          serverConfig={serverConfig}
          activeSelection={currentModelSelection}
          contextDetails={
            <ContextUsagePill
              embedded
              state={deriveMobileContextLiquidState(projection)}
              appearance={props.themeAppearance}
              canCompact={conversation.canCompact}
              onCompact={conversation.compactContext}
            />
          }
          connected={props.connectionPhase === "connected"}
          appearance={props.themeAppearance}
          onOpenModelPicker={operateDenied ? undefined : conversation.onOpenModelSettings}
          onClose={() => setQuotaOpen(false)}
        />
      ) : null}
    </View>
  );
}
