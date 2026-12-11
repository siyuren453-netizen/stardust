// @effect-diagnostics nodeBuiltinImport:off - bounded read-only discovery of Antigravity profile directories for live Swarm member sync.
import * as Input from "./customInput.ts";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import {
  readAntigravitySwarmLiveMembers,
  type AntigravitySwarmLiveMember,
} from "../provider/acp/AntigravityChildWork.ts";

export const SUBAGENT_STATUSES_PATH = "/api/custom/subagent-statuses";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const MAX_NESTING_DEPTH = 8;
const DEFAULT_SWARM_RECONCILE_WINDOW_MS = 6 * 60 * 60 * 1_000;
const DEFAULT_SWARM_CACHE_TTL_MS = 5_000;
const PROFILE_DIR_CACHE_TTL_MS = 30_000;
const MAX_SWARM_CACHE_ENTRIES = 128;
const MAX_RECONCILE_PARENTS = 16;
const validStatusQuery = Input.queryValidator({
  rootThreadId: Input.optionalString(256),
  limit: Input.queryInteger(1, MAX_LIMIT),
});
const MAX_ANTIGRAVITY_PROFILES = 64;
const ACTIVE_SUBAGENT_STATUSES = new Set(["pending", "starting", "running", "waiting"]);
const JSON_HEADERS = { "cache-control": "no-store" } as const;

type SwarmLiveMemberSummary = Pick<
  AntigravitySwarmLiveMember,
  "name" | "nativeTaskIds" | "running"
>;

export interface SubagentStatusRouteOptions {
  readonly antigravityProfileDirectories?: ReadonlyArray<string> | undefined;
  readonly swarmReconcileWindowMs?: number | undefined;
  readonly swarmCacheTtlMs?: number | undefined;
  readonly readSwarmLiveMembers?:
    | ((input: {
        readonly profileDirectory: string;
        readonly rootSessionId: string;
      }) => Effect.Effect<ReadonlyArray<SwarmLiveMemberSummary>>)
    | undefined;
}

export interface SubagentStatusEntry {
  readonly subagentId: string;
  readonly parentThreadId: string;
  readonly childThreadId: string;
  readonly origin: string;
  readonly status: string;
  readonly title: string | null;
  readonly role: string | null;
  readonly providerInstanceId: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string;
  readonly depth: number;
  readonly parentSubagentId: string | null;
}

export interface SubagentStatusesResponse {
  readonly scannedAt: string;
  readonly subagents: ReadonlyArray<SubagentStatusEntry>;
}

interface SubagentProjectionRow {
  readonly subagent_id: string;
  readonly thread_id: string;
  readonly child_thread_id: string | null;
  readonly origin: string;
  readonly status: string;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly updated_at: string;
  readonly driver: string | null;
  readonly provider_instance_id: string | null;
  readonly payload_json: string | null;
}

class SubagentStatusQueryError {
  readonly _tag = "SubagentStatusQueryError";
  readonly cause: unknown;
  constructor(cause: unknown) {
    this.cause = cause;
  }
}

function clampLimit(raw: string | null): number {
  if (raw === null || raw.trim().length === 0) return DEFAULT_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, parsed));
}

function readOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parsePayloadMeta(raw: string | null): {
  readonly title: string | null;
  readonly role: string | null;
  readonly nativeTaskId: string | null;
} {
  if (!raw || raw.trim().length === 0) {
    return { title: null, role: null, nativeTaskId: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { title: null, role: null, nativeTaskId: null };
    }
    const record = parsed as Record<string, unknown>;
    const nativeRef =
      typeof record.nativeTaskRef === "object" &&
      record.nativeTaskRef !== null &&
      !Array.isArray(record.nativeTaskRef)
        ? (record.nativeTaskRef as Record<string, unknown>)
        : null;
    return {
      title: readOptionalString(record.title),
      role: readOptionalString(record.role),
      nativeTaskId: nativeRef === null ? null : readOptionalString(nativeRef.nativeId),
    };
  } catch {
    return { title: null, role: null, nativeTaskId: null };
  }
}

