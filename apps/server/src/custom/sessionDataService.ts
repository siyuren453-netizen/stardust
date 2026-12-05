// @effect-diagnostics nodeBuiltinImport:off - fixed, guarded storage roots and file metadata.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  CommandId,
  ProviderSessionId,
  ThreadId,
  isDelegatedAppThread,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { type ServerConfig } from "../config.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import {
  ProjectionMaintenanceV2,
  pruneCompletedTurnItemHistory,
} from "../orchestration-v2/ProjectionMaintenance.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { isInside, isProtectedSystemPath, normalizePathForCompare } from "../storageTidyFs.ts";

const DAY_MS = 86_400_000;
const RECENT_MS = 6 * 3_600_000;
export const SESSION_DATA_DEFAULT_DAYS = 7;
const MAX_NODES = 100_000;

export const providerSessionBucketIds = [
  "antigravity-conversations",
  "antigravity-brain",
  "antigravity-tmp",
  "codex-cache",
] as const;

const cleanSessionDataBucketIds = [
  ...providerSessionBucketIds,
  "attachments",
  "orphan-attachments",
  "logs",
  "file-transfer",
] as const;

export type CleanSessionDataBucketId = (typeof cleanSessionDataBucketIds)[number];
export type SessionDataBucketId = Exclude<CleanSessionDataBucketId, "orphan-attachments">;

const bucketLabels: Record<SessionDataBucketId, readonly [string, string]> = {
  "antigravity-conversations": ["Antigravity 对话记录", "供应商本地持久化的历史对话上下文文件"],
  "antigravity-brain": ["Antigravity 产物与脑图目录", "供应商会话产生的历史日志、截图与过程产物"],
  "antigravity-tmp": ["Antigravity 临时文件", "受管运行时产生的临时缓存目录"],
  "codex-cache": ["Codex 缓存与残留文件", "受管 Codex 缓存与账号目录中遗留的备份、临时文件和日志"],
  attachments: ["未引用附件", "仅清理不再属于任何有效会话的孤立附件"],
  logs: ["历史轮转日志", "仅清理已轮转的旧日志文件，保留当前活动日志"],
  "file-transfer": ["文件互传（受保护）", "中转箱文件永久保护，不在此页面清理"],
};

const bucketIds = Object.keys(bucketLabels) as SessionDataBucketId[];

const daysSchema = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3650 }));

export const SessionDataDeleteThreadsBody = Schema.Struct({
  threadIds: Schema.optionalKey(Schema.Array(ThreadId).check(Schema.isMaxLength(5000))),
  archivedOlderThanDays: Schema.optionalKey(daysSchema),
  includeSubagentsOnly: Schema.optionalKey(Schema.Boolean),
});
export type SessionDataDeleteThreadsInput = typeof SessionDataDeleteThreadsBody.Type;

export const SessionDataCleanProviderBody = Schema.Struct({
  bucketIds: Schema.Array(Schema.Literals(cleanSessionDataBucketIds)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(32),
  ),
  olderThanDays: Schema.optionalKey(daysSchema),
});
export type SessionDataCleanProviderInput = typeof SessionDataCleanProviderBody.Type;

export type SessionDataConfig = Pick<
  ServerConfig["Service"],
  "stateDir" | "attachmentsDir" | "logsDir" | "dbPath"
>;

const samePath = (a: string, b: string) =>
  normalizePathForCompare(a) === normalizePathForCompare(b);
const readDirNames = (target: string) => NodeFSP.readdir(target).catch((): string[] => []);
const safeFileSize = (target: string) =>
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
async function checkedStat(target: string) {
  const st = await NodeFSP.lstat(target).catch(() => null);
  if (!st || st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) return null;
  const real = await NodeFSP.realpath(target).catch(() => null);
  return real && samePath(real, target) && !isProtectedSystemPath(real) ? st : null;
}

async function bucketRoots(config: SessionDataConfig) {
  const stateDir = await NodeFSP.realpath(config.stateDir).catch(() =>
    NodePath.resolve(config.stateDir),
  );
  const local = (target: string) =>
    NodePath.join(stateDir, NodePath.relative(config.stateDir, target));
  const roots: Record<SessionDataBucketId, string[]> = {
    "antigravity-conversations": [],
    "antigravity-brain": [],
    "antigravity-tmp": [],
    "codex-cache": [],
    attachments: [local(config.attachmentsDir)],
    logs: [local(config.logsDir)],
    "file-transfer": [NodePath.join(stateDir, "file-transfer")],
  };
  const managed = async (target: string) =>
    isInside(target, stateDir) && (await checkedStat(target))?.isDirectory()
      ? await readDirNames(target)
      : [];
  const antigravity = NodePath.join(stateDir, "providers", "antigravity");
  for (const name of await managed(antigravity)) {
    if (sessionDataProtectedName(name)) continue;
    const acp = NodePath.join(antigravity, name, "antigravity-acp");
    roots["antigravity-conversations"].push(NodePath.join(acp, "conversations"));
    roots["antigravity-brain"].push(NodePath.join(acp, "brain"));
    roots["antigravity-tmp"].push(NodePath.join(acp, "tmp"));
  }
  const tmp = NodePath.join(stateDir, "antigravity-tmp");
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
  return { stateDir, roots, codexAccounts };
}

