// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeStream from "@effect/platform-node/NodeStream";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Mime from "effect/http/Mime";

import { authenticateRawRouteWithScope, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { MAX_HOST_FS_JSON_BODY_BYTES } from "./customJsonBodyLimit.ts";

export const HOST_FS_BASE_PATH = "/api/custom/file-transfer/host-fs";
const HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
export const HOST_FS_TEXT_PREVIEW_MAX_BYTES = 256 * 1024;
const HOST_FS_SEARCH_DEFAULT_LIMIT = 100;
const HOST_FS_SEARCH_MAX_LIMIT = 200;
const HOST_FS_SEARCH_DEFAULT_MAX_DEPTH = 6;
const HOST_FS_SEARCH_DEFAULT_MAX_SCANNED = 2_000;
const MAX_HOST_FS_ENTRY_NAME_LENGTH = 200;
const OPEN_READ_NOFOLLOW_FLAGS = NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0);
const decodeUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const HOST_FS_SEARCH_SKIP_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git"]);
const DARWIN_SYSTEM_ROOT_SYMLINKS: Readonly<Record<string, string>> = {
  "/tmp": "/private/tmp",
  "/var": "/private/var",
  "/etc": "/private/etc",
};

const MAX_UPLOAD_FILENAME_LENGTH = 200;
const MAX_COLLISION_ATTEMPTS = 9_999;
const STAT_BATCH_CONCURRENCY = 32;
export const DEFAULT_HOST_FS_LIST_LIMIT = 500;
const MAX_HOST_FS_LIST_LIMIT = 2_000;
const DEFAULT_HOST_FS_STAT_CAP = 2_000;
const MAX_HOST_FS_MTIME_SNAPSHOTS = 16;
const WINDOWS_DRIVE_CACHE_TTL_MS = 20_000;
const WINDOWS_DRIVE_PROBE_TIMEOUT_MS = 800;
const WINDOWS_DRIVE_LETTERS: readonly string[] = Array.from({ length: 26 }, (_, index) =>
  String.fromCharCode(65 + index),
);

const WINDOWS_RESERVED_DEVICE_NAME_PATTERN = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const WINDOWS_DEVICE_NAMESPACE_PATTERN = /^[/\\]{2}[.?](?:[/\\]|$)/;
const WINDOWS_DRIVE_ONLY_PATTERN = /^[A-Za-z]:$/;
const DOWNLOAD_MIME_TYPE_PATTERN = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;
const XML_DOCUMENT_MIME_TYPE_PATTERN = /(?:\/xml(?:$|-)|\+xml$)/i;

const COMPOUND_EXTENSIONS = [".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"] as const;

const SAFE_RASTER_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

const NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export type HostFsRootKind = "shortcut" | "drive";
export type HostFsEntryKind = "directory" | "file";
export type HostFsSort = "mtime" | "name";

export interface HostFsRoot {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly kind: HostFsRootKind;
}

export interface HostFsRootsResult {
  readonly roots: readonly HostFsRoot[];
  readonly defaultPath: string;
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
}

export interface HostFsListResult {
  readonly path: string;
  readonly parentPath: string | null;
  readonly breadcrumbs: readonly HostFsBreadcrumb[];
  readonly entries: readonly HostFsEntry[];
  readonly totalCount: number;
  readonly skippedCount: number;
  readonly truncated: boolean;
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly effectiveSort: HostFsSort;
}

export interface HostFsUploadResult {
  readonly entry: HostFsEntry;
  readonly renamedFrom?: string | undefined;
}

export interface HostFsTextPreviewResult {
  readonly kind: "text";
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export interface HostFsSearchEntry extends HostFsEntry {
  readonly relativePath: string;
}

export interface HostFsSearchResult {
  readonly root: string;
  readonly query: string;
  readonly recursive: boolean;
  readonly entries: readonly HostFsSearchEntry[];
  readonly truncated: boolean;
  readonly scannedCount: number;
}

export interface HostFsEntryMutationResult {
  readonly entry: HostFsEntry;
}

export interface HostFsRuntimeOptions {
  readonly platform?: NodeJS.Platform | undefined;
  readonly homeDir?: string | undefined;
  readonly maxUploadBytes?: number | undefined;
  readonly maxStatEntries?: number | undefined;
  readonly searchMaxDepth?: number | undefined;
  readonly searchMaxScannedNodes?: number | undefined;
  readonly probeWindowsDrives?: (() => Promise<readonly HostFsRoot[]>) | undefined;
  readonly probePosixMounts?: (() => Promise<readonly HostFsRoot[]>) | undefined;
}

export class HostFsValidationError extends Schema.TaggedError<HostFsValidationError>()(
  "HostFsValidationError",
  {
    message: Schema.String,
  },
) {}

export class HostFsBinaryFileError extends Schema.TaggedError<HostFsBinaryFileError>()(
  "HostFsBinaryFileError",
  {
    message: Schema.String,
  },
) {}

export class HostFsConflictError extends Schema.TaggedError<HostFsConflictError>()(
  "HostFsConflictError",
  {
    message: Schema.String,
  },
) {}

export class HostFsForbiddenError extends Schema.TaggedError<HostFsForbiddenError>()(
  "HostFsForbiddenError",
  {
    message: Schema.String,
  },
) {}

export class HostFsNotFoundError extends Schema.TaggedError<HostFsNotFoundError>()(
  "HostFsNotFoundError",
  {
    message: Schema.String,
  },
) {}

export class HostFsTooLargeError extends Schema.TaggedError<HostFsTooLargeError>()(
  "HostFsTooLargeError",
  {
    message: Schema.String,
    maxBytes: Schema.Number,
  },
) {}

export class HostFsIoError extends Schema.TaggedError<HostFsIoError>()("HostFsIoError", {
  message: Schema.String,
  status: Schema.Number,
}) {}

type HostFsError =
  | HostFsValidationError
  | HostFsBinaryFileError
  | HostFsConflictError
  | HostFsForbiddenError
  | HostFsNotFoundError
  | HostFsTooLargeError
  | HostFsIoError;

const fallbackPromotionLocks = new Map<string, Promise<void>>();

async function withDirectoryLock<T>(dirKey: string, task: () => Promise<T>): Promise<T> {
  const previous = fallbackPromotionLocks.get(dirKey) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => current);
  fallbackPromotionLocks.set(dirKey, chained);
  await previous;
  try {
    return await task();
  } finally {
    releaseCurrent();
    if (fallbackPromotionLocks.get(dirKey) === chained) {
      fallbackPromotionLocks.delete(dirKey);
    }
  }
}

function readErrnoCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function mapFsError(error: unknown, fallbackMessage: string): HostFsError {
  const code = readErrnoCode(error);
  if (code === "ENOENT") {
    return new HostFsNotFoundError({ message: "路径不存在或已被移动。" });
  }
  if (code === "EEXIST") {
    return new HostFsConflictError({ message: "目标路径已存在，无法覆盖。" });
  }
  if (code === "ELOOP") {
    return new HostFsForbiddenError({ message: "拒绝访问符号链接。" });
  }
  if (code === "ENOTDIR") {
    return new HostFsValidationError({ message: "目标路径不是文件夹。" });
  }
  if (code === "EISDIR") {
    return new HostFsValidationError({ message: "目标路径是文件夹，无法按文件操作。" });
  }
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return new HostFsForbiddenError({ message: "没有权限访问或写入该路径。" });
  }
  if (code === "EBUSY" || code === "ETXTBSY") {
    return new HostFsForbiddenError({ message: "目标文件或文件夹正被系统占用，暂时无法访问。" });
  }
  if (code === "ENOSPC") {
    return new HostFsIoError({ message: "目标磁盘空间不足，无法完成写入。", status: 507 });
  }
  if (code === "ENAMETOOLONG") {
    return new HostFsValidationError({ message: "文件路径或文件名过长。" });
  }
  return new HostFsIoError({ message: fallbackMessage, status: 500 });
}

function formatByteLimitLabel(maxBytes: number): string {
  const gb = maxBytes / (1024 * 1024 * 1024);
  if (gb >= 1 && Number.isInteger(gb)) {
    return `${gb} GB`;
  }
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = maxBytes / (1024 * 1024);
  if (mb >= 1 && Number.isInteger(mb)) {
    return `${mb} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${maxBytes} 字节`;
}

function truncateCodeUnitsSafely(input: string, maxLength: number): string {
  if (input.length <= maxLength) {
    return input;
  }
  let cut = Math.max(0, maxLength);
  if (cut > 0) {
    const code = input.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      cut -= 1;
    }
  }
  return input.slice(0, cut);
}

export function isSafeRasterImageFileName(fileName: string): boolean {
  const ext = NodePath.extname(fileName).toLowerCase();
  return Object.hasOwn(SAFE_RASTER_MIME_BY_EXTENSION, ext);
}

function getSafeRasterImageMimeType(fileName: string): string | null {
  const ext = NodePath.extname(fileName).toLowerCase();
  return SAFE_RASTER_MIME_BY_EXTENSION[ext] ?? null;
}

export function isWindowsReservedDeviceName(segment: string): boolean {
  const trimmed = segment.replace(/[. ]+$/u, "");
  if (trimmed.length === 0) {
    return false;
  }
  const base = trimmed.split(".", 1)[0] ?? "";
  return WINDOWS_RESERVED_DEVICE_NAME_PATTERN.test(base);
}

function hasReservedSegment(rawPath: string): boolean {
  const segments = rawPath.split(/[/\\]+/u);
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      continue;
    }
    if (WINDOWS_DRIVE_ONLY_PATTERN.test(segment)) {
      continue;
    }
    if (isWindowsReservedDeviceName(segment)) {
      return true;
    }
  }
  return false;
}

export function validateAndResolveHostPath(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return { ok: false, message: "路径不能为空。" };
  }
  if (rawPath.includes("\0")) {
    return { ok: false, message: "路径包含非法空字符。" };
  }
  if (WINDOWS_DEVICE_NAMESPACE_PATTERN.test(rawPath)) {
    return { ok: false, message: "不支持访问系统设备路径。" };
  }
  if (hasReservedSegment(rawPath)) {
    return { ok: false, message: "路径包含 Windows 保留设备名称，已拒绝访问。" };
  }

  const normalizedInput =
    platform === "win32" && WINDOWS_DRIVE_ONLY_PATTERN.test(rawPath.trim())
      ? `${rawPath.trim().toUpperCase()}\\`
      : rawPath;
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const resolved = pathMod.resolve(normalizedInput);

  if (resolved.includes("\0") || hasReservedSegment(resolved)) {
    return { ok: false, message: "路径包含非法字符或保留设备名称。" };
  }
  return { ok: true, path: resolved };
}

export function validateAndSanitizeUploadFileName(
  rawName: string | null | undefined,
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawName !== "string" || rawName.trim().length === 0) {
    return { ok: false, message: "上传文件名不能为空。" };
  }
  if (rawName.includes("\0")) {
    return { ok: false, message: "上传文件名包含非法空字符。" };
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    return { ok: false, message: "上传文件名不能包含路径分隔符。" };
  }
  const rawTrimmed = rawName.trim();
  if (rawTrimmed === "." || rawTrimmed === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(rawTrimmed)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }

  const cleaned = rawName
    .toWellFormed()
    .replace(/[\u0001-\u001f\u007f-\u009f]/gu, "")
    .replace(/[<>:"|?*]/gu, "_")
    .trim()
    .replace(/[. ]+$/u, "");

  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(cleaned)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }

  if (cleaned.length <= MAX_UPLOAD_FILENAME_LENGTH) {
    return { ok: true, name: cleaned };
  }

  const { stem, ext } = splitFileNameStemAndExt(cleaned);
  if (ext.length > 0 && ext.length < MAX_UPLOAD_FILENAME_LENGTH) {
    const truncatedStem = truncateCodeUnitsSafely(
      stem,
      MAX_UPLOAD_FILENAME_LENGTH - ext.length,
    ).trimEnd();
    const truncated = truncatedStem.length > 0 ? `${truncatedStem}${ext}` : "";
    if (truncated.length > 0 && !isWindowsReservedDeviceName(truncated)) {
      return { ok: true, name: truncated };
    }
  }

  const fallback = truncateCodeUnitsSafely(cleaned, MAX_UPLOAD_FILENAME_LENGTH)
    .trim()
    .replace(/[. ]+$/u, "");
  if (fallback.length === 0 || fallback === "." || fallback === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(fallback)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }
  return { ok: true, name: fallback };
}

