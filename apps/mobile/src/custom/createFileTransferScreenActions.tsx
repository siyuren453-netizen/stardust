import { createFileTransferDownloadActions } from "./createFileTransferDownloadActions";
import { shouldApplyTransferList } from "@t3tools/client-runtime/file-transfer/state";

import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";
import { Keyboard, type ViewStyle, Platform } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import { RefreshControl } from "../components/ui/RefreshControl";
import { m } from "../i18n/messages";
import {
  inferDownloadedFileMimeType,
  countDownloadedFilesByCategory,
  filterDownloadedMobileFiles,
} from "./downloadedFiles";
import {
  type HostFsSort,
  listMobileHostFsDirectory,
  listMobileFileTransferItems,
  type FileTransferItem,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  type HostFsEntry,
  sendMobileFileTransferText,
  needsFileTransferFullText,
  fetchMobileFileTransferItemText,
  fetchMobileFileTransferPreviewCacheFile,
  formatFileTransferSourceLabel,
  deleteMobileFileTransferItem,
  clearMobileFileTransferItems,
} from "./fileTransfer";
import {
  clearFileTransferNotice,
  mergeDropboxItemsForHost,
  startHostFsUploadBatch,
  startHostFsDownload,
  startDropboxUploadBatch,
  startDropboxDownload,
  cancelActiveFileTransfer,
  retryFailedFileTransfer,
} from "./fileTransferManager";
import {
  type StatusBanner,
  FILE_TRANSFER_LIST_PAGE_SIZE,
  mergeHostFsEntries,
  type TextPreviewPayload,
  normalizePathForCompare,
  resolveFileTransferUploadDestination,
  countDropboxItemsByCategory,
  filterDropboxItems,
  isDropboxItemPreviewableMedia,
} from "./fileTransferScreenPresentation";
import {
  pickTransferDocumentsAsync,
  pickTransferMediaAsync,
  takeTransferPhotoAsync,
  readClipboardTextSafely,
  writeClipboardTextSafely,
} from "./fileTransferScreenPlatform";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";

