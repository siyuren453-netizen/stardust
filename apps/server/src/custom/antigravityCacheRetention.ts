import { heavyStorage } from "./heavyDataDir.ts";
import { ProviderSessionId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- lstat and rename keep cache removal inside the managed directory.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The filesystem walker follows native realpath semantics.
import * as NodePath from "node:path";

const RETENTION_DAYS = 7;
const DELETED_RETENTION_DAYS = 1;
const BATCH_SIZE = 8;
const NATIVE_ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const conversationName = new RegExp(`^(${NATIVE_ID})\\.db(?:-(?:wal|shm|journal))?$`, "i");
const nativeDirectory = new RegExp(`^(${NATIVE_ID})$`, "i");
const retiredPrefix = ".glimmer-retired-";
const logName = /\.log(?:\.\d+)?$/i;

class AntigravityCacheError extends Schema.TaggedError<AntigravityCacheError>()(
  "AntigravityCacheError",
  {
    cause: Schema.Defect(),
  },
) {}

const cacheIO = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new AntigravityCacheError({ cause }) });

type CacheKind = "conversations" | "worktrees" | "logs";
interface Candidate {
  readonly id: string;
  readonly kind: CacheKind;
  readonly paths: ReadonlyArray<string>;
}

const samePath = (a: string, b: string) => NodePath.relative(a, b) === "";
const isWithin = (root: string, target: string) => {
  const relative = NodePath.relative(root, target);
  return (
    !NodePath.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + NodePath.sep)
  );
};

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function checkedDirectory(target: string): Promise<boolean> {
  try {
    const info = await NodeFSP.lstat(target);
    return (
      info.isDirectory() &&
      !info.isSymbolicLink() &&
      samePath(await NodeFSP.realpath(target), target)
    );
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

async function directoryEntries(target: string): Promise<string[]> {
  return (await checkedDirectory(target)) ? NodeFSP.readdir(target) : [];
}

async function removableBytes(
  target: string,
  cutoff: number,
  checkDirectories: boolean,
): Promise<number | null> {
  const info = await NodeFSP.lstat(target);
  if (info.isFile()) return info.mtimeMs < cutoff ? info.size : null;
  if (!info.isDirectory() || !(await checkedDirectory(target))) return null;
  const entries = await NodeFSP.readdir(target);
  if ((checkDirectories || entries.length === 0) && info.mtimeMs >= cutoff) return null;
  let bytes = 0;
  for (const entry of entries) {
    const size = await removableBytes(NodePath.join(target, entry), cutoff, checkDirectories);
    if (size === null) return null;
    bytes += size;
  }
  return bytes;
}

function liveLog(name: string): boolean {
  const pid = /-(\d+)\.log$/i.exec(name)?.[1];
  if (pid === undefined) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

function addChild(children: Set<string>, value: unknown) {
  if (typeof value === "string" && nativeDirectory.test(value)) children.add(value.toLowerCase());
}

async function childIds(brain: string): Promise<ReadonlySet<string>> {
  const children = new Set<string>();
  const generated = NodePath.join(brain, ".system_generated");
  if (!(await checkedDirectory(brain)) || !(await checkedDirectory(generated))) return children;
  for (const name of await directoryEntries(NodePath.join(generated, "subagents"))) {
    if (name.endsWith(".json")) addChild(children, name.slice(0, -5));
  }
  const swarm = NodePath.join(generated, "swarm");
  if (!(await checkedDirectory(swarm))) return children;
  const roster = NodePath.join(swarm, "members.json");
  const info = await NodeFSP.lstat(roster).catch((error: unknown) => {
    if (!missing(error)) throw error;
    return null;
  });
  if (info?.isFile() && info.size <= 4 * 1024 * 1024) {
    const value = JSON.parse(await NodeFSP.readFile(roster, "utf8")) as {
      members?: Record<string, { conversation_id?: unknown }>;
    };
    for (const member of Object.values(value.members ?? {}))
      addChild(children, member?.conversation_id);
  }
  return children;
}

function protectedClosure(
  roots: Iterable<string>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlySet<string> {
  const ids = new Set(roots);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
  }
  return ids;
}

export async function expandAntigravityProtection(
  brainRoots: ReadonlyArray<string>,
  protectedIds: Iterable<string>,
): Promise<ReadonlySet<string>> {
  const directories = new Map<string, string[]>();
  for (const root of brainRoots) {
    for (const name of await directoryEntries(root)) {
      if (!nativeDirectory.test(name)) continue;
      const id = name.toLowerCase();
      const paths = directories.get(id) ?? [];
      paths.push(NodePath.join(root, name));
      directories.set(id, paths);
    }
  }
  const ids = new Set(protectedIds);
  for (const id of ids) {
    for (const path of directories.get(id) ?? []) {
      for (const child of await childIds(path)) ids.add(child);
    }
  }
  return ids;
}

export const readProtectedNativeIds = Effect.fn("RetentionMaintenance.readProtectedNativeIds")(
  function* (isLive: (id: ProviderSessionId) => Effect.Effect<boolean>) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      id: string;
      driver: "antigravity" | "codex";
      session: string | null;
      keep: number;
    }>`
      SELECT json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS id,
        COALESCE(p.driver, p.provider) AS driver, p.provider_session_id AS session,
        CASE WHEN (t.thread_id IS NOT NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL)
          OR p.status = 'active'
          OR owner.status IN ('pending', 'running', 'waiting')
          THEN 1 ELSE 0 END AS keep
      FROM orchestration_v2_projection_provider_threads p
      LEFT JOIN orchestration_v2_projection_nodes owner ON owner.node_id = p.owner_node_id
      LEFT JOIN orchestration_v2_projection_threads t
        ON t.thread_id = COALESCE(p.thread_id, owner.thread_id)
      WHERE COALESCE(p.driver, p.provider) IN ('antigravity', 'codex')
        AND json_type(p.payload_json, '$.nativeThreadRef.nativeId') = 'text'
    `.pipe(NodeSqliteClient.readOnly);
    const live = new Map<string, boolean>();
    const ids = { antigravity: new Set<string>(), codex: new Set<string>() };
    for (const row of rows) {
      if (row.keep !== 1 && row.session !== null && !live.has(row.session)) {
        live.set(row.session, yield* isLive(ProviderSessionId.make(row.session)));
      }
      if (row.keep === 1 || (row.session !== null && live.get(row.session))) {
        ids[row.driver].add(row.id.toLowerCase());
      }
    }
    return ids;
  },
);

const readProtection = Effect.fn("RetentionMaintenance.readAntigravityProtection")(function* (
  isLive: (id: ProviderSessionId) => Effect.Effect<boolean>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string | null;
    session: string | null;
    keep: number;
    deleted: number;
    worktree: string | null;
  }>`
    SELECT json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS id,
      p.provider_session_id AS session,
      json_extract(t.payload_json, '$.worktreePath') AS worktree,
      CASE WHEN (t.deleted_at IS NULL AND t.archived_at IS NULL AND t.thread_id IS NOT NULL)
        OR p.status = 'active'
        OR owner.status IN ('pending', 'running', 'waiting')
        OR EXISTS (
          SELECT 1 FROM orchestration_v2_projection_provider_turns turn
          WHERE turn.provider_thread_id = p.provider_thread_id AND turn.status IN ('pending', 'running')
        )
        OR EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs r
          WHERE r.thread_id = COALESCE(p.thread_id, owner.thread_id)
            AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
        ) THEN 1 ELSE 0 END AS keep,
      CASE WHEN t.deleted_at IS NOT NULL THEN 1 ELSE 0 END AS deleted
    FROM orchestration_v2_projection_provider_threads p
    LEFT JOIN orchestration_v2_projection_nodes owner ON owner.node_id = p.owner_node_id
    LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = COALESCE(p.thread_id, owner.thread_id)
    WHERE COALESCE(p.driver, p.provider) = 'antigravity'
  `;
  const worktrees = yield* sql<{ worktree: string | null }>`
    SELECT json_extract(t.payload_json, '$.worktreePath') AS worktree
    FROM orchestration_v2_projection_threads t
    WHERE (t.deleted_at IS NULL AND t.archived_at IS NULL) OR EXISTS (
      SELECT 1 FROM orchestration_v2_projection_runs r
      WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
    )
  `;
  const ids = new Set<string>();
  const deletedCandidates = new Set<string>();
  const archivedOrOtherIds = new Set<string>();
  const protectedWorktrees = new Set(
    worktrees.flatMap(({ worktree }) => (worktree ? [worktree] : [])),
  );
  const sessions = new Map<string, boolean>();
  for (const row of rows) {
    if (row.keep !== 1 && row.session !== null && !sessions.has(row.session)) {
      sessions.set(row.session, yield* isLive(ProviderSessionId.make(row.session)));
    }
    if (row.keep === 1 || (row.session !== null && sessions.get(row.session))) {
      if (typeof row.id === "string") ids.add(row.id.toLowerCase());
      if (typeof row.worktree === "string") protectedWorktrees.add(row.worktree);
    } else if (typeof row.id === "string") {
      const normalized = row.id.toLowerCase();
      if (row.deleted === 1) deletedCandidates.add(normalized);
      else archivedOrOtherIds.add(normalized);
    }
  }
  const deletedIds = new Set<string>();
  for (const id of deletedCandidates) {
    if (!ids.has(id) && !archivedOrOtherIds.has(id)) deletedIds.add(id);
  }
  return { ids: protectedClosure(ids, children), deletedIds, worktrees: [...protectedWorktrees] };
});

