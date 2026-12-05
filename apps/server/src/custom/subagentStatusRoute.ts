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
const validStatusQuery = Input.queryValidator({
  rootThreadId: Input.optionalString(256),
  limit: Input.queryInteger(1, MAX_LIMIT),
});
const MAX_ANTIGRAVITY_PROFILES = 64;
const ACTIVE_SUBAGENT_STATUSES = new Set(["pending", "starting", "running", "waiting"]);
const JSON_HEADERS = { "cache-control": "no-store" } as const;

export interface SubagentStatusRouteOptions {
  readonly antigravityProfileDirectories?: ReadonlyArray<string> | undefined;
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
  member: AntigravitySwarmLiveMember,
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

export function createSubagentStatusRouteLayer(options?: SubagentStatusRouteOptions) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const serverConfig = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));

      const handleGet = Effect.fn("SubagentStatusRoute.get")(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://127.0.0.1");
        if (!validStatusQuery(url.searchParams)) return Input.invalidQuery();
        const rootThreadId = readOptionalString(url.searchParams.get("rootThreadId"));
        const limit = clampLimit(url.searchParams.get("limit"));
        const nowMs = yield* Clock.currentTimeMillis;

        const rows = yield* sql<SubagentProjectionRow>`
          ${
            rootThreadId === null
              ? sql``
              : sql`
            WITH RECURSIVE descendants(id) AS (
              SELECT ${rootThreadId}
              UNION
              SELECT s.child_thread_id FROM orchestration_v2_projection_subagents s
              JOIN descendants d ON s.thread_id = d.id
              WHERE s.child_thread_id IS NOT NULL
            )
          `
          }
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
          FROM orchestration_v2_projection_subagents
          WHERE child_thread_id IS NOT NULL
          ${rootThreadId === null ? sql`` : sql`AND thread_id IN (SELECT id FROM descendants)`}
          ORDER BY
            CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END ASC,
            updated_at DESC
          LIMIT ${limit}
        `.pipe(
          NodeSqliteClient.readOnly,
          Effect.mapError((cause) => new SubagentStatusQueryError(cause)),
        );

        const seenChildThreadIds = new Set<string>();
        const entries: Array<
          SubagentStatusEntry & {
            readonly driver: string | null;
            readonly nativeTaskId: string | null;
          }
        > = [];
        for (const row of rows) {
          const childThreadId = readOptionalString(row.child_thread_id);
          if (!childThreadId || seenChildThreadIds.has(childThreadId)) {
            continue;
          }
          seenChildThreadIds.add(childThreadId);
          const meta = parsePayloadMeta(row.payload_json);
          entries.push({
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

        // Reconcile stale non-active Antigravity native Swarm subagents (e.g. marked `failed` on disconnect
        // and later revived via `post_message`) against live `members.json` phase="RUNNING".
        const staleAntigravityParents = new Set<string>();
        for (const entry of entries) {
          const isAntigravity =
            entry.driver === "antigravity" ||
            entry.providerInstanceId?.toLowerCase().includes("antigravity") === true;
          if (
            entry.origin === "provider_native" &&
            isAntigravity &&
            !ACTIVE_SUBAGENT_STATUSES.has(entry.status)
          ) {
            staleAntigravityParents.add(entry.parentThreadId);
          }
        }

        let liveSwarmByParent = new Map<string, ReadonlyArray<AntigravitySwarmLiveMember>>();
        if (staleAntigravityParents.size > 0) {
          const profileDirs = yield* Effect.promise(() =>
            discoverAntigravityProfileDirs(
              serverConfig?.stateDir,
              options?.antigravityProfileDirectories,
            ),
          );
          if (profileDirs.length > 0) {
            const parentIdsJson = encodeStringArrayJson([...staleAntigravityParents]);
            const providerThreads = yield* sql<{
              readonly thread_id: string;
              readonly native_thread_id: string | null;
            }>`
              SELECT
                thread_id,
                json_extract(payload_json, '$.nativeThreadId') AS native_thread_id
              FROM orchestration_v2_projection_provider_threads
              WHERE thread_id IN (SELECT value FROM json_each(${parentIdsJson}))
                AND (driver = 'antigravity' OR provider = 'antigravity')
                AND json_valid(payload_json)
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
                })),
              ),
            );
            const results = yield* Effect.forEach(
              reads,
              (read) => readAntigravitySwarmLiveMembers(read),
              { concurrency: 8 },
            );
            const collected = new Map<string, AntigravitySwarmLiveMember[]>();
            for (const [index, members] of results.entries()) {
              if (members.length === 0) continue;
              const parentId = reads[index]!.parentId;
              const existing = collected.get(parentId);
              if (existing === undefined) collected.set(parentId, [...members]);
              else existing.push(...members);
            }
            liveSwarmByParent = collected;
          }
        }

        const subagents: SubagentStatusEntry[] = entries
          .map(({ driver: _driver, nativeTaskId, ...entry }) => {
            if (!ACTIVE_SUBAGENT_STATUSES.has(entry.status)) {
              const liveMembers = liveSwarmByParent.get(entry.parentThreadId);
              const matched = liveMembers?.find((member) =>
                matchesSwarmLiveMember({ title: entry.title, nativeTaskId }, member),
              );
              if (matched?.running === true) {
                return {
                  ...entry,
                  status: "running",
                  completedAt: null,
                };
              }
            }
            return entry;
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
