import { useState } from "react";
import { Sheet } from "../components/ui/Sheet";
import { AppTextInput } from "../components/ui/AppText";
import { useGT } from "gt-react-native";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { View, StyleSheet, Pressable } from "react-native";
import { AppBar } from "../components/ui/AppBar";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { cn } from "../lib/cn";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import { clearFileTransferNotice } from "./fileTransferManager";
import {
  TransferListPaginationFooter,
  DownloadedImagePreviewModal,
  TextContentPreviewModal,
} from "./FileTransferScreenOverlays";
import { DownloadedFileCard } from "./FileTransferDownloadedCard";
import { HostFsEntryRow } from "./FileTransferHostRow";
import { TransferItemCard } from "./FileTransferItemCard";
import { type FileTransferScreenProps } from "./fileTransferScreenPresentation";
import { useFileTransferScreenData } from "./useFileTransferScreenData";
import { createFileTransferScreenActions } from "./createFileTransferScreenActions";
import { fileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
import { fileTransferDownloadsSectionContent } from "./FileTransferDownloadsSection";
import { fileTransferHostSectionContent } from "./FileTransferHostSection";
import { fileTransferDropboxSectionContent } from "./FileTransferDropboxSection";

export { FILE_TRANSFER_LIST_PAGE_SIZE } from "./fileTransferScreenPresentation";
export type {
  FileTransferEnvironmentOption,
  FileTransferScreenProps,
} from "./fileTransferScreenPresentation";

export function FileTransferScreen(props: FileTransferScreenProps) {
  const gt = useGT();
  const [textOpen, setTextOpen] = useState(false);
  const data = useFileTransferScreenData(props);
  const actions = createFileTransferScreenActions(data);
  const { sharedTopHeader } = fileTransferScreenHeaderContent({
    ...data,
    ...actions,
    onText: () => setTextOpen(true),
  });
  const content = { ...data, ...actions, sharedTopHeader };
  const { downloadsHeaderElement, downloadsEmptyElement } =
    fileTransferDownloadsSectionContent(content);
  const { hostFsHeaderElement, hostFsEmptyElement } = fileTransferHostSectionContent(content);
  const { dropboxHeaderElement, dropboxEmptyElement } = fileTransferDropboxSectionContent(content);
  const {
    hostKey,
    setFeedback,
    connection,
    connectionKey,
    currentHost,
    activeTab,
    transferBusy,
    isConnected,
    loadingTextId,
    setPreviewTextItem,
    deletingId,
    clearing,
    openingDownloadId,
    deletingDownloadId,
    setPreviewImage,
    downloadedFiles,
    items,
    workspace,
    insets,
    isRainyWindow,
    manualRefreshing,
    surface,
    setActiveTab,
    downloadsLoading,
    downloadsLoaded,
    initialLoading,
    nowMs,
    copiedId,
    displayFeedback,
    previewImage,
    previewTextItem,
  } = data;
  const {
    tokens,
    refreshDownloadedFilesNow,
    filteredDownloadedFiles,
    hostRootsLoading,
    navigateHostDirectory,
    hostTotalCount,
    visibleHostEntries,
    activeDownloadHostPath,
    activeDownloadItemId,
    visibleDropboxItems,
    downloadsActionBusy,
    visibleDownloadedFiles,
    canRefreshCurrentTab,
    refreshNow,
    handleClear,
    iosBottomContentInset,
    listRefreshControl,
    listContentContainerStyle,
    downloadsHasMore,
    loadMoreDownloadedFiles,
    handleOpenDownloadedFile,
    handleShareDownloadedFile,
    handleDeleteDownloadedFile,
    hostHasMore,
    hostLoadingMore,
    loadMoreHostFsEntries,
    handleDownloadHostFileAndShare,
    dropboxHasMore,
    loadMoreDropboxItems,
    handleCopyText,
    handlePreviewText,
    handleDownloadAndShare,
    handleDeleteItem,
    handleCopyPreviewText,
  } = actions;

  const hostListExtraData = {
    activeDownloadHostPath,
    transferBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleHostEntries.length,
  };

  const dropboxListExtraData = {
    connectionKey,
    copiedId,
    loadingTextId,
    activeDownloadItemId,
    deletingId,
    transferBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleDropboxItems.length,
  };

  const downloadsListExtraData = {
    openingDownloadId,
    deletingDownloadId,
    downloadsActionBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleDownloadedFiles.length,
  };

  const groupOf = (item: (typeof visibleDropboxItems)[number]) =>
    item.kind === "text" ? 2 : /\.(apk|ipa|exe|msi|dmg)$/i.test(item.name) ? 0 : 1;
  const groupedItems = [...visibleDropboxItems].sort(
    (a, b) => groupOf(a) - groupOf(b) || b.createdAt.localeCompare(a.createdAt),
  );
  const groupNames = [gt("Latest installers"), gt("Files and images"), gt("Clipboard text")];
  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={props.appearance} /> : null}

      <AppBar
        title=""
        onBack={props.onBack}
        hideBottomBorder
        menus={
          canRefreshCurrentTab || (isConnected && activeTab === "dropbox")
            ? [
                {
                  title: "更多操作",
                  icon: "ellipsis.circle",
                  items: [
                    ...(canRefreshCurrentTab
                      ? [
                          {
                            id: "refresh-list",
                            title:
                              activeTab === "downloads"
                                ? "刷新已下载列表"
                                : activeTab === "host-fs"
                                  ? "刷新当前目录"
                                  : "刷新互传列表",
                            icon: "arrow.clockwise" as const,
                            disabled:
                              manualRefreshing || (activeTab === "downloads" && downloadsLoading),
                            onPress: () => void refreshNow(),
                          },
                        ]
                      : []),
                    ...(isConnected && activeTab === "dropbox"
                      ? [
                          {
                            id: "clear-expired",
                            title: "清理过期记录",
                            icon: "clock" as const,
                            disabled: clearing,
                            onPress: () => handleClear("expired"),
                          },
                          {
                            id: "clear-all",
                            title: "清空全部互传",
                            icon: "trash" as const,
                            destructive: true,
                            disabled: clearing || items.length === 0,
                            onPress: () => handleClear("all"),
                          },
                        ]
                      : []),
                  ],
                },
              ]
            : undefined
        }
      />

      {displayFeedback ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 6 }}>
          <Notice
            message={displayFeedback.message}
            tone={displayFeedback.tone}
            icon={
              displayFeedback.tone === "danger" ? "exclamationmark.triangle" : "checkmark.circle"
            }
            onDismiss={() => {
              setFeedback(null);
              clearFileTransferNotice(hostKey);
            }}
          />
        </View>
      ) : null}

      {activeTab === "downloads" ? (
        <LegendList
          key="downloads-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={152}
          data={downloadsLoaded ? visibleDownloadedFiles : []}
          extraData={downloadsListExtraData}
          keyExtractor={(file) => file.id}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={downloadsHeaderElement}
          ListEmptyComponent={downloadsEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleDownloadedFiles.length}
              totalCount={filteredDownloadedFiles.length}
              hasMore={downloadsHasMore}
              loadingMore={false}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreDownloadedFiles}
            />
          }
          onEndReached={loadMoreDownloadedFiles}
          onEndReachedThreshold={0.4}
          renderItem={({ item: file, index }) => (
            <View className="mb-2.5">
              <DownloadedFileCard
                file={file}
                isLast={index === visibleDownloadedFiles.length - 1}
                opening={openingDownloadId === file.id}
                deleting={deletingDownloadId === file.id}
                busy={downloadsActionBusy}
                nowMs={nowMs}
                isRainyWindow={isRainyWindow}
                surface={surface}
                onPreviewImage={(target) => {
                  void Haptics.selectionAsync();
                  setPreviewImage(target);
                }}
                onOpenOrShare={(target) => void handleOpenDownloadedFile(target)}
                onShare={(target) => void handleShareDownloadedFile(target)}
                onDelete={handleDeleteDownloadedFile}
              />
            </View>
          )}
        />
      ) : !isConnected ? (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          refreshControl={listRefreshControl}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 10,
            paddingBottom: Math.max(insets.bottom + 28, (workspace?.bottomClearance ?? 0) + 24, 36),
            gap: 12,
          }}
        >
          {sharedTopHeader}
          <View
            className={cn(
              "items-center gap-3 px-5 py-10",
              !tokens && "rounded-2xl border border-border-subtle bg-card",
            )}
            style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
          >
            <SymbolView
              name="wifi.slash"
              size={26}
              tintColor={tokens?.t3}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
            <AppText
              textRole="body"
              className={cn("font-t3-semibold text-base", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              未连接任何环境
            </AppText>
            <AppText
              textRole="caption"
              className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
              style={tokens ? { color: tokens.t3 } : undefined}
            >
              添加环境后即可浏览、下载电脑文件或使用中转箱；已下载的文件仍可在「已下载」中离线查看。
            </AppText>
            {tokens ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveTab("downloads");
                  setFeedback(null);
                  void refreshDownloadedFilesNow();
                }}
                className="flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75"
                style={surface.invertedButtonStyle}
              >
                <SymbolView name="tray.and.arrow.down" size={14} tintColor={tokens.invInk} />
                <AppText style={{ fontSize: 13, fontWeight: "600", color: tokens.invInk }}>
                  {downloadedFiles.length > 0
                    ? `查看已下载文件（${downloadedFiles.length}）`
                    : "前往「已下载」"}
                </AppText>
              </Pressable>
            ) : (
              <Button
                label={
                  downloadedFiles.length > 0
                    ? `查看已下载文件（${downloadedFiles.length}）`
                    : "前往「已下载」"
                }
                icon="tray.and.arrow.down"
                tone="secondary"
                size="compact"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveTab("downloads");
                  setFeedback(null);
                  void refreshDownloadedFilesNow();
                }}
              />
            )}
          </View>
        </ScreenScrollView>
      ) : activeTab === "host-fs" ? (
        <LegendList
          key="host-fs-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={68}
          data={
            hostRootsLoading || currentHost?.rootsError || currentHost?.listError
              ? []
              : visibleHostEntries
          }
          extraData={hostListExtraData}
          keyExtractor={(entry) => entry.path}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={hostFsHeaderElement}
          ListEmptyComponent={hostFsEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleHostEntries.length}
              totalCount={hostTotalCount}
              hasMore={hostHasMore}
              loadingMore={hostLoadingMore}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreHostFsEntries}
            />
          }
          onEndReached={loadMoreHostFsEntries}
          onEndReachedThreshold={0.4}
          renderItem={({ item: entry, index }) => (
            <HostFsEntryRow
              entry={entry}
              isFirst={index === 0}
              isLast={index === visibleHostEntries.length - 1}
              downloading={activeDownloadHostPath === entry.path}
              transferBusy={transferBusy}
              nowMs={nowMs}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onOpenFolder={(target) => navigateHostDirectory(target.path)}
              onDownloadFile={(target) => handleDownloadHostFileAndShare(target)}
            />
          )}
        />
      ) : (
        <LegendList
          key="dropbox-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={146}
          data={initialLoading ? [] : groupedItems}
          extraData={dropboxListExtraData}
          keyExtractor={(item) => item.id}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={dropboxHeaderElement}
          ListEmptyComponent={dropboxEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleDropboxItems.length}
              totalCount={items.length}
              hasMore={dropboxHasMore}
              loadingMore={false}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreDropboxItems}
            />
          }
          onEndReached={loadMoreDropboxItems}
          onEndReachedThreshold={0.4}
          renderItem={({ item, index }) => (
            <View>
              {index === 0 || groupOf(groupedItems[index - 1]!) !== groupOf(item) ? (
                <AppText className="px-1 pb-1.5 pt-3 font-t3-semibold text-sm text-foreground-secondary">
                  {groupNames[groupOf(item)]}
                </AppText>
              ) : null}
              <View
                className={cn(
                  "overflow-hidden",
                  (index === 0 || groupOf(groupedItems[index - 1]!) !== groupOf(item)) &&
                    "rounded-t-2xl",
                  (index + 1 === groupedItems.length ||
                    groupOf(groupedItems[index + 1]!) !== groupOf(item)) &&
                    "rounded-b-2xl",
                )}
              >
                <TransferItemCard
                  item={item}
                  isLast={index === visibleDropboxItems.length - 1}
                  connection={connection}
                  connectionKey={connectionKey}
                  copied={copiedId === item.id}
                  loadingText={loadingTextId === item.id}
                  downloading={activeDownloadItemId === item.id}
                  deleting={deletingId === item.id}
                  transferBusy={transferBusy}
                  nowMs={nowMs}
                  isRainyWindow={isRainyWindow}
                  surface={surface}
                  onCopyText={(entry) => void handleCopyText(entry)}
                  onPreviewText={(entry) => void handlePreviewText(entry)}
                  onDownloadFile={(entry) => handleDownloadAndShare(entry)}
                  onDelete={handleDeleteItem}
                />
              </View>
            </View>
          )}
        />
      )}

      {textOpen ? (
        <Sheet title={gt("Send text")} onClose={() => setTextOpen(false)}>
          <ScreenScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-3 px-4 py-3"
          >
            {displayFeedback?.tone === "danger" ? (
              <Notice message={displayFeedback.message} tone="danger" />
            ) : null}
            <AppTextInput
              value={data.textDraft}
              onChangeText={data.setTextDraft}
              multiline
              autoFocus
              accessibilityLabel={gt("Text to send")}
              className="min-h-24 rounded-xl bg-input px-3 py-2 text-foreground"
            />
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-2">
                <Button
                  label={gt("Paste")}
                  onPress={() => void actions.handlePasteText()}
                  tone="secondary"
                />
                {data.textDraft.length > 0 ? (
                  <Button
                    label={gt("Clear")}
                    onPress={() => data.setTextDraft("")}
                    tone="secondary"
                  />
                ) : null}
              </View>
              <Button
                label={gt("Send")}
                disabled={!data.textDraft.trim() || data.sendingText || !data.isConnected}
                onPress={async () => {
                  if (await actions.handleSendText()) setTextOpen(false);
                }}
              />
            </View>
          </ScreenScrollView>
        </Sheet>
      ) : null}
      <DownloadedImagePreviewModal
        file={previewImage}
        opening={previewImage !== null && openingDownloadId === previewImage.id}
        onClose={() => setPreviewImage(null)}
        onOpenOrShare={(target) => void handleOpenDownloadedFile(target)}
      />

      <TextContentPreviewModal
        item={previewTextItem}
        copied={previewTextItem !== null && copiedId === previewTextItem.id}
        surface={surface}
        onClose={() => setPreviewTextItem(null)}
        onCopy={(payload) => void handleCopyPreviewText(payload)}
      />
    </View>
  );
}
