import { readUiLocale, type UiLocale } from "../i18n";
import { fileTransferText } from "./i18n/fileTransferText";
import type { FileTransferSourceClient } from "@t3tools/shared/custom/file-transfer";

export interface ClipboardTransferItemLike {
  readonly kind: string;
  readonly type?: string | undefined;
  readonly getAsFile: () => File | null;
}

export interface ClipboardDataLike {
  readonly items?: ArrayLike<ClipboardTransferItemLike> | null | undefined;
  readonly files?: ArrayLike<File> | null | undefined;
  readonly getData?: ((format: string) => string) | undefined;
}

export interface ClipboardTransferPayload {
  readonly files: readonly File[];
  readonly text: string;
}

export function detectFileTransferSourceClient(input?: {
  readonly hasDesktopBridge?: boolean | undefined;
  readonly desktopPlatform?: string | null | undefined;
  readonly userAgent?: string | undefined;
}): FileTransferSourceClient {
  const hasDesktopBridge =
    input?.hasDesktopBridge !== undefined
      ? input.hasDesktopBridge
      : typeof window !== "undefined" && window.desktopBridge !== undefined;
  if (!hasDesktopBridge) {
    return "web";
  }

  let platform = input?.desktopPlatform;
  if (platform === undefined && typeof window !== "undefined" && window.desktopBridge) {
    try {
      platform = window.desktopBridge.getClientPlatform();
    } catch {
      platform = null;
    }
  }

  const normalizedPlatform = typeof platform === "string" ? platform.trim().toLowerCase() : "";
  if (
    normalizedPlatform === "win32" ||
    normalizedPlatform === "windows" ||
    normalizedPlatform.startsWith("win")
  ) {
    return "windows-desktop";
  }
  if (normalizedPlatform.length === 0) {
    const userAgent =
      input?.userAgent !== undefined
        ? input.userAgent
        : typeof navigator !== "undefined"
          ? navigator.userAgent
          : "";
    if (/windows/i.test(userAgent)) {
      return "windows-desktop";
    }
  }
  return "desktop";
}

export function formatFileTransferBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  const formatted =
    value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return `${formatted.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1")} ${units[unitIndex]}`;
}

export function formatFileTransferSourceLabel(
  sourceClient: FileTransferSourceClient,
  serverLabel?: string | undefined,
  locale: UiLocale = readUiLocale(),
): string {
  switch (sourceClient) {
    case "windows-desktop":
      return fileTransferText("Source windows desktop", undefined, locale);
    case "desktop":
      return fileTransferText("Source desktop", undefined, locale);
    case "web":
      return fileTransferText("Source web", undefined, locale);
    case "ios":
      return fileTransferText("Source ios", undefined, locale);
    case "android":
      return fileTransferText("Source android", undefined, locale);
    case "unknown": {
      const trimmed = serverLabel?.trim();
      return trimmed && trimmed.length > 0
        ? trimmed
        : fileTransferText("Source unknown", undefined, locale);
    }
  }
}

export function formatFileTransferRemainingExpiry(
  expiresAt: string,
  nowMs: number,
  locale: UiLocale = readUiLocale(),
): {
  readonly label: string;
  readonly expired: boolean;
  readonly soon: boolean;
} {
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return { label: "", expired: false, soon: false };
  }
  const diffMs = expiresMs - nowMs;
  if (diffMs <= 0) {
    return {
      label: fileTransferText("Expired", undefined, locale),
      expired: true,
      soon: true,
    };
  }
  const minuteMs = 60_000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;
  if (diffMs < 5 * minuteMs) {
    return {
      label: fileTransferText("Expires soon", undefined, locale),
      expired: false,
      soon: true,
    };
  }
  if (diffMs < hourMs) {
    const minutes = Math.max(1, Math.ceil(diffMs / minuteMs));
    return {
      label: fileTransferText("Expires in minutes", { count: minutes }, locale),
      expired: false,
      soon: true,
    };
  }
  if (diffMs < dayMs) {
    const hours = Math.max(1, Math.ceil(diffMs / hourMs));
    return {
      label: fileTransferText("Expires in hours", { count: hours }, locale),
      expired: false,
      soon: true,
    };
  }
  const days = Math.max(1, Math.floor(diffMs / dayMs));
  return {
    label: fileTransferText("Expires in days", { count: days }, locale),
    expired: false,
    soon: false,
  };
}

