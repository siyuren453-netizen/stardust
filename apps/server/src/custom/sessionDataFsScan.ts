// @effect-diagnostics nodeBuiltinImport:off - fixed, guarded storage roots and file metadata.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { parseThreadSegmentFromAttachmentId } from "../attachmentStore.ts";
import { type ServerConfig } from "../config.ts";
import { isInside, isProtectedSystemPath, normalizePathForCompare } from "../storageTidyFs.ts";

const DAY_MS = 86_400_000;
const RECENT_MS = 6 * 3_600_000;
const MAX_NODES = 100_000;

export const providerSessionBucketIds = [
  "antigravity-conversations",
  "antigravity-brain",
  "antigravity-tmp",
  "codex-cache",
] as const;

export const cleanSessionDataBucketIds = [
  ...providerSessionBucketIds,
  "attachments",
  "orphan-attachments",
  "logs",
  "file-transfer",
] as const;

export type CleanSessionDataBucketId = (typeof cleanSessionDataBucketIds)[number];
export type SessionDataBucketId = Exclude<CleanSessionDataBucketId, "orphan-attachments">;

export type SessionDataConfig = Pick<
  ServerConfig["Service"],
  "stateDir" | "attachmentsDir" | "logsDir" | "dbPath"
>;

export interface FileProtection {
  readonly nativeIds: ReadonlyArray<string>;
  readonly attachmentIds: ReadonlySet<string>;
  readonly attachmentSegments: ReadonlySet<string>;
}

export type Candidate = {
  path: string;
  files: ReadonlyArray<{
    path: string;
    stat: NonNullable<Awaited<ReturnType<typeof checkedStat>>>;
  }>;
  directories: readonly string[];
  bytes: number;
  eligible: boolean;
};

const samePath = (a: string, b: string) =>
  normalizePathForCompare(a) === normalizePathForCompare(b);
const readDirNames = (target: string) => NodeFSP.readdir(target).catch((): string[] => []);

export const safeFileSize = (target: string) =>
  NodeFSP.lstat(target).then(
    (st) => (st.isFile() ? st.size : 0),
    () => 0,
  );

export function sessionDataProtectedName(name: string) {
  const lower = name.toLowerCase();
  return (
    lower.startsWith("statev2.sqlite") ||
    [
      "file-transfer",
      "secrets",
      "settings.json",
      "auth.json",
      "config.toml",
      "skills",
      "acp_token.json",
    ].includes(lower)
  );
}

export function sessionDataCutoff(now: number, olderThanDays: number) {
  return now - Math.max(RECENT_MS, olderThanDays * DAY_MS);
}

// Refuse aliases, junctions, cross-volume entries and links at every level under a managed root.
export async function checkedStat(target: string) {
  const st = await NodeFSP.lstat(target).catch(() => null);
  if (!st || st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) return null;
  const real = await NodeFSP.realpath(target).catch(() => null);
  return real && samePath(real, target) && !isProtectedSystemPath(real) ? st : null;
}

// Regular files directly inside an already-verified real directory cannot traverse symlinks.
async function checkedFileStat(target: string, expectedDev: number) {
  const st = await NodeFSP.lstat(target).catch(() => null);
  return st && !st.isSymbolicLink() && st.isFile() && st.dev === expectedDev ? st : null;
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        out[index] = await fn(items[index]!);
      }
    }),
  );
  return out;
}