interface FileProtection {
  readonly nativeIds: ReadonlyArray<string>;
  readonly attachmentSegments: ReadonlySet<string>;
}

// Keep attachment files for all non-deleted threads and tombstones (their files may still be
// shown by a fork). The normal deletion outbox knows which tombstone files can be released.
const fileProtection = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const manager = yield* ProviderSessionManagerV2;
  const [threads, native] = yield* Effect.all([
    sql<{ id: string }>`SELECT thread_id AS id FROM orchestration_v2_projection_threads`.pipe(
      NodeSqliteClient.readOnly,
    ),
    sql<{
      id: string;
      sessionId: string | null;
    }>`SELECT json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS id,
        CASE WHEN t.deleted_at IS NULL AND t.archived_at IS NULL THEN NULL
          ELSE s.provider_session_id END AS sessionId
      FROM orchestration_v2_projection_provider_threads p
      LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
      LEFT JOIN orchestration_v2_projection_provider_sessions s
        ON s.provider_session_id = p.provider_session_id AND s.status <> 'stopped'
      WHERE p.provider IN ('antigravity', 'codex')
        AND ((t.deleted_at IS NULL AND t.archived_at IS NULL) OR s.provider_session_id IS NOT NULL)
        AND json_type(p.payload_json, '$.nativeThreadRef.nativeId') = 'text'`.pipe(
      NodeSqliteClient.readOnly,
    ),
  ]);
  const protectedNative = yield* Effect.filter(native, ({ sessionId }) =>
    sessionId === null ? Effect.succeed(true) : manager.isLive(ProviderSessionId.make(sessionId)),
  );
  return {
    nativeIds: protectedNative.map(({ id }) => id.toLowerCase()).filter(Boolean),
    attachmentSegments: new Set(
      threads.flatMap(({ id }) => toSafeThreadAttachmentSegment(id) ?? []),
    ),
  } satisfies FileProtection;
});

function fileCanBeCleaned(id: SessionDataBucketId, relative: string, protection: FileProtection) {
  const name = NodePath.basename(relative);
  if (id === "file-transfer") return false;
  if (id === "logs") return /\.(?:log|ndjson)\.\d+$/.test(name);
  if (id === "attachments") {
    // Only files with a recognizable ownership marker, never pending/staging uploads.
    const segment = parseThreadSegmentFromAttachmentId(
      name.replace(/(?:\.[^.]+)?\.txt$|\.[^.]+$/i, ""),
    );
    return segment !== null && segment !== "pending" && !protection.attachmentSegments.has(segment);
  }
  return !protection.nativeIds.some((nativeId) => relative.toLowerCase().includes(nativeId));
}

function codexAccountLeftover(name: string) {
  if (/^(?:db-backups|tmp|log)$/i.test(name)) return "directory";
  if (/(?:\.sqlite(?:-wal|-shm)?\.orphaned-.+|\.bak)$/i.test(name)) return "file";
  return null;
}

type Candidate = {
  path: string;
  files: ReadonlyArray<{
    path: string;
    stat: NonNullable<Awaited<ReturnType<typeof checkedStat>>>;
  }>;
  directories: readonly string[];
  bytes: number;
  eligible: boolean;
};

