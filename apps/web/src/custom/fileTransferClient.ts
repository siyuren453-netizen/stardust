import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { readUiLocale, type UiLocale } from "../i18n";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";
import {
  buildWebCustomApiUrl,
  buildWebCustomAuthHeaders,
  fetchWebCustomApi,
  resolveWebCustomApiTarget,
} from "./customHttpClient";
import { fileTransferText } from "./i18n/fileTransferText";

export type FileTransferItemKind = "file" | "text";

export type FileTransferSourceClient =
  | "windows-desktop"
  | "web"
  | "ios"
  | "android"
  | "desktop"
  | "unknown";

export interface FileTransferItem {
  readonly id: string;
  readonly kind: FileTransferItemKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly textContent?: string | undefined;
  readonly textPreview?: string | undefined;
  readonly textSizeBytes?: number | undefined;
  readonly hasFullText?: boolean | undefined;
  readonly isImage: boolean;
  readonly sourceClient: FileTransferSourceClient;
  readonly sourceLabel: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface FileTransferListPayload {
  readonly version: number;
  readonly retentionDays: number;
  readonly maxFileBytes: number;
  readonly items: readonly FileTransferItem[];
}

export type FileTransferListResult =
  | { readonly ok: true; readonly data: FileTransferListPayload }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export interface FileTransferUploadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly percent: number;
}

export type FileTransferUploadResult =
  | { readonly ok: true; readonly version: number; readonly item: FileTransferItem }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface FileTransferUploadHandle {
  readonly promise: Promise<FileTransferUploadResult>;
  readonly cancel: () => void;
}

export type FileTransferSendTextResult =
  | { readonly ok: true; readonly version: number; readonly item: FileTransferItem }
  | { readonly ok: false; readonly error: string };

export type FileTransferDeleteResult =
  | { readonly ok: true; readonly version: number; readonly deletedId: string }
  | { readonly ok: false; readonly error: string };

export type FileTransferClearResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly deletedCount: number;
      readonly remainingCount: number;
    }
  | { readonly ok: false; readonly error: string };

export type FileTransferRevealResult =
  | { readonly ok: true; readonly localPath: string }
  | { readonly ok: false; readonly error: string };

export type FileTransferDownloadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export type FileTransferTextContentResult =
  | {
      readonly ok: true;
      readonly id: string;
      readonly textContent: string;
      readonly textSizeBytes: number;
    }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export type FileTransferImageSrcResult =
  | { readonly ok: true; readonly src: string; readonly revoke: (() => void) | null }
  | { readonly ok: false; readonly aborted?: boolean | undefined };

export interface SseFrame {
  readonly event: string;
  readonly data: string;
  readonly id?: string | undefined;
}

export interface FileTransferSseEvent {
  readonly type: "ready" | "change";
  readonly version?: number | undefined;
  readonly data: Record<string, unknown> | null;
}

export type FileTransferConnectionState = "connecting" | "connected" | "reconnecting" | "paused";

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

export type HostFsRootKind = "shortcut" | "drive";
export type HostFsEntryKind = "directory" | "file";
export type HostFsSort = "mtime" | "name";

export interface HostFsRoot {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly kind: HostFsRootKind;
}

export interface HostFsBreadcrumb {
  readonly name: string;
  readonly path: string;
}

export interface HostFsEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: HostFsEntryKind;
  readonly size: number;
  readonly mtimeMs: number;
  readonly isImage: boolean;
  readonly relativePath?: string | undefined;
}

