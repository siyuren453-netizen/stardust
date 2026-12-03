import { mergeTransferItems } from "@t3tools/client-runtime/file-transfer/state";
import {
  FileTextIcon,
  FileImageIcon,
  FileVideoIcon,
  FileAudioIcon,
  FileArchiveIcon,
  FileCode2Icon,
  FileIcon,
  FolderIcon,
  PackageIcon,
} from "lucide-react";
import {
  type FileTransferItem,
  type HostFsEntry,
  type HostFsBreadcrumb,
} from "./fileTransferClient";

export const LONG_TEXT_EXPAND_THRESHOLD = 180;

export const COPIED_BADGE_DURATION_MS = 1_800;

export const HOST_SEARCH_DEBOUNCE_MS = 200;

export const HOST_ENTRIES_INITIAL_LIMIT = 80;

export const HOST_ENTRIES_LOAD_STEP = 80;

export const DROPBOX_ITEMS_INITIAL_LIMIT = 60;

export const DROPBOX_ITEMS_LOAD_STEP = 60;

export const WIDE_SPLIT_BREAKPOINT_PX = 900;

export type ActiveTab = "host-fs" | "dropbox";

export type DragZone = "host-fs" | "dropbox" | null;

export interface ImagePreviewState {
  readonly item: FileTransferItem;
  readonly initialSrc: string | null;
}

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- keeps segmented list pagination, table column headers, and background download error copy self-contained without touching shared i18n catalogs */
export function formatSegmentedProgressCopy(
  locale: "zh-CN" | "en",
  shown: number,
  total: number,
): string {
  return locale === "zh-CN"
    ? `已显示 ${shown} / ${total} 项`
    : `Showing ${shown} of ${total} items`;
}

export function formatLoadMoreCopy(
  locale: "zh-CN" | "en",
  nextBatch: number,
  remaining: number,
): string {
  return locale === "zh-CN"
    ? `加载更多 ${nextBatch} 项（剩余 ${remaining} 项）`
    : `Load ${nextBatch} more (${remaining} remaining)`;
}

export function formatShowAllCopy(locale: "zh-CN" | "en"): string {
  return locale === "zh-CN" ? "显示全部" : "Show all";
}

export function formatDownloadErrorTitle(locale: "zh-CN" | "en", fileName: string): string {
  return locale === "zh-CN" ? `下载失败 · ${fileName}` : `Download failed · ${fileName}`;
}

export function formatTableHeaders(locale: "zh-CN" | "en"): {
  readonly name: string;
  readonly size: string;
  readonly modified: string;
} {
  return locale === "zh-CN"
    ? { name: "名称", size: "大小", modified: "修改时间" }
    : { name: "Name", size: "Size", modified: "Modified" };
}

export function formatDropboxSubtitle(locale: "zh-CN" | "en"): string {
  return locale === "zh-CN" ? "电脑和手机之间互相传" : "Sync between computer and phone";
}

/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

export function readNowMs(): number {
  return Date.now();
}

export function normalizePathForCompare(rawPath: string): string {
  const unified = rawPath.replaceAll("/", "\\").trim();
  if (/^[A-Za-z]:\\?$/u.test(unified)) {
    return `${unified.slice(0, 2).toLowerCase()}\\`;
  }
  return unified.replace(/\\+$/u, "").toLowerCase();
}

const hostSystemFileNames = new Set(["desktop.ini", "thumbs.db", ".ds_store"]);

export function showHostEntry(entry: HostFsEntry): boolean {
  return entry.kind !== "file" || !hostSystemFileNames.has(entry.name.toLowerCase());
}

export function currentFolderLabel(path: string, breadcrumbs: readonly HostFsBreadcrumb[]): string {
  const last = breadcrumbs.at(-1);
  if (last?.name) return last.name;
  const segments = path.split(/[/\\]+/u).filter((segment) => segment.length > 0);
  return segments.at(-1) ?? path;
}

export function isEditableElement(target: EventTarget | null): boolean {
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

export function mergeTransferItem(
  current: readonly FileTransferItem[],
  incoming: FileTransferItem,
): readonly FileTransferItem[] {
  return mergeTransferItems(current, [incoming]);
}

export function renderFileTypeIcon(item: FileTransferItem) {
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

export function renderHostFsEntryIcon(entry: HostFsEntry) {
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
