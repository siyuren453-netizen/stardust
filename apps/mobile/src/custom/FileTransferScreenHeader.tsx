import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";

import { View, ScrollView, Pressable } from "react-native";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { formatFileTransferSize } from "./fileTransfer";
import { dismissFailedFileTransfer } from "./fileTransferManager";
import { ActiveTransferProgressCard } from "./FileTransferScreenOverlays";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function useFileTransferScreenHeaderContent({
  isConnected,
  props,
  activeTab,
  setActiveTab,
  setFeedback,
  items,
  textDraft,
  setTextDraft,
  sendingText,
  clearing,
  hostKey,
  isRainyWindow,
  surface,
  handleCancelActiveTransfer,
  handleRetryTransfer,
  handleClear,
  handleSendText,
  transferLifecycle,
  transferBusy,
  pickingUpload,
  maxFileBytes,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "isConnected"
  | "props"
  | "activeTab"
  | "setActiveTab"
  | "setFeedback"
  | "items"
  | "textDraft"
  | "setTextDraft"
  | "sendingText"
  | "clearing"
  | "hostKey"
  | "isRainyWindow"
  | "surface"
  | "transferLifecycle"
  | "transferBusy"
  | "pickingUpload"
  | "maxFileBytes"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    "handleCancelActiveTransfer" | "handleRetryTransfer" | "handleClear" | "handleSendText"
  >) {
  const gt = useGT();
  const m = useMessages();
  const { themeVariables } = useAppearancePreferences();
  const depthTokens = getGlimmerDepthTokens(props.appearance, themeVariables);
  const maxSizeCopy = formatFileTransferSize(maxFileBytes);
  const canSendPaste = isConnected && textDraft.trim().length > 0 && !sendingText;
  const computerSelector =
    props.environments &&
    props.environments.length > 0 &&
    (props.environments.length > 1 || !props.selectedEnvironmentId) &&
    props.onSelectEnvironment ? (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        {props.environments.map((env) => (
          <Chip
            key={env.environmentId}
            label={env.label}
            selected={env.environmentId === props.selectedEnvironmentId}
            onPress={() => props.onSelectEnvironment?.(env.environmentId)}
          />
        ))}
      </ScrollView>
    ) : null;

  const sharedTopHeader = (
    <View style={{ gap: 12, paddingBottom: 10 }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View
          testID="file-transfer-segment-control"
          accessibilityRole="tablist"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            maxWidth: "100%",
            padding: 3,
            gap: 3,
            borderRadius: 13,
            backgroundColor: depthTokens.surfaceSubtle,
          }}
        >
          {(
            [
              {
                id: "dropbox" as const,
                label: m(msg("Inbox {count}", { count: items.length })),
              },
              {
                id: "host-fs" as const,
                label: m(msg("Computer files")),
              },
              {
                id: "downloads" as const,
                label: gt("Downloads"),
              },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                testID={`file-transfer-tab-${tab.id}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setActiveTab(tab.id);
                  setFeedback(null);
                }}
                style={({ pressed }) => ({
                  minHeight: 34,
                  flexShrink: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.78 : 1,
                  backgroundColor: active
                    ? depthTokens.isDark
                      ? "#232C3B"
                      : depthTokens.surfaceCardSolid
                    : "transparent",
                  ...(active && !depthTokens.isDark
                    ? {
                        shadowColor: "#0F1724",
                        shadowOffset: { width: 0, height: 1 },
                        shadowOpacity: 0.08,
                        shadowRadius: 3,
                        elevation: 1,
                      }
                    : null),
                })}
              >
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 13,
                      textAlign: "center",
                      fontWeight: active ? "500" : "400",
                      color: active ? depthTokens.t1 : depthTokens.t2,
                    },
                  ]}
                >
                  {tab.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {activeTab === "dropbox" && isConnected ? (
          <Pressable
            testID="file-transfer-clear-expired"
            accessibilityRole="button"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            disabled={clearing}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              handleClear("expired");
            }}
            style={({ pressed }) => ({
              minHeight: 34,
              paddingHorizontal: 6,
              justifyContent: "center",
              opacity: clearing ? 0.45 : pressed ? 0.65 : 1,
            })}
          >
            <AppText maxFontSizeMultiplier={1.25} style={{ fontSize: 13, color: depthTokens.t2 }}>
              {m(msg("Clear expired"))}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {isConnected ? computerSelector : null}

      {activeTab === "dropbox" && isConnected ? (
        <>
          <View
            testID="file-transfer-paste-bar"
            style={{
              backgroundColor: depthTokens.surfaceCard,
              borderRadius: 16,
              paddingVertical: 5,
              paddingLeft: 12,
              paddingRight: 6,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <AppTextInput
              testID="file-transfer-paste-input"
              value={textDraft}
              onChangeText={setTextDraft}
              placeholder={m(msg("Type or paste text to sync with computer…"))}
              accessibilityLabel={m(msg("Type or paste text"))}
              multiline
              submitBehavior="newline"
              className="min-h-0 border-0 bg-transparent px-0 py-0"
              style={{
                flex: 1,
                minHeight: 34,
                maxHeight: 104,
                fontSize: 14,
                lineHeight: 18,
                textAlignVertical: "top",
                color: depthTokens.t1,
                paddingVertical: 8,
                borderWidth: 0,
                backgroundColor: "transparent",
              }}
            />
            <Pressable
              testID="file-transfer-paste-send"
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              disabled={!canSendPaste}
              accessibilityState={{ disabled: !canSendPaste, busy: sendingText }}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                void handleSendText();
              }}
              style={({ pressed }) => ({
                minHeight: 34,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 11,
                backgroundColor: canSendPaste ? depthTokens.accent : depthTokens.surfaceSubtle,
                alignItems: "center",
                justifyContent: "center",
                opacity: !canSendPaste ? 0.45 : pressed ? 0.78 : 1,
              })}
            >
              <AppText
                maxFontSizeMultiplier={1.25}
                style={{
                  fontSize: 13,
                  fontWeight: "500",
                  color: canSendPaste ? depthTokens.accentFg : depthTokens.t1,
                }}
              >
                {m(sendingText ? msg("Sending…") : msg("Send"))}
              </AppText>
            </Pressable>
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              columnGap: 8,
              rowGap: 3,
              paddingHorizontal: 2,
            }}
          >
            <AppText style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: depthTokens.t3 }]}>
              {m(msg("Recent files & snippets · {count}", { count: items.length }))}
            </AppText>
            <AppText style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: depthTokens.t3 }]}>
              {m(msg("Max {size} per file", { size: maxSizeCopy }))}
            </AppText>
          </View>
        </>
      ) : null}

      <ActiveTransferProgressCard
        hostKey={hostKey}
        isRainyWindow={isRainyWindow}
        appearance={props.appearance}
        surface={surface}
        onCancel={handleCancelActiveTransfer}
      />

      {transferLifecycle.failedTransfers.length > 0 ? (
        <View className="gap-2 pb-1">
          {transferLifecycle.failedTransfers.map((failure) => (
            <View
              key={failure.id}
              style={{
                backgroundColor: depthTokens.surfaceCard,
                borderRadius: 16,
                paddingHorizontal: 13,
                paddingVertical: 10,
                gap: 6,
              }}
            >
              <AppText textRole="body" numberOfLines={2} style={{ color: depthTokens.t1 }}>
                {failure.direction === "upload"
                  ? gt("Upload failed: {name}", { name: failure.fileName })
                  : gt("Download failed: {name}", { name: failure.fileName })}
              </AppText>
              <AppText textRole="caption" style={{ color: depthTokens.paceOverText }}>
                {failure.reason}
              </AppText>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  label={gt("Retry")}
                  size="compact"
                  disabled={!isConnected || transferBusy || pickingUpload}
                  onPress={() => handleRetryTransfer(failure.id)}
                />
                <Button
                  label={gt("Dismiss")}
                  tone="text"
                  size="compact"
                  disabled={transferBusy}
                  onPress={() => dismissFailedFileTransfer(hostKey, failure.id)}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );

  return { sharedTopHeader, computerSelector };
}
