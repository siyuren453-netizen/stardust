import { shouldApplyTransferList } from "@t3tools/client-runtime/file-transfer/state";
import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";
import { useState, useRef, useEffect, useEffectEvent } from "react";
import { Platform, AppState } from "react-native";
import type { FilePreviewSource } from "../components/ui/FilePreviewModal";
import { m } from "../i18n/messages";
import {
  type DownloadedMobileFile,
  type DownloadedFileCategory,
  listDownloadedMobileFiles,
} from "./downloadedFiles";
import {
  resolveMobileSourceClient,
  type HostFsSort,
  startMobileHostFsRead,
  fetchMobileHostFsRoots,
  listMobileHostFsDirectory,
  listMobileFileTransferItems,
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  subscribeTransferList,
  type MobileFileTransferListResult,
} from "./fileTransfer";
import {
  resolveFileTransferEnvironmentId,
  resolveFileTransferHostKey,
  useFileTransferLifecycleSnapshotForHost,
  type ScopedDropboxStateMap,
  subscribeFileTransferCompletion,
  doesFileTransferCompletionMatchHost,
  applyFileTransferCompletionToDropboxStates,
  clearFileTransferNotice,
  resumeInterruptedUploadsForHost,
} from "./fileTransferManager";
import { useFileTransferHostState, useFileTransferTextDraft } from "./useFileTransferTextDraft";
import {
  resolveSurfacePalette,
  type ActiveTab,
  type DropboxFilterCategory,
  type HostFsState,
  FILE_TRANSFER_LIST_PAGE_SIZE,
  type TextPreviewPayload,
  type StatusBanner,
  HOST_SEARCH_DEBOUNCE_MS,
  type FileTransferScreenProps,
} from "./fileTransferScreenPresentation";
import { markFileTransferItemsSeen } from "./useFileTransferBadge";
import { openOrShareTransferLocalFileAsync } from "./fileTransferScreenPlatform";

let lastSelectedFileTransferTab: ActiveTab = "dropbox";
const EMPTY_DROPBOX_SELECTION: ReadonlySet<string> = new Set<string>();

