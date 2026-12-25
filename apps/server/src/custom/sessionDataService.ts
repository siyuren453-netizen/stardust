import { heavyStorage, resolveHeavyDataDir } from "./heavyDataDir.ts";
// @effect-diagnostics nodeBuiltinImport:off - fixed, guarded storage roots and file metadata.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  CommandId,
  ThreadId,
  isDelegatedAppThread,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import { MCP_APP_OUTPUT_KEY } from "@t3tools/shared/mcpApp";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SafeMode from "../safeMode.ts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  threadHtmlRenderAttachmentIds,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { reclaimFreePages } from "../persistence/DatabaseStorage.ts";
import { ProjectionMaintenanceV2 } from "../orchestration-v2/ProjectionMaintenance.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  expandAntigravityProtection,
  readProtectedNativeIds,
} from "./antigravityCacheRetention.ts";
import { trimArchivedToolOutput } from "./archivedToolOutput.ts";
import {
  bucketRoots,
  checkedStat,
  cleanSessionDataBucketIds,
  fileCanBeCleaned,
  measureAttachmentBytesBySegment,
  providerSessionBucketIds,
  safeFileSize,
  scanBucket,
  sessionDataCutoff,
  sessionDataProtectedName,
  type CleanSessionDataBucketId,
  type FileProtection,
  type SessionDataBucketId,
  type SessionDataConfig,
} from "./sessionDataFsScan.ts";

export {
  providerSessionBucketIds,
  sessionDataCutoff,
  sessionDataProtectedName,
  type CleanSessionDataBucketId,
  type SessionDataBucketId,
  type SessionDataConfig,
};

export const SESSION_DATA_DEFAULT_DAYS = 7;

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
const decodeUnknownJson = Schema.decodeOption(Schema.fromJsonString(Schema.Unknown));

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

