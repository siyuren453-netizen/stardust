/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { shouldApplyTransferList } from "@t3tools/client-runtime/file-transfer/state";
import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useState, useRef, useEffect } from "react";
import { Platform, AppState } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenScrollViewBottomInset } from "../components/ui/ScreenScrollView";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import type { CustomServerConnection } from "./customHttp";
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
  waitForMobileFileTransferChange,
  MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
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
} from "./fileTransferManager";
import { useFileTransferHostState, useFileTransferTextDraft } from "./useFileTransferTextDraft";
import {
  resolveSurfacePalette,
  type ActiveTab,
  type HostFsState,
  FILE_TRANSFER_LIST_PAGE_SIZE,
  type TextPreviewPayload,
  type StatusBanner,
  HOST_SEARCH_DEBOUNCE_MS,
  type FileTransferScreenProps,
} from "./fileTransferScreenPresentation";
import { markFileTransferItemsSeen } from "./useFileTransferBadge";
import { delayWithSignal, openOrShareTransferLocalFileAsync } from "./fileTransferScreenPlatform";

let lastSelectedFileTransferTab: ActiveTab = "dropbox";

export function useFileTransferScreenData(props: FileTransferScreenProps) {
  const gt = useGT();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const screenBottomInset = use(ScreenScrollViewBottomInset);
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
  const [feedback, setFeedback, setFeedbackForHost] = useFileTransferHostState<StatusBanner | null>(
    hostKey,
    null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [downloadedFiles, setDownloadedFiles] = useState<ReadonlyArray<DownloadedMobileFile>>([]);
  const [downloadedTotalBytes, setDownloadedTotalBytes] = useState(0);
  const [downloadsLoaded, setDownloadsLoaded] = useState(false);
  const [downloadsLoading, setDownloadsLoading] = useState(false);
  const [downloadSearchDraft, setDownloadSearchDraft] = useState("");
  const [downloadCategory, setDownloadCategory] = useState<DownloadedFileCategory>("all");
  const [openingDownloadId, setOpeningDownloadId] = useState<string | null>(null);
  const [deletingDownloadId, setDeletingDownloadId] = useState<string | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [previewImage, setPreviewImage] = useState<DownloadedMobileFile | null>(null);

  const hostListControllerRef = useRef<AbortController | null>(null);
  const hostLoadMoreControllerRef = useRef<AbortController | null>(null);
  const textFetchControllersRef = useRef(new Map<string, AbortController>());
  const copiedTimersRef = useRef(new Map<string | null, ReturnType<typeof setTimeout>>());
  const latestVersionByHostRef = useRef<Map<string, number>>(new Map());
  const manualRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const hostPathRef = useRef("");
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostQueryRef = useRef("");
  const downloadsSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const isFocusedRef = useRef(false);
  const connectionRef = useRef<CustomServerConnection | null>(null);
  const connectionKeyRef = useRef<string | null>(null);
  const hostKeyRef = useRef<string | null>(null);
  const environmentIdRef = useRef<EnvironmentId | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState so /wait long-polling pauses in background and immediately syncs on foreground resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears screen-local directory/text controllers and copy-indicator timer on unmount while keeping managed transfers alive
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
      for (const controller of textFetchControllers.values()) controller.abort();
      textFetchControllers.clear();
      for (const timer of copiedTimers.values()) clearTimeout(timer);
      copiedTimers.clear();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads host PC roots and initial directory when connected
  useEffect(() => {
    hostPathRef.current = "";
    hostQueryRef.current = "";
    if (!connection || !connectionKey) {
      return;
    }

    const signal = startMobileHostFsRead(hostListControllerRef);

    const loadInitialHostFs = async () => {
      const rootsRes = await fetchMobileHostFsRoots({
        connection,
        signal,
      });
      if (signal.aborted) return;

      if (!rootsRes.ok) {
        setHostState({
          connectionKey,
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

      const defaultPath = rootsRes.defaultPath;
      hostPathRef.current = defaultPath;
      hostQueryRef.current = "";
      setHostSearchDraft("");
      setHostSearchQuery("");
      setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
      setDropboxVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
      setHostState({
        connectionKey,
        roots: rootsRes.roots,
        rootsLoaded: true,
        rootsError: null,
        currentPath: defaultPath,
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
        hasMore: false,
        loadingMore: false,
        listLoading: defaultPath.length > 0,
        listError: null,
      });

      if (!defaultPath) return;

      const listRes = await listMobileHostFsDirectory({
        connection,
        path: defaultPath,
        sort: hostSortRef.current,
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
            ? {
                ...prev,
                loadingMore: false,
                listLoading: false,
                listError: listRes.error,
              }
            : prev,
        );
      }
    };

    void loadInitialHostFs();

    return () => {
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      hostLoadMoreControllerRef.current?.abort();
      hostLoadMoreControllerRef.current = null;
    };
  }, [connection, connectionKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces host directory search queries before querying server
  useEffect(() => {
    const trimmed = hostSearchDraft.trim();
    if (trimmed === hostQueryRef.current) return;
    if (!connection || !connectionKey || !hostPathRef.current) return;

    const timer = setTimeout(() => {
      hostQueryRef.current = trimmed;
      setHostSearchQuery(trimmed);
      setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);

      hostLoadMoreControllerRef.current?.abort();
      const signal = startMobileHostFsRead(hostListControllerRef);

      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, listLoading: true, loadingMore: false, listError: null }
          : prev,
      );

      void listMobileHostFsDirectory({
        connection,
        path: hostPathRef.current,
        q: trimmed,
        sort: hostSortRef.current,
        limit: FILE_TRANSFER_LIST_PAGE_SIZE,
        offset: 0,
        signal,
      }).then((listRes) => {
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
      });
    }, HOST_SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [connection, connectionKey, hostSearchDraft]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads dropbox items and runs /wait long-polling while screen is focused, app is active, and dropbox tab is open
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
    const fetchLatestList = async (): Promise<boolean> => {
      latestRequest += 1;
      const request = latestRequest;
      const versionAtStart = latestVersionByHostRef.current.get(hostKey) ?? null;
      const result = await listMobileFileTransferItems({
        connection,
        signal: loopController.signal,
      });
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
      await fetchLatestList();
    };

    const runSyncLoop = async () => {
      let backoffMs = 2_000;
      const initialOk = await fetchLatestList();
      if (!initialOk && !cancelled && !loopController.signal.aborted) {
        await delayWithSignal(backoffMs, loopController.signal);
      }

      while (!loopController.signal.aborted) {
        const currentVersion = latestVersionByHostRef.current.get(hostKey) ?? 0;
        const waitResult = await waitForMobileFileTransferChange({
          connection,
          sinceVersion: currentVersion,
          timeoutMs: MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
          signal: loopController.signal,
        });
        if (cancelled || loopController.signal.aborted) break;

        if (waitResult.ok) {
          backoffMs = 2_000;
          const latestKnownVersion = latestVersionByHostRef.current.get(hostKey) ?? 0;
          if (waitResult.changed || waitResult.version !== latestKnownVersion) {
            await fetchLatestList();
          } else {
            setNowMs(Date.now());
          }
          continue;
        }

        if (waitResult.aborted) break;
        const waited = await delayWithSignal(backoffMs, loopController.signal);
        if (!waited || cancelled || loopController.signal.aborted) break;
        backoffMs = Math.min(10_000, backoffMs * 2);
        await fetchLatestList();
      }
    };

    void runSyncLoop();

    return () => {
      cancelled = true;
      manualRefreshRef.current = null;
      loopController.abort();
    };
  }, [activeEnvironmentId, activeTab, appActive, connection, connectionKey, hostKey, isFocused]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads locally persisted downloaded files on focus and foreground resume so offline management and badge count stay accurate
  useEffect(() => {
    if (!isFocused || !appActive) {
      return;
    }
    let cancelled = false;
    const seq = downloadsSeqRef.current + 1;
    downloadsSeqRef.current = seq;

    void listDownloadedMobileFiles()
      .then((snapshot) => {
        if (cancelled || downloadsSeqRef.current !== seq) return;
        setNowMs(Date.now());
        setDownloadedFiles(snapshot.files);
        setDownloadedTotalBytes(snapshot.totalBytes);
        setDownloadsLoaded(true);
        setDownloadsLoading(false);
      })
      .catch(() => {
        if (cancelled || downloadsSeqRef.current !== seq) return;
        setDownloadsLoaded(true);
        setDownloadsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [appActive, isFocused]);

  const currentSync = hostKey !== null ? (syncStateByHost[hostKey] ?? null) : null;
  const currentHost =
    hostState !== null && connectionKey !== null && hostState.connectionKey === connectionKey
      ? hostState
      : null;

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors latest focus and connection metadata into refs for module-level transfer completion subscribers
  useEffect(() => {
    isFocusedRef.current = isFocused;
    connectionRef.current = connection;
    connectionKeyRef.current = connectionKey;
    hostKeyRef.current = hostKey;
    environmentIdRef.current = activeEnvironmentId;
  }, [activeEnvironmentId, connection, connectionKey, hostKey, isFocused]);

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

      const activeConnectionKey = connectionKeyRef.current;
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

      if (
        isCurrentHost &&
        event.refreshHostDir &&
        hostPathRef.current === event.refreshHostDir &&
        connectionRef.current &&
        activeConnectionKey
      ) {
        const activeConnection = connectionRef.current;
        const targetDir = event.refreshHostDir;
        hostLoadMoreControllerRef.current?.abort();
        const signal = startMobileHostFsRead(hostListControllerRef);
        setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
        setHostState((prev) =>
          prev && prev.connectionKey === activeConnectionKey
            ? {
                ...prev,
                currentPath: targetDir,
                loadingMore: false,
                listLoading: true,
                listError: null,
              }
            : prev,
        );
        void listMobileHostFsDirectory({
          connection: activeConnection,
          path: targetDir,
          q: hostQueryRef.current,
          sort: hostSortRef.current,
          limit: FILE_TRANSFER_LIST_PAGE_SIZE,
          offset: 0,
          signal,
        }).then((listRes) => {
          if (!mountedRef.current || signal.aborted) return;
          setNowMs(Date.now());
          if (listRes.ok) {
            hostPathRef.current = listRes.path;
            setHostState((prev) =>
              prev && prev.connectionKey === activeConnectionKey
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
              prev && prev.connectionKey === activeConnectionKey
                ? { ...prev, loadingMore: false, listLoading: false, listError: listRes.error }
                : prev,
            );
          }
        });
      }

      if (event.refreshDownloads) {
        const seq = downloadsSeqRef.current + 1;
        downloadsSeqRef.current = seq;
        setDownloadsLoading(true);
        void listDownloadedMobileFiles()
          .then((snapshot) => {
            if (!mountedRef.current || downloadsSeqRef.current !== seq) return;
            setNowMs(Date.now());
            setDownloadedFiles(snapshot.files);
            setDownloadedTotalBytes(snapshot.totalBytes);
            setDownloadsLoaded(true);
            setDownloadsLoading(false);
          })
          .catch(() => {
            if (!mountedRef.current || downloadsSeqRef.current !== seq) return;
            setDownloadsLoaded(true);
            setDownloadsLoading(false);
          });
      }

      if (event.downloadedFile) {
        if (isCurrentHost && isFocusedRef.current) {
          void openOrShareTransferLocalFileAsync(event.downloadedFile).then((shareError) => {
            if (!mountedRef.current) return;
            if (shareError) {
              clearFileTransferNotice(event.hostKey);
              const savedWhere = Platform.OS === "android" ? "系统下载/Glimmer" : "「已下载」列表";
              setFeedbackForHost(event.hostKey, {
                tone: "danger",
                message: `文件已保存到${savedWhere}，但调起系统打开失败：${shareError}`,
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
    props,
    setActiveTab,
    gt,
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
  };
}