// Session and cache directories are indivisible: a recent/protected member protects the entire item.
// Non-session buckets enumerate files instead, so recent files do not hide unrelated old ones.
async function* scanBucket(
  id: SessionDataBucketId,
  cutoff: number,
  protection: FileProtection,
  layout: Awaited<ReturnType<typeof bucketRoots>>,
) {
  let remaining = MAX_NODES;
  const atomic = id.startsWith("antigravity-") || id === "codex-cache";
  for (const root of layout.roots[id]) {
    if (
      !isInside(root, layout.stateDir) ||
      NodePath.relative(layout.stateDir, root)
        .split(NodePath.sep)
        .some((part) => sessionDataProtectedName(part) && id !== "file-transfer")
    ) {
      continue;
    }
    const rootStat = await checkedStat(root);
    if (!rootStat?.isDirectory()) continue;
    const isCodexAccount =
      id === "codex-cache" && samePath(NodePath.dirname(root), layout.codexAccounts);
    const pending = (await readDirNames(root))
      .filter((name) => !isCodexAccount || codexAccountLeftover(name) !== null)
      .map((name) => NodePath.join(root, name));
    while (pending.length && remaining > 0) {
      const target = pending.pop()!;
      const files: Candidate["files"][number][] = [];
      const directories: string[] = [];
      let eligible = true;
      let bytes = 0;
      const members = [target];
      while (members.length > 0) {
        if (--remaining < 0) return;
        const item = members.pop()!;
        const relative = NodePath.relative(root, item);
        if (!isInside(item, root)) {
          eligible = false;
          continue;
        }
        if (sessionDataProtectedName(NodePath.basename(item))) {
          eligible = false;
          continue;
        }
        const st = await checkedStat(item);
        if (!st || st.dev !== rootStat.dev) {
          eligible = false;
          continue;
        }
        if (
          isCodexAccount &&
          item === target &&
          st.isDirectory() !== (codexAccountLeftover(NodePath.basename(item)) === "directory")
        ) {
          eligible = false;
          continue;
        }
        if (st.isDirectory()) {
          const children = await NodeFSP.readdir(item).catch(() => null);
          if (children === null) {
            eligible = false;
            continue;
          }
          if (!atomic) {
            pending.push(...children.map((name) => NodePath.join(item, name)));
            continue;
          }
          directories.push(item);
          members.push(...children.map((name) => NodePath.join(item, name)));
        } else {
          files.push({ path: item, stat: st });
          bytes += st.size;
        }
        if (st.mtimeMs >= cutoff || !fileCanBeCleaned(id, relative, protection)) eligible = false;
      }
      if (atomic || files.length > 0 || !eligible) {
        yield { path: target, files, directories, bytes, eligible } satisfies Candidate;
      }
    }
  }
}

export class SessionDataFilesystemError extends Schema.TaggedError<SessionDataFilesystemError>()(
  "SessionDataFilesystemError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Session data filesystem operation failed";
  }
}

const tryFs = <A>(try_: () => Promise<A>) =>
  Effect.tryPromise({
    try: try_,
    catch: (cause) => new SessionDataFilesystemError({ cause }),
  });

export const cleanProviderSessionData = Effect.fn("SessionData.cleanProviderData")(function* (
  config: SessionDataConfig,
  selected: readonly CleanSessionDataBucketId[],
  olderThanDays: number,
  now: number,
  stillEnabled: Effect.Effect<
    boolean,
    import("@t3tools/contracts").ServerSettingsError
  > = Effect.succeed(true),
) {
  const layout = yield* tryFs(() => bucketRoots(config));
  const cutoff = sessionDataCutoff(now, olderThanDays);
  const protection = yield* fileProtection();
  let removedCount = 0;
  let freedBytes = 0;
  let skippedCount = 0;
  for (const id of new Set(
    selected.map((item) => (item === "orphan-attachments" ? "attachments" : item)),
  )) {
    if (id === "file-transfer") {
      skippedCount++;
      continue;
    }
    const scan = scanBucket(id, cutoff, protection, layout);
    try {
      for (;;) {
        const next = yield* tryFs(() => scan.next());
        if (next.done) break;
        const candidate = next.value;
        if (!candidate.eligible || !(yield* stillEnabled)) {
          skippedCount++;
          continue;
        }
        // Refresh active-provider state before touching a session/cache item. Attachments are
        // separately protected by the original owner segment and the recent-file floor.
        if (id !== "logs" && id !== "attachments") {
          const current = yield* fileProtection();
          const parent = NodePath.dirname(candidate.path);
          if (
            [
              candidate.path,
              ...candidate.directories,
              ...candidate.files.map((file) => file.path),
            ].some((path) => !fileCanBeCleaned(id, NodePath.relative(parent, path), current))
          ) {
            skippedCount++;
            continue;
          }
        }
        const result = yield* tryFs(async () => {
          for (const directory of candidate.directories) {
            const st = await checkedStat(directory);
            if (!st?.isDirectory() || st.mtimeMs >= cutoff) return { removed: false, bytes: 0 };
          }
          // Never recursively remove: a late symlink or newly created protected file stays put.
          for (const file of candidate.files) {
            const st = await checkedStat(file.path);
            if (
              !st?.isFile() ||
              st.mtimeMs >= cutoff ||
              st.ctimeMs !== file.stat.ctimeMs ||
              st.ino !== file.stat.ino ||
              st.dev !== file.stat.dev
            ) {
              return { removed: false, bytes: 0 };
            }
          }
          let bytes = 0;
          let removed = true;
          for (const file of candidate.files) {
            const st = await checkedStat(file.path);
            if (
              !st?.isFile() ||
              st.ctimeMs !== file.stat.ctimeMs ||
              st.mtimeMs >= cutoff ||
              st.ino !== file.stat.ino ||
              st.dev !== file.stat.dev
            ) {
              removed = false;
              continue;
            }
            if (
              await NodeFSP.unlink(file.path).then(
                () => true,
                () => false,
              )
            ) {
              bytes += st.nlink === 1 ? st.size : 0;
            } else {
              removed = false;
            }
          }
          for (const directory of candidate.directories.toReversed()) {
            if (
              !(await checkedStat(directory))?.isDirectory() ||
              !(await NodeFSP.rmdir(directory).then(
                () => true,
                () => false,
              ))
            ) {
              removed = false;
            }
          }
          return { removed, bytes };
        });
        if (result.removed) removedCount++;
        else skippedCount++;
        freedBytes += result.bytes;
      }
    } finally {
      yield* tryFs(() => scan.return()).pipe(Effect.ignore);
    }
  }
  yield* invalidateSessionDataOverview;
  return { ok: true as const, removedCount, freedBytes, skippedCount };
});