function splitFileNameStemAndExt(fileName: string): {
  readonly stem: string;
  readonly ext: string;
} {
  const lower = fileName.toLowerCase();
  for (const compound of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(compound) && fileName.length > compound.length) {
      const stem = fileName.slice(0, fileName.length - compound.length);
      if (stem.length > 0 && !stem.startsWith(".")) {
        return {
          stem,
          ext: fileName.slice(fileName.length - compound.length),
        };
      }
    }
  }
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) {
    return { stem: fileName, ext: "" };
  }
  return {
    stem: fileName.slice(0, dotIndex),
    ext: fileName.slice(dotIndex),
  };
}

export function buildNonCollidingFileNameCandidate(baseName: string, attempt: number): string {
  if (attempt <= 0) {
    return baseName;
  }
  const { stem, ext } = splitFileNameStemAndExt(baseName);
  const suffix = ` (${attempt})`;
  const maxStemLength = Math.max(1, MAX_UPLOAD_FILENAME_LENGTH - suffix.length - ext.length);
  const safeStem = truncateCodeUnitsSafely(stem, maxStemLength).trimEnd() || "file";
  return `${safeStem}${suffix}${ext}`;
}

export function buildHostFsBreadcrumbs(
  resolvedPath: string,
  platform: NodeJS.Platform,
): { readonly parentPath: string | null; readonly breadcrumbs: readonly HostFsBreadcrumb[] } {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const parsed = pathMod.parse(resolvedPath);
  const parentCandidate = pathMod.dirname(resolvedPath);
  const parentPath = parentCandidate === resolvedPath ? null : parentCandidate;

  const breadcrumbs: HostFsBreadcrumb[] = [];
  const root = parsed.root;
  if (root.length > 0) {
    const rootLabel = platform === "win32" ? root.replace(/\\+$/u, "") || root : root;
    breadcrumbs.push({ name: rootLabel, path: root });
  }

  const remainder = resolvedPath.slice(root.length);
  const parts = remainder.split(/[/\\]+/u).filter((segment) => segment.length > 0);
  let cursor = root;
  for (const part of parts) {
    cursor = cursor.length > 0 ? pathMod.join(cursor, part) : part;
    breadcrumbs.push({ name: part, path: cursor });
  }

  return { parentPath, breadcrumbs };
}

type HostFsDirentBucket = 0 | 1 | 2;

interface HostFsDirentCursor {
  readonly v: 1;
  readonly mode: "dirent";
  readonly bucket: HostFsDirentBucket;
  readonly name: string;
}

interface HostFsNameCursor {
  readonly v: 1;
  readonly mode: "name";
  readonly kind: HostFsEntryKind;
  readonly name: string;
  readonly path: string;
}

interface HostFsMtimeCursor {
  readonly v: 1;
  readonly mode: "mtime";
  readonly kind: HostFsEntryKind;
  readonly mtimeMs: number;
  readonly name: string;
  readonly path: string;
}

type HostFsCursor = HostFsDirentCursor | HostFsNameCursor | HostFsMtimeCursor;

const MAX_HOST_FS_CURSOR_LENGTH = 4_096;

function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareStableName(left: string, right: string): number {
  const natural = NAME_COLLATOR.compare(left, right);
  if (natural !== 0) {
    return natural;
  }
  return compareCodeUnits(left, right);
}

function getDirentBucket(dirent: NodeFS.Dirent): HostFsDirentBucket {
  if (dirent.isDirectory()) return 0;
  if (dirent.isFile()) return 2;
  return 1;
}

function compareDirentKey(
  left: { readonly bucket: HostFsDirentBucket; readonly name: string },
  right: { readonly bucket: HostFsDirentBucket; readonly name: string },
): number {
  if (left.bucket !== right.bucket) {
    return left.bucket - right.bucket;
  }
  return compareStableName(left.name, right.name);
}

function compareHostFsEntryKey(
  left: {
    readonly kind: HostFsEntryKind;
    readonly mtimeMs: number;
    readonly name: string;
    readonly path: string;
  },
  right: {
    readonly kind: HostFsEntryKind;
    readonly mtimeMs: number;
    readonly name: string;
    readonly path: string;
  },
  sort: HostFsSort,
): number {
  if (left.kind !== right.kind) {
    return left.kind === "directory" ? -1 : 1;
  }
  if (sort === "mtime" && right.mtimeMs !== left.mtimeMs) {
    return right.mtimeMs - left.mtimeMs;
  }
  const byName = compareStableName(left.name, right.name);
  if (byName !== 0) {
    return byName;
  }
  return compareCodeUnits(left.path, right.path);
}

function encodeHostFsCursor(cursor: HostFsCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeHostFsCursor(raw: string): HostFsCursor | null {
  if (raw.length === 0 || raw.length > MAX_HOST_FS_CURSOR_LENGTH) {
    return null;
  }
  let parsed: unknown;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1 || typeof record.name !== "string" || record.name.length === 0) {
    return null;
  }
  if (record.mode === "dirent") {
    if (record.bucket !== 0 && record.bucket !== 1 && record.bucket !== 2) {
      return null;
    }
    return {
      v: 1,
      mode: "dirent",
      bucket: record.bucket,
      name: record.name,
    };
  }
  if (
    (record.kind !== "directory" && record.kind !== "file") ||
    typeof record.path !== "string" ||
    record.path.length === 0
  ) {
    return null;
  }
  if (record.mode === "name") {
    return {
      v: 1,
      mode: "name",
      kind: record.kind,
      name: record.name,
      path: record.path,
    };
  }
  if (record.mode === "mtime") {
    if (typeof record.mtimeMs !== "number" || !Number.isFinite(record.mtimeMs)) {
      return null;
    }
    return {
      v: 1,
      mode: "mtime",
      kind: record.kind,
      mtimeMs: record.mtimeMs,
      name: record.name,
      path: record.path,
    };
  }
  return null;
}

function findFirstIndexAfter<T>(items: readonly T[], isAfter: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (isAfter(items[mid]!)) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

function sortHostFsEntries(entries: HostFsEntry[], sort: HostFsSort): HostFsEntry[] {
  return entries.toSorted((left, right) => compareHostFsEntryKey(left, right, sort));
}

async function isReadableDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await NodeFSP.stat(dirPath);
    if (!stat.isDirectory()) {
      return false;
    }
    await NodeFSP.access(dirPath, NodeFS.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export interface ProbeWindowsDrivesOptions {
  readonly letters?: readonly string[] | undefined;
  readonly isReadableDir?: ((dirPath: string) => Promise<boolean>) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly now?: (() => number) | undefined;
  readonly bypassCache?: boolean | undefined;
}

interface WindowsDrivesCacheEntry {
  readonly cachedAtMs: number;
  readonly roots: readonly HostFsRoot[];
}

let defaultWindowsDrivesCache: WindowsDrivesCacheEntry | null = null;
let defaultWindowsDrivesInFlight: Promise<readonly HostFsRoot[]> | null = null;

export function clearWindowsDrivesCache(): void {
  defaultWindowsDrivesCache = null;
  defaultWindowsDrivesInFlight = null;
}

function probeWithTimeout(probe: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  if (timeoutMs <= 0) {
    return probe().catch(() => false);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    // @effect-diagnostics-next-line globalTimers:off -- Per-drive timeout isolation runs inside async probeDefaultWindowsDrives outside Effect runtime.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs);
    timer.unref?.();
    probe()
      .then((ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(false);
      });
  });
}

export async function probeDefaultWindowsDrives(
  options?: ProbeWindowsDrivesOptions,
): Promise<readonly HostFsRoot[]> {
  const letters = options?.letters ?? WINDOWS_DRIVE_LETTERS;
  const probeDir = options?.isReadableDir ?? isReadableDirectory;
  const timeoutMs =
    typeof options?.timeoutMs === "number" && Number.isFinite(options.timeoutMs)
      ? Math.max(0, Math.trunc(options.timeoutMs))
      : WINDOWS_DRIVE_PROBE_TIMEOUT_MS;
  const cacheTtlMs =
    typeof options?.cacheTtlMs === "number" && Number.isFinite(options.cacheTtlMs)
      ? Math.max(0, Math.trunc(options.cacheTtlMs))
      : WINDOWS_DRIVE_CACHE_TTL_MS;
  const nowFn = options?.now ?? (() => DateTime.toEpochMillis(DateTime.nowUnsafe()));
  const useSharedCache = options?.bypassCache !== true && cacheTtlMs > 0;

  if (useSharedCache) {
    const nowMs = nowFn();
    if (
      defaultWindowsDrivesCache !== null &&
      nowMs >= defaultWindowsDrivesCache.cachedAtMs &&
      nowMs - defaultWindowsDrivesCache.cachedAtMs < cacheTtlMs
    ) {
      return defaultWindowsDrivesCache.roots;
    }
    if (defaultWindowsDrivesInFlight !== null) {
      return defaultWindowsDrivesInFlight;
    }
  }

  const runProbe = async (): Promise<readonly HostFsRoot[]> => {
    const results = await Promise.all(
      letters.map(async (letter): Promise<HostFsRoot | null> => {
        const upper = letter.toUpperCase();
        const drivePath = `${upper}:\\`;
        if (!(await probeWithTimeout(() => probeDir(drivePath), timeoutMs))) {
          return null;
        }
        return {
          id: `drive-${upper.toLowerCase()}`,
          label: `${upper}:`,
          path: drivePath,
          kind: "drive",
        };
      }),
    );
    const roots = results.filter((entry): entry is HostFsRoot => entry !== null);
    if (useSharedCache) {
      defaultWindowsDrivesCache = {
        cachedAtMs: nowFn(),
        roots,
      };
    }
    return roots;
  };

  if (!useSharedCache) {
    return runProbe();
  }

  const pending = runProbe().finally(() => {
    if (defaultWindowsDrivesInFlight === pending) {
      defaultWindowsDrivesInFlight = null;
    }
  });
  defaultWindowsDrivesInFlight = pending;
  return pending;
}

async function probeDefaultPosixMounts(): Promise<readonly HostFsRoot[]> {
  const roots: HostFsRoot[] = [];
  if (await isReadableDirectory("/")) {
    roots.push({
      id: "drive-root",
      label: "/",
      path: "/",
      kind: "drive",
    });
  }
  try {
    const volumeEntries = await NodeFSP.readdir("/Volumes", { withFileTypes: true });
    const volumeRoots = await Promise.all(
      volumeEntries.map(async (dirent): Promise<HostFsRoot | null> => {
        const volumePath = NodePath.posix.join("/Volumes", dirent.name);
        if (!(await isReadableDirectory(volumePath))) {
          return null;
        }
        const real = await NodeFSP.realpath(volumePath).catch(() => volumePath);
        if (real === "/") {
          return null;
        }
        return {
          id: `volume-${dirent.name.toLowerCase().replace(/[^a-z0-9_-]+/gu, "-")}`,
          label: dirent.name,
          path: volumePath,
          kind: "drive",
        };
      }),
    );
    for (const root of volumeRoots) {
      if (root !== null) {
        roots.push(root);
      }
    }
  } catch {
    // /Volumes does not exist on Linux or restricted environments.
  }
  return roots;
}

export async function detectHostFsRoots(
  options: HostFsRuntimeOptions & { readonly platform: NodeJS.Platform },
): Promise<HostFsRootsResult> {
  const platform = options.platform;
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const usesCustomHome = options.homeDir !== undefined;
  const homeDir = pathMod.resolve(options.homeDir ?? NodeOS.homedir());
  const oneDriveRoot =
    !usesCustomHome && platform === "win32" && typeof process.env.OneDrive === "string"
      ? process.env.OneDrive.trim()
      : "";

  const shortcutCandidates: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly candidates: readonly string[];
  }> = [
    {
      id: "downloads",
      label: "下载",
      candidates: [pathMod.join(homeDir, "Downloads")],
    },
    {
      id: "desktop",
      label: "桌面",
      candidates: [
        pathMod.join(homeDir, "Desktop"),
        ...(oneDriveRoot.length > 0 ? [pathMod.join(oneDriveRoot, "Desktop")] : []),
      ],
    },
    {
      id: "documents",
      label: "文档",
      candidates: [
        pathMod.join(homeDir, "Documents"),
        ...(oneDriveRoot.length > 0 ? [pathMod.join(oneDriveRoot, "Documents")] : []),
      ],
    },
    {
      id: "home",
      label: "主目录",
      candidates: [homeDir],
    },
  ];

  const [resolvedShortcuts, detectedDrives] = await Promise.all([
    Promise.all(
      shortcutCandidates.map(async (shortcut): Promise<HostFsRoot | null> => {
        for (const candidate of shortcut.candidates) {
          const resolvedCandidate = pathMod.resolve(candidate);
          if (await isReadableDirectory(resolvedCandidate)) {
            return {
              id: shortcut.id,
              label: shortcut.label,
              path: resolvedCandidate,
              kind: "shortcut",
            };
          }
        }
        return null;
      }),
    ),
    platform === "win32"
      ? (options.probeWindowsDrives ?? probeDefaultWindowsDrives)()
      : (options.probePosixMounts ?? probeDefaultPosixMounts)(),
  ]);

  const roots: HostFsRoot[] = [];
  for (const shortcut of resolvedShortcuts) {
    if (shortcut !== null) {
      roots.push(shortcut);
    }
  }
  for (const drive of detectedDrives) {
    roots.push(drive);
  }

  const downloadsRoot = roots.find((root) => root.id === "downloads");
  const homeRoot = roots.find((root) => root.id === "home");
  const defaultPath = downloadsRoot?.path ?? homeRoot?.path ?? roots[0]?.path ?? homeDir;

  return { roots, defaultPath };
}