async function discoverAntigravityProfileDirs(
  stateDir: string | undefined,
  explicitDirs: ReadonlyArray<string> | undefined,
): Promise<ReadonlyArray<string>> {
  const dirs = new Set<string>();
  for (const dir of explicitDirs ?? []) {
    const trimmed = dir.trim();
    if (trimmed.length > 0) dirs.add(NodePath.resolve(trimmed));
  }
  if (stateDir !== undefined && stateDir.trim().length > 0) {
    const providerRoot = NodePath.join(NodePath.resolve(stateDir), "providers", "antigravity");
    const entries = await NodeFSP.readdir(providerRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (dirs.size >= MAX_ANTIGRAVITY_PROFILES) break;
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      dirs.add(NodePath.join(providerRoot, entry.name));
    }
  }
  return [...dirs];
}

function matchesSwarmLiveMember(
  entry: { readonly title: string | null; readonly nativeTaskId: string | null },
  member: SwarmLiveMemberSummary,
): boolean {
  if (entry.nativeTaskId !== null && member.nativeTaskIds.includes(entry.nativeTaskId)) {
    return true;
  }
  if (entry.title !== null) {
    const normalizedTitle = entry.title.trim().replace(/^@/, "").toLowerCase();
    if (normalizedTitle.length > 0 && normalizedTitle === member.name.trim().toLowerCase()) {
      return true;
    }
  }
  return false;
}

function encodeStringArrayJson(values: ReadonlyArray<string>): string {
  return JSON.stringify(values);
}

function jsonError(status: number, error: string, code: string) {
  return HttpServerResponse.jsonUnsafe({ error, code }, { status, headers: JSON_HEADERS });
}

interface InternalSubagentEntry extends Omit<SubagentStatusEntry, "depth" | "parentSubagentId"> {
  readonly driver: string | null;
  readonly nativeTaskId: string | null;
}

function appendUniqueRows(
  rows: ReadonlyArray<SubagentProjectionRow>,
  seenChildThreadIds: Set<string>,
  target: InternalSubagentEntry[],
): void {
  for (const row of rows) {
    const childThreadId = readOptionalString(row.child_thread_id);
    if (!childThreadId || seenChildThreadIds.has(childThreadId)) {
      continue;
    }
    seenChildThreadIds.add(childThreadId);
    const meta = parsePayloadMeta(row.payload_json);
    target.push({
      subagentId: row.subagent_id,
      parentThreadId: row.thread_id,
      childThreadId,
      origin: row.origin,
      status: row.status,
      title: meta.title,
      role: meta.role,
      providerInstanceId: readOptionalString(row.provider_instance_id),
      startedAt: readOptionalString(row.started_at),
      completedAt: readOptionalString(row.completed_at),
      updatedAt: row.updated_at,
      driver: readOptionalString(row.driver),
      nativeTaskId: meta.nativeTaskId,
    });
  }
}

function resolveHierarchyMeta(
  entries: ReadonlyArray<InternalSubagentEntry>,
): ReadonlyMap<string, { readonly depth: number; readonly parentSubagentId: string | null }> {
  const byChildThreadId = new Map<string, InternalSubagentEntry>();
  for (const entry of entries) {
    byChildThreadId.set(entry.childThreadId, entry);
  }
  const metaByChild = new Map<
    string,
    { readonly depth: number; readonly parentSubagentId: string | null }
  >();
  for (const entry of entries) {
    const directParent = byChildThreadId.get(entry.parentThreadId) ?? null;
    let depth = 1;
    let cursor = directParent;
    const visited = new Set<string>([entry.childThreadId]);
    while (cursor !== null && depth < MAX_NESTING_DEPTH) {
      if (visited.has(cursor.childThreadId)) break;
      visited.add(cursor.childThreadId);
      depth += 1;
      cursor = byChildThreadId.get(cursor.parentThreadId) ?? null;
    }
    metaByChild.set(entry.childThreadId, {
      depth,
      parentSubagentId: directParent?.subagentId ?? null,
    });
  }
  return metaByChild;
}

