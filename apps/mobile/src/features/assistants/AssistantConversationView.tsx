import { LegendList } from "@legendapp/list/react-native";
import { useGT, useLocale } from "gt-react-native";
import { AssistantConversationComposer } from "./AssistantConversationComposer";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { AssistantMessageAttachments } from "./AssistantMessageAttachments";

import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

import * as Haptics from "expo-haptics";

import { useNavigation } from "@react-navigation/native";
import { Keyboard, Platform, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { Menu } from "../../components/ui/Menu";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { VideoPreviewModal } from "../../components/ui/VideoPreviewModal";
import { NativeStackScreenOptions } from "../../native/StackHeader";

import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";

import { cn } from "../../lib/cn";

import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";

import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

import type { ComponentProps } from "react";
import {
  formatAssistantUserMessageMarkdown,
  formatMessageTime,
  type MobileChatBubbleEntry,
} from "./assistantHubWorkspaceLogic";
import type {
  MobileAssistantConversationViewProps,
  useAssistantConversation,
} from "./use-assistant-conversation";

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
    handleRespondToApproval,
    activeUserInputDraftMap,
    activeUserInputAnswers,
    handleSelectUserInputOption,
    handleChangeUserInputCustomAnswer,
    handleSubmitUserInput,
    handleDismissUserInput,
    conversations,
    conversationCountBadge,
    openConversationSheet,
    switchToConversation,
    handleStartNewConversation,
    handleDeleteConversation,
    confirmDeleteAssistant,
    openMessageFileAttachment,
  } = conversation;
  const {
    scrollRef,
    handleScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleMomentumScrollEnd,
    handleContentSizeChange,
  } = conversation.scroll;
  const gt = useGT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const markdownStyles = useMarkdownPreviewStyles();
  const topHeaderInset = Math.max(insets.top, 8) + 4;

  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      <NativeStackScreenOptions
        optionsVersion={[props.chat.name, props.mode]}
        options={{ headerShown: false }}
      />
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      <View className="flex-1" style={{ paddingTop: topHeaderInset }}>
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Back to assistants")}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onBack();
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: depthTokens.surfacePill,
              borderWidth: 1,
              borderColor: depthTokens.pillEdge,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <SymbolView name="chevron.left" size={18} tintColor={depthTokens.t1} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Switch conversation")}
            onPress={() => {
              void Haptics.selectionAsync();
              openConversationSheet();
            }}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              paddingVertical: 4,
              borderRadius: 999,
              paddingLeft: 10,
              paddingRight: 13,
              backgroundColor: depthTokens.surfacePill,
              borderWidth: 1,
              borderColor: depthTokens.pillEdge,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <AssistantAvatarSvg
              preset={props.chat.preset}
              seed={props.chat.assistantThreadId}
              appearance={props.themeAppearance}
              eyeColor={depthTokens.avatarEye}
              size={26}
              hideStatusDot
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppText
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                style={{ fontSize: 14, lineHeight: 17, fontWeight: "600", color: depthTokens.t1 }}
              >
                {props.chat.name}
              </AppText>
              <AppText
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
                style={{ fontSize: 11.5, lineHeight: 14, color: depthTokens.t3, marginTop: 1 }}
              >
                {conversationCountBadge
                  ? gt("Main chat · {count} conversations", { count: conversationCountBadge })
                  : gt("Main chat")}
              </AppText>
            </View>
            <SymbolView name="chevron.down" size={12} tintColor={depthTokens.t3} />
          </Pressable>

          <Menu
            accessibilityRole="button"
            accessibilityLabel={gt("More actions")}
            actions={[
              {
                id: "conversations",
                title: gt("Switch conversation"),
                image: Platform.select({ ios: "bubble.left.and.bubble.right" }),
              },
              {
                id: "files",
                title: gt("Files & rules"),
                image: Platform.select({ ios: "doc.text" }),
              },
              {
                id: "settings",
                title: gt("Edit settings"),
                image: Platform.select({ ios: "pencil" }),
              },
              {
                id: "new",
                title: gt("New conversation"),
                image: Platform.select({ ios: "plus.bubble" }),
                attributes: operateDenied || startingConversation ? { disabled: true } : undefined,
              },
              {
                id: "delete",
                title: gt("Delete assistant"),
                image: Platform.select({ ios: "trash" }),
                attributes: {
                  destructive: true,
                  ...(operateDenied || deletingAssistant ? { disabled: true } : undefined),
                },
              },
            ]}
            onPressAction={({ nativeEvent }) => {
              void Haptics.selectionAsync();
              switch (nativeEvent.event) {
                case "conversations":
                  openConversationSheet();
                  return;
                case "files":
                  props.onOpenFullThread();
                  return;
                case "settings":
                  Keyboard.dismiss();
                  navigation.navigate("AssistantSettings", {
                    environmentId,
                    threadId: props.chat.assistantThreadId,
                  });
                  return;
                case "new":
                  void handleStartNewConversation();
                  return;
                case "delete":
                  confirmDeleteAssistant();
                  return;
              }
            }}
          >
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: depthTokens.surfacePill,
                borderWidth: 1,
                borderColor: depthTokens.pillEdge,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="ellipsis" size={16} tintColor={depthTokens.t1} />
            </View>
          </Menu>
        </View>

        {/* 手机-08: 顶部 3 键动作栏（资料与规矩 / 编辑设定 / 新开对话） */}
        <View
          style={{
            paddingHorizontal: 16,
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Files & rules")}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenFullThread();
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <View
              style={{
                minHeight: 32,
                paddingVertical: 5,
                borderRadius: 999,
                paddingHorizontal: 8,
                backgroundColor: depthTokens.surfaceSubtle,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
              }}
            >
              <SymbolView name="doc.text" size={13} tintColor={depthTokens.t1} />
              <AppText
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
                style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: depthTokens.t1 }}
              >
                {gt("Files & rules")}
              </AppText>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Edit settings")}
            onPress={() => {
              void Haptics.selectionAsync();
              Keyboard.dismiss();
              navigation.navigate("AssistantSettings", {
                environmentId,
                threadId: props.chat.assistantThreadId,
              });
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <View
              style={{
                minHeight: 32,
                paddingVertical: 5,
                borderRadius: 999,
                paddingHorizontal: 8,
                backgroundColor: depthTokens.surfaceSubtle,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
              }}
            >
              <SymbolView name="pencil" size={13} tintColor={depthTokens.t1} />
              <AppText
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
                style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: depthTokens.t1 }}
              >
                {gt("Edit settings")}
              </AppText>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("New conversation")}
            disabled={operateDenied || startingConversation}
            onPress={() => {
              void Haptics.selectionAsync();
              void handleStartNewConversation();
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              justifyContent: "center",
              opacity: operateDenied || startingConversation ? 0.45 : pressed ? 0.72 : 1,
            })}
          >
            <View
              style={{
                minHeight: 32,
                paddingVertical: 5,
                borderRadius: 999,
                paddingHorizontal: 8,
                backgroundColor: depthTokens.surfaceSubtle,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
              }}
            >
              <SymbolView name="plus" size={13} tintColor={depthTokens.t1} />
              <AppText
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
                style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: depthTokens.t1 }}
              >
                {gt("New conversation")}
              </AppText>
            </View>
          </Pressable>
        </View>

        <LegendList
          ref={scrollRef}
          renderScrollComponent={NativeScrollView}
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
          }}
          keyExtractor={(entry) => entry.id}
          getItemType={(entry) =>
            entry.type === "message" && entry.message.role === "user" ? "user" : "assistant"
          }
          estimatedItemSize={120}
          drawDistance={500}
          initialScrollAtEnd
          maintainScrollAtEnd
          maintainScrollAtEndThreshold={0.15}
          ItemSeparatorComponent={AssistantChatBubbleSeparator}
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
            paddingTop: 12,
            paddingBottom: 16,
          }}
          ListEmptyComponent={
            <Pressable
              accessible={false}
              onPress={() => {
                Keyboard.dismiss();
              }}
              style={{ flexGrow: 1 }}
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
              )}
            </Pressable>
          }
          renderItem={({ item: entry }) => {
            if (entry.type === "message" && entry.message.role === "user") {
              const presentedText = resolveUserMessagePresentation(entry.message).text;
              const userMarkdown =
                presentedText.trim().length > 0
                  ? formatAssistantUserMessageMarkdown(presentedText)
                  : "";
              const hasUserText = userMarkdown.trim().length > 0;
              return (
                <Pressable
                  accessible={false}
                  onPress={() => {
                    Keyboard.dismiss();
                  }}
                  className="items-end"
                >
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
                        className="px-3.5 py-2.5"
                        style={{
                          borderTopLeftRadius: 20,
                          borderTopRightRadius: 20,
                          borderBottomLeftRadius: 20,
                          borderBottomRightRadius: 6,
                          backgroundColor: depthTokens.isDark ? "#1E283A" : "#E6EDF6",
                        }}
                      >
                        <SelectableMarkdownText
                          markdown={userMarkdown}
                          textStyle={markdownStyles.userBubbleNativeTextStyle}
                          preserveSoftBreaks
                        />
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            }
            const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
            const hasBodyText = bodyText.trim().length > 0;
            const assistantAttachments = entry.type === "message" ? entry.message.attachments : [];
            const timeLabel = formatMessageTime(entry.createdAt, locale);
            return (
              <Pressable
                accessible={false}
                onPress={() => {
                  Keyboard.dismiss();
                }}
                style={{ gap: 8 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AssistantAvatarSvg
                    preset={props.chat.preset}
                    seed={props.chat.assistantThreadId}
                    appearance={props.themeAppearance}
                    eyeColor={depthTokens.avatarEye}
                    size={20}
                    hideStatusDot
                  />
                  <AppText
                    style={{
                      fontSize: 12.5,
                      lineHeight: 16,
                      fontWeight: "500",
                      color: depthTokens.t1,
                    }}
                  >
                    {props.chat.name}
                  </AppText>
                  {timeLabel ? (
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 12.5, lineHeight: 16, color: depthTokens.t3 },
                      ]}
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
                  <SelectableMarkdownText
                    markdown={bodyText}
                    textStyle={markdownStyles.nativeTextStyle}
                    preserveSoftBreaks
                  />
                ) : null}
              </Pressable>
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
                      void Haptics.selectionAsync();
                      props.onOpenFullThread(
                        subagentJumpBanner.environmentId,
                        subagentJumpBanner.threadId,
                      );
                    }}
                    style={({ pressed }) => ({
                      backgroundColor: depthTokens.sheet,
                      borderRadius: 18,
                      borderWidth: 1,
                      borderColor: depthTokens.line,
                      paddingHorizontal: 14,
                      paddingVertical: 11,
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
                          fontSize: 13.5,
                          lineHeight: 19,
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
            ) : null
          }
        />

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
        <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
        <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
      </View>
    </View>
  );
}