async function statDirentsBatch(
  dirents: readonly NodeFS.Dirent[],
  resolvedPath: string,
  pathMod: typeof NodePath.win32 | typeof NodePath.posix,
  statImpl: (targetPath: string) => Promise<NodeFS.Stats>,
): Promise<{
  readonly entries: HostFsEntry[];
  readonly skippedCount: number;
  readonly ignoredCount: number;
}> {
  const entries: HostFsEntry[] = [];
  let skippedCount = 0;
  let ignoredCount = 0;

  for (let startIndex = 0; startIndex < dirents.length; startIndex += STAT_BATCH_CONCURRENCY) {
    const batch = dirents.slice(startIndex, startIndex + STAT_BATCH_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (dirent): Promise<HostFsEntry | "skip" | "ignore"> => {
        const childPath = pathMod.join(resolvedPath, dirent.name);
        try {
          const childStat = await statImpl(childPath);
          if (childStat.isDirectory()) {
            return {
              name: dirent.name,
              path: childPath,
              kind: "directory",
              size: 0,
              mtimeMs: Math.trunc(childStat.mtimeMs),
              isImage: false,
            };
          }
          if (childStat.isFile()) {
            return {
              name: dirent.name,
              path: childPath,
              kind: "file",
              size: childStat.size,
              mtimeMs: Math.trunc(childStat.mtimeMs),
              isImage: isSafeRasterImageFileName(dirent.name),
            };
          }
          return "ignore";
        } catch {
          return "skip";
        }
      }),
    );

    for (const item of results) {
      if (item === "skip") {
        skippedCount += 1;
      } else if (item === "ignore") {
        ignoredCount += 1;
      } else {
        entries.push(item);
      }
    }
  }

  return { entries, skippedCount, ignoredCount };
}

interface HostFsMtimeSnapshot {
  readonly directoryRevision: string;
  readonly entries: HostFsEntry[];
  readonly skippedCount: number;
}

export function makeHostFsDirectoryLister() {
  const mtimeSnapshots = new Map<string, HostFsMtimeSnapshot>();
  return (input: Parameters<typeof listHostFsDirectory>[0]) =>
    listHostFsDirectory(input, mtimeSnapshots);
}

export async function listHostFsDirectory(
  input: {
    readonly rawPath: string | null | undefined;
    readonly query?: string | null | undefined;
    readonly sort?: string | null | undefined;
    readonly limit?: number | undefined;
    readonly offset?: number | undefined;
    readonly cursor?: string | null | undefined;
    readonly maxStatEntries?: number | undefined;
    readonly statImpl?: ((targetPath: string) => Promise<NodeFS.Stats>) | undefined;
    readonly platform: NodeJS.Platform;
  },
  mtimeSnapshots?: Map<string, HostFsMtimeSnapshot>,
): Promise<
  | { readonly ok: true; readonly data: HostFsListResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const platform = input.platform;
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const statImpl = input.statImpl ?? ((targetPath: string) => NodeFSP.stat(targetPath));
  const validated = validateAndResolveHostPath(input.rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }

  const resolvedPath = validated.path;
  let dirStat: NodeFS.Stats;
  try {
    dirStat = await statImpl(resolvedPath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取目录信息。") };
  }

  if (!dirStat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是文件夹。" }),
    };
  }

  const normalizedQuery = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
  const sort: HostFsSort = input.sort === "name" ? "name" : "mtime";
  const resolvedLimit =
    typeof input.limit === "number" && Number.isFinite(input.limit)
      ? Math.max(1, Math.min(MAX_HOST_FS_LIST_LIMIT, Math.trunc(input.limit)))
      : DEFAULT_HOST_FS_LIST_LIMIT;
  const resolvedOffset =
    typeof input.offset === "number" && Number.isFinite(input.offset)
      ? Math.max(0, Math.trunc(input.offset))
      : 0;
  const statCap =
    typeof input.maxStatEntries === "number" && Number.isFinite(input.maxStatEntries)
      ? Math.max(1, Math.trunc(input.maxStatEntries))
      : DEFAULT_HOST_FS_STAT_CAP;

  const rawCursor = typeof input.cursor === "string" ? input.cursor.trim() : "";
  let parsedCursor: HostFsCursor | null = null;
  if (rawCursor.length > 0) {
    parsedCursor = decodeHostFsCursor(rawCursor);
    if (parsedCursor === null) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "分页游标无效，请重新加载目录。" }),
      };
    }
    if (
      (parsedCursor.mode === "mtime" && sort !== "mtime") ||
      (parsedCursor.mode === "name" && sort !== "name")
    ) {
      return {
        ok: false,
        error: new HostFsValidationError({
          message: "分页游标与当前排序方式不匹配，请重新加载目录。",
        }),
      };
    }
  }

  const directoryRevision = `${dirStat.dev}:${dirStat.ino}:${dirStat.mtimeMs}:${dirStat.ctimeMs}`;
  const snapshotKey = JSON.stringify([platform, resolvedPath, normalizedQuery, statCap]);
  const previousSnapshot = mtimeSnapshots?.get(snapshotKey);
  // A new first page refreshes child mtimes, which can change without touching the directory.
  const snapshot =
    sort === "mtime" &&
    (parsedCursor?.mode === "mtime" || (parsedCursor === null && resolvedOffset > 0)) &&
    previousSnapshot?.directoryRevision === directoryRevision
      ? previousSnapshot
      : undefined;
  let matchingDirents: NodeFS.Dirent[] = [];
  if (snapshot === undefined) {
    if (sort === "mtime") mtimeSnapshots?.delete(snapshotKey);
    try {
      const dirents = await NodeFSP.readdir(resolvedPath, { withFileTypes: true });
      matchingDirents = normalizedQuery
        ? dirents.filter((dirent) => dirent.name.toLowerCase().includes(normalizedQuery))
        : dirents;
    } catch (error) {
      return { ok: false, error: mapFsError(error, "无法读取该文件夹内容。") };
    }
    if (
      (parsedCursor?.mode === "mtime" || parsedCursor?.mode === "name") &&
      matchingDirents.length > statCap
    ) {
      return {
        ok: false,
        error: new HostFsValidationError({
          message: "目录条目数已超过完整排序上限，请重新加载目录。",
        }),
      };
    }
  }
  const hasOtherDirents = matchingDirents.some((entry) => !entry.isDirectory() && !entry.isFile());

  const { parentPath, breadcrumbs } = buildHostFsBreadcrumbs(resolvedPath, platform);

  // Use a single global stable pre-stat ordering whenever the directory exceeds the stat budget,
  // when continuing a dirent cursor (so deletions crossing statCap cannot flip sort mode),
  // or when name-sorting directories without symlinks.
  const useWindowedStableOrder =
    parsedCursor?.mode === "dirent" ||
    matchingDirents.length > statCap ||
    (sort === "name" && !hasOtherDirents && parsedCursor === null);

  if (useWindowedStableOrder) {
    const orderedItems = matchingDirents
      .map((dirent) => ({
        dirent,
        bucket: getDirentBucket(dirent),
        name: dirent.name,
      }))
      .toSorted(compareDirentKey);

    const startIndex =
      parsedCursor?.mode === "dirent"
        ? findFirstIndexAfter(orderedItems, (item) => compareDirentKey(item, parsedCursor) > 0)
        : Math.min(resolvedOffset, orderedItems.length);

    const entries: HostFsEntry[] = [];
    let skippedCount = 0;
    let ignoredCount = 0;
    let scanIndex = startIndex;
    let statBudgetRemaining = statCap;
    let lastInspectedItem: (typeof orderedItems)[number] | null = null;

    while (
      scanIndex < orderedItems.length &&
      entries.length < resolvedLimit &&
      statBudgetRemaining > 0
    ) {
      const needed = Math.min(
        resolvedLimit - entries.length,
        statBudgetRemaining,
        orderedItems.length - scanIndex,
      );
      const slice = orderedItems.slice(scanIndex, scanIndex + needed);
      scanIndex += slice.length;
      statBudgetRemaining -= slice.length;
      lastInspectedItem = slice.at(-1) ?? lastInspectedItem;

      const batchResult = await statDirentsBatch(
        slice.map((item) => item.dirent),
        resolvedPath,
        pathMod,
        statImpl,
      );
      entries.push(...batchResult.entries);
      skippedCount += batchResult.skippedCount;
      ignoredCount += batchResult.ignoredCount;
    }

    const totalCount = Math.max(entries.length, orderedItems.length - skippedCount - ignoredCount);
    const hasMore = scanIndex < orderedItems.length;
    const nextCursor =
      hasMore && lastInspectedItem !== null
        ? encodeHostFsCursor({
            v: 1,
            mode: "dirent",
            bucket: lastInspectedItem.bucket,
            name: lastInspectedItem.name,
          })
        : null;

    return {
      ok: true,
      data: {
        path: resolvedPath,
        parentPath,
        breadcrumbs,
        entries,
        totalCount,
        skippedCount,
        truncated: hasMore,
        limit: resolvedLimit,
        offset: parsedCursor !== null ? startIndex : resolvedOffset,
        hasMore,
        nextCursor,
        effectiveSort: "name",
      },
    };
  }

  let sorted = snapshot;
  if (sorted === undefined) {
    const statted = await statDirentsBatch(matchingDirents, resolvedPath, pathMod, statImpl);
    sorted = {
      directoryRevision,
      entries: sortHostFsEntries(statted.entries, sort),
      skippedCount: statted.skippedCount,
    };
    if (sort === "mtime" && mtimeSnapshots !== undefined) {
      if (mtimeSnapshots.size >= MAX_HOST_FS_MTIME_SNAPSHOTS) {
        const oldest = mtimeSnapshots.keys().next().value;
        if (oldest !== undefined) mtimeSnapshots.delete(oldest);
      }
      mtimeSnapshots.set(snapshotKey, sorted);
    }
  }
  const sortedEntries = sorted.entries;
  const startIndex =
    parsedCursor === null
      ? Math.min(resolvedOffset, sortedEntries.length)
      : parsedCursor.mode === "mtime"
        ? findFirstIndexAfter(
            sortedEntries,
            (entry) => compareHostFsEntryKey(entry, parsedCursor, "mtime") > 0,
          )
        : parsedCursor.mode === "name"
          ? findFirstIndexAfter(
              sortedEntries,
              (entry) => compareHostFsEntryKey(entry, { ...parsedCursor, mtimeMs: 0 }, "name") > 0,
            )
          : Math.min(resolvedOffset, sortedEntries.length);

  const pagedEntries = sortedEntries.slice(startIndex, startIndex + resolvedLimit);
  const totalCount = sortedEntries.length;
  const hasMore = startIndex + pagedEntries.length < totalCount;
  const lastEntry = pagedEntries.at(-1);
  const nextCursor =
    hasMore && lastEntry !== undefined
      ? sort === "mtime"
        ? encodeHostFsCursor({
            v: 1,
            mode: "mtime",
            kind: lastEntry.kind,
            mtimeMs: lastEntry.mtimeMs,
            name: lastEntry.name,
            path: lastEntry.path,
          })
        : encodeHostFsCursor({
            v: 1,
            mode: "name",
            kind: lastEntry.kind,
            name: lastEntry.name,
            path: lastEntry.path,
          })
      : null;

  return {
    ok: true,
    data: {
      path: resolvedPath,
      parentPath,
      breadcrumbs,
      entries: pagedEntries,
      totalCount,
      skippedCount: sorted.skippedCount,
      truncated: hasMore,
      limit: resolvedLimit,
      offset: parsedCursor !== null ? startIndex : resolvedOffset,
      hasMore,
      nextCursor,
      effectiveSort: sort,
    },
  };
}