interface ThreadPayloadSummary {
  readonly pinned: boolean;
  readonly active: boolean;
  readonly isSubagent: boolean;
  readonly protectedAssistant: boolean;
}

const ACTIVE_THREAD_STATUSES = new Set(["running", "starting", "preparing", "queued", "waiting"]);

const loadActiveThreadIds = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id FROM orchestration_v2_projection_runs
    WHERE status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
    UNION
    SELECT thread_id FROM orchestration_v2_projection_runtime_requests
    WHERE status IN ('pending', 'waiting')
  `.pipe(NodeSqliteClient.readOnly);
  return new Set(rows.map((row) => row.thread_id));
});

function parseThreadPayloadSummary(payloadJson: string): ThreadPayloadSummary {
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") {
      return { pinned: false, active: false, isSubagent: false, protectedAssistant: false };
    }
    const status = typeof parsed.status === "string" ? parsed.status : "";
    const activeRunId = parsed.activeRunId;
    const pendingBg = parsed.pendingBackgroundTasks;
    const pendingReq = parsed.pendingRuntimeRequest;
    const lineage =
      parsed.lineage && typeof parsed.lineage === "object"
        ? (parsed.lineage as Record<string, unknown>)
        : null;
    const pinned =
      parsed.pinned === true ||
      (typeof parsed.pinnedAt === "string" && parsed.pinnedAt.length > 0) ||
      (typeof parsed.pinOrderKey === "string" && parsed.pinOrderKey.length > 0);
    const active =
      (typeof activeRunId === "string" && activeRunId.length > 0) ||
      ACTIVE_THREAD_STATUSES.has(status) ||
      (Array.isArray(pendingBg) && pendingBg.length > 0) ||
      pendingReq != null;
    const relationshipToParent =
      lineage?.relationshipToParent === "subagent" || lineage?.relationshipToParent === "fork"
        ? lineage.relationshipToParent
        : parsed.relationshipToParent === "subagent" || parsed.relationshipToParent === "fork"
          ? parsed.relationshipToParent
          : null;
    const delegatedFrom =
      parsed.delegatedFrom && typeof parsed.delegatedFrom === "object"
        ? (parsed.delegatedFrom as NonNullable<OrchestrationV2AppThread["delegatedFrom"]>)
        : undefined;
    const isSubagent = isDelegatedAppThread({
      lineage: {
        parentThreadId: null,
        relationshipToParent,
        rootThreadId: ThreadId.make("root"),
      },
      ...(delegatedFrom === undefined ? {} : { delegatedFrom }),
    });
    const profile = parsed.assistantProfile;
    const protectedAssistant =
      profile !== null &&
      typeof profile === "object" &&
      "kind" in profile &&
      (profile.kind === "butler" || profile.kind === "assistant");
    return { pinned, active, isSubagent, protectedAssistant };
  } catch {
    return { pinned: false, active: false, isSubagent: false, protectedAssistant: false };
  }
}

async function measureAttachmentBytesBySegment(attachmentsDir: string) {
  const bytesBySegment = new Map<string, number>();
  const dirStat = await checkedStat(attachmentsDir);
  if (!dirStat?.isDirectory()) return bytesBySegment;
  for (const name of await readDirNames(attachmentsDir)) {
    const full = NodePath.join(attachmentsDir, name);
    const st = await checkedStat(full);
    if (!st?.isFile()) continue;
    const segment = parseThreadSegmentFromAttachmentId(
      name.replace(/(?:\.[^.]+)?\.txt$|\.[^.]+$/i, ""),
    );
    if (!segment || segment === "pending") continue;
    bytesBySegment.set(segment, (bytesBySegment.get(segment) ?? 0) + st.size);
  }
  return bytesBySegment;
}

const readSessionDataOverview = Effect.fn("SessionData.readOverview")(function* (
  config: SessionDataConfig,
) {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettingsService;
  const now = yield* Clock.currentTimeMillis;
  const scannedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
  const settings = yield* settingsService.getSettings;
  const retention = {
    archivedThreadsAfterDays: settings.storageCleanup.archivedThreadsAfterDays,
    providerSessionDataAfterDays: settings.storageCleanup.providerSessionDataAfterDays,
    logsAfterDays: settings.storageCleanup.logsAfterDays,
    browserArtifactsAfterDays: settings.storageCleanup.browserArtifactsAfterDays,
  };

  const [
    fileBytes,
    walBytes,
    freelistRows,
    pageSizeRows,
    autoVacuumRows,
    eventsBytes,
    projectRows,
    threadRows,
    deletedCountRows,
    messageStatsRows,
    turnItemStatsRows,
    attachmentBytesBySegment,
    layout,
    protection,
    activeThreadIds,
  ] = yield* Effect.all([
    tryFs(() => safeFileSize(config.dbPath)),
    tryFs(() => safeFileSize(`${config.dbPath}-wal`)),
    sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`.pipe(NodeSqliteClient.readOnly),
    sql<{ readonly page_size: number }>`PRAGMA page_size`.pipe(NodeSqliteClient.readOnly),
    sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`.pipe(NodeSqliteClient.readOnly),
    sql<{ readonly bytes: number }>`
      SELECT COALESCE(SUM(pgsize), 0) AS bytes
      FROM dbstat
      WHERE name IN (
        'orchestration_events',
        'orchestration_v2_events',
        'orchestration_command_receipts',
        'orchestration_v2_command_receipts'
      )
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows[0]?.bytes ?? 0),
      Effect.catch(() =>
        sql<{ readonly bytes: number }>`
          SELECT
            COALESCE(
              (
                SELECT SUM(
                  COALESCE(octet_length(payload_json), 0) +
                  COALESCE(octet_length(metadata_json), 0)
                )
                FROM orchestration_events
              ),
              0
            ) +
            COALESCE(
              (
                SELECT SUM(COALESCE(octet_length(payload_json), 0))
                FROM orchestration_v2_events
              ),
              0
            ) AS bytes
        `.pipe(
          NodeSqliteClient.readOnly,
          Effect.map((rows) => rows[0]?.bytes ?? 0),
          Effect.orElseSucceed(() => 0),
        ),
      ),
    ),
    sql<{
      readonly project_id: string;
      readonly title: string;
    }>`SELECT project_id, title FROM projection_projects`.pipe(
      NodeSqliteClient.readOnly,
      Effect.orElseSucceed(
        (): ReadonlyArray<{ readonly project_id: string; readonly title: string }> => [],
      ),
    ),
    sql<{
      readonly thread_id: string;
      readonly project_id: string;
      readonly title: string;
      readonly updated_at: string;
      readonly archived_at: string | null;
      readonly payload_json: string;
    }>`
      SELECT thread_id, project_id, title, updated_at, archived_at, payload_json
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
    `.pipe(NodeSqliteClient.readOnly),
    sql<{ readonly cnt: number }>`
      SELECT COUNT(*) AS cnt
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NOT NULL
    `.pipe(NodeSqliteClient.readOnly),
    sql<{
      readonly thread_id: string;
      readonly cnt: number;
      readonly bytes: number;
    }>`
      SELECT thread_id, COUNT(*) AS cnt, COALESCE(SUM(octet_length(payload_json)), 0) AS bytes
      FROM orchestration_v2_projection_messages
      GROUP BY thread_id
    `.pipe(NodeSqliteClient.readOnly),
    sql<{
      readonly thread_id: string;
      readonly cnt: number;
      readonly bytes: number;
    }>`
      SELECT thread_id, COUNT(*) AS cnt, COALESCE(SUM(octet_length(payload_json)), 0) AS bytes
      FROM orchestration_v2_projection_turn_items
      GROUP BY thread_id
    `.pipe(NodeSqliteClient.readOnly),
    tryFs(() => measureAttachmentBytesBySegment(config.attachmentsDir)),
    tryFs(() => bucketRoots(config)),
    fileProtection(),
    loadActiveThreadIds(),
  ]);

  const freelistCount = freelistRows[0]?.freelist_count ?? 0;
  const pageSize = pageSizeRows[0]?.page_size ?? 4096;
  const reclaimableBytes = freelistCount * pageSize;
  const incrementalVacuumEnabled = (autoVacuumRows[0]?.auto_vacuum ?? 0) === 2;
  const projectionBytes = Math.max(0, fileBytes - eventsBytes - reclaimableBytes);

  const projectNames = new Map(projectRows.map((row) => [row.project_id, row.title]));
  const messageStats = new Map(messageStatsRows.map((row) => [row.thread_id, row]));
  const turnItemStats = new Map(turnItemStatsRows.map((row) => [row.thread_id, row]));

  let activeThreadCount = 0;
  let archivedThreadCount = 0;
  const threads = threadRows
    .map((row) => {
      const archived = row.archived_at !== null;
      if (archived) archivedThreadCount++;
      else activeThreadCount++;
      const summary = parseThreadPayloadSummary(row.payload_json);
      const msg = messageStats.get(row.thread_id);
      const item = turnItemStats.get(row.thread_id);
      const segment = toSafeThreadAttachmentSegment(row.thread_id);
      const attachmentBytes = segment ? (attachmentBytesBySegment.get(segment) ?? 0) : 0;
      const estimatedBytes =
        (msg?.bytes ?? 0) + (item?.bytes ?? 0) + Buffer.byteLength(row.payload_json, "utf8");
      return {
        threadId: row.thread_id,
        title: row.title,
        projectId: row.project_id,
        projectName: projectNames.get(row.project_id) ?? row.project_id,
        archived,
        pinned: summary.pinned,
        active: summary.active || activeThreadIds.has(row.thread_id),
        isSubagent: summary.isSubagent,
        protectedAssistant: summary.protectedAssistant,
        messageCount: msg?.cnt ?? 0,
        turnItemCount: item?.cnt ?? 0,
        estimatedBytes,
        attachmentBytes,
        updatedAt: row.updated_at,
      };
    })
    .sort(
      (a, b) =>
        b.estimatedBytes + b.attachmentBytes - (a.estimatedBytes + a.attachmentBytes) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt) ||
        a.threadId.localeCompare(b.threadId),
    );

  const cutoff = sessionDataCutoff(now, SESSION_DATA_DEFAULT_DAYS);
  const buckets = yield* tryFs(async () => {
    const results = [];
    for (const id of bucketIds) {
      let totalBytes = 0;
      let cleanableBytes = 0;
      let itemCount = 0;
      let cleanableItemCount = 0;
      for await (const candidate of scanBucket(id, cutoff, protection, layout)) {
        itemCount++;
        totalBytes += candidate.bytes;
        if (candidate.eligible && id !== "file-transfer") {
          cleanableItemCount++;
          cleanableBytes += candidate.bytes;
        }
      }
      const [label, description] = bucketLabels[id];
      results.push({
        id,
        label,
        description,
        totalBytes,
        cleanableBytes,
        itemCount,
        cleanableItemCount,
        cleanable: id !== "file-transfer",
        olderThanDaysDefault: SESSION_DATA_DEFAULT_DAYS,
      });
    }
    return results;
  });

  const bucketsTotalBytes = buckets.reduce((sum, bucket) => sum + bucket.totalBytes, 0);

  return {
    scannedAt,
    totalBytes: fileBytes + walBytes + bucketsTotalBytes,
    database: {
      fileBytes,
      walBytes,
      reclaimableBytes,
      eventsBytes,
      projectionBytes,
      activeThreadCount,
      archivedThreadCount,
      deletedThreadCount: deletedCountRows[0]?.cnt ?? 0,
      incrementalVacuumEnabled,
    },
    buckets,
    threads,
    retention,
  };
});

