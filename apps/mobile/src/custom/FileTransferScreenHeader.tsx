/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import * as Haptics from "expo-haptics";
import { View, ScrollView, StyleSheet, Pressable } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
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

      {/* Segmented three-tab switcher: 电脑文件 | 中转箱 | 已下载 (always available offline) */}
      <View
        className={cn(
          "flex-row",
          !tokens && "rounded-2xl border border-border-subtle bg-subtle p-1",
        )}
        style={
          tokens
            ? {
                marginHorizontal: 16,
                height: 36,
                padding: 3,
                borderRadius: 18,
                backgroundColor: tokens.seg,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "host-fs" }}
          onPress={() => {
            if (activeTab !== "host-fs") {
              void Haptics.selectionAsync();
              setActiveTab("host-fs");
              setFeedback(null);
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "host-fs" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "host-fs" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="internaldrive"
              size={13}
              tintColorClassName={
                activeTab === "host-fs" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold",
              !tokens &&
                (activeTab === "host-fs" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? {
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: activeTab === "host-fs" ? "600" : "500",
                    color: activeTab === "host-fs" ? tokens.t1 : tokens.t2,
                  }
                : undefined
            }
          >
            电脑文件
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "dropbox" }}
          onPress={() => {
            if (activeTab !== "dropbox") {
              void Haptics.selectionAsync();
              setActiveTab("dropbox");
              setFeedback(null);
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "dropbox" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "dropbox" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="arrow.left.arrow.right"
              size={13}
              tintColorClassName={
                activeTab === "dropbox" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold",
              !tokens &&
                (activeTab === "dropbox" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? {
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: activeTab === "dropbox" ? "600" : "500",
                    color: activeTab === "dropbox" ? tokens.t1 : tokens.t2,
                  }
                : undefined
            }
          >
            中转箱
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityLabel={
            downloadedFiles.length > 0 ? `已下载 ${downloadedFiles.length}` : "已下载"
          }
          accessibilityState={{ selected: activeTab === "downloads" }}
          onPress={() => {
            if (activeTab !== "downloads") {
              void Haptics.selectionAsync();
              setActiveTab("downloads");
              setFeedback(null);
              void refreshDownloadedFilesNow();
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "downloads" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "downloads" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="tray.and.arrow.down"
              size={13}
              tintColorClassName={
                activeTab === "downloads" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold tabular-nums",
              !tokens &&
                (activeTab === "downloads" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? [
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 14,
                      lineHeight: 18,
                      fontWeight: activeTab === "downloads" ? "600" : "500",
                      color: activeTab === "downloads" ? tokens.t1 : tokens.t2,
                    },
                  ]
                : undefined
            }
          >
            {downloadedFiles.length > 0 ? `已下载 ${downloadedFiles.length}` : "已下载"}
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