function safeDownloadMimeType(mimeType: string): string {
  const base = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    !DOWNLOAD_MIME_TYPE_PATTERN.test(base) ||
    base === "text/html" ||
    XML_DOCUMENT_MIME_TYPE_PATTERN.test(base)
  ) {
    return "application/octet-stream";
  }
  return base;
}

function parseByteRange(
  header: string,
  totalSize: number,
):
  | { readonly _tag: "Unsatisfiable" }
  | {
      readonly _tag: "Range";
      readonly start: number;
      readonly end: number;
      readonly length: number;
      readonly contentRange: string;
    }
  | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) {
    return null;
  }
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if (
    (first !== null && (!Number.isSafeInteger(first) || first < 0)) ||
    (last !== null && (!Number.isSafeInteger(last) || last < 0))
  ) {
    return { _tag: "Unsatisfiable" };
  }
  if (first !== null && last !== null && last < first) {
    return null;
  }
  if (totalSize === 0 || (first !== null && first >= totalSize) || (first === null && last === 0)) {
    return { _tag: "Unsatisfiable" };
  }
  const start = first ?? Math.max(0, totalSize - last!);
  const end = first === null || last === null || last >= totalSize ? totalSize - 1 : last;
  return {
    _tag: "Range",
    start,
    end,
    length: end - start + 1,
    contentRange: `bytes ${start}-${end}/${totalSize}`,
  };
}

function createHostFileReadStream(
  file: string | NodeFSP.FileHandle,
  start: number,
  end: number,
): Stream.Stream<Uint8Array, unknown> {
  return NodeStream.fromReadable<Uint8Array>({
    evaluate: () => {
      const options = { start, end, autoClose: true, highWaterMark: 256 * 1024 };
      return typeof file === "string"
        ? NodeFS.createReadStream(file, options)
        : file.createReadStream(options);
    },
    closeOnDone: true,
  });
}

async function resolveDownloadableHostFile(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): Promise<
  | {
      readonly ok: true;
      readonly filePath: string;
      readonly fileName: string;
      readonly sizeBytes: number;
      readonly handle: NodeFSP.FileHandle;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }

  const verified = await verifyHostPathAccess(validated.path, platform, "read");
  if (!verified.ok) return verified;
  const { realPath: filePath, lstat } = verified;
  if (!lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({
        message: lstat.isDirectory()
          ? "不能直接下载文件夹，请选择具体文件。"
          : "目标路径不是可下载的普通文件。",
      }),
    };
  }

  let handle: NodeFSP.FileHandle | undefined;
  try {
    handle = await NodeFSP.open(
      filePath,
      OPEN_READ_NOFOLLOW_FLAGS | (NodeFS.constants.O_NONBLOCK ?? 0),
    );
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.dev !== lstat.dev || openedStat.ino !== lstat.ino) {
      throw new HostFsForbiddenError({ message: "校验后目标文件已变更。" });
    }
    return {
      ok: true,
      filePath,
      fileName: pathMod.basename(filePath) || "download",
      sizeBytes: openedStat.size,
      handle,
    };
  } catch (error) {
    await handle?.close().catch(() => undefined);
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "无法读取目标文件。"),
    };
  }
}

export async function verifyReadableHostFsFileForTicket(
  rawPath: string,
  platform: NodeJS.Platform,
) {
  const resolved = await resolveDownloadableHostFile(rawPath, platform);
  if (!resolved.ok) return resolved;
  await resolved.handle.close().catch(() => undefined);
  return { ok: true as const, filePath: resolved.filePath };
}

function openPartWriteStream(partPath: string): Effect.Effect<NodeFS.WriteStream, HostFsError> {
  return Effect.callback<NodeFS.WriteStream, HostFsError>((resume) => {
    const writeStream = NodeFS.createWriteStream(partPath, {
      flags: "wx",
      highWaterMark: 256 * 1024,
    });
    let settled = false;
    const onOpen = () => {
      if (settled) return;
      settled = true;
      writeStream.off("error", onError);
      writeStream.on("error", () => undefined);
      resume(Effect.succeed(writeStream));
    };
    const onError = (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      writeStream.off("open", onOpen);
      resume(Effect.fail(mapFsError(error, "无法在目标目录创建上传临时文件。")));
    };
    writeStream.once("open", onOpen);
    writeStream.once("error", onError);
    return Effect.sync(() => {
      writeStream.off("open", onOpen);
      writeStream.off("error", onError);
      if (!settled && !writeStream.closed) {
        writeStream.destroy();
      }
    });
  });
}

function writeChunkWithBackpressure(
  writeStream: NodeFS.WriteStream,
  chunk: Uint8Array,
): Effect.Effect<void, HostFsError> {
  return Effect.callback<void, HostFsError>((resume) => {
    if (writeStream.destroyed || writeStream.errored) {
      resume(Effect.fail(mapFsError(writeStream.errored, "写入上传文件失败。")));
      return;
    }

    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("drain", onDrain);
      writeStream.off("close", onClose);
    };
    const onError = (error: Error) => {
      cleanup();
      resume(Effect.fail(mapFsError(error, "写入上传文件失败。")));
    };
    const onDrain = () => {
      cleanup();
      resume(Effect.void);
    };
    const onClose = () => {
      cleanup();
      resume(Effect.fail(new HostFsIoError({ message: "文件写入流意外关闭。", status: 500 })));
    };

    writeStream.once("error", onError);
    const canContinue = writeStream.write(chunk);
    if (canContinue) {
      cleanup();
      resume(Effect.void);
      return;
    }
    writeStream.once("drain", onDrain);
    writeStream.once("close", onClose);
    return Effect.sync(cleanup);
  });
}

function finishWriteStream(writeStream: NodeFS.WriteStream): Effect.Effect<void, HostFsError> {
  return Effect.callback<void, HostFsError>((resume) => {
    if (writeStream.errored) {
      resume(Effect.fail(mapFsError(writeStream.errored, "完成文件写入失败。")));
      return;
    }
    if (writeStream.closed) {
      resume(Effect.void);
      return;
    }
    let finished = writeStream.writableFinished;
    let settled = false;
    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("finish", onFinish);
      writeStream.off("close", onClose);
    };
    const done = (effect: Effect.Effect<void, HostFsError>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resume(effect);
    };
    const onError = (error: Error) => {
      done(Effect.fail(mapFsError(error, "完成文件写入失败。")));
    };
    const onFinish = () => {
      finished = true;
      if (writeStream.closed) {
        done(Effect.void);
      }
    };
    // Wait for close after finish so Windows releases the handle before link/rename.
    const onClose = () => {
      if (finished || writeStream.writableFinished) {
        done(Effect.void);
        return;
      }
      done(Effect.fail(new HostFsIoError({ message: "文件写入尚未刷新便已关闭。", status: 500 })));
    };
    writeStream.once("error", onError);
    writeStream.once("finish", onFinish);
    writeStream.once("close", onClose);
    writeStream.end();
    return Effect.sync(cleanup);
  });
}

function closeWriteStreamSafely(writeStream: NodeFS.WriteStream): Promise<void> {
  if (writeStream.closed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const finish = () => {
      writeStream.off("close", finish);
      writeStream.off("error", finish);
      resolve();
    };
    writeStream.once("close", finish);
    writeStream.once("error", finish);
    writeStream.destroy();
  });
}

async function promotePartFileWithoutOverwrite(input: {
  readonly dirPath: string;
  readonly partPath: string;
  readonly sanitizedName: string;
  readonly platform: NodeJS.Platform;
}): Promise<{
  readonly finalName: string;
  readonly finalPath: string;
  readonly renamedFrom?: string | undefined;
}> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const resolveCandidate = (
    attempt: number,
  ): { readonly name: string; readonly fullPath: string } => {
    const name = buildNonCollidingFileNameCandidate(input.sanitizedName, attempt);
    const fullPath = pathMod.join(input.dirPath, name);
    if (pathMod.dirname(fullPath) !== input.dirPath) {
      throw new HostFsValidationError({ message: "上传目标路径校验失败。" });
    }
    if (isProtectedSystemPath(fullPath, input.platform, "write")) {
      throw new HostFsForbiddenError({ message: "拒绝写入受保护的系统路径。" });
    }
    return { name, fullPath };
  };

  let hardLinkUnsupported = false;

  for (let attempt = 0; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const candidate = resolveCandidate(attempt);
    try {
      await NodeFSP.link(input.partPath, candidate.fullPath);
      await NodeFSP.unlink(input.partPath).catch(() => undefined);
      return {
        finalName: candidate.name,
        finalPath: candidate.fullPath,
        ...(attempt > 0 ? { renamedFrom: input.sanitizedName } : {}),
      };
    } catch (error) {
      const code = readErrnoCode(error);
      if (code === "EEXIST") {
        continue;
      }
      if (code === "EPERM" || code === "EACCES") {
        const existing = await NodeFSP.lstat(candidate.fullPath).catch(() => null);
        if (existing !== null) {
          continue;
        }
        if (code === "EPERM") {
          hardLinkUnsupported = true;
          break;
        }
        throw error;
      }
      if (code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "EXDEV" || code === "EINVAL") {
        hardLinkUnsupported = true;
        break;
      }
      throw error;
    }
  }

  if (hardLinkUnsupported) {
    // Filesystems without hard links (e.g. FAT32/exFAT removable drives) fall back to serialized existence check + rename.
    return withDirectoryLock(input.dirPath, async () => {
      for (let attempt = 0; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
        const candidate = resolveCandidate(attempt);
        const existing = await NodeFSP.lstat(candidate.fullPath).catch(() => null);
        if (existing !== null) {
          continue;
        }
        await NodeFSP.rename(input.partPath, candidate.fullPath);
        return {
          finalName: candidate.name,
          finalPath: candidate.fullPath,
          ...(attempt > 0 ? { renamedFrom: input.sanitizedName } : {}),
        };
      }
      throw new HostFsIoError({ message: "同名文件数量过多，无法自动重命名保存。", status: 409 });
    });
  }

  throw new HostFsIoError({ message: "同名文件数量过多，无法自动重命名保存。", status: 409 });
}