const overviewCache = new WeakMap<
  SqlClient.SqlClient,
  WeakMap<SessionDataConfig, ReturnType<typeof readSessionDataOverview>>
>();

const invalidateSessionDataOverview = Effect.gen(function* () {
  overviewCache.delete(yield* SqlClient.SqlClient);
});

export const getSessionDataOverview = Effect.fn("SessionData.getOverview")(function* (
  config: SessionDataConfig,
) {
  const sql = yield* SqlClient.SqlClient;
  const cached = overviewCache.get(sql)?.get(config);
  if (cached) return yield* cached;

  const read = yield* Effect.cachedWithTTL(readSessionDataOverview(config), (exit) =>
    Exit.isSuccess(exit) ? "15 seconds" : 0,
  );
  const byConfig = overviewCache.get(sql) ?? new WeakMap();
  overviewCache.set(sql, byConfig);
  const sharedRead = byConfig.get(config) ?? read;
  byConfig.set(config, sharedRead);
  return yield* sharedRead;
});

function matchesArchiveCutoff(
  row: { readonly archived_at: string | null; readonly updated_at: string },
  archiveCutoff: number,
): boolean {
  if (row.archived_at === null) return false;
  const archivedMs = Date.parse(row.archived_at);
  const updatedMs = Date.parse(row.updated_at);
  if (!Number.isFinite(archivedMs) || !Number.isFinite(updatedMs)) return false;
  return Math.max(archivedMs, updatedMs) < archiveCutoff;
}

