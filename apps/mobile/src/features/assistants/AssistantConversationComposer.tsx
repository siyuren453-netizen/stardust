import { useGT, useMessages } from "gt-react-native";

import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";

import * as Haptics from "expo-haptics";

import { useRef, useState, type ComponentProps } from "react";
import { Keyboard, Linking, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";

import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ComposerEditor } from "../../components/ComposerEditor";
import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { ComposerActionButton, ComposerToolbarRow } from "../../components/ComposerToolbar";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";

import { cn } from "../../lib/cn";

import {
  countComposerDraftAttachmentsAfterSelection,
  getComposerDraftSnapshot,
  setComposerDraftText,
  useComposerDraftResetGeneration,
} from "../../state/use-composer-drafts";
import { selectThreadModel, selectThreadModelOptions } from "../../state/thread-model-selection";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { ComposerCommandPopover } from "../threads/ComposerCommandPopover";
import { useSubmitAfterNativeImages } from "../threads/useSubmitAfterNativeImages";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { ContextUsagePill } from "../../custom/ContextUsagePill";
import { deriveMobileContextLiquidState } from "../../custom/contextLiquid";
import { ComposerModelControl } from "../../components/ComposerModelControl";

import type { AssistantFollowUpMode } from "./assistantHubWorkspaceLogic";
import type {
  MobileAssistantConversationViewProps,
  useAssistantConversation,
} from "./use-assistant-conversation";

import { useNavigation } from "@react-navigation/native";