const isHostFsValidationError = Schema.is(HostFsValidationError);
const isHostFsBinaryFileError = Schema.is(HostFsBinaryFileError);
const isHostFsConflictError = Schema.is(HostFsConflictError);
const isHostFsForbiddenError = Schema.is(HostFsForbiddenError);
const isHostFsNotFoundError = Schema.is(HostFsNotFoundError);
const isHostFsTooLargeError = Schema.is(HostFsTooLargeError);
const isHostFsIoError = Schema.is(HostFsIoError);

const isHostFsError = (error: unknown): error is HostFsError =>
  isHostFsValidationError(error) ||
  isHostFsBinaryFileError(error) ||
  isHostFsConflictError(error) ||
  isHostFsForbiddenError(error) ||
  isHostFsNotFoundError(error) ||
  isHostFsTooLargeError(error) ||
  isHostFsIoError(error);

const WINDOWS_ALWAYS_PROTECTED_RELATIVE_PREFIXES: readonly string[] = [
  "windows\\system32",
  "windows\\syswow64",
  "windows\\winsxs",
  "windows\\boot",
  "windows\\system",
  "windows\\security",
  "windows\\csc",
  "system volume information",
  "$recycle.bin",
  "$winreagent",
  "recovery",
  "boot",
  "config.msi",
  "pagefile.sys",
  "hiberfil.sys",
  "swapfile.sys",
  "bootmgr",
  "bootnxt",
];

const WINDOWS_WRITE_PROTECTED_RELATIVE_PREFIXES: readonly string[] = [
  "windows\\inf",
  "windows\\servicing",
  "windows\\systemapps",
  "windows\\resources",
  "program files",
  "program files (x86)",
  "programdata\\microsoft",
];

const POSIX_ALWAYS_PROTECTED_PREFIXES: readonly string[] = [
  "/proc",
  "/sys",
  "/dev",
  "/etc/shadow",
  "/etc/gshadow",
  "/etc/master.passwd",
  "/etc/sudoers",
  "/etc/sudoers.d",
  "/private/etc/shadow",
  "/private/etc/master.passwd",
  "/private/etc/sudoers",
  "/private/etc/sudoers.d",
];

const POSIX_WRITE_PROTECTED_PREFIXES: readonly string[] = [
  "/etc",
  "/private/etc",
  "/boot",
  "/sbin",
  "/usr/sbin",
  "/bin",
  "/usr/bin",
  "/lib",
  "/lib64",
  "/usr/lib",
  "/System",
  "/private/var/db",
];

const KNOWN_BINARY_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".avif",
  ".ico",
  ".icns",
  ".tif",
  ".tiff",
  ".heic",
  ".heif",
  ".psd",
  ".pdf",
  ".zip",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".zst",
  ".7z",
  ".rar",
  ".tar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".wasm",
  ".ipa",
  ".apk",
  ".aab",
  ".dmg",
  ".pkg",
  ".msi",
  ".deb",
  ".rpm",
  ".iso",
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".m4a",
  ".aac",
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".webm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".docx",
  ".xlsx",
  ".pptx",
  ".doc",
  ".xls",
  ".ppt",
]);

const KNOWN_BINARY_EXACT_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-bzip2",
  "application/x-xz",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/wasm",
  "application/x-msdownload",
  "application/x-dosexec",
  "application/x-mach-binary",
  "application/x-elf",
  "application/vnd.sqlite3",
  "application/x-sqlite3",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

const TEXT_PREVIEW_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".json": "application/json",
  ".jsonc": "application/json",
  ".jsonl": "application/x-ndjson",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".scss": "text/x-scss",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".mts": "text/typescript",
  ".cts": "text/typescript",
  ".py": "text/x-python",
  ".rs": "text/x-rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".kt": "text/x-kotlin",
  ".swift": "text/x-swift",
  ".c": "text/x-c",
  ".h": "text/x-c",
  ".cpp": "text/x-c++",
  ".hpp": "text/x-c++",
  ".sh": "text/x-shellscript",
  ".bash": "text/x-shellscript",
  ".zsh": "text/x-shellscript",
  ".ps1": "text/plain",
  ".sql": "application/sql",
  ".ini": "text/plain",
  ".env": "text/plain",
  ".conf": "text/plain",
  ".cfg": "text/plain",
};

function matchesPrefixWithSeparator(value: string, prefix: string, sep: string): boolean {
  return value === prefix || value.startsWith(`${prefix}${sep}`);
}

export function isProtectedSystemPath(
  rawPath: string,
  platform: NodeJS.Platform,
  mode: "read" | "write" = "write",
): boolean {
  if (platform === "win32") {
    const resolved = NodePath.win32.resolve(rawPath);
    const normalized = resolved.replace(/\//gu, "\\").replace(/\\+$/u, "").toLowerCase();
    const segments = normalized.split("\\").filter((segment) => segment.length > 0);
    for (const segment of segments) {
      if (segment === "$recycle.bin" || segment === "system volume information") {
        return true;
      }
    }
    const driveMatch = /^[a-z]:(?:\\(.*))?$/u.exec(normalized);
    if (!driveMatch) {
      return false;
    }
    const rel = driveMatch[1] ?? "";
    if (rel.length === 0) {
      return false;
    }
    for (const prefix of WINDOWS_ALWAYS_PROTECTED_RELATIVE_PREFIXES) {
      if (matchesPrefixWithSeparator(rel, prefix, "\\")) {
        return true;
      }
    }
    if (mode === "write") {
      if (rel === "windows") {
        return true;
      }
      for (const prefix of WINDOWS_WRITE_PROTECTED_RELATIVE_PREFIXES) {
        if (matchesPrefixWithSeparator(rel, prefix, "\\")) {
          return true;
        }
      }
    }
    return false;
  }

  const resolved = NodePath.posix.resolve(rawPath);
  const normalized = resolved === "/" ? "/" : resolved.replace(/\/+$/u, "");
  for (const prefix of POSIX_ALWAYS_PROTECTED_PREFIXES) {
    if (matchesPrefixWithSeparator(normalized, prefix, "/")) {
      return true;
    }
  }
  if (mode === "write") {
    for (const prefix of POSIX_WRITE_PROTECTED_PREFIXES) {
      if (matchesPrefixWithSeparator(normalized, prefix, "/")) {
        return true;
      }
    }
  }
  return false;
}

export function validateHostFsEntryName(
  rawName: string | null | undefined,
  label = "名称",
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawName !== "string") {
    return { ok: false, message: `${label}不能为空。` };
  }
  if (rawName.includes("\0") || /[\u0000-\u001f\u007f-\u009f]/u.test(rawName)) {
    return { ok: false, message: `${label}包含非法控制字符。` };
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    return { ok: false, message: `${label}不能包含路径分隔符。` };
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: `${label}不能为空。` };
  }
  if (trimmed === "." || trimmed === "..") {
    return { ok: false, message: `${label}无效。` };
  }
  if (trimmed.endsWith(".")) {
    return { ok: false, message: `${label}不能以点号结尾。` };
  }
  if (/[<>:"|?*]/u.test(trimmed)) {
    return { ok: false, message: `${label}包含不支持的特殊字符。` };
  }
  if (isWindowsReservedDeviceName(trimmed)) {
    return { ok: false, message: `${label}不能使用 Windows 保留设备名称。` };
  }
  if (trimmed.length > MAX_HOST_FS_ENTRY_NAME_LENGTH) {
    return { ok: false, message: `${label}过长（最多 ${MAX_HOST_FS_ENTRY_NAME_LENGTH} 个字符）。` };
  }
  return { ok: true, name: trimmed };
}

export function decodeUtf8PrefixSafely(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let end = bytes.byteLength;
  let continuationCount = 0;
  while (end > 0 && continuationCount < 3 && (bytes[end - 1]! & 0xc0) === 0x80) {
    end -= 1;
    continuationCount += 1;
  }
  if (end > 0) {
    const leadIndex = end - 1;
    const lead = bytes[leadIndex]!;
    let expectedLength = 1;
    if ((lead & 0x80) === 0x00) {
      expectedLength = 1;
    } else if ((lead & 0xe0) === 0xc0) {
      expectedLength = 2;
    } else if ((lead & 0xf0) === 0xe0) {
      expectedLength = 3;
    } else if ((lead & 0xf8) === 0xf0) {
      expectedLength = 4;
    } else {
      expectedLength = 0;
    }
    const available = bytes.byteLength - leadIndex;
    if (expectedLength > 0 && available < expectedLength) {
      return Buffer.from(bytes.buffer, bytes.byteOffset, leadIndex).toString("utf8");
    }
  }
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}

export function truncateUtf8Text(
  text: string,
  maxBytes: number,
): {
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
} {
  const safeMax = Math.max(1, Math.trunc(maxBytes));
  const buffer = Buffer.from(text, "utf8");
  if (buffer.byteLength <= safeMax) {
    return {
      content: text,
      truncated: false,
      sizeBytes: buffer.byteLength,
    };
  }
  return {
    content: decodeUtf8PrefixSafely(buffer.subarray(0, safeMax)),
    truncated: true,
    sizeBytes: buffer.byteLength,
  };
}

export function isKnownBinaryMimeOrExtension(fileName: string, mimeType: string): boolean {
  const ext = NodePath.extname(fileName).toLowerCase();
  if (Object.hasOwn(TEXT_PREVIEW_MIME_BY_EXTENSION, ext)) {
    // Source extensions like .ts/.mts map to video/mp2t in MIME tables; let NUL-byte sniffing decide.
    return false;
  }
  if (KNOWN_BINARY_FILE_EXTENSIONS.has(ext)) {
    return true;
  }
  const normalizedMime = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return (
    (normalizedMime.startsWith("image/") && normalizedMime !== "image/svg+xml") ||
    normalizedMime.startsWith("audio/") ||
    normalizedMime.startsWith("video/") ||
    normalizedMime.startsWith("font/") ||
    KNOWN_BINARY_EXACT_MIME_TYPES.has(normalizedMime)
  );
}

function inferHostFsTextPreviewMimeType(fileName: string): string {
  const ext = NodePath.extname(fileName).toLowerCase();
  if (Object.hasOwn(TEXT_PREVIEW_MIME_BY_EXTENSION, ext)) {
    return TEXT_PREVIEW_MIME_BY_EXTENSION[ext]!;
  }
  return Option.getOrElse(Mime.getType(fileName), () => "text/plain");
}

async function verifyNoSymlinkInPath(
  resolvedPath: string,
  platform: NodeJS.Platform,
): Promise<
  | { readonly ok: true; readonly lstat: NodeFS.Stats; readonly realPath: string }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  let targetStat: NodeFS.Stats;
  try {
    targetStat = await NodeFSP.lstat(resolvedPath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取路径信息。") };
  }
  if (targetStat.isSymbolicLink()) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "不支持访问或操作符号链接路径。" }),
    };
  }

  let cursor = pathMod.dirname(resolvedPath);
  for (let depth = 0; depth < 128; depth += 1) {
    const parent = pathMod.dirname(cursor);
    if (cursor === parent) {
      break;
    }
    try {
      const ancestorStat = await NodeFSP.lstat(cursor);
      if (ancestorStat.isSymbolicLink()) {
        const expectedDarwinAlias =
          platform === "darwin" ? DARWIN_SYSTEM_ROOT_SYMLINKS[cursor] : undefined;
        if (expectedDarwinAlias !== undefined) {
          const aliasReal = await NodeFSP.realpath(cursor).catch(() => "");
          if (aliasReal === expectedDarwinAlias) {
            cursor = parent;
            continue;
          }
        }
        return {
          ok: false,
          error: new HostFsForbiddenError({ message: "路径包含符号链接目录，已拒绝访问。" }),
        };
      }
    } catch (error) {
      const code = readErrnoCode(error);
      if (code === "EACCES" || code === "EPERM") {
        break;
      }
      return { ok: false, error: mapFsError(error, "无法校验路径祖先目录。") };
    }
    cursor = parent;
  }

  let realPath: string;
  try {
    realPath = await NodeFSP.realpath(resolvedPath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法解析目标真实路径。") };
  }

  const realValidated = validateAndResolveHostPath(realPath, platform);
  if (!realValidated.ok) {
    return { ok: false, error: new HostFsForbiddenError({ message: realValidated.message }) };
  }

  return { ok: true, lstat: targetStat, realPath: realValidated.path };
}