const fileProtection = Effect.fn("SessionData.fileProtection")(function* (
  brainRoots: ReadonlyArray<string>,
  scanAttachments = true,
) {
  const sql = yield* SqlClient.SqlClient;
  const manager = yield* ProviderSessionManagerV2;
  const [threads, native] = yield* Effect.all([
    sql<{
      id: ThreadId;
    }>`SELECT thread_id AS id FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL`.pipe(
      NodeSqliteClient.readOnly,
    ),
    readProtectedNativeIds(manager.isLive),
  ]);
  const attachmentIds = new Set<string>();
  if (scanAttachments) {
    const rows = yield* sql<{ thread_id: ThreadId; id: string | null; payload: string | null }>`
      WITH RECURSIVE visible(thread_id,through) AS (
        SELECT thread_id, 9223372036854775807 FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL
        UNION
        SELECT run.thread_id, run.ordinal FROM visible
          JOIN orchestration_v2_projection_threads child ON child.thread_id=visible.thread_id
          JOIN orchestration_v2_projection_context_transfers x ON x.target_thread_id=child.thread_id AND x.type='fork'
          JOIN orchestration_v2_projection_runs run ON run.run_id=json_extract(child.payload_json,'$.forkedFrom.runId')
            AND run.thread_id=x.source_thread_id
          WHERE json_extract(child.payload_json,'$.forkedFrom.type')='run'
            AND json_extract(child.payload_json,'$.forkedFrom.threadId')=x.source_thread_id
            AND json_extract(child.payload_json,'$.lineage.sideChat') IS NOT 1
      ), ranges AS (SELECT thread_id,MAX(through) AS through FROM visible GROUP BY thread_id)
      SELECT m.thread_id,json_extract(a.value,'$.id') AS id,NULL AS payload FROM ranges
        JOIN orchestration_v2_projection_messages m USING(thread_id)
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id,
        json_each(NULLIF(m.payload_json,''),'$.attachments') a WHERE COALESCE(r.ordinal,-1)<=ranges.through
      UNION ALL
      SELECT i.thread_id,json_extract(a.value,'$.id'),NULL FROM ranges
        JOIN orchestration_v2_projection_turn_items i USING(thread_id)
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id,
        json_each(NULLIF(i.payload_json,''),'$.questionAnswer.attachmentsByQuestionId') q,json_each(q.value) a
        WHERE i.type='user_input_request' AND COALESCE(r.ordinal,-1)<=ranges.through
      UNION ALL
      SELECT t.thread_id,json_extract(a.value,'$.id'),NULL FROM orchestration_v2_projection_threads t,
        json_each(NULLIF(t.payload_json,''),'$.guestShare.messages') m,json_each(m.value,'$.attachments') a
        WHERE t.deleted_at IS NULL AND json_extract(m.value,'$.status')='pending'
      UNION ALL
      SELECT i.thread_id,NULL,i.payload_json FROM ranges JOIN orchestration_v2_projection_turn_items i USING(thread_id)
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id
        WHERE i.type='dynamic_tool' AND COALESCE(r.ordinal,-1)<=ranges.through
          AND (i.payload_json LIKE '%htmlRender%' OR i.payload_json LIKE ${`%${MCP_APP_OUTPUT_KEY}%`} OR i.payload_json LIKE '%preview_recording_stop%')
    `.pipe(NodeSqliteClient.readOnly);
    for (const row of rows) {
      if (row.id) attachmentIds.add(row.id.toLowerCase());
      if (row.payload) {
        const parsed = decodeUnknownJson(row.payload);
        if (parsed._tag === "Some" && typeof parsed.value === "object" && parsed.value !== null) {
          const item = parsed.value as { toolName?: unknown; output?: unknown };
          for (const ref of threadHtmlRenderAttachmentIds(row.thread_id, [
            {
              toolName: typeof item.toolName === "string" ? item.toolName : null,
              output: item.output,
            },
          ])) {
            attachmentIds.add(ref.toLowerCase());
          }
        }
      }
    }
  }
  const antigravity = yield* tryFs(() =>
    expandAntigravityProtection(brainRoots, native.antigravity),
  );
  return {
    attachmentIds,
    nativeIds: [...antigravity, ...native.codex],
    attachmentSegments: new Set(
      threads.flatMap(({ id }) => toSafeThreadAttachmentSegment(id) ?? []),
    ),
  } satisfies FileProtection;
});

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
  if (yield* (yield* SafeMode.SafeMode).active) {
    return { ok: true as const, removedCount: 0, freedBytes: 0, skippedCount: selected.length };
  }
  const { location } = yield* heavyStorage(config.stateDir);
  const layout = yield* tryFs(() => bucketRoots(config, location.activePath));
  const cutoff = sessionDataCutoff(now, olderThanDays);
  const protection = yield* fileProtection(
    layout.roots["antigravity-brain"],
    selected.some((id) => id === "orphan-attachments" || id === "attachments"),
  );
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
          const current = yield* fileProtection(layout.roots["antigravity-brain"], false);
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

const eventsBytesCache = new WeakMap<
  SqlClient.SqlClient,
  { readonly key: string; readonly bytes: number }
>();

const readEventsWatermark = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const queryRange = <E>(
    query: Effect.Effect<ReadonlyArray<{ readonly mn: number; readonly mx: number }>, E>,
  ) =>
    query.pipe(
      Effect.map((rows) => `${rows[0]?.mn ?? 0}-${rows[0]?.mx ?? 0}`),
      Effect.orElseSucceed(() => "na"),
    );
  const parts = yield* Effect.all(
    [
      queryRange(
        sql<{ readonly mn: number; readonly mx: number }>`
          SELECT COALESCE(MIN(rowid), 0) AS mn, COALESCE(MAX(rowid), 0) AS mx
          FROM orchestration_events
        `.pipe(NodeSqliteClient.readOnly),
      ),
      queryRange(
        sql<{ readonly mn: number; readonly mx: number }>`
          SELECT COALESCE(MIN(rowid), 0) AS mn, COALESCE(MAX(rowid), 0) AS mx
          FROM orchestration_v2_events
        `.pipe(NodeSqliteClient.readOnly),
      ),
      queryRange(
        sql<{ readonly mn: number; readonly mx: number }>`
          SELECT COALESCE(MIN(rowid), 0) AS mn, COALESCE(MAX(rowid), 0) AS mx
          FROM orchestration_command_receipts
        `.pipe(NodeSqliteClient.readOnly),
      ),
      queryRange(
        sql<{ readonly mn: number; readonly mx: number }>`
          SELECT COALESCE(MIN(rowid), 0) AS mn, COALESCE(MAX(rowid), 0) AS mx
          FROM orchestration_v2_command_receipts
        `.pipe(NodeSqliteClient.readOnly),
      ),
    ],
    { concurrency: "unbounded" },
  );
  return parts.join("|");
});