export async function bucketRoots(config: SessionDataConfig, heavyDir = config.stateDir) {
  const stateDir = await NodeFSP.realpath(config.stateDir).catch(() =>
    NodePath.resolve(config.stateDir),
  );
  const heavy = heavyDir === config.stateDir ? stateDir : heavyDir;
  const local = (target: string) =>
    NodePath.join(stateDir, NodePath.relative(config.stateDir, target));
  const roots: Record<SessionDataBucketId, string[]> = {
    "antigravity-conversations": [],
    "antigravity-brain": [],
    "antigravity-tmp": [],
    "codex-cache": [],
    attachments: [local(config.attachmentsDir)],
    logs: [local(config.logsDir)],
    "file-transfer": [NodePath.join(heavy, "file-transfer")],
  };
  const managed = async (target: string) =>
    (isInside(target, stateDir) || isInside(target, heavy)) &&
    (await checkedStat(target))?.isDirectory()
      ? await readDirNames(target)
      : [];
  const antigravity = NodePath.join(heavy, "providers", "antigravity");
  for (const name of await managed(antigravity)) {
    if (sessionDataProtectedName(name)) continue;
    const acp = NodePath.join(antigravity, name, "antigravity-acp");
    roots["antigravity-conversations"].push(NodePath.join(acp, "conversations"));
    roots["antigravity-brain"].push(NodePath.join(acp, "brain"));
    roots["antigravity-tmp"].push(NodePath.join(acp, "tmp"));
    roots.logs.push(NodePath.join(acp, "log"));
  }
  const tmp = NodePath.join(heavy, "antigravity-tmp");
  for (const name of await managed(tmp)) {
    if (!sessionDataProtectedName(name)) roots["antigravity-tmp"].push(NodePath.join(tmp, name));
  }
  const codex = NodePath.join(stateDir, "providers", "codex");
  for (const name of await managed(codex)) {
    if (sessionDataProtectedName(name)) continue;
    roots["codex-cache"].push(
      NodePath.join(codex, name, "cache"),
      NodePath.join(codex, name, "shadow", "cache"),
    );
  }
  const codexAccounts = NodePath.join(stateDir, "codex-accounts");
  for (const name of await managed(codexAccounts)) {
    if (!sessionDataProtectedName(name))
      roots["codex-cache"].push(NodePath.join(codexAccounts, name));
  }
  return { stateDir, heavy, roots, codexAccounts };
}

