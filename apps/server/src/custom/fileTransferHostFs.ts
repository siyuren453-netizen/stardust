// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeStream from "@effect/platform-node/NodeStream";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Mime from "effect/http/Mime";

import { authenticateRawRouteWithScope, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";

export const HOST_FS_BASE_PATH = "/api/custom/file-transfer/host-fs";
const HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;

const MAX_UPLOAD_FILENAME_LENGTH = 200;
const MAX_COLLISION_ATTEMPTS = 9_999;
const STAT_BATCH_CONCURRENCY = 32;
export const DEFAULT_HOST_FS_LIST_LIMIT = 500;
const MAX_HOST_FS_LIST_LIMIT = 2_000;
const DEFAULT_HOST_FS_STAT_CAP = 2_000;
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
}

export interface HostFsUploadResult {
  readonly entry: HostFsEntry;
  readonly renamedFrom?: string | undefined;
}

export interface HostFsRuntimeOptions {
  readonly platform?: NodeJS.Platform | undefined;
  readonly homeDir?: string | undefined;
  readonly maxUploadBytes?: number | undefined;
  readonly maxStatEntries?: number | undefined;
  readonly probeWindowsDrives?: (() => Promise<readonly HostFsRoot[]>) | undefined;
  readonly probePosixMounts?: (() => Promise<readonly HostFsRoot[]>) | undefined;
}

export class HostFsValidationError extends Schema.TaggedError<HostFsValidationError>()(
  "HostFsValidationError",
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

export async function listHostFsDirectory(input: {
  readonly rawPath: string | null | undefined;
  readonly query?: string | null | undefined;
  readonly sort?: string | null | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
  readonly cursor?: string | null | undefined;
  readonly maxStatEntries?: number | undefined;
  readonly statImpl?: ((targetPath: string) => Promise<NodeFS.Stats>) | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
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

  let dirents: NodeFS.Dirent[];
  try {
    dirents = await NodeFSP.readdir(resolvedPath, { withFileTypes: true });
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取该文件夹内容。") };
  }

  const normalizedQuery = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
  const matchingDirents =
    normalizedQuery.length > 0
      ? dirents.filter((dirent) => dirent.name.toLowerCase().includes(normalizedQuery))
      : dirents;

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
    if (
      (parsedCursor.mode === "mtime" || parsedCursor.mode === "name") &&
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

  let hasOtherDirents = false;
  for (const dirent of matchingDirents) {
    if (!dirent.isDirectory() && !dirent.isFile()) {
      hasOtherDirents = true;
      break;
    }
  }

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
      },
    };
  }

  const statted = await statDirentsBatch(matchingDirents, resolvedPath, pathMod, statImpl);
  const sortedEntries = sortHostFsEntries(statted.entries, sort);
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
      skippedCount: statted.skippedCount,
      truncated: hasMore,
      limit: resolvedLimit,
      offset: parsedCursor !== null ? startIndex : resolvedOffset,
      hasMore,
      nextCursor,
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
  filePath: string,
  start: number,
  end: number,
): Stream.Stream<Uint8Array, unknown> {
  return NodeStream.fromReadable<Uint8Array>({
    evaluate: () =>
      NodeFS.createReadStream(filePath, {
        start,
        end,
        autoClose: true,
        highWaterMark: 256 * 1024,
      }),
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
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }

  const filePath = validated.path;
  let stat: NodeFS.Stats;
  try {
    stat = await NodeFSP.stat(filePath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取文件信息。") };
  }

  if (stat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "不能直接下载文件夹，请选择具体文件。" }),
    };
  }
  if (!stat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可下载的普通文件。" }),
    };
  }

  // Verify the file can actually be opened for reading before emitting response headers.
  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(filePath, NodeFS.constants.O_RDONLY);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取目标文件。") };
  }

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "目标路径不是可下载的普通文件。" }),
      };
    }
    return {
      ok: true,
      filePath,
      fileName: pathMod.basename(filePath) || "download",
      sizeBytes: openedStat.size,
    };
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取文件信息。") };
  } finally {
    await handle.close().catch(() => undefined);
  }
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
const isHostFsForbiddenError = Schema.is(HostFsForbiddenError);
const isHostFsNotFoundError = Schema.is(HostFsNotFoundError);
const isHostFsTooLargeError = Schema.is(HostFsTooLargeError);
const isHostFsIoError = Schema.is(HostFsIoError);

const isHostFsError = (error: unknown): error is HostFsError =>
  isHostFsValidationError(error) ||
  isHostFsForbiddenError(error) ||
  isHostFsNotFoundError(error) ||
  isHostFsTooLargeError(error) ||
  isHostFsIoError(error);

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

  const dirPath = validatedDir.path;
  const sanitizedName = validatedName.name;

  const dirStat = yield* Effect.tryPromise({
    try: () => NodeFSP.stat(dirPath),
    catch: (error) => mapFsError(error, "无法访问目标目录。"),
  });
  if (!dirStat.isDirectory()) {
    return yield* new HostFsValidationError({ message: "目标路径不是文件夹。" });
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

function hostFsErrorToResponse(error: HostFsError, isHead = false) {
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
        listHostFsDirectory({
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

        const resolved = yield* Effect.promise(() =>
          resolveDownloadableHostFile(rawPath, platform),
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
        const bodyStream = createHostFileReadStream(resolved.filePath, start, end);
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
        HostFsForbiddenError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsNotFoundError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsTooLargeError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
        HostFsIoError: (error) => Effect.succeed(hostFsErrorToResponse(error)),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(rootsRoute, listRoute, downloadRoute, uploadRoute);
}
