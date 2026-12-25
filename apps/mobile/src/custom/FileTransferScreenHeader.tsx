import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";

import { View, ScrollView, Pressable, StyleSheet } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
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
  canUpload,
  handlePickDocuments,
  handlePickMedia,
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
    | "handleCancelActiveTransfer"
    | "handleRetryTransfer"
    | "handleClear"
    | "handleSendText"
    | "canUpload"
    | "handlePickDocuments"
    | "handlePickMedia"
  >) {
  const gt = useGT();
  const m = useMessages();
  const depthTokens = useGlimmerDepthTokens(props.appearance);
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
        testID="file-transfer-segment-control"
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          width: "100%",
          padding: 3,
          gap: 3,
          borderRadius: 13,
          borderCurve: "continuous",
          backgroundColor: depthTokens.seg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: depthTokens.hairline,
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
                minHeight: 40,
                flex: 1,
                paddingHorizontal: 6,
                paddingVertical: 6,
                borderRadius: 10,
                borderCurve: "continuous",
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.78 : 1,
                backgroundColor: active ? depthTokens.segOn : "transparent",
                ...(active && !depthTokens.isDark
                  ? {
                      shadowColor: depthTokens.cardShadow.shadowColor,
                      shadowOffset: { width: 0, height: 1 },
                      shadowOpacity: 0.06,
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
                    fontWeight: active ? "600" : "500",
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

      {isConnected ? computerSelector : null}

      {isConnected && activeTab !== "downloads" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            testID="file-transfer-primary-upload"
            accessibilityRole="button"
            accessibilityLabel={
              activeTab === "dropbox" ? gt("Upload to inbox") : gt("Upload to this folder")
            }
            disabled={!canUpload}
            accessibilityState={{ disabled: !canUpload }}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              void handlePickDocuments();
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: depthTokens.inv,
              paddingHorizontal: 14,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              opacity: !canUpload ? 0.42 : pressed ? 0.78 : 1,
            })}
          >
            <SymbolView name="square.and.arrow.up" size={15} tintColor={depthTokens.invInk} />
            <AppText
              numberOfLines={1}
              style={{ fontSize: 14, fontWeight: "600", color: depthTokens.invInk }}
            >
              {gt("Choose files")}
            </AppText>
          </Pressable>
          <Pressable
            testID="file-transfer-upload-photos"
            accessibilityRole="button"
            accessibilityLabel={gt("Choose photos")}
            disabled={!canUpload}
            accessibilityState={{ disabled: !canUpload }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              void handlePickMedia();
            }}
            style={({ pressed }) => ({
              minHeight: 44,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: depthTokens.surfaceCard,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: depthTokens.hairline,
              paddingHorizontal: 14,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              opacity: !canUpload ? 0.42 : pressed ? 0.74 : 1,
            })}
          >
            <SymbolView name="photo" size={15} tintColor={depthTokens.t1} />
            <AppText
              numberOfLines={1}
              style={{ fontSize: 14, fontWeight: "500", color: depthTokens.t1 }}
            >
              {gt("Choose photos")}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {activeTab === "dropbox" && isConnected ? (
        <>
          <View
            testID="file-transfer-paste-bar"
            style={{
              backgroundColor: depthTokens.surfaceCard,
              borderRadius: 16,
              borderCurve: "continuous",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: depthTokens.hairline,
              paddingVertical: 5,
              paddingLeft: 13,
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
                minHeight: 44,
                maxHeight: 104,
                fontSize: 15,
                lineHeight: 20,
                textAlignVertical: "top",
                color: depthTokens.t1,
                paddingVertical: 9,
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
                minHeight: 38,
                paddingHorizontal: 14,
                paddingVertical: 6,
                borderRadius: 11,
                borderCurve: "continuous",
                backgroundColor: canSendPaste ? depthTokens.inv : depthTokens.surfaceSubtle,
                alignItems: "center",
                justifyContent: "center",
                opacity: !canSendPaste ? 0.45 : pressed ? 0.78 : 1,
              })}
            >
              <AppText
                style={{
                  fontSize: 14,
                  fontWeight: "600",
                  color: canSendPaste ? depthTokens.invInk : depthTokens.t2,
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
              paddingHorizontal: 4,
            }}
          >
            <AppText style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: depthTokens.t3 }]}>
              {m(msg("Max {size} per file", { size: maxSizeCopy }))}
            </AppText>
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
                minHeight: 36,
                paddingHorizontal: 6,
                justifyContent: "center",
                opacity: clearing ? 0.45 : pressed ? 0.65 : 1,
              })}
            >
              <AppText style={{ fontSize: 12.5, fontWeight: "500", color: depthTokens.t2 }}>
                {m(msg("Clear expired"))}
              </AppText>
            </Pressable>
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
                borderCurve: "continuous",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: depthTokens.hairline,
                paddingHorizontal: 14,
                paddingVertical: 11,
                gap: 6,
              }}
            >
              <AppText
                textRole="body"
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{ color: depthTokens.t1 }}
              >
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
