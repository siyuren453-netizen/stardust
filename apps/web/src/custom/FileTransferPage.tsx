import {
  CheckIcon,
  ChevronRightIcon,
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
  InboxIcon,
  PackageIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useStableCallback } from "../hooks/useStableCallback";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import {
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  clearFileTransferItems,
  deleteFileTransferItem,
  downloadFileTransferItem,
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
  type FileTransferConnectionState,
  type FileTransferItem,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsRoot,
  type HostFsSort,
} from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";
import { insertTextIntoActiveComposer } from "./activeComposerRegistry";
import {
  cancelOrDismissWebDropboxUpload,
  cancelOrDismissWebHostUpload,
  cancelWebHostDownload,
  dismissWebHostDownloadError,
  enqueueWebDropboxUploads,
  enqueueWebHostUploads,
  setWebFileTransferNotifier,
  startWebHostDownload,
  subscribeWebFileTransferCompletion,
  useActiveHostDownloadPath,
  useWebFileTransferSnapshot,
} from "./webFileTransferManager";

const LONG_TEXT_EXPAND_THRESHOLD = 180;
const COPIED_BADGE_DURATION_MS = 1_800;
const HOST_SEARCH_DEBOUNCE_MS = 200;
const HOST_ENTRIES_INITIAL_LIMIT = 80;
const HOST_ENTRIES_LOAD_STEP = 80;
const DROPBOX_ITEMS_INITIAL_LIMIT = 60;
const DROPBOX_ITEMS_LOAD_STEP = 60;
const WIDE_SPLIT_BREAKPOINT_PX = 900;

type ActiveTab = "host-fs" | "dropbox";
type DragZone = "host-fs" | "dropbox" | null;

interface ImagePreviewState {
  readonly item: FileTransferItem;
  readonly initialSrc: string | null;
}

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- keeps segmented list pagination, table column headers, and background download error copy self-contained without touching shared i18n catalogs */
function formatSegmentedProgressCopy(locale: "zh-CN" | "en", shown: number, total: number): string {
  return locale === "zh-CN"
    ? `已显示 ${shown} / ${total} 项`
    : `Showing ${shown} of ${total} items`;
}

function formatLoadMoreCopy(locale: "zh-CN" | "en", nextBatch: number, remaining: number): string {
  return locale === "zh-CN"
    ? `加载更多 ${nextBatch} 项（剩余 ${remaining} 项）`
    : `Load ${nextBatch} more (${remaining} remaining)`;
}

function formatShowAllCopy(locale: "zh-CN" | "en"): string {
  return locale === "zh-CN" ? "显示全部" : "Show all";
}

function formatDownloadErrorTitle(locale: "zh-CN" | "en", fileName: string): string {
  return locale === "zh-CN" ? `下载失败 · ${fileName}` : `Download failed · ${fileName}`;
}

function formatTableHeaders(locale: "zh-CN" | "en"): {
  readonly name: string;
  readonly size: string;
  readonly modified: string;
} {
  return locale === "zh-CN"
    ? { name: "名称", size: "大小", modified: "修改时间" }
    : { name: "Name", size: "Size", modified: "Modified" };
}

function formatDropboxSubtitle(locale: "zh-CN" | "en"): string {
  return locale === "zh-CN" ? "电脑和手机之间互相传" : "Sync between computer and phone";
}
/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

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

export function restoreTextDraftAfterFailedSend(currentDraft: string, failedDraft: string): string {
  return currentDraft.length === 0 ? failedDraft : currentDraft;
}

function mergeTransferItem(
  current: readonly FileTransferItem[],
  incoming: FileTransferItem,
): readonly FileTransferItem[] {
  const withoutExisting = current.filter((item) => item.id !== incoming.id);
  return [incoming, ...withoutExisting];
}

function renderFileTypeIcon(item: FileTransferItem) {
  const cls = "size-4 text-muted-foreground";
  if (item.kind === "text") {
    return <FileTextIcon aria-hidden className={cls} />;
  }
  const mime = item.mimeType.toLowerCase();
  const lowerName = item.name.toLowerCase();
  if (item.isImage || mime.startsWith("image/")) {
    return <FileImageIcon aria-hidden className={cls} />;
  }
  if (mime.startsWith("video/") || /\.(mp4|mov|mkv|webm|avi)$/i.test(lowerName)) {
    return <FileVideoIcon aria-hidden className={cls} />;
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(lowerName)) {
    return <FileAudioIcon aria-hidden className={cls} />;
  }
  if (
    mime.includes("zip") ||
    mime.includes("tar") ||
    mime.includes("rar") ||
    mime.includes("7z") ||
    mime.includes("gzip") ||
    /\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lowerName)
  ) {
    return <FileArchiveIcon aria-hidden className={cls} />;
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
    return <FileCode2Icon aria-hidden className={cls} />;
  }
  return <FileIcon aria-hidden className={cls} />;
}

