// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import {
  HostFsValidationError,
  HostFsForbiddenError,
  type HostFsError,
  mapFsError,
  validateAndResolveHostPath,
  isProtectedSystemPath,
  verifyNoSymlinkInPath,
} from "./fileTransferHostFsSecurity.ts";
import { isSafeRasterImageFileName } from "./fileTransferHostFsPreview.ts";

const HOST_FS_SEARCH_DEFAULT_LIMIT = 100;
const HOST_FS_SEARCH_MAX_LIMIT = 200;
const HOST_FS_SEARCH_DEFAULT_MAX_DEPTH = 6;
const HOST_FS_SEARCH_DEFAULT_MAX_SCANNED = 2_000;

const HOST_FS_SEARCH_SKIP_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git"]);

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