export function formatFileTransferTime(
  iso: string,
  nowMs: number,
  locale: UiLocale = readUiLocale(),
): string {
  const createdMs = Date.parse(iso);
  if (!Number.isFinite(createdMs)) return "";
  const diffMs = Math.max(0, nowMs - createdMs);
  const minuteMs = 60_000;
  const hourMs = 60 * minuteMs;
  if (diffMs < minuteMs) {
    return fileTransferText("Just now", undefined, locale);
  }
  if (diffMs < hourMs) {
    return fileTransferText("{count}m ago", { count: Math.floor(diffMs / minuteMs) }, locale);
  }
  if (diffMs < 24 * hourMs) {
    return fileTransferText("{count}h ago", { count: Math.floor(diffMs / hourMs) }, locale);
  }
  const date = new Date(createdMs);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hours}:${minutes}`;
}

function extensionFromMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  switch (normalized) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/bmp":
      return "bmp";
    case "image/svg+xml":
      return "svg";
    case "image/heic":
      return "heic";
    default:
      return "bin";
  }
}

function buildClipboardTimestampSuffix(nowMs: number): string {
  const date = new Date(nowMs);
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

function normalizeClipboardFile(file: File, index: number, nowMs: number): File {
  const rawName = file.name.trim();
  const isGenericImageName =
    rawName.length === 0 ||
    /^image\.(png|jpe?g|webp|gif|bmp)$/i.test(rawName) ||
    rawName.toLowerCase() === "blob";
  if (!isGenericImageName) {
    return file;
  }
  const mime = file.type || "image/png";
  const ext = extensionFromMimeType(mime);
  const prefix = mime.startsWith("image/") ? "screenshot" : "pasted";
  const indexSuffix = index > 0 ? `-${index + 1}` : "";
  const nextName = `${prefix}-${buildClipboardTimestampSuffix(nowMs)}${indexSuffix}.${ext}`;
  try {
    return new File([file], nextName, {
      type: mime,
      lastModified: file.lastModified || nowMs,
    });
  } catch {
    return file;
  }
}

export function extractClipboardTransferPayload(
  clipboardData: ClipboardDataLike | null | undefined,
  nowMs: number = Date.now(),
): ClipboardTransferPayload {
  if (!clipboardData) {
    return { files: [], text: "" };
  }

  const rawFiles: File[] = [];
  const seenKeys = new Set<string>();
  const addUniqueFile = (candidate: File | null | undefined) => {
    if (!candidate) return;
    const key = `${candidate.name}::${candidate.size}::${candidate.type}::${candidate.lastModified}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rawFiles.push(candidate);
  };

  if (clipboardData.items) {
    for (let index = 0; index < clipboardData.items.length; index += 1) {
      const item = clipboardData.items[index];
      if (!item || item.kind !== "file") continue;
      addUniqueFile(item.getAsFile());
    }
  }
  if (clipboardData.files) {
    for (let index = 0; index < clipboardData.files.length; index += 1) {
      addUniqueFile(clipboardData.files[index]);
    }
  }

  const files = rawFiles.map((file, index) => normalizeClipboardFile(file, index, nowMs));
  const rawText =
    typeof clipboardData.getData === "function" ? clipboardData.getData("text/plain") : "";
  return {
    files,
    text: typeof rawText === "string" ? rawText : "",
  };
}

export function formatHostFsModifiedTime(
  mtimeMs: number,
  nowMs: number,
  locale: UiLocale = readUiLocale(),
): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return "";
  return formatFileTransferTime(new Date(mtimeMs).toISOString(), nowMs, locale);
}
