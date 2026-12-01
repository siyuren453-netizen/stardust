import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import { authenticateRawRouteWithScope } from "../http.ts";

export const SUBAGENT_STATUSES_PATH = "/api/custom/subagent-statuses";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const JSON_HEADERS = { "cache-control": "no-store" } as const;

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
} {
  if (!raw || raw.trim().length === 0) {
    return { title: null, role: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { title: null, role: null };
    }
    const record = parsed as Record<string, unknown>;
    return {
      title: readOptionalString(record.title),
      role: readOptionalString(record.role),
    };
  } catch {
    return { title: null, role: null };
  }
}

function jsonError(status: number, error: string, code: string) {
  return HttpServerResponse.jsonUnsafe({ error, code }, { status, headers: JSON_HEADERS });
}

export function createSubagentStatusRouteLayer() {
  return Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const handleGet = Effect.fn("SubagentStatusRoute.get")(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://127.0.0.1");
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
            provider_instance_id,
            payload_json
          FROM orchestration_v2_projection_subagents
          WHERE child_thread_id IS NOT NULL
          ${rootThreadId === null ? sql`` : sql`AND thread_id IN (SELECT id FROM descendants)`}
          ORDER BY
            CASE WHEN status IN ('pending', 'starting', 'running', 'waiting') THEN 0 ELSE 1 END ASC,
            updated_at DESC
          LIMIT ${limit}
        `.pipe(Effect.mapError((cause) => new SubagentStatusQueryError(cause)));

        const seenChildThreadIds = new Set<string>();
        const subagents: SubagentStatusEntry[] = [];
        for (const row of rows) {
          const childThreadId = readOptionalString(row.child_thread_id);
          if (!childThreadId || seenChildThreadIds.has(childThreadId)) {
            continue;
          }
          seenChildThreadIds.add(childThreadId);
          const meta = parsePayloadMeta(row.payload_json);
          subagents.push({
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
          });
        }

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