export function createFileTransferScreenActions({
  hostKey,
  setFeedback,
  connection,
  connectionKey,
  hostDirectoryVisible,
  hostLoadMoreControllerRef,
  setHostVisibleLimit,
  setHostState,
  setNowMs,
  hostPathRef,
  currentHost,
  hostVisibleLimit,
  hostQueryRef,
  hostSortRef,
  mountedRef,
  setHostSearchDraft,
  setHostSearchQuery,
  hostSort,
  setHostSort,
  loadHostDirectoryNow,
  refreshHostDirectory,
  refreshDownloadedFilesNow,
  pickingUpload,
  setPickingUpload,
  uploadPickerOpenRef,
  openingDownloadRef,
  setDownloadedFiles,
  setDownloadedTotalBytes,
  activeTab,
  setManualRefreshing,
  activeEnvironmentId,
  latestVersionByHostRef,
  setSyncStateByHost,
  hostKeyRef,
  retentionDays,
  maxFileBytes,
  isConnected,
  sourceClient,
  sendingText,
  setTextDraft,
  beginSend,
  finishSend,
  textFetchControllersRef,
  setLoadingTextId,
  setCopiedId,
  copiedTimersRef,
  loadingTextId,
  setPreviewTextItem,
  deletingId,
  setDeletingId,
  clearing,
  setClearing,
  manualRefreshRef,
  openingDownloadId,
  clearingDownloads,
  setOpeningDownloadId,
  deletingDownloadId,
  setDeletingDownloadId,
  setPreviewImage,
  downloadedFiles,
  downloadedTotalBytes,
  setClearingDownloads,
  setDownloadSearchDraft,
  setDownloadCategory,
  items,
  dropboxVisibleLimit,
  downloadSearchDraft,
  downloadCategory,
  downloadsVisibleLimit,
  transferLifecycle,
  setDropboxVisibleLimit,
  setDownloadsVisibleLimit,
  manualRefreshing,
  surface,
  dropboxSearchDraft,
  setDropboxSearchDraft,
  dropboxCategory,
  setDropboxCategory,
  dropboxSelectionMode,
  setDropboxSelectionMode,
  selectedDropboxIds,
  setSelectedDropboxIds,
  batchDeleting,
  setBatchDeleting,
  setPreviewMediaSource,
  previewingItemId,
  setPreviewingItemId,
  previewMediaControllerRef,
}: ReturnType<typeof useFileTransferScreenData>) {
  const showFeedback = (next: StatusBanner) => {
    clearFileTransferNotice(hostKey);
    setFeedback(next);
  };

  const loadMoreHostFsEntries = () => {
    if (
      !hostDirectoryVisible ||
      !currentHost ||
      currentHost.listLoading ||
      hostLoadMoreControllerRef.current !== null ||
      currentHost.listError
    ) {
      return;
    }
    if (hostVisibleLimit < currentHost.entries.length) {
      setHostVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
      return;
    }
    if (!connection || !connectionKey || !currentHost.hasMore || !currentHost.currentPath) {
      return;
    }
    const targetPath = currentHost.currentPath;
    const nextOffset = currentHost.entries.length;
    const controller = new AbortController();
    hostLoadMoreControllerRef.current = controller;

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey && prev.currentPath === targetPath
        ? { ...prev, loadingMore: true, loadMoreError: null }
        : prev,
    );

    void listMobileHostFsDirectory({
      connection,
      path: targetPath,
      q: hostQueryRef.current,
      sort: hostSortRef.current,
      limit: FILE_TRANSFER_LIST_PAGE_SIZE,
      offset: nextOffset,
      cursor: currentHost.nextCursor,
      signal: controller.signal,
    }).then((listRes) => {
      if (hostLoadMoreControllerRef.current !== controller) return;
      hostLoadMoreControllerRef.current = null;
      if (!mountedRef.current || controller.signal.aborted) return;
      setNowMs(Date.now());
      if (listRes.ok) {
        setHostVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
        setHostState((prev) => {
          if (!prev || prev.connectionKey !== connectionKey || prev.currentPath !== targetPath) {
            return prev;
          }
          const mergedEntries = mergeHostFsEntries(prev.entries, listRes.entries);
          const nextHasMore =
            listRes.nextCursor !== undefined ||
            (listRes.entries.length > 0 &&
              (listRes.hasMore ?? mergedEntries.length < listRes.totalCount));
          return {
            ...prev,
            entries: mergedEntries,
            totalCount: listRes.totalCount,
            nextCursor: listRes.nextCursor,
            effectiveSort: listRes.effectiveSort,
            skippedCount: listRes.skippedCount,
            hasMore: nextHasMore,
            loadingMore: false,
          };
        });
      } else {
        setHostState((prev) =>
          prev && prev.connectionKey === connectionKey && prev.currentPath === targetPath
            ? { ...prev, loadingMore: false, loadMoreError: listRes.error }
            : prev,
        );
      }
    });
  };

  const navigateHostDirectory = (nextPath: string) => {
    if (!nextPath) return;
    void Haptics.selectionAsync();
    hostQueryRef.current = "";
    setHostSearchDraft("");
    setHostSearchQuery("");
    setFeedback(null);
    void loadHostDirectoryNow(nextPath, "", hostSortRef.current);
  };

  const handleHostSortChange = (nextSort: HostFsSort) => {
    if (nextSort === hostSort) return;
    void Haptics.selectionAsync();
    hostSortRef.current = nextSort;
    setHostSort(nextSort);
    if (hostPathRef.current) {
      void loadHostDirectoryNow(hostPathRef.current, hostQueryRef.current, nextSort);
    }
  };

  const refreshNow = async () => {
    if (activeTab === "downloads") {
      setManualRefreshing(true);
      await refreshDownloadedFilesNow();
      setManualRefreshing(false);
      return;
    }
    if (!connection || !connectionKey || !hostKey) return;
    const targetHostKey = hostKey;
    const targetEnvironmentId = activeEnvironmentId;
    setManualRefreshing(true);
    if (activeTab === "host-fs") {
      await refreshHostDirectory();
      setManualRefreshing(false);
      return;
    }

    const versionAtStart = latestVersionByHostRef.current.get(targetHostKey) ?? null;
    const result = await listMobileFileTransferItems({ connection });
    if (!mountedRef.current) return;
    if (result.ok) {
      const currentVersion = latestVersionByHostRef.current.get(targetHostKey) ?? null;
      if (!shouldApplyTransferList(versionAtStart, currentVersion, result.version)) {
        setManualRefreshing(false);
        return;
      }
      latestVersionByHostRef.current.set(targetHostKey, result.version);
      setSyncStateByHost((prevByHost) => ({
        ...prevByHost,
        [targetHostKey]: {
          hostKey: targetHostKey,
          environmentId: targetEnvironmentId,
          version: result.version,
          retentionDays: result.retentionDays,
          maxFileBytes: result.maxFileBytes,
          items: result.items,
          loaded: true,
          error: null,
        },
      }));
      if (hostKeyRef.current === targetHostKey) {
        setNowMs(Date.now());
      }
    } else {
      showFeedback({ tone: "danger", message: result.error });
    }
    setManualRefreshing(false);
  };

  const applyAddedItemForHost = (
    targetHostKey: string,
    targetEnvironmentId: EnvironmentId | null,
    item: FileTransferItem,
    version: number,
  ) => {
    const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
    latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, version));
    if (hostKeyRef.current === targetHostKey) {
      setNowMs(Date.now());
    }
    setSyncStateByHost(
      (prevByHost) =>
        mergeDropboxItemsForHost(prevByHost, {
          hostKey: targetHostKey,
          environmentId: targetEnvironmentId,
          addedRecords: [{ item, version }],
          fallbackRetentionDays: retentionDays,
          fallbackMaxFileBytes: maxFileBytes,
        }).nextByHost,
    );
  };

  const uploadDestination = resolveFileTransferUploadDestination(activeTab, currentHost);
  const canUpload = connection !== null && !pickingUpload && uploadDestination !== null;

  const pickUpload = async (pick: typeof pickTransferDocumentsAsync) => {
    if (!connection || uploadPickerOpenRef.current || !uploadDestination) return;
    uploadPickerOpenRef.current = true;
    setPickingUpload(true);
    try {
      Keyboard.dismiss();
      void Haptics.selectionAsync();
      const { assets, error } = await pick();
      if (error) {
        showFeedback({ tone: "danger", message: error });
        return;
      }
      if (assets.length === 0) return;

      setFeedback(null);
      if (uploadDestination.scope === "host-fs") {
        startHostFsUploadBatch({
          connection,
          environmentId: activeEnvironmentId,
          targetDir: uploadDestination.path,
          entries: assets,
          maxFileBytes: MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
          queueWhenBusy: true,
        });
      } else {
        startDropboxUploadBatch({
          connection,
          environmentId: activeEnvironmentId,
          entries: assets,
          maxFileBytes,
          sourceClient,
          queueWhenBusy: true,
        });
      }
    } finally {
      uploadPickerOpenRef.current = false;
      if (mountedRef.current) setPickingUpload(false);
    }
  };

  const handleDownloadHostFileAndShare = (entry: HostFsEntry) => {
    if (!connection || uploadPickerOpenRef.current || entry.kind !== "file") return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startHostFsDownload({
      connection,
      environmentId: activeEnvironmentId,
      entry,
      mimeType: inferDownloadedFileMimeType(entry.name),
      queueWhenBusy: true,
    });
  };

  const handlePasteText = async () => {
    if (!isConnected || sendingText) return;
    const clipboard = await readClipboardTextSafely();
    if (!clipboard.ok) {
      showFeedback({
        tone: "danger",
        message: m(msg("Could not read the clipboard. Paste manually instead.")),
      });
      return;
    }
    if (clipboard.text.trim().length === 0) {
      showFeedback({ tone: "default", message: m(msg("The clipboard has no text yet.")) });
      return;
    }
    setTextDraft((prev) => (prev.length > 0 ? `${prev}\n${clipboard.text}` : clipboard.text));
    setFeedback(null);
    void Haptics.selectionAsync();
  };

  const handleSendText = async () => {
    if (!connection || !hostKey) return false;
    const draftSnapshot = beginSend();
    if (draftSnapshot === null) return false;
    const targetHostKey = hostKey;
    const targetEnvironmentId = activeEnvironmentId;
    Keyboard.dismiss();
    setFeedback(null);

    const result = await sendMobileFileTransferText({
      connection,
      text: draftSnapshot,
      sourceClient,
    });
    finishSend(result.ok ? null : draftSnapshot);

    if (!result.ok) {
      showFeedback({ tone: "danger", message: result.error });
      return false;
    }
    applyAddedItemForHost(targetHostKey, targetEnvironmentId, result.item, result.version);
    if (hostKeyRef.current === targetHostKey) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    showFeedback({ tone: "default", message: m(msg("Sent text to the inbox.")) });
    return true;
  };

  const resolveTextContentForItem = async (item: FileTransferItem): Promise<string | null> => {
    if (item.textContent !== undefined) {
      return item.textContent;
    }
    if (!needsFileTransferFullText(item)) {
      return item.textPreview ?? item.name;
    }
    if (!connection || !hostKey) {
      showFeedback({ tone: "danger", message: m(msg("Not connected to any computer.")) });
      return null;
    }
    const targetHostKey = hostKey;
    textFetchControllersRef.current.get(targetHostKey)?.abort();
    const controller = new AbortController();
    textFetchControllersRef.current.set(targetHostKey, controller);
    setLoadingTextId(item.id);
    const result = await fetchMobileFileTransferItemText({
      connection,
      id: item.id,
      signal: controller.signal,
    });
    if (textFetchControllersRef.current.get(targetHostKey) === controller) {
      textFetchControllersRef.current.delete(targetHostKey);
    }
    if (!mountedRef.current || controller.signal.aborted) {
      return null;
    }
    setLoadingTextId((current) => (current === item.id ? null : current));
    if (!result.ok) {
      showFeedback({ tone: "danger", message: result.error });
      return null;
    }
    setSyncStateByHost((prevByHost) => {
      const prev = prevByHost[targetHostKey];
      if (!prev) return prevByHost;
      return {
        ...prevByHost,
        [targetHostKey]: {
          ...prev,
          items: prev.items.map((entry) =>
            entry.id === item.id ? { ...entry, textContent: result.textContent } : entry,
          ),
        },
      };
    });
    return result.textContent;
  };

  const markCopiedTextItem = (itemId: string) => {
    if (hostKeyRef.current === hostKey) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setCopiedId(itemId);
    const timer = copiedTimersRef.current.get(hostKey);
    if (timer !== undefined) clearTimeout(timer);
    copiedTimersRef.current.set(
      hostKey,
      setTimeout(() => {
        setCopiedId((current) => (current === itemId ? null : current));
        copiedTimersRef.current.delete(hostKey);
      }, 2_000),
    );
  };

  const handleCopyText = async (item: FileTransferItem) => {
    if (loadingTextId !== null) return;
    const content = await resolveTextContentForItem(item);
    if (content === null || hostKeyRef.current !== hostKey) return;
    const ok = await writeClipboardTextSafely(content);
    if (!ok) {
      showFeedback({
        tone: "danger",
        message: m(msg("Could not copy to clipboard. Try again.")),
      });
      return;
    }
    markCopiedTextItem(item.id);
  };

  const handlePreviewText = async (item: FileTransferItem) => {
    if (loadingTextId !== null) return;
    void Haptics.selectionAsync();
    const content = await resolveTextContentForItem(item);
    if (content === null) return;
    setPreviewTextItem({
      id: item.id,
      name: item.name,
      content,
      sizeBytes: item.sizeBytes,
      sourceLabel: formatFileTransferSourceLabel(item),
    });
  };

  const handleCopyPreviewText = async (payload: TextPreviewPayload) => {
    const ok = await writeClipboardTextSafely(payload.content);
    if (!ok) {
      showFeedback({
        tone: "danger",
        message: m(msg("Could not copy to clipboard. Try again.")),
      });
      return;
    }
    markCopiedTextItem(payload.id);
  };

  const handlePreviewMediaItem = async (item: FileTransferItem) => {
    const previewKind = isDropboxItemPreviewableMedia(item);
    if (!previewKind || !connection || previewingItemId !== null) return;
    void Haptics.selectionAsync();
    previewMediaControllerRef.current?.abort();
    const controller = new AbortController();
    previewMediaControllerRef.current = controller;
    setPreviewingItemId(item.id);
    setFeedback(null);
    const result = await fetchMobileFileTransferPreviewCacheFile({
      connection,
      item,
      signal: controller.signal,
    });
    if (previewMediaControllerRef.current === controller) {
      previewMediaControllerRef.current = null;
    }
    if (!mountedRef.current || controller.signal.aborted) return;
    setPreviewingItemId((current) => (current === item.id ? null : current));
    if (!result.ok) {
      if (!result.aborted) showFeedback({ tone: "danger", message: result.error });
      return;
    }
    setPreviewMediaSource({
      kind: previewKind,
      uri: result.localUri,
      name: result.fileName,
      mimeType: result.mimeType,
      actionsSource: {
        uri: result.localUri,
        name: result.fileName,
        mimeType: result.mimeType,
      },
    });
  };

  const handleDownloadAndShare = (item: FileTransferItem) => {
    if (!connection || uploadPickerOpenRef.current) return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startDropboxDownload({
      connection,
      environmentId: activeEnvironmentId,
      item,
      queueWhenBusy: true,
    });
  };

  const handleRetryTransfer = (id: string) => {
    if (!uploadPickerOpenRef.current) {
      retryFailedFileTransfer(hostKey, id, connection, { queueWhenBusy: true });
    }
  };

  const handleCancelActiveTransfer = () => {
    void Haptics.selectionAsync();
    cancelActiveFileTransfer(hostKey);
  };

  const handleDeleteItem = (item: FileTransferItem) => {
    if (!connection || !hostKey || deletingId !== null || batchDeleting) return;
    const targetHostKey = hostKey;
    void Haptics.selectionAsync();
    Dialog.confirm({
      title: m(msg("Delete “{name}”?", { name: item.name })),
      message: m(msg("This removes the item from the transfer inbox and cannot be undone.")),
      confirmText: m(msg("Delete")),
      cancelText: m(msg("Cancel")),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingId(item.id);
          const result = await deleteMobileFileTransferItem({
            connection,
            id: item.id,
          });
          setDeletingId(null);
          if (!result.ok) {
            showFeedback({ tone: "danger", message: result.error });
            return;
          }
          const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
          latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, result.version));
          setSyncStateByHost((prevByHost) => {
            const prev = prevByHost[targetHostKey];
            if (!prev) return prevByHost;
            return {
              ...prevByHost,
              [targetHostKey]: {
                ...prev,
                version: Math.max(prev.version, result.version),
                items: prev.items.filter((entry) => entry.id !== item.id),
              },
            };
          });
          showFeedback({
            tone: "default",
            message: m(msg("Deleted “{name}”.", { name: item.name })),
          });
        })();
      },
    });
  };

  const enterDropboxSelectionMode = (initialItem?: FileTransferItem) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setDropboxSelectionMode(true);
    setSelectedDropboxIds(initialItem ? new Set([initialItem.id]) : new Set());
  };

  const exitDropboxSelectionMode = () => {
    setDropboxSelectionMode(false);
    setSelectedDropboxIds(new Set());
  };

  const toggleDropboxSelection = (item: FileTransferItem) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSelectedDropboxIds((current) => {
      const next = new Set(current);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  const handleBatchDeleteDropboxItems = () => {
    if (!connection || !hostKey || batchDeleting || deletingId !== null) return;
    const ids = [...selectedDropboxIds];
    if (ids.length === 0) return;
    const targetHostKey = hostKey;
    Dialog.confirm({
      title: m(
        msg("Delete {count, plural, one {{count} selected item} other {{count} selected items}}?", {
          count: ids.length,
        }),
      ),
      message: m(
        msg("These items will be removed from the transfer inbox and cannot be restored."),
      ),
      confirmText: m(msg("Delete")),
      cancelText: m(msg("Cancel")),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setBatchDeleting(true);
          const deletedIds = new Set<string>();
          let maxVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
          let failedCount = 0;
          for (const id of ids) {
            const result = await deleteMobileFileTransferItem({ connection, id });
            if (result.ok) {
              deletedIds.add(id);
              maxVersion = Math.max(maxVersion, result.version);
            } else {
              failedCount += 1;
            }
          }
          setBatchDeleting(false);
          if (deletedIds.size > 0) {
            latestVersionByHostRef.current.set(targetHostKey, maxVersion);
            setSyncStateByHost((prevByHost) => {
              const prev = prevByHost[targetHostKey];
              if (!prev) return prevByHost;
              return {
                ...prevByHost,
                [targetHostKey]: {
                  ...prev,
                  version: Math.max(prev.version, maxVersion),
                  items: prev.items.filter((entry) => !deletedIds.has(entry.id)),
                },
              };
            });
          }
          exitDropboxSelectionMode();
          if (failedCount > 0) {
            showFeedback({
              tone: "danger",
              message: m(
                msg("Deleted {deleted} items; {failed} could not be deleted.", {
                  deleted: deletedIds.size,
                  failed: failedCount,
                }),
              ),
            });
          } else {
            showFeedback({
              tone: "default",
              message: m(
                msg("Deleted {count, plural, one {{count} item} other {{count} items}}.", {
                  count: deletedIds.size,
                }),
              ),
            });
          }
        })();
      },
    });
  };

  const handleClear = (scope: "expired" | "all") => {
    if (!connection || !hostKey || clearing) return;
    const targetHostKey = hostKey;
    const executeClear = async () => {
      setClearing(true);
      const result = await clearMobileFileTransferItems({
        connection,
        scope,
      });
      setClearing(false);
      if (!result.ok) {
        showFeedback({ tone: "danger", message: result.error });
        return;
      }
      const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
      latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, result.version));
      if (scope === "all") {
        setSyncStateByHost((prevByHost) => {
          const prev = prevByHost[targetHostKey];
          if (!prev) return prevByHost;
          return {
            ...prevByHost,
            [targetHostKey]: {
              ...prev,
              version: Math.max(prev.version, result.version),
              items: [],
            },
          };
        });
      }
      if (hostKeyRef.current === targetHostKey) {
        await manualRefreshRef.current?.();
      }
      showFeedback({
        tone: "default",
        message:
          scope === "all"
            ? m(
                msg(
                  "Cleared {count, plural, one {{count} transfer item} other {{count} transfer items}}.",
                  { count: result.deletedCount },
                ),
              )
            : result.deletedCount > 0
              ? m(
                  msg(
                    "Cleared {count, plural, one {{count} expired item} other {{count} expired items}}.",
                    { count: result.deletedCount },
                  ),
                )
              : m(msg("No expired items to clear.")),
      });
    };

    if (scope === "all") {
      Dialog.confirm({
        title: m(msg("Clear all transfer items")),
        message: m(
          msg(
            "Delete all files and text snippets saved in the server inbox? This cannot be undone.",
          ),
        ),
        confirmText: m(msg("Clear all")),
        cancelText: m(msg("Cancel")),
        destructive: true,
        onConfirm: () => {
          void executeClear();
        },
      });
      return;
    }

    void executeClear();
  };

  const {
    handleClearAllDownloads,
    handleOpenDownloadedFile,
    handleShareDownloadedFile,
    handleDeleteDownloadedFile,
  } = createFileTransferDownloadActions({
    openingDownloadRef,
    clearingDownloads,
    setFeedback,
    setOpeningDownloadId,
    deletingDownloadId,
    setDeletingDownloadId,
    setPreviewImage,
    setDownloadedFiles,
    setDownloadedTotalBytes,
    downloadedFiles,
    downloadedTotalBytes,
    setClearingDownloads,
    setDownloadSearchDraft,
    setDownloadCategory,
    showFeedback,
    refreshDownloadedFilesNow,
  });

  const hostRoots = currentHost?.roots ?? [];
  const hostCurrentPath = currentHost?.currentPath ?? "";
  const hostParentPath = currentHost?.parentPath ?? null;
  const hostBreadcrumbs = currentHost?.breadcrumbs ?? [];
  const hostEntries = currentHost?.entries ?? [];
  const hostTotalCount = currentHost?.totalCount ?? 0;
  const hostSkippedCount = currentHost?.skippedCount ?? 0;
  const hostRootsLoading = isConnected && currentHost === null;
  const hostListLoading = currentHost?.listLoading === true;
  const hostLoadingMore = currentHost?.loadingMore === true;
  const normalizedHostPath = hostCurrentPath ? normalizePathForCompare(hostCurrentPath) : "";
  const visibleHostEntries =
    hostEntries.length > hostVisibleLimit ? hostEntries.slice(0, hostVisibleLimit) : hostEntries;
  const hostHasMore =
    !currentHost?.listError &&
    !hostListLoading &&
    (hostVisibleLimit < hostEntries.length || currentHost?.hasMore === true);

  const sortedDropboxItems = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const dropboxCategoryCounts = countDropboxItemsByCategory(sortedDropboxItems);
  const filteredDropboxItems = filterDropboxItems(sortedDropboxItems, {
    query: dropboxSearchDraft,
    category: dropboxCategory,
  });
  const dropboxFilterActive = dropboxSearchDraft.trim().length > 0 || dropboxCategory !== "all";
  const visibleDropboxItems = filteredDropboxItems.slice(0, dropboxVisibleLimit);
  const dropboxHasMore = visibleDropboxItems.length < filteredDropboxItems.length;
  const resetDropboxFilters = () => {
    setDropboxSearchDraft("");
    setDropboxCategory("all");
  };
  const toggleSelectAllDropboxItems = () => {
    const visibleIds = filteredDropboxItems.map((entry) => entry.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedDropboxIds.has(id));
    setSelectedDropboxIds(allSelected ? new Set() : new Set(visibleIds));
  };

  const downloadCategoryCounts = countDownloadedFilesByCategory(downloadedFiles);
  const filteredDownloadedFiles = filterDownloadedMobileFiles(downloadedFiles, {
    query: downloadSearchDraft,
    category: downloadCategory,
  });
  const visibleDownloadedFiles =
    filteredDownloadedFiles.length > downloadsVisibleLimit
      ? filteredDownloadedFiles.slice(0, downloadsVisibleLimit)
      : filteredDownloadedFiles;
  const downloadsHasMore = visibleDownloadedFiles.length < filteredDownloadedFiles.length;
  const downloadsFilterActive = downloadSearchDraft.trim().length > 0 || downloadCategory !== "all";
  const downloadsActionBusy =
    openingDownloadId !== null || deletingDownloadId !== null || clearingDownloads;
  const canRefreshCurrentTab = isConnected || activeTab === "downloads";

  const activeDownloadHostPath =
    transferLifecycle.activeDirection === "download" ? transferLifecycle.activeHostPath : null;
  const activeDownloadItemId =
    transferLifecycle.activeDirection === "download" ? transferLifecycle.activeItemId : null;

  const loadMoreDropboxItems = () => {
    if (!dropboxHasMore) return;
    setDropboxVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
  };

  const loadMoreDownloadedFiles = () => {
    if (!downloadsHasMore) return;
    setDownloadsVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
  };

  const listContentContainerStyle: ViewStyle = {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    ...(Platform.OS === "android"
      ? {
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        }
      : {}),
  };

  const listRefreshControl = (
    <RefreshControl
      refreshing={manualRefreshing}
      onRefresh={() => void refreshNow()}
      enabled={canRefreshCurrentTab}
    />
  );

  const tokens = surface.tokens;

  return {
    tokens,
    refreshDownloadedFilesNow,
    handleCancelActiveTransfer,
    handleRetryTransfer,
    handleClearAllDownloads,
    downloadCategoryCounts,
    downloadsFilterActive,
    filteredDownloadedFiles,
    hostRootsLoading,
    hostRoots,
    normalizedHostPath,
    navigateHostDirectory,
    hostBreadcrumbs,
    hostParentPath,
    hostListLoading,
    hostCurrentPath,
    canUpload,
    loadHostDirectoryNow,
    handleHostSortChange,
    hostTotalCount,
    visibleHostEntries,
    hostSkippedCount,
    handleTakePhoto: () => pickUpload(takeTransferPhotoAsync),
    handlePickMedia: () => pickUpload(pickTransferMediaAsync),
    handlePickDocuments: () => pickUpload(pickTransferDocumentsAsync),
    handlePasteText,
    handleSendText,
    activeDownloadHostPath,
    activeDownloadItemId,
    visibleDropboxItems,
    downloadsActionBusy,
    visibleDownloadedFiles,
    canRefreshCurrentTab,
    refreshNow,
    handleClear,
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
    dropboxCategoryCounts,
    filteredDropboxItems,
    dropboxFilterActive,
    resetDropboxFilters,
    dropboxSelectionMode,
    selectedDropboxIds,
    batchDeleting,
    enterDropboxSelectionMode,
    exitDropboxSelectionMode,
    toggleDropboxSelection,
    toggleSelectAllDropboxItems,
    handleBatchDeleteDropboxItems,
  };
}