function renderHostFsEntryIcon(entry: HostFsEntry) {
  const cls = "size-[15px] shrink-0 text-muted-foreground";
  if (entry.kind === "directory") {
    return <FolderIcon aria-hidden className={cls} />;
  }
  const lowerName = entry.name.toLowerCase();
  if (entry.isImage) {
    return <FileImageIcon aria-hidden className={cls} />;
  }
  if (/\.(ipa|apk|aab|exe|msi|dmg|pkg|deb|rpm|appimage)$/i.test(lowerName)) {
    return <PackageIcon aria-hidden className={cls} />;
  }
  if (/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(lowerName)) {
    return <FileVideoIcon aria-hidden className={cls} />;
  }
  if (/\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(lowerName)) {
    return <FileAudioIcon aria-hidden className={cls} />;
  }
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz|zst)$/i.test(lowerName)) {
    return <FileArchiveIcon aria-hidden className={cls} />;
  }
  if (
    /\.(ts|tsx|js|jsx|json|md|py|rs|go|java|c|cpp|h|css|html|yml|yaml|toml|sh|ps1|sql|txt|log)$/i.test(
      lowerName,
    )
  ) {
    return <FileCode2Icon aria-hidden className={cls} />;
  }
  return <FileIcon aria-hidden className={cls} />;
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
      className="group relative flex size-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg bg-(--glimmer-seg) outline-none transition-colors hover:bg-(--glimmer-seg-on) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt={item.name}
          loading="lazy"
          className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
        />
      ) : failed ? (
        <FileImageIcon aria-hidden className="size-4 text-muted-foreground" />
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

function ActiveTransferBar({
  label,
  fileName,
  detail,
  percent,
  isError,
  actionLabel,
  onAction,
}: {
  readonly label?: string | undefined;
  readonly fileName: string;
  readonly detail: string;
  readonly percent: number | null;
  readonly isError: boolean;
  readonly actionLabel: string;
  readonly onAction: () => void;
}) {
  return (
    <div className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2.5 py-1.5 text-stardust-body leading-4.5">
      <span aria-hidden className="inline-grid h-[18px] w-[14px] place-items-center">
        {isError ? (
          <span className="size-[7px] rounded-full bg-(--glimmer-bad)" />
        ) : (
          <span className="glimmer-lamp" />
        )}
      </span>

      <div className="min-w-0 truncate text-muted-foreground">
        {label ? <span className="mr-1.5">{label}</span> : null}
        <code className="font-mono text-xs text-foreground">{fileName}</code>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          className={cn(
            "glimmer-num text-xs font-medium whitespace-nowrap",
            isError ? "text-(--glimmer-bad)" : "text-(--glimmer-lamp-text)",
          )}
        >
          {detail}
        </span>
        <button
          type="button"
          onClick={onAction}
          className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-(--glimmer-seg) hover:text-foreground"
        >
          {actionLabel}
        </button>
      </div>

      {!isError && percent !== null ? (
        <div className="col-span-2 col-start-2 mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-(--glimmer-seg-on)">
          <div
            className="h-full rounded-full bg-(--glimmer-lamp) transition-[width] duration-150"
            style={{ width: `${Math.max(2, Math.min(100, percent))}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function HostTransferActivitySection() {
  const { locale, t } = useFileTransferText();
  const { hostUploads, activeHostDownload, hostDownloadError } = useWebFileTransferSnapshot();
  const showDownloadProgress = activeHostDownload !== null && activeHostDownload.hasStreamProgress;

  if (hostUploads.length === 0 && !showDownloadProgress && hostDownloadError === null) {
    return null;
  }

  return (
    <section className="space-y-1 border-b border-(--glimmer-line) pb-2.5">
      {hostUploads.map((task) => {
        const isError = task.status === "error";
        const detail = isError
          ? (task.error ?? t("Upload failed"))
          : task.status === "queued"
            ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
            : `${task.percent}%`;
        return (
          <ActiveTransferBar
            key={task.id}
            label={t("Host upload queue heading", { count: hostUploads.length })}
            fileName={task.fileName}
            detail={detail}
            percent={isError ? null : task.percent}
            isError={isError}
            actionLabel={isError ? t("Dismiss upload") : t("Cancel upload")}
            onAction={() => cancelOrDismissWebHostUpload(task.id)}
          />
        );
      })}

      {showDownloadProgress ? (
        <ActiveTransferBar
          label={t("Host downloading")}
          fileName={activeHostDownload.name}
          detail={
            activeHostDownload.progress.percent !== null
              ? `${activeHostDownload.progress.percent}%`
              : formatFileTransferBytes(activeHostDownload.progress.loaded)
          }
          percent={activeHostDownload.progress.percent ?? 25}
          isError={false}
          actionLabel={t("Cancel download")}
          onAction={cancelWebHostDownload}
        />
      ) : null}

      {hostDownloadError !== null ? (
        <ActiveTransferBar
          fileName={formatDownloadErrorTitle(locale, hostDownloadError.name)}
          detail={hostDownloadError.error}
          percent={null}
          isError
          actionLabel={t("Dismiss upload")}
          onAction={dismissWebHostDownloadError}
        />
      ) : null}
    </section>
  );
}

function DropboxUploadQueueSection() {
  const { t } = useFileTransferText();
  const { dropboxUploads } = useWebFileTransferSnapshot();

  if (dropboxUploads.length === 0) {
    return null;
  }

  return (
    <section className="space-y-1 border-b border-(--glimmer-line) pb-2.5">
      {dropboxUploads.map((task) => {
        const isError = task.status === "error";
        const detail = isError
          ? (task.error ?? t("Upload failed"))
          : task.status === "queued"
            ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
            : `${task.percent}%`;
        return (
          <ActiveTransferBar
            key={task.id}
            label={t("Upload queue heading", { count: dropboxUploads.length })}
            fileName={task.fileName}
            detail={detail}
            percent={isError ? null : task.percent}
            isError={isError}
            actionLabel={isError ? t("Dismiss upload") : t("Cancel upload")}
            onAction={() => cancelOrDismissWebDropboxUpload(task.id)}
          />
        );
      })}
    </section>
  );
}

const HostFsEntryRow = memo(function HostFsEntryRow({
  entry,
  nowMs,
  locale,
  folderLabel,
  downloadLabel,
  isDownloading,
  onOpenDirectory,
  onDownloadFile,
}: {
  readonly entry: HostFsEntry;
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly downloadLabel: string;
  readonly isDownloading: boolean;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, nowMs, locale);
  if (entry.kind === "directory") {
    return (
      <button
        type="button"
        onClick={() => onOpenDirectory(entry.path)}
        style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
        className="grid h-[34px] w-full cursor-pointer grid-cols-[16px_minmax(0,1fr)_72px_88px_28px] items-center gap-x-2.5 rounded-lg px-2 text-left text-stardust-body leading-4.5 text-foreground transition-colors duration-120 outline-none hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {renderHostFsEntryIcon(entry)}
        <span className="min-w-0 truncate font-medium">{entry.name}</span>
        <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
          {folderLabel}
        </span>
        <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
          {modifiedLabel}
        </span>
        <span className="inline-grid size-7 place-items-center text-muted-foreground/60">
          <ChevronRightIcon aria-hidden className="size-3.5" />
        </span>
      </button>
    );
  }

  return (
    <div
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
      className="group grid h-[34px] grid-cols-[16px_minmax(0,1fr)_72px_88px_28px] items-center gap-x-2.5 rounded-lg px-2 text-stardust-body leading-4.5 text-foreground transition-colors duration-120 hover:bg-(--glimmer-hover)"
    >
      {renderHostFsEntryIcon(entry)}
      <span className="min-w-0 truncate">{entry.name}</span>
      <span className="glimmer-num text-right text-xs whitespace-nowrap text-muted-foreground">
        {formatFileTransferBytes(entry.size)}
      </span>
      <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
        {modifiedLabel}
      </span>
      <button
        type="button"
        disabled={isDownloading}
        aria-label={`${downloadLabel} ${entry.name}`}
        onClick={() => onDownloadFile(entry)}
        className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 group-hover:opacity-100"
      >
        {isDownloading ? <Spinner size="xs" /> : <DownloadIcon aria-hidden className="size-3.5" />}
      </button>
    </div>
  );
});

function IncrementalLoadFooter({
  locale,
  shownCount,
  totalCount,
  stepSize,
  enabled,
  scrollRootRef,
  onLoadMore,
  onShowAll,
}: {
  readonly locale: "zh-CN" | "en";
  readonly shownCount: number;
  readonly totalCount: number;
  readonly stepSize: number;
  readonly enabled: boolean;
  readonly scrollRootRef: { readonly current: HTMLDivElement | null };
  readonly onLoadMore: () => void;
  readonly onShowAll: () => void;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const stableLoadMore = useStableCallback(onLoadMore);
  const remaining = Math.max(0, totalCount - shownCount);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observes scroll sentinel intersection to append the next page of directory items incrementally.
  useEffect(() => {
    if (!enabled || remaining <= 0 || typeof IntersectionObserver === "undefined") {
      return;
    }
    const target = sentinelRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          stableLoadMore();
        }
      },
      {
        root: scrollRootRef.current,
        rootMargin: "320px 0px",
      },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [enabled, remaining, scrollRootRef, stableLoadMore]);

  if (remaining <= 0) {
    return null;
  }

  const nextBatch = Math.min(stepSize, remaining);
  return (
    <div
      ref={sentinelRef}
      className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-(--glimmer-line) pt-2.5 text-xs text-muted-foreground"
    >
      <span className="glimmer-num">
        {formatSegmentedProgressCopy(locale, shownCount, totalCount)}
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="ghost-muted" onClick={onLoadMore}>
          {formatLoadMoreCopy(locale, nextBatch, remaining)}
        </Button>
        {remaining > stepSize ? (
          <Button size="xs" variant="ghost-muted" onClick={onShowAll}>
            {formatShowAllCopy(locale)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function HostFsEntriesTable({
  entries,
  nowMs,
  locale,
  folderLabel,
  downloadLabel,
  onOpenDirectory,
  onDownloadFile,
}: {
  readonly entries: readonly HostFsEntry[];
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly downloadLabel: string;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const activeDownloadPath = useActiveHostDownloadPath();
  const cols = formatTableHeaders(locale);
  return (
    <div className="-mx-2">
      <div className="grid h-7 grid-cols-[16px_minmax(0,1fr)_72px_88px_28px] items-center gap-x-2.5 border-b border-(--glimmer-line) px-2 text-xs font-medium text-muted-foreground select-none">
        <span />
        <span>{cols.name}</span>
        <span className="text-right">{cols.size}</span>
        <span className="text-right">{cols.modified}</span>
        <span />
      </div>
      <div className="pt-0.5">
        {entries.map((entry) => (
          <HostFsEntryRow
            key={entry.path}
            entry={entry}
            nowMs={nowMs}
            locale={locale}
            folderLabel={folderLabel}
            downloadLabel={downloadLabel}
            isDownloading={entry.kind === "file" && activeDownloadPath === entry.path}
            onOpenDirectory={onOpenDirectory}
            onDownloadFile={onDownloadFile}
          />
        ))}
      </div>
    </div>
  );
}

export function FileTransferPage() {
  const { locale, t } = useFileTransferText();
  const fileInputId = useId();
  const hostUploadInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hostUploadInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const hostScrollRef = useRef<HTMLDivElement | null>(null);
  const dropboxScrollRef = useRef<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>("host-fs");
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
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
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
  const activeTabRef = useRef<ActiveTab>("host-fs");
  const isWideSplitRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks workspace width via ResizeObserver to switch cleanly between side-by-side split (>= 900px) and narrow two-tab mode.
  useEffect(() => {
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
  }, []);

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

  const navigateHostDirectory = useStableCallback((nextPath: string) => {
    if (!nextPath) return;
    setHostSearchDraft("");
    setHostSearchQuery("");
    hostSearchQueryRef.current = "";
    hostPathRef.current = nextPath;
    setHostPath(nextPath);
    void loadHostDirectory(nextPath, "", hostSortRef.current);
  });

  const handleHostSortChange = (nextSort: HostFsSort) => {
    if (nextSort === hostSort) return;
    hostSortRef.current = nextSort;
    setHostSort(nextSort);
    if (hostPathRef.current) {
      void loadHostDirectory(hostPathRef.current, hostSearchQueryRef.current, nextSort);
    }
  };

  const handleRefresh = () => {
    if (isWideSplit || activeTab === "host-fs") {
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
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
      maxFileBytes: maxFileBytesRef.current,
    });
  });

  const enqueueHostFiles = useStableCallback((incomingFiles: readonly File[]) => {
    const targetDir = hostPathRef.current;
    if (incomingFiles.length === 0 || !targetDir) return;
    enqueueWebHostUploads(incomingFiles, {
      targetDir,
      maxFileBytes: DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
    });
  });

  const handleDownloadHostEntry = useStableCallback((entry: HostFsEntry) => {
    if (entry.kind !== "file") return;
    startWebHostDownload(entry);
  });

  const handleSendText = async () => {
    if (sendingTextRef.current) return;
    const draftSnapshot = textDraft;
    if (!draftSnapshot.trim()) {
      toastManager.add({ type: "info", title: t("Text send empty") });
      return;
    }
    sendingTextRef.current = true;
    setSendingText(true);
    setTextDraft("");
    let result: Awaited<ReturnType<typeof sendFileTransferText>>;
    try {
      result = await sendFileTransferText({ text: draftSnapshot });
    } catch (error) {
      sendingTextRef.current = false;
      setSendingText(false);
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
      toastManager.add({
        type: "error",
        title:
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : t("Text send error"),
      });
      return;
    }
    sendingTextRef.current = false;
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
      toastManager.add({ type: "success", title: t("Text sent") });
    } else {
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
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
      if (!isWideSplitRef.current && activeTabRef.current === "host-fs") {
        enqueueHostFiles(payload.files);
      } else {
        enqueueFiles(payload.files);
      }
      return;
    }

    if (!isWideSplitRef.current && activeTabRef.current !== "dropbox") {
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads host filesystem roots, initial dropbox list, SSE live updates, and background transfer completion sync; leaving the page only disconnects page SSE/directory fetches and keeps active background uploads/downloads running.
  useEffect(() => {
    setWebFileTransferNotifier((notice) => {
      toastManager.add({ type: notice.type, title: notice.title });
    });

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

    const unsubscribeTransferCompletion = subscribeWebFileTransferCompletion((event) => {
      if (event.kind === "dropbox-upload" && event.status === "completed" && event.item) {
        setNowMs(readNowMs());
        if (event.version !== undefined) {
          lastSyncedVersionRef.current = event.version;
        }
        setItems((current) => mergeTransferItem(current, event.item!));
        return;
      }
      if (
        event.kind === "host-upload" &&
        event.status === "completed" &&
        hostPathRef.current &&
        normalizePathForCompare(hostPathRef.current) === normalizePathForCompare(event.targetDir)
      ) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
        );
      }
    });

    return () => {
      abortController.abort();
      unsubscribe();
      unsubscribeTransferCompletion();
      listAbortRef.current?.abort();
      hostRootsAbortRef.current?.abort();
      hostListAbortRef.current?.abort();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [fetchItems, loadHostDirectory, loadHostRoots]);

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

  const handleInsertItemIntoComposer = async (item: FileTransferItem) => {
    let snippet: string | null = null;
    if (item.kind === "text") {
      snippet = item.textContent ?? loadedTextByIdRef.current[item.id] ?? null;
      if (snippet === null) {
        snippet = item.hasFullText
          ? await ensureFullTextLoaded(item)
          : (item.textPreview ?? item.name);
      }
    } else {
      snippet = item.name;
    }
    if (!snippet || !snippet.trim()) return;
    const result = insertTextIntoActiveComposer(snippet, { allowRememberedFallback: true });
    if (result.inserted) {
      toastManager.add({
        type: "success",
        title: t("Inserted into composer"),
        description: item.name,
      });
      return;
    }
    toastManager.add({
      type: "info",
      title: t("No active composer target"),
    });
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

  const handleZoneDragEnter = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (zone === "host-fs") {
      hostDragDepthRef.current += 1;
    } else {
      dropboxDragDepthRef.current += 1;
    }
    setDraggingZone(zone);
  };

  const handleZoneDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleZoneDragLeave = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (zone === "host-fs") {
      hostDragDepthRef.current = Math.max(0, hostDragDepthRef.current - 1);
      if (hostDragDepthRef.current === 0) {
        setDraggingZone((current) => (current === "host-fs" ? null : current));
      }
    } else {
      dropboxDragDepthRef.current = Math.max(0, dropboxDragDepthRef.current - 1);
      if (dropboxDragDepthRef.current === 0) {
        setDraggingZone((current) => (current === "dropbox" ? null : current));
      }
    }
  };

  const handleZoneDrop = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    hostDragDepthRef.current = 0;
    dropboxDragDepthRef.current = 0;
    setDraggingZone(null);
    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;
    if (zone === "host-fs") {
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

  const statusLabel =
    connectionState === "connected"
      ? t("Status connected")
      : connectionState === "reconnecting"
        ? t("Status reconnecting")
        : connectionState === "paused"
          ? t("Status paused")
          : t("Status connecting");

  const maxLimitLabel = formatFileTransferBytes(maxFileBytes);
  const headerRefreshing = isWideSplit
    ? hostListLoading || hostRootsLoading || refreshing
    : activeTab === "host-fs"
      ? hostListLoading || hostRootsLoading
      : refreshing;
  const normalizedHostPath = hostPath ? normalizePathForCompare(hostPath) : "";
  const activeFolderDisplayName = currentFolderLabel(hostPath, hostBreadcrumbs);
  const hostListKey = `${hostPath}\u0000${hostSearchQuery}\u0000${hostSort}`;
  const effectiveVisibleHostLimit =
    hostRenderWindow.key === hostListKey ? hostRenderWindow.count : HOST_ENTRIES_INITIAL_LIMIT;
  const visibleHostEntries =
    hostEntries.length > effectiveVisibleHostLimit
      ? hostEntries.slice(0, effectiveVisibleHostLimit)
      : hostEntries;
  const visibleDropboxItems =
    items.length > dropboxVisibleLimit ? items.slice(0, dropboxVisibleLimit) : items;

  const handleLoadMoreHostEntries = () => {
    setHostRenderWindow((current) => {
      const baseCount = current.key === hostListKey ? current.count : HOST_ENTRIES_INITIAL_LIMIT;
      return {
        key: hostListKey,
        count: Math.min(hostEntries.length, baseCount + HOST_ENTRIES_LOAD_STEP),
      };
    });
  };

  const handleShowAllHostEntries = () => {
    setHostRenderWindow({
      key: hostListKey,
      count: hostEntries.length,
    });
  };

  const handleLoadMoreDropboxItems = () => {
    setDropboxVisibleLimit((current) => Math.min(items.length, current + DROPBOX_ITEMS_LOAD_STEP));
  };

  const handleShowAllDropboxItems = () => {
    setDropboxVisibleLimit(items.length);
  };

  const hostPaneVisible = isWideSplit || activeTab === "host-fs";
  const dropboxPaneVisible = isWideSplit || activeTab === "dropbox";

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        ref={workspaceRef}
        className="@container/transfer relative flex min-h-0 min-w-0 flex-1 flex-col bg-transparent"
      >
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="gap-2 border-b border-(--glimmer-line) bg-transparent sm:gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h1 className="truncate text-sm leading-5 font-semibold text-foreground">
              {t("File transfer")}
            </h1>
            <span className="inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {connectionState === "connected" ? (
                <span aria-hidden className="glimmer-lamp-sm" />
              ) : null}
              <span>{statusLabel}</span>
            </span>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex shrink-0 items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={headerRefreshing}
              aria-label={t("Refresh")}
              onClick={handleRefresh}
            >
              {headerRefreshing ? <Spinner size="xs" /> : <RefreshCwIcon aria-hidden />}
            </Button>
          </div>
        </WorkspacePageHeader>

        {/* Narrow (< 900px) two-tab switcher */}
        <div className="shrink-0 border-b border-(--glimmer-line) bg-transparent px-4 py-2 @min-[900px]/transfer:hidden">
          <div
            role="tablist"
            aria-label={t("File transfer")}
            className="inline-flex items-center gap-1 rounded-rail-item bg-(--glimmer-seg) p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "host-fs"}
              onClick={() => handleSwitchTab("host-fs")}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-composer-control px-3 text-xs font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeTab === "host-fs"
                  ? "bg-(--glimmer-seg-on) text-foreground"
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
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-composer-control px-3 text-xs font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeTab === "dropbox"
                  ? "bg-(--glimmer-seg-on) text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <InboxIcon aria-hidden className="size-3.5 shrink-0" />
              <span>{t("Tab dropbox")}</span>
              {items.length > 0 ? (
                <span className="glimmer-num text-xs text-muted-foreground">{items.length}</span>
              ) : null}
            </button>
          </div>
        </div>

        {/* Wide (>= 900px) 56% / 44% side-by-side split; narrow falls back to active tab */}
        <div className="grid min-h-0 flex-1 grid-cols-1 @min-[900px]/transfer:grid-cols-[minmax(0,1.28fr)_minmax(0,1fr)]">
          {/* Left pane (~56%): Host PC Filesystem */}
          <section
            ref={hostScrollRef}
            onDragEnter={handleZoneDragEnter("host-fs")}
            onDragOver={handleZoneDragOver}
            onDragLeave={handleZoneDragLeave("host-fs")}
            onDrop={handleZoneDrop("host-fs")}
            className={cn(
              "relative min-h-0 min-w-0 overflow-y-auto px-5 py-5 sm:px-7 @min-[900px]/transfer:block @min-[900px]/transfer:pr-7 @min-[900px]/transfer:pl-8",
              !hostPaneVisible && "hidden",
            )}
          >
            <div className="flex flex-col gap-3 pb-6">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-stardust-card leading-5.5 font-semibold text-foreground">
                  {t("Tab host files")}
                </h2>
                {hostTotalCount > 0 && !hostListError ? (
                  <span className="glimmer-num text-xs text-muted-foreground">
                    {hostSkippedCount > 0
                      ? t("Host summary skipped", {
                          count: hostTotalCount,
                          skipped: hostSkippedCount,
                        })
                      : t("Host summary", { count: hostTotalCount })}
                  </span>
                ) : null}
              </div>

              {/* Frameless root tabs */}
              {hostRootsLoading && hostRoots.length === 0 ? (
                <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                  <Spinner size="xs" tone="muted" />
                  <span>{t("Host roots loading")}</span>
                </div>
              ) : hostRootsError && hostRoots.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
                  <span className="min-w-0 flex-1 break-words">{hostRootsError}</span>
                  <Button size="xs" variant="ghost-muted" onClick={() => void loadHostRoots(true)}>
                    {t("Retry")}
                  </Button>
                </div>
              ) : hostRoots.length > 0 ? (
                <div
                  role="tablist"
                  aria-label={t("Tab host files")}
                  className="-ml-2.5 flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {hostRoots.map((root) => {
                    const isSelected =
                      normalizedHostPath.length > 0 &&
                      normalizedHostPath === normalizePathForCompare(root.path);
                    const rootLabel =
                      root.id === "downloads"
                        ? t("Root downloads")
                        : root.id === "desktop"
                          ? t("Root desktop")
                          : root.id === "documents"
                            ? t("Root documents")
                            : root.id === "home"
                              ? t("Root home")
                              : root.label;
                    return (
                      <button
                        key={root.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => navigateHostDirectory(root.path)}
                        className={cn(
                          "inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-composer-control px-2.5 text-xs leading-6.5 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          isSelected
                            ? "bg-(--glimmer-pick-desk) text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {rootLabel}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Breadcrumbs + Up / Upload actions */}
              <div className="flex flex-wrap items-center gap-2">
                {hostBreadcrumbs.length > 0 ? (
                  <nav
                    aria-label={t("Breadcrumb aria")}
                    className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-stardust-body leading-4.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {hostBreadcrumbs.map((crumb, index) => {
                      const isLast = index === hostBreadcrumbs.length - 1;
                      return (
                        <div key={crumb.path} className="flex shrink-0 items-center gap-1">
                          {index > 0 ? (
                            <ChevronRightIcon
                              aria-hidden
                              className="size-3 shrink-0 text-muted-foreground/50"
                            />
                          ) : null}
                          <button
                            type="button"
                            disabled={isLast}
                            onClick={() => navigateHostDirectory(crumb.path)}
                            className={cn(
                              "rounded-md px-1 py-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                              isLast
                                ? "cursor-default font-medium text-foreground"
                                : "cursor-pointer text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
                            )}
                          >
                            {crumb.name}
                          </button>
                        </div>
                      );
                    })}
                  </nav>
                ) : (
                  <span className="flex-1" />
                )}

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={hostParentPath === null || hostListLoading}
                    onClick={() => {
                      if (hostParentPath !== null) {
                        navigateHostDirectory(hostParentPath);
                      }
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    <CornerLeftUpIcon aria-hidden className="size-3.5" />
                    <span>{t("Parent folder")}</span>
                  </button>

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
                  <button
                    type="button"
                    disabled={!hostPath}
                    onClick={() => hostUploadInputRef.current?.click()}
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-(--glimmer-seg) px-2.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors duration-120 hover:bg-(--glimmer-seg-on) disabled:pointer-events-none disabled:opacity-40"
                  >
                    <UploadIcon aria-hidden className="size-3.5" />
                    <span>{t("Upload to folder")}</span>
                  </button>
                </div>
              </div>

              {/* Search + sort row */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <InputGroup className="min-w-0 flex-1">
                  <InputGroupAddon align="inline-start">
                    <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    size="compact"
                    type="text"
                    value={hostSearchDraft}
                    aria-label={t("Search folder aria")}
                    placeholder={t("Search folder placeholder")}
                    onChange={(event) => setHostSearchDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && hostPath) {
                        const trimmed = hostSearchDraft.trim();
                        hostSearchQueryRef.current = trimmed;
                        setHostSearchQuery(trimmed);
                        void loadHostDirectory(hostPath, trimmed, hostSort);
                      }
                    }}
                  />
                  {hostSearchDraft.length > 0 ? (
                    <InputGroupAddon align="inline-end">
                      <button
                        type="button"
                        aria-label={t("Clear search")}
                        onClick={() => {
                          setHostSearchDraft("");
                          setHostSearchQuery("");
                          hostSearchQueryRef.current = "";
                          if (hostPath) {
                            void loadHostDirectory(hostPath, "", hostSort);
                          }
                        }}
                        className="inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:text-foreground"
                      >
                        <XIcon aria-hidden className="size-3.5" />
                      </button>
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>

                <div
                  role="group"
                  aria-label={t("Sort latest")}
                  className="inline-flex shrink-0 items-center gap-0.5 self-start rounded-rail-item bg-(--glimmer-seg) p-0.5 sm:self-auto"
                >
                  <button
                    type="button"
                    aria-pressed={hostSort === "mtime"}
                    onClick={() => handleHostSortChange("mtime")}
                    className={cn(
                      "h-6 cursor-pointer rounded-composer-control px-2.5 text-xs leading-6 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      hostSort === "mtime"
                        ? "bg-(--glimmer-seg-on) text-foreground"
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
                      "h-6 cursor-pointer rounded-composer-control px-2.5 text-xs leading-6 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      hostSort === "name"
                        ? "bg-(--glimmer-seg-on) text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t("Sort name")}
                  </button>
                </div>
              </div>

              {/* Isolated active transfer queue bar */}
              <HostTransferActivitySection />

              {hostListError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
                  <span className="min-w-0 flex-1 break-words">{hostListError}</span>
                  {hostPath ? (
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => void loadHostDirectory(hostPath, hostSearchQuery, hostSort)}
                    >
                      {t("Retry")}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {/* Frameless 34px table */}
              {hostListLoading && hostEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14 text-muted-foreground">
                  <Spinner size="md" tone="muted" />
                  <p className="text-xs">{t("Host list loading")}</p>
                </div>
              ) : !hostListError && hostEntries.length === 0 && hostPath ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
                  <FolderOpenIcon aria-hidden className="size-6 text-muted-foreground/65" />
                  <p className="text-sm font-medium text-foreground">
                    {hostSearchQuery ? t("Host empty search") : t("Host empty folder")}
                  </p>
                </div>
              ) : hostEntries.length > 0 ? (
                <div>
                  <HostFsEntriesTable
                    entries={visibleHostEntries}
                    nowMs={nowMs}
                    locale={locale}
                    folderLabel={t("Folder label")}
                    downloadLabel={t("Download")}
                    onOpenDirectory={navigateHostDirectory}
                    onDownloadFile={handleDownloadHostEntry}
                  />
                  <IncrementalLoadFooter
                    locale={locale}
                    shownCount={visibleHostEntries.length}
                    totalCount={hostEntries.length}
                    stepSize={HOST_ENTRIES_LOAD_STEP}
                    enabled={hostPaneVisible}
                    scrollRootRef={hostScrollRef}
                    onLoadMore={handleLoadMoreHostEntries}
                    onShowAll={handleShowAllHostEntries}
                  />
                </div>
              ) : null}
            </div>

            {draggingZone === "host-fs" ? (
              <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border border-(--glimmer-lamp) bg-background/92">
                <div className="text-center">
                  <p className="text-sm font-semibold text-foreground">{t("Host drop title")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Host drop subtitle", { folder: activeFolderDisplayName })}
                  </p>
                </div>
              </div>
            ) : null}
          </section>

          {/* Right pane (~44%): Dropbox & Text Snippets */}
          <section
            ref={dropboxScrollRef}
            onDragEnter={handleZoneDragEnter("dropbox")}
            onDragOver={handleZoneDragOver}
            onDragLeave={handleZoneDragLeave("dropbox")}
            onDrop={handleZoneDrop("dropbox")}
            className={cn(
              "relative min-h-0 min-w-0 overflow-y-auto border-(--glimmer-line) px-5 py-5 sm:px-7 @min-[900px]/transfer:block @min-[900px]/transfer:border-l @min-[900px]/transfer:pr-8 @min-[900px]/transfer:pl-7",
              !dropboxPaneVisible && "hidden",
            )}
          >
            <div className="flex flex-col gap-3 pb-6">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-stardust-card leading-5.5 font-semibold text-foreground">
                  {t("Tab dropbox")}
                </h2>
                <span className="text-xs text-muted-foreground">
                  {formatDropboxSubtitle(locale)}
                </span>
              </div>

              {/* Clean frameless drop zone */}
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
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "flex w-full cursor-pointer flex-col items-center justify-center rounded-xl px-4 py-4.5 text-center transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  draggingZone === "dropbox"
                    ? "bg-(--glimmer-lamp-ring) ring-1 ring-(--glimmer-lamp)"
                    : "bg-(--glimmer-seg) hover:bg-(--glimmer-seg-on)",
                )}
              >
                <span className="text-sm leading-5 font-medium text-foreground">
                  {t("Upload title")}
                </span>
                <span className="mt-1 text-xs leading-4 text-muted-foreground">
                  {t("Upload subtitle", { limit: maxLimitLabel })}
                </span>
              </button>

              {/* Quick text snippet composer */}
              <div className="flex flex-col gap-2 rounded-rail-item bg-(--glimmer-seg) p-2.5">
                <Textarea
                  ref={textInputRef}
                  rows={2}
                  value={textDraft}
                  aria-label={t("Text input aria")}
                  placeholder={t("Text placeholder")}
                  onChange={(event) => setTextDraft(event.target.value)}
                  onKeyDown={handleTextKeyDown}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{t("Shortcut hint")}</span>
                  <button
                    type="button"
                    disabled={sendingText || textDraft.trim().length === 0}
                    onClick={() => void handleSendText()}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-45",
                      textDraft.trim().length > 0
                        ? "bg-(--glimmer-inv) text-(--glimmer-inv-ink)"
                        : "bg-(--glimmer-seg) text-muted-foreground",
                    )}
                  >
                    {sendingText ? (
                      <Spinner size="xs" />
                    ) : (
                      <SendIcon aria-hidden className="size-3" />
                    )}
                    <span>{sendingText ? t("Sending text") : t("Send text")}</span>
                  </button>
                </div>
              </div>

              {/* Isolated dropbox upload queue */}
              <DropboxUploadQueueSection />

              {loadError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
                  <span className="min-w-0 flex-1 break-words">{loadError}</span>
                  <Button size="xs" variant="ghost-muted" onClick={() => void fetchItems("manual")}>
                    {t("Retry")}
                  </Button>
                </div>
              ) : null}

              {/* Hairline records list */}
              <div className="mt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 text-xs text-muted-foreground">
                  <span className="glimmer-num">
                    {t("List summary", { count: items.length, days: retentionDays })}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={clearingScope !== null}
                      aria-label={t("Clear expired")}
                      onClick={() => void handleClearScope("expired")}
                      className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45"
                    >
                      {t("Clear expired")}
                    </button>
                    {items.length > 0 ? (
                      <button
                        type="button"
                        disabled={clearingScope !== null}
                        aria-label={t("Clear all")}
                        onClick={() => setClearAllDialogOpen(true)}
                        className="cursor-pointer text-xs text-(--glimmer-bad) transition-colors hover:underline disabled:opacity-45"
                      >
                        {t("Clear all")}
                      </button>
                    ) : null}
                  </div>
                </div>

                {loading ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
                    <Spinner size="md" tone="muted" />
                    <p className="text-xs">{t("Loading items")}</p>
                  </div>
                ) : items.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center">
                    <p className="text-sm font-medium text-foreground">{t("Empty title")}</p>
                    <p className="max-w-xs text-xs text-muted-foreground">{t("Empty hint")}</p>
                  </div>
                ) : (
                  <div>
                    {visibleDropboxItems.map((item, itemIndex) => {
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
                      const expiry = formatFileTransferRemainingExpiry(
                        item.expiresAt,
                        nowMs,
                        locale,
                      );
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
                          className={cn(
                            "grid grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-x-2.5 py-2.5",
                            itemIndex > 0 && "border-t border-(--glimmer-line)",
                          )}
                        >
                          {item.isImage ? (
                            <FileTransferImageThumb
                              item={item}
                              ariaLabel={t("Image preview aria", { name: item.name })}
                              onPreview={(target, src) =>
                                setImagePreview({ item: target, initialSrc: src })
                              }
                            />
                          ) : (
                            <span className="inline-grid size-8 shrink-0 place-items-center rounded-lg bg-(--glimmer-seg)">
                              {renderFileTypeIcon(item)}
                            </span>
                          )}

                          <div className="min-w-0">
                            {isText ? (
                              <div>
                                {showCustomTextTitle ? (
                                  <p className="truncate text-xs font-medium text-muted-foreground">
                                    {item.name}
                                  </p>
                                ) : null}
                                <p
                                  className={cn(
                                    "font-mono text-xs leading-4.5 break-words whitespace-pre-wrap text-foreground select-text",
                                    !isExpanded && "line-clamp-2",
                                  )}
                                >
                                  {displayText}
                                </p>
                                {canExpand ? (
                                  <button
                                    type="button"
                                    disabled={isLoadingText}
                                    onClick={() => toggleExpandText(item)}
                                    className="mt-0.5 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                                  >
                                    {isLoadingText ? <Spinner size="xs" /> : null}
                                    <span>
                                      {isExpanded ? t("Collapse text") : t("Expand text")}
                                    </span>
                                  </button>
                                ) : null}
                              </div>
                            ) : (
                              <p className="truncate text-stardust-body leading-4.5 font-medium text-foreground">
                                {item.name}
                              </p>
                            )}

                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs leading-4 text-muted-foreground">
                              <span className="glimmer-num">
                                {isText
                                  ? resolvedFullText !== undefined
                                    ? `${t("Text badge")} ${t("{count} chars", { count: resolvedFullText.length })}`
                                    : `${t("Text badge")} ${formatFileTransferBytes(item.textSizeBytes ?? item.sizeBytes)}`
                                  : formatFileTransferBytes(item.sizeBytes)}
                              </span>
                              <span>{sourceLabel}</span>
                              {createdLabel ? <span>{createdLabel}</span> : null}
                              {expiry.label ? (
                                <span
                                  className={cn(
                                    expiry.expired
                                      ? "text-(--glimmer-bad)"
                                      : expiry.soon
                                        ? "font-medium text-foreground"
                                        : "text-muted-foreground",
                                  )}
                                >
                                  {expiry.label}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isLoadingText || isBusy}
                              aria-label={t("Insert into composer")}
                              onClick={() => void handleInsertItemIntoComposer(item)}
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                            >
                              <SendIcon aria-hidden className="size-3.5" />
                              <span className="hidden sm:inline">{t("Insert into composer")}</span>
                            </button>
                            {isText ? (
                              <button
                                type="button"
                                disabled={isLoadingText}
                                onClick={() => void handleCopyTextItem(item)}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                              >
                                {isLoadingText ? (
                                  <Spinner size="xs" />
                                ) : isCopied ? (
                                  <CheckIcon aria-hidden className="size-3.5" />
                                ) : (
                                  <CopyIcon aria-hidden className="size-3.5" />
                                )}
                                <span>{isCopied ? t("Copied") : t("Copy text")}</span>
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDownloadItem(item)}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                                >
                                  {isBusy ? <Spinner size="xs" /> : null}
                                  <span>{t("Download")}</span>
                                </button>
                                {isElectron ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    aria-label={t("Open folder")}
                                    onClick={() => void handleRevealItem(item)}
                                    className="inline-grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                                  >
                                    <FolderOpenIcon aria-hidden className="size-3.5" />
                                  </button>
                                ) : null}
                              </>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              aria-label={t("Delete")}
                              onClick={() => void handleDeleteItem(item)}
                              className="inline-grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/75 transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-(--glimmer-bad) disabled:opacity-45"
                            >
                              <Trash2Icon aria-hidden className="size-3.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}

                    <IncrementalLoadFooter
                      locale={locale}
                      shownCount={visibleDropboxItems.length}
                      totalCount={items.length}
                      stepSize={DROPBOX_ITEMS_LOAD_STEP}
                      enabled={dropboxPaneVisible}
                      scrollRootRef={dropboxScrollRef}
                      onLoadMore={handleLoadMoreDropboxItems}
                      onShowAll={handleShowAllDropboxItems}
                    />
                  </div>
                )}
              </div>
            </div>

            {draggingZone === "dropbox" ? (
              <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border border-(--glimmer-lamp) bg-background/92">
                <div className="text-center">
                  <p className="text-sm font-semibold text-foreground">{t("Drop overlay title")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{t("Drop overlay subtitle")}</p>
                </div>
              </div>
            ) : null}
          </section>
        </div>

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