export function AssistantConversationComposer({
  view: props,
  conversation,
  style: composerContainerStyle,
}: {
  readonly view: MobileAssistantConversationViewProps;
  readonly conversation: ReturnType<typeof useAssistantConversation>;
  readonly style: ComponentProps<typeof Animated.View>["style"];
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { borderRadius, controlSize, paddingVertical } = useComposerChrome();
  const {
    threadId,
    handleRemoveAttachment,
    themeVariables,
    depthTokens,
    environmentId,
    operateDenied,
    editorRef,
    bodyText,
    autoGrowEditor,
    sending,
    setPreviewFile,
    setPreviewVideo,
    attachmentActions,
    setFollowUpMode,
    queuedRunCount,
    runtimeActive,
    activeRunId,
    canSteerActiveTurn,
    effectiveFollowUpMode,
    hasDraft,
    composerMenu,
    showSlashCommandPopover,
    handleSend,
    handleStop,
    draftKey,
    draft,
    stripAttachments,
    attachmentBlockReason,
    capabilities,
    currentModelSelection,
    currentModelOption,
    reportedModelSelection,
    selectedProviderStatus,
    codexQuotaPool,
    onOpenModelSettings,
  } = conversation;
  const readResetGeneration = useComposerDraftResetGeneration(draftKey);
  const pendingPastedTextAttachmentCountRef = useRef(0);
  const [pendingNativeImageCount, setPendingNativeImageCount] = useState(0);
  const [pendingPastedTextAttachmentCount, setPendingPastedTextAttachmentCount] = useState(0);
  const voiceInput = useVoiceInputController({
    ownerKey: draftKey,
    label: props.chat.name || gt("Assistant"),
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection: composerMenu.selection,
    disabled: operateDenied,
    onChangeDraftMessage: (text) => setComposerDraftText(draftKey, text),
    onChangeSelection: composerMenu.onSelectionChange,
  });
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isSubmissionLocked = sending || operateDenied || voiceInput.blocksSubmission;
  const effectiveSendBlockedReason =
    (pendingPastedTextAttachmentCount > 0 ? gt("Attaching pasted text") : null) ??
    attachmentBlockReason;
  const canSend = !isSubmissionLocked && hasDraft && effectiveSendBlockedReason === null;

  const submitMessage = async (overrideMode?: AssistantFollowUpMode) => {
    if (isSubmissionLocked || effectiveSendBlockedReason !== null) return;
    if (nativeImageSubmit.deferSend(overrideMode)) return;
    if (pendingPastedTextAttachmentCountRef.current > 0) return;
    await handleSend(overrideMode);
  };

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey,
    readResetGeneration,
    blocked: isSubmissionLocked || effectiveSendBlockedReason !== null,
    onPasteImages: attachmentActions.onNativePasteImages,
    onSubmit: (overrideMode) =>
      void submitMessage(
        overrideMode === "steer" || overrideMode === "queue" ? overrideMode : undefined,
      ),
  });

  const submitTitle = runtimeActive
    ? effectiveFollowUpMode === "steer"
      ? gt("Steer")
      : gt("Queue message")
    : gt("Send message");
  const alternateFollowUpMode: AssistantFollowUpMode =
    effectiveFollowUpMode === "steer" ? "queue" : "steer";
  const alternateSubmitTitle = runtimeActive
    ? alternateFollowUpMode === "steer"
      ? gt("Steer")
      : gt("Queue message")
    : submitTitle;

  const sendActionButton = (
    <ComposerActionButton
      size={controlSize}
      accessibilityLabel={effectiveSendBlockedReason ?? submitTitle}
      disabled={!canSend}
      variant="primary"
      onPress={() => void submitMessage()}
      icon={
        runtimeActive
          ? effectiveFollowUpMode === "steer"
            ? "arrow.turn.left.up"
            : "list.number"
          : "arrow.up"
      }
    />
  );

  return (
    <Animated.View className="px-4 pt-2" style={composerContainerStyle}>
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
          className="mb-2 flex-row items-center justify-between rounded-2xl border border-border-subtle/70 bg-card px-3 py-1.5 active:opacity-75"
          style={props.cardStyle}
        >
          <View className="flex-row items-center gap-2">
            <SymbolView name="list.number" size={12} tintColorClassName="accent-icon-muted" />
            <AppText textRole="label" className="text-foreground-secondary">
              {gt("Queued · {count} messages waiting", { count: queuedRunCount })}
            </AppText>
          </View>
          <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {runtimeActive && hasDraft ? (
        <View className="mb-2 flex-row items-center gap-2 px-1">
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
              tintColor={effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2}
            />
            <AppText
              textRole="label"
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
              tintColor={effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2}
            />
            <AppText
              textRole="label"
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
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <View className="mb-2">
          <ComposerAttachmentStrip
            environmentId={environmentId}
            attachments={stripAttachments}
            pendingImageCount={pendingNativeImageCount}
            onRemove={isSubmissionLocked ? () => undefined : handleRemoveAttachment}
            onPressPreview={isSubmissionLocked ? undefined : setPreviewFile}
            onPressVideo={
              isSubmissionLocked
                ? undefined
                : (attachment, sourceIdentifier) =>
                    setPreviewVideo({ type: "local", attachment, sourceIdentifier })
            }
            onPressDocument={
              isSubmissionLocked
                ? undefined
                : (attachment) =>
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
      <ComposerSurface
        animateLayout={false}
        style={{
          ...props.inputStyle,
          paddingVertical,
          borderRadius,
          borderCurve: "continuous",
          overflow: "hidden",
        }}
      >
        <ComposerDictationError
          error={voiceInput.state.phase === "error" ? voiceInput.state.error : null}
          onDismiss={voiceInput.cancel}
        />
        {effectiveSendBlockedReason !== null ? (
          <View className="flex-row items-center gap-1.5 px-4 py-1.5">
            <SymbolView
              name="exclamationmark.triangle"
              size={13}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
            <AppText
              accessibilityRole="alert"
              className="min-w-0 flex-1 text-xs text-warning-foreground"
            >
              {effectiveSendBlockedReason}
            </AppText>
          </View>
        ) : null}
        <View>
          <ComposerDictationDraftContent compact hidden={isVoiceInputPresented}>
            <View className="px-4">
              <ComposerEditor
                ref={editorRef}
                draftKey={draftKey}
                environmentId={environmentId}
                multiline
                readOnly={isSubmissionLocked}
                value={draft.text}
                skills={composerMenu.skills}
                selection={composerMenu.selection}
                onChangeText={(text) => {
                  if (!isSubmissionLocked) setComposerDraftText(draftKey, text);
                }}
                onSelectionChange={composerMenu.onSelectionChange}
                onPasteImages={(uris) => {
                  if (isSubmissionLocked) return;
                  setPendingNativeImageCount((count) => count + uris.length);
                  void nativeImageSubmit.pasteImages(uris).finally(() => {
                    setPendingNativeImageCount((count) => Math.max(0, count - uris.length));
                  });
                }}
                onPasteImagesPending={(delta) =>
                  setPendingNativeImageCount((count) => Math.max(0, count + delta))
                }
                onPasteText={(paste) => {
                  if (isSubmissionLocked) return;
                  const insertPaste = () => {
                    const insertion = replaceTextSelection({
                      value: paste.value,
                      selection: paste.selection,
                      text: paste.text,
                    });
                    const selection = { start: insertion.cursor, end: insertion.cursor };
                    setComposerDraftText(draftKey, insertion.value);
                    composerMenu.onSelectionChange(selection);
                  };
                  const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
                  const maxBytes =
                    advertisedMax === undefined
                      ? null
                      : clampFileAttachmentUploadBytes(advertisedMax);
                  const wouldExceedInputLimit =
                    paste.value.length -
                      Math.max(0, paste.selection.end - paste.selection.start) +
                      paste.text.length >
                    PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                  const canAttach =
                    maxBytes !== null &&
                    countComposerDraftAttachmentsAfterSelection(draftKey, {
                      text: paste.value,
                      ...paste.selection,
                    }) < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
                    new TextEncoder().encode(paste.text).byteLength <= maxBytes;
                  if (
                    pastedTextDisposition({
                      text: paste.text,
                      wouldExceedInputLimit,
                      canAttach: true,
                    }) === "attachment"
                  ) {
                    if (canAttach) {
                      pendingPastedTextAttachmentCountRef.current += 1;
                      setPendingPastedTextAttachmentCount(
                        pendingPastedTextAttachmentCountRef.current,
                      );
                      const finishAttachment = () => {
                        pendingPastedTextAttachmentCountRef.current = Math.max(
                          0,
                          pendingPastedTextAttachmentCountRef.current - 1,
                        );
                        setPendingPastedTextAttachmentCount(
                          pendingPastedTextAttachmentCountRef.current,
                        );
                      };
                      void attachmentActions
                        .onNativePasteText(paste)
                        .then(finishAttachment, finishAttachment);
                    } else if (!wouldExceedInputLimit) {
                      insertPaste();
                    } else {
                      Dialog.alert(
                        gt("Pasted text is too large for this message"),
                        gt("Remove some text or an attachment, then paste again."),
                      );
                    }
                    return;
                  }
                  insertPaste();
                }}
                onSubmit={(alternate) =>
                  void submitMessage(alternate && runtimeActive ? alternateFollowUpMode : undefined)
                }
                submitTitle={submitTitle}
                alternateSubmitTitle={alternateSubmitTitle}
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
                    : gt("Continue with the next task…")
                }
                {...autoGrowEditor.editorProps}
                textStyle={{
                  ...bodyText,
                  color: themeVariables["--color-foreground"],
                }}
                style={{ height: autoGrowEditor.height }}
              />
            </View>
            <View className="min-h-[44px] flex-row items-center px-1">
              <ComposerAttachmentButton
                size={controlSize}
                disabled={isSubmissionLocked}
                supportsFiles={capabilities?.fileAttachments !== undefined}
                remainingSlots={Math.max(
                  0,
                  PROVIDER_SEND_TURN_MAX_ATTACHMENTS - draft.attachments.length,
                )}
                dictation={
                  voiceInput.isAvailable
                    ? voiceInput.state.phase === "error" &&
                      voiceInput.state.errorAction === "settings"
                      ? {
                          label: gt("Open microphone settings"),
                          start: () => {
                            voiceInput.cancel();
                            void Linking.openSettings();
                          },
                        }
                      : { label: gt("Start dictation"), start: voiceInput.start }
                    : undefined
                }
                onPickMedia={attachmentActions.onPickDraftMedia}
                onPickVideos={attachmentActions.onPickDraftVideos}
                onAttachRecentPhotos={attachmentActions.onAttachRecentPhotos}
                onTakePhoto={attachmentActions.onTakeDraftPhoto}
                onPickFiles={attachmentActions.onPickDraftFiles}
              />
              <ComposerModelControl
                size={controlSize}
                environmentId={environmentId}
                modelOptions={conversation.modelOptions}
                serverConfig={conversation.serverConfig}
                onSelectModel={(option) =>
                  selectThreadModel({ environmentId, threadId, draftKey }, option.selection)
                }
                modelOption={currentModelOption}
                selection={currentModelSelection}
                provider={selectedProviderStatus?.driver}
                reportedSelection={reportedModelSelection}
                prompt={draft.text}
                codexQuotaPool={codexQuotaPool}
                disabled={isSubmissionLocked}
                compact
                onPromptChange={(text) => setComposerDraftText(draftKey, text)}
                onUpdateOptionSelections={(options) => {
                  if (!currentModelSelection) return;
                  selectThreadModelOptions(
                    { environmentId, threadId, draftKey },
                    currentModelSelection,
                    options,
                    currentModelOption?.providerDriver,
                  );
                }}
                onPress={onOpenModelSettings}
              />
              <ContextUsagePill
                inlineComposer
                onlyWhenHigh
                state={deriveMobileContextLiquidState(conversation.projection)}
                appearance={depthTokens.isDark ? "dark" : "light"}
                canCompact={conversation.canCompact}
                onCompact={conversation.compactContext}
              />
              {!isVoiceInputPresented &&
              voiceInput.isAvailable &&
              draft.text.trim().length === 0 ? (
                <ComposerDictationStartAction
                  size={controlSize}
                  state={voiceInput.state}
                  isAvailable={voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={voiceInput.start}
                  onCancel={voiceInput.cancel}
                />
              ) : null}
              {runtimeActive && activeRunId ? (
                <ComposerActionButton
                  size={controlSize}
                  accessibilityLabel={gt("Stop reply")}
                  icon="stop.fill"
                  variant="primary"
                  onPress={() => void handleStop()}
                />
              ) : null}
              {sending ? (
                <View
                  className="size-11 items-center justify-center"
                  accessibilityState={{ busy: true }}
                >
                  <AppActivityIndicator colorClassName="accent-primary" />
                </View>
              ) : !runtimeActive || !activeRunId || hasDraft ? (
                sendActionButton
              ) : null}
            </View>
          </ComposerDictationDraftContent>
        </View>
        <Animated.View
          accessibilityElementsHidden={!isVoiceInputPresented}
          collapsable={false}
          importantForAccessibility={isVoiceInputPresented ? "auto" : "no-hide-descendants"}
          pointerEvents={isVoiceInputPresented ? "auto" : "none"}
          style={{ position: "absolute", bottom: paddingVertical, left: 0, right: 0 }}
        >
          <ComposerDictationToolbar
            showsDictation={isVoiceInputPresented}
            visible={isVoiceInputPresented}
          >
            <ComposerToolbarRow
              paddingBottom={0}
              paddingHorizontal={0}
              paddingTop={0}
              style={{ gap: 0 }}
            >
              <ComposerDictationCancelAction
                size={controlSize}
                presentation={voicePresentation}
                onCancel={voiceInput.cancel}
              />
              <ComposerDictationStatus
                audioLevels={voiceInput.audioLevels}
                elapsedSeconds={voiceInput.elapsedSeconds}
                phase={voiceInput.state.phase}
                presentation={voicePresentation}
              />
              <View className="shrink-0 flex-row items-center">
                <ComposerDictationPrimaryAction
                  size={controlSize}
                  state={voiceInput.state}
                  presentation={voicePresentation}
                  isAvailable={voiceInput.isAvailable}
                  disabled={operateDenied || sending}
                  onStart={voiceInput.start}
                  onConfirm={voiceInput.stop}
                  onCancel={voiceInput.cancel}
                />
                {voicePresentation.showsSend ? sendActionButton : null}
              </View>
            </ComposerToolbarRow>
          </ComposerDictationToolbar>
        </Animated.View>
      </ComposerSurface>
    </Animated.View>
  );
}
