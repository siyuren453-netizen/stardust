import * as Schema from "effect/Schema";

import { formatBytes } from "../lib/formatBytes";
import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

const BucketId = Schema.Literals([
  "antigravity-conversations",
  "antigravity-brain",
  "antigravity-tmp",
  "codex-cache",
  "attachments",
  "logs",
  "file-transfer",
]);
export type SessionDataBucketId = typeof BucketId.Type;
export type CleanableSessionDataBucketId =
  | Exclude<SessionDataBucketId, "attachments" | "file-transfer">
  | "orphan-attachments";

export function getCleanableSessionDataBucketId(
  bucket: SessionDataBucket,
): CleanableSessionDataBucketId | null {
  if (!bucket.cleanable || bucket.id === "file-transfer") return null;
  return bucket.id === "attachments" ? "orphan-attachments" : bucket.id;
}

const Thread = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  projectId: Schema.String,
  projectName: Schema.String,
  archived: Schema.Boolean,
  pinned: Schema.Boolean,
  active: Schema.Boolean,
  isSubagent: Schema.Boolean,
  protectedAssistant: Schema.optional(Schema.Boolean),
  messageCount: Schema.Number,
  turnItemCount: Schema.Number,
  estimatedBytes: Schema.Number,
  attachmentBytes: Schema.Number,
  updatedAt: Schema.String,
});
export type SessionDataThread = typeof Thread.Type;

const Bucket = Schema.Struct({
  id: BucketId,
  label: Schema.String,
  description: Schema.String,
  totalBytes: Schema.Number,
  cleanableBytes: Schema.Number,
  itemCount: Schema.Number,
  cleanableItemCount: Schema.Number,
  cleanable: Schema.Boolean,
  olderThanDaysDefault: Schema.Number,
});
export type SessionDataBucket = typeof Bucket.Type;

const RetentionDays = Schema.NullOr(Schema.Number);
const Overview = Schema.Struct({
  scannedAt: Schema.String,
  totalBytes: Schema.Number,
  database: Schema.Struct({
    fileBytes: Schema.Number,
    walBytes: Schema.Number,
    reclaimableBytes: Schema.Number,
    eventsBytes: Schema.Number,
    projectionBytes: Schema.Number,
    activeThreadCount: Schema.Number,
    archivedThreadCount: Schema.Number,
    deletedThreadCount: Schema.Number,
    incrementalVacuumEnabled: Schema.Boolean,
  }),
  buckets: Schema.Array(Bucket),
  threads: Schema.Array(Thread),
  retention: Schema.Struct({
    archivedThreadsAfterDays: RetentionDays,
    providerSessionDataAfterDays: RetentionDays,
    logsAfterDays: RetentionDays,
    browserArtifactsAfterDays: RetentionDays,
  }),
});
export type SessionDataOverview = typeof Overview.Type;

const DeletedThreads = Schema.Struct({
  ok: Schema.Literal(true),
  deletedCount: Schema.Number,
  skippedCount: Schema.Number,
  purgedRowCount: Schema.Number,
  freedAttachmentBytes: Schema.Number,
});
const CompactedDatabase = Schema.Struct({
  ok: Schema.Literal(true),
  beforeBytes: Schema.Number,
  afterBytes: Schema.Number,
  freedBytes: Schema.Number,
  deletedEventCount: Schema.Number,
  purgedRowCount: Schema.Number,
  reclaimedPages: Schema.Number,
});
const CleanedProviderData = Schema.Struct({
  ok: Schema.Literal(true),
  removedCount: Schema.Number,
  freedBytes: Schema.Number,
  skippedCount: Schema.Number,
});

