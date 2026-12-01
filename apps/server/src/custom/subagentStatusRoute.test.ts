import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { describe, expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  SUBAGENT_STATUSES_PATH,
  createSubagentStatusRouteLayer,
  type SubagentStatusesResponse,
} from "./subagentStatusRoute.ts";

function makeAuthLayer(
  mode: "unauthenticated" | "no-scope" | "read",
): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "read" ? [AuthOrchestrationReadScope] : [];

  const stub = {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-subagent-status-test"),
            subject: "tester",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];

  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

async function runWithDb(
  auth: "unauthenticated" | "no-scope" | "read",
  seed: (sql: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>,
  query = "",
): Promise<Response> {
  const seedLayer = Layer.effectDiscard(
    Effect.flatMap(SqlClient.SqlClient, (sql) => seed(sql).pipe(Effect.orDie)),
  );
  const routeLayer = createSubagentStatusRouteLayer();
  const appLayer = Layer.merge(routeLayer, seedLayer).pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(makeAuthLayer(auth)),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(appLayer, { disableLogger: true });
  try {
    return await handler(new Request(`http://127.0.0.1:3773${SUBAGENT_STATUSES_PATH}${query}`));
  } finally {
    await dispose();
  }
}

describe("subagentStatusRoute", () => {
  it("enforces authentication and orchestration:read scope", async () => {
    const unauth = await runWithDb("unauthenticated", () => Effect.void);
    expect(unauth.status).toBe(401);

    const forbidden = await runWithDb("no-scope", () => Effect.void);
    expect(forbidden.status).toBe(403);
  });

  it("returns only the requested thread's descendants across nested tasks", async () => {
    const response = await runWithDb(
      "read",
      (sql) =>
        sql`
        INSERT INTO orchestration_v2_projection_subagents
          (subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
           origin, status, updated_at, payload_json, driver, provider_instance_id)
        VALUES
          ('a', 'root', 'run-1', 'node-1', 'antigravity', 'child', 'provider_native',
           'running', '2026-11-28T18:10:00.000Z', '{}', 'antigravity', 'antigravity'),
          ('b', 'child', 'run-2', 'node-2', 'antigravity', 'grandchild', 'provider_native',
           'running', '2026-11-28T18:10:01.000Z', '{}', 'antigravity', 'antigravity'),
          ('c', 'other', 'run-3', 'node-3', 'antigravity', 'unrelated', 'provider_native',
           'running', '2026-11-28T18:10:02.000Z', '{}', 'antigravity', 'antigravity')
      `.pipe(Effect.asVoid),
      "?rootThreadId=root",
    );
    expect(response.status).toBe(200);
    const data = (await response.json()) as SubagentStatusesResponse;
    expect(data.subagents.map(({ childThreadId }) => childThreadId)).toEqual([
      "grandchild",
      "child",
    ]);
  });

  it("returns active subagents first, deduplicates childThreadId, and parses payload metadata", async () => {
    const response = await runWithDb("read", (sql) =>
      sql`
        INSERT INTO orchestration_v2_projection_subagents (
          subagent_id,
          thread_id,
          run_id,
          parent_node_id,
          provider,
          provider_thread_id,
          child_thread_id,
          origin,
          status,
          started_at,
          completed_at,
          updated_at,
          payload_json,
          driver,
          provider_instance_id
        ) VALUES
        (
          'sub-completed-older',
          'parent-1',
          'run-1',
          'node-root',
          'antigravity',
          NULL,
          'thread:subagent:child-a',
          'provider_native',
          'completed',
          '2026-11-28T18:00:00.000Z',
          '2026-11-28T18:05:00.000Z',
          '2026-11-28T18:05:00.000Z',
          ${JSON.stringify({ title: "@worker-a", role: "worker" })},
          'antigravity',
          'antigravity'
        ),
        (
          'sub-running-newer',
          'parent-1',
          'run-2',
          'node-root',
          'antigravity',
          NULL,
          'thread:subagent:child-a',
          'provider_native',
          'running',
          '2026-11-28T18:10:00.000Z',
          NULL,
          '2026-11-28T18:10:05.000Z',
          ${JSON.stringify({ title: "@worker-a", role: "worker" })},
          'antigravity',
          'antigravity'
        ),
        (
          'sub-failed',
          'parent-1',
          'run-2',
          'node-root',
          'codex',
          NULL,
          'thread:subagent:child-b',
          'provider_native',
          'failed',
          '2026-11-28T18:12:00.000Z',
          '2026-11-28T18:12:30.000Z',
          '2026-11-28T18:12:30.000Z',
          ${JSON.stringify({ title: "Inspect logs" })},
          'codex',
          'codex-main'
        ),
        (
          'sub-no-child',
          'parent-1',
          'run-2',
          'node-root',
          'codex',
          NULL,
          NULL,
          'provider_native',
          'running',
          '2026-11-28T18:15:00.000Z',
          NULL,
          '2026-11-28T18:15:00.000Z',
          '{}',
          'codex',
          'codex-main'
        )
      `.pipe(Effect.asVoid),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as SubagentStatusesResponse;
    expect(body.subagents).toHaveLength(2);
    expect(body.subagents[0]).toMatchObject({
      subagentId: "sub-running-newer",
      parentThreadId: "parent-1",
      childThreadId: "thread:subagent:child-a",
      status: "running",
      title: "@worker-a",
      role: "worker",
      providerInstanceId: "antigravity",
    });
    expect(body.subagents[1]).toMatchObject({
      subagentId: "sub-failed",
      childThreadId: "thread:subagent:child-b",
      status: "failed",
      title: "Inspect logs",
      role: null,
      providerInstanceId: "codex-main",
    });
  });
});