export interface HostFsTextPreviewPayload {
  readonly kind: "text";
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export type HostFsTextPreviewResult =
  | { readonly ok: true; readonly data: HostFsTextPreviewPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsSearchPayload {
  readonly entries: readonly HostFsEntry[];
  readonly truncated: boolean;
  readonly scannedCount: number;
}

export type HostFsSearchResult =
  | { readonly ok: true; readonly data: HostFsSearchPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export type HostFsMutationResult =
  | { readonly ok: true; readonly entry: HostFsEntry }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsRootsPayload {
  readonly roots: readonly HostFsRoot[];
  readonly defaultPath: string;
}

export type HostFsRootsResult =
  | { readonly ok: true; readonly data: HostFsRootsPayload }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export interface HostFsListPayload {
  readonly path: string;
  readonly parentPath: string | null;
  readonly breadcrumbs: readonly HostFsBreadcrumb[];
  readonly entries: readonly HostFsEntry[];
  readonly totalCount: number;
  readonly skippedCount: number;
  readonly nextCursor?: string | undefined;
  readonly effectiveSort?: HostFsSort | undefined;
}

export type HostFsListResult =
  | { readonly ok: true; readonly data: HostFsListPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export type HostFsUploadResult =
  | {
      readonly ok: true;
      readonly entry: HostFsEntry;
      readonly renamedFrom?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsUploadHandle {
  readonly promise: Promise<HostFsUploadResult>;
  readonly cancel: () => void;
}

export interface HostFsDownloadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly percent: number | null;
}

export type HostFsDownloadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

export interface HostFsDownloadHandle {
  readonly promise: Promise<HostFsDownloadResult>;
  readonly cancel: () => void;
}

const FILE_TRANSFER_API_BASE = "/api/custom/file-transfer";
const HOST_FS_API_BASE = `${FILE_TRANSFER_API_BASE}/host-fs`;
export const DEFAULT_MAX_FILE_BYTES = 500 * 1024 * 1024;
export const DEFAULT_HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const SAVE_FILE_PICKER_STREAM_THRESHOLD_BYTES = 256 * 1024 * 1024;
const DEFAULT_RETENTION_DAYS = 7;
const SSE_INITIAL_RETRY_MS = 1_000;
const SSE_MAX_RETRY_MS = 30_000;
const FOCUS_REFRESH_THROTTLE_MS = 1_500;

const VALID_SOURCE_CLIENTS = new Set<FileTransferSourceClient>([
  "windows-desktop",
  "web",
  "ios",
  "android",
  "desktop",
  "unknown",
]);

interface ActiveFileTransferSubscriptionRecovery {
  readonly environmentId: EnvironmentId | null;
  readonly recoverIfAuthBlocked: () => void;
}

const activeFileTransferSubscriptions = new Set<ActiveFileTransferSubscriptionRecovery>();

function isAuthFailureStatus(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === "AbortError";
}

function normalizeSourceClient(value: unknown): FileTransferSourceClient {
  if (typeof value === "string" && VALID_SOURCE_CLIENTS.has(value as FileTransferSourceClient)) {
    return value as FileTransferSourceClient;
  }
  return "unknown";
}

function parseFileTransferItem(raw: unknown): FileTransferItem | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  const kind = record.kind === "file" || record.kind === "text" ? record.kind : null;
  if (!id || !kind) return null;

  return {
    id,
    kind,
    name: typeof record.name === "string" ? record.name : "",
    mimeType: typeof record.mimeType === "string" ? record.mimeType : "application/octet-stream",
    sizeBytes:
      typeof record.sizeBytes === "number" && Number.isFinite(record.sizeBytes)
        ? Math.max(0, record.sizeBytes)
        : 0,
    ...(typeof record.textContent === "string" ? { textContent: record.textContent } : {}),
    ...(typeof record.textPreview === "string" ? { textPreview: record.textPreview } : {}),
    ...(typeof record.textSizeBytes === "number" && Number.isFinite(record.textSizeBytes)
      ? { textSizeBytes: Math.max(0, Math.trunc(record.textSizeBytes)) }
      : {}),
    ...(typeof record.hasFullText === "boolean" ? { hasFullText: record.hasFullText } : {}),
    isImage: record.isImage === true,
    sourceClient: normalizeSourceClient(record.sourceClient),
    sourceLabel: typeof record.sourceLabel === "string" ? record.sourceLabel : "",
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : "",
  };
}

function readServerErrorMessage(payload: Record<string, unknown> | null, fallback: string): string {
  if (payload) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return fallback;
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

export function buildFileTransferUrl(
  pathname: string,
  httpBaseUrl?: string | null,
  fallbackOrigin?: string,
): string {
  return buildWebCustomApiUrl(pathname, httpBaseUrl, fallbackOrigin);
}

export function buildFileTransferUploadUrl(input: {
  readonly fileName: string;
  readonly mimeType?: string | undefined;
  readonly sourceClient: FileTransferSourceClient;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("name", input.fileName || "file");
  params.set("sourceClient", input.sourceClient);
  params.set("mimeType", input.mimeType?.trim() || "application/octet-stream");
  const pathname = `${FILE_TRANSFER_API_BASE}/upload?${params.toString()}`;
  return buildFileTransferUrl(pathname, input.httpBaseUrl, input.fallbackOrigin);
}

export function buildFileTransferDownloadUrl(
  id: string,
  options?: {
    readonly inline?: boolean | undefined;
    readonly ticket?: string | undefined;
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const params = new URLSearchParams();
  if (options?.inline) {
    params.set("inline", "1");
  }
  if (options?.ticket) {
    params.set("ticket", options.ticket);
  }
  const query = params.toString();
  const suffix = query.length > 0 ? `?${query}` : "";
  const pathname = `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/download${suffix}`;
  return buildFileTransferUrl(pathname, options?.httpBaseUrl, options?.fallbackOrigin);
}

export function buildFileTransferTextUrl(
  id: string,
  options?: {
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const pathname = `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/text`;
  return buildFileTransferUrl(pathname, options?.httpBaseUrl, options?.fallbackOrigin);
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

export function parseSseFrames(
  chunk: string,
  carry = "",
): { readonly events: readonly SseFrame[]; readonly rest: string } {
  const combined = (carry + chunk).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const segments = combined.split("\n\n");
  const rest = segments.pop() ?? "";
  const events: SseFrame[] = [];

  for (const rawBlock of segments) {
    if (!rawBlock.trim()) continue;
    let eventName = "message";
    let eventId: string | undefined;
    const dataLines: string[] = [];

    for (const line of rawBlock.split("\n")) {
      if (line.length === 0 || line.startsWith(":")) continue;
      const colonIndex = line.indexOf(":");
      const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
      let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
      if (value.startsWith(" ")) {
        value = value.slice(1);
      }
      if (field === "event") {
        eventName = value.trim() || "message";
      } else if (field === "data") {
        dataLines.push(value);
      } else if (field === "id") {
        eventId = value;
      }
    }

    if (dataLines.length > 0 || eventName !== "message") {
      events.push({
        event: eventName,
        data: dataLines.join("\n"),
        ...(eventId !== undefined ? { id: eventId } : {}),
      });
    }
  }

  return { events, rest };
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

function resolveEnvironmentMatchKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const keys = new Set<string>();
  const primaryEnvId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    keys.add("__primary__");
    if (primaryEnvId !== null) {
      keys.add(String(primaryEnvId));
    }
  } else {
    keys.add(String(environmentId));
    if (primaryEnvId !== null && environmentId === primaryEnvId) {
      keys.add("__primary__");
    }
  }
  return keys;
}

function notifyAuthRecoveredSubscriptions(environmentId: EnvironmentId | null): void {
  if (activeFileTransferSubscriptions.size === 0) return;
  const targetKeys = resolveEnvironmentMatchKeys(environmentId);
  for (const subscription of Array.from(activeFileTransferSubscriptions)) {
    const subKeys = resolveEnvironmentMatchKeys(subscription.environmentId);
    for (const key of subKeys) {
      if (targetKeys.has(key)) {
        subscription.recoverIfAuthBlocked();
        break;
      }
    }
  }
}

function readPreparedConnectionFingerprint(prepared: PreparedConnection | null): string {
  if (!prepared) return "none";
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return `${prepared.httpBaseUrl}|bearer:${auth.token}`;
  }
  if (auth?._tag === "Dpop") {
    return `${prepared.httpBaseUrl}|dpop:${auth.accessToken}`;
  }
  return `${prepared.httpBaseUrl}|target:${prepared.target._tag}`;
}

function subscribeEnvironmentAuthRecovery(
  environmentId: EnvironmentId | null,
  onAuthReady: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let currentEnvId: EnvironmentId | null = environmentId ?? readPrimaryEnvironmentId();
  let lastFingerprint = readPreparedConnectionFingerprint(
    currentEnvId ? readPreparedConnection(currentEnvId) : null,
  );
  let unsubscribeEnvAtoms: (() => void) | null = null;

  const detachEnvAtoms = () => {
    unsubscribeEnvAtoms?.();
    unsubscribeEnvAtoms = null;
  };

  const attachEnvAtoms = (targetEnvId: EnvironmentId | null) => {
    detachEnvAtoms();
    if (!targetEnvId) return;

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastFingerprint = "none";
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const changed = nextFingerprint !== lastFingerprint;
        lastFingerprint = nextFingerprint;
        if (changed) {
          onAuthReady();
        }
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvId),
      (result) => {
        if (sessionHasScope(result, AuthOrchestrationReadScope)) {
          onAuthReady();
        }
      },
    );

    unsubscribeEnvAtoms = () => {
      unsubPrepared();
      unsubSession();
    };
  };

  attachEnvAtoms(currentEnvId);

  const unsubPrimary =
    environmentId === null
      ? subscribeAtomChanges(primaryEnvironmentIdAtom, (nextPrimaryEnvId) => {
          if (nextPrimaryEnvId === currentEnvId) return;
          currentEnvId = nextPrimaryEnvId;
          lastFingerprint = readPreparedConnectionFingerprint(
            currentEnvId ? readPreparedConnection(currentEnvId) : null,
          );
          attachEnvAtoms(currentEnvId);
          if (currentEnvId !== null) {
            onAuthReady();
          }
        })
      : () => {};

  return () => {
    unsubPrimary();
    detachEnvAtoms();
  };
}

async function resolveDirectCookieUrl(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<string | null> {
  const target = resolveWebCustomApiTarget(environmentId);
  if (target.httpAuthorization?._tag === "Bearer" || target.httpAuthorization?._tag === "Dpop") {
    return null;
  }
  const url = buildWebCustomApiUrl(pathname, target.httpBaseUrl);
  const auth = await buildWebCustomAuthHeaders(target, "GET", url);
  return auth.authKind === "cookie" ? url : null;
}

function resolveResponseHttpBaseUrl(
  response: Response,
  environmentId?: EnvironmentId | null,
): string | null {
  if (response.url) {
    try {
      return new URL(response.url).origin;
    } catch {
      // Fall back to prepared connection base URL below.
    }
  }
  return resolveWebCustomApiTarget(environmentId).httpBaseUrl;
}

function createXhrUploadFetchImpl(
  file: File,
  onProgress?: (progress: FileTransferUploadProgress) => void,
): typeof fetch {
  return (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<Response>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;

      const cleanup = () => {
        signal?.removeEventListener("abort", handleAbort);
      };

      const finishResolve = (response: Response) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(response);
      };

      const finishReject = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      const handleAbort = () => {
        xhr.abort();
        finishReject(createAbortError());
      };

      signal?.addEventListener("abort", handleAbort, { once: true });

      xhr.open(init?.method ?? "POST", url, true);
      xhr.withCredentials = init?.credentials === "include";

      if (init?.headers) {
        if (init.headers instanceof Headers) {
          init.headers.forEach((value, key) => {
            xhr.setRequestHeader(key, value);
          });
        } else if (Array.isArray(init.headers)) {
          for (const [key, value] of init.headers) {
            xhr.setRequestHeader(key, value);
          }
        } else {
          for (const [key, value] of Object.entries(init.headers)) {
            if (value !== undefined) {
              xhr.setRequestHeader(key, value);
            }
          }
        }
      }

      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
        const loaded = Math.min(event.loaded, total > 0 ? total : event.loaded);
        const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
        onProgress?.({ loaded, total, percent });
      };

      xhr.onabort = () => {
        finishReject(createAbortError());
      };

      xhr.onerror = () => {
        finishReject(new TypeError("Network request failed"));
      };

      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status > 599) {
          finishReject(new TypeError(`Unexpected HTTP status ${xhr.status}`));
          return;
        }
        const contentType =
          typeof xhr.getResponseHeader === "function"
            ? xhr.getResponseHeader("content-type")
            : null;
        const nullBodyStatus = xhr.status === 204 || xhr.status === 205 || xhr.status === 304;
        finishResolve(
          new Response(nullBodyStatus ? null : xhr.responseText, {
            status: xhr.status,
            ...(contentType ? { headers: { "content-type": contentType } } : {}),
          }),
        );
      };

      if (signal?.aborted) {
        handleAbort();
        return;
      }

      // Send File directly so Chromium streams from disk without copying into JS memory.
      xhr.send(file);
    });
  };
}