async function verifyHostPathAccess(
  path: string,
  platform: NodeJS.Platform,
  mode: "read" | "write",
): ReturnType<typeof verifyNoSymlinkInPath> {
  const forbidden = {
    ok: false as const,
    error: new HostFsForbiddenError({ message: "拒绝访问受保护的系统路径。" }),
  };
  if (isProtectedSystemPath(path, platform, mode)) return forbidden;
  const verified = await verifyNoSymlinkInPath(path, platform);
  if (!verified.ok) return verified;
  return isProtectedSystemPath(verified.realPath, platform, mode) ? forbidden : verified;
}

export async function readBoundedSafeTextFile(input: {
  readonly filePath: string;
  readonly maxBytes: number;
  readonly sniffBytes?: number | undefined;
}): Promise<
  | {
      readonly ok: true;
      readonly binary: false;
      readonly content: string;
      readonly truncated: boolean;
      readonly sizeBytes: number;
    }
  | {
      readonly ok: true;
      readonly binary: true;
      readonly sizeBytes: number;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const safeMax = Math.max(1, Math.min(HOST_FS_TEXT_PREVIEW_MAX_BYTES, Math.trunc(input.maxBytes)));
  const sniffLimit = Math.max(
    safeMax + 1,
    Math.min(HOST_FS_TEXT_PREVIEW_MAX_BYTES + 1, Math.trunc(input.sniffBytes ?? 8_192)),
  );

  let initialStat: NodeFS.Stats;
  try {
    initialStat = await NodeFSP.lstat(input.filePath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取文件信息。") };
  }
  if (initialStat.isSymbolicLink()) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝通过符号链接读取文件。" }),
    };
  }
  if (initialStat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径是文件夹，无法按文本读取。" }),
    };
  }
  if (!initialStat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可读取的普通文件。" }),
    };
  }

  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(input.filePath, OPEN_READ_NOFOLLOW_FLAGS);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法打开目标文件。") };
  }

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "目标路径不是可读取的普通文件。" }),
      };
    }
    const postStat = await NodeFSP.lstat(input.filePath).catch(() => null);
    if (
      postStat === null ||
      postStat.isSymbolicLink() ||
      (postStat.ino !== 0 && openedStat.ino !== 0 && postStat.ino !== openedStat.ino)
    ) {
      return {
        ok: false,
        error: new HostFsForbiddenError({
          message: "文件在读取前发生变化或指向符号链接，已拒绝。",
        }),
      };
    }

    const allocateSize = Math.min(
      sniffLimit,
      openedStat.size > 0 ? Math.max(openedStat.size + 1, 1) : 4_096,
    );
    const buffer = Buffer.allocUnsafe(allocateSize);
    let totalRead = 0;
    while (totalRead < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        totalRead,
        buffer.length - totalRead,
        totalRead,
      );
      if (bytesRead <= 0) {
        break;
      }
      totalRead += bytesRead;
    }

    const readSlice = buffer.subarray(0, totalRead);
    if (readSlice.includes(0)) {
      return {
        ok: true,
        binary: true,
        sizeBytes: Math.max(openedStat.size, totalRead),
      };
    }

    const sizeBytes = Math.max(openedStat.size, totalRead);
    const truncated = sizeBytes > safeMax || totalRead > safeMax;
    const contentSlice = totalRead > safeMax ? readSlice.subarray(0, safeMax) : readSlice;
    const content = truncated
      ? decodeUtf8PrefixSafely(contentSlice)
      : contentSlice.toString("utf8");

    return {
      ok: true,
      binary: false,
      content,
      truncated,
      sizeBytes,
    };
  } catch (error) {
    return { ok: false, error: mapFsError(error, "读取文件内容失败。") };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function previewHostFsTextFile(input: {
  readonly rawPath: string | null | undefined;
  readonly maxBytes?: number | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsTextPreviewResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(input.rawPath, input.platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }
  if (isProtectedSystemPath(validated.path, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }

  const verified = await verifyNoSymlinkInPath(validated.path, input.platform);
  if (!verified.ok) {
    return verified;
  }
  if (isProtectedSystemPath(verified.realPath, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }
  if (verified.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "不能预览文件夹，请选择具体文件。" }),
    };
  }
  if (!verified.lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
    };
  }

  const read = await readBoundedSafeTextFile({
    filePath: verified.realPath,
    maxBytes: input.maxBytes ?? HOST_FS_TEXT_PREVIEW_MAX_BYTES,
  });
  if (!read.ok) {
    return read;
  }
  if (read.binary) {
    return {
      ok: false,
      error: new HostFsBinaryFileError({ message: "该文件为二进制文件，不支持文本预览。" }),
    };
  }

  const fileName = pathMod.basename(validated.path);
  return {
    ok: true,
    data: {
      kind: "text",
      content: read.content,
      truncated: read.truncated,
      sizeBytes: read.sizeBytes,
      mimeType: inferHostFsTextPreviewMimeType(fileName),
    },
  };
}

async function resolvePreviewableHostImageFile(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): Promise<
  | {
      readonly ok: true;
      readonly filePath: string;
      readonly fileName: string;
      readonly sizeBytes: number;
      readonly mimeType: string;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }
  if (isProtectedSystemPath(validated.path, platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }

  const verified = await verifyNoSymlinkInPath(validated.path, platform);
  if (!verified.ok) {
    return verified;
  }
  if (isProtectedSystemPath(verified.realPath, platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }
  if (verified.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "不能预览文件夹，请选择具体图片文件。" }),
    };
  }
  if (!verified.lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
    };
  }

  const fileName = pathMod.basename(validated.path) || "preview";
  const safeRasterMime = getSafeRasterImageMimeType(fileName);
  if (safeRasterMime === null) {
    return {
      ok: false,
      error: new HostFsValidationError({
        message: "仅支持安全光栅图片预览，文本文件请传入 mode=text。",
      }),
    };
  }

  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(verified.realPath, OPEN_READ_NOFOLLOW_FLAGS);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法打开图片文件。") };
  }
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
      };
    }
    return {
      ok: true,
      filePath: verified.realPath,
      fileName,
      sizeBytes: openedStat.size,
      mimeType: safeRasterMime,
    };
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取图片文件信息。") };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function searchHostFsDirectory(input: {
  readonly rawRoot: string | null | undefined;
  readonly query: string | null | undefined;
  readonly recursive?: boolean | undefined;
  readonly limit?: number | undefined;
  readonly maxDepth?: number | undefined;
  readonly maxScannedNodes?: number | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsSearchResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validatedRoot = validateAndResolveHostPath(input.rawRoot, input.platform);
  if (!validatedRoot.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedRoot.message }) };
  }

  const trimmedQuery = typeof input.query === "string" ? input.query.trim() : "";
  if (trimmedQuery.length === 0) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "搜索关键词不能为空。" }),
    };
  }

  if (isProtectedSystemPath(validatedRoot.path, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝搜索受保护的系统敏感目录。" }),
    };
  }

  const verified = await verifyNoSymlinkInPath(validatedRoot.path, input.platform);
  if (!verified.ok) {
    return verified;
  }
  if (isProtectedSystemPath(verified.realPath, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝搜索受保护的系统敏感目录。" }),
    };
  }
  if (!verified.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "搜索根目录不是文件夹。" }),
    };
  }

  try {
    await NodeFSP.access(verified.realPath, NodeFS.constants.R_OK);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "没有权限读取搜索目录。") };
  }

  const recursive = input.recursive !== false;
  const resolvedLimit =
    typeof input.limit === "number" && Number.isFinite(input.limit)
      ? Math.max(1, Math.min(HOST_FS_SEARCH_MAX_LIMIT, Math.trunc(input.limit)))
      : HOST_FS_SEARCH_DEFAULT_LIMIT;
  const resolvedMaxDepth = !recursive
    ? 0
    : typeof input.maxDepth === "number" && Number.isFinite(input.maxDepth)
      ? Math.max(0, Math.min(HOST_FS_SEARCH_DEFAULT_MAX_DEPTH, Math.trunc(input.maxDepth)))
      : HOST_FS_SEARCH_DEFAULT_MAX_DEPTH;
  const resolvedMaxScanned =
    typeof input.maxScannedNodes === "number" && Number.isFinite(input.maxScannedNodes)
      ? Math.max(1, Math.min(HOST_FS_SEARCH_DEFAULT_MAX_SCANNED, Math.trunc(input.maxScannedNodes)))
      : HOST_FS_SEARCH_DEFAULT_MAX_SCANNED;

  const normalizedQuery = trimmedQuery.replace(/\\/gu, "/").toLowerCase();
  const queryMatchesPath = normalizedQuery.includes("/");

  const entries: HostFsSearchEntry[] = [];
  let scannedCount = 0;
  let truncated = false;

  const queue: Array<{
    readonly dirPath: string;
    readonly relativeDir: string;
    readonly depth: number;
  }> = [{ dirPath: validatedRoot.path, relativeDir: "", depth: 0 }];

  outer: for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    let dirents: NodeFS.Dirent[];
    try {
      dirents = await NodeFSP.readdir(current.dirPath, { withFileTypes: true });
    } catch {
      if (current.depth === 0) {
        return {
          ok: false,
          error: new HostFsForbiddenError({ message: "无法读取搜索根目录内容。" }),
        };
      }
      continue;
    }

    const ordered = dirents.toSorted((left, right) => compareStableName(left.name, right.name));
    for (const dirent of ordered) {
      if (dirent.isSymbolicLink()) {
        continue;
      }
      if (HOST_FS_SEARCH_SKIP_DIRS.has(dirent.name.toLowerCase())) {
        continue;
      }
      if (scannedCount >= resolvedMaxScanned) {
        truncated = true;
        break outer;
      }
      scannedCount += 1;

      const childPath = pathMod.join(current.dirPath, dirent.name);
      const relativePath =
        current.relativeDir.length > 0 ? `${current.relativeDir}/${dirent.name}` : dirent.name;

      let isDir = dirent.isDirectory();
      let isFile = dirent.isFile();
      let cachedLstat: NodeFS.Stats | null = null;
      if (!isDir && !isFile) {
        cachedLstat = await NodeFSP.lstat(childPath).catch(() => null);
        if (cachedLstat === null || cachedLstat.isSymbolicLink()) {
          continue;
        }
        isDir = cachedLstat.isDirectory();
        isFile = cachedLstat.isFile();
      }
      if (!isDir && !isFile) {
        continue;
      }

      const hay = queryMatchesPath ? relativePath.toLowerCase() : dirent.name.toLowerCase();
      if (hay.includes(normalizedQuery)) {
        if (entries.length >= resolvedLimit) {
          truncated = true;
          break outer;
        }
        const entryStat = cachedLstat ?? (await NodeFSP.lstat(childPath).catch(() => null));
        if (entryStat !== null && !entryStat.isSymbolicLink()) {
          entries.push({
            name: dirent.name,
            path: childPath,
            kind: isDir ? "directory" : "file",
            size: isDir ? 0 : entryStat.size,
            mtimeMs: Math.trunc(entryStat.mtimeMs),
            isImage: isDir ? false : isSafeRasterImageFileName(dirent.name),
            relativePath,
          });
        }
      }

      if (isDir && recursive) {
        if (current.depth < resolvedMaxDepth) {
          if (!isProtectedSystemPath(childPath, input.platform, "read")) {
            queue.push({
              dirPath: childPath,
              relativeDir: relativePath,
              depth: current.depth + 1,
            });
          }
        } else {
          truncated = true;
        }
      }
    }
  }

  return {
    ok: true,
    data: {
      root: validatedRoot.path,
      query: trimmedQuery,
      recursive,
      entries,
      truncated,
      scannedCount,
    },
  };
}

