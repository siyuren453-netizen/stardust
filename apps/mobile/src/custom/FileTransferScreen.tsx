import { useGT } from "gt-react-native";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { View, StyleSheet, Pressable } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Menu } from "../components/ui/Menu";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { V3PageTopBar } from "../features/layout/workspace/WorkspaceDrawerContext";
import { cn } from "../lib/cn";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../native/StackHeader";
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
  const data = useFileTransferScreenData(props);
  const actions = createFileTransferScreenActions(data);
  const depthTokens = getGlimmerDepthTokens(props.appearance);
  const { sharedTopHeader } = fileTransferScreenHeaderContent({
    ...data,
    ...actions,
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
    openingDownloadId,
    deletingDownloadId,
    setPreviewImage,
    downloadedFiles,
    items,
    workspace,
    insets,
    isRainyWindow,
    surface,
    setActiveTab,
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
    handlePickDocuments,
    handlePickMedia,
    handleTakePhoto,
  } = actions;

  const hostListExtraData = `${activeDownloadHostPath ?? ""}:${transferBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleHostEntries.length}`;

  const dropboxListExtraData = `${connectionKey ?? ""}:${copiedId ?? ""}:${loadingTextId ?? ""}:${activeDownloadItemId ?? ""}:${deletingId ?? ""}:${transferBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleDropboxItems.length}`;

  const downloadsListExtraData = `${openingDownloadId ?? ""}:${deletingDownloadId ?? ""}:${downloadsActionBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleDownloadedFiles.length}`;

  const sortedItems = [...visibleDropboxItems].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  const uploadPill = (
    <Menu
      actions={[
        { id: "files", title: gt("Choose files") },
        { id: "photos", title: gt("Choose photos") },
        { id: "camera", title: gt("Take a photo") },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (!isConnected || transferBusy) return;
        if (nativeEvent.event === "files") void handlePickDocuments();
        if (nativeEvent.event === "photos") void handlePickMedia();
        if (nativeEvent.event === "camera") void handleTakePhoto();
      }}
    >
      <Pressable
        testID="file-transfer-upload-button"
        accessibilityRole="button"
        accessibilityLabel={gt("Upload")}
        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        disabled={!isConnected || transferBusy}
        style={({ pressed }) => ({
          minHeight: 38,
          paddingHorizontal: 14,
          paddingVertical: 7,
          borderRadius: 9999,
          backgroundColor: depthTokens.accent,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          opacity: !isConnected || transferBusy ? 0.45 : pressed ? 0.82 : 1,
        })}
      >
        <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
          <Path
            d="M8 10.8V3.2M4.8 6.4 8 3.2l3.2 3.2M2.8 12.8h10.4"
            stroke="#FFFFFF"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
        <AppText style={{ fontSize: 14, fontWeight: "500", color: "#FFFFFF" }}>
          {gt("Upload")}
        </AppText>
      </Pressable>
    </Menu>
  );

  return (
    <View collapsable={false} style={{ flex: 1, backgroundColor: depthTokens.bgCanvas }}>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <V3PageTopBar title={gt("File Transfer")} trailing={uploadPill} />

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
          data={initialLoading ? [] : sortedItems}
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
            <TransferItemCard
              item={item}
              isFirst={index === 0}
              isLast={index === sortedItems.length - 1}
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
          )}
        />
      )}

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