const readEventsBytes = Effect.fnUntraced(function* (fileBytes: number, freelistCount: number) {
  const sql = yield* SqlClient.SqlClient;
  const key = `${yield* readEventsWatermark()}|${fileBytes}|${freelistCount}`;
  const cached = eventsBytesCache.get(sql);
  if (cached && cached.key === key) return cached.bytes;
  // Per-table dbstat predicates avoid a full-DB page scan on multi-GB SQLite files.
  const bytes = yield* sql<{ readonly bytes: number }>`
    SELECT
      COALESCE((SELECT SUM(pgsize) FROM dbstat WHERE name = 'orchestration_events'), 0) +
      COALESCE((SELECT SUM(pgsize) FROM dbstat WHERE name = 'orchestration_v2_events'), 0) +
      COALESCE((SELECT SUM(pgsize) FROM dbstat WHERE name = 'orchestration_command_receipts'), 0) +
      COALESCE((SELECT SUM(pgsize) FROM dbstat WHERE name = 'orchestration_v2_command_receipts'), 0) AS bytes
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => rows[0]?.bytes ?? 0),
    Effect.catch(() =>
      sql<{ readonly bytes: number }>`
        SELECT
          COALESCE((SELECT SUM(COALESCE(octet_length(payload_json), 0) + COALESCE(octet_length(metadata_json), 0)) FROM orchestration_events), 0) +
          COALESCE((SELECT SUM(COALESCE(octet_length(payload_json), 0)) FROM orchestration_v2_events), 0) AS bytes
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) => rows[0]?.bytes ?? 0),
        Effect.orElseSucceed(() => 0),
      ),
    ),
  );
  eventsBytesCache.set(sql, { key, bytes });
  return bytes;
});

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

  const location = yield* tryFs(() => resolveHeavyDataDir(config.stateDir, settings.heavyDataDir));
  const layout = yield* tryFs(() => bucketRoots(config, location.activePath));
  const [protection, fileBytes, walBytes, freelistRows, pageSizeRows, autoVacuumRows] =
    yield* Effect.all(
      [
        fileProtection(layout.roots["antigravity-brain"]),
        tryFs(() => safeFileSize(config.dbPath)),
        tryFs(() => safeFileSize(`${config.dbPath}-wal`)),
        sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`.pipe(
          NodeSqliteClient.readOnly,
        ),
        sql<{ readonly page_size: number }>`PRAGMA page_size`.pipe(NodeSqliteClient.readOnly),
        sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`.pipe(NodeSqliteClient.readOnly),
      ],
      { concurrency: "unbounded" },
    );
  const cutoff = sessionDataCutoff(now, SESSION_DATA_DEFAULT_DAYS);
  const freelistCount = freelistRows[0]?.freelist_count ?? 0;

  const attachmentBytesBySegment = new Map<string, number>();
  const [
    eventsBytes,
    projectRows,
    threadRows,
    deletedCountRows,
    messageStatsRows,
    turnItemStatsRows,
    activeThreadIds,
    buckets,
  ] = yield* Effect.all(
    [
      readEventsBytes(fileBytes, freelistCount),
      sql<{ readonly project_id: string; readonly title: string }>`
        SELECT project_id, title FROM projection_projects
      `.pipe(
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
        SELECT COUNT(*) AS cnt FROM orchestration_v2_projection_threads WHERE deleted_at IS NOT NULL
      `.pipe(NodeSqliteClient.readOnly),
      sql<{ readonly thread_id: string; readonly cnt: number; readonly bytes: number }>`
        SELECT thread_id, COUNT(*) AS cnt, COALESCE(SUM(octet_length(payload_json)), 0) AS bytes
        FROM orchestration_v2_projection_messages
        GROUP BY thread_id
      `.pipe(NodeSqliteClient.readOnly),
      sql<{ readonly thread_id: string; readonly cnt: number; readonly bytes: number }>`
        SELECT thread_id, COUNT(*) AS cnt, COALESCE(SUM(octet_length(payload_json)), 0) AS bytes
        FROM orchestration_v2_projection_turn_items
        GROUP BY thread_id
      `.pipe(NodeSqliteClient.readOnly),
      loadActiveThreadIds(),
      tryFs(() =>
        Promise.all(
          bucketIds.map(async (id) => {
            let totalBytes = 0;
            let cleanableBytes = 0;
            let itemCount = 0;
            let cleanableItemCount = 0;
            const summary = { incomplete: false, attachmentBytesBySegment };
            for await (const candidate of scanBucket(id, cutoff, protection, layout, summary)) {
              itemCount++;
              totalBytes += candidate.bytes;
              if (candidate.eligible && id !== "file-transfer") {
                cleanableItemCount++;
                cleanableBytes += candidate.bytes;
              }
            }
            const [label, description] = bucketLabels[id];
            return {
              id,
              label,
              description,
              totalBytes,
              cleanableBytes,
              itemCount,
              cleanableItemCount,
              ...(summary.incomplete ? { incomplete: true } : {}),
              cleanable: id !== "file-transfer",
              olderThanDaysDefault: SESSION_DATA_DEFAULT_DAYS,
            };
          }),
        ),
      ),
    ],
    { concurrency: "unbounded" },
  );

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

  const breakdown = yield* sql<{
    name: string;
    bytes: number;
    kind: string;
  }>`SELECT d.name, d.pgsize AS bytes, s.type AS kind
    FROM dbstat('main',1) d JOIN sqlite_schema s ON s.name = d.name
    WHERE s.type='index' OR d.name IN ('orchestration_v2_projection_turn_items','orchestration_v2_projection_nodes',
      'orchestration_events','orchestration_command_receipts','orchestration_v2_events','orchestration_v2_command_receipts','orchestration_v2_projection_messages')`.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => {
      const sizes = new Map(rows.map((row) => [row.name, row.bytes]));
      const bytes = (name: string) => sizes.get(name) ?? 0;
      return {
        turnItemsBytes: bytes("orchestration_v2_projection_turn_items"),
        nodesBytes: bytes("orchestration_v2_projection_nodes"),
        eventsBytes: bytes("orchestration_events") + bytes("orchestration_command_receipts"),
        legacyEventsBytes:
          bytes("orchestration_v2_events") + bytes("orchestration_v2_command_receipts"),
        messagesBytes: bytes("orchestration_v2_projection_messages"),
        indexesBytes: rows.reduce((sum, row) => sum + (row.kind === "index" ? row.bytes : 0), 0),
        freelistBytes: reclaimableBytes,
      };
    }),
    Effect.orElseSucceed(() => undefined),
  );
  const bucketsTotalBytes = buckets.reduce((sum, bucket) => sum + bucket.totalBytes, 0);

  return {
    heavyDataDir: location,
    reclaimScheduled: yield* tryFs(() =>
      NodeFSP.stat(NodePath.join(NodePath.dirname(config.dbPath), "reclaim-requested")).then(
        (st) => st.isFile(),
        (error) => {
          if (error.code === "ENOENT") return false;
          throw error;
        },
      ),
    ),
    scannedAt,
    totalBytes: fileBytes + walBytes + bucketsTotalBytes,
    database: {
      ...(breakdown && { breakdown }),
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

const OVERVIEW_FRESH_MS = 2 * 60_000;
const OVERVIEW_STALE_MS = 15 * 60_000;

type SessionDataOverview = Effect.Success<ReturnType<typeof readSessionDataOverview>>;
type SessionDataOverviewError = Effect.Error<ReturnType<typeof readSessionDataOverview>>;

interface OverviewCacheEntry {
  value: SessionDataOverview | null;
  updatedAtMs: number;
  inflight: Deferred.Deferred<SessionDataOverview, SessionDataOverviewError> | null;
}

interface SqlOverviewCache {
  generation: number;
  byConfig: WeakMap<SessionDataConfig, OverviewCacheEntry>;
}

const overviewCache = new WeakMap<SqlClient.SqlClient, SqlOverviewCache>();

export const invalidateSessionDataOverview = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  eventsBytesCache.delete(sql);
  const bucket = overviewCache.get(sql);
  if (bucket) {
    bucket.generation++;
    bucket.byConfig = new WeakMap();
  }
});

const startOverviewRefresh = Effect.fnUntraced(function* (
  bucket: SqlOverviewCache,
  entry: OverviewCacheEntry,
  config: SessionDataConfig,
) {
  const deferred = yield* Deferred.make<SessionDataOverview, SessionDataOverviewError>();
  const startGeneration = bucket.generation;
  entry.inflight = deferred;
  yield* readSessionDataOverview(config).pipe(
    Effect.exit,
    Effect.flatMap((exit) =>
      Effect.gen(function* () {
        if (entry.inflight === deferred) entry.inflight = null;
        if (Exit.isSuccess(exit) && bucket.generation === startGeneration) {
          entry.value = exit.value;
          entry.updatedAtMs = yield* Clock.currentTimeMillis;
        }
        yield* Deferred.done(deferred, exit);
      }),
    ),
    Effect.forkScoped,
  );
  return deferred;
});

export const getSessionDataOverview = Effect.fn("SessionData.getOverview")(function* (
  config: SessionDataConfig,
  options?: { readonly forceRefresh?: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  let bucket = overviewCache.get(sql);
  if (!bucket) {
    bucket = { generation: 0, byConfig: new WeakMap() };
    overviewCache.set(sql, bucket);
  }
  let entry = bucket.byConfig.get(config);
  if (!entry) {
    entry = { value: null, updatedAtMs: 0, inflight: null };
    bucket.byConfig.set(config, entry);
  }

  const now = yield* Clock.currentTimeMillis;
  if (!options?.forceRefresh && entry.value !== null) {
    const age = now - entry.updatedAtMs;
    if (age >= 0 && age < OVERVIEW_FRESH_MS) return entry.value;
    if (age >= 0 && age < OVERVIEW_STALE_MS) {
      if (!entry.inflight) {
        yield* startOverviewRefresh(bucket, entry, config);
      }
      return entry.value;
    }
  }

  const deferred = entry.inflight ?? (yield* startOverviewRefresh(bucket, entry, config));
  return yield* Deferred.await(deferred);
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

  const pruned = yield* projectionMaintenance.pruneEventStore(Effect.void, { immediate: true });
  const trimmedArchivedItems = yield* trimArchivedToolOutput(
    yield* Clock.currentTimeMillis,
    Effect.void,
    1,
  );
  const deletedEventCount = pruned.deletedEventCount;

  const [freelistBeforeRows, autoVacuumRows] = yield* Effect.all([
    sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`,
    sql<{ readonly auto_vacuum: number }>`PRAGMA auto_vacuum`,
  ]);
  const freelistBefore = freelistBeforeRows[0]?.freelist_count ?? 0;
  const autoVacuum = autoVacuumRows[0]?.auto_vacuum ?? 0;

  const freelistAfter =
    autoVacuum === 2
      ? yield* reclaimFreePages(sql, freelistBefore, Math.ceil(freelistBefore / 64))
      : freelistBefore;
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
    purgedRowCount: pruned.purgedRowCount + trimmedArchivedItems,
    reclaimedPages: Math.max(0, freelistBefore - freelistAfter),
  };
});
