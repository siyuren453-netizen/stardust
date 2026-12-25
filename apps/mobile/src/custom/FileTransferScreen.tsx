import { useGT } from "gt-react-native";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { View, StyleSheet, Pressable, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppBarMenu } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { FilePreviewModal, type FilePreviewSource } from "../components/ui/FilePreviewModal";
import { Notice } from "../components/ui/Notice";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { cn } from "../lib/cn";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { BuildProgressBanner } from "./BuildProgressBanner";
import { clearFileTransferNotice } from "./fileTransferManager";
import {
  TransferListPaginationFooter,
  TextContentPreviewModal,
} from "./FileTransferScreenOverlays";
import { DownloadedFileCard } from "./FileTransferDownloadedCard";
import { HostFsEntryRow } from "./FileTransferHostRow";
import { TransferItemCard } from "./FileTransferItemCard";
import {
  resolveFileTransferConnectionStatus,
  type FileTransferScreenProps,
} from "./fileTransferScreenPresentation";
import { useFileTransferScreenData } from "./useFileTransferScreenData";
import { createFileTransferScreenActions } from "./createFileTransferScreenActions";
import { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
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
  const scrollInsets = useWorkspaceScrollInsets();
  const { left, right } = useSafeAreaInsets();
  const horizontalInsets = Platform.OS === "ios" ? { left, right } : undefined;
  const data = useFileTransferScreenData(props);
  const connectionStatus = resolveFileTransferConnectionStatus(props);
  const actions = createFileTransferScreenActions(data);
  const { themeVariables } = useAppearancePreferences();
  const depthTokens = getGlimmerDepthTokens(props.appearance, themeVariables);
  const { sharedTopHeader, computerSelector } = useFileTransferScreenHeaderContent({
    ...data,
    ...actions,
  });
  const {
    hostKey,
    setFeedback,
    connection,
    connectionKey,
    currentHost,
    activeTab,
    pickingUpload,
    transferBusy,
    isConnected,
    loadingTextId,
    setPreviewTextItem,
    deletingId,
    openingDownloadId,
    deletingDownloadId,
    setPreviewImage,
    downloadedFiles,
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
    previewMediaSource,
    setPreviewMediaSource,
    previewingItemId,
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
    filteredDropboxItems,
    visibleDropboxItems,
    downloadsActionBusy,
    visibleDownloadedFiles,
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
    handlePreviewMediaItem,
    handleDownloadAndShare,
    handleDeleteItem,
    handleCopyPreviewText,
    dropboxSelectionMode,
    selectedDropboxIds,
    enterDropboxSelectionMode,
    toggleDropboxSelection,
    canUpload,
    handlePickDocuments,
    handlePickMedia,
    handleTakePhoto,
  } = actions;

  const scrollHeader = (
    <>
      {displayFeedback ? (
        <View style={{ paddingBottom: 6 }}>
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
      {sharedTopHeader}
    </>
  );
  const content = { ...data, ...actions, sharedTopHeader: scrollHeader };
  const { downloadsHeaderElement, downloadsEmptyElement } =
    fileTransferDownloadsSectionContent(content);
  const { hostFsHeaderElement, hostFsEmptyElement } = fileTransferHostSectionContent(content);
  const { dropboxHeaderElement, dropboxEmptyElement } = fileTransferDropboxSectionContent(content);

  const fileTransferControlsBusy = transferBusy || pickingUpload;
  const hostListExtraData = `${activeDownloadHostPath ?? ""}:${fileTransferControlsBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleHostEntries.length}`;

  const dropboxListExtraData = `${connectionKey ?? ""}:${copiedId ?? ""}:${loadingTextId ?? ""}:${previewingItemId ?? ""}:${activeDownloadItemId ?? ""}:${deletingId ?? ""}:${dropboxSelectionMode ? 1 : 0}:${selectedDropboxIds.size}:${fileTransferControlsBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleDropboxItems.length}`;

  const downloadsListExtraData = `${openingDownloadId ?? ""}:${deletingDownloadId ?? ""}:${downloadsActionBusy ? 1 : 0}:${nowMs}:${isRainyWindow ? 1 : 0}:${props.appearance}:${visibleDownloadedFiles.length}`;

  const downloadsLabel =
    downloadedFiles.length > 0
      ? gt("View downloads ({count})", { count: downloadedFiles.length })
      : gt("View downloads");
  const openDownloads = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setActiveTab("downloads");
    setFeedback(null);
    void refreshDownloadedFilesNow();
  };

  const uploadMenu: AppBarMenu = {
    title: activeTab === "dropbox" ? gt("Upload to inbox") : gt("Upload to this folder"),
    icon: "square.and.arrow.up",
    disabled: !canUpload,
    items: [
      { id: "files", title: gt("Choose files"), onPress: () => void handlePickDocuments() },
      { id: "photos", title: gt("Choose photos"), onPress: () => void handlePickMedia() },
      { id: "camera", title: gt("Take a photo"), onPress: () => void handleTakePhoto() },
    ],
  };

  return (
    <View collapsable={false} style={{ flex: 1, backgroundColor: depthTokens.bgCanvas }}>
      <WorkspacePageBar
        onBack={props.onBack}
        title={gt("File Transfer")}
        menus={activeTab === "downloads" ? undefined : [uploadMenu]}
      />

      {activeTab === "downloads" ? (
        <LegendList
          key="downloads-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          style={scrollInsets}
          contentInset={horizontalInsets}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={72}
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
            <DownloadedFileCard
              file={file}
              isFirst={index === 0}
              isLast={index === visibleDownloadedFiles.length - 1}
              opening={openingDownloadId === file.id}
              deleting={deletingDownloadId === file.id}
              busy={downloadsActionBusy}
              nowMs={nowMs}
              onPreviewImage={(target) => {
                void Haptics.selectionAsync().catch(() => undefined);
                setPreviewImage(target);
              }}
              onOpenOrShare={(target) => void handleOpenDownloadedFile(target)}
              onShare={(target) => void handleShareDownloadedFile(target)}
              onDelete={handleDeleteDownloadedFile}
            />
          )}
        />
      ) : !isConnected ? (
        <ScreenScrollView
          style={scrollInsets}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          refreshControl={listRefreshControl}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 10,
            paddingBottom: 12,
            gap: 12,
          }}
        >
          {scrollHeader}
          <View
            className={cn(
              "items-center gap-3 px-5 py-10",
              !tokens && "rounded-2xl border border-border-subtle bg-card",
            )}
            style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
          >
            <SymbolView
              name={connectionStatus === "offline" ? "wifi.slash" : "desktopcomputer"}
              size={26}
              tintColor={tokens?.t3}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
            <AppText
              textRole="body"
              className={cn("font-t3-semibold text-base", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              {connectionStatus === "select-computer"
                ? gt("Select a computer first")
                : connectionStatus === "connecting"
                  ? gt("Connecting to computer…")
                  : props.selectedEnvironmentId && props.environmentLabel
                    ? gt("{name} offline", { name: props.environmentLabel })
                    : gt("No computer connected")}
            </AppText>
            {connectionStatus === "offline" &&
            !props.environments?.some((environment) => environment.connected) ? (
              <AppText
                textRole="caption"
                className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
                style={tokens ? { color: tokens.t3 } : undefined}
              >
                {gt("Connect a computer to transfer files. Downloads are available offline.")}
              </AppText>
            ) : null}
            {computerSelector ? <View className="self-stretch">{computerSelector}</View> : null}
            {tokens ? (
              <Pressable
                accessibilityRole="button"
                onPress={openDownloads}
                className="flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75"
                style={surface.invertedButtonStyle}
              >
                <SymbolView name="tray.and.arrow.down" size={14} tintColor={tokens.invInk} />
                <AppText style={{ fontSize: 13, fontWeight: "600", color: tokens.invInk }}>
                  {downloadsLabel}
                </AppText>
              </Pressable>
            ) : (
              <Button
                label={downloadsLabel}
                icon="tray.and.arrow.down"
                tone="secondary"
                size="compact"
                onPress={openDownloads}
              />
            )}
          </View>
        </ScreenScrollView>
      ) : activeTab === "host-fs" ? (
        <LegendList
          key="host-fs-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          style={scrollInsets}
          contentInset={horizontalInsets}
          contentInsetAdjustmentBehavior="automatic"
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
              error={currentHost?.loadMoreError}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreHostFsEntries}
            />
          }
          onEndReached={currentHost?.loadMoreError ? undefined : loadMoreHostFsEntries}
          onEndReachedThreshold={0.4}
          renderItem={({ item: entry, index }) => (
            <HostFsEntryRow
              entry={entry}
              isFirst={index === 0}
              isLast={index === visibleHostEntries.length - 1}
              downloading={activeDownloadHostPath === entry.path}
              transferBusy={fileTransferControlsBusy}
              nowMs={nowMs}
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
          style={scrollInsets}
          contentInset={horizontalInsets}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={68}
          data={initialLoading ? [] : visibleDropboxItems}
          extraData={dropboxListExtraData}
          keyExtractor={(item) => item.id}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={
            <>
              {dropboxHeaderElement}
              <BuildProgressBanner
                variant="card"
                environmentId={props.selectedEnvironmentId ?? null}
                appearance={props.appearance}
              />
            </>
          }
          ListEmptyComponent={dropboxEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleDropboxItems.length}
              totalCount={filteredDropboxItems.length}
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
              isLast={index === visibleDropboxItems.length - 1}
              connection={connection}
              connectionKey={connectionKey}
              copied={copiedId === item.id}
              loadingText={loadingTextId === item.id}
              previewing={previewingItemId === item.id}
              downloading={activeDownloadItemId === item.id}
              deleting={deletingId === item.id}
              transferBusy={fileTransferControlsBusy}
              selectionMode={dropboxSelectionMode}
              selected={selectedDropboxIds.has(item.id)}
              nowMs={nowMs}
              tokens={depthTokens}
              onCopyText={(entry) => void handleCopyText(entry)}
              onPreviewText={(entry) => void handlePreviewText(entry)}
              onPreviewMedia={(entry) => void handlePreviewMediaItem(entry)}
              onDownloadFile={(entry) => handleDownloadAndShare(entry)}
              onDelete={handleDeleteItem}
              onToggleSelect={toggleDropboxSelection}
              onEnterSelectionMode={enterDropboxSelectionMode}
            />
          )}
        />
      )}

      <FilePreviewModal
        source={
          previewMediaSource ??
          (previewImage
            ? ({
                kind: "image",
                uri: previewImage.localUri,
                name: previewImage.name,
                mimeType: previewImage.mimeType,
                actionsSource: {
                  uri: previewImage.localUri,
                  name: previewImage.name,
                  mimeType: previewImage.mimeType,
                },
              } satisfies FilePreviewSource)
            : null)
        }
        onRequestClose={() => {
          setPreviewMediaSource(null);
          setPreviewImage(null);
        }}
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