export async function listFileTransferItems(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FileTransferListResult> {
  try {
    const response = await fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/items`, {
      method: "GET",
      environmentId: options?.environmentId,
      headers: { Accept: "application/json" },
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.items)) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("List load error")),
      };
    }
    const items: FileTransferItem[] = [];
    for (const rawItem of payload.items) {
      const parsed = parseFileTransferItem(rawItem);
      if (parsed) items.push(parsed);
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      data: {
        version: typeof payload.version === "number" ? payload.version : 0,
        retentionDays:
          typeof payload.retentionDays === "number" && payload.retentionDays > 0
            ? payload.retentionDays
            : DEFAULT_RETENTION_DAYS,
        maxFileBytes:
          typeof payload.maxFileBytes === "number" && payload.maxFileBytes > 0
            ? payload.maxFileBytes
            : DEFAULT_MAX_FILE_BYTES,
        items,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("List network error") };
  }
}

export function uploadFileTransferFile(
  file: File,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly sourceClient?: FileTransferSourceClient | undefined;
    readonly maxFileBytes?: number | undefined;
    readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
  },
): FileTransferUploadHandle {
  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (file.size > maxFileBytes) {
    return {
      promise: Promise.resolve({
        ok: false,
        status: 413,
        error: fileTransferText("File too large", {
          name: file.name,
          limit: formatFileTransferBytes(maxFileBytes),
        }),
      }),
      cancel: () => {},
    };
  }

  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };

  const promise = (async (): Promise<FileTransferUploadResult> => {
    try {
      const sourceClient = options?.sourceClient ?? detectFileTransferSourceClient();
      const pathname = buildFileTransferUploadUrl({
        fileName: file.name || "file",
        mimeType: file.type || "application/octet-stream",
        sourceClient,
      });
      const response = await fetchWebCustomApi(pathname, {
        method: "POST",
        environmentId: options?.environmentId,
        headers: {
          "Content-Type": "application/octet-stream",
          Accept: "application/json",
        },
        body: file,
        signal: controller.signal,
        fetchImpl: createXhrUploadFetchImpl(file, options?.onProgress),
      });
      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

      if (response.status === 413) {
        return {
          ok: false,
          status: 413,
          error: readServerErrorMessage(
            payload,
            fileTransferText("File too large", {
              name: file.name,
              limit: formatFileTransferBytes(maxFileBytes),
            }),
          ),
        };
      }

      if (isAuthFailureStatus(response.status)) {
        return {
          ok: false,
          status: response.status,
          error: readServerErrorMessage(payload, fileTransferText("Upload auth error")),
        };
      }

      const item = payload ? parseFileTransferItem(payload.item) : null;
      if (response.ok && payload?.ok === true && item) {
        options?.onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
        return {
          ok: true,
          version: typeof payload.version === "number" ? payload.version : 0,
          item,
        };
      }

      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Upload server error")),
      };
    } catch (error) {
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
      }
      return { ok: false, error: fileTransferText("Upload network error") };
    }
  })();

  return { promise, cancel };
}

export async function sendFileTransferText(input: {
  readonly text: string;
  readonly title?: string | undefined;
  readonly sourceClient?: FileTransferSourceClient | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<FileTransferSendTextResult> {
  try {
    const response = await fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/text`, {
      method: "POST",
      environmentId: input.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        text: input.text,
        ...(input.title ? { title: input.title } : {}),
        sourceClient: input.sourceClient ?? detectFileTransferSourceClient(),
      }),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const item = payload ? parseFileTransferItem(payload.item) : null;
    if (!response.ok || !payload || payload.ok !== true || !item) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Text send error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      item,
    };
  } catch {
    return { ok: false, error: fileTransferText("Text send error") };
  }
}

