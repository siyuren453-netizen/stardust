import {
  ArrowUpDownIcon,
  CheckIcon,
  ChevronRightIcon,
  ClipboardIcon,
  CopyIcon,
  CornerLeftUpIcon,
  DownloadIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileCode2Icon,
  FileIcon,
  FileImageIcon,
  FileTextIcon,
  FileVideoIcon,
  FolderIcon,
  FolderOpenIcon,
  HardDriveIcon,
  HomeIcon,
  InboxIcon,
  MonitorIcon,
  PackageIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import {
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  clearFileTransferItems,
  deleteFileTransferItem,
  downloadFileTransferItem,
  downloadHostFsFile,
  extractClipboardTransferPayload,
  fetchFileTransferItemText,
  fetchHostFsRoots,
  formatFileTransferBytes,
  formatFileTransferRemainingExpiry,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  formatHostFsModifiedTime,
  listFileTransferItems,
  listHostFsDirectory,
  resolveFileTransferImageSrc,
  revealFileTransferItem,
  sendFileTransferText,
  subscribeFileTransferEvents,
  uploadFileTransferFile,
  uploadHostFsFile,
  type FileTransferConnectionState,
  type FileTransferItem,
  type FileTransferUploadHandle,
  type HostFsBreadcrumb,
  type HostFsDownloadHandle,
  type HostFsDownloadProgress,
  type HostFsEntry,
  type HostFsRoot,
  type HostFsSort,
  type HostFsUploadHandle,
} from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";

const MAX_CONCURRENT_UPLOADS = 2;
const LONG_TEXT_EXPAND_THRESHOLD = 180;
const COPIED_BADGE_DURATION_MS = 1_800;
const HOST_SEARCH_DEBOUNCE_MS = 200;

type ActiveTab = "host-fs" | "dropbox";

interface UploadQueueTask {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly loadedBytes: number;
  readonly percent: number;
  readonly status: "queued" | "uploading" | "error";
  readonly error?: string | undefined;
}

interface PendingUploadEntry {
  readonly id: string;
  readonly file: File;
}

interface PendingHostUploadEntry {
  readonly id: string;
  readonly file: File;
  readonly targetDir: string;
}

interface ActiveHostDownloadState {
  readonly path: string;
  readonly name: string;
  readonly progress: HostFsDownloadProgress;
}

interface ImagePreviewState {
  readonly item: FileTransferItem;
  readonly initialSrc: string | null;
}

function readNowMs(): number {
  return Date.now();
}

function normalizePathForCompare(rawPath: string): string {
  const unified = rawPath.replaceAll("/", "\\").trim();
  if (/^[A-Za-z]:\\?$/u.test(unified)) {
    return `${unified.slice(0, 2).toLowerCase()}\\`;
  }
  return unified.replace(/\\+$/u, "").toLowerCase();
}

function currentFolderLabel(path: string, breadcrumbs: readonly HostFsBreadcrumb[]): string {
  const last = breadcrumbs.at(-1);
  if (last?.name) return last.name;
  const segments = path.split(/[/\\]+/u).filter((segment) => segment.length > 0);
  return segments.at(-1) ?? path;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tagName = target.tagName;
  if (tagName === "TEXTAREA" || tagName === "SELECT") return true;
  if (tagName === "INPUT") {
    const inputType = (target as HTMLInputElement).type.toLowerCase();
    return (
      inputType !== "button" &&
      inputType !== "submit" &&
      inputType !== "checkbox" &&
      inputType !== "radio" &&
      inputType !== "file"
    );
  }
  return false;
}

function mergeTransferItem(
  current: readonly FileTransferItem[],
  incoming: FileTransferItem,
): readonly FileTransferItem[] {
  const withoutExisting = current.filter((item) => item.id !== incoming.id);
  return [incoming, ...withoutExisting];
}

function renderFileTypeIcon(item: FileTransferItem) {
  if (item.kind === "text") {
    return <FileTextIcon aria-hidden className="size-5 text-primary" />;
  }
  const mime = item.mimeType.toLowerCase();
  const lowerName = item.name.toLowerCase();
  if (item.isImage || mime.startsWith("image/")) {
    return <FileImageIcon aria-hidden className="size-5 text-info" />;
  }
  if (mime.startsWith("video/") || /\.(mp4|mov|mkv|webm|avi)$/i.test(lowerName)) {
    return <FileVideoIcon aria-hidden className="size-5 text-info" />;
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(lowerName)) {
    return <FileAudioIcon aria-hidden className="size-5 text-warning" />;
  }
  if (
    mime.includes("zip") ||
    mime.includes("tar") ||
    mime.includes("rar") ||
    mime.includes("7z") ||
    mime.includes("gzip") ||
    /\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lowerName)
  ) {
    return <FileArchiveIcon aria-hidden className="size-5 text-warning" />;
  }
  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("javascript") ||
    mime.includes("typescript") ||
    mime.includes("xml") ||
    /\.(ts|tsx|js|jsx|json|md|py|rs|go|java|c|cpp|h|css|html|yml|yaml|toml|sh|ps1|sql)$/i.test(
      lowerName,
    )
  ) {
    return <FileCode2Icon aria-hidden className="size-5 text-muted-foreground" />;
  }
  return <FileIcon aria-hidden className="size-5 text-muted-foreground" />;
}

function renderHostFsEntryIcon(entry: HostFsEntry) {
  if (entry.kind === "directory") {
    return <FolderIcon aria-hidden className="size-4.5 text-primary" />;
  }
  const lowerName = entry.name.toLowerCase();
  if (entry.isImage) {
    return <FileImageIcon aria-hidden className="size-4.5 text-info" />;
  }
  if (/\.(ipa|apk|aab|exe|msi|dmg|pkg|deb|rpm|appimage)$/i.test(lowerName)) {
    return <PackageIcon aria-hidden className="size-4.5 text-primary" />;
  }
  if (/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(lowerName)) {
    return <FileVideoIcon aria-hidden className="size-4.5 text-info" />;
  }
  if (/\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(lowerName)) {
    return <FileAudioIcon aria-hidden className="size-4.5 text-warning" />;
  }
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz|zst)$/i.test(lowerName)) {
    return <FileArchiveIcon aria-hidden className="size-4.5 text-warning" />;
  }
  if (
    /\.(ts|tsx|js|jsx|json|md|py|rs|go|java|c|cpp|h|css|html|yml|yaml|toml|sh|ps1|sql|txt|log)$/i.test(
      lowerName,
    )
  ) {
    return <FileCode2Icon aria-hidden className="size-4.5 text-muted-foreground" />;
  }
  return <FileIcon aria-hidden className="size-4.5 text-muted-foreground" />;
}

function renderHostRootIcon(root: HostFsRoot) {
  if (root.kind === "drive") {
    return <HardDriveIcon aria-hidden className="size-3.5 shrink-0" />;
  }
  switch (root.id) {
    case "downloads":
      return <DownloadIcon aria-hidden className="size-3.5 shrink-0" />;
    case "desktop":
      return <MonitorIcon aria-hidden className="size-3.5 shrink-0" />;
    case "documents":
      return <FileTextIcon aria-hidden className="size-3.5 shrink-0" />;
    case "home":
      return <HomeIcon aria-hidden className="size-3.5 shrink-0" />;
    default:
      return <FolderIcon aria-hidden className="size-3.5 shrink-0" />;
  }
}

