import { shouldApplyTransferList } from "@t3tools/client-runtime/file-transfer/state";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { useStableCallback } from "../hooks/useStableCallback";
import { observeResize } from "../lib/observeResize";
import {
  type FileTransferItem,
  DEFAULT_MAX_FILE_BYTES,
  type FileTransferConnectionState,
  type HostFsRoot,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsSort,
  fetchFileTransferItemText,
  listFileTransferItems,
  searchHostFs,
  listHostFsDirectory,
  fetchHostFsRoots,
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  createHostFsFolder,
  renameHostFsEntry,
} from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";
import { insertTextIntoActiveComposer } from "./activeComposerRegistry";
import { type MultiHostEnvironmentsResult } from "./multiHostEnvironments";
import {
  enqueueWebDropboxUploads,
  enqueueWebHostUploads,
  startWebHostDownload,
} from "./webFileTransferManager";
import { shouldSkipHostFsSearchEntry } from "./webFileTransferHelpers";
import { type TransferToast } from "./FileTransferRows";
import {
  readNowMs,
  DROPBOX_ITEMS_INITIAL_LIMIT,
  type DragZone,
  type ImagePreviewState,
  HOST_ENTRIES_INITIAL_LIMIT,
  WIDE_SPLIT_BREAKPOINT_PX,
  showHostEntry,
  type ActiveTab,
} from "./fileTransferPagePresentation";