export async function deleteFileTransferItem(
  id: string,
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferDeleteResult> {
  try {
    const response = await fetchWebCustomApi(
      `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/delete`,
      {
        method: "POST",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
      },
    );
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Delete error")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      deletedId: typeof payload.deletedId === "string" ? payload.deletedId : id,
    };
  } catch {
    return { ok: false, error: fileTransferText("Delete error") };
  }
}

export async function clearFileTransferItems(
  scope: "expired" | "all",
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferClearResult> {
  try {
    const response = await fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/clear`, {
      method: "POST",
      environmentId: options?.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ scope }),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Clear error")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      version: typeof payload.version === "number" ? payload.version : 0,
      deletedCount:
        typeof payload.removedCount === "number"
          ? payload.removedCount
          : typeof payload.deletedCount === "number"
            ? payload.deletedCount
            : 0,
      remainingCount: typeof payload.remainingCount === "number" ? payload.remainingCount : 0,
    };
  } catch {
    return { ok: false, error: fileTransferText("Clear error") };
  }
}

export async function revealFileTransferItem(
  id: string,
  options?: { readonly environmentId?: EnvironmentId | null | undefined },
): Promise<FileTransferRevealResult> {
  try {
    const response = await fetchWebCustomApi(
      `${FILE_TRANSFER_API_BASE}/items/${encodeURIComponent(id)}/reveal`,
      {
        method: "POST",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
      },
    );
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Reveal failed")),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      localPath: typeof payload.localPath === "string" ? payload.localPath : "",
    };
  } catch {
    return { ok: false, error: fileTransferText("Reveal failed") };
  }
}

export async function fetchFileTransferItemText(
  id: string,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferTextContentResult> {
  try {
    const response = await fetchWebCustomApi(buildFileTransferTextUrl(id), {
      method: "GET",
      environmentId: options?.environmentId,
      headers: { Accept: "application/json" },
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      typeof payload.textContent !== "string"
    ) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("List load error")),
      };
    }
    const textSizeBytes =
      typeof payload.textSizeBytes === "number" && Number.isFinite(payload.textSizeBytes)
        ? Math.max(0, Math.trunc(payload.textSizeBytes))
        : payload.textContent.length;
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      id: typeof payload.id === "string" ? payload.id : id,
      textContent: payload.textContent,
      textSizeBytes,
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("List network error") };
  }
}

type DownloadTicketRequestResult =
  | { readonly ok: true; readonly ticket: string; readonly url: string }
  | { readonly ok: false; readonly error: string; readonly aborted?: boolean | undefined };

async function requestFileTransferDownloadTicket(
  target:
    | { readonly kind: "dropbox"; readonly itemId: string }
    | { readonly kind: "host-fs"; readonly path: string },
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<DownloadTicketRequestResult> {
  try {
    const response = await fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/download-ticket`, {
      method: "POST",
      environmentId: options?.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(target),
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const ticket = typeof payload?.ticket === "string" ? payload.ticket.trim() : "";
    if (!response.ok || !payload || payload.ok !== true || ticket.length === 0) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Download failed")),
      };
    }
    const httpBaseUrl = resolveResponseHttpBaseUrl(response, options?.environmentId);
    const serverDownloadUrl =
      typeof payload.downloadUrl === "string" && payload.downloadUrl.trim().length > 0
        ? buildFileTransferUrl(payload.downloadUrl.trim(), httpBaseUrl)
        : target.kind === "dropbox"
          ? buildFileTransferDownloadUrl(target.itemId, {
              ticket,
              httpBaseUrl,
            })
          : buildHostFsDownloadUrl(target.path, {
              ticket,
              httpBaseUrl,
            });
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return { ok: true, ticket, url: serverDownloadUrl };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
    }
    return { ok: false, error: fileTransferText("Download failed") };
  }
}