function FileTransferImageThumb({
  item,
  ariaLabel,
  onPreview,
}: {
  readonly item: FileTransferItem;
  readonly ariaLabel: string;
  readonly onPreview: (item: FileTransferItem, src: string | null) => void;
}) {
  const [thumbState, setThumbState] = useState<{
    readonly id: string;
    readonly src: string | null;
    readonly failed: boolean;
  }>({ id: "", src: null, failed: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads authenticated image thumbnail Blob URL and revokes it on unmount or item change.
  useEffect(() => {
    const controller = new AbortController();
    let revokeCurrent: (() => void) | null = null;

    void resolveFileTransferImageSrc(item.id, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) {
        if (result.ok) {
          result.revoke?.();
        }
        return;
      }
      if (result.ok) {
        revokeCurrent = result.revoke;
        setThumbState({ id: item.id, src: result.src, failed: false });
      } else {
        setThumbState({ id: item.id, src: null, failed: true });
      }
    });

    return () => {
      controller.abort();
      revokeCurrent?.();
      revokeCurrent = null;
    };
  }, [item.id]);

  const currentSrc = thumbState.id === item.id ? thumbState.src : null;
  const failed = thumbState.id === item.id && thumbState.failed;

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={() => onPreview(item, currentSrc)}
      className="group relative flex size-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-muted/60 outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:size-13"
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt={item.name}
          loading="lazy"
          className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
        />
      ) : failed ? (
        <FileImageIcon aria-hidden className="size-5 text-muted-foreground" />
      ) : (
        <Spinner size="xs" tone="muted" />
      )}
    </button>
  );
}