export function useFileTransferHostData({
  effectiveEnvironmentId,
  allTargets,
  labelById,
  activeTab,
  onSwitchTab,
  onSelectHost,
  inactiveHost,
  keepAliveHidden,
  isCurrentHost,
  notifyHost,
}: Pick<MultiHostEnvironmentsResult, "allTargets" | "labelById"> & {
  readonly effectiveEnvironmentId: EnvironmentId | null;
  readonly activeTab: ActiveTab;
  readonly onSwitchTab: (tab: ActiveTab) => void;
  readonly onSelectHost: (environmentId: EnvironmentId) => void;
  readonly inactiveHost: boolean;
  readonly keepAliveHidden: boolean;
  readonly isCurrentHost: (environmentId: EnvironmentId | null) => boolean;
  readonly notifyHost: (environmentId: EnvironmentId | null, notice: TransferToast) => void;
}) {
  const { locale, t } = useFileTransferText();
  const notify = (notice: TransferToast) => notifyHost(effectiveEnvironmentId, notice);

  const fileInputId = useId();
  const hostUploadInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hostUploadInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const hostScrollRef = useRef<HTMLDivElement | null>(null);
  const dropboxScrollRef = useRef<HTMLDivElement | null>(null);

  const [isWideSplit, setIsWideSplit] = useState(true);
  const [nowMs, setNowMs] = useState(readNowMs);

  // Dropbox ("中转箱") state
  const [items, setItems] = useState<readonly FileTransferItem[]>([]);
  const [retentionDays, setRetentionDays] = useState(7);
  const [maxFileBytes, setMaxFileBytes] = useState(DEFAULT_MAX_FILE_BYTES);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<FileTransferConnectionState>("connecting");
  const [dropboxVisibleLimit, setDropboxVisibleLimit] = useState(DROPBOX_ITEMS_INITIAL_LIMIT);

  const [textDraft, setTextDraft] = useState("");
  const [sendingText, setSendingText] = useState(false);
  const [pastingClipboard, setPastingClipboard] = useState(false);

  const [draggingZone, setDraggingZone] = useState<DragZone>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTextIds, setExpandedTextIds] = useState<ReadonlySet<string>>(() => new Set());
  const [loadedTextById, setLoadedTextById] = useState<Readonly<Record<string, string>>>({});
  const [loadingTextIds, setLoadingTextIds] = useState<ReadonlySet<string>>(() => new Set());
  const [busyItemIds, setBusyItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const [clearingScope, setClearingScope] = useState<"expired" | "all" | null>(null);
  const [clearAllDialogOpen, setClearAllDialogOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState<ImagePreviewState | null>(null);

  // Host filesystem ("电脑文件") state
  const [hostRoots, setHostRoots] = useState<readonly HostFsRoot[]>([]);
  const [hostRootsLoading, setHostRootsLoading] = useState(true);
  const [hostRootsError, setHostRootsError] = useState<string | null>(null);
  const [hostPath, setHostPath] = useState("");
  const [hostParentPath, setHostParentPath] = useState<string | null>(null);
  const [hostBreadcrumbs, setHostBreadcrumbs] = useState<readonly HostFsBreadcrumb[]>([]);
  const [hostEntries, setHostEntries] = useState<readonly HostFsEntry[]>([]);
  const [hostTotalCount, setHostTotalCount] = useState(0);
  const [hostSkippedCount, setHostSkippedCount] = useState(0);
  const [hostListLoading, setHostListLoading] = useState(false);
  const [hostListError, setHostListError] = useState<string | null>(null);
  const [hostSort, setHostSort] = useState<HostFsSort>("mtime");
  const [hostEffectiveSort, setHostEffectiveSort] = useState<HostFsSort>();
  const [hostNextCursor, setHostNextCursor] = useState<string>();
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
  const [hostRecursiveSearch, setHostRecursiveSearch] = useState(false);
  const [hostSearchTruncated, setHostSearchTruncated] = useState(false);
  const [hostSearchScannedCount, setHostSearchScannedCount] = useState(0);
  const [hostPreviewEntry, setHostPreviewEntry] = useState<HostFsEntry | null>(null);
  const [mkdirDialogOpen, setMkdirDialogOpen] = useState(false);
  const [mkdirNameDraft, setMkdirNameDraft] = useState("");
  const [mkdirSubmitting, setMkdirSubmitting] = useState(false);
  const [renameTarget, setRenameTarget] = useState<HostFsEntry | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [hostRenderWindow, setHostRenderWindow] = useState<{
    readonly key: string;
    readonly count: number;
  }>({ key: "", count: HOST_ENTRIES_INITIAL_LIMIT });

  const listAbortRef = useRef<AbortController | null>(null);
  const hostRootsAbortRef = useRef<AbortController | null>(null);
  const hostListAbortRef = useRef<AbortController | null>(null);
  const hostDragDepthRef = useRef(0);
  const dropboxDragDepthRef = useRef(0);
  const loadedTextByIdRef = useRef<Readonly<Record<string, string>>>({});
  const textFetchInFlightRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const textFetchAbortRef = useRef<AbortController | null>(null);
  const sendingTextRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);
  const maxFileBytesRef = useRef(DEFAULT_MAX_FILE_BYTES);
  const lastSyncedVersionRef = useRef<number | null>(null);
  const hostPathRef = useRef("");
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostSearchQueryRef = useRef("");
  const hostRecursiveSearchRef = useRef(false);
  const isWideSplitRef = useRef(true);
  const initializedRef = useRef(false);
  const hostRootsLoadedRef = useRef(false);
  const envOption = effectiveEnvironmentId ? { environmentId: effectiveEnvironmentId } : {};

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks workspace width via ResizeObserver while visible to switch cleanly between side-by-side split (>= 900px) and narrow two-tab mode.
  useEffect(() => {
    if (keepAliveHidden) return;
    const element = workspaceRef.current;
    if (!element) return;
    const sync = (width: number) => {
      if (width <= 0) return;
      const next = width >= WIDE_SPLIT_BREAKPOINT_PX;
      isWideSplitRef.current = next;
      setIsWideSplit((previous) => (previous === next ? previous : next));
    };
    sync(element.clientWidth);
    return observeResize(element, (entries) => {
      const entry = entries[0];
      if (entry) sync(entry.contentRect.width);
    });
  }, [keepAliveHidden]);

  const setItemBusy = (id: string, busy: boolean) => {
    setBusyItemIds((current) => {
      const next = new Set(current);
      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const setTextLoading = (id: string, busy: boolean) => {
    setLoadingTextIds((current) => {
      const next = new Set(current);
      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const pruneLoadedTexts = (validIds: ReadonlySet<string>) => {
    const current = loadedTextByIdRef.current;
    const keys = Object.keys(current);
    if (keys.every((key) => validIds.has(key))) {
      return;
    }
    const next: Record<string, string> = {};
    for (const key of keys) {
      if (validIds.has(key)) {
        next[key] = current[key]!;
      }
    }
    loadedTextByIdRef.current = next;
    setLoadedTextById(next);
  };

  const ensureFullTextLoaded = useStableCallback(
    async (item: FileTransferItem): Promise<string | null> => {
      if (item.textContent !== undefined) {
        return item.textContent;
      }
      const cached = loadedTextByIdRef.current[item.id];
      if (cached !== undefined) {
        return cached;
      }
      if (!item.hasFullText) {
        return item.textPreview ?? item.name;
      }
      const existing = textFetchInFlightRef.current.get(item.id);
      if (existing) {
        return existing;
      }
      const signal = textFetchAbortRef.current?.signal;
      setTextLoading(item.id, true);
      const pending = fetchFileTransferItemText(item.id, { ...envOption, signal }).then(
        (result) => {
          textFetchInFlightRef.current.delete(item.id);
          setTextLoading(item.id, false);
          if (!result.ok) {
            if (!result.aborted) {
              notify({ type: "error", title: result.error });
            }
            return null;
          }
          loadedTextByIdRef.current = {
            ...loadedTextByIdRef.current,
            [item.id]: result.textContent,
          };
          setLoadedTextById((current) => ({
            ...current,
            [item.id]: result.textContent,
          }));
          return result.textContent;
        },
      );
      textFetchInFlightRef.current.set(item.id, pending);
      return pending;
    },
  );

  const fetchItems = useStableCallback(async (mode: "initial" | "manual" | "silent") => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    if (mode === "manual") {
      setRefreshing(true);
    }

    const versionAtStart = lastSyncedVersionRef.current;
    const result = await listFileTransferItems({ ...envOption, signal: controller.signal });
    if (controller.signal.aborted) return;

    setNowMs(readNowMs());
    if (result.ok) {
      const syncedVersion = lastSyncedVersionRef.current;
      if (shouldApplyTransferList(versionAtStart, syncedVersion, result.data.version)) {
        setItems(result.data.items);
        pruneLoadedTexts(new Set(result.data.items.map((item) => item.id)));
        setRetentionDays(result.data.retentionDays);
        setMaxFileBytes(result.data.maxFileBytes);
        maxFileBytesRef.current = result.data.maxFileBytes;
        lastSyncedVersionRef.current = result.data.version;
      }
      setLoadError(null);
    } else if (!result.aborted) {
      setLoadError(result.error);
    }

    if (listAbortRef.current === controller) {
      setLoading(false);
      setRefreshing(false);
    }
  });

  const loadHostDirectory = useStableCallback(
    async (
      targetPath: string,
      query: string,
      sort: HostFsSort,
      recursive?: boolean,
      cursor?: string,
    ) => {
      if (!targetPath) return;
      const effectiveRecursive = recursive ?? hostRecursiveSearchRef.current;
      hostListAbortRef.current?.abort();
      const controller = new AbortController();
      hostListAbortRef.current = controller;

      setHostListLoading(true);
      setHostListError(null);

      if (!cursor) {
        setHostEffectiveSort(undefined);
        setHostNextCursor(undefined);
      }

      const trimmedQuery = query.trim();
      if (effectiveRecursive && trimmedQuery.length > 0) {
        const searchResult = await searchHostFs({
          root: targetPath,
          q: trimmedQuery,
          recursive: true,
          ...envOption,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        setNowMs(readNowMs());
        if (searchResult.ok) {
          const sortedEntries = searchResult.data.entries
            .filter(showHostEntry)
            .sort((left, right) => {
              if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
              if (sort === "name") return left.name.localeCompare(right.name);
              return right.mtimeMs - left.mtimeMs || left.name.localeCompare(right.name);
            });
          setHostEntries(sortedEntries);
          setHostTotalCount(sortedEntries.length);
          setHostSkippedCount(0);
          setHostSearchTruncated(searchResult.data.truncated);
          setHostSearchScannedCount(searchResult.data.scannedCount);
          setHostListError(null);
        } else if (!searchResult.aborted) {
          setHostListError(searchResult.error);
        }

        if (hostListAbortRef.current === controller) {
          setHostListLoading(false);
        }
        return;
      }

      const result = await listHostFsDirectory({
        path: targetPath,
        q: query,
        sort,
        cursor,
        ...envOption,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setNowMs(readNowMs());
      if (result.ok) {
        hostPathRef.current = result.data.path;
        setHostPath(result.data.path);
        setHostParentPath(result.data.parentPath);
        setHostBreadcrumbs(result.data.breadcrumbs);
        const entries = result.data.entries.filter(
          (entry) =>
            showHostEntry(entry) &&
            (trimmedQuery.length === 0 || !shouldSkipHostFsSearchEntry(entry)),
        );
        setHostEntries((previous) => {
          if (!cursor) return entries;
          const paths = new Set(previous.map((entry) => entry.path));
          return [...previous, ...entries.filter((entry) => !paths.has(entry.path))];
        });
        setHostEffectiveSort(result.data.effectiveSort);
        setHostNextCursor(result.data.nextCursor);
        setHostTotalCount(result.data.totalCount);
        setHostSkippedCount(result.data.skippedCount);
        setHostSearchTruncated(false);
        setHostSearchScannedCount(0);
        setHostListError(null);
      } else if (!result.aborted) {
        setHostListError(result.error);
      }

      if (hostListAbortRef.current === controller) {
        setHostListLoading(false);
      }
    },
  );

  const loadHostRoots = useStableCallback(async (navigateToDefault: boolean) => {
    hostRootsAbortRef.current?.abort();
    const controller = new AbortController();
    hostRootsAbortRef.current = controller;

    setHostRootsLoading(true);
    setHostRootsError(null);

    const result = await fetchHostFsRoots({ ...envOption, signal: controller.signal });
    if (controller.signal.aborted) return;

    if (result.ok) {
      hostRootsLoadedRef.current = true;
      setHostRoots(result.data.roots);
      setHostRootsError(null);
      setHostRootsLoading(false);
      if (navigateToDefault && result.data.defaultPath) {
        hostPathRef.current = result.data.defaultPath;
        setHostPath(result.data.defaultPath);
        await loadHostDirectory(
          result.data.defaultPath,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
    } else if (!result.aborted) {
      setHostRootsError(result.error);
      setHostRootsLoading(false);
    }
  });

  const navigateHostDirectory = useStableCallback((nextPath: string) => {
    if (!nextPath) return;
    setHostSearchDraft("");
    setHostSearchQuery("");
    hostSearchQueryRef.current = "";
    setHostSearchTruncated(false);
    setHostSearchScannedCount(0);
    hostPathRef.current = nextPath;
    setHostPath(nextPath);
    void loadHostDirectory(nextPath, "", hostSortRef.current, false);
  });

  const handleHostSortChange = (nextSort: HostFsSort) => {
    if (nextSort === hostSort) return;
    hostSortRef.current = nextSort;
    setHostSort(nextSort);
    if (hostPathRef.current) {
      void loadHostDirectory(
        hostPathRef.current,
        hostSearchQueryRef.current,
        nextSort,
        hostRecursiveSearchRef.current,
      );
    }
  };

  const handleToggleRecursiveSearch = () => {
    const nextRecursive = !hostRecursiveSearch;
    hostRecursiveSearchRef.current = nextRecursive;
    setHostRecursiveSearch(nextRecursive);
    if (hostPathRef.current && hostSearchQueryRef.current.length > 0) {
      void loadHostDirectory(
        hostPathRef.current,
        hostSearchQueryRef.current,
        hostSortRef.current,
        nextRecursive,
      );
    }
  };

  const handleRefresh = () => {
    if (isWideSplit || activeTab === "host-fs") {
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      } else {
        void loadHostRoots(true);
      }
    }
    if (isWideSplit || activeTab === "dropbox") {
      void fetchItems("manual");
    }
  };

  const enqueueFiles = useStableCallback((incomingFiles: readonly File[]) => {
    enqueueWebDropboxUploads(incomingFiles, {
      ...envOption,
      maxFileBytes: maxFileBytesRef.current,
    });
  });

  const enqueueHostFiles = useStableCallback((incomingFiles: readonly File[]) => {
    const targetDir = hostPathRef.current;
    if (incomingFiles.length === 0 || !targetDir) return;
    enqueueWebHostUploads(incomingFiles, {
      ...envOption,
      targetDir,
      maxFileBytes: DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
    });
  });

  const handleDownloadHostEntry = useStableCallback((entry: HostFsEntry) => {
    if (entry.kind !== "file") return;
    startWebHostDownload(entry, envOption);
  });

  const handleSendHostEntryToComposer = useStableCallback((entry: HostFsEntry) => {
    const snippet = entry.path;
    if (!snippet.trim()) return;
    const result = insertTextIntoActiveComposer(snippet, { allowRememberedFallback: true });
    if (result.inserted) {
      notify({
        type: "success",
        title: t("Inserted into composer"),
        description: entry.name,
      });
      return;
    }
    notify({
      type: "info",
      title: t("No active composer target"),
    });
  });

  const handleCreateFolderSubmit = async () => {
    if (mkdirSubmitting || !hostPathRef.current) return;
    const trimmed = mkdirNameDraft.trim();
    if (!trimmed) {
      notify({ type: "info", title: t("New folder empty") });
      return;
    }
    setMkdirSubmitting(true);
    const result = await createHostFsFolder({
      parentPath: hostPathRef.current,
      name: trimmed,
      ...envOption,
    });
    setMkdirSubmitting(false);
    if (result.ok) {
      setMkdirDialogOpen(false);
      setMkdirNameDraft("");
      notify({
        type: "success",
        title: t("New folder created", { name: result.entry.name }),
      });
      void loadHostDirectory(
        hostPathRef.current,
        hostSearchQueryRef.current,
        hostSortRef.current,
        hostRecursiveSearchRef.current,
      );
      return;
    }
    notify({ type: "error", title: result.error });
  };

  const handleOpenRenameDialog = useStableCallback((entry: HostFsEntry) => {
    setRenameTarget(entry);
    setRenameDraft(entry.name);
  });

  const handleRenameSubmit = async () => {
    if (renameSubmitting || !renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      notify({ type: "info", title: t("Rename empty") });
      return;
    }
    if (trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenameSubmitting(true);
    const result = await renameHostFsEntry({
      path: renameTarget.path,
      newName: trimmed,
      ...envOption,
    });
    setRenameSubmitting(false);
    if (result.ok) {
      const renamedName = result.entry.name;
      setRenameTarget(null);
      setRenameDraft("");
      notify({
        type: "success",
        title: t("Rename succeeded", { name: renamedName }),
      });
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
      return;
    }
    notify({ type: "error", title: result.error });
  };

  return {
    sendingTextRef,
    textDraft,
    notify,
    t,
    setSendingText,
    setTextDraft,
    envOption,
    setNowMs,
    lastSyncedVersionRef,
    loadedTextByIdRef,
    setLoadedTextById,
    setItems,
    pastingClipboard,
    setPastingClipboard,
    enqueueFiles,
    isWideSplitRef,
    activeTab,
    enqueueHostFiles,
    textInputRef,
    keepAliveHidden,
    listAbortRef,
    hostRootsAbortRef,
    hostListAbortRef,
    textFetchAbortRef,
    initializedRef,
    loadHostRoots,
    fetchItems,
    hostRootsLoadedRef,
    hostPathRef,
    loadHostDirectory,
    hostSearchQueryRef,
    hostSortRef,
    hostRecursiveSearchRef,
    effectiveEnvironmentId,
    setConnectionState,
    copiedTimerRef,
    hostSearchDraft,
    setHostSearchQuery,
    ensureFullTextLoaded,
    isCurrentHost,
    setCopiedId,
    busyItemIds,
    setItemBusy,
    setImagePreview,
    clearingScope,
    setClearingScope,
    setClearAllDialogOpen,
    hostDragDepthRef,
    dropboxDragDepthRef,
    setDraggingZone,
    expandedTextIds,
    setExpandedTextIds,
    connectionState,
    maxFileBytes,
    isWideSplit,
    hostListLoading,
    hostRootsLoading,
    refreshing,
    hostPath,
    hostBreadcrumbs,
    hostSearchQuery,
    hostSort,
    hostRenderWindow,
    hostEntries,
    hostRoots,
    items,
    dropboxVisibleLimit,
    setHostRenderWindow,
    setDropboxVisibleLimit,
    inactiveHost,
    workspaceRef,
    allTargets,
    onSelectHost,
    labelById,
    handleRefresh,
    onSwitchTab,
    hostScrollRef,
    hostTotalCount,
    hostListError,
    hostSkippedCount,
    hostRootsError,
    navigateHostDirectory,
    hostParentPath,
    setMkdirNameDraft,
    setMkdirDialogOpen,
    hostUploadInputId,
    hostUploadInputRef,
    hostRecursiveSearch,
    setHostSearchDraft,
    setHostSearchTruncated,
    setHostSearchScannedCount,
    handleToggleRecursiveSearch,
    handleHostSortChange,
    hostEffectiveSort,
    hostSearchTruncated,
    hostSearchScannedCount,
    nowMs,
    locale,
    setHostPreviewEntry,
    handleSendHostEntryToComposer,
    handleOpenRenameDialog,
    handleDownloadHostEntry,
    hostNextCursor,
    draggingZone,
    dropboxScrollRef,
    fileInputId,
    fileInputRef,
    sendingText,
    loadError,
    retentionDays,
    loading,
    loadedTextById,
    loadingTextIds,
    copiedId,
    imagePreview,
    hostPreviewEntry,
    mkdirDialogOpen,
    mkdirSubmitting,
    mkdirNameDraft,
    handleCreateFolderSubmit,
    renameTarget,
    renameSubmitting,
    setRenameTarget,
    renameDraft,
    setRenameDraft,
    handleRenameSubmit,
    clearAllDialogOpen,
    notifyHost,
  };
}