function parseTimestampMs(
  entry: Pick<InternalSubagentEntry, "updatedAt" | "completedAt" | "startedAt">,
): number {
  for (const raw of [entry.updatedAt, entry.completedAt, entry.startedAt]) {
    if (raw === null) continue;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.NaN;
}

export function createSubagentStatusRouteLayer(options?: SubagentStatusRouteOptions) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const serverConfig = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
      const swarmReconcileWindowMs = Math.max(
        1_000,
        Math.trunc(options?.swarmReconcileWindowMs ?? DEFAULT_SWARM_RECONCILE_WINDOW_MS),
      );
      const swarmCacheTtlMs = Math.max(
        0,
        Math.trunc(options?.swarmCacheTtlMs ?? DEFAULT_SWARM_CACHE_TTL_MS),
      );
      const readLiveMembers = options?.readSwarmLiveMembers ?? readAntigravitySwarmLiveMembers;
      let cachedProfileDirs: {
        readonly expiresAtMs: number;
        readonly dirs: ReadonlyArray<string>;
      } | null = null;
      const liveSwarmCache = new Map<
        string,
        { readonly expiresAtMs: number; readonly members: ReadonlyArray<SwarmLiveMemberSummary> }
      >();

      const getProfileDirs = Effect.fn("SubagentStatusRoute.getProfileDirs")(function* (
        nowMs: number,
      ) {
        if (cachedProfileDirs !== null && nowMs < cachedProfileDirs.expiresAtMs) {
          return cachedProfileDirs.dirs;
        }
        const dirs = yield* Effect.promise(() =>
          discoverAntigravityProfileDirs(
            serverConfig?.stateDir,
            options?.antigravityProfileDirectories,
          ),
        );
        cachedProfileDirs = { expiresAtMs: nowMs + PROFILE_DIR_CACHE_TTL_MS, dirs };
        return dirs;
      });

      const handleGet = Effect.fn("SubagentStatusRoute.get")(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://127.0.0.1");
        if (!validStatusQuery(url.searchParams)) return Input.invalidQuery();
        const rootThreadId = readOptionalString(url.searchParams.get("rootThreadId"));
        const limit = clampLimit(url.searchParams.get("limit"));
        const nowMs = yield* Clock.currentTimeMillis;

        const rows = yield* sql<SubagentProjectionRow>`
          WITH RECURSIVE ${
            rootThreadId === null
              ? sql``
              : sql`
            descendants(id, depth) AS (
              SELECT ${rootThreadId}, 0
              UNION
              SELECT s.child_thread_id, d.depth + 1
              FROM orchestration_v2_projection_subagents s
              JOIN descendants d ON s.thread_id = d.id
              WHERE s.child_thread_id IS NOT NULL AND d.depth < ${MAX_NESTING_DEPTH}
              UNION
              SELECT t.thread_id, d.depth + 1
              FROM orchestration_v2_projection_threads t
              JOIN descendants d ON json_extract(t.payload_json, '$.lineage.parentThreadId') = d.id
              WHERE t.deleted_at IS NULL
                AND json_valid(t.payload_json)
                AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                AND d.depth < ${MAX_NESTING_DEPTH}
            ),
          `
          }
          ranked AS (
            SELECT rowid AS row_id,
              CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END AS priority,
              updated_at,
              subagent_id,
              ROW_NUMBER() OVER (
                PARTITION BY child_thread_id
                ORDER BY
                  CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END,
                  updated_at DESC,
                  subagent_id DESC
              ) AS rn
            FROM orchestration_v2_projection_subagents
            WHERE child_thread_id IS NOT NULL
            ${rootThreadId === null ? sql`` : sql`AND thread_id IN (SELECT id FROM descendants)`}
          ),
          chosen AS (
            SELECT row_id, priority, updated_at, subagent_id
            FROM ranked WHERE rn = 1
            ORDER BY priority, updated_at DESC, subagent_id DESC
            LIMIT ${limit}
          )
          SELECT s.*
          FROM chosen
          JOIN orchestration_v2_projection_subagents s ON s.rowid = chosen.row_id
          ORDER BY chosen.priority, chosen.updated_at DESC, chosen.subagent_id DESC
        `.pipe(
          NodeSqliteClient.readOnly,
          Effect.mapError((cause) => new SubagentStatusQueryError(cause)),
        );

        const seenChildThreadIds = new Set<string>();
        const entries: InternalSubagentEntry[] = [];
        appendUniqueRows(rows, seenChildThreadIds, entries);

        // Preserve nested /boost ancestor & active-branch links when global LIMIT could otherwise orphan depth >= 2 children.
        if (rootThreadId === null && entries.length > 0) {
          const missingParents = [
            ...new Set(
              entries
                .map((entry) => entry.parentThreadId)
                .filter((parentId) => !seenChildThreadIds.has(parentId)),
            ),
          ];
          const activeChildIds = entries
            .filter((entry) => ACTIVE_SUBAGENT_STATUSES.has(entry.status))
            .map((entry) => entry.childThreadId);
          if (missingParents.length > 0 || activeChildIds.length > 0) {
            const missingParentsJson = encodeStringArrayJson(missingParents);
            const activeChildIdsJson = encodeStringArrayJson(activeChildIds);
            const seenChildIdsJson = encodeStringArrayJson([...seenChildThreadIds]);
            const relatedRows = yield* sql<SubagentProjectionRow>`
              WITH RECURSIVE
              ancestors(id, depth) AS (
                SELECT value, 0 FROM json_each(${missingParentsJson})
                UNION
                SELECT s.thread_id, a.depth + 1
                FROM orchestration_v2_projection_subagents s
                JOIN ancestors a ON s.child_thread_id = a.id
                WHERE a.depth < ${MAX_NESTING_DEPTH}
              ),
              active_descendants(id, depth) AS (
                SELECT value, 0 FROM json_each(${activeChildIdsJson})
                UNION
                SELECT s.child_thread_id, d.depth + 1
                FROM orchestration_v2_projection_subagents s
                JOIN active_descendants d ON s.thread_id = d.id
                WHERE s.child_thread_id IS NOT NULL AND d.depth < ${MAX_NESTING_DEPTH}
              ),
              ranked_related AS (
                SELECT
                  subagent_id,
                  thread_id,
                  child_thread_id,
                  origin,
                  status,
                  started_at,
                  completed_at,
                  updated_at,
                  driver,
                  provider_instance_id,
                  payload_json,
                  ROW_NUMBER() OVER (
                    PARTITION BY child_thread_id
                    ORDER BY
                      CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END ASC,
                      updated_at DESC,
                      subagent_id DESC
                  ) AS rn
                FROM orchestration_v2_projection_subagents
                WHERE child_thread_id IS NOT NULL
                  AND child_thread_id NOT IN (SELECT value FROM json_each(${seenChildIdsJson}))
                  AND (
                    child_thread_id IN (SELECT id FROM ancestors)
                    OR thread_id IN (SELECT id FROM active_descendants)
                  )
              )
              SELECT
                subagent_id,
                thread_id,
                child_thread_id,
                origin,
                status,
                started_at,
                completed_at,
                updated_at,
                driver,
                provider_instance_id,
                payload_json
              FROM ranked_related
              WHERE rn = 1
              ORDER BY
                CASE WHEN child_thread_id IN (SELECT id FROM ancestors) THEN 0 ELSE 1 END,
                CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END,
                updated_at DESC, subagent_id DESC
              LIMIT ${MAX_LIMIT}
            `.pipe(
              NodeSqliteClient.readOnly,
              Effect.orElseSucceed((): ReadonlyArray<SubagentProjectionRow> => []),
            );
            appendUniqueRows(relatedRows, seenChildThreadIds, entries);
          }
        }

        // Reconcile recent stale non-active Antigravity native Swarm subagents (e.g. marked `failed` on disconnect
        // and later revived via `post_message`) against live `members.json` phase="RUNNING".
        const reconcileCutoffMs = nowMs - swarmReconcileWindowMs;
        const reconcileCutoffIso = DateTime.formatIso(DateTime.makeUnsafe(reconcileCutoffMs));
        const staleParentLatestMs = new Map<string, number>();
        for (const entry of entries) {
          const isAntigravity =
            entry.driver === "antigravity" ||
            entry.providerInstanceId?.toLowerCase().includes("antigravity") === true;
          if (
            entry.origin !== "provider_native" ||
            !isAntigravity ||
            ACTIVE_SUBAGENT_STATUSES.has(entry.status)
          ) {
            continue;
          }
          const updatedMs = parseTimestampMs(entry);
          if (!Number.isFinite(updatedMs) || updatedMs < reconcileCutoffMs) {
            continue;
          }
          const existing = staleParentLatestMs.get(entry.parentThreadId) ?? -Infinity;
          if (updatedMs > existing) {
            staleParentLatestMs.set(entry.parentThreadId, updatedMs);
          }
        }
        const staleAntigravityParents = [...staleParentLatestMs.entries()]
          .toSorted((left, right) => right[1] - left[1])
          .slice(0, MAX_RECONCILE_PARENTS)
          .map(([parentId]) => parentId);

        let liveSwarmByParent = new Map<string, ReadonlyArray<SwarmLiveMemberSummary>>();
        if (staleAntigravityParents.length > 0) {
          const profileDirs = yield* getProfileDirs(nowMs);
          if (profileDirs.length > 0) {
            const parentIdsJson = encodeStringArrayJson(staleAntigravityParents);
            const providerThreads = yield* sql<{
              readonly thread_id: string;
              readonly native_thread_id: string | null;
            }>`
              SELECT
                p.thread_id,
                json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS native_thread_id
              FROM orchestration_v2_projection_provider_threads p
              LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
              WHERE p.thread_id IN (SELECT value FROM json_each(${parentIdsJson}))
                AND (
                  p.driver = 'antigravity'
                  OR p.provider = 'antigravity'
                  OR lower(COALESCE(p.provider_instance_id, '')) LIKE '%antigravity%'
                )
                AND p.status NOT IN ('archived', 'closed')
                AND (t.thread_id IS NULL OR (t.deleted_at IS NULL AND t.archived_at IS NULL))
                AND (p.status = 'active' OR p.updated_at >= ${reconcileCutoffIso})
                AND json_valid(p.payload_json)
                AND json_type(p.payload_json, '$.nativeThreadRef.nativeId') = 'text'
            `.pipe(
              NodeSqliteClient.readOnly,
              Effect.orElseSucceed(() => []),
            );

            const sessionIdsByParent = new Map<string, Set<string>>();
            for (const row of providerThreads) {
              const nativeId = readOptionalString(row.native_thread_id);
              if (nativeId === null) continue;
              const set = sessionIdsByParent.get(row.thread_id) ?? new Set<string>();
              set.add(nativeId);
              sessionIdsByParent.set(row.thread_id, set);
            }

            const reads = [...sessionIdsByParent].flatMap(([parentId, sessionIds]) =>
              [...sessionIds].flatMap((rootSessionId) =>
                profileDirs.map((profileDirectory) => ({
                  parentId,
                  rootSessionId,
                  profileDirectory,
                  cacheKey: `${profileDirectory}\0${rootSessionId}`,
                })),
              ),
            );
            const uncachedReads = reads.filter((read) => {
              if (swarmCacheTtlMs <= 0) return true;
              const cached = liveSwarmCache.get(read.cacheKey);
              return cached === undefined || nowMs >= cached.expiresAtMs;
            });
            const uniqueUncachedByKey = new Map<
              string,
              { readonly profileDirectory: string; readonly rootSessionId: string }
            >();
            for (const read of uncachedReads) {
              if (!uniqueUncachedByKey.has(read.cacheKey)) {
                uniqueUncachedByKey.set(read.cacheKey, {
                  profileDirectory: read.profileDirectory,
                  rootSessionId: read.rootSessionId,
                });
              }
            }
            const fetchedPairs = yield* Effect.forEach(
              [...uniqueUncachedByKey.entries()],
              ([cacheKey, target]) =>
                readLiveMembers(target).pipe(Effect.map((members) => [cacheKey, members] as const)),
              { concurrency: 8 },
            );
            const fetchedByKey = new Map<string, ReadonlyArray<SwarmLiveMemberSummary>>();
            for (const [cacheKey, members] of fetchedPairs) {
              fetchedByKey.set(cacheKey, members);
              if (swarmCacheTtlMs > 0) {
                if (liveSwarmCache.size >= MAX_SWARM_CACHE_ENTRIES) {
                  for (const [key, value] of liveSwarmCache) {
                    if (nowMs >= value.expiresAtMs) liveSwarmCache.delete(key);
                  }
                  if (liveSwarmCache.size >= MAX_SWARM_CACHE_ENTRIES) {
                    const oldestKey = liveSwarmCache.keys().next().value;
                    if (oldestKey !== undefined) liveSwarmCache.delete(oldestKey);
                  }
                }
                liveSwarmCache.set(cacheKey, {
                  expiresAtMs: nowMs + swarmCacheTtlMs,
                  members,
                });
              }
            }

            const collected = new Map<string, SwarmLiveMemberSummary[]>();
            for (const read of reads) {
              const members =
                fetchedByKey.get(read.cacheKey) ?? liveSwarmCache.get(read.cacheKey)?.members ?? [];
              if (members.length === 0) continue;
              const existing = collected.get(read.parentId);
              if (existing === undefined) collected.set(read.parentId, [...members]);
              else existing.push(...members);
            }
            liveSwarmByParent = collected;
          }
        }

        const hierarchyMeta = resolveHierarchyMeta(entries);
        const subagents: SubagentStatusEntry[] = entries
          .map(({ driver: _driver, nativeTaskId, ...entry }) => {
            const hierarchy = hierarchyMeta.get(entry.childThreadId) ?? {
              depth: 1,
              parentSubagentId: null,
            };
            if (!ACTIVE_SUBAGENT_STATUSES.has(entry.status)) {
              const liveMembers = liveSwarmByParent.get(entry.parentThreadId);
              const matched = liveMembers?.find((member) =>
                matchesSwarmLiveMember({ title: entry.title, nativeTaskId }, member),
              );
              if (matched?.running === true) {
                return {
                  ...entry,
                  ...hierarchy,
                  status: "running",
                  completedAt: null,
                };
              }
            }
            return {
              ...entry,
              ...hierarchy,
            };
          })
          .toSorted((left, right) => {
            const leftActive = ACTIVE_SUBAGENT_STATUSES.has(left.status) ? 0 : 1;
            const rightActive = ACTIVE_SUBAGENT_STATUSES.has(right.status) ? 0 : 1;
            if (leftActive !== rightActive) return leftActive - rightActive;
            return right.updatedAt.localeCompare(left.updatedAt);
          });

        const response: SubagentStatusesResponse = {
          scannedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
          subagents,
        };
        return HttpServerResponse.jsonUnsafe(response, { status: 200, headers: JSON_HEADERS });
      });

      return HttpRouter.add(
        "GET",
        SUBAGENT_STATUSES_PATH,
        handleGet().pipe(
          Effect.catchTags({
            EnvironmentAuthInvalidError: () =>
              Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
            EnvironmentScopeRequiredError: () =>
              Effect.succeed(
                jsonError(403, "Missing required orchestration:read permission.", "forbidden"),
              ),
            SubagentStatusQueryError: () =>
              Effect.succeed(jsonError(500, "Failed to query subagent statuses.", "query_failed")),
          }),
          Effect.orElseSucceed(() =>
            jsonError(500, "Unexpected error while querying subagent statuses.", "internal_error"),
          ),
        ),
      );
    }),
  );
}

export const layerSubagentStatusRoute = createSubagentStatusRouteLayer();