export function useFileTransferScreenData(props: FileTransferScreenProps) {
  const isFocused = useIsFocused();
  const isRainyWindow = props.isRainyWindow === true;
  const surface = resolveSurfacePalette(isRainyWindow, props.appearance);
  const sourceClient = resolveMobileSourceClient(Platform.OS);
  const connection = props.connection;
  const activeEnvironmentId = resolveFileTransferEnvironmentId(
    props.selectedEnvironmentId,
    connection,
  );
  const hostKey = resolveFileTransferHostKey(props.selectedEnvironmentId, connection);
  const transferLifecycle = useFileTransferLifecycleSnapshotForHost(hostKey);
  const connectionKey = connection
    ? `${hostKey ?? ""}\0${connection.httpBaseUrl}\0${connection.authorizationHeader ?? connection.bearerToken ?? ""}`
    : null;

  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => lastSelectedFileTransferTab);
  const setActiveTab = (nextTab: ActiveTab) => {
    lastSelectedFileTransferTab = nextTab;
    setActiveTabState(nextTab);
  };
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [syncStateByHost, setSyncStateByHost] = useState<ScopedDropboxStateMap>({});
  const [hostState, setHostState] = useState<HostFsState | null>(null);
  const [hostSort, setHostSort] = useState<HostFsSort>("mtime");
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
  const [hostVisibleLimit, setHostVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [dropboxVisibleLimit, setDropboxVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [downloadsVisibleLimit, setDownloadsVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [manualRefreshing, setManualRefreshing] = useFileTransferHostState(hostKey, false);
  const { textDraft, setTextDraft, sendingText, beginSend, finishSend } =
    useFileTransferTextDraft(hostKey);
  const [deletingId, setDeletingId] = useFileTransferHostState<string | null>(hostKey, null);
  const [clearing, setClearing] = useFileTransferHostState(hostKey, false);
  const [copiedId, setCopiedId] = useFileTransferHostState<string | null>(hostKey, null);
  const [loadingTextId, setLoadingTextId] = useFileTransferHostState<string | null>(hostKey, null);
  const [previewTextItem, setPreviewTextItem] = useFileTransferHostState<TextPreviewPayload | null>(
    hostKey,
    null,
  );
  const [dropboxSearchDraft, setDropboxSearchDraft] = useFileTransferHostState(hostKey, "");
  const [dropboxCategory, setDropboxCategory] = useFileTransferHostState<DropboxFilterCategory>(
    hostKey,
    "all",
  );
  const [dropboxSelectionMode, setDropboxSelectionMode] = useFileTransferHostState(hostKey, false);
  const [selectedDropboxIds, setSelectedDropboxIds] = useFileTransferHostState<ReadonlySet<string>>(
    hostKey,
    EMPTY_DROPBOX_SELECTION,
  );
  const [batchDeleting, setBatchDeleting] = useFileTransferHostState(hostKey, false);
  const [previewMediaSource, setPreviewMediaSource] = useState<FilePreviewSource | null>(null);
  const [previewingItemId, setPreviewingItemId] = useState<string | null>(null);
  const [feedback, setFeedback, setFeedbackForHost] = useFileTransferHostState<StatusBanner | null>(
    hostKey,
    null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [downloadedFiles, setDownloadedFiles] = useState<ReadonlyArray<DownloadedMobileFile>>([]);
  const [downloadedTotalBytes, setDownloadedTotalBytes] = useState(0);
  const [downloadsLoaded, setDownloadsLoaded] = useState(false);
  const [downloadsLoading, setDownloadsLoading] = useState(false);
  const [downloadsError, setDownloadsError] = useState<string | null>(null);
  const [pickingUpload, setPickingUpload] = useState(false);
  const [downloadSearchDraft, setDownloadSearchDraft] = useState("");
  const [downloadCategory, setDownloadCategory] = useState<DownloadedFileCategory>("all");
  const [openingDownloadId, setOpeningDownloadId] = useState<string | null>(null);
  const [deletingDownloadId, setDeletingDownloadId] = useState<string | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [previewImage, setPreviewImage] = useState<DownloadedMobileFile | null>(null);

  const hostListControllerRef = useRef<AbortController | null>(null);
  const hostLoadMoreControllerRef = useRef<AbortController | null>(null);
  const previewMediaControllerRef = useRef<AbortController | null>(null);
  const textFetchControllersRef = useRef(new Map<string, AbortController>());
  const copiedTimersRef = useRef(new Map<string | null, ReturnType<typeof setTimeout>>());
  const latestVersionByHostRef = useRef<Map<string, number>>(new Map());
  const manualRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const wasAppActiveRef = useRef(AppState.currentState === "active");
  const connectionRef = useRef(connection);
  const hostPathRef = useRef("");
  const hostPathOwnerRef = useRef(hostKey);
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostQueryRef = useRef("");
  const downloadsSeqRef = useRef(0);
  const uploadPickerOpenRef = useRef(false);
  const openingDownloadRef = useRef(false);
  const mountedRef = useRef(true);
  const isFocusedRef = useRef(false);
  const hostKeyRef = useRef<string | null>(null);
  const environmentIdRef = useRef<EnvironmentId | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState so /wait long-polling pauses in background and interrupted chunked uploads resume automatically on foreground return
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const nextActive = nextState === "active";
      const returningFromBackground = nextActive && !wasAppActiveRef.current;
      wasAppActiveRef.current = nextActive;
      setAppActive(nextActive);
      if (
        returningFromBackground &&
        hostKeyRef.current !== null &&
        connectionRef.current !== null
      ) {
        resumeInterruptedUploadsForHost(hostKeyRef.current, connectionRef.current);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears screen-local directory/text/preview controllers and copy-indicator timer on unmount while keeping managed transfers alive
  useEffect(() => {
    mountedRef.current = true;
    const textFetchControllers = textFetchControllersRef.current;
    const copiedTimers = copiedTimersRef.current;
    return () => {
      mountedRef.current = false;
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      hostLoadMoreControllerRef.current?.abort();
      hostLoadMoreControllerRef.current = null;
      previewMediaControllerRef.current?.abort();
      previewMediaControllerRef.current = null;
      for (const controller of textFetchControllers.values()) controller.abort();
      textFetchControllers.clear();
      for (const timer of copiedTimers.values()) clearTimeout(timer);
      copiedTimers.clear();
    };
  }, []);

  const hostDirectoryVisible = activeTab === "host-fs" && isFocused;
  const currentHost =
    hostState !== null && connectionKey !== null && hostState.connectionKey === connectionKey
      ? hostState
      : null;
  const hostRootsReady = currentHost !== null && !currentHost.rootsError;

  const loadHostDirectoryNow = async (
    targetPath: string,
    query: string,
    sort: HostFsSort,
  ): Promise<void> => {
    if (!hostDirectoryVisible || !connection || !connectionKey || !targetPath) return;
    hostPathRef.current = targetPath;
    hostLoadMoreControllerRef.current?.abort();
    hostLoadMoreControllerRef.current = null;
    const signal = startMobileHostFsRead(hostListControllerRef);
    setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey
        ? {
            ...prev,
            currentPath: targetPath,
            ...(prev.currentPath !== targetPath
              ? { entries: [], parentPath: null, breadcrumbs: [], totalCount: 0, skippedCount: 0 }
              : {}),
            loadingMore: false,
            loadMoreError: null,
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

  const reloadHostRootsAndDirectory = async () => {
    if (!hostDirectoryVisible || !connection || !connectionKey) return;
    const targetConnectionKey = connectionKey;
    const signal = startMobileHostFsRead(hostListControllerRef);
    const rootsRes = await fetchMobileHostFsRoots({ connection, signal });
    if (signal.aborted) return;
    if (!rootsRes.ok) {
      setHostState({
        connectionKey: targetConnectionKey,
        roots: [],
        rootsError: rootsRes.error,
        currentPath: "",
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
        hasMore: false,
        loadingMore: false,
        loadMoreError: null,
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
      rootsError: null,
      currentPath: targetPath,
      parentPath: prev?.connectionKey === targetConnectionKey ? prev.parentPath : null,
      breadcrumbs: prev?.connectionKey === targetConnectionKey ? prev.breadcrumbs : [],
      entries: prev?.connectionKey === targetConnectionKey ? prev.entries : [],
      totalCount: prev?.connectionKey === targetConnectionKey ? prev.totalCount : 0,
      skippedCount: prev?.connectionKey === targetConnectionKey ? prev.skippedCount : 0,
      hasMore: prev?.connectionKey === targetConnectionKey ? prev.hasMore : false,
      loadingMore: false,
      loadMoreError: null,
      listLoading: targetPath.length > 0,
      listError: null,
    }));
    if (targetPath) {
      await loadHostDirectoryNow(targetPath, hostQueryRef.current, hostSortRef.current);
    }
  };

  const refreshHostDirectory = async () => {
    if (hostRootsReady && hostPathRef.current) {
      await loadHostDirectoryNow(hostPathRef.current, hostQueryRef.current, hostSortRef.current);
    } else {
      await reloadHostRootsAndDirectory();
    }
  };

  const enterHostDirectory = useEffectEvent(() => {
    if (hostPathOwnerRef.current !== hostKey) {
      hostPathOwnerRef.current = hostKey;
      hostPathRef.current = "";
      hostQueryRef.current = "";
      setHostSearchDraft("");
      setHostSearchQuery("");
      setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
      setDropboxVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
    }
    if (hostDirectoryVisible && connectionKey) {
      void refreshHostDirectory();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads computer files only while their tab is visible and cancels reads when leaving or switching hosts
  useEffect(() => {
    if (hostDirectoryVisible && connectionKey !== null && hostKey !== null) {
      enterHostDirectory();
    }
    return () => {
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      hostLoadMoreControllerRef.current?.abort();
      hostLoadMoreControllerRef.current = null;
    };
  }, [connectionKey, hostDirectoryVisible, hostKey]);

  const searchHostDirectory = useEffectEvent((query: string) => {
    if (!hostPathRef.current) return;
    hostQueryRef.current = query;
    setHostSearchQuery(query);
    void loadHostDirectoryNow(hostPathRef.current, query, hostSortRef.current);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces directory searches only while browsing computer files
  useEffect(() => {
    const trimmed = hostSearchDraft.trim();
    if (
      !hostDirectoryVisible ||
      !connectionKey ||
      !hostRootsReady ||
      trimmed === hostQueryRef.current
    ) {
      return;
    }
    const timer = setTimeout(() => searchHostDirectory(trimmed), HOST_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [connectionKey, hostDirectoryVisible, hostRootsReady, hostSearchDraft]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to dropbox items while the screen is focused and the dropbox tab is open
  useEffect(() => {
    if (
      !isFocused ||
      !appActive ||
      !connection ||
      !connectionKey ||
      !hostKey ||
      activeTab !== "dropbox"
    ) {
      return;
    }

    let cancelled = false;
    const loopController = new AbortController();

    let latestRequest = 0;
    const applyList = (
      result: MobileFileTransferListResult,
      versionAtStart: number | null,
      request: number,
    ): boolean => {
      if (cancelled || loopController.signal.aborted) return false;
      if (request !== latestRequest) return true;
      setNowMs(Date.now());
      if (result.ok) {
        const currentVersion = latestVersionByHostRef.current.get(hostKey) ?? null;
        if (!shouldApplyTransferList(versionAtStart, currentVersion, result.version)) return true;
        latestVersionByHostRef.current.set(hostKey, result.version);
        markFileTransferItemsSeen(hostKey, result.items);
        setSyncStateByHost((prevByHost) => ({
          ...prevByHost,
          [hostKey]: {
            hostKey,
            environmentId: activeEnvironmentId,
            version: result.version,
            retentionDays: result.retentionDays,
            maxFileBytes: result.maxFileBytes,
            items: result.items,
            loaded: true,
            error: null,
          },
        }));
        return true;
      }
      setSyncStateByHost((prevByHost) => {
        const prev = prevByHost[hostKey];
        return {
          ...prevByHost,
          [hostKey]: {
            hostKey,
            environmentId: activeEnvironmentId,
            version: prev?.version ?? 0,
            retentionDays: prev?.retentionDays ?? 7,
            maxFileBytes: prev?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES,
            items: prev?.items ?? [],
            loaded: true,
            error: result.error,
          },
        };
      });
      return false;
    };

    manualRefreshRef.current = async () => {
      latestRequest += 1;
      const request = latestRequest;
      const version = latestVersionByHostRef.current.get(hostKey) ?? null;
      applyList(
        await listMobileFileTransferItems({ connection, signal: loopController.signal }),
        version,
        request,
      );
    };
    const release = subscribeTransferList(connection, (result) => {
      latestRequest += 1;
      applyList(result, latestVersionByHostRef.current.get(hostKey) ?? null, latestRequest);
    });
    return () => {
      release();
      cancelled = true;
      manualRefreshRef.current = null;
      loopController.abort();
    };
  }, [activeEnvironmentId, activeTab, appActive, connection, connectionKey, hostKey, isFocused]);

  const readDownloadedFiles = () => {
    const seq = ++downloadsSeqRef.current;
    return listDownloadedMobileFiles()
      .catch(() => null)
      .then((snapshot) => {
        if (!mountedRef.current || downloadsSeqRef.current !== seq) return;
        setDownloadsLoading(false);
        if (snapshot === null) {
          setDownloadsError(m(msg("Could not load downloads. Refresh to try again.")));
          return;
        }
        setNowMs(Date.now());
        setDownloadedFiles(snapshot.files);
        setDownloadedTotalBytes(snapshot.totalBytes);
        setDownloadsLoaded(true);
        setDownloadsError(null);
      });
  };

  const refreshDownloadedFilesNow = () => {
    setDownloadsLoading(true);
    return readDownloadedFiles();
  };
  const refreshDownloadsOnFocus = useEffectEvent(readDownloadedFiles);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads locally persisted downloads on focus and foreground resume
  useEffect(() => {
    if (isFocused && appActive) void refreshDownloadsOnFocus();
  }, [appActive, isFocused]);

  const currentSync = hostKey !== null ? (syncStateByHost[hostKey] ?? null) : null;

  const items = currentSync?.items ?? [];
  const retentionDays = currentSync?.retentionDays ?? 7;
  const maxFileBytes = currentSync?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES;
  const initialLoading = connection !== null && currentSync === null;
  const isConnected = connection !== null;
  const transferBusy = transferLifecycle.busy;
  const displayFeedback: StatusBanner | null =
    feedback ??
    (transferLifecycle.lastNotice?.status !== "failed" && transferLifecycle.lastNotice
      ? {
          tone: transferLifecycle.lastNotice.tone,
          message: transferLifecycle.lastNotice.message,
        }
      : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors latest focus and connection metadata into refs for module-level transfer completion and foreground resume handlers
  useEffect(() => {
    isFocusedRef.current = isFocused;
    hostKeyRef.current = hostKey;
    environmentIdRef.current = activeEnvironmentId;
    connectionRef.current = connection;
  }, [activeEnvironmentId, connection, hostKey, isFocused]);

  const refreshUploadedHostDirectory = useEffectEvent((path: string) => {
    if (hostDirectoryVisible && hostRootsReady && hostPathRef.current === path) {
      void loadHostDirectoryNow(path, hostQueryRef.current, hostSortRef.current);
    }
  });

  const refreshDownloadsOnCompletion = useEffectEvent(refreshDownloadedFilesNow);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to module-level transfer completions so lists refresh and focused downloads open cleanly
  useEffect(() => {
    return subscribeFileTransferCompletion((event) => {
      if (!mountedRef.current) return;
      const isCurrentHost = doesFileTransferCompletionMatchHost(
        event,
        hostKeyRef.current,
        environmentIdRef.current,
      );
      setFeedbackForHost(event.hostKey, null);

      if (event.addedDropboxItems.length > 0) {
        let maxVersion = latestVersionByHostRef.current.get(event.hostKey) ?? 0;
        for (const record of event.addedDropboxItems) {
          maxVersion = Math.max(maxVersion, record.version);
        }
        latestVersionByHostRef.current.set(event.hostKey, maxVersion);
        if (isCurrentHost) {
          setNowMs(Date.now());
        }
        setSyncStateByHost(
          (prevByHost) =>
            applyFileTransferCompletionToDropboxStates(prevByHost, event, {
              fallbackRetentionDays: 7,
              fallbackMaxFileBytes: MOBILE_FILE_TRANSFER_MAX_BYTES,
            }).nextByHost,
        );
      } else if (event.refreshDropbox && isCurrentHost) {
        void manualRefreshRef.current?.();
      }

      if (isCurrentHost && event.refreshHostDir) {
        refreshUploadedHostDirectory(event.refreshHostDir);
      }

      if (event.refreshDownloads) void refreshDownloadsOnCompletion();

      if (event.downloadedFile) {
        if (isCurrentHost && isFocusedRef.current) {
          void openOrShareTransferLocalFileAsync(event.downloadedFile).then((shareError) => {
            if (!mountedRef.current) return;
            if (shareError) {
              clearFileTransferNotice(event.hostKey);
              const savedWhere =
                Platform.OS === "android" ? m(msg("Downloads/Glimmer")) : m(msg("Downloads"));
              setFeedbackForHost(event.hostKey, {
                tone: "danger",
                message: m(
                  msg("Saved to {location}, but could not open the system sheet: {error}", {
                    location: savedWhere,
                    error: shareError,
                  }),
                ),
              });
              return;
            }
            if (hostKeyRef.current === event.hostKey && isFocusedRef.current) {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
          });
        }
        return;
      }

      if (event.status === "completed" && isCurrentHost && isFocusedRef.current) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    });
  }, [setFeedbackForHost]);

  return {
    hostKey,
    setFeedback,
    connection,
    connectionKey,
    hostDirectoryVisible,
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
    loadHostDirectoryNow,
    refreshHostDirectory,
    refreshDownloadedFilesNow,
    downloadsError,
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
    isRainyWindow,
    manualRefreshing,
    surface,
    props,
    setActiveTab,
    downloadsLoading,
    downloadsLoaded,
    hostSearchDraft,
    hostSearchQuery,
    textDraft,
    currentSync,
    initialLoading,
    nowMs,
    copiedId,
    displayFeedback,
    previewImage,
    previewTextItem,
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
    previewMediaSource,
    setPreviewMediaSource,
    previewingItemId,
    setPreviewingItemId,
    previewMediaControllerRef,
  };
}