function triggerAnchorDownload(href: string, fileName: string): void {
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName || "download";
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function downloadFileTransferItem(
  item: FileTransferItem,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferDownloadResult> {
  try {
    const pathname = buildFileTransferDownloadUrl(item.id);
    const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

    if (directCookieUrl !== null) {
      // Cookie-authenticated web clients download directly via anchor so large files stream to disk.
      triggerAnchorDownload(directCookieUrl, item.name);
      return { ok: true };
    }

    // Mint a short-lived download ticket so Electron and explicit-auth browsers stream directly to disk without buffering Blobs in renderer heap.
    const ticketResult = await requestFileTransferDownloadTicket(
      { kind: "dropbox", itemId: item.id },
      { environmentId: options?.environmentId, signal: options?.signal },
    );
    if (!ticketResult.ok) {
      return { ok: false, error: ticketResult.error };
    }
    triggerAnchorDownload(ticketResult.url, item.name);
    return { ok: true };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: fileTransferText("Download failed") };
    }
    return { ok: false, error: fileTransferText("Download failed") };
  }
}

export async function resolveFileTransferImageSrc(
  id: string,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<FileTransferImageSrcResult> {
  try {
    const pathname = buildFileTransferDownloadUrl(id, { inline: true });
    const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

    if (options?.signal?.aborted) {
      return { ok: false, aborted: true };
    }

    if (directCookieUrl !== null) {
      return { ok: true, src: directCookieUrl, revoke: null };
    }

    const response = await fetchWebCustomApi(pathname, {
      method: "GET",
      environmentId: options?.environmentId,
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    if (!response.ok) {
      return { ok: false };
    }
    const blob = await response.blob();
    if (options?.signal?.aborted) {
      return { ok: false, aborted: true };
    }
    const objectUrl = URL.createObjectURL(blob);
    return {
      ok: true,
      src: objectUrl,
      revoke: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, aborted: true };
    }
    return { ok: false };
  }
}

function parseSseDataRecord(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function subscribeFileTransferEvents(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onChange: (event: FileTransferSseEvent) => void;
  readonly onStateChange?: ((state: FileTransferConnectionState) => void) | undefined;
  readonly onResumeRefresh?: (() => void) | undefined;
  readonly onError?: ((message: string) => void) | undefined;
}): () => void {
  let disposed = false;
  let authBlocked = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = SSE_INITIAL_RETRY_MS;
  let lastFocusRefreshAt = 0;
  let currentState: FileTransferConnectionState = "connecting";

  const emitState = (next: FileTransferConnectionState) => {
    if (disposed || currentState === next) return;
    currentState = next;
    input.onStateChange?.(next);
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const abortActiveStream = () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  };

  const isDocumentHidden = () =>
    typeof document !== "undefined" && document.visibilityState === "hidden";

  const stopForAuthFailure = (message: string) => {
    authBlocked = true;
    clearRetryTimer();
    abortActiveStream();
    emitState("paused");
    input.onError?.(message);
  };

  const scheduleReconnect = () => {
    if (disposed || authBlocked || isDocumentHidden()) return;
    clearRetryTimer();
    emitState("reconnecting");
    const delay = retryDelayMs;
    retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed && !authBlocked && !isDocumentHidden()) {
        void connect();
      }
    }, delay);
  };

  const connect = async () => {
    if (disposed || input.signal?.aborted) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      emitState("paused");
      return;
    }

    clearRetryTimer();
    abortActiveStream();
    const controller = new AbortController();
    activeController = controller;
    if (currentState !== "reconnecting") {
      emitState("connecting");
    }

    const response = await fetchWebCustomApi(`${FILE_TRANSFER_API_BASE}/events`, {
      method: "GET",
      environmentId: input.environmentId,
      headers: {
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      signal: controller.signal,
    }).catch((error: unknown) => {
      if (!disposed && !controller.signal.aborted) {
        input.onError?.(
          error instanceof Error ? error.message : fileTransferText("List network error"),
        );
      }
      return null;
    });

    if (disposed || controller.signal.aborted) {
      if (activeController === controller) {
        activeController = null;
      }
      void response?.body?.cancel().catch(() => undefined);
      return;
    }
    if (!response || !response.ok || !response.body) {
      if (activeController === controller) {
        activeController = null;
      }
      void response?.body?.cancel().catch(() => undefined);
      // Pause SSE reconnection on 401/403 after fetchWebCustomApi has exhausted DPoP retry.
      if (response && isAuthFailureStatus(response.status)) {
        stopForAuthFailure(fileTransferText("Upload auth error"));
        return;
      }
      if (response && !response.ok) {
        input.onError?.(`HTTP ${response.status}`);
      }
      scheduleReconnect();
      return;
    }

    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    emitState("connected");

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let carry = "";

    const readLoop = async (): Promise<boolean> => {
      for (;;) {
        const readResult = await reader.read().catch(() => null);
        if (disposed || controller.signal.aborted) {
          return false;
        }
        if (readResult === null || readResult.done) {
          return true;
        }
        const textChunk = decoder.decode(readResult.value, { stream: true });
        const parsed = parseSseFrames(textChunk, carry);
        carry = parsed.rest;
        for (const frame of parsed.events) {
          if (frame.event === "ready" || frame.event === "change") {
            const data = parseSseDataRecord(frame.data);
            const version = typeof data?.version === "number" ? data.version : undefined;
            input.onChange({
              type: frame.event,
              ...(version !== undefined ? { version } : {}),
              data,
            });
          }
        }
      }
    };

    const endedUnexpectedly = await readLoop();
    if (activeController === controller) {
      activeController = null;
    }
    void reader.cancel().catch(() => {});
    if (endedUnexpectedly && !disposed && !controller.signal.aborted && !authBlocked) {
      scheduleReconnect();
    }
  };

  const recoverIfAuthBlocked = () => {
    if (disposed || !authBlocked || isDocumentHidden() || activeController !== null) {
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    void connect();
  };

  const recoveryHandle: ActiveFileTransferSubscriptionRecovery = {
    environmentId: input.environmentId ?? null,
    recoverIfAuthBlocked,
  };
  activeFileTransferSubscriptions.add(recoveryHandle);

  const unsubscribeEnvRecovery = subscribeEnvironmentAuthRecovery(
    input.environmentId ?? null,
    recoverIfAuthBlocked,
  );

  const triggerResumeRefresh = () => {
    const now = Date.now();
    if (now - lastFocusRefreshAt < FOCUS_REFRESH_THROTTLE_MS) return;
    lastFocusRefreshAt = now;
    input.onResumeRefresh?.();
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      emitState("paused");
      return;
    }
    if (activeController !== null && currentState === "connected") {
      triggerResumeRefresh();
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    triggerResumeRefresh();
    void connect();
  };

  const handleWindowFocus = () => {
    if (disposed || authBlocked || isDocumentHidden()) return;
    triggerResumeRefresh();
    if (currentState !== "connected" || activeController === null) {
      retryDelayMs = SSE_INITIAL_RETRY_MS;
      void connect();
    }
  };

  const handleOuterAbort = () => {
    cleanup();
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    activeFileTransferSubscriptions.delete(recoveryHandle);
    unsubscribeEnvRecovery();
    clearRetryTimer();
    abortActiveStream();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", handleWindowFocus);
    }
    input.signal?.removeEventListener("abort", handleOuterAbort);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", handleWindowFocus);
  }
  input.signal?.addEventListener("abort", handleOuterAbort, { once: true });

  if (isDocumentHidden()) {
    emitState("paused");
  } else {
    void connect();
  }

  return cleanup;
}