const loadLiveThreadDeletionState = Effect.fnUntraced(function* (threadId: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [threadRows, activeRows] = yield* Effect.all([
    sql<{
      readonly thread_id: string;
      readonly updated_at: string;
      readonly archived_at: string | null;
      readonly deleted_at: string | null;
      readonly payload_json: string;
    }>`
      SELECT thread_id, updated_at, archived_at, deleted_at, payload_json
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId}
    `.pipe(NodeSqliteClient.readOnly),
    sql<{ readonly active: number }>`
      SELECT 1 AS active FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId}
        AND status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
      UNION ALL
      SELECT 1 AS active FROM orchestration_v2_projection_runtime_requests
      WHERE thread_id = ${threadId}
        AND status IN ('pending', 'waiting')
      LIMIT 1
    `.pipe(NodeSqliteClient.readOnly),
  ]);
  const row = threadRows[0];
  if (!row || row.deleted_at !== null) return null;
  return {
    row,
    summary: parseThreadPayloadSummary(row.payload_json),
    hasActiveWork: activeRows.length > 0,
  };
});

export const deleteSessionDataThreads = Effect.fn("SessionData.deleteThreads")(function* (
  config: SessionDataConfig,
  input: SessionDataDeleteThreadsInput,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const orchestrator = yield* OrchestratorV2;
  const projectionMaintenance = yield* ProjectionMaintenanceV2;

  const requestedIds = new Set(input.threadIds ?? []);
  const archiveCutoff =
    input.archivedOlderThanDays === undefined
      ? null
      : sessionDataCutoff(now, input.archivedOlderThanDays);
  const archiveCutoffUtc = archiveCutoff === null ? undefined : DateTime.makeUnsafe(archiveCutoff);

  const [rows, activeThreadIds] = yield* Effect.all([
    sql<{
      readonly thread_id: string;
      readonly updated_at: string;
      readonly archived_at: string | null;
      readonly payload_json: string;
    }>`
      SELECT thread_id, updated_at, archived_at, payload_json
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
    `.pipe(NodeSqliteClient.readOnly),
    loadActiveThreadIds(),
  ]);

  const beforeAttachments = yield* tryFs(() =>
    measureAttachmentBytesBySegment(config.attachmentsDir),
  );

  let deletedCount = 0;
  let skippedCount = 0;
  let purgedRowCount = 0;
  const deletedSegments = new Set<string>();
  const candidates: Array<{
    readonly threadId: ThreadId;
    readonly matchesExplicit: boolean;
  }> = [];

  for (const row of rows) {
    const summary = parseThreadPayloadSummary(row.payload_json);
    const threadId = ThreadId.make(row.thread_id);
    const matchesExplicit = requestedIds.has(threadId);
    const matchesArchiveAge = archiveCutoff !== null && matchesArchiveCutoff(row, archiveCutoff);

    if (!matchesExplicit && !matchesArchiveAge) continue;
    if (summary.protectedAssistant) {
      skippedCount++;
      continue;
    }
    if (input.includeSubagentsOnly === true && !summary.isSubagent) {
      if (matchesExplicit) skippedCount++;
      continue;
    }
    if (summary.pinned || summary.active || activeThreadIds.has(row.thread_id)) {
      skippedCount++;
      continue;
    }
    candidates.push({ threadId, matchesExplicit });
  }

  for (const candidate of candidates) {
    // Re-read live thread state immediately before each deletion to prevent deleting a thread
    // that was unarchived, pinned, touched within the recent window, or resumed mid-batch.
    const live = yield* loadLiveThreadDeletionState(candidate.threadId);
    if (
      live === null ||
      live.summary.protectedAssistant ||
      live.summary.pinned ||
      live.summary.active ||
      live.hasActiveWork ||
      (input.includeSubagentsOnly === true && !live.summary.isSubagent) ||
      (!candidate.matchesExplicit &&
        (archiveCutoff === null || !matchesArchiveCutoff(live.row, archiveCutoff)))
    ) {
      skippedCount++;
      continue;
    }

    const cleanupGuard = {
      requireUnpinned: true,
      requireInactive: true,
      ...(input.includeSubagentsOnly === true ? { requireSubagent: true } : {}),
      ...(!candidate.matchesExplicit && archiveCutoffUtc !== undefined
        ? {
            requireArchivedBefore: archiveCutoffUtc,
            requireUpdatedBefore: archiveCutoffUtc,
          }
        : {}),
    };

    const dispatched = yield* orchestrator
      .dispatch({
        type: "thread.delete",
        commandId: CommandId.make(`session-data-delete:${NodeCrypto.randomUUID()}`),
        threadId: candidate.threadId,
        cleanupGuard,
      })
      .pipe(
        Effect.map((result) =>
          result.storedEvents === undefined
            ? true
            : result.storedEvents.some((entry) => entry.event.type === "thread.deleted"),
        ),
        Effect.orElseSucceed(() => false),
      );
    if (!dispatched) {
      skippedCount++;
      continue;
    }
    deletedCount++;
    const segment = toSafeThreadAttachmentSegment(candidate.threadId);
    if (segment) deletedSegments.add(segment);
    purgedRowCount += yield* projectionMaintenance
      .purgeDeletedThread(candidate.threadId)
      .pipe(Effect.orElseSucceed(() => 0));
  }

  let freedAttachmentBytes = 0;
  if (deletedSegments.size > 0) {
    const afterAttachments = yield* tryFs(() =>
      measureAttachmentBytesBySegment(config.attachmentsDir),
    );
    for (const segment of deletedSegments) {
      const before = beforeAttachments.get(segment) ?? 0;
      const after = afterAttachments.get(segment) ?? 0;
      freedAttachmentBytes += Math.max(0, before - after);
    }
  }

  yield* invalidateSessionDataOverview;
  return {
    ok: true as const,
    deletedCount,
    skippedCount,
    purgedRowCount,
    freedAttachmentBytes,
  };
});

