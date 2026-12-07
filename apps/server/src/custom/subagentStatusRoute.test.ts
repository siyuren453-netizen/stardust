// @effect-diagnostics nodeBuiltinImport:off - temporary profile directory fixture setup in test.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { describe, expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  SUBAGENT_STATUSES_PATH,
  createSubagentStatusRouteLayer,
  type SubagentStatusRouteOptions,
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
  seed: (sql: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError, Scope.Scope>,
  query = "",
  options?: SubagentStatusRouteOptions,
  database:
    | typeof SqlitePersistence.layerMemory
    | Layer.Layer<
        SqlClient.SqlClient,
        Layer.Error<ReturnType<typeof SqlitePersistence.layerFromPath>>
      > = SqlitePersistence.layerMemory,
): Promise<Response> {
  const seedLayer = Layer.effectDiscard(
    Effect.flatMap(SqlClient.SqlClient, (sql) => seed(sql).pipe(Effect.orDie)),
  );
  const routeLayer = createSubagentStatusRouteLayer(options);
  const appLayer = Layer.merge(routeLayer, seedLayer).pipe(
    Layer.provideMerge(database),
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

  it("returns the committed child status while a writer transaction is open", async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-subagent-reader-"));
    const database = SqlitePersistence.layerFromPath(NodePath.join(directory, "state.sqlite")).pipe(
      Layer.provide(NodeServices.layer),
    );
    try {
      const response = await runWithDb(
        "read",
        (sql) =>
          Effect.gen(function* () {
            yield* sql`
            INSERT INTO orchestration_v2_projection_subagents
              (subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
               origin, status, updated_at, payload_json)
            VALUES ('sub-reader', 'root-reader', 'run-reader', 'node-reader', 'codex',
              'child-reader', 'provider_native', 'running', '2026-12-02T01:00:00Z',
              ${JSON.stringify({ title: "中文🚀", role: "" })})
          `;
            const writerReady = yield* Deferred.make<void>();
            yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed'`;
                  yield* Deferred.succeed(writerReady, undefined);
                  return yield* Effect.never;
                }),
              )
              .pipe(Effect.forkScoped);
            yield* Deferred.await(writerReady);
          }),
        "?rootThreadId=root-reader",
        undefined,
        database,
      );
      expect(response.status).toBe(200);
      const data = (await response.json()) as SubagentStatusesResponse;
      expect(data.subagents).toMatchObject([
        { childThreadId: "child-reader", status: "running", title: "中文🚀", role: null },
      ]);
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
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

  it("reconciles Antigravity native Swarm subagents stuck in failed back to running when members.json shows phase RUNNING", async () => {
    const profileDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-subagent-swarm-"));
    const rootSessionId = "aaaaaaaa-aaaa-4000-8000-aaaaaaaaaaaa";
    const revivedConvId = "bbbbbbbb-bbbb-4000-8000-bbbbbbbbbbbb";
    const parkedConvId = "cccccccc-cccc-4000-8000-cccccccccccc";
    try {
      const swarmDir = NodePath.join(
        profileDir,
        "antigravity-acp",
        "brain",
        rootSessionId,
        ".system_generated",
        "swarm",
      );
      await NodeFSP.mkdir(swarmDir, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(swarmDir, "members.json"),
        JSON.stringify({
          title: "Swarm Live Sync",
          members: {
            coordinator: {
              conversation_id: rootSessionId,
              role: "coordinator",
              phase: "RUNNING",
              wake_mode: "mentions",
            },
            "backend-native": {
              conversation_id: revivedConvId,
              role: "worker",
              phase: "RUNNING",
              desired_state: "RUNNING",
            },
            "idle-worker": {
              conversation_id: parkedConvId,
              role: "worker",
              phase: "RUNNING",
              wake_mode: "mentions",
            },
          },
        }),
      );

      const response = await runWithDb(
        "read",
        (sql) =>
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const t0 = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 120_000));
            const t1 = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 60_000));
            const t2 = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 30_000));
            yield* sql`
              INSERT INTO orchestration_v2_projection_provider_threads (
                provider_thread_id,
                thread_id,
                provider,
                driver,
                provider_instance_id,
                status,
                updated_at,
                payload_json
              ) VALUES (
                'pt-root',
                'parent-swarm',
                'antigravity',
                'antigravity',
                'antigravity',
                'active',
                ${t0},
                ${JSON.stringify({
                  nativeThreadRef: {
                    driver: "antigravity",
                    nativeId: rootSessionId,
                    strength: "strong",
                  },
                })}
              )
            `;
            yield* sql`
              INSERT INTO orchestration_v2_projection_subagents (
                subagent_id,
                thread_id,
                run_id,
                parent_node_id,
                provider,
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
                'sub-revived',
                'parent-swarm',
                'run-1',
                'node-1',
                'antigravity',
                'thread:subagent:revived',
                'provider_native',
                'failed',
                ${t0},
                ${t1},
                ${t1},
                ${JSON.stringify({
                  title: "@backend-native",
                  role: "worker",
                  nativeTaskRef: { driver: "antigravity", nativeId: `swarm:${revivedConvId}` },
                })},
                'antigravity',
                'antigravity'
              ),
              (
                'sub-parked',
                'parent-swarm',
                'run-1',
                'node-1',
                'antigravity',
                'thread:subagent:parked',
                'provider_native',
                'failed',
                ${t0},
                ${t2},
                ${t2},
                ${JSON.stringify({
                  title: "@idle-worker",
                  role: "worker",
                  nativeTaskRef: { driver: "antigravity", nativeId: `swarm:${parkedConvId}` },
                })},
                'antigravity',
                'antigravity'
              )
            `;
          }),
        "?rootThreadId=parent-swarm",
        { antigravityProfileDirectories: [profileDir] },
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as SubagentStatusesResponse;
      expect(body.subagents).toHaveLength(2);
      expect(body.subagents[0]).toMatchObject({
        subagentId: "sub-revived",
        status: "running",
        completedAt: null,
        depth: 1,
        parentSubagentId: null,
      });
      expect(body.subagents[1]).toMatchObject({
        subagentId: "sub-parked",
        status: "failed",
        depth: 1,
        parentSubagentId: null,
      });
    } finally {
      await NodeFSP.rm(profileDir, { recursive: true, force: true });
    }
  });

  it("skips disk reconciliation for expired, archived, or closed parents and caches live Swarm lookups within TTL", async () => {
    const rootSessionActive = "11111111-1111-4000-8000-111111111111";
    const rootSessionArchived = "22222222-2222-4000-8000-222222222222";
    const rootSessionClosed = "33333333-3333-4000-8000-333333333333";
    const rootSessionExpired = "44444444-4444-4000-8000-444444444444";

    const readCalls: Array<{ readonly profileDirectory: string; readonly rootSessionId: string }> =
      [];
    const readSwarmLiveMembers: SubagentStatusRouteOptions["readSwarmLiveMembers"] = (input) =>
      Effect.sync(() => {
        readCalls.push(input);
        return [
          {
            name: "backend-native",
            nativeTaskIds: ["swarm:live-worker"],
            running: true,
          },
        ];
      });

    const seedLayer = Layer.effectDiscard(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const recentIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 30_000));
          const staleIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 10 * 60 * 60 * 1_000));
          yield* sql`
            INSERT INTO orchestration_v2_projection_threads (
              thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
              created_at, updated_at, archived_at, deleted_at, payload_json
            ) VALUES
            ('parent-active', 'proj-1', 'Active', 'antigravity', 'full-access', 'default', ${recentIso}, ${recentIso}, NULL, NULL, '{}'),
            ('parent-archived', 'proj-1', 'Archived', 'antigravity', 'full-access', 'default', ${recentIso}, ${recentIso}, ${recentIso}, NULL, '{}'),
            ('parent-closed', 'proj-1', 'Closed', 'antigravity', 'full-access', 'default', ${recentIso}, ${recentIso}, NULL, NULL, '{}'),
            ('parent-expired', 'proj-1', 'Expired', 'antigravity', 'full-access', 'default', ${staleIso}, ${staleIso}, NULL, NULL, '{}')
          `;
          yield* sql`
            INSERT INTO orchestration_v2_projection_provider_threads (
              provider_thread_id, thread_id, provider, driver, provider_instance_id, status, updated_at, payload_json
            ) VALUES
            ('pt-active', 'parent-active', 'antigravity', 'antigravity', 'antigravity', 'active', ${recentIso},
              ${JSON.stringify({ nativeThreadRef: { driver: "antigravity", nativeId: rootSessionActive, strength: "strong" } })}),
            ('pt-archived', 'parent-archived', 'antigravity', 'antigravity', 'antigravity', 'active', ${recentIso},
              ${JSON.stringify({ nativeThreadRef: { driver: "antigravity", nativeId: rootSessionArchived, strength: "strong" } })}),
            ('pt-closed', 'parent-closed', 'antigravity', 'antigravity', 'antigravity', 'closed', ${recentIso},
              ${JSON.stringify({ nativeThreadRef: { driver: "antigravity", nativeId: rootSessionClosed, strength: "strong" } })}),
            ('pt-expired', 'parent-expired', 'antigravity', 'antigravity', 'antigravity', 'idle', ${staleIso},
              ${JSON.stringify({ nativeThreadRef: { driver: "antigravity", nativeId: rootSessionExpired, strength: "strong" } })})
          `;
          yield* sql`
            INSERT INTO orchestration_v2_projection_subagents (
              subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
              origin, status, started_at, completed_at, updated_at, payload_json, driver, provider_instance_id
            ) VALUES
            ('sub-active', 'parent-active', 'run-1', 'n-1', 'antigravity', 'child-active', 'provider_native', 'failed', ${recentIso}, ${recentIso}, ${recentIso},
              ${JSON.stringify({ title: "@backend-native", nativeTaskRef: { driver: "antigravity", nativeId: "swarm:live-worker" } })}, 'antigravity', 'antigravity'),
            ('sub-archived', 'parent-archived', 'run-2', 'n-2', 'antigravity', 'child-archived', 'provider_native', 'failed', ${recentIso}, ${recentIso}, ${recentIso},
              ${JSON.stringify({ title: "@backend-native", nativeTaskRef: { driver: "antigravity", nativeId: "swarm:live-worker" } })}, 'antigravity', 'antigravity'),
            ('sub-closed', 'parent-closed', 'run-3', 'n-3', 'antigravity', 'child-closed', 'provider_native', 'failed', ${recentIso}, ${recentIso}, ${recentIso},
              ${JSON.stringify({ title: "@backend-native", nativeTaskRef: { driver: "antigravity", nativeId: "swarm:live-worker" } })}, 'antigravity', 'antigravity'),
            ('sub-expired', 'parent-expired', 'run-4', 'n-4', 'antigravity', 'child-expired', 'provider_native', 'failed', ${staleIso}, ${staleIso}, ${staleIso},
              ${JSON.stringify({ title: "@backend-native", nativeTaskRef: { driver: "antigravity", nativeId: "swarm:live-worker" } })}, 'antigravity', 'antigravity')
          `;
        }).pipe(Effect.orDie),
      ),
    );

    const routeLayer = createSubagentStatusRouteLayer({
      antigravityProfileDirectories: ["/virtual/profile"],
      swarmReconcileWindowMs: 60 * 60 * 1_000,
      swarmCacheTtlMs: 30_000,
      readSwarmLiveMembers,
    });
    const appLayer = Layer.merge(routeLayer, seedLayer).pipe(
      Layer.provideMerge(SqlitePersistence.layerMemory),
      Layer.provideMerge(makeAuthLayer("read")),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(appLayer, { disableLogger: true });
    try {
      const first = await handler(new Request(`http://127.0.0.1:3773${SUBAGENT_STATUSES_PATH}`));
      expect(first.status).toBe(200);
      const firstBody = (await first.json()) as SubagentStatusesResponse;
      // Only parent-active should trigger a disk lookup; archived, closed, and expired parents are skipped.
      expect(readCalls).toHaveLength(1);
      expect(readCalls[0]?.rootSessionId).toBe(rootSessionActive);
      const byId = new Map(firstBody.subagents.map((entry) => [entry.subagentId, entry]));
      expect(byId.get("sub-active")?.status).toBe("running");
      expect(byId.get("sub-archived")?.status).toBe("failed");
      expect(byId.get("sub-closed")?.status).toBe("failed");
      expect(byId.get("sub-expired")?.status).toBe("failed");

      // Second request inside cache TTL reuses cached Swarm live members with zero extra reads.
      const second = await handler(new Request(`http://127.0.0.1:3773${SUBAGENT_STATUSES_PATH}`));
      expect(second.status).toBe(200);
      expect(readCalls).toHaveLength(1);
      const secondBody = (await second.json()) as SubagentStatusesResponse;
      expect(secondBody.subagents.find((entry) => entry.subagentId === "sub-active")?.status).toBe(
        "running",
      );
    } finally {
      await dispose();
    }
  });

  it("exposes depth >= 2 nested /boost subagents with hierarchy metadata even under tight global LIMIT", async () => {
    const response = await runWithDb(
      "read",
      (sql) =>
        Effect.all([
          sql`
            INSERT INTO orchestration_v2_projection_subagents (
              subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
              origin, status, updated_at, payload_json, driver, provider_instance_id
            ) VALUES
            ('sub-l1', 'root-boost', 'run-1', 'n-1', 'codex', 'thread-l1', 'orchestrator', 'completed', '2026-12-01T00:00:01.000Z',
              ${JSON.stringify({ title: "Boost Planner" })}, 'codex', 'codex-main'),
            ('sub-l2', 'thread-l1', 'run-2', 'n-2', 'codex', 'thread-l2', 'orchestrator', 'completed', '2026-12-01T00:00:02.000Z',
              ${JSON.stringify({ title: "Boost Worker" })}, 'codex', 'codex-main'),
            ('sub-l3', 'thread-l2', 'run-3', 'n-3', 'codex', 'thread-l3', 'orchestrator', 'running', '2026-12-01T00:00:03.000Z',
              ${JSON.stringify({ title: "Boost Leaf" })}, 'codex', 'codex-main'),
            ('sub-other', 'other-root', 'run-4', 'n-4', 'codex', 'thread-other', 'orchestrator', 'completed', '2026-12-01T00:00:09.000Z',
              ${JSON.stringify({ title: "Unrelated Recent" })}, 'codex', 'codex-main')
          `,
        ]).pipe(Effect.asVoid),
      // limit=1 only grabs the single active sub-l3 initially; ancestor closure must still pull sub-l2 and sub-l1.
      "?limit=1",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as SubagentStatusesResponse;
    const byChild = new Map(body.subagents.map((entry) => [entry.childThreadId, entry]));
    expect(byChild.get("thread-l1")).toMatchObject({
      subagentId: "sub-l1",
      parentThreadId: "root-boost",
      depth: 1,
      parentSubagentId: null,
    });
    expect(byChild.get("thread-l2")).toMatchObject({
      subagentId: "sub-l2",
      parentThreadId: "thread-l1",
      depth: 2,
      parentSubagentId: "sub-l1",
    });
    expect(byChild.get("thread-l3")).toMatchObject({
      subagentId: "sub-l3",
      parentThreadId: "thread-l2",
      depth: 3,
      parentSubagentId: "sub-l2",
    });
  });

  it("discovers nested descendants bridged via orchestration_v2_projection_threads lineage", async () => {
    const response = await runWithDb(
      "read",
      (sql) =>
        Effect.all([
          sql`
            INSERT INTO orchestration_v2_projection_threads (
              thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
              created_at, updated_at, archived_at, deleted_at, payload_json
            ) VALUES
            ('mid-thread', 'proj-1', 'Mid Boost', 'codex', 'full-access', 'default',
              '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL,
              ${JSON.stringify({
                lineage: {
                  parentThreadId: "root-lineage",
                  rootThreadId: "root-lineage",
                  relationshipToParent: "subagent",
                },
              })}),
            ('fork-thread', 'proj-1', 'Normal Fork', 'codex', 'full-access', 'default',
              '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL,
              ${JSON.stringify({
                lineage: {
                  parentThreadId: "root-lineage",
                  rootThreadId: "root-lineage",
                  relationshipToParent: "fork",
                },
              })})
          `,
          sql`
            INSERT INTO orchestration_v2_projection_subagents (
              subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
              origin, status, updated_at, payload_json, driver, provider_instance_id
            ) VALUES
            ('sub-deep', 'mid-thread', 'run-1', 'n-1', 'codex', 'leaf-thread', 'orchestrator', 'running', '2026-12-01T00:00:05.000Z',
              ${JSON.stringify({ title: "Deep Worker" })}, 'codex', 'codex-main'),
            ('sub-under-fork', 'fork-thread', 'run-2', 'n-2', 'codex', 'fork-child', 'orchestrator', 'running', '2026-12-01T00:00:06.000Z',
              ${JSON.stringify({ title: "Fork Worker" })}, 'codex', 'codex-main')
          `,
        ]).pipe(Effect.asVoid),
      "?rootThreadId=root-lineage",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as SubagentStatusesResponse;
    expect(body.subagents.map((entry) => entry.subagentId)).toEqual(["sub-deep"]);
  });
});
