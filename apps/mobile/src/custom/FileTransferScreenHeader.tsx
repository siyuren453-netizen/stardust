import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { View, ScrollView, Pressable } from "react-native";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { retryFailedFileTransfer, dismissFailedFileTransfer } from "./fileTransferManager";
import { ActiveTransferProgressCard } from "./FileTransferScreenOverlays";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function fileTransferScreenHeaderContent({
  tokens,
  isConnected,
  props,
  activeTab,
  setActiveTab,
  setFeedback,
  downloadedFiles,
  refreshDownloadedFilesNow,
  hostKey,
  isRainyWindow,
  surface,
  handleCancelActiveTransfer,
  transferLifecycle,
  gt,
  transferBusy,
  connection,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "isConnected"
  | "props"
  | "activeTab"
  | "setActiveTab"
  | "setFeedback"
  | "downloadedFiles"
  | "hostKey"
  | "isRainyWindow"
  | "surface"
  | "transferLifecycle"
  | "gt"
  | "transferBusy"
  | "connection"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    "tokens" | "refreshDownloadedFilesNow" | "handleCancelActiveTransfer"
  >) {
  const sharedTopHeader = (
    <View style={{ gap: tokens ? 12 : 12 }}>
      {tokens ? (
        <View style={{ paddingHorizontal: 20 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            {isConnected ? (
              <GlimmerLampDot appearance={props.appearance} size="sm" />
            ) : (
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: tokens.t3,
                }}
              />
            )}
            <AppText numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, color: tokens.t2 }}>
              {isConnected
                ? props.environmentLabel
                  ? `${props.environmentLabel} · 已连接`
                  : "电脑在线"
                : "未连接环境 · 可离线查看已下载"}
            </AppText>
          </View>
        </View>
      ) : null}

      {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={
            tokens
              ? { paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 8 }
              : undefined
          }
          contentContainerClassName={tokens ? undefined : "flex-row items-center gap-2 py-0.5"}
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
      ) : null}

      <View className="gap-1 px-1">
        <View
          accessibilityRole="tablist"
          className="flex-row rounded-[10px] bg-subtle-strong p-[3px]"
        >
          {(["dropbox", "host-fs"] as const).map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === tab }}
              onPress={() => {
                setActiveTab(tab);
                setFeedback(null);
              }}
              className={`h-8 flex-1 items-center justify-center rounded-[7px] ${activeTab === tab ? "bg-card" : ""}`}
            >
              <AppText
                className={
                  activeTab === tab
                    ? "font-t3-semibold text-sm text-foreground"
                    : "text-sm text-foreground-muted"
                }
              >
                {tab === "dropbox" ? m(msg("Transfer inbox")) : m(msg("Computer files"))}
              </AppText>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setActiveTab("downloads");
            setFeedback(null);
            void refreshDownloadedFilesNow();
          }}
          className="self-end px-2 py-1.5"
        >
          <AppText className="text-xs text-primary-text">
            {m(msg("Downloads"))} · {downloadedFiles.length}
          </AppText>
        </Pressable>
      </View>
      {/* Isolated active transfer progress card: subscribes to throttled progress without re-rendering FileTransferScreen */}
      <ActiveTransferProgressCard
        hostKey={hostKey}
        isRainyWindow={isRainyWindow}
        appearance={props.appearance}
        surface={surface}
        onCancel={handleCancelActiveTransfer}
      />
      {transferLifecycle.failedTransfers.length > 0 ? (
        <View className="mx-4 gap-2 pb-3">
          {transferLifecycle.failedTransfers.map((failure) => (
            <View
              key={failure.id}
              className="gap-1 rounded-xl border border-border-subtle bg-card px-3 py-2"
            >
              <AppText textRole="body" numberOfLines={1}>
                {failure.direction === "upload"
                  ? gt("Upload failed: {name}", { name: failure.fileName })
                  : gt("Download failed: {name}", { name: failure.fileName })}
              </AppText>
              <AppText textRole="caption" className="text-danger-foreground" numberOfLines={2}>
                {failure.reason}
              </AppText>
              <View className="flex-row gap-2">
                <Button
                  label={gt("Retry")}
                  size="compact"
                  disabled={!isConnected || transferBusy}
                  onPress={() => retryFailedFileTransfer(hostKey, failure.id, connection)}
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

  return { sharedTopHeader };
}
