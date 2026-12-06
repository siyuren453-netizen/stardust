// @effect-diagnostics nodeBuiltinImport:off - bounded host filesystem archive/restore helpers behind fixed guards.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isInside, isProtectedSystemPath, normalizePathForCompare } from "../storageTidyFs.ts";

const MAX_PROFILES_PER_ROOT = 64;
export const MAX_CANDIDATES_PER_BUCKET = 500;
const MAX_TREE_NODES = 100_000;
const MAX_HASH_SAMPLE_FILES = 5;
const MAX_HASH_SAMPLE_BYTES = 64 * 1024;

const PROTECTED_CORE_FILENAMES = new Set([
  "statev2.sqlite",
  "statev2.sqlite-wal",
  "statev2.sqlite-shm",
  "state.sqlite",
  "state.sqlite-wal",
  "state.sqlite-shm",
  "secrets",
  "settings.json",
  "keybindings.json",
]);

export type SubagentArchiveSourceKind = "antigravity-brain" | "scratch";

export interface DiscoveredBucket {
  readonly sourceKind: SubagentArchiveSourceKind;
  readonly containerRealPath: string;
}

export interface TreeInspection {
  readonly ok: true;
  readonly realPath: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly latestMtimeMs: number;
  readonly sha256Sample: string;
}

export interface TreeRejection {
  readonly ok: false;
  readonly reason:
    | "symlink_detected"
    | "protected_path"
    | "outside_allowed_roots"
    | "tree_too_large"
    | "not_stale"
    | "unreadable";
}

export function isProtectedCoreBasename(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return PROTECTED_CORE_FILENAMES.has(lower) || /\.sqlite(?:-(?:wal|shm|journal))?$/i.test(lower);
}

export function candidateIdForPath(realPath: string): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(normalizePathForCompare(realPath))
    .digest("hex");
  return `cand-${digest.slice(0, 24)}`;
}

export async function existsPath(targetPath: string): Promise<boolean> {
  return NodeFSP.lstat(targetPath).then(
    () => true,
    () => false,
  );
}

export async function statRealDirectory(dirPath: string): Promise<string | null> {
  const st = await NodeFSP.lstat(dirPath).catch(() => null);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  return NodeFSP.realpath(dirPath).catch(() => null);
}

export async function readChildDirectoryNames(dirPath: string, limit: number): Promise<string[]> {
  try {
    const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true });
    const names: string[] = [];
    for (const entry of entries) {
      if (names.length >= limit) break;
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        names.push(entry.name);
      }
    }
    return names.toSorted();
  } catch {
    return [];
  }
}

export async function discoverAllowedContainers(
  rawScanRoots: ReadonlyArray<string>,
): Promise<readonly DiscoveredBucket[]> {
  const seen = new Set<string>();
  const buckets: DiscoveredBucket[] = [];

  const addBucket = async (sourceKind: SubagentArchiveSourceKind, candidateDir: string) => {
    const real = await statRealDirectory(candidateDir);
    if (!real) return;
    const key = `${sourceKind}\0${normalizePathForCompare(real)}`;
    if (seen.has(key)) return;
    seen.add(key);
    buckets.push({ sourceKind, containerRealPath: real });
  };

  for (const rawRoot of rawScanRoots) {
    const trimmed = rawRoot.trim();
    if (trimmed.length === 0) continue;
    const resolved = NodePath.resolve(trimmed);
    const rootReal = await statRealDirectory(resolved);
    if (!rootReal) continue;

    const baseLower = NodePath.basename(rootReal).toLowerCase();
    const parentLower = NodePath.basename(NodePath.dirname(rootReal)).toLowerCase();

    if (baseLower === "scratch") {
      await addBucket("scratch", rootReal);
      continue;
    }

    const antigravityRoots: string[] = [];
    if (baseLower === "antigravity" && parentLower === "providers") {
      antigravityRoots.push(rootReal);
    } else {
      antigravityRoots.push(NodePath.join(rootReal, "providers", "antigravity"));
      await addBucket("scratch", NodePath.join(rootReal, "scratch"));
    }

    for (const antigravityDir of antigravityRoots) {
      const antigravityReal = await statRealDirectory(antigravityDir);
      if (!antigravityReal) continue;
      const profiles = await readChildDirectoryNames(antigravityReal, MAX_PROFILES_PER_ROOT);
      for (const profile of profiles) {
        const profileDir = NodePath.join(antigravityReal, profile);
        const profileReal = await statRealDirectory(profileDir);
        if (!profileReal || !isInside(profileReal, antigravityReal)) continue;
        const acpReal = await statRealDirectory(NodePath.join(profileReal, "antigravity-acp"));
        if (!acpReal || !isInside(acpReal, profileReal)) continue;
        const brainReal = await statRealDirectory(NodePath.join(acpReal, "brain"));
        if (!brainReal || !isInside(brainReal, acpReal)) continue;
        await addBucket("antigravity-brain", brainReal);
      }
    }
  }

  return buckets;
}

