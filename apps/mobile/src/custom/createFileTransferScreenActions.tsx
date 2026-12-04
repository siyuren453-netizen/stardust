import { createFileTransferDownloadActions } from "./createFileTransferDownloadActions";
import { shouldApplyTransferList } from "@t3tools/client-runtime/file-transfer/state";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { Keyboard, type ViewStyle, Platform } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import { RefreshControl } from "../components/ui/RefreshControl";
import {
  listDownloadedMobileFiles,
  inferDownloadedFileMimeType,
  countDownloadedFilesByCategory,
  filterDownloadedMobileFiles,
} from "./downloadedFiles";
import {
  type HostFsSort,
  startMobileHostFsRead,
  listMobileHostFsDirectory,
  fetchMobileHostFsRoots,
  listMobileFileTransferItems,
  type FileTransferItem,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  type HostFsEntry,
  sendMobileFileTransferText,
  needsFileTransferFullText,
  fetchMobileFileTransferItemText,
  formatFileTransferSourceLabel,
  deleteMobileFileTransferItem,
  clearMobileFileTransferItems,
} from "./fileTransfer";
import {
  clearFileTransferNotice,
  mergeDropboxItemsForHost,
  type FileTransferUploadEntry,
  startHostFsUploadBatch,
  startHostFsDownload,
  startDropboxUploadBatch,
  startDropboxDownload,
  cancelActiveFileTransfer,
} from "./fileTransferManager";
import {
  type StatusBanner,
  FILE_TRANSFER_LIST_PAGE_SIZE,
  mergeHostFsEntries,
  type TextPreviewPayload,
  normalizePathForCompare,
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
  hostLoadMoreControllerRef,
  hostListControllerRef,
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
  connectionKeyRef,
  downloadsSeqRef,
  setDownloadsLoading,
  setDownloadedFiles,
  setDownloadedTotalBytes,
  setDownloadsLoaded,
  activeTab,
  setManualRefreshing,
  activeEnvironmentId,
  latestVersionByHostRef,
  setSyncStateByHost,
  hostKeyRef,
  retentionDays,
  maxFileBytes,
  transferBusy,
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
  screenBottomInset,
  workspace,
  insets,
  isRainyWindow,
  manualRefreshing,
  surface,
}: ReturnType<typeof useFileTransferScreenData>) {
  const showFeedback = (next: StatusBanner) => {
    clearFileTransferNotice(hostKey);
    setFeedback(next);
  };

  const loadHostDirectoryNow = async (
    targetPath: string,
    query: string,
    sort: HostFsSort,
  ): Promise<void> => {
    if (!connection || !connectionKey || !targetPath) return;
    hostLoadMoreControllerRef.current?.abort();
    const signal = startMobileHostFsRead(hostListControllerRef);
    setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey
        ? {
            ...prev,
            currentPath: targetPath,
            loadingMore: false,
            listLoading: true,
            listError: null,
          }
        : prev,
    );

    const listRes = await listMobileHostFsDirectory({
      connection,
      path: targetPath,
      q: query,
      sort,
      limit: FILE_TRANSFER_LIST_PAGE_SIZE,
      offset: 0,
      signal,
    });
    if (signal.aborted) return;

    setNowMs(Date.now());
    if (listRes.ok) {
      hostPathRef.current = listRes.path;
      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? {
              ...prev,
              currentPath: listRes.path,
              parentPath: listRes.parentPath,
              breadcrumbs: listRes.breadcrumbs,
              entries: listRes.entries,
              totalCount: listRes.totalCount,
              nextCursor: listRes.nextCursor,
              effectiveSort: listRes.effectiveSort,
              skippedCount: listRes.skippedCount,
              hasMore: listRes.hasMore ?? listRes.entries.length < listRes.totalCount,
              loadingMore: false,
              listLoading: false,
              listError: null,
            }
          : prev,
      );
    } else {
      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, loadingMore: false, listLoading: false, listError: listRes.error }
          : prev,
      );
    }
  };

  const loadMoreHostFsEntries = () => {
    if (!currentHost || currentHost.listLoading || currentHost.loadingMore || currentHost.listError)
      return;
    if (hostVisibleLimit < currentHost.entries.length) {
      setHostVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
      return;
    }
    if (!connection || !connectionKey || !currentHost.hasMore || !currentHost.currentPath) {
      return;
    }
    const targetPath = currentHost.currentPath;
    const nextOffset = currentHost.entries.length;
    hostLoadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    hostLoadMoreControllerRef.current = controller;

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey && prev.currentPath === targetPath
        ? { ...prev, loadingMore: true }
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
            ? { ...prev, loadingMore: false, listError: listRes.error }
            : prev,
        );
      }
    });
  };

  const navigateHostDirectory = (nextPath: string) => {
    if (!nextPath) return;
    void Haptics.selectionAsync();
    hostPathRef.current = nextPath;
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

  const reloadHostRootsAndDirectory = async () => {
    if (!connection || !connectionKey) return;
    const targetConnectionKey = connectionKey;
    const signal = startMobileHostFsRead(hostListControllerRef);
    const rootsRes = await fetchMobileHostFsRoots({ connection, signal });
    if (signal.aborted || !mountedRef.current || connectionKeyRef.current !== targetConnectionKey) {
      return;
    }
    if (!rootsRes.ok) {
      setHostState({
        connectionKey: targetConnectionKey,
        roots: [],
        rootsLoaded: true,
        rootsError: rootsRes.error,
        currentPath: "",
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
        hasMore: false,
        loadingMore: false,
        listLoading: false,
        listError: null,
      });
      return;
    }
    const targetPath = hostPathRef.current || rootsRes.defaultPath;
    hostPathRef.current = targetPath;
    setHostState((prev) => ({
      connectionKey: targetConnectionKey,
      roots: rootsRes.roots,
      rootsLoaded: true,
      rootsError: null,
      currentPath: targetPath,
      parentPath: prev?.connectionKey === targetConnectionKey ? prev.parentPath : null,
      breadcrumbs: prev?.connectionKey === targetConnectionKey ? prev.breadcrumbs : [],
      entries: prev?.connectionKey === targetConnectionKey ? prev.entries : [],
      totalCount: prev?.connectionKey === targetConnectionKey ? prev.totalCount : 0,
      skippedCount: prev?.connectionKey === targetConnectionKey ? prev.skippedCount : 0,
      hasMore: prev?.connectionKey === targetConnectionKey ? prev.hasMore : false,
      loadingMore: false,
      listLoading: targetPath.length > 0,
      listError: null,
    }));
    if (targetPath) {
      await loadHostDirectoryNow(targetPath, hostQueryRef.current, hostSortRef.current);
    }
  };

  const refreshDownloadedFilesNow = async () => {
    const seq = downloadsSeqRef.current + 1;
    downloadsSeqRef.current = seq;
    setDownloadsLoading(true);
    const snapshot = await listDownloadedMobileFiles();
    if (downloadsSeqRef.current !== seq) return;
    setNowMs(Date.now());
    setDownloadedFiles(snapshot.files);
    setDownloadedTotalBytes(snapshot.totalBytes);
    setDownloadsLoaded(true);
    setDownloadsLoading(false);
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
      if (hostPathRef.current) {
        await loadHostDirectoryNow(hostPathRef.current, hostQueryRef.current, hostSortRef.current);
      } else {
        await reloadHostRootsAndDirectory();
      }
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

  const uploadBatchToHostDir = (
    targetDir: string,
    entries: ReadonlyArray<FileTransferUploadEntry>,
  ) => {
    if (!connection || !targetDir || entries.length === 0 || transferBusy) return;
    setFeedback(null);
    startHostFsUploadBatch({
      connection,
      environmentId: activeEnvironmentId,
      targetDir,
      entries,
      maxFileBytes: MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
    });
  };

  const handleHostUploadDocuments = async () => {
    const targetDir = currentHost?.currentPath;
    if (!isConnected || transferBusy || !targetDir) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatchToHostDir(targetDir, assets);
    }
  };

  const handleHostUploadMedia = async () => {
    const targetDir = currentHost?.currentPath;
    if (!isConnected || transferBusy || !targetDir) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatchToHostDir(targetDir, assets);
    }
  };

  const handleDownloadHostFileAndShare = (entry: HostFsEntry) => {
    if (!connection || transferBusy || entry.kind !== "file") return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startHostFsDownload({
      connection,
      environmentId: activeEnvironmentId,
      entry,
      mimeType: inferDownloadedFileMimeType(entry.name),
    });
  };

  const uploadBatch = (entries: ReadonlyArray<FileTransferUploadEntry>) => {
    if (!connection || entries.length === 0 || transferBusy) return;
    setFeedback(null);
    startDropboxUploadBatch({
      connection,
      environmentId: activeEnvironmentId,
      entries,
      maxFileBytes,
      sourceClient,
    });
  };

  const handlePickDocuments = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handlePickMedia = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handleTakePhoto = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await takeTransferPhotoAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handlePasteText = async () => {
    if (!isConnected || sendingText) return;
    const clipboard = await readClipboardTextSafely();
    if (!clipboard.ok) {
      showFeedback({ tone: "danger", message: "读取剪贴板失败，请手动粘贴。" });
      return;
    }
    if (clipboard.text.trim().length === 0) {
      showFeedback({ tone: "default", message: "剪贴板里还没有文字内容。" });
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
    showFeedback({ tone: "default", message: "文字已发送，已同步到其他设备。" });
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
      showFeedback({ tone: "danger", message: "当前未连接任何环境。" });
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
      showFeedback({ tone: "danger", message: "写入剪贴板失败，请重试。" });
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
      showFeedback({ tone: "danger", message: "写入剪贴板失败，请重试。" });
      return;
    }
    markCopiedTextItem(payload.id);
  };

  const handleDownloadAndShare = (item: FileTransferItem) => {
    if (!connection || transferBusy) return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startDropboxDownload({
      connection,
      environmentId: activeEnvironmentId,
      item,
    });
  };

  const handleCancelActiveTransfer = () => {
    void Haptics.selectionAsync();
    cancelActiveFileTransfer(hostKey);
  };

  const handleDeleteItem = (item: FileTransferItem) => {
    if (!connection || !hostKey || deletingId !== null) return;
    const targetHostKey = hostKey;
    void Haptics.selectionAsync();
    const executeDelete = async () => {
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
      showFeedback({ tone: "default", message: `已删除「${item.name}」。` });
    };
    void executeDelete();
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
            ? `已清空 ${result.deletedCount} 条互传记录。`
            : result.deletedCount > 0
              ? `已清理 ${result.deletedCount} 条过期记录。`
              : "当前没有已过期的记录。",
      });
    };

    if (scope === "all") {
      Dialog.confirm({
        title: "清空全部互传记录",
        message: "确定要删除服务端保存的所有互传文件和文字吗？此操作不可撤销。",
        confirmText: "清空全部",
        cancelText: "取消",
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
    openingDownloadId,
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
    hostVisibleLimit < hostEntries.length ||
    (currentHost?.hasMore === true && hostEntries.length < hostTotalCount);

  const visibleDropboxItems =
    items.length > dropboxVisibleLimit ? items.slice(0, dropboxVisibleLimit) : items;
  const dropboxHasMore = visibleDropboxItems.length < items.length;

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

  const effectiveBottomClearance = Math.max(screenBottomInset, workspace?.bottomClearance ?? 0);
  const effectiveBottomPadding = Math.max(insets.bottom + 28, effectiveBottomClearance + 24, 36);

  const listContentContainerStyle: ViewStyle = {
    paddingHorizontal: isRainyWindow ? 0 : 16,
    paddingTop: isRainyWindow ? 2 : 10,
    paddingBottom: effectiveBottomPadding,
    ...(Platform.OS === "android"
      ? {
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        }
      : {}),
  };

  const iosBottomContentInset = undefined;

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
    handleHostUploadDocuments,
    handleHostUploadMedia,
    loadHostDirectoryNow,
    handleHostSortChange,
    hostTotalCount,
    visibleHostEntries,
    hostSkippedCount,
    handleTakePhoto,
    handlePickMedia,
    handlePickDocuments,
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
  };
}