function isLivePidLog(name: string): boolean {
  const pid = /-(\d+)\.log$/i.exec(name)?.[1];
  if (pid === undefined) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

export function fileCanBeCleaned(
  id: SessionDataBucketId,
  relative: string,
  protection: FileProtection,
) {
  const name = NodePath.basename(relative);
  if (id === "file-transfer") return false;
  if (id === "logs") {
    if (/\.(?:log|ndjson)\.\d+$/.test(name)) return true;
    // Allow pruning inactive per-thread provider event logs (never _global or active threads).
    const providerEventMatch = /^provider[/\\]events\.(.+)\.log$/i.exec(relative);
    if (providerEventMatch) {
      const segment = providerEventMatch[1]!;
      return segment !== "_global" && !protection.attachmentSegments.has(segment);
    }
    // Allow pruning historical Antigravity ACP logs that do not belong to a live PID.
    if (/^antigravity-acp(?:-\d+)?\.log$/i.test(name)) {
      return !isLivePidLog(name);
    }
    return false;
  }
  if (id === "attachments") {
    // Only files with a recognizable ownership marker, never pending/staging uploads.
    const attachmentId = name.replace(/(?:\.[^.]+)?\.txt$|\.[^.]+$/i, "");
    const segment = parseThreadSegmentFromAttachmentId(attachmentId);
    return (
      segment !== null &&
      segment !== "pending" &&
      !protection.attachmentIds.has(attachmentId.toLowerCase())
    );
  }
  return !protection.nativeIds.some((nativeId) => relative.toLowerCase().includes(nativeId));
}

function codexAccountLeftover(name: string) {
  if (/^(?:db-backups|tmp|log)$/i.test(name)) return "directory";
  if (/(?:\.sqlite(?:-wal|-shm)?\.orphaned-.+|\.bak)$/i.test(name)) return "file";
  return null;
}

// Session and cache directories are indivisible: a recent/protected member protects the entire item.
// Non-session buckets enumerate files instead, so recent files do not hide unrelated old ones.
export async function* scanBucket(
  id: SessionDataBucketId,
  cutoff: number,
  protection: FileProtection,
  layout: Awaited<ReturnType<typeof bucketRoots>>,
  summary?: { incomplete: boolean; attachmentBytesBySegment: Map<string, number> },
) {
  let remaining = MAX_NODES;
  const atomic = id.startsWith("antigravity-") || id === "codex-cache";
  for (const root of layout.roots[id]) {
    const base = isInside(root, layout.heavy) ? layout.heavy : layout.stateDir;
    if (
      !isInside(root, base) ||
      NodePath.relative(base, root)
        .split(NodePath.sep)
        .some((part) => sessionDataProtectedName(part) && id !== "file-transfer")
    ) {
      continue;
    }
    const rootStat = await checkedStat(root);
    if (!rootStat?.isDirectory()) continue;
    const isCodexAccount =
      id === "codex-cache" && samePath(NodePath.dirname(root), layout.codexAccounts);
    const rootEntries = await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => {
      if (summary) summary.incomplete = true;
      return [];
    });
    const filteredRoot = rootEntries.filter(
      (entry) => !isCodexAccount || codexAccountLeftover(entry.name) !== null,
    );

    if (!atomic) {
      const dirs = [root];
      while (dirs.length > 0 && remaining > 0) {
        const currentDir = dirs.pop()!;
        const entries =
          currentDir === root
            ? filteredRoot
            : await NodeFSP.readdir(currentDir, { withFileTypes: true }).catch(() => null);
        if (entries === null) {
          if (summary) summary.incomplete = true;
          yield { path: currentDir, files: [], directories: [], bytes: 0, eligible: false };
          continue;
        }
        const batch = entries.slice(0, Math.max(0, remaining));
        if (summary && batch.length < entries.length) summary.incomplete = true;
        remaining -= batch.length;
        const inspected = await mapConcurrent(batch, 24, async (entry) => {
          const item = NodePath.join(currentDir, entry.name);
          const relative = NodePath.relative(root, item);
          if (
            !isInside(item, root) ||
            sessionDataProtectedName(entry.name) ||
            entry.isSymbolicLink()
          ) {
            return { kind: "ineligible" as const, path: item };
          }
          if (entry.isFile()) {
            const st = await checkedFileStat(item, rootStat.dev);
            if (!st) return { kind: "ineligible" as const, path: item };
            const eligible = st.mtimeMs < cutoff && fileCanBeCleaned(id, relative, protection);
            return { kind: "file" as const, path: item, stat: st, eligible };
          }
          const st = await checkedStat(item);
          if (!st || st.dev !== rootStat.dev) return { kind: "ineligible" as const, path: item };
          if (st.isDirectory()) return { kind: "dir" as const, path: item };
          const eligible = st.mtimeMs < cutoff && fileCanBeCleaned(id, relative, protection);
          return { kind: "file" as const, path: item, stat: st, eligible };
        });
        for (const row of inspected) {
          if (row.kind === "dir") dirs.push(row.path);
          else if (row.kind === "file") {
            if (id === "attachments" && currentDir === root && summary) {
              const segment = attachmentSegment(NodePath.basename(row.path));
              if (segment) {
                const totals = summary.attachmentBytesBySegment;
                totals.set(segment, (totals.get(segment) ?? 0) + row.stat.size);
              }
            }
            yield {
              path: row.path,
              files: [{ path: row.path, stat: row.stat }],
              directories: [],
              bytes: row.stat.size,
              eligible: row.eligible,
            } satisfies Candidate;
          } else {
            yield { path: row.path, files: [], directories: [], bytes: 0, eligible: false };
          }
        }
      }
      if (summary && dirs.length > 0) summary.incomplete = true;
      continue;
    }

    for (const rootEntry of filteredRoot) {
      if (remaining <= 0) {
        if (summary) summary.incomplete = true;
        return;
      }
      const target = NodePath.join(root, rootEntry.name);
      const files: Candidate["files"][number][] = [];
      const directories: string[] = [];
      let eligible = true;
      let bytes = 0;

      const handleTopLevel = async () => {
        if (--remaining < 0) return false;
        const relative = NodePath.relative(root, target);
        if (!isInside(target, root) || sessionDataProtectedName(rootEntry.name)) {
          eligible = false;
          return true;
        }
        const st = rootEntry.isFile()
          ? await checkedFileStat(target, rootStat.dev)
          : await checkedStat(target);
        if (!st || st.dev !== rootStat.dev) {
          eligible = false;
          return true;
        }
        if (
          isCodexAccount &&
          st.isDirectory() !== (codexAccountLeftover(rootEntry.name) === "directory")
        ) {
          eligible = false;
          return true;
        }
        if (st.mtimeMs >= cutoff || !fileCanBeCleaned(id, relative, protection)) eligible = false;
        if (!st.isDirectory()) {
          files.push({ path: target, stat: st });
          bytes += st.size;
          return true;
        }
        directories.push(target);
        const subdirs = [target];
        while (subdirs.length > 0) {
          const dir = subdirs.pop()!;
          const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => null);
          if (entries === null) {
            eligible = false;
            continue;
          }
          if (remaining <= 0) return false;
          const slice = entries.slice(0, remaining);
          remaining -= slice.length;
          const results = await mapConcurrent(slice, 24, async (entry) => {
            const item = NodePath.join(dir, entry.name);
            const rel = NodePath.relative(root, item);
            if (
              !isInside(item, root) ||
              sessionDataProtectedName(entry.name) ||
              entry.isSymbolicLink()
            ) {
              return { ok: false as const };
            }
            if (entry.isFile()) {
              const fileSt = await checkedFileStat(item, rootStat.dev);
              if (!fileSt) return { ok: false as const };
              return {
                ok: true as const,
                isDir: false as const,
                path: item,
                stat: fileSt,
                cleanable: fileSt.mtimeMs < cutoff && fileCanBeCleaned(id, rel, protection),
              };
            }
            const childSt = await checkedStat(item);
            if (!childSt || childSt.dev !== rootStat.dev) return { ok: false as const };
            return {
              ok: true as const,
              isDir: childSt.isDirectory(),
              path: item,
              stat: childSt,
              cleanable: childSt.mtimeMs < cutoff && fileCanBeCleaned(id, rel, protection),
            };
          });
          for (const res of results) {
            if (!res.ok) {
              eligible = false;
              continue;
            }
            if (!res.cleanable) eligible = false;
            if (res.isDir) {
              directories.push(res.path);
              subdirs.push(res.path);
            } else {
              files.push({ path: res.path, stat: res.stat });
              bytes += res.stat.size;
            }
          }
          if (slice.length < entries.length) return false;
        }
        return true;
      };

      if (!(await handleTopLevel())) {
        if (summary) summary.incomplete = true;
        return;
      }
      yield { path: target, files, directories, bytes, eligible } satisfies Candidate;
    }
  }
}

function attachmentSegment(name: string) {
  const segment = parseThreadSegmentFromAttachmentId(
    name.replace(/(?:\.[^.]+)?\.txt$|\.[^.]+$/i, ""),
  );
  return segment === "pending" ? undefined : segment;
}

export async function measureAttachmentBytesBySegment(attachmentsDir: string) {
  const bytesBySegment = new Map<string, number>();
  const dirStat = await checkedStat(attachmentsDir);
  if (!dirStat?.isDirectory()) return bytesBySegment;
  const entries = await NodeFSP.readdir(attachmentsDir, { withFileTypes: true }).catch(() => []);
  const measured = await mapConcurrent(entries, 24, async (entry) => {
    if (!entry.isFile() || entry.isSymbolicLink()) return null;
    const segment = attachmentSegment(entry.name);
    if (!segment) return null;
    const st = await checkedFileStat(NodePath.join(attachmentsDir, entry.name), dirStat.dev);
    return st ? { segment, size: st.size } : null;
  });
  for (const row of measured) {
    if (row) bytesBySegment.set(row.segment, (bytesBySegment.get(row.segment) ?? 0) + row.size);
  }
  return bytesBySegment;
}