export async function inspectCandidateTree(input: {
  readonly targetPath: string;
  readonly allowedContainerReal: string;
  readonly archiveRootReal: string | null;
  readonly computeSha256Sample?: boolean | undefined;
  readonly staleCutoffMs?: number | undefined;
  readonly skipIfNewerThanMs?: number | undefined;
}): Promise<TreeInspection | TreeRejection> {
  const rootStat = await NodeFSP.lstat(input.targetPath).catch(() => null);
  if (!rootStat) return { ok: false, reason: "unreadable" };
  if (rootStat.isSymbolicLink()) return { ok: false, reason: "symlink_detected" };
  if (!rootStat.isDirectory()) return { ok: false, reason: "unreadable" };
  if (input.skipIfNewerThanMs !== undefined && rootStat.mtimeMs > input.skipIfNewerThanMs) {
    return { ok: false, reason: "not_stale" };
  }

  const rootBase = NodePath.basename(input.targetPath);
  if (isProtectedCoreBasename(rootBase) || isProtectedSystemPath(input.targetPath)) {
    return { ok: false, reason: "protected_path" };
  }

  const realPath = await NodeFSP.realpath(input.targetPath).catch(() => "");
  if (
    realPath === "" ||
    !isInside(realPath, input.allowedContainerReal) ||
    isProtectedSystemPath(realPath)
  ) {
    return { ok: false, reason: "outside_allowed_roots" };
  }
  if (
    input.archiveRootReal &&
    (normalizePathForCompare(realPath) === normalizePathForCompare(input.archiveRootReal) ||
      isInside(realPath, input.archiveRootReal) ||
      isInside(input.archiveRootReal, realPath))
  ) {
    return { ok: false, reason: "protected_path" };
  }

  const shouldComputeHash = input.computeSha256Sample === true;
  let nodes = 0;
  let fileCount = 0;
  let totalBytes = 0;
  let latestMtimeMs = rootStat.mtimeMs;
  const filesForSample: Array<{
    readonly rel: string;
    readonly abs: string;
    readonly size: number;
  }> = [];
  const pending: Array<{ readonly abs: string; readonly rel: string }> = [
    { abs: realPath, rel: "" },
  ];

  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await NodeFSP.readdir(current.abs).catch(() => null);
    if (entries === null) return { ok: false, reason: "unreadable" };
    for (let offset = 0; offset < entries.length; offset += 24) {
      const batch = entries.slice(offset, offset + 24);
      nodes += batch.length;
      if (nodes > MAX_TREE_NODES) return { ok: false, reason: "tree_too_large" };
      for (const name of batch) {
        if (isProtectedCoreBasename(name)) return { ok: false, reason: "protected_path" };
      }
      const stats = await Promise.all(
        batch.map(async (name) => {
          const childAbs = NodePath.join(current.abs, name);
          const childRel = current.rel === "" ? name : `${current.rel}/${name}`;
          const st = await NodeFSP.lstat(childAbs).catch(() => null);
          return { childAbs, childRel, st };
        }),
      );
      for (const { childAbs, childRel, st } of stats) {
        if (!st) return { ok: false, reason: "unreadable" };
        if (st.isSymbolicLink()) return { ok: false, reason: "symlink_detected" };
        latestMtimeMs = Math.max(latestMtimeMs, st.mtimeMs);
        if (input.skipIfNewerThanMs !== undefined && latestMtimeMs > input.skipIfNewerThanMs) {
          return { ok: false, reason: "not_stale" };
        }
        if (st.isDirectory()) {
          pending.push({ abs: childAbs, rel: childRel });
        } else if (st.isFile()) {
          fileCount += 1;
          totalBytes += st.size;
          if (shouldComputeHash) {
            filesForSample.push({ rel: childRel, abs: childAbs, size: st.size });
          }
        } else {
          return { ok: false, reason: "unreadable" };
        }
      }
    }
  }

  if (
    !shouldComputeHash ||
    (input.staleCutoffMs !== undefined && latestMtimeMs > input.staleCutoffMs)
  ) {
    return {
      ok: true,
      realPath,
      fileCount,
      totalBytes,
      latestMtimeMs,
      sha256Sample: "",
    };
  }

  const hash = NodeCrypto.createHash("sha256");
  const sampled = filesForSample
    .toSorted((left, right) => left.rel.localeCompare(right.rel))
    .slice(0, MAX_HASH_SAMPLE_FILES);
  hash.update(`files:${fileCount};bytes:${totalBytes}\n`);
  for (const sample of sampled) {
    hash.update(`${sample.rel}:${sample.size}\n`);
    let handle: NodeFSP.FileHandle | null = null;
    try {
      handle = await NodeFSP.open(sample.abs, "r");
      const length = Math.min(sample.size, MAX_HASH_SAMPLE_BYTES);
      if (length > 0) {
        const buffer = Buffer.allocUnsafe(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        hash.update(buffer.subarray(0, bytesRead));
      }
    } catch {
      return { ok: false, reason: "unreadable" };
    } finally {
      if (handle !== null) await handle.close().catch(() => undefined);
    }
  }

  return {
    ok: true,
    realPath,
    fileCount,
    totalBytes,
    latestMtimeMs,
    sha256Sample: hash.digest("hex"),
  };
}