export const compactSessionDatabase = Effect.fn("SessionData.compactDatabase")(function* (
  config: SessionDataConfig,
) {
  const sql = yield* SqlClient.SqlClient;
  const projectionMaintenance = yield* ProjectionMaintenanceV2;

  const beforeBytes =
    (yield* tryFs(() => safeFileSize(config.dbPath))) +
    (yield* tryFs(() => safeFileSize(`${config.dbPath}-wal`)));

  const pruned = yield* projectionMaintenance.pruneEventStore();
  const completedTurnItemDeleted = yield* pruneCompletedTurnItemHistory();
  const deletedEventCount = pruned.deletedEventCount + completedTurnItemDeleted;

  const [freelistBeforeRows, autoVacuumRows] = yield* Effect.all([
    sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`,
    sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`,
  ]);
  const freelistBefore = freelistBeforeRows[0]?.freelist_count ?? 0;
  const autoVacuum = autoVacuumRows[0]?.auto_vacuum ?? 0;

  let freelistAfter = freelistBefore;
  if (autoVacuum === 2) {
    const reclaimPage = sql`PRAGMA incremental_vacuum(1)`;
    while (freelistAfter > 0) {
      const previous = freelistAfter;
      // The SQLite driver steps once per PRAGMA, so one transaction batches up to 64 pages.
      yield* sql.withTransaction(Effect.repeat(reclaimPage, { times: Math.min(previous, 64) - 1 }));
      const rows = yield* sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`;
      freelistAfter = rows[0]?.freelist_count ?? previous;
      if (freelistAfter >= previous) break;
      yield* Effect.yieldNow;
    }
  }
  yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`.pipe(Effect.ignore);

  const afterBytes =
    (yield* tryFs(() => safeFileSize(config.dbPath))) +
    (yield* tryFs(() => safeFileSize(`${config.dbPath}-wal`)));

  yield* invalidateSessionDataOverview;
  return {
    ok: true as const,
    beforeBytes,
    afterBytes,
    freedBytes: Math.max(0, beforeBytes - afterBytes),
    deletedEventCount,
    purgedRowCount: pruned.purgedRowCount,
    reclaimedPages: Math.max(0, freelistBefore - freelistAfter),
  };
});