function FileTransferImagePreviewDialog({
  preview,
  onClose,
  onDownload,
  onReveal,
  downloading,
}: {
  readonly preview: ImagePreviewState | null;
  readonly onClose: () => void;
  readonly onDownload: (item: FileTransferItem) => void;
  readonly onReveal: (item: FileTransferItem) => void;
  readonly downloading: boolean;
}) {
  const { t } = useFileTransferText();
  const [loaded, setLoaded] = useState<{
    readonly id: string;
    readonly src: string | null;
    readonly failed: boolean;
  }>({ id: "", src: null, failed: false });

  const itemId = preview?.item.id ?? null;
  const initialSrc = preview?.initialSrc ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads full-resolution preview image when not already provided by the thumbnail and revokes Blob URL on close.
  useEffect(() => {
    if (!itemId || initialSrc) {
      return;
    }
    const controller = new AbortController();
    let revokeCurrent: (() => void) | null = null;

    void resolveFileTransferImageSrc(itemId, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) {
        if (result.ok) {
          result.revoke?.();
        }
        return;
      }
      if (result.ok) {
        revokeCurrent = result.revoke;
        setLoaded({ id: itemId, src: result.src, failed: false });
      } else {
        setLoaded({ id: itemId, src: null, failed: true });
      }
    });

    return () => {
      controller.abort();
      revokeCurrent?.();
      revokeCurrent = null;
    };
  }, [itemId, initialSrc]);

  const activeItem = preview?.item ?? null;
  const displaySrc = initialSrc ?? (activeItem && loaded.id === activeItem.id ? loaded.src : null);
  const loadFailed = Boolean(
    activeItem && !initialSrc && loaded.id === activeItem.id && loaded.failed,
  );

  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{activeItem?.name ?? ""}</DialogTitle>
          {activeItem ? (
            <DialogDescription>{formatFileTransferBytes(activeItem.sizeBytes)}</DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="flex min-h-48 items-center justify-center overflow-hidden px-6 pb-4">
          {displaySrc ? (
            <img
              src={displaySrc}
              alt={activeItem?.name ?? ""}
              className="max-h-96 w-auto max-w-full rounded-lg border border-border/60 object-contain"
            />
          ) : loadFailed ? (
            <p className="text-sm text-muted-foreground">{t("Preview image unavailable")}</p>
          ) : (
            <Spinner size="md" tone="muted" />
          )}
        </div>
        {activeItem ? (
          <DialogFooter>
            {isElectron ? (
              <Button variant="outline" size="sm" onClick={() => onReveal(activeItem)}>
                <FolderOpenIcon aria-hidden />
                <span>{t("Open folder")}</span>
              </Button>
            ) : null}
            <Button size="sm" disabled={downloading} onClick={() => onDownload(activeItem)}>
              {downloading ? <Spinner size="xs" /> : <DownloadIcon aria-hidden />}
              <span>{t("Download")}</span>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

export function FileTransferPage() {
  const { locale, t } = useFileTransferText();
  const navigateToMainApp = useNavigateToMainApp();
  const fileInputId = useId();
  const hostUploadInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hostUploadInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>("host-fs");
  const [nowMs, setNowMs] = useState(readNowMs);

  // Dropbox ("中转箱") state
  const [items, setItems] = useState<readonly FileTransferItem[]>([]);
  const [retentionDays, setRetentionDays] = useState(7);
  const [maxFileBytes, setMaxFileBytes] = useState(DEFAULT_MAX_FILE_BYTES);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<FileTransferConnectionState>("connecting");

  const [textDraft, setTextDraft] = useState("");
  const [sendingText, setSendingText] = useState(false);

  const [uploads, setUploads] = useState<readonly UploadQueueTask[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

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
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
  const [hostUploads, setHostUploads] = useState<readonly UploadQueueTask[]>([]);
  const [activeHostDownload, setActiveHostDownload] = useState<ActiveHostDownloadState | null>(
    null,
  );

  const listAbortRef = useRef<AbortController | null>(null);
  const hostRootsAbortRef = useRef<AbortController | null>(null);
  const hostListAbortRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);
  const uploadIdCounterRef = useRef(0);
  const pendingUploadQueueRef = useRef<PendingUploadEntry[]>([]);
  const activeUploadHandlesRef = useRef<Map<string, FileTransferUploadHandle>>(new Map());
  const pendingHostUploadQueueRef = useRef<PendingHostUploadEntry[]>([]);
  const activeHostUploadHandlesRef = useRef<Map<string, HostFsUploadHandle>>(new Map());
  const activeHostDownloadHandlesRef = useRef<Set<HostFsDownloadHandle>>(new Set());
  const loadedTextByIdRef = useRef<Readonly<Record<string, string>>>({});
  const textFetchInFlightRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const textFetchAbortRef = useRef<AbortController | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const maxFileBytesRef = useRef(DEFAULT_MAX_FILE_BYTES);
  const lastSyncedVersionRef = useRef<number | null>(null);
  const hostPathRef = useRef("");
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostSearchQueryRef = useRef("");
  const activeTabRef = useRef<ActiveTab>("host-fs");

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
      const pending = fetchFileTransferItemText(item.id, { signal }).then((result) => {
        textFetchInFlightRef.current.delete(item.id);
        setTextLoading(item.id, false);
        if (!result.ok) {
          if (!result.aborted) {
            toastManager.add({ type: "error", title: result.error });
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
      });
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

    const result = await listFileTransferItems({ signal: controller.signal });
    if (controller.signal.aborted) return;

    setNowMs(readNowMs());
    if (result.ok) {
      setItems(result.data.items);
      pruneLoadedTexts(new Set(result.data.items.map((item) => item.id)));
      setRetentionDays(result.data.retentionDays);
      setMaxFileBytes(result.data.maxFileBytes);
      maxFileBytesRef.current = result.data.maxFileBytes;
      lastSyncedVersionRef.current = result.data.version;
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
    async (targetPath: string, query: string, sort: HostFsSort) => {
      if (!targetPath) return;
      hostListAbortRef.current?.abort();
      const controller = new AbortController();
      hostListAbortRef.current = controller;

      setHostListLoading(true);
      setHostListError(null);

      const result = await listHostFsDirectory({
        path: targetPath,
        q: query,
        sort,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setNowMs(readNowMs());
      if (result.ok) {
        hostPathRef.current = result.data.path;
        setHostPath(result.data.path);
        setHostParentPath(result.data.parentPath);
        setHostBreadcrumbs(result.data.breadcrumbs);
        setHostEntries(result.data.entries);
        setHostTotalCount(result.data.totalCount);
        setHostSkippedCount(result.data.skippedCount);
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

    const result = await fetchHostFsRoots({ signal: controller.signal });
    if (controller.signal.aborted) return;

    if (result.ok) {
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
        );
      }
    } else if (!result.aborted) {
      setHostRootsError(result.error);
      setHostRootsLoading(false);
    }
  });

  const navigateHostDirectory = (nextPath: string) => {
    if (!nextPath) return;
    setHostSearchDraft("");
    setHostSearchQuery("");
    hostSearchQueryRef.current = "";
    hostPathRef.current = nextPath;
    setHostPath(nextPath);
    void loadHostDirectory(nextPath, "", hostSortRef.current);
  };

  const handleHostSortChange = (nextSort: HostFsSort) => {
    if (nextSort === hostSort) return;
    hostSortRef.current = nextSort;
    setHostSort(nextSort);
    if (hostPathRef.current) {
      void loadHostDirectory(hostPathRef.current, hostSearchQueryRef.current, nextSort);
    }
  };

  const handleRefreshActiveTab = () => {
    if (activeTab === "host-fs") {
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
        );
      } else {
        void loadHostRoots(true);
      }
      return;
    }
    void fetchItems("manual");
  };

  const pumpUploadQueue = useStableCallback(function drainUploadQueue() {
    while (
      activeUploadHandlesRef.current.size < MAX_CONCURRENT_UPLOADS &&
      pendingUploadQueueRef.current.length > 0
    ) {
      const nextEntry = pendingUploadQueueRef.current.shift();
      if (!nextEntry) break;

      setUploads((current) =>
        current.map((task) => (task.id === nextEntry.id ? { ...task, status: "uploading" } : task)),
      );

      const handle = uploadFileTransferFile(nextEntry.file, {
        maxFileBytes: maxFileBytesRef.current,
        onProgress: (progress) => {
          setUploads((current) =>
            current.map((task) =>
              task.id === nextEntry.id
                ? {
                    ...task,
                    loadedBytes: progress.loaded,
                    sizeBytes: progress.total,
                    percent: progress.percent,
                  }
                : task,
            ),
          );
        },
      });
      activeUploadHandlesRef.current.set(nextEntry.id, handle);

      void handle.promise.then((result) => {
        activeUploadHandlesRef.current.delete(nextEntry.id);
        if (result.ok) {
          setNowMs(readNowMs());
          lastSyncedVersionRef.current = result.version;
          setItems((current) => mergeTransferItem(current, result.item));
          setUploads((current) => current.filter((task) => task.id !== nextEntry.id));
          toastManager.add({
            type: "success",
            title: t("Upload succeeded", { name: result.item.name }),
          });
        } else if (result.aborted) {
          setUploads((current) => current.filter((task) => task.id !== nextEntry.id));
        } else {
          setUploads((current) =>
            current.map((task) =>
              task.id === nextEntry.id ? { ...task, status: "error", error: result.error } : task,
            ),
          );
          toastManager.add({ type: "error", title: result.error });
        }
        drainUploadQueue();
      });
    }
  });

  const enqueueFiles = useStableCallback((incomingFiles: readonly File[]) => {
    if (incomingFiles.length === 0) return;
    const limit = maxFileBytesRef.current;
    const nextTasks: UploadQueueTask[] = [];

    for (const file of incomingFiles) {
      if (file.size > limit) {
        toastManager.add({
          type: "error",
          title: t("File too large", {
            name: file.name,
            limit: formatFileTransferBytes(limit),
          }),
        });
        continue;
      }
      uploadIdCounterRef.current += 1;
      const id = `upload-${uploadIdCounterRef.current}`;
      pendingUploadQueueRef.current.push({ id, file });
      nextTasks.push({
        id,
        fileName: file.name || "file",
        sizeBytes: file.size,
        loadedBytes: 0,
        percent: 0,
        status: "queued",
      });
    }

    if (nextTasks.length > 0) {
      setUploads((current) => [...nextTasks, ...current]);
      pumpUploadQueue();
    }
  });

  const handleCancelOrDismissUpload = (taskId: string) => {
    pendingUploadQueueRef.current = pendingUploadQueueRef.current.filter(
      (entry) => entry.id !== taskId,
    );
    const activeHandle = activeUploadHandlesRef.current.get(taskId);
    if (activeHandle) {
      activeUploadHandlesRef.current.delete(taskId);
      activeHandle.cancel();
    }
    setUploads((current) => current.filter((task) => task.id !== taskId));
    pumpUploadQueue();
  };

  const pumpHostUploadQueue = useStableCallback(function drainHostUploadQueue() {
    while (
      activeHostUploadHandlesRef.current.size < MAX_CONCURRENT_UPLOADS &&
      pendingHostUploadQueueRef.current.length > 0
    ) {
      const nextEntry = pendingHostUploadQueueRef.current.shift();
      if (!nextEntry) break;

      setHostUploads((current) =>
        current.map((task) => (task.id === nextEntry.id ? { ...task, status: "uploading" } : task)),
      );

      const handle = uploadHostFsFile(nextEntry.file, {
        dir: nextEntry.targetDir,
        maxFileBytes: DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
        onProgress: (progress) => {
          setHostUploads((current) =>
            current.map((task) =>
              task.id === nextEntry.id
                ? {
                    ...task,
                    loadedBytes: progress.loaded,
                    sizeBytes: progress.total,
                    percent: progress.percent,
                  }
                : task,
            ),
          );
        },
      });
      activeHostUploadHandlesRef.current.set(nextEntry.id, handle);

      void handle.promise.then((result) => {
        activeHostUploadHandlesRef.current.delete(nextEntry.id);
        if (result.ok) {
          setHostUploads((current) => current.filter((task) => task.id !== nextEntry.id));
          toastManager.add({
            type: "success",
            title: result.renamedFrom
              ? t("Host upload saved as", { name: result.entry.name })
              : t("Upload succeeded", { name: result.entry.name }),
          });
          if (
            hostPathRef.current &&
            normalizePathForCompare(hostPathRef.current) ===
              normalizePathForCompare(nextEntry.targetDir)
          ) {
            void loadHostDirectory(
              hostPathRef.current,
              hostSearchQueryRef.current,
              hostSortRef.current,
            );
          }
        } else if (result.aborted) {
          setHostUploads((current) => current.filter((task) => task.id !== nextEntry.id));
        } else {
          setHostUploads((current) =>
            current.map((task) =>
              task.id === nextEntry.id ? { ...task, status: "error", error: result.error } : task,
            ),
          );
          toastManager.add({ type: "error", title: result.error });
        }
        drainHostUploadQueue();
      });
    }
  });

  const enqueueHostFiles = useStableCallback((incomingFiles: readonly File[]) => {
    const targetDir = hostPathRef.current;
    if (incomingFiles.length === 0 || !targetDir) return;
    const nextTasks: UploadQueueTask[] = [];

    for (const file of incomingFiles) {
      if (file.size > DEFAULT_HOST_FS_MAX_UPLOAD_BYTES) {
        toastManager.add({
          type: "error",
          title: t("File too large", {
            name: file.name,
            limit: formatFileTransferBytes(DEFAULT_HOST_FS_MAX_UPLOAD_BYTES),
          }),
        });
        continue;
      }
      uploadIdCounterRef.current += 1;
      const id = `host-upload-${uploadIdCounterRef.current}`;
      pendingHostUploadQueueRef.current.push({ id, file, targetDir });
      nextTasks.push({
        id,
        fileName: file.name || "file",
        sizeBytes: file.size,
        loadedBytes: 0,
        percent: 0,
        status: "queued",
      });
    }

    if (nextTasks.length > 0) {
      setHostUploads((current) => [...nextTasks, ...current]);
      pumpHostUploadQueue();
    }
  });

  const handleCancelOrDismissHostUpload = (taskId: string) => {
    pendingHostUploadQueueRef.current = pendingHostUploadQueueRef.current.filter(
      (entry) => entry.id !== taskId,
    );
    const activeHandle = activeHostUploadHandlesRef.current.get(taskId);
    if (activeHandle) {
      activeHostUploadHandlesRef.current.delete(taskId);
      activeHandle.cancel();
    }
    setHostUploads((current) => current.filter((task) => task.id !== taskId));
    pumpHostUploadQueue();
  };

  const cancelActiveHostDownloads = useStableCallback(() => {
    for (const existing of activeHostDownloadHandlesRef.current) {
      existing.cancel();
    }
    activeHostDownloadHandlesRef.current.clear();
  });

  const handleDownloadHostEntry = (entry: HostFsEntry) => {
    if (entry.kind !== "file") return;
    cancelActiveHostDownloads();

    const handle = downloadHostFsFile(entry, {
      onProgress: (progress) => {
        setActiveHostDownload({
          path: entry.path,
          name: entry.name,
          progress,
        });
      },
    });
    activeHostDownloadHandlesRef.current.add(handle);

    void handle.promise.then((result) => {
      if (activeHostDownloadHandlesRef.current.delete(handle)) {
        setActiveHostDownload(null);
      }
      if (!result.ok && !result.aborted) {
        toastManager.add({ type: "error", title: result.error });
      }
    });
  };

  const handleCancelHostDownload = () => {
    cancelActiveHostDownloads();
    setActiveHostDownload(null);
  };

  const handleSendText = async () => {
    const trimmed = textDraft.trim();
    if (!trimmed) {
      toastManager.add({ type: "info", title: t("Text send empty") });
      return;
    }
    if (sendingText) return;
    const draftSnapshot = textDraft;
    setSendingText(true);
    const result = await sendFileTransferText({ text: draftSnapshot });
    setSendingText(false);
    if (result.ok) {
      setNowMs(readNowMs());
      lastSyncedVersionRef.current = result.version;
      if (result.item.textContent === undefined && result.item.hasFullText) {
        loadedTextByIdRef.current = {
          ...loadedTextByIdRef.current,
          [result.item.id]: draftSnapshot,
        };
        setLoadedTextById((current) => ({
          ...current,
          [result.item.id]: draftSnapshot,
        }));
      }
      setItems((current) => mergeTransferItem(current, result.item));
      setTextDraft("");
      toastManager.add({ type: "success", title: t("Text sent") });
    } else {
      toastManager.add({ type: "error", title: result.error });
    }
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSendText();
    }
  };

  const handleGlobalPaste = useStableCallback((event: ClipboardEvent) => {
    if (isEditableElement(document.activeElement)) {
      return;
    }
    const payload = extractClipboardTransferPayload(event.clipboardData, readNowMs());
    if (payload.files.length > 0) {
      event.preventDefault();
      if (activeTabRef.current === "host-fs") {
        enqueueHostFiles(payload.files);
      } else {
        enqueueFiles(payload.files);
      }
      return;
    }

    if (activeTabRef.current !== "dropbox") {
      return;
    }

    const pastedText = payload.text.trim();
    if (!pastedText) return;

    event.preventDefault();
    setTextDraft((current) =>
      current.trim().length > 0 ? `${current}\n${payload.text}` : payload.text,
    );
    textInputRef.current?.focus();
    toastManager.add({ type: "info", title: t("Pasted into text box") });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads host filesystem roots, initial dropbox list, and SSE live updates on mount and tears down active requests on unmount.
  useEffect(() => {
    const abortController = new AbortController();
    textFetchAbortRef.current = abortController;
    void loadHostRoots(true);
    void fetchItems("initial");

    const unsubscribe = subscribeFileTransferEvents({
      signal: abortController.signal,
      onStateChange: setConnectionState,
      onChange: (event) => {
        if (event.type === "change") {
          if (
            event.version !== undefined &&
            lastSyncedVersionRef.current !== null &&
            event.version <= lastSyncedVersionRef.current
          ) {
            return;
          }
          void fetchItems("silent");
        } else if (
          event.type === "ready" &&
          event.version !== undefined &&
          lastSyncedVersionRef.current !== null &&
          event.version > lastSyncedVersionRef.current
        ) {
          void fetchItems("silent");
        }
      },
      onResumeRefresh: () => {
        void fetchItems("silent");
      },
    });

    const activeHandles = activeUploadHandlesRef.current;
    const activeHostHandles = activeHostUploadHandlesRef.current;
    return () => {
      abortController.abort();
      unsubscribe();
      listAbortRef.current?.abort();
      hostRootsAbortRef.current?.abort();
      hostListAbortRef.current?.abort();
      pendingUploadQueueRef.current = [];
      for (const handle of activeHandles.values()) {
        handle.cancel();
      }
      activeHandles.clear();
      pendingHostUploadQueueRef.current = [];
      for (const handle of activeHostHandles.values()) {
        handle.cancel();
      }
      activeHostHandles.clear();
      cancelActiveHostDownloads();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [cancelActiveHostDownloads, fetchItems, loadHostRoots]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounces host directory search queries before issuing server requests.
  useEffect(() => {
    const trimmed = hostSearchDraft.trim();
    if (trimmed === hostSearchQueryRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      hostSearchQueryRef.current = trimmed;
      setHostSearchQuery(trimmed);
      if (hostPathRef.current) {
        void loadHostDirectory(hostPathRef.current, trimmed, hostSortRef.current);
      }
    }, HOST_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hostSearchDraft, loadHostDirectory]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Attaches global clipboard paste listener for instant screenshot/file upload and text snippet capture.
  useEffect(() => {
    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [handleGlobalPaste]);

  const handleSwitchTab = (nextTab: ActiveTab) => {
    activeTabRef.current = nextTab;
    setActiveTab(nextTab);
  };

  const handleCopyTextItem = async (item: FileTransferItem) => {
    let content: string | null = item.textContent ?? loadedTextByIdRef.current[item.id] ?? null;
    if (content === null) {
      content = item.hasFullText
        ? await ensureFullTextLoaded(item)
        : (item.textPreview ?? item.name);
    }
    if (content === null) {
      return;
    }
    const copied = await writeTextToClipboard(content).catch(() => false);
    if (!copied) {
      toastManager.add({ type: "error", title: t("Copy failed") });
      return;
    }
    setCopiedId(item.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copiedTimerRef.current = null;
    }, COPIED_BADGE_DURATION_MS);
  };

  const handleRevealItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await revealFileTransferItem(item.id);
    setItemBusy(item.id, false);
    if (result.ok) {
      toastManager.add({ type: "success", title: t("Reveal succeeded") });
    } else {
      toastManager.add({ type: "error", title: result.error });
    }
  };

  const handleDownloadItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await downloadFileTransferItem(item);
    setItemBusy(item.id, false);
    if (result.ok) return;
    toastManager.add({ type: "error", title: result.error });
  };

  const handleDeleteItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await deleteFileTransferItem(item.id);
    setItemBusy(item.id, false);
    if (result.ok) {
      lastSyncedVersionRef.current = result.version;
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      if (Object.hasOwn(loadedTextByIdRef.current, item.id)) {
        const next = { ...loadedTextByIdRef.current };
        delete next[item.id];
        loadedTextByIdRef.current = next;
        setLoadedTextById(next);
      }
      if (imagePreview?.item.id === item.id) {
        setImagePreview(null);
      }
      toastManager.add({ type: "success", title: t("Delete succeeded") });
    } else {
      toastManager.add({ type: "error", title: result.error });
    }
  };

  const handleClearScope = async (scope: "expired" | "all") => {
    if (clearingScope !== null) return;
    setClearingScope(scope);
    const result = await clearFileTransferItems(scope);
    setClearingScope(null);
    if (result.ok) {
      lastSyncedVersionRef.current = result.version;
      if (scope === "all") {
        setClearAllDialogOpen(false);
        setItems([]);
        loadedTextByIdRef.current = {};
        setLoadedTextById({});
        setImagePreview(null);
        toastManager.add({ type: "success", title: t("Clear all succeeded") });
      } else if (result.deletedCount > 0) {
        toastManager.add({
          type: "success",
          title: t("Clear expired succeeded", { count: result.deletedCount }),
        });
        void fetchItems("silent");
      } else {
        toastManager.add({ type: "info", title: t("Clear expired none") });
      }
    } else {
      toastManager.add({ type: "error", title: result.error });
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;
    if (activeTab === "host-fs") {
      enqueueHostFiles(droppedFiles);
    } else {
      enqueueFiles(droppedFiles);
    }
  };

  const toggleExpandText = (item: FileTransferItem) => {
    const currentlyExpanded = expandedTextIds.has(item.id);
    setExpandedTextIds((current) => {
      const next = new Set(current);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
    if (
      !currentlyExpanded &&
      item.textContent === undefined &&
      item.hasFullText &&
      loadedTextByIdRef.current[item.id] === undefined
    ) {
      void ensureFullTextLoaded(item);
    }
  };

  const statusDotClass =
    connectionState === "connected"
      ? "bg-success"
      : connectionState === "reconnecting"
        ? "bg-warning"
        : "bg-muted-foreground/50";

  const statusLabel =
    connectionState === "connected"
      ? t("Status connected")
      : connectionState === "reconnecting"
        ? t("Status reconnecting")
        : connectionState === "paused"
          ? t("Status paused")
          : t("Status connecting");

  const maxLimitLabel = formatFileTransferBytes(maxFileBytes);
  const headerRefreshing =
    activeTab === "host-fs" ? hostListLoading || hostRootsLoading : refreshing;
  const normalizedHostPath = hostPath ? normalizePathForCompare(hostPath) : "";
  const activeFolderDisplayName = currentFolderLabel(hostPath, hostBreadcrumbs);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="gap-2 border-b border-border/60 bg-card/45 sm:gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <ArrowUpDownIcon aria-hidden className="size-4 shrink-0 text-primary" />
              <h1 className="truncate text-sm font-semibold text-foreground">
                {t("File transfer")}
              </h1>
            </div>
            {activeTab === "dropbox" ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-2xs text-muted-foreground">
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)}
                />
                <span className="hidden sm:inline">{statusLabel}</span>
              </span>
            ) : null}
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={headerRefreshing}
              aria-label={t("Refresh")}
              onClick={handleRefreshActiveTab}
            >
              {headerRefreshing ? <Spinner size="xs" /> : <RefreshCwIcon aria-hidden />}
              <span className="hidden sm:inline">{t("Refresh")}</span>
            </Button>

            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={t("Close file transfer")}
              onClick={() => void navigateToMainApp()}
            >
              <XIcon aria-hidden />
            </Button>
          </div>
        </WorkspacePageHeader>

        {/* Top-level tab switcher */}
        <div className="border-b border-border/60 bg-card/30 px-3 py-2 sm:px-5">
          <div className="mx-auto flex w-full max-w-4xl items-center">
            <div
              role="tablist"
              aria-label={t("File transfer")}
              className="grid w-full grid-cols-2 gap-1 rounded-lg border border-border/70 bg-muted/50 p-0.5 sm:inline-grid sm:w-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "host-fs"}
                onClick={() => handleSwitchTab("host-fs")}
                className={cn(
                  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  activeTab === "host-fs"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <HardDriveIcon aria-hidden className="size-3.5 shrink-0" />
                <span>{t("Tab host files")}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "dropbox"}
                onClick={() => handleSwitchTab("dropbox")}
                className={cn(
                  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  activeTab === "dropbox"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <InboxIcon aria-hidden className="size-3.5 shrink-0" />
                <span>{t("Tab dropbox")}</span>
                {items.length > 0 ? (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs tabular-nums text-muted-foreground">
                    {items.length}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          {/* Tab 1: Host PC Filesystem ("电脑文件") */}
          <div
            className={cn(
              "mx-auto flex w-full max-w-4xl flex-col gap-3 px-3 py-3.5 sm:px-5 sm:py-4",
              activeTab !== "host-fs" && "hidden",
            )}
          >
            {/* Quick-shortcut & drives bar */}
            {hostRootsLoading && hostRoots.length === 0 ? (
              <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                <Spinner size="xs" tone="muted" />
                <span>{t("Host roots loading")}</span>
              </div>
            ) : hostRootsError && hostRoots.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive-foreground">
                <span className="min-w-0 flex-1 break-words">{hostRootsError}</span>
                <Button size="xs" variant="outline" onClick={() => void loadHostRoots(true)}>
                  {t("Retry")}
                </Button>
              </div>
            ) : hostRoots.length > 0 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {hostRoots.map((root) => {
                  const isSelected =
                    normalizedHostPath.length > 0 &&
                    normalizedHostPath === normalizePathForCompare(root.path);
                  return (
                    <button
                      key={root.id}
                      type="button"
                      onClick={() => navigateHostDirectory(root.path)}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/70 bg-card/70 text-foreground hover:border-primary/40 hover:bg-card",
                      )}
                    >
                      {renderHostRootIcon(root)}
                      <span>
                        {root.id === "downloads"
                          ? t("Root downloads")
                          : root.id === "desktop"
                            ? t("Root desktop")
                            : root.id === "documents"
                              ? t("Root documents")
                              : root.id === "home"
                                ? t("Root home")
                                : root.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Breadcrumbs, actions, search & sort */}
            <section className="space-y-2.5 rounded-xl border border-border/70 bg-card/55 p-2.5 sm:p-3">
              {/* Breadcrumb bar */}
              {hostBreadcrumbs.length > 0 ? (
                <nav
                  aria-label={t("Breadcrumb aria")}
                  className="flex items-center gap-1 overflow-x-auto pb-0.5 text-xs"
                >
                  {hostBreadcrumbs.map((crumb, index) => {
                    const isLast = index === hostBreadcrumbs.length - 1;
                    return (
                      <div key={crumb.path} className="flex shrink-0 items-center gap-1">
                        {index > 0 ? (
                          <ChevronRightIcon
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground/60"
                          />
                        ) : null}
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => navigateHostDirectory(crumb.path)}
                          className={cn(
                            "rounded-md px-1.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            isLast
                              ? "cursor-default font-semibold text-foreground"
                              : "cursor-pointer text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                          )}
                        >
                          {crumb.name}
                        </button>
                      </div>
                    );
                  })}
                </nav>
              ) : null}

              {/* Action buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={hostParentPath === null || hostListLoading}
                    onClick={() => {
                      if (hostParentPath !== null) {
                        navigateHostDirectory(hostParentPath);
                      }
                    }}
                  >
                    <CornerLeftUpIcon aria-hidden />
                    <span>{t("Parent folder")}</span>
                  </Button>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    id={hostUploadInputId}
                    ref={hostUploadInputRef}
                    type="file"
                    multiple
                    aria-label={t("Choose host upload files aria")}
                    className="sr-only"
                    onChange={(event) => {
                      const selected = Array.from(event.target.files ?? []);
                      if (selected.length > 0) {
                        enqueueHostFiles(selected);
                      }
                      event.target.value = "";
                    }}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    disabled={!hostPath}
                    onClick={() => hostUploadInputRef.current?.click()}
                  >
                    <UploadIcon aria-hidden />
                    <span>{t("Upload to folder")}</span>
                  </Button>
                </div>
              </div>

              {/* Search & sort */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
                  <SearchIcon
                    aria-hidden
                    className="pointer-events-none absolute left-2.5 z-10 size-3.5 text-muted-foreground"
                  />
                  <div className="min-w-0 flex-1 pl-6">
                    <Input
                      size="compact"
                      type="text"
                      value={hostSearchDraft}
                      aria-label={t("Search folder aria")}
                      placeholder={t("Search folder placeholder")}
                      onChange={(event) => setHostSearchDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && hostPath) {
                          const trimmed = hostSearchDraft.trim();
                          hostSearchQueryRef.current = trimmed;
                          setHostSearchQuery(trimmed);
                          void loadHostDirectory(hostPath, trimmed, hostSort);
                        }
                      }}
                    />
                  </div>
                  {hostSearchDraft.length > 0 ? (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={t("Clear search")}
                      onClick={() => {
                        setHostSearchDraft("");
                        setHostSearchQuery("");
                        hostSearchQueryRef.current = "";
                        if (hostPath) {
                          void loadHostDirectory(hostPath, "", hostSort);
                        }
                      }}
                    >
                      <XIcon aria-hidden />
                    </Button>
                  ) : null}
                </div>

                <div className="inline-grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-border/70 bg-muted/50 p-0.5">
                  <button
                    type="button"
                    aria-pressed={hostSort === "mtime"}
                    onClick={() => handleHostSortChange("mtime")}
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      hostSort === "mtime"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t("Sort latest")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={hostSort === "name"}
                    onClick={() => handleHostSortChange("name")}
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      hostSort === "name"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t("Sort name")}
                  </button>
                </div>
              </div>
            </section>

            {/* Active host-fs upload progress */}
            {hostUploads.length > 0 ? (
              <section className="space-y-2 rounded-xl border border-border/70 bg-card/65 p-3">
                <h2 className="text-xs font-medium text-foreground">
                  {t("Host upload queue heading", { count: hostUploads.length })}
                </h2>
                <div className="space-y-2">
                  {hostUploads.map((task) => {
                    const isError = task.status === "error";
                    return (
                      <div
                        key={task.id}
                        className="rounded-lg border border-border/60 bg-background/70 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-foreground">
                              {task.fileName}
                            </p>
                            <p
                              className={cn(
                                "mt-0.5 text-2xs tabular-nums",
                                isError ? "text-destructive" : "text-muted-foreground",
                              )}
                            >
                              {isError
                                ? (task.error ?? t("Upload failed"))
                                : task.status === "queued"
                                  ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
                                  : `${formatFileTransferBytes(task.loadedBytes)} / ${formatFileTransferBytes(task.sizeBytes)} · ${task.percent}%`}
                            </p>
                          </div>
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => handleCancelOrDismissHostUpload(task.id)}
                          >
                            {isError ? t("Dismiss upload") : t("Cancel upload")}
                          </Button>
                        </div>
                        {!isError ? (
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary transition-[width] duration-150"
                              style={{ width: `${task.percent}%` }}
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Active explicit-auth host download progress */}
            {activeHostDownload ? (
              <section className="rounded-xl border border-primary/40 bg-card/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">
                      {t("Host downloading")} · {activeHostDownload.name}
                    </p>
                    <p className="mt-0.5 text-2xs tabular-nums text-muted-foreground">
                      {formatFileTransferBytes(activeHostDownload.progress.loaded)}
                      {activeHostDownload.progress.total > 0
                        ? ` / ${formatFileTransferBytes(activeHostDownload.progress.total)}`
                        : ""}
                      {activeHostDownload.progress.percent !== null
                        ? ` · ${activeHostDownload.progress.percent}%`
                        : ""}
                    </p>
                  </div>
                  <Button size="xs" variant="ghost-muted" onClick={handleCancelHostDownload}>
                    {t("Cancel download")}
                  </Button>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-150"
                    style={{ width: `${activeHostDownload.progress.percent ?? 25}%` }}
                  />
                </div>
              </section>
            ) : null}

            {/* Host list error */}
            {hostListError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive-foreground">
                <span className="min-w-0 flex-1 break-words">{hostListError}</span>
                {hostPath ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void loadHostDirectory(hostPath, hostSearchQuery, hostSort)}
                  >
                    {t("Retry")}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {/* Host entries list */}
            <section className="space-y-2">
              {hostPath && !hostListError ? (
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {hostSkippedCount > 0
                      ? t("Host summary skipped", {
                          count: hostTotalCount,
                          skipped: hostSkippedCount,
                        })
                      : t("Host summary", { count: hostTotalCount })}
                  </p>
                </div>
              ) : null}

              {hostListLoading && hostEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border/60 bg-card/40 py-14 text-muted-foreground">
                  <Spinner size="md" tone="muted" />
                  <p className="text-xs">{t("Host list loading")}</p>
                </div>
              ) : !hostListError && hostEntries.length === 0 && hostPath ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 bg-card/35 px-4 py-12 text-center">
                  <FolderOpenIcon aria-hidden className="size-6 text-muted-foreground/70" />
                  <p className="text-sm font-medium text-foreground">
                    {hostSearchQuery ? t("Host empty search") : t("Host empty folder")}
                  </p>
                </div>
              ) : hostEntries.length > 0 ? (
                <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card/60">
                  {hostEntries.map((entry) => {
                    const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, nowMs, locale);
                    if (entry.kind === "directory") {
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          onClick={() => navigateHostDirectory(entry.path)}
                          className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3.5"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/75">
                            {renderHostFsEntryIcon(entry)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">
                              {entry.name}
                            </p>
                            <div className="mt-0.5 flex items-center gap-2 text-2xs text-muted-foreground">
                              <span>{t("Folder label")}</span>
                              {modifiedLabel ? (
                                <span className="tabular-nums">{modifiedLabel}</span>
                              ) : null}
                            </div>
                          </div>
                          <ChevronRightIcon
                            aria-hidden
                            className="size-4 shrink-0 text-muted-foreground/70"
                          />
                        </button>
                      );
                    }

                    const isDownloadingThis = activeHostDownload?.path === entry.path;
                    return (
                      <div
                        key={entry.path}
                        className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/30 sm:px-3.5"
                      >
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/75">
                          {renderHostFsEntryIcon(entry)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="break-all text-sm font-medium leading-snug text-foreground sm:truncate">
                            {entry.name}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
                            <span>{formatFileTransferBytes(entry.size)}</span>
                            {modifiedLabel ? <span>{modifiedLabel}</span> : null}
                          </div>
                        </div>
                        <div className="shrink-0">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isDownloadingThis}
                            onClick={() => handleDownloadHostEntry(entry)}
                          >
                            {isDownloadingThis ? (
                              <Spinner size="xs" />
                            ) : (
                              <DownloadIcon aria-hidden />
                            )}
                            <span>{t("Download")}</span>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          </div>

          {/* Tab 2: Dropbox & Text Snippets ("中转箱") */}
          <div
            className={cn(
              "mx-auto flex w-full max-w-4xl flex-col gap-4 px-3 py-4 sm:px-5 sm:py-5",
              activeTab !== "dropbox" && "hidden",
            )}
          >
            {/* Composer section: drag-and-drop file upload + quick text snippet */}
            <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div
                className={cn(
                  "flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed p-4 text-center transition-colors sm:p-5",
                  isDraggingFiles
                    ? "border-primary bg-primary/8"
                    : "border-border/80 bg-card/55 hover:border-primary/45 hover:bg-card/85",
                )}
              >
                <div className="flex size-10 items-center justify-center rounded-full border border-border/70 bg-background/80 text-primary">
                  <UploadIcon aria-hidden className="size-4.5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">{t("Upload title")}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("Upload subtitle", { limit: maxLimitLabel })}
                  </p>
                </div>
                <input
                  id={fileInputId}
                  ref={fileInputRef}
                  type="file"
                  multiple
                  aria-label={t("Choose files aria")}
                  className="sr-only"
                  onChange={(event) => {
                    const selected = Array.from(event.target.files ?? []);
                    if (selected.length > 0) {
                      enqueueFiles(selected);
                    }
                    event.target.value = "";
                  }}
                />
                <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                  <UploadIcon aria-hidden />
                  <span>{t("Choose files")}</span>
                </Button>
              </div>

              <div className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                <Textarea
                  ref={textInputRef}
                  rows={3}
                  value={textDraft}
                  aria-label={t("Text input aria")}
                  placeholder={t("Text placeholder")}
                  onChange={(event) => setTextDraft(event.target.value)}
                  onKeyDown={handleTextKeyDown}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <ClipboardIcon aria-hidden className="size-3.5 shrink-0" />
                    <span>{t("Shortcut hint")}</span>
                  </span>
                  <Button
                    size="sm"
                    disabled={sendingText || textDraft.trim().length === 0}
                    onClick={() => void handleSendText()}
                  >
                    {sendingText ? <Spinner size="xs" /> : <SendIcon aria-hidden />}
                    <span>{sendingText ? t("Sending text") : t("Send text")}</span>
                  </Button>
                </div>
              </div>
            </section>

            {/* Active upload queue */}
            {uploads.length > 0 ? (
              <section className="space-y-2 rounded-xl border border-border/70 bg-card/65 p-3 sm:p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-medium text-foreground">
                    {t("Upload queue heading", { count: uploads.length })}
                  </h2>
                </div>
                <div className="space-y-2">
                  {uploads.map((task) => {
                    const isError = task.status === "error";
                    return (
                      <div
                        key={task.id}
                        className="rounded-lg border border-border/60 bg-background/70 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-foreground">
                              {task.fileName}
                            </p>
                            <p
                              className={cn(
                                "mt-0.5 text-2xs tabular-nums",
                                isError ? "text-destructive" : "text-muted-foreground",
                              )}
                            >
                              {isError
                                ? (task.error ?? t("Upload failed"))
                                : task.status === "queued"
                                  ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
                                  : `${formatFileTransferBytes(task.loadedBytes)} / ${formatFileTransferBytes(task.sizeBytes)} · ${task.percent}%`}
                            </p>
                          </div>
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => handleCancelOrDismissUpload(task.id)}
                          >
                            {isError ? t("Dismiss upload") : t("Cancel upload")}
                          </Button>
                        </div>
                        {!isError ? (
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary transition-[width] duration-150"
                              style={{ width: `${task.percent}%` }}
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Load error alert */}
            {loadError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive-foreground">
                <span className="min-w-0 flex-1 break-words">{loadError}</span>
                <Button size="xs" variant="outline" onClick={() => void fetchItems("manual")}>
                  {t("Retry")}
                </Button>
              </div>
            ) : null}

            {/* Records list */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <p className="text-xs text-muted-foreground">
                  {t("List summary", { count: items.length, days: retentionDays })}
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={clearingScope !== null}
                    aria-label={t("Clear expired")}
                    onClick={() => void handleClearScope("expired")}
                  >
                    <span>{t("Clear expired")}</span>
                  </Button>
                  {items.length > 0 ? (
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      disabled={clearingScope !== null}
                      aria-label={t("Clear all")}
                      onClick={() => setClearAllDialogOpen(true)}
                    >
                      <span>{t("Clear all")}</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              {loading ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border/60 bg-card/40 py-14 text-muted-foreground">
                  <Spinner size="md" tone="muted" />
                  <p className="text-xs">{t("Loading items")}</p>
                </div>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 bg-card/35 px-4 py-14 text-center">
                  <div className="flex size-10 items-center justify-center rounded-full border border-border/60 bg-background/80 text-muted-foreground">
                    <ArrowUpDownIcon aria-hidden className="size-4.5" />
                  </div>
                  <p className="text-sm font-medium text-foreground">{t("Empty title")}</p>
                  <p className="max-w-sm text-xs text-muted-foreground">{t("Empty hint")}</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {items.map((item) => {
                    const isText = item.kind === "text";
                    const resolvedFullText = isText
                      ? (item.textContent ?? loadedTextById[item.id])
                      : undefined;
                    const displayText = isText
                      ? (resolvedFullText ?? item.textPreview ?? item.name)
                      : "";
                    const needsFullTextFetch =
                      isText && resolvedFullText === undefined && item.hasFullText === true;
                    const isLoadingText = loadingTextIds.has(item.id);
                    const canExpand =
                      isText &&
                      (needsFullTextFetch ||
                        displayText.length > LONG_TEXT_EXPAND_THRESHOLD ||
                        displayText.split("\n").length > 4);
                    const isExpanded = expandedTextIds.has(item.id);
                    const expiry = formatFileTransferRemainingExpiry(item.expiresAt, nowMs, locale);
                    const createdLabel = formatFileTransferTime(item.createdAt, nowMs, locale);
                    const sourceLabel = formatFileTransferSourceLabel(
                      item.sourceClient,
                      item.sourceLabel,
                      locale,
                    );
                    const isBusy = busyItemIds.has(item.id);
                    const isCopied = copiedId === item.id;
                    const showCustomTextTitle =
                      isText &&
                      item.name.trim().length > 0 &&
                      !displayText.startsWith(item.name.trim()) &&
                      item.name.trim() !== t("Text badge");

                    return (
                      <article
                        key={item.id}
                        className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/65 p-3 transition-colors hover:border-border sm:flex-row sm:items-start sm:justify-between sm:p-3.5"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          {item.isImage ? (
                            <FileTransferImageThumb
                              item={item}
                              ariaLabel={t("Image preview aria", { name: item.name })}
                              onPreview={(target, src) =>
                                setImagePreview({ item: target, initialSrc: src })
                              }
                            />
                          ) : (
                            <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/75 sm:size-13">
                              {renderFileTypeIcon(item)}
                            </div>
                          )}

                          <div className="min-w-0 flex-1 space-y-1.5">
                            {isText ? (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge size="sm" variant="info">
                                    {t("Text badge")}
                                  </Badge>
                                  {showCustomTextTitle ? (
                                    <span className="min-w-0 truncate text-xs font-medium text-foreground">
                                      {item.name}
                                    </span>
                                  ) : null}
                                </div>
                                <p
                                  className={cn(
                                    "whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground select-text",
                                    !isExpanded && "line-clamp-4",
                                  )}
                                >
                                  {displayText}
                                </p>
                                {canExpand ? (
                                  <Button
                                    size="micro"
                                    variant="ghost-muted"
                                    disabled={isLoadingText}
                                    onClick={() => toggleExpandText(item)}
                                  >
                                    {isLoadingText ? <Spinner size="xs" /> : null}
                                    <span>
                                      {isExpanded ? t("Collapse text") : t("Expand text")}
                                    </span>
                                  </Button>
                                ) : null}
                              </div>
                            ) : (
                              <p className="break-all text-sm font-medium leading-snug text-foreground">
                                {item.name}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
                              <span className="tabular-nums">
                                {isText
                                  ? resolvedFullText !== undefined
                                    ? t("{count} chars", { count: resolvedFullText.length })
                                    : formatFileTransferBytes(item.textSizeBytes ?? item.sizeBytes)
                                  : formatFileTransferBytes(item.sizeBytes)}
                              </span>
                              <Badge size="sm" variant="secondary">
                                {sourceLabel}
                              </Badge>
                              {createdLabel ? <span>{createdLabel}</span> : null}
                              {expiry.label ? (
                                <span
                                  className={cn(
                                    expiry.expired
                                      ? "text-destructive"
                                      : expiry.soon
                                        ? "text-warning"
                                        : "text-muted-foreground",
                                  )}
                                >
                                  {expiry.label}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 sm:self-center">
                          {isText ? (
                            <Button
                              size="xs"
                              variant={isCopied ? "secondary" : "outline"}
                              disabled={isLoadingText}
                              onClick={() => void handleCopyTextItem(item)}
                            >
                              {isLoadingText ? (
                                <Spinner size="xs" />
                              ) : isCopied ? (
                                <CheckIcon aria-hidden />
                              ) : (
                                <CopyIcon aria-hidden />
                              )}
                              <span>{isCopied ? t("Copied") : t("Copy text")}</span>
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleDownloadItem(item)}
                              >
                                {isBusy ? <Spinner size="xs" /> : <DownloadIcon aria-hidden />}
                                <span>{t("Download")}</span>
                              </Button>
                              {isElectron ? (
                                <Button
                                  size="xs"
                                  variant="ghost-muted"
                                  disabled={isBusy}
                                  onClick={() => void handleRevealItem(item)}
                                >
                                  <FolderOpenIcon aria-hidden />
                                  <span>{t("Open folder")}</span>
                                </Button>
                              ) : null}
                            </>
                          )}

                          <Button
                            size="icon-xs"
                            variant="ghost-destructive"
                            disabled={isBusy}
                            aria-label={t("Delete")}
                            onClick={() => void handleDeleteItem(item)}
                          >
                            <Trash2Icon aria-hidden />
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Full-page drag overlay */}
        {isDraggingFiles ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/80 p-6 backdrop-blur-xs">
            <div className="flex max-w-sm flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-card/95 px-8 py-7 text-center shadow-lg">
              <div className="flex size-12 items-center justify-center rounded-full bg-primary/12 text-primary">
                <UploadIcon aria-hidden className="size-6" />
              </div>
              <p className="text-base font-semibold text-foreground">
                {activeTab === "host-fs" ? t("Host drop title") : t("Drop overlay title")}
              </p>
              <p className="text-xs text-muted-foreground">
                {activeTab === "host-fs"
                  ? t("Host drop subtitle", { folder: activeFolderDisplayName })
                  : t("Drop overlay subtitle")}
              </p>
            </div>
          </div>
        ) : null}

        {/* Image preview dialog */}
        <FileTransferImagePreviewDialog
          preview={imagePreview}
          downloading={imagePreview !== null && busyItemIds.has(imagePreview.item.id)}
          onClose={() => setImagePreview(null)}
          onDownload={(item) => void handleDownloadItem(item)}
          onReveal={(item) => void handleRevealItem(item)}
        />

        {/* Clear all confirmation dialog */}
        <AlertDialog open={clearAllDialogOpen} onOpenChange={setClearAllDialogOpen}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Clear all dialog title")}</AlertDialogTitle>
              <AlertDialogDescription>{t("Clear all dialog description")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" size="sm" />}>
                {t("Cancel")}
              </AlertDialogClose>
              <Button
                variant="destructive"
                size="sm"
                disabled={clearingScope === "all"}
                onClick={() => void handleClearScope("all")}
              >
                {clearingScope === "all" ? t("Clearing...") : t("Confirm clear all")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </div>
    </SidebarInset>
  );
}