interface RequestOptions {
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

async function requestSessionData<A>(
  connection: CustomServerConnection,
  action: "overview" | "delete-threads" | "compact-database" | "clean-provider-data",
  schema: Schema.Decoder<A>,
  options: RequestOptions | undefined,
  input?: object,
): Promise<A> {
  const response = await fetchCustomApi({
    connection,
    pathname: `/api/custom/session-data/${action}`,
    method: input === undefined ? "GET" : "POST",
    includeJsonContentType: input !== undefined,
    body: input === undefined ? undefined : JSON.stringify(input),
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("登录状态已失效，请重新连接主机。");
    if (response.status === 403) throw new Error("当前连接没有权限执行这项操作。");
    if (response.status === 404) throw new Error("这台主机暂不支持会话数据管理，请更新主机端。");
    throw new Error(`主机操作失败（${response.status}），请刷新占用后再试。`);
  }

  try {
    return Schema.decodeUnknownSync(schema)(await response.json());
  } catch {
    throw new Error("主机返回的数据格式不正确，请刷新占用后再试。");
  }
}

export function fetchSessionDataOverview(
  connection: CustomServerConnection,
  options?: RequestOptions,
) {
  return requestSessionData(connection, "overview", Overview, options);
}

export function deleteSessionDataThreads(
  connection: CustomServerConnection,
  input: {
    readonly threadIds?: readonly string[];
    readonly archivedOlderThanDays?: number;
    readonly includeSubagentsOnly?: boolean;
  },
  options?: RequestOptions,
) {
  if (!input.threadIds?.length && input.archivedOlderThanDays === undefined) {
    throw new Error("请先选择要删除的会话或归档天数。");
  }
  return requestSessionData(connection, "delete-threads", DeletedThreads, options, input);
}

export function compactSessionDatabase(
  connection: CustomServerConnection,
  options?: RequestOptions,
) {
  return requestSessionData(connection, "compact-database", CompactedDatabase, options, {});
}

export function cleanProviderSessionData(
  connection: CustomServerConnection,
  input: {
    readonly bucketIds: readonly CleanableSessionDataBucketId[];
    readonly olderThanDays?: number;
  },
  options?: RequestOptions,
) {
  if (input.bucketIds.length === 0) throw new Error("没有可清理的数据项。");
  return requestSessionData(connection, "clean-provider-data", CleanedProviderData, options, input);
}

export function formatSessionDataBytes(bytes: number): string {
  return formatBytes(Number.isFinite(bytes) ? Math.max(0, Math.round(bytes)) : 0);
}

export type SessionDataThreadFilter = "all" | "archived" | "subagents";

export function filterSessionDataThreads(
  threads: readonly SessionDataThread[],
  filter: SessionDataThreadFilter,
) {
  return threads
    .filter(
      (thread) => filter === "all" || (filter === "archived" ? thread.archived : thread.isSubagent),
    )
    .sort(
      (left, right) =>
        right.estimatedBytes +
          right.attachmentBytes -
          (left.estimatedBytes + left.attachmentBytes) ||
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.threadId.localeCompare(right.threadId),
    );
}

export function isSessionDataThreadProtected(thread: SessionDataThread): boolean {
  return thread.pinned || thread.active || thread.protectedAssistant === true;
}

export const SUBAGENT_ARCHIVES_API_PATH = "/api/custom/subagent-archives";
export const SUBAGENT_ARCHIVE_ACTION_API_PATH = "/api/custom/subagent-archives/archive";
export const SUBAGENT_RESTORE_ACTION_API_PATH = "/api/custom/subagent-archives/restore";
export const SUBAGENT_DELETE_ACTION_API_PATH = "/api/custom/subagent-archives/delete";

const SubagentArchiveSourceKindSchema = Schema.Literals(["antigravity-brain", "scratch"]);
export type SubagentArchiveSourceKind = typeof SubagentArchiveSourceKindSchema.Type;

const SubagentArchiveCandidateSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sourceKind: SubagentArchiveSourceKindSchema,
  path: Schema.String,
  fileCount: Schema.Number,
  totalBytes: Schema.Number,
  modifiedAt: Schema.String,
  ageDays: Schema.Number,
});
export type SubagentArchiveCandidate = typeof SubagentArchiveCandidateSchema.Type;

const SubagentArchiveEntrySchema = Schema.Struct({
  id: Schema.String,
  originalPath: Schema.String,
  name: Schema.String,
  sourceKind: SubagentArchiveSourceKindSchema,
  archivedAt: Schema.String,
  fileCount: Schema.Number,
  totalBytes: Schema.Number,
  sha256Sample: Schema.String,
  originalExists: Schema.Boolean,
});
export type SubagentArchiveEntry = typeof SubagentArchiveEntrySchema.Type;

const SubagentArchivesOverviewSchema = Schema.Struct({
  scannedAt: Schema.String,
  staleAfterDays: Schema.Number,
  candidates: Schema.Array(SubagentArchiveCandidateSchema),
  archives: Schema.Array(SubagentArchiveEntrySchema),
});
export type SubagentArchivesOverview = typeof SubagentArchivesOverviewSchema.Type;
const decodeSubagentArchivesOverview = Schema.decodeUnknownSync(SubagentArchivesOverviewSchema);