function isProtected(
  candidate: Candidate,
  protection: Effect.Success<ReturnType<typeof readProtection>>,
) {
  if (candidate.kind === "logs") return liveLog(candidate.id);
  if (protection.ids.has(candidate.id)) return true;
  return (
    candidate.kind === "worktrees" &&
    protection.worktrees.some((dir) => candidate.paths.some((root) => isWithin(root, dir)))
  );
}

export const cleanAntigravityCache = Effect.fn("RetentionMaintenance.cleanAntigravityCache")(
  function* (
    stateDir: string,
    now: number,
    isLive: (id: ProviderSessionId) => Effect.Effect<boolean>,
  ) {
    const cutoff = now - RETENTION_DAYS * 86_400_000;
    const deletedCutoff = now - DELETED_RETENTION_DAYS * 86_400_000;
    const summary = { conversations: 0, worktrees: 0, logs: 0, bytes: 0, failures: 0 };
    const { location } = yield* heavyStorage(stateDir);
    const roots = yield* cacheIO(async () => {
      const providers = NodePath.join(await NodeFSP.realpath(location.activePath), "providers");
      const root = NodePath.join(providers, "antigravity");
      return (await checkedDirectory(providers))
        ? { root, profiles: await directoryEntries(root) }
        : null;
    });
    if (roots === null) return summary;
    for (const name of roots.profiles.filter((name) => /^[0-9a-f]{64}$/i.test(name))) {
      const profile = NodePath.join(roots.root, name);
      const acp = NodePath.join(profile, "antigravity-acp");
      const discovery = yield* cacheIO(async () => {
        if (!(await checkedDirectory(profile)) || !(await checkedDirectory(acp))) return null;
        const groups = new Map<string, string[]>();
        const children = new Map<string, ReadonlySet<string>>();
        const candidates: Candidate[] = [];
        for (const [dir, kind, pattern] of [
          ["conversations", "conversations", conversationName],
          ["brain", "conversations", nativeDirectory],
          ["worktrees", "worktrees", nativeDirectory],
          ["log", "logs", logName],
        ] as const) {
          const container = NodePath.join(acp, dir);
          for (const entry of await directoryEntries(container)) {
            const target = NodePath.join(container, entry);
            if (
              entry.startsWith(retiredPrefix) &&
              pattern.test(entry.slice(retiredPrefix.length))
            ) {
              await NodeFSP.rm(target, {
                recursive: dir === "brain" || dir === "worktrees",
                force: true,
              }).catch(() => {
                summary.failures++;
              });
              continue;
            }
            const match = pattern.exec(entry);
            if (!match) continue;
            const id = (match[1] ?? entry).toLowerCase();
            if (dir === "brain") children.set(id, await childIds(target));
            if (kind === "conversations") {
              const files = groups.get(id) ?? [];
              files.push(target);
              groups.set(id, files);
            } else {
              candidates.push({ id: kind === "logs" ? entry : id, kind, paths: [target] });
            }
          }
        }
        for (const [id, paths] of groups) candidates.push({ id, paths, kind: "conversations" });
        return { candidates, children };
      }).pipe(
        Effect.catch(() => {
          summary.failures++;
          return Effect.succeed(null);
        }),
      );
      if (discovery === null) continue;
      const { candidates, children } = discovery;
      const initial = yield* readProtection(isLive, children).pipe(NodeSqliteClient.readOnly);
      for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
        const old = yield* cacheIO(async () => {
          const result: Candidate[] = [];
          for (const candidate of candidates.slice(offset, offset + BATCH_SIZE)) {
            if (isProtected(candidate, initial)) continue;
            const candidateCutoff =
              candidate.kind === "conversations" && initial.deletedIds.has(candidate.id)
                ? deletedCutoff
                : cutoff;
            try {
              const sizes = await Promise.all(
                candidate.paths.map((file) =>
                  removableBytes(file, candidateCutoff, candidate.kind === "worktrees"),
                ),
              );
              if (sizes.every((size) => size !== null)) result.push(candidate);
            } catch {
              summary.failures++;
            }
          }
          return result;
        });
        if (old.length === 0) continue;
        const current = yield* readProtection(isLive, children).pipe(NodeSqliteClient.readOnly);
        const staged = yield* cacheIO(async () => {
          const result: Array<{
            candidate: Candidate;
            paths: Array<{ target: string; size: number }>;
          }> = [];
          for (const candidate of old) {
            if (isProtected(candidate, current)) continue;
            const effectiveCutoff =
              candidate.kind === "conversations" && current.deletedIds.has(candidate.id)
                ? deletedCutoff
                : cutoff;
            const paths: Array<{ source: string; target: string; size: number }> = [];
            for (const source of candidate.paths) {
              try {
                const parent = NodePath.dirname(source);
                if (!(await checkedDirectory(parent))) break;
                const size = await removableBytes(source, effectiveCutoff, true);
                if (size === null) break;
                const target = NodePath.join(parent, retiredPrefix + NodePath.basename(source));
                await NodeFSP.rename(source, target);
                paths.push({ source, target, size });
              } catch {
                summary.failures++;
                break;
              }
            }
            if (paths.length !== candidate.paths.length) {
              for (const entry of paths.splice(0).reverse()) {
                await NodeFSP.rename(entry.target, entry.source).catch(() => {
                  summary.failures++;
                });
              }
            }
            result.push({ candidate, paths });
          }
          return result;
        }).pipe(Effect.uninterruptible);
        yield* cacheIO(async () => {
          for (const { candidate, paths } of staged) {
            let removed = 0;
            for (const { target, size } of paths) {
              try {
                await NodeFSP.rm(target, { recursive: true, force: true });
                summary.bytes += size;
                removed++;
              } catch {
                summary.failures++;
              }
            }
            if (removed === candidate.paths.length) summary[candidate.kind]++;
          }
        });
        yield* Effect.yieldNow;
      }
    }
    return summary;
  },
);