export async function createHostFsDirectory(input: {
  readonly rawParentPath: string | null | undefined;
  readonly rawName: string | null | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsEntryMutationResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validatedParent = validateAndResolveHostPath(input.rawParentPath, input.platform);
  if (!validatedParent.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedParent.message }) };
  }
  const validatedName = validateHostFsEntryName(input.rawName, "文件夹名称");
  if (!validatedName.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedName.message }) };
  }

  if (isProtectedSystemPath(validatedParent.path, input.platform, "write")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝在受保护的系统目录中新建文件夹。" }),
    };
  }

  const verifiedParent = await verifyNoSymlinkInPath(validatedParent.path, input.platform);
  if (!verifiedParent.ok) {
    return verifiedParent;
  }
  if (isProtectedSystemPath(verifiedParent.realPath, input.platform, "write")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝在受保护的系统目录中新建文件夹。" }),
    };
  }
  if (!verifiedParent.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "父级路径不是文件夹。" }),
    };
  }

  const targetPath = pathMod.join(validatedParent.path, validatedName.name);
  const realTargetPath = pathMod.join(verifiedParent.realPath, validatedName.name);
  if (
    pathMod.dirname(targetPath) !== validatedParent.path ||
    pathMod.dirname(realTargetPath) !== verifiedParent.realPath ||
    !validateAndResolveHostPath(targetPath, input.platform).ok
  ) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标文件夹路径校验失败。" }),
    };
  }
  if (
    isProtectedSystemPath(targetPath, input.platform, "write") ||
    isProtectedSystemPath(realTargetPath, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "目标路径属于受保护的系统目录，已拒绝创建。" }),
    };
  }

  try {
    const entry = await withDirectoryLock(
      verifiedParent.realPath,
      async (): Promise<HostFsEntry> => {
        const existing = await NodeFSP.lstat(realTargetPath).catch(() => null);
        if (existing !== null) {
          throw new HostFsConflictError({ message: "目标文件夹或同名文件已存在。" });
        }
        await NodeFSP.mkdir(realTargetPath, { recursive: false });
        const createdStat = await NodeFSP.lstat(realTargetPath);
        return {
          name: validatedName.name,
          path: targetPath,
          kind: "directory",
          size: 0,
          mtimeMs: Math.trunc(createdStat.mtimeMs),
          isImage: false,
        };
      },
    );
    return { ok: true, data: { entry } };
  } catch (error) {
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "创建文件夹失败。"),
    };
  }
}

export async function renameHostFsEntry(input: {
  readonly rawPath: string | null | undefined;
  readonly rawNewName: string | null | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsEntryMutationResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validatedPath = validateAndResolveHostPath(input.rawPath, input.platform);
  if (!validatedPath.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedPath.message }) };
  }
  const validatedName = validateHostFsEntryName(input.rawNewName, "新名称");
  if (!validatedName.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedName.message }) };
  }

  const parentDir = pathMod.dirname(validatedPath.path);
  if (parentDir === validatedPath.path) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "不能重命名磁盘根目录。" }),
    };
  }
  if (
    isProtectedSystemPath(validatedPath.path, input.platform, "write") ||
    isProtectedSystemPath(parentDir, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝重命名受保护的系统路径。" }),
    };
  }

  const verifiedSource = await verifyNoSymlinkInPath(validatedPath.path, input.platform);
  if (!verifiedSource.ok) {
    return verifiedSource;
  }
  const realParentDir = pathMod.dirname(verifiedSource.realPath);
  if (
    realParentDir === verifiedSource.realPath ||
    isProtectedSystemPath(verifiedSource.realPath, input.platform, "write") ||
    isProtectedSystemPath(realParentDir, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝重命名受保护的系统路径。" }),
    };
  }
  if (!verifiedSource.lstat.isFile() && !verifiedSource.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "仅支持重命名普通文件或文件夹。" }),
    };
  }

  const oldName = pathMod.basename(validatedPath.path);
  if (
    validatedName.name === oldName ||
    validatedName.name.toLowerCase() === oldName.toLowerCase()
  ) {
    return {
      ok: false,
      error: new HostFsConflictError({
        message: "新名称与原名称相同或仅大小写不同，已拒绝重命名。",
      }),
    };
  }

  const targetPath = pathMod.join(parentDir, validatedName.name);
  const realTargetPath = pathMod.join(realParentDir, validatedName.name);
  if (
    pathMod.dirname(targetPath) !== parentDir ||
    pathMod.dirname(realTargetPath) !== realParentDir ||
    !validateAndResolveHostPath(targetPath, input.platform).ok
  ) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "重命名目标路径校验失败。" }),
    };
  }
  if (
    isProtectedSystemPath(targetPath, input.platform, "write") ||
    isProtectedSystemPath(realTargetPath, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "重命名目标属于受保护的系统路径，已拒绝。" }),
    };
  }

  try {
    const entry = await withDirectoryLock(realParentDir, async (): Promise<HostFsEntry> => {
      const currentSource = await NodeFSP.lstat(verifiedSource.realPath);
      if (currentSource.isSymbolicLink()) {
        throw new HostFsForbiddenError({ message: "不支持重命名符号链接。" });
      }
      const existingTarget = await NodeFSP.lstat(realTargetPath).catch(() => null);
      if (existingTarget !== null) {
        throw new HostFsConflictError({ message: "目标名称已存在，无法覆盖。" });
      }
      await NodeFSP.rename(verifiedSource.realPath, realTargetPath);
      const renamedStat = await NodeFSP.lstat(realTargetPath);
      const isDir = renamedStat.isDirectory();
      return {
        name: validatedName.name,
        path: targetPath,
        kind: isDir ? "directory" : "file",
        size: isDir ? 0 : renamedStat.size,
        mtimeMs: Math.trunc(renamedStat.mtimeMs),
        isImage: isDir ? false : isSafeRasterImageFileName(validatedName.name),
      };
    });
    return { ok: true, data: { entry } };
  } catch (error) {
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "重命名失败。"),
    };
  }
}

export const uploadToHostFsDirectory = Effect.fn("HostFs.uploadToDirectory")(function* <E>(input: {
  readonly rawDir: string | null | undefined;
  readonly rawName: string | null | undefined;
  readonly expectedBytes?: number | undefined;
  readonly maxUploadBytes?: number | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly stream: Stream.Stream<Uint8Array, E>;
}) {
  const platform = input.platform ?? (yield* HostProcess.Platform);
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const maxUploadBytes = Math.max(1, Math.trunc(input.maxUploadBytes ?? HOST_FS_MAX_UPLOAD_BYTES));

  const validatedDir = validateAndResolveHostPath(input.rawDir, platform);
  if (!validatedDir.ok) {
    return yield* new HostFsValidationError({ message: validatedDir.message });
  }
  const validatedName = validateAndSanitizeUploadFileName(input.rawName);
  if (!validatedName.ok) {
    return yield* new HostFsValidationError({ message: validatedName.message });
  }

  if (
    typeof input.expectedBytes === "number" &&
    Number.isFinite(input.expectedBytes) &&
    input.expectedBytes > maxUploadBytes
  ) {
    return yield* new HostFsTooLargeError({
      message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxUploadBytes)}）。`,
      maxBytes: maxUploadBytes,
    });
  }

  const checkedDir = yield* Effect.promise(() =>
    verifyHostPathAccess(validatedDir.path, platform, "write"),
  );
  if (!checkedDir.ok) return yield* checkedDir.error;
  const dirPath = checkedDir.realPath;
  const sanitizedName = validatedName.name;
  if (!checkedDir.lstat.isDirectory()) {
    return yield* new HostFsValidationError({ message: "目标路径不是文件夹。" });
  }
  if (isProtectedSystemPath(pathMod.join(dirPath, sanitizedName), platform, "write")) {
    return yield* new HostFsForbiddenError({ message: "拒绝写入受保护的系统路径。" });
  }

  const partName = `.glimmer-upload-${NodeCrypto.randomBytes(8).toString("hex")}.part`;
  const partPath = pathMod.join(dirPath, partName);
  if (pathMod.dirname(partPath) !== dirPath) {
    return yield* new HostFsValidationError({ message: "上传临时文件路径校验失败。" });
  }

  let writtenBytes = 0;
  let promoted = false;

  const mappedInputStream = Stream.mapError(
    input.stream,
    () => new HostFsIoError({ message: "上传连接已中断。", status: 499 }),
  );

  const promotedResult = yield* Effect.acquireUseRelease(
    openPartWriteStream(partPath),
    (writeStream) =>
      Effect.gen(function* () {
        yield* Stream.runForEach(mappedInputStream, (chunk): Effect.Effect<void, HostFsError> => {
          if (chunk.byteLength === 0) {
            return Effect.void;
          }
          const nextTotal = writtenBytes + chunk.byteLength;
          if (nextTotal > maxUploadBytes) {
            return Effect.fail(
              new HostFsTooLargeError({
                message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxUploadBytes)}）。`,
                maxBytes: maxUploadBytes,
              }),
            );
          }
          writtenBytes = nextTotal;
          return writeChunkWithBackpressure(writeStream, chunk);
        });
        yield* finishWriteStream(writeStream);
        const currentDir = yield* Effect.promise(() =>
          verifyHostPathAccess(dirPath, platform, "write"),
        );
        if (!currentDir.ok) return yield* currentDir.error;
        if (
          currentDir.lstat.dev !== checkedDir.lstat.dev ||
          currentDir.lstat.ino !== checkedDir.lstat.ino
        ) {
          return yield* new HostFsForbiddenError({ message: "上传期间目标目录已变更。" });
        }
        const result = yield* Effect.tryPromise({
          try: () =>
            promotePartFileWithoutOverwrite({
              dirPath,
              partPath,
              sanitizedName,
              platform,
            }),
          catch: (error) =>
            isHostFsError(error) ? error : mapFsError(error, "保存上传文件失败。"),
        });
        promoted = true;
        return result;
      }),
    (writeStream) =>
      Effect.promise(async () => {
        if (!promoted) {
          await closeWriteStreamSafely(writeStream);
          await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
        }
      }),
  );

  const finalStat = yield* Effect.promise(() =>
    NodeFSP.stat(promotedResult.finalPath).catch(() => null),
  );
  const nowMs = yield* Clock.currentTimeMillis;
  const entry: HostFsEntry = {
    name: promotedResult.finalName,
    path: promotedResult.finalPath,
    kind: "file",
    size: finalStat?.size ?? writtenBytes,
    mtimeMs: finalStat ? Math.trunc(finalStat.mtimeMs) : nowMs,
    isImage: isSafeRasterImageFileName(promotedResult.finalName),
  };

  return {
    entry,
    ...(promotedResult.renamedFrom !== undefined
      ? { renamedFrom: promotedResult.renamedFrom }
      : {}),
  };
});

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function emptyNoStore(status: number) {
  return HttpServerResponse.empty({
    status,
    headers: { "cache-control": "no-store" },
  });
}

function extractSearchParams(request: HttpServerRequest.HttpServerRequest): URLSearchParams {
  const parsed = requestUrl(request);
  if (Option.isSome(parsed)) {
    return parsed.value.searchParams;
  }
  const queryIndex = request.url.indexOf("?");
  return new URLSearchParams(queryIndex === -1 ? "" : request.url.slice(queryIndex + 1));
}