interface SaveFilePickerWritable {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface SaveFilePickerHandle {
  createWritable: () => Promise<SaveFilePickerWritable>;
}

type ShowSaveFilePickerFn = (options?: {
  readonly suggestedName?: string | undefined;
}) => Promise<SaveFilePickerHandle>;

function readShowSaveFilePicker(): ShowSaveFilePickerFn | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof candidate === "function" ? (candidate as ShowSaveFilePickerFn) : null;
}

function parseHostFsRoot(raw: unknown): HostFsRoot | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  const label = typeof record.label === "string" ? record.label : "";
  const path = typeof record.path === "string" ? record.path : "";
  const kind = record.kind === "shortcut" || record.kind === "drive" ? record.kind : null;
  if (!id || !label || !path || !kind) return null;
  return { id, label, path, kind };
}

function parseHostFsBreadcrumb(raw: unknown): HostFsBreadcrumb | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  const path = typeof record.path === "string" ? record.path : "";
  if (!name || !path) return null;
  return { name, path };
}

function parseHostFsEntry(raw: unknown): HostFsEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  const path = typeof record.path === "string" ? record.path : "";
  const kind = record.kind === "directory" || record.kind === "file" ? record.kind : null;
  if (!name || !path || !kind) return null;
  return {
    name,
    path,
    kind,
    size:
      typeof record.size === "number" && Number.isFinite(record.size)
        ? Math.max(0, record.size)
        : 0,
    mtimeMs:
      typeof record.mtimeMs === "number" && Number.isFinite(record.mtimeMs)
        ? Math.max(0, record.mtimeMs)
        : 0,
    isImage: record.isImage === true,
    ...(typeof record.relativePath === "string" && record.relativePath.length > 0
      ? { relativePath: record.relativePath }
      : {}),
  };
}

export function buildHostFsRootsUrl(options?: {
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/roots`,
    options?.httpBaseUrl,
    options?.fallbackOrigin,
  );
}

export function buildHostFsListUrl(input: {
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("path", input.path);
  const trimmedQuery = input.q?.trim() ?? "";
  if (trimmedQuery.length > 0) {
    params.set("q", trimmedQuery);
  }
  if (input.sort) {
    params.set("sort", input.sort);
  }
  if (input.cursor) params.set("cursor", input.cursor);
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/list?${params.toString()}`,
    input.httpBaseUrl,
    input.fallbackOrigin,
  );
}

export function buildHostFsDownloadUrl(
  filePath: string,
  options?: {
    readonly inline?: boolean | undefined;
    readonly ticket?: string | undefined;
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const params = new URLSearchParams();
  params.set("path", filePath);
  if (options?.inline) {
    params.set("inline", "1");
  }
  if (options?.ticket) {
    params.set("ticket", options.ticket);
  }
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/download?${params.toString()}`,
    options?.httpBaseUrl,
    options?.fallbackOrigin,
  );
}

export function buildHostFsUploadUrl(input: {
  readonly dir: string;
  readonly fileName: string;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("dir", input.dir);
  params.set("name", input.fileName || "file");
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/upload?${params.toString()}`,
    input.httpBaseUrl,
    input.fallbackOrigin,
  );
}

export function formatHostFsModifiedTime(
  mtimeMs: number,
  nowMs: number,
  locale: UiLocale = readUiLocale(),
): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return "";
  return formatFileTransferTime(new Date(mtimeMs).toISOString(), nowMs, locale);
}

