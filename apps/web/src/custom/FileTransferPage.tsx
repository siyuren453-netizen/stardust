import type { EnvironmentId } from "@t3tools/contracts";
import {
  CheckIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  CopyIcon,
  CornerLeftUpIcon,
  DownloadIcon,
  EyeIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileCode2Icon,
  FileIcon,
  FileImageIcon,
  FileTextIcon,
  FileVideoIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  FolderSearchIcon,
  HardDriveIcon,
  InboxIcon,
  PackageIcon,
  PencilIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  ServerIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import {
  memo,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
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
import { Input } from "../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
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
  createHostFsFolder,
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
  previewHostFsText,
  renameHostFsEntry,
  resolveFileTransferImageSrc,
  revealFileTransferItem,
  searchHostFs,
  sendFileTransferText,
  subscribeFileTransferEvents,
  type FileTransferConnectionState,
  type FileTransferItem,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsRoot,
  type HostFsSort,
  type HostFsTextPreviewPayload,
} from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";
import { insertTextIntoActiveComposer } from "./activeComposerRegistry";
import {
  useMultiHostEnvironments,
  type MultiHostEnvironmentsResult,
} from "./multiHostEnvironments";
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

const hostSystemFileNames = new Set(["desktop.ini", "thumbs.db", ".ds_store"]);

function showHostEntry(entry: HostFsEntry): boolean {
  return entry.kind !== "file" || !hostSystemFileNames.has(entry.name.toLowerCase());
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
  environmentId,
  ariaLabel,
  onPreview,
}: {
  readonly item: FileTransferItem;
  readonly environmentId: EnvironmentId | null;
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

    void resolveFileTransferImageSrc(item.id, {
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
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
  }, [item.id, environmentId]);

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
  environmentId,
  onClose,
  onDownload,
  onReveal,
  downloading,
}: {
  readonly preview: ImagePreviewState | null;
  readonly environmentId: EnvironmentId | null;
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

    void resolveFileTransferImageSrc(itemId, {
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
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
  }, [itemId, initialSrc, environmentId]);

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

function HostFsTextPreviewDialog({
  entry,
  environmentId,
  onClose,
  onSendToComposer,
  onDownload,
  onCopyFailed,
}: {
  readonly entry: HostFsEntry | null;
  readonly environmentId: EnvironmentId | null;
  readonly onClose: () => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onDownload: (target: HostFsEntry) => void;
  readonly onCopyFailed: () => void;
}) {
  const { t } = useFileTransferText();
  const [state, setState] = useState<{
    readonly path: string;
    readonly data: HostFsTextPreviewPayload | null;
    readonly error: string | null;
  }>({ path: "", data: null, error: null });
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const targetPath = entry?.path ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches bounded read-only text preview for the selected host file and aborts on close or file switch.
  useEffect(() => {
    if (!targetPath) return;
    const controller = new AbortController();

    void previewHostFsText({
      path: targetPath,
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setState({ path: targetPath, data: result.data, error: null });
      } else if (!result.aborted) {
        setState({ path: targetPath, data: null, error: result.error });
      }
    });

    return () => {
      controller.abort();
    };
  }, [targetPath, environmentId]);

  const currentData = entry && state.path === entry.path ? state.data : null;
  const currentError = entry && state.path === entry.path ? state.error : null;
  const isLoading = Boolean(entry && state.path !== entry.path);
  const copied = Boolean(entry && copiedPath === entry.path);

  const handleCopyContent = async () => {
    if (!currentData || !entry) return;
    const ok = await writeTextToClipboard(currentData.content).catch(() => false);
    if (!ok) {
      onCopyFailed();
      return;
    }
    const activePath = entry.path;
    setCopiedPath(activePath);
    window.setTimeout(() => {
      setCopiedPath((prev) => (prev === activePath ? null : prev));
    }, COPIED_BADGE_DURATION_MS);
  };

  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{entry?.name ?? ""}</DialogTitle>
          {entry ? (
            <DialogDescription>
              <span className="block truncate font-mono text-xs">
                {`${entry.path} · ${formatFileTransferBytes(currentData?.sizeBytes ?? entry.size)}${currentData?.mimeType ? ` · ${currentData.mimeType}` : ""}`}
              </span>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="space-y-2 px-6 pb-4">
          {isLoading ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-muted-foreground">
              <Spinner size="md" tone="muted" />
              <p className="text-xs">{t("Preview loading")}</p>
            </div>
          ) : currentError ? (
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-(--glimmer-line) bg-muted/30 p-4 text-center text-xs text-(--glimmer-bad)">
              {currentError}
            </div>
          ) : currentData ? (
            <>
              {currentData.truncated ? (
                <div className="rounded-md border border-warning/35 bg-warning/10 px-3 py-1.5 text-xs text-warning-foreground">
                  {t("Preview truncated notice", {
                    size: formatFileTransferBytes(currentData.sizeBytes),
                  })}
                </div>
              ) : null}
              {currentData.content.length === 0 ? (
                <div className="flex min-h-32 items-center justify-center rounded-lg border border-(--glimmer-line) bg-muted/30 p-4 text-xs text-muted-foreground">
                  {t("Preview empty file")}
                </div>
              ) : (
                <pre
                  data-slot="host-fs-text-preview"
                  className="max-h-[55vh] overflow-auto rounded-lg border border-(--glimmer-line) bg-muted/35 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-foreground select-text"
                >
                  {currentData.content}
                </pre>
              )}
            </>
          ) : null}
        </div>
        {entry ? (
          <DialogFooter>
            {currentData ? (
              <Button variant="outline" size="sm" onClick={() => void handleCopyContent()}>
                {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                <span>{copied ? t("Copied") : t("Copy text")}</span>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => onSendToComposer(entry)}>
              <SendIcon aria-hidden />
              <span>{t("Insert into composer")}</span>
            </Button>
            <Button size="sm" onClick={() => onDownload(entry)}>
              <DownloadIcon aria-hidden />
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

function HostTransferActivitySection({ environmentId }: { environmentId: EnvironmentId | null }) {
  const { locale, t } = useFileTransferText();
  const snapshot = useWebFileTransferSnapshot();
  const matchesHost = (task: { environmentId?: EnvironmentId | null | undefined }) =>
    (task.environmentId ?? null) === environmentId;
  const hostUploads = snapshot.hostUploads.filter(matchesHost);
  const activeHostDownload =
    snapshot.activeHostDownload && matchesHost(snapshot.activeHostDownload)
      ? snapshot.activeHostDownload
      : null;
  const hostDownloadError = snapshot.hostDownloadErrors.find(matchesHost);
  const showDownloadProgress = activeHostDownload !== null && activeHostDownload.hasStreamProgress;

  if (hostUploads.length === 0 && !showDownloadProgress && !hostDownloadError) {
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

      {hostDownloadError ? (
        <ActiveTransferBar
          fileName={formatDownloadErrorTitle(locale, hostDownloadError.name)}
          detail={hostDownloadError.error}
          percent={null}
          isError
          actionLabel={t("Dismiss upload")}
          onAction={() => dismissWebHostDownloadError(hostDownloadError.id)}
        />
      ) : null}
    </section>
  );
}

function DropboxUploadQueueSection({ environmentId }: { environmentId: EnvironmentId | null }) {
  const { t } = useFileTransferText();
  const dropboxUploads = useWebFileTransferSnapshot().dropboxUploads.filter(
    (task) => (task.environmentId ?? null) === environmentId,
  );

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
  previewLabel,
  sendToChatLabel,
  renameLabel,
  downloadLabel,
  isDownloading,
  onOpenDirectory,
  onPreviewFile,
  onSendToComposer,
  onRenameEntry,
  onDownloadFile,
}: {
  readonly entry: HostFsEntry;
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly previewLabel: string;
  readonly sendToChatLabel: string;
  readonly renameLabel: string;
  readonly downloadLabel: string;
  readonly isDownloading: boolean;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onPreviewFile: (target: HostFsEntry) => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onRenameEntry: (target: HostFsEntry) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, nowMs, locale);
  const relativeHint =
    entry.relativePath && entry.relativePath !== entry.name ? entry.relativePath : null;

  if (entry.kind === "directory") {
    return (
      <div
        style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
        className="group grid min-h-[34px] w-full grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 rounded-lg px-2 text-left text-stardust-body leading-4.5 text-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) @max-[528px]/host-files:grid-cols-[16px_minmax(0,1fr)_auto] @max-[528px]/host-files:gap-x-2 @max-[528px]/host-files:py-1"
      >
        {renderHostFsEntryIcon(entry)}
        <button
          type="button"
          onClick={() => onOpenDirectory(entry.path)}
          className="min-w-0 cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap @max-[528px]/host-files:col-span-2 @max-[528px]/host-files:whitespace-normal @max-[528px]/host-files:break-words text-left font-medium outline-none focus-visible:underline"
        >
          <span>{entry.name}</span>
          {relativeHint ? (
            <span className="ml-1.5 text-2xs font-normal text-muted-foreground">
              {relativeHint}
            </span>
          ) : null}
        </button>
        <div className="contents @max-[528px]/host-files:col-start-2 @max-[528px]/host-files:flex @max-[528px]/host-files:min-w-0 @max-[528px]/host-files:flex-wrap @max-[528px]/host-files:gap-x-2">
          <span className="glimmer-num text-right text-xs whitespace-nowrap text-muted-foreground">
            {folderLabel}
          </span>
          <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
            {modifiedLabel}
          </span>
        </div>
        <div className="flex items-center justify-end gap-0.5 @max-[528px]/host-files:col-start-3">
          <button
            type="button"
            aria-label={`${sendToChatLabel} ${entry.name}`}
            onClick={() => onSendToComposer(entry)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
          >
            <SendIcon aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`${renameLabel} ${entry.name}`}
            onClick={() => onRenameEntry(entry)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
          >
            <PencilIcon aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={entry.name}
            onClick={() => onOpenDirectory(entry.path)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground/60 hover:bg-(--glimmer-seg) hover:text-foreground"
          >
            <ChevronRightIcon aria-hidden className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
      className="group grid min-h-[34px] grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 rounded-lg px-2 text-stardust-body leading-4.5 text-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) @max-[528px]/host-files:grid-cols-[16px_minmax(0,1fr)_auto] @max-[528px]/host-files:gap-x-2 @max-[528px]/host-files:py-1"
    >
      {renderHostFsEntryIcon(entry)}
      <div className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap @max-[528px]/host-files:col-span-2 @max-[528px]/host-files:whitespace-normal @max-[528px]/host-files:break-words">
        <span>{entry.name}</span>
        {relativeHint ? (
          <span className="ml-1.5 text-2xs text-muted-foreground">{relativeHint}</span>
        ) : null}
      </div>
      <div className="contents @max-[528px]/host-files:col-start-2 @max-[528px]/host-files:flex @max-[528px]/host-files:min-w-0 @max-[528px]/host-files:flex-wrap @max-[528px]/host-files:gap-x-2">
        <span className="glimmer-num text-right text-xs whitespace-nowrap text-muted-foreground">
          {formatFileTransferBytes(entry.size)}
        </span>
        <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
          {modifiedLabel}
        </span>
      </div>
      <div className="flex items-center justify-end gap-0.5 @max-[528px]/host-files:col-start-3">
        <button
          type="button"
          aria-label={`${previewLabel} ${entry.name}`}
          onClick={() => onPreviewFile(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <EyeIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`${sendToChatLabel} ${entry.name}`}
          onClick={() => onSendToComposer(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <SendIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`${renameLabel} ${entry.name}`}
          onClick={() => onRenameEntry(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <PencilIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={isDownloading}
          aria-label={`${downloadLabel} ${entry.name}`}
          onClick={() => onDownloadFile(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 group-hover:opacity-100"
        >
          {isDownloading ? (
            <Spinner size="xs" />
          ) : (
            <DownloadIcon aria-hidden className="size-3.5" />
          )}
        </button>
      </div>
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
  environmentId,
  nowMs,
  locale,
  folderLabel,
  previewLabel,
  sendToChatLabel,
  renameLabel,
  downloadLabel,
  onOpenDirectory,
  onPreviewFile,
  onSendToComposer,
  onRenameEntry,
  onDownloadFile,
}: {
  readonly entries: readonly HostFsEntry[];
  readonly environmentId: EnvironmentId | null;
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly previewLabel: string;
  readonly sendToChatLabel: string;
  readonly renameLabel: string;
  readonly downloadLabel: string;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onPreviewFile: (target: HostFsEntry) => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onRenameEntry: (target: HostFsEntry) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const activeDownloadPath = useActiveHostDownloadPath(environmentId);
  const cols = formatTableHeaders(locale);
  return (
    <div className="@container/host-files -mx-2">
      <div className="grid h-7 @max-[528px]/host-files:hidden grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 border-b border-(--glimmer-line) px-2 text-xs font-medium text-muted-foreground select-none">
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
            previewLabel={previewLabel}
            sendToChatLabel={sendToChatLabel}
            renameLabel={renameLabel}
            downloadLabel={downloadLabel}
            isDownloading={entry.kind === "file" && activeDownloadPath === entry.path}
            onOpenDirectory={onOpenDirectory}
            onPreviewFile={onPreviewFile}
            onSendToComposer={onSendToComposer}
            onRenameEntry={onRenameEntry}
            onDownloadFile={onDownloadFile}
          />
        ))}
      </div>
    </div>
  );
}

type TransferToast = Parameters<typeof toastManager.add>[0];

export function FileTransferPage() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const { allTargets, primaryEnvironmentId, labelById } = useMultiHostEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const effectiveEnvironmentId: EnvironmentId | null =
    selectedEnvironmentId &&
    allTargets.some((target) => target.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (primaryEnvironmentId ?? allTargets[0]?.environmentId ?? null);
  const [visitedHosts, setVisitedHosts] = useState(() => [effectiveEnvironmentId]);
  const registeredHosts = new Set<EnvironmentId | null>(
    allTargets.map((target) => target.environmentId),
  );
  registeredHosts.add(effectiveEnvironmentId);
  const retainedHosts = visitedHosts.filter((id) => registeredHosts.has(id));
  if (
    retainedHosts.length !== visitedHosts.length ||
    !visitedHosts.includes(effectiveEnvironmentId)
  ) {
    if (!retainedHosts.includes(effectiveEnvironmentId)) retainedHosts.push(effectiveEnvironmentId);
    setVisitedHosts(retainedHosts);
  }
  const [activeTab, setActiveTab] = useState<ActiveTab>("host-fs");

  const pendingNoticesRef = useRef(new Map<EnvironmentId | null, TransferToast[]>());
  const isCurrentHost = useStableCallback(
    (environmentId: EnvironmentId | null) => environmentId === effectiveEnvironmentId,
  );
  const notifyHost = useStableCallback(
    (environmentId: EnvironmentId | null, notice: TransferToast) => {
      if (isCurrentHost(environmentId)) {
        toastManager.add(notice);
      } else if (registeredHosts.has(environmentId)) {
        const pending = pendingNoticesRef.current.get(environmentId);
        if (pending) pending.push(notice);
        else pendingNoticesRef.current.set(environmentId, [notice]);
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Routes background transfer notifications by their originating host.
  useEffect(() => {
    setWebFileTransferNotifier(({ environmentId, type, title }) => {
      notifyHost(environmentId ?? null, { type, title });
    });
    return () => setWebFileTransferNotifier(({ type, title }) => toastManager.add({ type, title }));
  }, [notifyHost]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Delivers a background notification when its originating host is shown.
  useEffect(() => {
    for (const id of pendingNoticesRef.current.keys()) {
      if (!registeredHosts.has(id)) pendingNoticesRef.current.delete(id);
    }
    if (keepAliveHidden) return;
    const notices = pendingNoticesRef.current.get(effectiveEnvironmentId);
    if (notices) {
      pendingNoticesRef.current.delete(effectiveEnvironmentId);
      for (const notice of notices) toastManager.add(notice);
    }
  }, [effectiveEnvironmentId, keepAliveHidden, registeredHosts]);

  return visitedHosts.map((environmentId) => (
    <FileTransferHostPage
      key={environmentId ?? ""}
      effectiveEnvironmentId={environmentId}
      allTargets={allTargets}
      labelById={labelById}
      activeTab={activeTab}
      onSwitchTab={setActiveTab}
      onSelectHost={setSelectedEnvironmentId}
      inactiveHost={environmentId !== effectiveEnvironmentId}
      keepAliveHidden={keepAliveHidden || environmentId !== effectiveEnvironmentId}
      isCurrentHost={isCurrentHost}
      notifyHost={notifyHost}
    />
  ));
}

function FileTransferHostPage({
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
      if (
        syncedVersion === versionAtStart ||
        syncedVersion === null ||
        result.data.version >= syncedVersion
      ) {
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
        const entries = result.data.entries.filter(showHostEntry);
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

  const handleSendText = async () => {
    if (sendingTextRef.current) return;
    const draftSnapshot = textDraft;
    if (!draftSnapshot.trim()) {
      notify({ type: "info", title: t("Text send empty") });
      return;
    }
    sendingTextRef.current = true;
    setSendingText(true);
    setTextDraft("");
    let result: Awaited<ReturnType<typeof sendFileTransferText>>;
    try {
      result = await sendFileTransferText({ text: draftSnapshot, ...envOption });
    } catch (error) {
      sendingTextRef.current = false;
      setSendingText(false);
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
      notify({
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
      notify({ type: "success", title: t("Text sent") });
    } else {
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
      notify({ type: "error", title: result.error });
    }
  };

  const handlePasteAndSendClipboard = async () => {
    if (pastingClipboard) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
      notify({ type: "info", title: t("Clipboard denied") });
      return;
    }
    setPastingClipboard(true);
    let uploadedFiles: File[] = [];
    let clipboardText = "";
    let permissionError = false;

    if (typeof clipboard.read === "function") {
      try {
        const clipboardItems = await clipboard.read();
        const now = readNowMs();
        for (let itemIndex = 0; itemIndex < clipboardItems.length; itemIndex += 1) {
          const item = clipboardItems[itemIndex]!;
          const imageType = item.types.find((type) => type.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split("/")[1]?.split(";")[0]?.replace("jpeg", "jpg") || "png";
            uploadedFiles.push(
              new File(
                [blob],
                `clipboard-${now}${itemIndex > 0 ? `-${itemIndex + 1}` : ""}.${ext}`,
                {
                  type: imageType,
                  lastModified: now,
                },
              ),
            );
            continue;
          }
          if (!clipboardText && item.types.includes("text/plain")) {
            const blob = await item.getType("text/plain");
            clipboardText = await blob.text();
          }
        }
      } catch {
        permissionError = true;
      }
    }

    if (
      uploadedFiles.length === 0 &&
      !clipboardText.trim() &&
      typeof clipboard.readText === "function"
    ) {
      try {
        clipboardText = await clipboard.readText();
        permissionError = false;
      } catch {
        permissionError = true;
      }
    }

    if (uploadedFiles.length > 0) {
      setPastingClipboard(false);
      enqueueFiles(uploadedFiles);
      return;
    }

    const trimmedText = clipboardText.trim();
    if (trimmedText.length > 0) {
      const result = await sendFileTransferText({ text: clipboardText, ...envOption });
      setPastingClipboard(false);
      if (result.ok) {
        setNowMs(readNowMs());
        lastSyncedVersionRef.current = result.version;
        setItems((current) => mergeTransferItem(current, result.item));
        notify({ type: "success", title: t("Text sent") });
      } else {
        notify({ type: "error", title: result.error });
      }
      return;
    }

    setPastingClipboard(false);
    notify({
      type: "info",
      title: permissionError ? t("Clipboard denied") : t("Clipboard empty"),
    });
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
      if (!isWideSplitRef.current && activeTab === "host-fs") {
        enqueueHostFiles(payload.files);
      } else {
        enqueueFiles(payload.files);
      }
      return;
    }

    if (!isWideSplitRef.current && activeTab !== "dropbox") {
      return;
    }

    const pastedText = payload.text.trim();
    if (!pastedText) return;

    event.preventDefault();
    setTextDraft((current) =>
      current.trim().length > 0 ? `${current}\n${payload.text}` : payload.text,
    );
    textInputRef.current?.focus();
    notify({ type: "info", title: t("Pasted into text box") });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads host filesystem roots, initial dropbox list, SSE live updates, and background transfer completion sync while visible; parking via keep-alive tears down page SSE/fetches immediately while background uploads/downloads continue.
  useEffect(() => {
    if (keepAliveHidden) {
      listAbortRef.current?.abort();
      hostRootsAbortRef.current?.abort();
      hostListAbortRef.current?.abort();
      return;
    }

    const abortController = new AbortController();
    textFetchAbortRef.current = abortController;
    if (!initializedRef.current) {
      initializedRef.current = true;
      void loadHostRoots(true);
      void fetchItems("initial");
    } else {
      if (!hostRootsLoadedRef.current) {
        void loadHostRoots(true);
      } else if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
      void fetchItems("silent");
    }

    const unsubscribe = subscribeFileTransferEvents({
      ...(effectiveEnvironmentId ? { environmentId: effectiveEnvironmentId } : {}),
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
      if ((event.environmentId ?? null) !== effectiveEnvironmentId) return;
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
          hostRecursiveSearchRef.current,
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
    };
  }, [fetchItems, loadHostDirectory, loadHostRoots, effectiveEnvironmentId, keepAliveHidden]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears the copy indicator timer when the host page unmounts.
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Applies upload receipts to the originating list even while another host is visible.
  useEffect(() => {
    return subscribeWebFileTransferCompletion((event) => {
      if (
        (event.environmentId ?? null) !== effectiveEnvironmentId ||
        event.kind !== "dropbox-upload" ||
        event.status !== "completed" ||
        !event.item
      )
        return;
      if (event.version !== undefined) {
        if (lastSyncedVersionRef.current !== null && event.version < lastSyncedVersionRef.current)
          return;
        lastSyncedVersionRef.current = event.version;
      }
      const item = event.item;
      setNowMs(readNowMs());
      setItems((current) => mergeTransferItem(current, item));
    });
  }, [effectiveEnvironmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounces host directory search queries while visible before issuing server requests.
  useEffect(() => {
    if (keepAliveHidden) return;
    const trimmed = hostSearchDraft.trim();
    if (trimmed === hostSearchQueryRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      hostSearchQueryRef.current = trimmed;
      setHostSearchQuery(trimmed);
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          trimmed,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
    }, HOST_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hostSearchDraft, loadHostDirectory, keepAliveHidden]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Attaches global clipboard paste listener only while visible so parked FileTransferPage never hijacks paste in ChatView.
  useEffect(() => {
    if (keepAliveHidden) return;
    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [handleGlobalPaste, keepAliveHidden]);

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
    if (!snippet || !snippet.trim() || !isCurrentHost(effectiveEnvironmentId)) return;
    const result = insertTextIntoActiveComposer(snippet, { allowRememberedFallback: true });
    if (result.inserted) {
      notify({
        type: "success",
        title: t("Inserted into composer"),
        description: item.name,
      });
      return;
    }
    notify({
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
    if (content === null || !isCurrentHost(effectiveEnvironmentId)) return;
    const copied = await writeTextToClipboard(content).catch(() => false);
    if (!copied) {
      notify({ type: "error", title: t("Copy failed") });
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
    const result = await revealFileTransferItem(item.id, envOption);
    setItemBusy(item.id, false);
    if (result.ok) {
      notify({ type: "success", title: t("Reveal succeeded") });
    } else {
      notify({ type: "error", title: result.error });
    }
  };

  const handleDownloadItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await downloadFileTransferItem(item, envOption);
    setItemBusy(item.id, false);
    if (result.ok) return;
    notify({ type: "error", title: result.error });
  };

  const handleDeleteItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await deleteFileTransferItem(item.id, envOption);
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
      setImagePreview((current) => (current?.item.id === item.id ? null : current));
      notify({ type: "success", title: t("Delete succeeded") });
    } else {
      notify({ type: "error", title: result.error });
    }
  };

  const handleClearScope = async (scope: "expired" | "all") => {
    if (clearingScope !== null) return;
    setClearingScope(scope);
    const result = await clearFileTransferItems(scope, envOption);
    setClearingScope(null);
    if (result.ok) {
      lastSyncedVersionRef.current = result.version;
      if (scope === "all") {
        setClearAllDialogOpen(false);
        setItems([]);
        loadedTextByIdRef.current = {};
        setLoadedTextById({});
        setImagePreview(null);
        notify({ type: "success", title: t("Clear all succeeded") });
      } else if (result.deletedCount > 0) {
        notify({
          type: "success",
          title: t("Clear expired succeeded", { count: result.deletedCount }),
        });
        void fetchItems("silent");
      } else {
        notify({ type: "info", title: t("Clear expired none") });
      }
    } else {
      notify({ type: "error", title: result.error });
      void fetchItems("silent");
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

  const effectiveConnectionState: FileTransferConnectionState = keepAliveHidden
    ? "paused"
    : connectionState;
  const statusLabel =
    effectiveConnectionState === "connected"
      ? t("Status connected")
      : effectiveConnectionState === "reconnecting"
        ? t("Status reconnecting")
        : effectiveConnectionState === "paused"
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
  const visibleHostEntries = hostEntries.slice(0, effectiveVisibleHostLimit);
  const visibleBreadcrumbs = hostBreadcrumbs.filter(
    (crumb, index) =>
      index !== 0 ||
      !/^[a-z]:[\\/]?$/i.test(crumb.name) ||
      !hostRoots.some(
        (root) => normalizePathForCompare(root.path) === normalizePathForCompare(crumb.path),
      ),
  );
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

  const hostPaneVisible = !keepAliveHidden && (isWideSplit || activeTab === "host-fs");
  const dropboxPaneVisible = !keepAliveHidden && (isWideSplit || activeTab === "dropbox");

  if (inactiveHost) return null;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        ref={workspaceRef}
        className="@container/transfer relative flex min-h-0 min-w-0 flex-1 flex-col bg-transparent"
      >
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="relative z-20 gap-2 border-b border-(--glimmer-line) bg-transparent sm:gap-3"
        >
          <div className="flex h-full min-w-0 flex-1 items-center gap-3">
            <h1 className="truncate text-sm leading-5 font-semibold text-foreground">
              {t("File transfer")}
            </h1>
            <span className="inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {effectiveConnectionState === "connected" ? (
                <span aria-hidden className="glimmer-lamp-sm" />
              ) : null}
              <span>{statusLabel}</span>
            </span>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex h-full shrink-0 items-center gap-1.5">
            {allTargets.length > 1 && effectiveEnvironmentId ? (
              <Select
                value={effectiveEnvironmentId}
                onValueChange={(value) => {
                  if (value) onSelectHost(value as EnvironmentId);
                }}
              >
                <SelectTrigger size="compact" variant="ghost" aria-label={t("Select host")}>
                  <ServerIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  <SelectValue>
                    {labelById.get(effectiveEnvironmentId) ?? effectiveEnvironmentId}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {allTargets.map((target) => (
                    <SelectItem key={target.environmentId} value={target.environmentId}>
                      {target.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              disabled={pastingClipboard}
              aria-label={t("Paste and send clipboard")}
              onClick={() => void handlePasteAndSendClipboard()}
            >
              {pastingClipboard ? <Spinner size="xs" /> : <ClipboardPasteIcon aria-hidden />}
              <span className="hidden sm:inline">{t("Paste and send clipboard")}</span>
            </Button>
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
              onClick={() => onSwitchTab("host-fs")}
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
              onClick={() => onSwitchTab("dropbox")}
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

        {/* Wide (>= 900px) even side-by-side split; narrow falls back to active tab */}
        <div className="grid min-h-0 flex-1 grid-cols-1 @min-[900px]/transfer:grid-cols-2">
          {/* Left pane: Host PC Filesystem */}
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
                {visibleBreadcrumbs.length > 0 ? (
                  <nav
                    aria-label={t("Breadcrumb aria")}
                    className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-stardust-body leading-4.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {visibleBreadcrumbs.map((crumb, index) => {
                      const isLast = index === visibleBreadcrumbs.length - 1;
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

                  <button
                    type="button"
                    disabled={!hostPath}
                    onClick={() => {
                      setMkdirNameDraft("");
                      setMkdirDialogOpen(true);
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    <FolderPlusIcon aria-hidden className="size-3.5" />
                    <span>{t("New folder")}</span>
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
              <div className="flex flex-wrap items-center gap-2">
                <InputGroup className="min-w-32 flex-1">
                  <InputGroupAddon align="inline-start">
                    <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    size="compact"
                    type="text"
                    value={hostSearchDraft}
                    aria-label={t("Search folder aria")}
                    placeholder={
                      hostRecursiveSearch
                        ? t("Recursive search placeholder")
                        : t("Search folder placeholder")
                    }
                    onChange={(event) => setHostSearchDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && hostPath) {
                        const trimmed = hostSearchDraft.trim();
                        hostSearchQueryRef.current = trimmed;
                        setHostSearchQuery(trimmed);
                        void loadHostDirectory(hostPath, trimmed, hostSort, hostRecursiveSearch);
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
                          setHostSearchTruncated(false);
                          setHostSearchScannedCount(0);
                          if (hostPath) {
                            void loadHostDirectory(hostPath, "", hostSort, false);
                          }
                        }}
                        className="inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:text-foreground"
                      >
                        <XIcon aria-hidden className="size-3.5" />
                      </button>
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>

                <button
                  type="button"
                  aria-pressed={hostRecursiveSearch}
                  onClick={handleToggleRecursiveSearch}
                  className={cn(
                    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:self-auto",
                    hostRecursiveSearch
                      ? "border-(--glimmer-line-strong) bg-(--glimmer-pick-desk) text-foreground"
                      : "border-(--glimmer-line) bg-transparent text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
                  )}
                >
                  <FolderSearchIcon aria-hidden className="size-3.5" />
                  <span>{t("Recursive search")}</span>
                </button>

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
              <HostTransferActivitySection environmentId={effectiveEnvironmentId} />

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

              {hostSort === "mtime" && hostEffectiveSort === "name" ? (
                <p className="text-xs text-muted-foreground">{t("Host name sort fallback")}</p>
              ) : null}

              {hostSearchTruncated && hostSearchQuery ? (
                <p className="text-xs text-muted-foreground">
                  {t("Recursive search truncated", { scanned: hostSearchScannedCount })}
                </p>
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
                    environmentId={effectiveEnvironmentId}
                    entries={visibleHostEntries}
                    nowMs={nowMs}
                    locale={locale}
                    folderLabel={t("Folder label")}
                    previewLabel={t("Preview")}
                    sendToChatLabel={t("Insert into composer")}
                    renameLabel={t("Rename")}
                    downloadLabel={t("Download")}
                    onOpenDirectory={navigateHostDirectory}
                    onPreviewFile={setHostPreviewEntry}
                    onSendToComposer={handleSendHostEntryToComposer}
                    onRenameEntry={handleOpenRenameDialog}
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
              {hostNextCursor &&
              visibleHostEntries.length === hostEntries.length &&
              !hostListError ? (
                <div className="flex justify-center py-2">
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={hostListLoading}
                    onClick={() =>
                      void loadHostDirectory(
                        hostPath,
                        hostSearchQuery,
                        hostSort,
                        false,
                        hostNextCursor,
                      )
                    }
                  >
                    {t("Host load next page")}
                  </Button>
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
              <DropboxUploadQueueSection environmentId={effectiveEnvironmentId} />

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
                              environmentId={effectiveEnvironmentId}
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
          preview={keepAliveHidden ? null : imagePreview}
          environmentId={effectiveEnvironmentId}
          downloading={imagePreview !== null && busyItemIds.has(imagePreview.item.id)}
          onClose={() => setImagePreview(null)}
          onDownload={(item) => void handleDownloadItem(item)}
          onReveal={(item) => void handleRevealItem(item)}
        />

        {/* Host file read-only text/code/log preview dialog */}
        <HostFsTextPreviewDialog
          entry={keepAliveHidden ? null : hostPreviewEntry}
          environmentId={effectiveEnvironmentId}
          onClose={() => setHostPreviewEntry(null)}
          onSendToComposer={handleSendHostEntryToComposer}
          onDownload={handleDownloadHostEntry}
          onCopyFailed={() => notify({ type: "error", title: t("Copy failed") })}
        />

        {/* New folder dialog */}
        <Dialog
          open={mkdirDialogOpen && !keepAliveHidden}
          onOpenChange={(open) => {
            if (!open && !mkdirSubmitting) {
              setMkdirDialogOpen(false);
            }
          }}
        >
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("New folder dialog title")}</DialogTitle>
              <DialogDescription>
                {t("New folder dialog description", { folder: activeFolderDisplayName })}
              </DialogDescription>
            </DialogHeader>
            <div className="px-6 pb-4">
              <Input
                value={mkdirNameDraft}
                autoFocus
                placeholder={t("New folder placeholder")}
                aria-label={t("New folder")}
                onChange={(event) => setMkdirNameDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleCreateFolderSubmit();
                  }
                }}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                disabled={mkdirSubmitting}
                onClick={() => setMkdirDialogOpen(false)}
              >
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                disabled={mkdirSubmitting || mkdirNameDraft.trim().length === 0}
                onClick={() => void handleCreateFolderSubmit()}
              >
                {mkdirSubmitting ? t("Creating...") : t("Create")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>

        {/* Rename dialog */}
        <Dialog
          open={renameTarget !== null && !keepAliveHidden}
          onOpenChange={(open) => {
            if (!open && !renameSubmitting) {
              setRenameTarget(null);
            }
          }}
        >
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Rename dialog title")}</DialogTitle>
              {renameTarget ? (
                <DialogDescription>
                  {t("Rename dialog description", { name: renameTarget.name })}
                </DialogDescription>
              ) : null}
            </DialogHeader>
            <div className="px-6 pb-4">
              <Input
                value={renameDraft}
                autoFocus
                placeholder={t("Rename placeholder")}
                aria-label={t("Rename")}
                onChange={(event) => setRenameDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleRenameSubmit();
                  }
                }}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                disabled={renameSubmitting}
                onClick={() => setRenameTarget(null)}
              >
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                disabled={renameSubmitting || renameDraft.trim().length === 0}
                onClick={() => void handleRenameSubmit()}
              >
                {renameSubmitting ? t("Saving...") : t("Save")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>

        {/* Clear all confirmation dialog */}
        <AlertDialog
          open={clearAllDialogOpen && !keepAliveHidden}
          onOpenChange={setClearAllDialogOpen}
        >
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