function parseOptionalNonNegativeInt(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !/^\d+$/u.test(trimmed)) {
    return undefined;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问电脑文件。",
        message: "Authentication required.",
      },
      401,
    ),
  );

const forbiddenScopeResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "forbidden",
        error: "当前会话缺少访问或写入电脑文件的权限。",
        message: "Insufficient permission scope.",
      },
      403,
    ),
  );

const internalErrorResponse = () =>
  jsonNoStore(
    {
      ok: false,
      errorCode: "internal_error",
      error: "处理电脑文件请求失败，请稍后重试。",
      message: "Host filesystem request failed.",
    },
    500,
  );

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  return raw as Record<string, unknown>;
}

const readJsonRecordBody = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
) {
  const declaredLength = parseOptionalNonNegativeInt(request.headers["content-length"]);
  if (declaredLength !== undefined && declaredLength > MAX_HOST_FS_JSON_BODY_BYTES) {
    return {
      ok: false as const,
      error: new HostFsValidationError({ message: "请求体过大。" }),
    };
  }
  const rawTextResult = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      ByteSize.bytes(MAX_HOST_FS_JSON_BODY_BYTES),
    ),
    Effect.result,
  );
  if (rawTextResult._tag === "Failure") {
    return {
      ok: false as const,
      error: new HostFsValidationError({ message: "请求体读取失败或超过长度限制。" }),
    };
  }
  const parsed = Option.getOrNull(decodeUnknownJson(rawTextResult.success.trim()));
  const body = parseJsonRecord(parsed);
  if (body === null) {
    return {
      ok: false as const,
      error: new HostFsValidationError({ message: "请求参数必须是有效的 JSON 对象。" }),
    };
  }
  return { ok: true as const, body };
});

export function hostFsErrorToResponse(error: HostFsError, isHead = false) {
  switch (error._tag) {
    case "HostFsValidationError":
      return isHead
        ? emptyNoStore(400)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "invalid_request",
              error: error.message,
              message: error.message,
            },
            400,
          );
    case "HostFsBinaryFileError":
      return isHead
        ? emptyNoStore(400)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "binary_file",
              error: error.message,
              message: error.message,
            },
            400,
          );
    case "HostFsConflictError":
      return isHead
        ? emptyNoStore(409)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "already_exists",
              error: error.message,
              message: error.message,
            },
            409,
          );
    case "HostFsForbiddenError":
      return isHead
        ? emptyNoStore(403)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "forbidden",
              error: error.message,
              message: error.message,
            },
            403,
          );
    case "HostFsNotFoundError":
      return isHead
        ? emptyNoStore(404)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "not_found",
              error: error.message,
              message: error.message,
            },
            404,
          );
    case "HostFsTooLargeError":
      return isHead
        ? emptyNoStore(413)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "file_too_large",
              error: error.message,
              message: error.message,
              maxBytes: error.maxBytes,
            },
            413,
          );
    case "HostFsIoError":
      return isHead
        ? emptyNoStore(error.status)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "io_error",
              error: error.message,
              message: error.message,
            },
            error.status,
          );
  }
}

export function makeHostFsRoutes(options: HostFsRuntimeOptions = {}) {
  const maxUploadBytes = options.maxUploadBytes ?? HOST_FS_MAX_UPLOAD_BYTES;
  const listDirectory = makeHostFsDirectoryLister();

  const rootsRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/roots`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const result = yield* Effect.promise(() => detectHostFsRoots({ ...options, platform }));
      return jsonNoStore({
        ok: true,
        roots: result.roots,
        defaultPath: result.defaultPath,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const listRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/list`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const rawPath = searchParams.get("path");
      const query = searchParams.get("q");
      const sort = searchParams.get("sort");
      const limit = parseOptionalNonNegativeInt(searchParams.get("limit"));
      const offset = parseOptionalNonNegativeInt(searchParams.get("offset"));
      const cursor = searchParams.get("cursor");

      const result = yield* Effect.promise(() =>
        listDirectory({
          rawPath,
          query,
          sort,
          limit,
          offset,
          cursor,
          maxStatEntries: options.maxStatEntries,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        ...result.data,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  // Effect HttpRouter dispatches HEAD requests to the matching GET route automatically.
  const downloadRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/download`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const isHead = request.method === "HEAD";
      return yield* Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const platform = options.platform ?? (yield* HostProcess.Platform);
        const searchParams = extractSearchParams(request);
        const rawPath = searchParams.get("path");
        const wantsInline = searchParams.get("inline") === "1";

        const resolved = yield* Effect.acquireRelease(
          Effect.promise(() => resolveDownloadableHostFile(rawPath, platform)),
          (opened) =>
            opened.ok
              ? Effect.promise(() => opened.handle.close().catch(() => undefined))
              : Effect.void,
        );
        if (!resolved.ok) {
          return hostFsErrorToResponse(resolved.error, isHead);
        }

        const safeRasterMime = getSafeRasterImageMimeType(resolved.fileName);
        const canInlinePreview = wantsInline && safeRasterMime !== null;
        const inferredMime =
          safeRasterMime ??
          Option.getOrElse(Mime.getType(resolved.fileName), () => "application/octet-stream");

        const headers: Record<string, string> = {
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          // no-transform keeps compression middleware from altering Content-Length or Range offsets.
          "Cache-Control": "private, no-store, no-transform",
          "Content-Type": canInlinePreview ? safeRasterMime : safeDownloadMimeType(inferredMime),
          "Content-Disposition": canInlinePreview
            ? downloadContentDisposition(resolved.fileName).replace(/^attachment/u, "inline")
            : downloadContentDisposition(resolved.fileName),
        };

        if (isHead) {
          headers["Content-Length"] = String(resolved.sizeBytes);
          return HttpServerResponse.empty({ status: 200, headers });
        }

        const rangeHeader = request.headers.range;
        const ifRangeHeader = request.headers["if-range"];
        let status = 200;
        let start = 0;
        let length = resolved.sizeBytes;

        if (rangeHeader !== undefined && ifRangeHeader === undefined) {
          const parsedRange = parseByteRange(rangeHeader, resolved.sizeBytes);
          if (parsedRange?._tag === "Unsatisfiable") {
            return HttpServerResponse.empty({
              status: 416,
              headers: {
                ...headers,
                "Content-Range": `bytes */${resolved.sizeBytes}`,
              },
            });
          }
          if (parsedRange?._tag === "Range") {
            status = 206;
            start = parsedRange.start;
            length = parsedRange.length;
            headers["Content-Range"] = parsedRange.contentRange;
          }
        }

        headers["Content-Length"] = String(length);
        if (length === 0) {
          return HttpServerResponse.empty({ status, headers });
        }

        const end = start + length - 1;
        const bodyStream = createHostFileReadStream(resolved.handle, start, end);
        return HttpServerResponse.stream(bodyStream, { status, headers });
      }).pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: () =>
            isHead ? Effect.succeed(emptyNoStore(401)) : unauthorizedResponse(),
          EnvironmentScopeRequiredError: () =>
            isHead ? Effect.succeed(emptyNoStore(403)) : forbiddenScopeResponse(),
        }),
        Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
      );
    }),
  );

  const uploadRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/upload`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const rawDir = searchParams.get("dir");
      const rawName = searchParams.get("name");
      const expectedBytes = parseOptionalNonNegativeInt(request.headers["content-length"]);

      const saved = yield* uploadToHostFsDirectory({
        rawDir,
        rawName,
        expectedBytes,
        maxUploadBytes,
        platform,
        stream: request.stream,
      });

      return jsonNoStore(
        {
          ok: true,
          entry: saved.entry,
          ...(saved.renamedFrom !== undefined ? { renamedFrom: saved.renamedFrom } : {}),
        },
        201,
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
        HostFsValidationError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsBinaryFileError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsConflictError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsForbiddenError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsNotFoundError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsTooLargeError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsIoError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const previewRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/preview`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const isHead = request.method === "HEAD";
      return yield* Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const platform = options.platform ?? (yield* HostProcess.Platform);
        const searchParams = extractSearchParams(request);
        const rawPath = searchParams.get("path");
        const mode = searchParams.get("mode")?.trim().toLowerCase() ?? "";

        if (mode === "text") {
          const result = yield* Effect.promise(() =>
            previewHostFsTextFile({
              rawPath,
              platform,
            }),
          );
          if (!result.ok) {
            return hostFsErrorToResponse(result.error, isHead);
          }
          if (isHead) {
            return emptyNoStore(200);
          }
          return jsonNoStore({
            ok: true,
            ...result.data,
          });
        }

        const resolved = yield* Effect.promise(() =>
          resolvePreviewableHostImageFile(rawPath, platform),
        );
        if (!resolved.ok) {
          return hostFsErrorToResponse(resolved.error, isHead);
        }

        const headers: Record<string, string> = {
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cache-Control": "private, no-store, no-transform",
          "Content-Type": resolved.mimeType,
          "Content-Disposition": downloadContentDisposition(resolved.fileName).replace(
            /^attachment/u,
            "inline",
          ),
          "Content-Length": String(resolved.sizeBytes),
        };
        if (isHead || resolved.sizeBytes === 0) {
          return HttpServerResponse.empty({ status: 200, headers });
        }
        const bodyStream = createHostFileReadStream(resolved.filePath, 0, resolved.sizeBytes - 1);
        return HttpServerResponse.stream(bodyStream, { status: 200, headers });
      }).pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: () =>
            isHead ? Effect.succeed(emptyNoStore(401)) : unauthorizedResponse(),
          EnvironmentScopeRequiredError: () =>
            isHead ? Effect.succeed(emptyNoStore(403)) : forbiddenScopeResponse(),
        }),
        Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
      );
    }),
  );

  const searchRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/search`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const rawRoot = searchParams.get("root") ?? searchParams.get("path");
      const query = searchParams.get("q");
      const rawRecursive = searchParams.get("recursive");
      const recursive =
        rawRecursive === null
          ? true
          : rawRecursive.trim() !== "0" && rawRecursive.trim().toLowerCase() !== "false";
      const limit = parseOptionalNonNegativeInt(searchParams.get("limit"));
      const maxDepth =
        parseOptionalNonNegativeInt(searchParams.get("maxDepth")) ?? options.searchMaxDepth;

      const result = yield* Effect.promise(() =>
        searchHostFsDirectory({
          rawRoot,
          query,
          recursive,
          limit,
          maxDepth,
          maxScannedNodes: options.searchMaxScannedNodes,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        ...result.data,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const mkdirRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/mkdir`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedBody = yield* readJsonRecordBody(request);
      if (!parsedBody.ok) {
        return hostFsErrorToResponse(parsedBody.error);
      }
      const rawParentPath =
        typeof parsedBody.body.parentPath === "string" ? parsedBody.body.parentPath : null;
      const rawName = typeof parsedBody.body.name === "string" ? parsedBody.body.name : null;

      const result = yield* Effect.promise(() =>
        createHostFsDirectory({
          rawParentPath,
          rawName,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore(
        {
          ok: true,
          entry: result.data.entry,
        },
        201,
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const renameRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/rename`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedBody = yield* readJsonRecordBody(request);
      if (!parsedBody.ok) {
        return hostFsErrorToResponse(parsedBody.error);
      }
      const rawPath = typeof parsedBody.body.path === "string" ? parsedBody.body.path : null;
      const rawNewName =
        typeof parsedBody.body.newName === "string" ? parsedBody.body.newName : null;

      const result = yield* Effect.promise(() =>
        renameHostFsEntry({
          rawPath,
          rawNewName,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        entry: result.data.entry,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(
    rootsRoute,
    listRoute,
    downloadRoute,
    uploadRoute,
    previewRoute,
    searchRoute,
    mkdirRoute,
    renameRoute,
  );
}
