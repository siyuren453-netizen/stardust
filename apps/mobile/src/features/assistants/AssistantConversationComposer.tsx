import { useGT } from "gt-react-native";

import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";

import * as Haptics from "expo-haptics";

import { Keyboard, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";

import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ComposerEditor } from "../../components/ComposerEditor";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";

import { cn } from "../../lib/cn";

import { setComposerDraftText } from "../../state/use-composer-drafts";
import { selectThreadModelOptions } from "../../state/thread-model-selection";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { ComposerCommandPopover } from "../threads/ComposerCommandPopover";
import { ContextUsagePill } from "../../custom/ContextUsagePill";
import { deriveMobileContextLiquidState } from "../../custom/contextLiquid";
import { ComposerModelControl } from "../../components/ComposerModelControl";

import type { ComponentProps } from "react";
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
  const navigation = useNavigation();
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
    capabilities,
    currentModelSelection,
    currentModelOption,
    reportedModelSelection,
    selectedProviderStatus,
    codexQuotaPool,
    onOpenModelSettings,
  } = conversation;
  return (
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
              tintColor={effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2}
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
              tintColor={effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2}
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
            onRemove={handleRemoveAttachment}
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
          "rounded-3xl border px-3 py-1.5",
          !props.inputStyle && "border-input-border bg-input",
        )}
        style={props.inputStyle}
      >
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
              : gt("Tell {name} what to do next…", { name: props.chat.name })
          }
          {...autoGrowEditor.editorProps}
          textStyle={{
            ...bodyText,
            color: themeVariables["--color-foreground"],
          }}
          style={{ height: autoGrowEditor.height }}
        />
        <View className="h-[44px] flex-row items-center gap-1.5">
          <ComposerAttachmentButton
            disabled={sending || operateDenied}
            supportsFiles={capabilities?.fileAttachments !== undefined}
            remainingSlots={Math.max(
              0,
              PROVIDER_SEND_TURN_MAX_ATTACHMENTS - draft.attachments.length,
            )}
            onPickMedia={attachmentActions.onPickDraftMedia}
            onPickVideos={attachmentActions.onPickDraftVideos}
            onAttachRecentPhotos={attachmentActions.onAttachRecentPhotos}
            onTakePhoto={attachmentActions.onTakeDraftPhoto}
            onPickFiles={attachmentActions.onPickDraftFiles}
          />
          <View className="min-w-0 flex-1 flex-row items-center">
            <View className="min-w-0 flex-1 flex-row items-center">
              <ComposerModelControl
                modelOption={currentModelOption}
                selection={currentModelSelection}
                provider={selectedProviderStatus?.driver}
                reportedSelection={reportedModelSelection}
                prompt={draft.text}
                surfaceColor={themeVariables["--color-composer-panel"]}
                codexQuotaPool={codexQuotaPool}
                disabled={operateDenied || sending}
                iconOnly={false}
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
            </View>
          </View>
          <ContextUsagePill
            inlineComposer
            state={deriveMobileContextLiquidState(conversation.projection)}
            appearance={depthTokens.isDark ? "dark" : "light"}
            canCompact={conversation.canCompact}
            onCompact={conversation.compactContext}
          />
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
                  tintColorClassName={hasDraft ? "accent-primary-foreground" : "accent-icon-muted"}
                />
              )}
            </Pressable>
          ) : null}
        </View>
      </View>
    </Animated.View>
  );
}