export async function defaultWriteManifestFile(
  tempPath: string,
  finalPath: string,
  content: string,
): Promise<void> {
  await NodeFSP.writeFile(tempPath, content, "utf8");
  await NodeFSP.rename(tempPath, finalPath);
}

export function matchAllowedRestoreTarget(input: {
  readonly originalPath: string;
  readonly sourceKind: SubagentArchiveSourceKind;
  readonly scanRootReal: string;
}): { readonly parentSegments: readonly string[]; readonly expectedParent: string } | null {
  if (!isInside(input.originalPath, input.scanRootReal)) return null;
  const relative = NodePath.relative(input.scanRootReal, input.originalPath);
  const segments = relative.split(/[\\/]+/).filter((segment) => segment.length > 0);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) => segment === "." || segment === ".." || isProtectedCoreBasename(segment),
    )
  ) {
    return null;
  }

  const baseLower = NodePath.basename(input.scanRootReal).toLowerCase();
  const parentLower = NodePath.basename(NodePath.dirname(input.scanRootReal)).toLowerCase();

  if (input.sourceKind === "scratch") {
    if (baseLower === "scratch") {
      if (segments.length !== 1) return null;
      return { parentSegments: [], expectedParent: input.scanRootReal };
    }
    if (baseLower === "antigravity" && parentLower === "providers") return null;
    if (segments.length !== 2 || segments[0]!.toLowerCase() !== "scratch") return null;
    return {
      parentSegments: [segments[0]!],
      expectedParent: NodePath.join(input.scanRootReal, segments[0]!),
    };
  }

  if (baseLower === "scratch") return null;
  if (baseLower === "antigravity" && parentLower === "providers") {
    if (
      segments.length !== 4 ||
      segments[1]!.toLowerCase() !== "antigravity-acp" ||
      segments[2]!.toLowerCase() !== "brain"
    ) {
      return null;
    }
    return {
      parentSegments: segments.slice(0, 3),
      expectedParent: NodePath.join(input.scanRootReal, ...segments.slice(0, 3)),
    };
  }
  if (
    segments.length !== 6 ||
    segments[0]!.toLowerCase() !== "providers" ||
    segments[1]!.toLowerCase() !== "antigravity" ||
    segments[3]!.toLowerCase() !== "antigravity-acp" ||
    segments[4]!.toLowerCase() !== "brain"
  ) {
    return null;
  }
  return {
    parentSegments: segments.slice(0, 5),
    expectedParent: NodePath.join(input.scanRootReal, ...segments.slice(0, 5)),
  };
}