export interface DeleteSubagentArchiveResult {
  readonly archiveId: string;
  readonly freedBytes: number;
  readonly fileCount: number;
}

function readArchiveErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim().length > 0) {
    return record.error.trim();
  }
  return null;
}

export async function fetchSubagentArchives(
  connection: CustomServerConnection,
  options?: RequestOptions,
): Promise<SubagentArchivesOverview> {
  const response = await fetchCustomApi({
    connection,
    pathname: SUBAGENT_ARCHIVES_API_PATH,
    method: "GET",
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("登录状态已失效，请重新连接主机。");
    if (response.status === 403) throw new Error("当前连接没有权限查看子代理归档。");
    if (response.status === 404) throw new Error("这台主机暂不支持子代理归档管理，请更新主机端。");
    throw new Error(`读取子代理归档失败（${response.status}）。`);
  }
  try {
    return decodeSubagentArchivesOverview(await response.json());
  } catch {
    throw new Error("主机返回的子代理归档格式不正确。");
  }
}

export async function archiveSubagentCandidate(
  connection: CustomServerConnection,
  candidateId: string,
  options?: RequestOptions,
): Promise<void> {
  const response = await fetchCustomApi({
    connection,
    pathname: SUBAGENT_ARCHIVE_ACTION_API_PATH,
    method: "POST",
    includeJsonContentType: true,
    body: JSON.stringify({ candidateId }),
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(readArchiveErrorMessage(body) ?? `归档子代理目录失败（${response.status}）。`);
  }
}

export async function restoreSubagentArchive(
  connection: CustomServerConnection,
  archiveId: string,
  options?: RequestOptions,
): Promise<void> {
  const response = await fetchCustomApi({
    connection,
    pathname: SUBAGENT_RESTORE_ACTION_API_PATH,
    method: "POST",
    includeJsonContentType: true,
    body: JSON.stringify({ archiveId }),
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(readArchiveErrorMessage(body) ?? `还原归档失败（${response.status}）。`);
  }
}

export async function deleteSubagentArchive(
  connection: CustomServerConnection,
  archiveId: string,
  options?: RequestOptions,
): Promise<DeleteSubagentArchiveResult> {
  const response = await fetchCustomApi({
    connection,
    pathname: SUBAGENT_DELETE_ACTION_API_PATH,
    method: "POST",
    includeJsonContentType: true,
    body: JSON.stringify({ archiveId }),
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("登录状态已失效，请重新连接主机。");
    if (response.status === 403) throw new Error("当前连接没有权限永久删除归档。");
    if (response.status === 404) {
      throw new Error("当前主机暂不支持永久删除归档，请更新主机端。");
    }
    const body = await response.json().catch(() => null);
    throw new Error(readArchiveErrorMessage(body) ?? `永久删除归档失败（${response.status}）。`);
  }
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const deleted =
    payload && typeof payload.deleted === "object" && payload.deleted !== null
      ? (payload.deleted as Record<string, unknown>)
      : null;
  const rawBytes =
    typeof payload?.freedBytes === "number"
      ? payload.freedBytes
      : typeof deleted?.totalBytes === "number"
        ? deleted.totalBytes
        : 0;
  const rawFiles =
    typeof payload?.deletedFiles === "number"
      ? payload.deletedFiles
      : typeof deleted?.fileCount === "number"
        ? deleted.fileCount
        : 0;
  return {
    archiveId:
      typeof payload?.archiveId === "string"
        ? payload.archiveId
        : typeof deleted?.id === "string"
          ? deleted.id
          : archiveId,
    freedBytes: Number.isFinite(rawBytes) ? Math.max(0, Math.round(rawBytes)) : 0,
    fileCount: Number.isFinite(rawFiles) ? Math.max(0, Math.round(rawFiles)) : 0,
  };
}

export function estimateSessionDataThreadBytes(threads: readonly SessionDataThread[]) {
  return threads.reduce(
    (total, thread) => {
      if (!isSessionDataThreadProtected(thread)) {
        total.estimatedBytes += thread.estimatedBytes;
        total.attachmentBytes += thread.attachmentBytes;
      }
      return total;
    },
    { estimatedBytes: 0, attachmentBytes: 0 },
  );
}

export function estimateCleanableBucketBytes(bucket: SessionDataBucket, olderThanDays: number) {
  if (getCleanableSessionDataBucketId(bucket) === null) return 0;
  return bucket.olderThanDaysDefault === olderThanDays ? bucket.cleanableBytes : null;
}
