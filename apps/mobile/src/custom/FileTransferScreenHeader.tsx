import { Menu } from "../components/ui/Menu";
import { SymbolView } from "../components/ui/AppSymbol";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";

import { View, ScrollView, Pressable } from "react-native";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { formatFileTransferSize } from "./fileTransfer";
import { retryFailedFileTransfer, dismissFailedFileTransfer } from "./fileTransferManager";
import { ActiveTransferProgressCard } from "./FileTransferScreenOverlays";
import { buildFileTransferStatusHeader } from "./fileTransferScreenPresentation";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function fileTransferScreenHeaderContent({
  tokens,
  onText,
  handleTakePhoto,
  handlePickMedia,
  handlePickDocuments,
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
  maxFileBytes,
  retentionDays,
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
  | "maxFileBytes"
  | "retentionDays"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    | "handlePickDocuments"
    | "handlePickMedia"
    | "handleTakePhoto"
    | "tokens"
    | "refreshDownloadedFilesNow"
    | "handleCancelActiveTransfer"
  > & { onText: () => void }) {
  const statusHeader = buildFileTransferStatusHeader({
    environmentLabel: props.environmentLabel,
    isConnected,
    activeTab,
    onlineLabel: m(msg("Online")),
    offlineLabel: m(msg("Offline")),
    maxSizeLabel: m(msg("Max {size}", { size: formatFileTransferSize(maxFileBytes) })),
    retentionLabel: m(msg("Kept {days}d", { days: retentionDays })),
    liveSyncLabel: m(msg("Live syncing")),
  });

  const sharedTopHeader = (
    <View className="gap-3">
      <View className="min-h-11 flex-row items-center gap-2">
        <AppText
          accessibilityRole="header"
          className="flex-1 font-t3-bold text-[30px] text-foreground"
        >
          {m(msg("Transfer", { $context: "mobile file transfer page title" }))}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={m(msg("Send text"))}
          disabled={!isConnected}
          onPress={onText}
          className="size-11 items-center justify-center rounded-full bg-subtle-strong active:opacity-75 disabled:opacity-50"
        >
          <SymbolView name="doc.on.doc" size={17} tintColorClassName="accent-icon" />
        </Pressable>
        <Menu
          actions={[
            { id: "files", title: m(msg("Choose files")) },
            { id: "photos", title: m(msg("Choose photos")) },
            { id: "camera", title: m(msg("Take a photo")) },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (!isConnected || transferBusy) return;
            if (nativeEvent.event === "files") void handlePickDocuments();
            if (nativeEvent.event === "photos") void handlePickMedia();
            if (nativeEvent.event === "camera") void handleTakePhoto();
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(msg("Upload"))}
            disabled={!isConnected || transferBusy}
            className="size-11 items-center justify-center rounded-full bg-primary active:opacity-80 disabled:opacity-50"
          >
            <SymbolView
              name="square.and.arrow.up"
              size={17}
              tintColorClassName="accent-primary-foreground"
            />
          </Pressable>
        </Menu>
      </View>
      <View className="gap-1">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <SymbolView
              name={isConnected ? "checkmark.circle.fill" : "wifi.slash"}
              size={12}
              tintColorClassName={
                isConnected ? "accent-adaptive-emerald-600-400" : "accent-icon-muted"
              }
            />
            <AppText numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-secondary">
              {statusHeader.connectionLine}
            </AppText>
          </View>
          {statusHeader.liveSyncBadge ? (
            <AppText className="shrink-0 font-t3-medium text-xs text-adaptive-emerald-600-400">
              {statusHeader.liveSyncBadge}
            </AppText>
          ) : null}
        </View>
        <AppText className="text-xs text-foreground-muted">{statusHeader.policyLine}</AppText>
      </View>
      {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={
            tokens ? { flexDirection: "row", alignItems: "center", gap: 8 } : undefined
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

      <View className="gap-1">
        <View
          accessibilityRole="tablist"
          className="flex-row rounded-[10px] bg-subtle-strong p-[3px]"
        >
          {(["dropbox", "host-fs"] as const).map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === tab }}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => {
                setActiveTab(tab);
                setFeedback(null);
              }}
              className={`min-h-9 flex-1 items-center justify-center rounded-[7px] ${activeTab === tab ? "bg-card" : ""}`}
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
          hitSlop={4}
          onPress={() => {
            setActiveTab("downloads");
            setFeedback(null);
            void refreshDownloadedFilesNow();
          }}
          className="min-h-10 justify-center self-end px-2.5 active:opacity-70"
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
        <View className="gap-2 pb-3">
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
