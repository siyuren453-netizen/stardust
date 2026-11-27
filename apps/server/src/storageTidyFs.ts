// @effect-diagnostics nodeBuiltinImport:off extendsNativeError:off - bounded host filesystem work behind fixed guards; the client never supplies paths.
// Guards shared by every removal in 存储与清理: the target is not a link, stays on one volume,
// belongs to the current user, fits a node and time budget, and has not changed since the scan.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { IN_USE_WINDOW_MS, isRescueAsset } from "./storageTidyModel.ts";

/** A guard refusal. `code` is a stable id the page translates; `message` stays for logs. */
export class TidyGuardError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}
export class MoveSourceCleanupError extends TidyGuardError {
  readonly destination: string;
  readonly causeError: unknown;
  constructor(destination: string, cause: unknown) {
    super(
      "move-source-cleanup-failed",
      `Copied to ${destination}, but removing source failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.destination = destination;
    this.causeError = cause;
  }
}

export const guardCode = (error: unknown): string =>
  error instanceof TidyGuardError
    ? error.code
    : error instanceof Error
      ? `error:${error.message.slice(0, 160)}`
      : "error";

const isWindowsDrivePath = (value: string): boolean => /^[A-Za-z]:(?:[\\/]|$)/.test(value);

export function normalizePathForCompare(value: string): string {
  if (isWindowsDrivePath(value)) {
    const normalized = NodePath.win32.normalize(value);
    if (/^[A-Za-z]:\\?$/.test(normalized)) {
      return `${normalized.slice(0, 2).toLowerCase()}\\`;
    }
    return normalized.replace(/\\+$/, "").toLowerCase();
  }
  return NodePath.normalize(value);
}

export const isInside = (child: string, parent: string) => {
  if (isWindowsDrivePath(child) || isWindowsDrivePath(parent)) {
    if (!isWindowsDrivePath(child) || !isWindowsDrivePath(parent)) return false;
    const relative = NodePath.win32.relative(
      normalizePathForCompare(parent),
      normalizePathForCompare(child),
    );
    return (
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith("..\\") &&
      !NodePath.win32.isAbsolute(relative)
    );
  }
  const relative = NodePath.relative(parent, child);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(".." + NodePath.sep) &&
    !NodePath.isAbsolute(relative)
  );
};

const POSIX_PROTECTED_DIRECTORIES = [
  "/System",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/private/etc",
  "/Library",
  "/Applications",
] as const;

const WINDOWS_PROTECTED_SUBTREES = [
  "windows",
  "program files",
  "program files (x86)",
  "programdata",
  "$recycle.bin",
  "system volume information",
  "recovery",
  "perflogs",
] as const;

/** Blocks OS-critical roots on both macOS and Windows (case-insensitive for Windows paths). */
export function isProtectedSystemPath(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (trimmed === "") return true;
  if (isWindowsDrivePath(trimmed)) {
    const normalized = normalizePathForCompare(trimmed);
    if (/^[a-z]:\\$/.test(normalized)) return true;
    const tail = normalized.slice(3);
    if (tail === "users") return true;
    return WINDOWS_PROTECTED_SUBTREES.some(
      (prefix) => tail === prefix || tail.startsWith(`${prefix}\\`),
    );
  }
  if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(trimmed)) return true;
  const normalizedPosix = NodePath.posix.normalize(trimmed);
  if (normalizedPosix === "/") return true;
  return POSIX_PROTECTED_DIRECTORIES.some(
    (root) => normalizedPosix === root || isInside(normalizedPosix, root),
  );
}

export function allocatedBytesForStat(st: {
  readonly size: number;
  readonly blocks?: number;
}): number {
  if (typeof st.blocks === "number" && st.blocks > 0) return st.blocks * 512;
  return st.size > 0 ? Math.ceil(st.size / 512) * 512 : 0;
}

export const windowsTrashRoot = (stateDir: string): string =>
  NodePath.join(stateDir, "storage-tidy", "trash");

export const WINDOWS_LOCAL_TRASH = ".t3-storage-tidy-trash";
export const windowsLocalTrashRoot = (path: string): string =>
  NodePath.join(NodePath.dirname(path), WINDOWS_LOCAL_TRASH);

export async function isCanonicalDirectory(path: string, dev?: number): Promise<boolean> {
  if (!NodePath.isAbsolute(path)) return false;
  try {
    const st = await NodeFSP.lstat(path);
    return (
      st.isDirectory() &&
      !st.isSymbolicLink() &&
      (dev === undefined || st.dev === dev) &&
      normalizePathForCompare(await NodeFSP.realpath(path)) === normalizePathForCompare(path)
    );
  } catch {
    return false;
  }
}

async function ensureTrashDirectory(parent: string, names: string[], dev: number) {
  if (!(await isCanonicalDirectory(parent, dev))) return null;
  for (const name of names) {
    parent = NodePath.join(parent, name);
    await NodeFSP.mkdir(parent, { mode: 0o700 }).catch(() => undefined);
    if (!(await isCanonicalDirectory(parent, dev))) return null;
  }
  return parent;
}

export type Measure = {
  bytes: number;
  files: number;
  latest: number;
  dev: number;
  assets: number;
  assetBytes: number;
};

export type MeasureOptions = {
  readonly deadline: number;
  readonly maxNodes: number;
  readonly uid: number | null;
  readonly now: () => number;
  /** Also count the visual assets "先抢救" would copy. */
  readonly tallyAssets?: boolean;
};

/**
 * Walks a tree without following links. A symlink at the root is refused; links inside are never
 * followed and are removed as links. Files with other hard links are not counted: deleting one name
 * frees nothing. Any other node on a different volume, owned by someone else, or special aborts.
 */
export async function measureTree(root: string, options: MeasureOptions): Promise<Measure> {
  const rootStat = await NodeFSP.lstat(root);
  if (
    rootStat.isSymbolicLink() ||
    normalizePathForCompare(await NodeFSP.realpath(root)) !== normalizePathForCompare(root)
  )
    throw new TidyGuardError("path-link");
  if (options.uid !== null && rootStat.uid !== options.uid) throw new TidyGuardError("not-owned");
  const measure: Measure = {
    bytes: 0,
    files: 0,
    latest: rootStat.mtimeMs,
    dev: rootStat.dev,
    assets: 0,
    assetBytes: 0,
  };
  let nodes = 0;
  const pending: Array<{ path: string; relative: string; stat: typeof rootStat }> = [
    { path: root, relative: "", stat: rootStat },
  ];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (options.now() > options.deadline || ++nodes > options.maxNodes)
      throw new TidyGuardError("scan-budget");
    const st = current.stat;
    if (st.isSymbolicLink()) continue;
    if (st.dev !== rootStat.dev) throw new TidyGuardError("cross-volume");
    if (!st.isFile() && !st.isDirectory()) throw new TidyGuardError("special-file");
    if (options.uid !== null && st.uid !== options.uid) throw new TidyGuardError("not-owned");
    measure.latest = Math.max(measure.latest, st.mtimeMs);
    if (st.isFile()) {
      measure.files++;
      if (st.nlink === 1) measure.bytes += allocatedBytesForStat(st);
      if (options.tallyAssets && isRescueAsset(current.relative)) {
        measure.assets++;
        measure.assetBytes += st.size;
      }
      continue;
    }
    measure.bytes += allocatedBytesForStat(st);
    const names = await NodeFSP.readdir(current.path);
    if (names.some((name) => name.toLowerCase() === WINDOWS_LOCAL_TRASH))
      throw new TidyGuardError("outside-allowed-roots");
    if (names.length + nodes > options.maxNodes) throw new TidyGuardError("scan-budget");
    for (let start = 0; start < names.length; start += 256) {
      const chunk = names.slice(start, start + 256);
      const stats = await Promise.all(
        chunk.map((name) => NodeFSP.lstat(NodePath.join(current.path, name))),
      );
      for (const [index, name] of chunk.entries()) {
        pending.push({
          path: NodePath.join(current.path, name),
          relative: current.relative === "" ? name : NodePath.join(current.relative, name),
          stat: stats[index]!,
        });
      }
    }
  }
  return measure;
}

/** Re-checks one path right before it is touched. */
export async function verifyForRemoval(
  path: string,
  stamp: { readonly latest: number; readonly dev: number },
  allowedRoots: ReadonlyArray<string>,
  options: MeasureOptions,
): Promise<Measure> {
  if (
    !NodePath.isAbsolute(path) ||
    normalizePathForCompare(NodePath.normalize(path)) !== normalizePathForCompare(path)
  )
    throw new TidyGuardError("path-invalid");
  if (isProtectedSystemPath(path) || !allowedRoots.some((root) => isInside(path, root)))
    throw new TidyGuardError("outside-allowed-roots");
  if (path.split(/[\\/]/).some((name) => name.toLowerCase() === WINDOWS_LOCAL_TRASH))
    throw new TidyGuardError("outside-allowed-roots");
  const measure = await measureTree(path, options);
  if (measure.dev !== stamp.dev) throw new TidyGuardError("cross-volume");
  if (measure.latest > stamp.latest) throw new TidyGuardError("changed-since-scan");
  if (options.now() - measure.latest < IN_USE_WINDOW_MS) throw new TidyGuardError("in-use");
  return measure;
}

/**
 * Trash folder for `path`: on macOS `~/.Trash` or `<mount>/.Trashes/<uid>`; on Windows a managed
 * app-controlled staging folder so moves stay undoable without silently deleting user files.
 */
export async function trashDirectoryFor(
  path: string,
  home: string,
  uid: number | null,
  options?: {
    readonly platform?: NodeJS.Platform;
    readonly stateDir?: string;
    readonly dev?: number;
  },
): Promise<string> {
  if (options?.platform === "win32") {
    const dev = options.dev ?? (await NodeFSP.lstat(path)).dev;
    const central = options.stateDir
      ? await ensureTrashDirectory(options.stateDir, ["storage-tidy", "trash"], dev)
      : null;
    if (central && !isInside(central, path)) return central;
    const local = await ensureTrashDirectory(NodePath.dirname(path), [WINDOWS_LOCAL_TRASH], dev);
    if (!local) throw new TidyGuardError("trash-unavailable");
    return local;
  }
  const target = await NodeFSP.lstat(path);
  const usable = async (directory: string) => {
    try {
      const st = await NodeFSP.lstat(directory);
      return (
        st.isDirectory() &&
        !st.isSymbolicLink() &&
        st.dev === target.dev &&
        (uid === null || st.uid === uid)
      );
    } catch {
      return false;
    }
  };
  const homeTrash = NodePath.join(home, ".Trash");
  if (await usable(homeTrash)) return homeTrash;
  let mount = NodePath.dirname(path);
  for (;;) {
    const parent = NodePath.dirname(mount);
    if (parent === mount || (await NodeFSP.lstat(parent)).dev !== target.dev) break;
    mount = parent;
  }
  const trashes = NodePath.join(mount, ".Trashes");
  const candidate = NodePath.join(trashes, String(uid ?? 0));
  if (!(await usable(candidate))) {
    // Finder creates this lazily; make it only where the volume already keeps a .Trashes folder.
    const hasTrashes = await NodeFSP.lstat(trashes).then(
      (st) => st.isDirectory() && !st.isSymbolicLink(),
      () => false,
    );
    if (hasTrashes) await NodeFSP.mkdir(candidate, { mode: 0o700 }).catch(() => undefined);
  }
  if (!(await usable(candidate))) throw new TidyGuardError("trash-unavailable");
  return candidate;
}

async function copyTreeWithoutSymlinks(source: string, destination: string): Promise<void> {
  const st = await NodeFSP.lstat(source);
  if (st.isSymbolicLink()) throw new TidyGuardError("path-link");
  if (st.isFile()) {
    await NodeFSP.copyFile(source, destination);
    return;
  }
  if (!st.isDirectory()) throw new TidyGuardError("special-file");
  await NodeFSP.mkdir(destination, { recursive: true });
  for (const name of await NodeFSP.readdir(source)) {
    await copyTreeWithoutSymlinks(NodePath.join(source, name), NodePath.join(destination, name));
  }
}

/** Moves a file or folder atomically on the same volume, or safely via staged copy across volumes. */
export async function movePathSafely(source: string, destination: string): Promise<void> {
  try {
    await NodeFSP.rename(source, destination);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== "EXDEV") throw error;
  }
  const staging = `${destination}.moving-${NodeCrypto.randomBytes(4).toString("hex")}`;
  try {
    await copyTreeWithoutSymlinks(source, staging);
    await NodeFSP.rename(staging, destination);
  } catch (error) {
    await NodeFSP.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  try {
    await NodeFSP.rm(source, { recursive: true });
  } catch (error) {
    throw new MoveSourceCleanupError(destination, error);
  }
}

export type GitResult = { readonly code: number; readonly stdout: string };
export type GitRunner = (
  cwd: string,
  args: ReadonlyArray<string>,
  timeoutMs?: number,
) => Promise<GitResult | null>;

/** Read-only git with a timeout. Null means git could not run or timed out. */
export const runGit: GitRunner = (cwd, args, timeoutMs = 20_000) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      [...args],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
        encoding: "buffer",
        windowsHide: true,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (error, stdout) => {
        if (error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed)
          return resolve(null);
        const code = error ? Number((error as { code?: unknown }).code) : 0;
        if (error && !Number.isFinite(code)) return resolve(null);
        resolve({ code, stdout: Buffer.from(stdout).toString("utf8") });
      },
    );
  });

export type TarRunner = (
  args: ReadonlyArray<string>,
  options?: { readonly cwd?: string },
) => Promise<GitResult>;

/** Platform-aware tar runner; arguments are built by this app, never taken from the client. */
export function createRunTar(platform: NodeJS.Platform, env?: NodeJS.ProcessEnv): TarRunner {
  const binary =
    platform === "win32"
      ? env?.SystemRoot
        ? NodePath.win32.join(env.SystemRoot, "System32", "tar.exe")
        : "tar.exe"
      : "/usr/bin/tar";
  return (args, options) =>
    new Promise((resolve, reject) => {
      NodeChildProcess.execFile(
        binary,
        [...args],
        {
          ...(options?.cwd ? { cwd: options.cwd } : {}),
          timeout: 20 * 60_000,
          maxBuffer: 256 * 1024 * 1024,
          windowsHide: true,
        },
        (error, stdout) => {
          if (error && typeof (error as { code?: unknown }).code !== "number") reject(error);
          else resolve({ code: error ? Number((error as { code: number }).code) : 0, stdout });
        },
      );
    });
}

export const runTar: TarRunner = createRunTar(NodePath.sep === "\\" ? "win32" : "darwin");

/** Dirty file count for a work tree; null when git cannot tell (treated as dirty by callers). */
export async function gitDirtyCount(git: GitRunner, directory: string): Promise<number | null> {
  const result = await git(directory, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (!result || result.code !== 0) return null;
  return result.stdout.split("\0").filter((entry) => entry.length > 0).length;
}