export async function fetchHostFsRoots(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsRootsResult> {
  try {
    const response = await fetchWebCustomApi(`${HOST_FS_API_BASE}/roots`, {
      method: "GET",
      environmentId: options?.environmentId,
      headers: { Accept: "application/json" },
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.roots)) {
      return {
        ok: false,
        error: readServerErrorMessage(payload, fileTransferText("Host roots error")),
      };
    }
    const roots: HostFsRoot[] = [];
    for (const rawRoot of payload.roots) {
      const parsed = parseHostFsRoot(rawRoot);
      if (parsed) roots.push(parsed);
    }
    const defaultPath =
      typeof payload.defaultPath === "string" && payload.defaultPath.length > 0
        ? payload.defaultPath
        : (roots[0]?.path ?? "");
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return {
      ok: true,
      data: {
        roots,
        defaultPath,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host roots error") };
  }
}

export async function listHostFsDirectory(input: {
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsListResult> {
  try {
    const pathname = buildHostFsListUrl({
      path: input.path,
      q: input.q,
      sort: input.sort,
      cursor: input.cursor,
    });
    const response = await fetchWebCustomApi(pathname, {
      method: "GET",
      environmentId: input.environmentId,
      headers: { Accept: "application/json" },
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.entries)) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Host list error")),
      };
    }
    const breadcrumbs: HostFsBreadcrumb[] = [];
    if (Array.isArray(payload.breadcrumbs)) {
      for (const rawCrumb of payload.breadcrumbs) {
        const parsed = parseHostFsBreadcrumb(rawCrumb);
        if (parsed) breadcrumbs.push(parsed);
      }
    }
    const entries: HostFsEntry[] = [];
    for (const rawEntry of payload.entries) {
      const parsed = parseHostFsEntry(rawEntry);
      if (parsed) entries.push(parsed);
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        path: typeof payload.path === "string" ? payload.path : input.path,
        parentPath: typeof payload.parentPath === "string" ? payload.parentPath : null,
        breadcrumbs,
        entries,
        totalCount:
          typeof payload.totalCount === "number" && Number.isFinite(payload.totalCount)
            ? Math.max(0, Math.trunc(payload.totalCount))
            : entries.length,
        nextCursor: typeof payload.nextCursor === "string" ? payload.nextCursor : undefined,
        effectiveSort:
          payload.effectiveSort === "mtime" || payload.effectiveSort === "name"
            ? payload.effectiveSort
            : undefined,
        skippedCount:
          typeof payload.skippedCount === "number" && Number.isFinite(payload.skippedCount)
            ? Math.max(0, Math.trunc(payload.skippedCount))
            : 0,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host list error") };
  }
}

export async function previewHostFsText(input: {
  readonly path: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsTextPreviewResult> {
  try {
    const params = new URLSearchParams();
    params.set("path", input.path);
    params.set("mode", "text");
    const response = await fetchWebCustomApi(`${HOST_FS_API_BASE}/preview?${params.toString()}`, {
      method: "GET",
      environmentId: input.environmentId,
      headers: { Accept: "application/json" },
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      payload.kind !== "text" ||
      typeof payload.content !== "string"
    ) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Preview error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        kind: "text",
        content: payload.content,
        truncated: payload.truncated === true,
        sizeBytes:
          typeof payload.sizeBytes === "number" && Number.isFinite(payload.sizeBytes)
            ? Math.max(0, payload.sizeBytes)
            : payload.content.length,
        mimeType:
          typeof payload.mimeType === "string" && payload.mimeType.trim().length > 0
            ? payload.mimeType.trim()
            : "text/plain",
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Preview error") };
  }
}

export async function searchHostFs(input: {
  readonly root: string;
  readonly q: string;
  readonly recursive?: boolean | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsSearchResult> {
  try {
    const params = new URLSearchParams();
    params.set("root", input.root);
    params.set("q", input.q.trim());
    params.set("recursive", input.recursive === false ? "0" : "1");
    const response = await fetchWebCustomApi(`${HOST_FS_API_BASE}/search?${params.toString()}`, {
      method: "GET",
      environmentId: input.environmentId,
      headers: { Accept: "application/json" },
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true || !Array.isArray(payload.entries)) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Host search error")),
      };
    }
    const entries: HostFsEntry[] = [];
    for (const rawEntry of payload.entries) {
      const parsed = parseHostFsEntry(rawEntry);
      if (parsed) entries.push(parsed);
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      data: {
        entries,
        truncated: payload.truncated === true,
        scannedCount:
          typeof payload.scannedCount === "number" && Number.isFinite(payload.scannedCount)
            ? Math.max(0, Math.trunc(payload.scannedCount))
            : entries.length,
      },
    };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Host search error") };
  }
}

export async function createHostFsFolder(input: {
  readonly parentPath: string;
  readonly name: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsMutationResult> {
  try {
    const response = await fetchWebCustomApi(`${HOST_FS_API_BASE}/mkdir`, {
      method: "POST",
      environmentId: input.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        parentPath: input.parentPath,
        name: input.name,
      }),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const entry = payload ? parseHostFsEntry(payload.entry) : null;
    if (!response.ok || !payload || payload.ok !== true || !entry) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("New folder error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return { ok: true, entry };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("New folder error") };
  }
}

export async function renameHostFsEntry(input: {
  readonly path: string;
  readonly newName: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<HostFsMutationResult> {
  try {
    const response = await fetchWebCustomApi(`${HOST_FS_API_BASE}/rename`, {
      method: "POST",
      environmentId: input.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        path: input.path,
        newName: input.newName,
      }),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const entry = payload ? parseHostFsEntry(payload.entry) : null;
    if (!response.ok || !payload || payload.ok !== true || !entry) {
      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Rename error")),
      };
    }
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return { ok: true, entry };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: fileTransferText("Rename error") };
  }
}

export function uploadHostFsFile(
  file: File,
  options: {
    readonly dir: string;
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly maxFileBytes?: number | undefined;
    readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
  },
): HostFsUploadHandle {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES;
  if (file.size > maxFileBytes) {
    return {
      promise: Promise.resolve({
        ok: false,
        status: 413,
        error: fileTransferText("File too large", {
          name: file.name,
          limit: formatFileTransferBytes(maxFileBytes),
        }),
      }),
      cancel: () => {},
    };
  }

  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };

  const promise = (async (): Promise<HostFsUploadResult> => {
    try {
      const pathname = buildHostFsUploadUrl({
        dir: options.dir,
        fileName: file.name || "file",
      });
      const response = await fetchWebCustomApi(pathname, {
        method: "POST",
        environmentId: options.environmentId,
        headers: {
          "Content-Type": "application/octet-stream",
          Accept: "application/json",
        },
        body: file,
        signal: controller.signal,
        fetchImpl: createXhrUploadFetchImpl(file, options.onProgress),
      });
      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

      if (response.status === 413) {
        return {
          ok: false,
          status: 413,
          error: readServerErrorMessage(
            payload,
            fileTransferText("File too large", {
              name: file.name,
              limit: formatFileTransferBytes(maxFileBytes),
            }),
          ),
        };
      }

      if (isAuthFailureStatus(response.status)) {
        return {
          ok: false,
          status: response.status,
          error: readServerErrorMessage(payload, fileTransferText("Upload auth error")),
        };
      }

      const entry = payload ? parseHostFsEntry(payload.entry) : null;
      if (response.ok && payload?.ok === true && entry) {
        options.onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        notifyAuthRecoveredSubscriptions(options.environmentId ?? null);
        const renamedFrom =
          typeof payload.renamedFrom === "string" && payload.renamedFrom.length > 0
            ? payload.renamedFrom
            : undefined;
        return {
          ok: true,
          entry,
          ...(renamedFrom !== undefined ? { renamedFrom } : {}),
        };
      }

      return {
        ok: false,
        status: response.status,
        error: readServerErrorMessage(payload, fileTransferText("Upload server error")),
      };
    } catch (error) {
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Upload canceled") };
      }
      return { ok: false, error: fileTransferText("Upload network error") };
    }
  })();

  return { promise, cancel };
}

export function downloadHostFsFile(
  entry: Pick<HostFsEntry, "path" | "name" | "size">,
  options?: {
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly onProgress?: ((progress: HostFsDownloadProgress) => void) | undefined;
  },
): HostFsDownloadHandle {
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };

  const promise = (async (): Promise<HostFsDownloadResult> => {
    let writableStream: SaveFilePickerWritable | null = null;
    try {
      const pathname = buildHostFsDownloadUrl(entry.path);
      const directCookieUrl = await resolveDirectCookieUrl(pathname, options?.environmentId);

      if (controller.signal.aborted) {
        return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
      }

      if (directCookieUrl !== null) {
        // Cookie-authenticated web sessions stream straight through the browser's native download pipeline.
        triggerAnchorDownload(directCookieUrl, entry.name);
        return { ok: true };
      }

      // For large explicit-auth downloads, stream directly to disk via File System Access API when available.
      const savePicker =
        entry.size >= SAVE_FILE_PICKER_STREAM_THRESHOLD_BYTES ? readShowSaveFilePicker() : null;
      if (savePicker) {
        try {
          const fileHandle = await savePicker({ suggestedName: entry.name });
          writableStream = await fileHandle.createWritable();
        } catch (pickerError) {
          if (pickerError instanceof Error && pickerError.name === "AbortError") {
            return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
          }
          writableStream = null;
        }
      }

      if (!writableStream) {
        // Without a direct-to-disk writable stream, exchange a short-lived ticket and use the browser/Electron native streaming download pipeline (zero renderer Blob buffering).
        const ticketResult = await requestFileTransferDownloadTicket(
          { kind: "host-fs", path: entry.path },
          { environmentId: options?.environmentId, signal: controller.signal },
        );
        if (!ticketResult.ok) {
          return ticketResult.aborted
            ? { ok: false, aborted: true, error: ticketResult.error }
            : { ok: false, error: ticketResult.error };
        }
        triggerAnchorDownload(ticketResult.url, entry.name);
        return { ok: true };
      }

      const response = await fetchWebCustomApi(pathname, {
        method: "GET",
        environmentId: options?.environmentId,
        signal: controller.signal,
      });

      if (!response.ok) {
        await writableStream.abort?.().catch(() => undefined);
        writableStream = null;
        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        return {
          ok: false,
          error: readServerErrorMessage(payload, fileTransferText("Download failed")),
        };
      }

      const contentLengthHeader = response.headers.get("content-length");
      const parsedHeaderLength =
        contentLengthHeader && /^\d+$/u.test(contentLengthHeader.trim())
          ? Number.parseInt(contentLengthHeader.trim(), 10)
          : 0;
      const total = parsedHeaderLength > 0 ? parsedHeaderLength : Math.max(0, entry.size);

      if (!response.body) {
        const buffer = await response.arrayBuffer();
        await writableStream.write(new Uint8Array(buffer));
        await writableStream.close();
        writableStream = null;
        options?.onProgress?.({ loaded: total, total, percent: 100 });
        notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
        return { ok: true };
      }

      const reader = response.body.getReader();
      let loaded = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        loaded += value.byteLength;
        await writableStream.write(value);
        const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
        options?.onProgress?.({ loaded, total, percent });
      }

      await writableStream.close();
      writableStream = null;
      notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
      return { ok: true };
    } catch (error) {
      if (writableStream) {
        await writableStream.abort?.().catch(() => undefined);
      }
      if (isAbortLikeError(error, controller.signal)) {
        return { ok: false, aborted: true, error: fileTransferText("Download canceled") };
      }
      return { ok: false, error: fileTransferText("Download failed") };
    }
  })();

  return { promise, cancel };
}
