import * as Stream from "effect/Stream";
import { DatabaseStorage } from "../persistence/DatabaseStorage.ts";
// @effect-diagnostics nodeBuiltinImport:off - real temp directory and symlink/mtime fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  DEFAULT_SERVER_SETTINGS,
  DatabaseReclaimError,
  ThreadId,
  type AuthEnvironmentScope,
  type OrchestrationV2ServerCommand,
  type ProviderSessionId,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { describe, expect, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../config.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { StorageCleanup } from "../storageCleanup.ts";
import {
  SESSION_DATA_CLEAN_PROVIDER_PATH,
  SESSION_DATA_COMPACT_DB_PATH,
  SESSION_DATA_DELETE_THREADS_PATH,
  SESSION_DATA_OVERVIEW_PATH,
  SESSION_DATA_REQUEST_RECLAIM_PATH,
  cleanProviderSessionData,
  layerSessionDataRoute,
  sessionDataCutoff,
  sessionDataProtectedName,
} from "./sessionDataRoute.ts";
import type { SessionDataConfig } from "./sessionDataService.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function makeAuthLayer(
  mode: "unauthenticated" | "read-only" | "operate",
): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "operate"
      ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
      : [AuthOrchestrationReadScope];

  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-session-data-test"),
            subject: "test-user",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"]);
}

function makeFileSqliteLayer(dbPath: string) {
  return Layer.provideMerge(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA foreign_keys = ON;`;
        yield* sql`PRAGMA auto_vacuum = INCREMENTAL;`;
        yield* sql`PRAGMA journal_mode = WAL;`;
        yield* runMigrations();
      }),
    ),
    NodeSqliteClient.layer({ filename: dbPath }),
  );
}

async function createFileWithMtime(filePath: string, content: string, mtimeMs: number) {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  await NodeFSP.writeFile(filePath, content, "utf8");
  const mtimeSec = mtimeMs / 1000;
  await NodeFSP.utimes(filePath, mtimeSec, mtimeSec);
}

const isoAt = (epochMs: number) => DateTime.formatIso(DateTime.makeUnsafe(epochMs));

async function exists(target: string): Promise<boolean> {
  return NodeFSP.lstat(target)
    .then(() => true)
    .catch(() => false);
}

async function makeTempFixtureDir() {
  const rawRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-session-data-test-"));
  const root = await NodeFSP.realpath(rawRoot);
  const stateDir = NodePath.join(root, "userdata");
  const outsideDir = NodePath.join(root, "outside-target");
  await NodeFSP.mkdir(stateDir, { recursive: true });
  await NodeFSP.mkdir(outsideDir, { recursive: true });
  const config: SessionDataConfig = {
    stateDir,
    attachmentsDir: NodePath.join(stateDir, "attachments"),
    logsDir: NodePath.join(stateDir, "logs"),
    dbPath: NodePath.join(stateDir, "statev2.sqlite"),
  };
  return {
    root,
    stateDir,
    outsideDir,
    config,
    cleanup: () => NodeFSP.rm(root, { recursive: true, force: true }).catch(() => undefined),
  };
}

describe("sessionDataService helpers", () => {
  it("protects critical files and directories case-insensitively", () => {
    for (const protectedName of [
      "file-transfer",
      "FILE-TRANSFER",
      "statev2.sqlite",
      "statev2.sqlite-wal",
      "statev2.sqlite-shm",
      "STATEV2.SQLITE-journal",
      "secrets",
      "SECRETS",
      "settings.json",
      "Settings.JSON",
      "auth.json",
      "config.toml",
      "skills",
      "SKILLS",
      "acp_token.json",
    ]) {
      expect(sessionDataProtectedName(protectedName), protectedName).toBe(true);
    }

    for (const normalName of [
      "conv-123",
      "cache.bin",
      "server.log.1",
      "thread-1-00000000-0000-4000-8000-000000000001.png",
      "notes.txt",
    ]) {
      expect(sessionDataProtectedName(normalName), normalName).toBe(false);
    }
  });

  it("enforces the 6-hour recent-file protection floor even when olderThanDays is 0", () => {
    const now = Date.parse("2026-11-30T12:00:00.000Z");
    expect(sessionDataCutoff(now, 0)).toBe(now - 6 * HOUR_MS);
    expect(sessionDataCutoff(now, 1)).toBe(now - DAY_MS);
    expect(sessionDataCutoff(now, 7)).toBe(now - 7 * DAY_MS);
  });
});

describe("cleanProviderSessionData safety guards", () => {
  it.live(
    "cleans expired items while both providers are live and protects native threads, recent directories, and links",
    () =>
      Effect.gen(function* () {
        const fixture = yield* Effect.promise(() => makeTempFixtureDir());
        const now = yield* Clock.currentTimeMillis;
        const isWin = yield* HostProcess.isWindows;
        const linkType = isWin ? "junction" : "dir";
        const oldTime = now - 10 * DAY_MS;
        const recentTime = now - 2 * HOUR_MS;
        const oldTimeSec = oldTime / 1000;
        const recentTimeSec = recentTime / 1000;

        yield* Effect.ensuring(
          Effect.gen(function* () {
            const { stateDir, outsideDir, config } = fixture;

            const transferFile = NodePath.join(stateDir, "file-transfer", "shared.zip");
            const secretsFile = NodePath.join(stateDir, "secrets", "vault.key");
            const settingsFile = NodePath.join(stateDir, "settings.json");
            const codexRoot = NodePath.join(stateDir, "providers", "codex", "inst-1");
            const codexAuth = NodePath.join(codexRoot, "auth.json");
            const codexConfig = NodePath.join(codexRoot, "config.toml");
            const codexSkill = NodePath.join(codexRoot, "skills", "my-skill", "SKILL.md");
            const codexCacheDir = NodePath.join(codexRoot, "cache");
            const cacheProtectedAuth = NodePath.join(codexCacheDir, "auth.json");
            const cacheProtectedConfig = NodePath.join(codexCacheDir, "config.toml");
            const cacheProtectedSettings = NodePath.join(codexCacheDir, "settings.json");
            const cacheProtectedSkills = NodePath.join(codexCacheDir, "skills", "keep.md");
            const cacheProtectedSecrets = NodePath.join(codexCacheDir, "secrets", "nested.key");
            const cacheProtectedDb = NodePath.join(codexCacheDir, "statev2.sqlite-wal");
            const cacheRecent = NodePath.join(codexCacheDir, "recent.bin");
            const cacheExpiredDir = NodePath.join(codexCacheDir, "expired-directory");
            const cacheExpired = NodePath.join(cacheExpiredDir, "expired.bin");
            const cacheActive = NodePath.join(codexCacheDir, "codex-active-456", "cached.bin");
            const cacheRecentDir = NodePath.join(codexCacheDir, "recent-directory");
            const cacheOldMember = NodePath.join(cacheRecentDir, "old.bin");
            const outsideImportantFile = NodePath.join(outsideDir, "important.txt");
            const linkedCacheDir = NodePath.join(codexCacheDir, "linked-outside");

            const agAcp = NodePath.join(
              stateDir,
              "providers",
              "antigravity",
              "inst-a",
              "antigravity-acp",
            );
            const agConvOldDir = NodePath.join(agAcp, "conversations", "conv-expired");
            const agConvOldFile = NodePath.join(agConvOldDir, "state.pb");
            const agConvRecentDir = NodePath.join(agAcp, "conversations", "conv-recent");
            const agConvRecentFile = NodePath.join(agConvRecentDir, "state.pb");
            const agBrainActiveDir = NodePath.join(
              agAcp,
              "brain",
              "12345678-1234-4234-8234-abcdef123456",
            );
            const agBrainActiveFile = NodePath.join(agBrainActiveDir, "artifact.md");
            const childId = "12345678-1234-4234-8234-123456789abc";
            const agChildFile = NodePath.join(agAcp, "brain", childId, "artifact.md");
            const agBrainOldDir = NodePath.join(agAcp, "brain", "native-old-999");
            const agBrainOldFile = NodePath.join(agBrainOldDir, "artifact.md");
            const agTmpOldDir = NodePath.join(agAcp, "tmp", "tmp-expired");
            const agTmpOldFile = NodePath.join(agTmpOldDir, "scratch.tmp");
            const agTmpLink = NodePath.join(agAcp, "tmp", "linked-tmp");

            const keptAttachment = NodePath.join(
              config.attachmentsDir,
              "thread-keep-11111111-2222-4333-8444-555555555555.png",
            );
            const orphanAttachment = NodePath.join(
              config.attachmentsDir,
              "thread-gone-11111111-2222-4333-8444-555555555556.png",
            );
            const pendingAttachment = NodePath.join(
              config.attachmentsDir,
              "pending-11111111-2222-4333-8444-555555555557.png",
            );
            const activeLog = NodePath.join(config.logsDir, "server.log");
            const rotatedOldLog = NodePath.join(config.logsDir, "server.log.1");
            const rotatedRecentLog = NodePath.join(config.logsDir, "server.log.2");

            yield* Effect.promise(async () => {
              await createFileWithMtime(transferFile, "transfer-data", oldTime);
              await createFileWithMtime(secretsFile, "secret-data", oldTime);
              await createFileWithMtime(settingsFile, "{}", oldTime);
              await createFileWithMtime(codexAuth, '{"token":"keep"}', oldTime);
              await createFileWithMtime(codexConfig, "model = 'gpt-5'", oldTime);
              await createFileWithMtime(codexSkill, "# Skill", oldTime);
              await createFileWithMtime(cacheProtectedAuth, "keep", oldTime);
              await createFileWithMtime(cacheProtectedConfig, "keep", oldTime);
              await createFileWithMtime(cacheProtectedSettings, "keep", oldTime);
              await createFileWithMtime(cacheProtectedSkills, "keep", oldTime);
              await createFileWithMtime(cacheProtectedSecrets, "keep", oldTime);
              await createFileWithMtime(cacheProtectedDb, "keep", oldTime);
              await createFileWithMtime(cacheRecent, "recent-cache", recentTime);
              await createFileWithMtime(cacheExpired, "expired-cache-payload", oldTime);
              await NodeFSP.utimes(cacheExpiredDir, oldTimeSec, oldTimeSec);
              await createFileWithMtime(cacheActive, "active-cache-payload", oldTime);
              await NodeFSP.utimes(NodePath.dirname(cacheActive), oldTimeSec, oldTimeSec);
              await createFileWithMtime(cacheOldMember, "old-cache-payload", oldTime);
              await NodeFSP.utimes(cacheRecentDir, recentTimeSec, recentTimeSec);
              await createFileWithMtime(outsideImportantFile, "do-not-delete", oldTime);
              await NodeFSP.symlink(outsideDir, linkedCacheDir, linkType);

              await createFileWithMtime(agConvOldFile, "old-conv-bytes", oldTime);
              await NodeFSP.utimes(agConvOldDir, oldTimeSec, oldTimeSec);
              await createFileWithMtime(agConvRecentFile, "recent-conv-bytes", recentTime);
              await NodeFSP.utimes(agConvRecentDir, recentTimeSec, recentTimeSec);
              await createFileWithMtime(agBrainActiveFile, "keep-active-native", oldTime);
              await createFileWithMtime(
                NodePath.join(
                  agBrainActiveDir,
                  ".system_generated",
                  "subagents",
                  childId + ".json",
                ),
                "{}",
                oldTime,
              );
              await createFileWithMtime(agChildFile, "keep-child", oldTime);
              await NodeFSP.utimes(NodePath.dirname(agChildFile), oldTimeSec, oldTimeSec);
              await NodeFSP.utimes(agBrainActiveDir, oldTimeSec, oldTimeSec);
              await createFileWithMtime(agBrainOldFile, "old-brain-bytes", oldTime);
              await NodeFSP.utimes(agBrainOldDir, oldTimeSec, oldTimeSec);
              await createFileWithMtime(agTmpOldFile, "old-tmp-bytes", oldTime);
              await NodeFSP.utimes(agTmpOldDir, oldTimeSec, oldTimeSec);
              await NodeFSP.symlink(outsideDir, agTmpLink, linkType);

              await createFileWithMtime(keptAttachment, "keep-att", oldTime);
              await createFileWithMtime(orphanAttachment, "orphan-att-bytes", oldTime);
              await createFileWithMtime(pendingAttachment, "pending-att", oldTime);
              await createFileWithMtime(activeLog, "active-log", oldTime);
              await createFileWithMtime(rotatedOldLog, "rotated-old-log", oldTime);
              await createFileWithMtime(rotatedRecentLog, "rotated-recent-log", recentTime);
            });

            const dbLayer = makeFileSqliteLayer(config.dbPath);
            const sessionManagerLayer = Layer.succeed(ProviderSessionManagerV2, {
              isLive: (id: ProviderSessionId) => Effect.succeed(id === "ps-1" || id === "ps-codex"),
            } as unknown as ProviderSessionManagerV2["Service"]);

            const result = yield* Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              const nowIso = isoAt(now);
              yield* sql`
                INSERT INTO orchestration_v2_projection_threads (
                  thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                  created_at, updated_at, archived_at, payload_json
                ) VALUES (
                  'thread-keep', 'proj-1', 'Kept Thread', 'antigravity', 'full-access', 'default',
                  ${nowIso}, ${nowIso}, NULL, '{}'
                ), (
                  'thread-codex', 'proj-1', 'Live archived thread', 'codex', 'full-access', 'default',
                  ${nowIso}, ${nowIso}, ${nowIso}, '{}'
                )
              `;
              yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
                VALUES ('kept','thread-keep','user',0,${nowIso},${nowIso},${JSON.stringify({ attachments: [{ id: NodePath.parse(keptAttachment).name }] })})`;
              yield* sql`
                INSERT INTO orchestration_v2_projection_provider_sessions (
                  provider_session_id, thread_id, provider, status, updated_at, payload_json
                ) VALUES (
                  'ps-1', 'thread-keep', 'antigravity', 'idle', ${nowIso}, '{}'
                ), (
                  'ps-codex', 'thread-codex', 'codex', 'idle', ${nowIso}, '{}'
                )
              `;
              yield* sql`
                INSERT INTO orchestration_v2_projection_nodes (
                  node_id, thread_id, root_node_id, kind, status, payload_json
                ) VALUES ('node-1', 'thread-keep', 'node-1', 'provider', 'completed', '{}')
              `;
              yield* sql`
                INSERT INTO orchestration_v2_projection_provider_threads (
                  provider_thread_id, thread_id, owner_node_id, provider, driver, provider_session_id,
                  status, updated_at, payload_json
                ) VALUES (
                  'pt-1', NULL, 'node-1', 'gemini-account', 'antigravity', 'ps-1',
                  'idle', ${nowIso}, '{"nativeThreadRef":{"nativeId":"12345678-1234-4234-8234-abcdef123456"}}'
                ), (
                  'pt-codex', 'thread-codex', 'node-1', 'codex-account', 'codex', 'ps-codex',
                  'idle', ${nowIso}, '{"nativeThreadRef":{"nativeId":"codex-active-456"}}'
                )
              `;

              return yield* cleanProviderSessionData(
                config,
                [
                  "antigravity-conversations",
                  "antigravity-brain",
                  "antigravity-tmp",
                  "codex-cache",
                  "orphan-attachments",
                  "logs",
                  "file-transfer",
                ],
                0,
                now,
              );
            }).pipe(Effect.provide(Layer.mergeAll(dbLayer, sessionManagerLayer)));

            expect(result.ok).toBe(true);
            expect(result.removedCount).toBe(6);
            expect(result.freedBytes).toBeGreaterThan(0);
            expect(result.skippedCount).toBeGreaterThan(0);

            yield* Effect.promise(async () => {
              for (const removed of [
                cacheExpiredDir,
                agConvOldDir,
                agBrainOldDir,
                agTmpOldDir,
                orphanAttachment,
                rotatedOldLog,
              ]) {
                expect(await exists(removed), `expected removed: ${removed}`).toBe(false);
              }
              for (const kept of [
                transferFile,
                config.dbPath,
                secretsFile,
                settingsFile,
                codexAuth,
                codexConfig,
                codexSkill,
                cacheProtectedAuth,
                cacheProtectedConfig,
                cacheProtectedSettings,
                cacheProtectedSkills,
                cacheProtectedSecrets,
                cacheProtectedDb,
                cacheRecent,
                cacheActive,
                cacheOldMember,
                linkedCacheDir,
                outsideImportantFile,
                agConvRecentFile,
                agBrainActiveFile,
                agChildFile,
                agTmpLink,
                keptAttachment,
                pendingAttachment,
                activeLog,
                rotatedRecentLog,
              ]) {
                expect(await exists(kept), `expected preserved: ${kept}`).toBe(true);
              }
            });
          }),
          Effect.promise(() => fixture.cleanup()),
        );
      }),
  );
});

describe("Session Data HTTP routes", () => {
  const makeRouteHarness = (
    options: {
      readonly auth?: "unauthenticated" | "read-only" | "operate";
      readonly settings?: ServerSettings;
      readonly requestReclaim?: Effect.Effect<void, DatabaseReclaimError>;
      readonly onDispatch?: (
        command: OrchestrationV2ServerCommand,
        sql: SqlClient.SqlClient,
      ) => Effect.Effect<{
        readonly sequence: number;
        readonly storedEvents?: ReadonlyArray<{ readonly event: { readonly type: string } }>;
      }>;
    } = {},
  ) =>
    Effect.gen(function* () {
      const fixture = yield* Effect.promise(() => makeTempFixtureDir());
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      const maintenanceLockCalls = vi.fn();
      const overviewSettingsReads = vi.fn();

      const dbLayer = makeFileSqliteLayer(fixture.config.dbPath);
      const configLayer = Layer.succeed(
        ServerConfig,
        fixture.config as unknown as ServerConfig["Service"],
      );
      const settingsLayer = Layer.succeed(ServerSettingsService.ServerSettingsService, {
        getSettings: Effect.sync(() => {
          overviewSettingsReads();
          return options.settings ?? DEFAULT_SERVER_SETTINGS;
        }),
      } as unknown as ServerSettingsService.ServerSettingsService["Service"]);
      const sessionManagerLayer = Layer.succeed(ProviderSessionManagerV2, {
        isLive: () => Effect.succeed(false),
      } as unknown as ProviderSessionManagerV2["Service"]);
      const orchestratorLayer = Layer.effect(
        OrchestratorV2,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return {
            dispatch: (command: OrchestrationV2ServerCommand) => {
              dispatched.push(command);
              if (options.onDispatch) {
                return options.onDispatch(command, sql);
              }
              return Effect.succeed({ sequence: 1 });
            },
          } as unknown as OrchestratorV2["Service"];
        }),
      ).pipe(Layer.provide(dbLayer));
      const storageCleanupLayer = Layer.succeed(StorageCleanup, {
        withMaintenanceLock: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.sync(() => maintenanceLockCalls()).pipe(Effect.andThen(effect)),
      } as unknown as StorageCleanup["Service"]);

      const seed = (fn: (sql: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* fn(sql);
        }).pipe(Effect.provide(dbLayer));

      const startHandler = () => {
        const services = Layer.mergeAll(
          makeAuthLayer(options.auth ?? "operate"),
          dbLayer,
          configLayer,
          settingsLayer,
          sessionManagerLayer,
          orchestratorLayer,
          storageCleanupLayer,
          Layer.succeed(DatabaseStorage, {
            requestReclaim: options.requestReclaim ?? Effect.void,
            reclaim: Effect.void,
            status: Stream.empty,
          }),
        );
        const routeLayer = layerSessionDataRoute.pipe(
          Layer.provide(dbLayer),
          HttpRouter.provideRequest(services),
        );
        return HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
      };

      return {
        fixture,
        dispatched,
        maintenanceLockCalls,
        overviewSettingsReads,
        seed,
        startHandler,
      };
    });

  it.live("scans and cleans only local Codex account leftovers", () =>
    Effect.gen(function* () {
      const harness = yield* makeRouteHarness();
      const isWin = yield* HostProcess.isWindows;
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.promise(async () => {
        const { fixture, startHandler } = harness;
        const accounts = NodePath.join(fixture.stateDir, "codex-accounts");
        const account = NodePath.join(accounts, "local");
        const oldTime = now - 10 * DAY_MS;
        const oldSeconds = oldTime / 1000;
        const backups = [
          "state_5.sqlite.orphaned-2026-11-01",
          "state_5.sqlite-wal.orphaned-2026-11-01",
          "state_5.sqlite-shm.orphaned-2026-11-01",
          "config.toml.bak",
        ].map((name) => NodePath.join(account, name));
        const directories = ["db-backups", "tmp", "log"].map((name) =>
          NodePath.join(account, name),
        );
        const retained = [
          "auth.json",
          "state_5.sqlite",
          "state_5.sqlite-wal",
          "state_5.sqlite-shm",
        ].map((name) => NodePath.join(account, name));
        const recentBackup = NodePath.join(account, "recent.bak");
        const outsideFiles = ["log/important.log", "tmp/important.tmp", "config.bak"].map((name) =>
          NodePath.join(fixture.outsideDir, name),
        );
        for (const path of [...backups, ...retained, ...outsideFiles]) {
          await createFileWithMtime(path, "old", oldTime);
        }
        for (const directory of directories) {
          await createFileWithMtime(NodePath.join(directory, "data"), "old", oldTime);
          await NodeFSP.utimes(directory, oldSeconds, oldSeconds);
        }
        await createFileWithMtime(recentBackup, "new", now - HOUR_MS);
        const linkedAccount = NodePath.join(accounts, "linked-account");
        const linkedItems = NodePath.join(accounts, "linked-items");
        const nestedBackupDir = NodePath.join(linkedItems, "db-backups");
        await NodeFSP.mkdir(nestedBackupDir, { recursive: true });
        const links = [
          [fixture.outsideDir, linkedAccount],
          [NodePath.join(fixture.outsideDir, "log"), NodePath.join(linkedItems, "log")],
          [NodePath.join(fixture.outsideDir, "tmp"), NodePath.join(linkedItems, "tmp")],
          [fixture.outsideDir, NodePath.join(nestedBackupDir, "nested-link")],
        ] as const;
        for (const [target, link] of links) {
          await NodeFSP.symlink(target, link, isWin ? "junction" : "dir");
        }
        await NodeFSP.utimes(nestedBackupDir, oldSeconds, oldSeconds);
        const { handler, dispose } = startHandler();
        try {
          const overview = await handler(
            new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`),
          );
          expect(overview.status).toBe(200);
          const { buckets } = (await overview.json()) as {
            buckets: {
              id: string;
              cleanableItemCount: number;
              cleanableBytes: number;
              totalBytes: number;
            }[];
          };
          const eligibleCount = backups.length + directories.length;
          expect(buckets.find(({ id }) => id === "codex-cache")).toMatchObject({
            cleanableItemCount: eligibleCount,
            cleanableBytes: eligibleCount * 3,
            totalBytes: (eligibleCount + 1) * 3,
          });
          const clean = await handler(
            new Request(`http://127.0.0.1:3773${SESSION_DATA_CLEAN_PROVIDER_PATH}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ bucketIds: ["codex-cache"], olderThanDays: 0 }),
            }),
          );
          expect(clean.status).toBe(200);
          expect(await clean.json()).toMatchObject({
            removedCount: eligibleCount,
            freedBytes: eligibleCount * 3,
          });
          for (const path of [...backups, ...directories]) {
            expect(await exists(path), path).toBe(false);
          }
          for (const path of [...retained, ...outsideFiles]) {
            expect(await NodeFSP.readFile(path, "utf8"), path).toBe("old");
          }
          expect(await NodeFSP.readFile(recentBackup, "utf8")).toBe("new");
          for (const [, link] of links) {
            expect((await NodeFSP.lstat(link)).isSymbolicLink(), link).toBe(true);
          }
        } finally {
          await dispose();
        }
      }).pipe(Effect.ensuring(Effect.promise(() => harness.fixture.cleanup())));
    }),
  );

  it.live(
    "enforces auth/scopes and serves GET /overview, POST /delete-threads (skipping pinned/active), POST /compact-database, and POST /clean-provider-data",
    () =>
      Effect.gen(function* () {
        const unauthHarness = yield* makeRouteHarness({ auth: "unauthenticated" });
        yield* Effect.ensuring(
          Effect.promise(async () => {
            const { handler, dispose } = unauthHarness.startHandler();
            try {
              const res = await handler(
                new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`, {
                  method: "GET",
                }),
              );
              expect(res.status).toBe(401);
            } finally {
              await dispose();
            }
          }),
          Effect.promise(() => unauthHarness.fixture.cleanup()),
        );

        const readOnlyHarness = yield* makeRouteHarness({ auth: "read-only" });
        yield* Effect.ensuring(
          Effect.promise(async () => {
            const { handler, dispose } = readOnlyHarness.startHandler();
            try {
              const res = await handler(
                new Request(`http://127.0.0.1:3773${SESSION_DATA_DELETE_THREADS_PATH}`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ threadIds: ["t-1"] }),
                }),
              );
              expect(res.status).toBe(403);
            } finally {
              await dispose();
            }
          }),
          Effect.promise(() => readOnlyHarness.fixture.cleanup()),
        );

        const harness = yield* makeRouteHarness({ auth: "operate" });
        const now = yield* Clock.currentTimeMillis;
        const oldIso = isoAt(now - 30 * DAY_MS);
        const recentIso = isoAt(now - HOUR_MS);
        const oldDate = now - 10 * DAY_MS;

        yield* Effect.ensuring(
          Effect.gen(function* () {
            const transferFile = NodePath.join(
              harness.fixture.stateDir,
              "file-transfer",
              "keep.bin",
            );
            const expiredCache = NodePath.join(
              harness.fixture.stateDir,
              "providers",
              "codex",
              "inst-1",
              "cache",
              "stale.bin",
            );
            yield* Effect.promise(async () => {
              await createFileWithMtime(transferFile, "keep-transfer", oldDate);
              await createFileWithMtime(expiredCache, "stale-cache-data", oldDate);
            });

            yield* harness.seed((sql) =>
              Effect.gen(function* () {
                yield* sql`CREATE TABLE compact_test (payload BLOB)`;
                yield* sql`INSERT INTO compact_test VALUES (zeroblob(524288))`;
                yield* sql`DELETE FROM compact_test`;
                yield* sql`
                  INSERT INTO projection_projects (
                    project_id, title, workspace_root, scripts_json, created_at, updated_at
                  ) VALUES ('proj-1', '主项目', '/repo', '[]', ${oldIso}, ${recentIso})
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, archived_at, payload_json
                  ) VALUES (
                    'thread-pinned', 'proj-1', '置顶会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso},
                    ${JSON.stringify({ pinnedAt: oldIso, pinOrderKey: "a" })}
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, archived_at, payload_json
                  ) VALUES (
                    'thread-active', 'proj-1', '运行中会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${recentIso}, NULL, '{}'
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_runs (
                    run_id, thread_id, ordinal, provider, status, requested_at, payload_json
                  ) VALUES ('run-1', 'thread-active', 1, 'codex', 'running', ${recentIso}, '{}')
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, archived_at, payload_json
                  ) VALUES (
                    'thread-archived-old', 'proj-1', '旧归档会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso}, '{}'
                  )
                `;
                for (const kind of ["butler", "assistant"]) {
                  yield* sql`
                    INSERT INTO orchestration_v2_projection_threads (
                      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                      created_at, updated_at, archived_at, payload_json
                    ) VALUES (
                      ${`thread-${kind}`}, 'proj-1', ${kind}, 'codex', 'full-access', 'default',
                      ${oldIso}, ${oldIso}, ${kind === "assistant" ? oldIso : null},
                      ${JSON.stringify({ assistantProfile: { kind } })}
                    )
                  `;
                }
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, archived_at, payload_json
                  ) VALUES (
                    'thread-idle-explicit', 'proj-1', '普通闲置会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${recentIso}, NULL, '{}'
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, deleted_at, payload_json
                  ) VALUES (
                    'thread-deleted', 'proj-1', 'Deleted thread', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso}, '{}'
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_messages (
                    message_id, thread_id, role, streaming, created_at, updated_at, payload_json
                  ) VALUES (
                    'msg-1', 'thread-idle-explicit', 'user', 0, ${recentIso}, ${recentIso},
                    '{"text":"hello session data"}'
                  )
                `;
              }),
            );

            yield* Effect.promise(async () => {
              const { handler, dispose } = harness.startHandler();
              try {
                await createFileWithMtime(
                  NodePath.join(
                    harness.fixture.config.attachmentsDir,
                    "thread-idle-explicit-11111111-2222-4333-8444-555555555555.png",
                  ),
                  "data",
                  now,
                );
                await createFileWithMtime(
                  NodePath.join(
                    harness.fixture.config.attachmentsDir,
                    "pending-11111111-2222-4333-8444-555555555556.png",
                  ),
                  "pending",
                  now,
                );
                const overviewRequest = () =>
                  handler(new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`));
                const [overviewRes, concurrentOverview] = await Promise.all([
                  overviewRequest(),
                  overviewRequest(),
                ]);
                expect(concurrentOverview.status).toBe(200);
                expect((await overviewRequest()).status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(1);
                const forcedRefreshRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}?refresh=1`),
                );
                expect(forcedRefreshRes.status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(2);
                expect((await overviewRequest()).status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(2);
                expect(overviewRes.status).toBe(200);
                const overview = (await overviewRes.json()) as {
                  readonly database: {
                    readonly fileBytes: number;
                    readonly activeThreadCount: number;
                    readonly archivedThreadCount: number;
                    readonly deletedThreadCount: number;
                  };
                  readonly buckets: ReadonlyArray<{
                    readonly id: string;
                    readonly cleanable: boolean;
                    readonly cleanableItemCount: number;
                  }>;
                  readonly threads: ReadonlyArray<{
                    readonly threadId: string;
                    readonly projectName: string;
                    readonly pinned: boolean;
                    readonly active: boolean;
                    readonly protectedAssistant: boolean;
                    readonly messageCount: number;
                  }>;
                };
                expect(overview.database.fileBytes).toBeGreaterThan(0);
                expect(overview.database.activeThreadCount).toBe(3);
                expect(overview.database.archivedThreadCount).toBe(3);
                expect(overview.database.deletedThreadCount).toBe(1);

                const byId = new Map(overview.threads.map((t) => [t.threadId, t]));
                expect(byId.get("thread-pinned")?.pinned).toBe(true);
                expect(byId.get("thread-active")?.active).toBe(true);
                expect(byId.get("thread-butler")?.protectedAssistant).toBe(true);
                expect(byId.get("thread-assistant")?.protectedAssistant).toBe(true);
                expect(byId.get("thread-idle-explicit")?.projectName).toBe("主项目");
                expect(byId.get("thread-idle-explicit")).toMatchObject({ attachmentBytes: 4 });
                expect(
                  overview.buckets.find((bucket) => bucket.id === "attachments"),
                ).toMatchObject({
                  totalBytes: 11,
                });
                expect(byId.get("thread-idle-explicit")?.messageCount).toBe(1);

                const transferBucket = overview.buckets.find((b) => b.id === "file-transfer");
                const codexCacheBucket = overview.buckets.find((b) => b.id === "codex-cache");
                expect(transferBucket?.cleanable).toBe(false);
                expect(codexCacheBucket?.cleanableItemCount).toBe(1);

                const badDeleteRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_DELETE_THREADS_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({}),
                  }),
                );
                expect(badDeleteRes.status).toBe(400);

                const deleteRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_DELETE_THREADS_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      threadIds: [
                        ThreadId.make("thread-pinned"),
                        ThreadId.make("thread-active"),
                        ThreadId.make("thread-idle-explicit"),
                        ThreadId.make("thread-butler"),
                      ],
                      archivedOlderThanDays: 7,
                    }),
                  }),
                );
                expect(deleteRes.status).toBe(200);
                const deleteJson = (await deleteRes.json()) as {
                  readonly ok: boolean;
                  readonly deletedCount: number;
                  readonly skippedCount: number;
                };
                expect(deleteJson.ok).toBe(true);
                expect(deleteJson.deletedCount).toBe(2);
                expect(deleteJson.skippedCount).toBe(4);

                const deletedIds = harness.dispatched
                  .filter((cmd) => cmd.type === "thread.delete")
                  .map((cmd) => cmd.threadId)
                  .sort();
                expect(deletedIds).toEqual(["thread-archived-old", "thread-idle-explicit"]);
                const readsAfterDelete = harness.overviewSettingsReads.mock.calls.length;
                expect((await overviewRequest()).status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(readsAfterDelete + 1);

                const compactRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_COMPACT_DB_PATH}`, {
                    method: "POST",
                  }),
                );
                expect(compactRes.status).toBe(200);
                const compactJson = (await compactRes.json()) as {
                  readonly ok: boolean;
                  readonly beforeBytes: number;
                  readonly afterBytes: number;
                  readonly deletedEventCount: number;
                  readonly purgedRowCount: number;
                  readonly reclaimedPages: number;
                };
                expect(compactJson.ok).toBe(true);
                expect(compactJson.beforeBytes).toBeGreaterThan(0);
                expect(compactJson.afterBytes).toBeGreaterThan(0);
                expect(compactJson.reclaimedPages).toBeGreaterThan(0);
                const settingsReads = harness.overviewSettingsReads.mock.calls.length;
                expect((await overviewRequest()).status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(settingsReads + 1);
                expect(harness.maintenanceLockCalls).toHaveBeenCalledTimes(2);

                const badCleanRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_CLEAN_PROVIDER_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ bucketIds: [] }),
                  }),
                );
                expect(badCleanRes.status).toBe(400);

                const cleanRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_CLEAN_PROVIDER_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      bucketIds: ["codex-cache", "file-transfer"],
                      olderThanDays: 7,
                    }),
                  }),
                );
                expect(cleanRes.status).toBe(200);
                expect(harness.maintenanceLockCalls).toHaveBeenCalledTimes(3);
                const cleanJson = (await cleanRes.json()) as {
                  readonly ok: boolean;
                  readonly removedCount: number;
                  readonly freedBytes: number;
                  readonly skippedCount: number;
                };
                expect(cleanJson.ok).toBe(true);
                expect(cleanJson.removedCount).toBe(1);
                expect(cleanJson.freedBytes).toBeGreaterThan(0);
                expect(cleanJson.skippedCount).toBe(1);
                expect(await exists(expiredCache)).toBe(false);
                expect(await exists(transferFile)).toBe(true);
                const readsAfterClean = harness.overviewSettingsReads.mock.calls.length;
                expect((await overviewRequest()).status).toBe(200);
                expect(harness.overviewSettingsReads).toHaveBeenCalledTimes(readsAfterClean + 1);
              } finally {
                await dispose();
              }
            });
          }),
          Effect.promise(() => harness.fixture.cleanup()),
        );
      }),
  );

  it.live(
    "does not misclassify forked threads as subagents in overview or includeSubagentsOnly cleanup",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeRouteHarness({ auth: "operate" });
        const now = yield* Clock.currentTimeMillis;
        const oldIso = isoAt(now - 30 * DAY_MS);

        yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* harness.seed((sql) =>
              sql`
                INSERT INTO orchestration_v2_projection_threads (
                  thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                  created_at, updated_at, archived_at, payload_json
                ) VALUES
                  (
                    'thread-root', 'proj-1', '主会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso},
                    ${JSON.stringify({
                      lineage: {
                        parentThreadId: null,
                        relationshipToParent: null,
                        rootThreadId: "thread-root",
                      },
                    })}
                  ),
                  (
                    'thread-forked', 'proj-1', '分叉会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso},
                    ${JSON.stringify({
                      lineage: {
                        parentThreadId: "thread-root",
                        relationshipToParent: "fork",
                        rootThreadId: "thread-root",
                      },
                      delegatedFrom: null,
                    })}
                  ),
                  (
                    'thread-subagent', 'proj-1', '子智能体会话', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso},
                    ${JSON.stringify({
                      lineage: {
                        parentThreadId: "thread-root",
                        relationshipToParent: "subagent",
                        rootThreadId: "thread-root",
                      },
                      delegatedFrom: null,
                    })}
                  ),
                  (
                    'thread-delegated', 'proj-1', '跨环境委派子任务', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso},
                    ${JSON.stringify({
                      lineage: {
                        parentThreadId: null,
                        relationshipToParent: null,
                        rootThreadId: "thread-delegated",
                      },
                      delegatedFrom: {
                        environmentId: "env-remote",
                        threadId: "thread-parent",
                      },
                    })}
                  )
              `.pipe(Effect.asVoid),
            );

            yield* Effect.promise(async () => {
              const { handler, dispose } = harness.startHandler();
              try {
                const overviewRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`, {
                    method: "GET",
                  }),
                );
                expect(overviewRes.status).toBe(200);
                const overview = (await overviewRes.json()) as {
                  readonly threads: ReadonlyArray<{
                    readonly threadId: string;
                    readonly isSubagent: boolean;
                  }>;
                };
                const byId = new Map(overview.threads.map((t) => [t.threadId, t.isSubagent]));
                expect(byId.get("thread-root")).toBe(false);
                expect(byId.get("thread-forked")).toBe(false);
                expect(byId.get("thread-subagent")).toBe(true);
                expect(byId.get("thread-delegated")).toBe(true);

                const deleteRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_DELETE_THREADS_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      threadIds: [ThreadId.make("thread-forked")],
                      archivedOlderThanDays: 7,
                      includeSubagentsOnly: true,
                    }),
                  }),
                );
                expect(deleteRes.status).toBe(200);
                const deleteJson = (await deleteRes.json()) as {
                  readonly ok: boolean;
                  readonly deletedCount: number;
                  readonly skippedCount: number;
                };
                expect(deleteJson.ok).toBe(true);
                expect(deleteJson.deletedCount).toBe(2);
                expect(deleteJson.skippedCount).toBe(1);

                const deletedIds = harness.dispatched
                  .filter((cmd) => cmd.type === "thread.delete")
                  .map((cmd) => cmd.threadId)
                  .sort();
                expect(deletedIds).toEqual(["thread-delegated", "thread-subagent"]);
              } finally {
                await dispose();
              }
            });
          }),
          Effect.promise(() => harness.fixture.cleanup()),
        );
      }),
  );

  it.live(
    "re-validates live thread state before each deletion and respects atomic guard skips during concurrent changes",
    () =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const oldIso = isoAt(now - 30 * DAY_MS);
        const recentIso = isoAt(now - HOUR_MS);
        let mutatedMidBatch = false;

        const harness = yield* makeRouteHarness({
          auth: "operate",
          onDispatch: (command, sql) =>
            Effect.gen(function* () {
              if (command.type !== "thread.delete") {
                return { sequence: 1 };
              }
              if (command.threadId === ThreadId.make("thread-01-first") && !mutatedMidBatch) {
                mutatedMidBatch = true;
                // Simulate concurrent user/agent mutations occurring after initial batch selection:
                // 1) unarchived, 2) pinned, 3) resumed running, 4) updated inside the 6h recent window.
                yield* sql`
                  UPDATE orchestration_v2_projection_threads
                  SET archived_at = NULL, updated_at = ${recentIso}
                  WHERE thread_id = 'thread-02-unarchived'
                `;
                yield* sql`
                  UPDATE orchestration_v2_projection_threads
                  SET payload_json = ${JSON.stringify({ pinnedAt: recentIso, pinOrderKey: "p1" })}
                  WHERE thread_id = 'thread-03-pinned'
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_runs (
                    run_id, thread_id, ordinal, provider, status, requested_at, payload_json
                  ) VALUES ('run-concurrent', 'thread-04-resumed', 1, 'codex', 'running', ${recentIso}, '{}')
                `;
                yield* sql`
                  UPDATE orchestration_v2_projection_threads
                  SET updated_at = ${recentIso}
                  WHERE thread_id = 'thread-05-touched-recent'
                `;
                return {
                  sequence: 1,
                  storedEvents: [{ event: { type: "thread.deleted" } }],
                };
              }
              if (command.threadId === ThreadId.make("thread-06-lock-guard-skip")) {
                // Simulate an atomic lock-time guard rejection returning no domain events.
                return {
                  sequence: 2,
                  storedEvents: [],
                };
              }
              return {
                sequence: 3,
                storedEvents: [{ event: { type: "thread.deleted" } }],
              };
            }).pipe(Effect.orDie),
        });

        yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* harness.seed((sql) =>
              Effect.gen(function* () {
                for (const id of [
                  "thread-01-first",
                  "thread-02-unarchived",
                  "thread-03-pinned",
                  "thread-04-resumed",
                  "thread-05-touched-recent",
                  "thread-06-lock-guard-skip",
                ]) {
                  yield* sql`
                    INSERT INTO orchestration_v2_projection_threads (
                      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                      created_at, updated_at, archived_at, payload_json
                    ) VALUES (
                      ${id}, 'proj-1', ${id}, 'codex', 'full-access', 'default',
                      ${oldIso}, ${oldIso}, ${oldIso}, '{}'
                    )
                  `;
                }
                yield* sql`
                  INSERT INTO orchestration_v2_projection_messages (
                    message_id, thread_id, role, streaming, created_at, updated_at, payload_json
                  ) VALUES (
                    'msg-lock-skip', 'thread-06-lock-guard-skip', 'user', 0, ${oldIso}, ${oldIso},
                    '{"text":"must survive lock guard skip"}'
                  )
                `;
              }),
            );

            yield* Effect.promise(async () => {
              const { handler, dispose } = harness.startHandler();
              try {
                const deleteRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_DELETE_THREADS_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ archivedOlderThanDays: 7 }),
                  }),
                );
                expect(deleteRes.status).toBe(200);
                const deleteJson = (await deleteRes.json()) as {
                  readonly ok: boolean;
                  readonly deletedCount: number;
                  readonly skippedCount: number;
                };
                expect(deleteJson.ok).toBe(true);
                expect(deleteJson.deletedCount).toBe(1);
                expect(deleteJson.skippedCount).toBe(5);

                const deleteCommands = harness.dispatched.filter(
                  (
                    cmd,
                  ): cmd is Extract<
                    OrchestrationV2ServerCommand,
                    { readonly type: "thread.delete" }
                  > => cmd.type === "thread.delete",
                );
                expect(deleteCommands.map((cmd) => cmd.threadId)).toEqual([
                  "thread-01-first",
                  "thread-06-lock-guard-skip",
                ]);
                for (const cmd of deleteCommands) {
                  expect(cmd.cleanupGuard?.requireUnpinned).toBe(true);
                  expect(cmd.cleanupGuard?.requireInactive).toBe(true);
                  expect(cmd.cleanupGuard?.requireArchivedBefore).toBeDefined();
                  expect(cmd.cleanupGuard?.requireUpdatedBefore).toBeDefined();
                }
              } finally {
                await dispose();
              }
            });

            yield* harness.seed((sql) =>
              Effect.gen(function* () {
                const surviving = yield* sql<{ readonly message_id: string }>`
                  SELECT message_id FROM orchestration_v2_projection_messages
                  WHERE thread_id = 'thread-06-lock-guard-skip'
                `;
                expect(surviving.map((row) => row.message_id)).toEqual(["msg-lock-skip"]);
              }),
            );
          }),
          Effect.promise(() => harness.fixture.cleanup()),
        );
      }),
  );

  it.live(
    "measures Chinese and multi-byte UTF-8 payloads by true byte length rather than SQLite character count",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeRouteHarness({ auth: "operate" });
        const now = yield* Clock.currentTimeMillis;
        const recentIso = isoAt(now - HOUR_MS);

        const zhThreadPayload = JSON.stringify({ note: "微光中文会话属性".repeat(20) });
        const zhMessagePayload1 = JSON.stringify({
          text: "微光星尘会话存储体积统计按真实字节计费测试".repeat(80),
        });
        const zhMessagePayload2 = JSON.stringify({
          text: "中文三字节与表情四字节🚀✨测试".repeat(40),
          attachments: [
            { name: "二进制附件🚀", data: Buffer.from([0, 255, 128, 10]).toString("base64") },
          ],
        });
        const zhTurnItemPayload = JSON.stringify({
          title: "中文工具执行输出与思考过程".repeat(60),
          output: "这是一段包含大量汉字的回归测试文本。".repeat(60),
        });
        // ASCII thread has MORE characters than Chinese messages+turnItems combined,
        // yet FEWER UTF-8 bytes, so true UTF-8 accounting must rank Chinese thread first.
        const asciiThreadPayload = "{}";
        const asciiMessagePayload = JSON.stringify({ text: "a".repeat(7_000) });

        const expectedZhBytes =
          Buffer.byteLength(zhThreadPayload, "utf8") +
          Buffer.byteLength(zhMessagePayload1, "utf8") +
          Buffer.byteLength(zhMessagePayload2, "utf8") +
          Buffer.byteLength(zhTurnItemPayload, "utf8");
        const zhCharLength =
          zhThreadPayload.length +
          zhMessagePayload1.length +
          zhMessagePayload2.length +
          zhTurnItemPayload.length;
        const expectedAsciiBytes =
          Buffer.byteLength(asciiThreadPayload, "utf8") +
          Buffer.byteLength(asciiMessagePayload, "utf8");

        expect(zhCharLength).toBeLessThan(asciiMessagePayload.length);
        expect(expectedZhBytes).toBeGreaterThan(expectedAsciiBytes);

        const zhEventPayload = JSON.stringify({ summary: "历史事件中文负载".repeat(50) });
        const zhEventMetadata = JSON.stringify({ actor: "星尘助手".repeat(20) });
        const expectedEventBytes =
          Buffer.byteLength(zhEventPayload) + Buffer.byteLength(zhEventMetadata);

        yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* harness.seed((sql) =>
              Effect.gen(function* () {
                yield* sql`
                  INSERT INTO projection_projects (
                    project_id, title, workspace_root, scripts_json, created_at, updated_at
                  ) VALUES ('proj-utf8', '中文测试项目', '/repo', '[]', ${recentIso}, ${recentIso})
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, payload_json
                  ) VALUES
                    (
                      'thread-utf8-zh', 'proj-utf8', '中文大体积会话', 'codex', 'full-access', 'default',
                      ${recentIso}, ${recentIso}, ${zhThreadPayload}
                    ),
                    (
                      'thread-ascii-wide', 'proj-utf8', 'ASCII Thread', 'codex', 'full-access', 'default',
                      ${recentIso}, ${recentIso}, ${asciiThreadPayload}
                    )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_messages (
                    message_id, thread_id, role, streaming, created_at, updated_at, payload_json
                  ) VALUES
                    ('msg-zh-1', 'thread-utf8-zh', 'assistant', 0, ${recentIso}, ${recentIso}, ${zhMessagePayload1}),
                    ('msg-zh-2', 'thread-utf8-zh', 'user', 0, ${recentIso}, ${recentIso}, ${zhMessagePayload2}),
                    ('msg-zh-empty', 'thread-utf8-zh', 'assistant', 0, ${recentIso}, ${recentIso}, ''),
                    ('msg-ascii-1', 'thread-ascii-wide', 'assistant', 0, ${recentIso}, ${recentIso}, ${asciiMessagePayload})
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_turn_items (
                    turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
                  ) VALUES (
                    'item-zh-1', 'thread-utf8-zh', 1, 'reasoning', 'completed', ${recentIso}, ${zhTurnItemPayload}
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_events (
                    event_id, aggregate_kind, stream_id, stream_version, event_type,
                    occurred_at, actor_kind, payload_json, metadata_json
                  ) VALUES (
                    'evt-zh-1', 'thread', 'thread-utf8-zh', 1, 'thread.message',
                    ${recentIso}, 'system', ${zhEventPayload}, ${zhEventMetadata}
                  )
                `;

                const eventByteRows = yield* sql<{ readonly bytes: number }>`
                  SELECT COALESCE(
                    SUM(
                      COALESCE(LENGTH(CAST(payload_json AS BLOB)), 0) +
                      COALESCE(LENGTH(CAST(metadata_json AS BLOB)), 0)
                    ),
                    0
                  ) AS bytes
                  FROM orchestration_events
                `;
                expect(eventByteRows[0]?.bytes).toBe(expectedEventBytes);
                // Shadow SQLite's dbstat table so the overview exercises its byte-count fallback.
                yield* sql`CREATE TABLE dbstat (name TEXT)`;
              }),
            );

            yield* Effect.promise(async () => {
              const { handler, dispose } = harness.startHandler();
              try {
                const res = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`, {
                    method: "GET",
                  }),
                );
                expect(res.status).toBe(200);
                const overview = (await res.json()) as {
                  readonly database: { readonly eventsBytes: number };
                  readonly threads: ReadonlyArray<{
                    readonly threadId: string;
                    readonly estimatedBytes: number;
                    readonly messageCount: number;
                    readonly turnItemCount: number;
                  }>;
                };

                expect(overview.threads.map((t) => t.threadId)).toEqual([
                  "thread-utf8-zh",
                  "thread-ascii-wide",
                ]);
                const zhThread = overview.threads[0]!;
                const asciiThread = overview.threads[1]!;

                expect(overview.database.eventsBytes).toBe(expectedEventBytes);
                expect(zhThread.messageCount).toBe(3);
                expect(zhThread.turnItemCount).toBe(1);
                expect(zhThread.estimatedBytes).toBe(expectedZhBytes);
                expect(zhThread.estimatedBytes).toBeGreaterThan(zhCharLength * 2);
                expect(asciiThread.estimatedBytes).toBe(expectedAsciiBytes);
              } finally {
                await dispose();
              }
            });
          }),
          Effect.promise(() => harness.fixture.cleanup()),
        );
      }),
  );

  it.live(
    "protects fork-visible source attachments and 6h recent uploads, exposes breakdown/heavyDataDir/reclaimScheduled, and handles request-reclaim",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeRouteHarness();
        const now = yield* Clock.currentTimeMillis;
        const oldIso = isoAt(now - 10 * DAY_MS);
        const recentIso = isoAt(now - HOUR_MS);
        const oldMs = now - 10 * DAY_MS;
        const recentMs = now - 2 * HOUR_MS;

        yield* Effect.ensuring(
          Effect.gen(function* () {
            const keptByForkId = "thread-parent-11111111-1111-4111-8111-111111111111";
            const afterForkId = "thread-parent-22222222-2222-4222-8222-222222222222";
            const recentUnrefId = "thread-fork-33333333-3333-4333-8333-333333333333";
            const oldUnrefId = "thread-fork-44444444-4444-4444-8444-444444444444";

            const keptByForkPath = NodePath.join(
              harness.fixture.config.attachmentsDir,
              `${keptByForkId}.png`,
            );
            const afterForkPath = NodePath.join(
              harness.fixture.config.attachmentsDir,
              `${afterForkId}.png`,
            );
            const recentUnrefPath = NodePath.join(
              harness.fixture.config.attachmentsDir,
              `${recentUnrefId}.png`,
            );
            const oldUnrefPath = NodePath.join(
              harness.fixture.config.attachmentsDir,
              `${oldUnrefId}.png`,
            );

            yield* Effect.promise(async () => {
              await createFileWithMtime(keptByForkPath, "fork-visible", oldMs);
              await createFileWithMtime(afterForkPath, "post-fork-orphan", oldMs);
              await createFileWithMtime(recentUnrefPath, "recent-6h", recentMs);
              await createFileWithMtime(oldUnrefPath, "old-unref", oldMs);
            });

            yield* harness.seed((sql) =>
              Effect.gen(function* () {
                yield* sql`
                  INSERT INTO orchestration_v2_projection_threads (
                    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
                    created_at, updated_at, deleted_at, payload_json
                  ) VALUES (
                    'thread-parent', 'proj-1', 'Deleted Source', 'codex', 'full-access', 'default',
                    ${oldIso}, ${oldIso}, ${oldIso}, '{}'
                  ), (
                    'thread-fork', 'proj-1', 'Live Fork', 'codex', 'full-access', 'default',
                    ${oldIso}, ${recentIso}, NULL,
                    ${JSON.stringify({
                      forkedFrom: { type: "run", threadId: "thread-parent", runId: "run-1" },
                    })}
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_runs (
                    run_id, thread_id, ordinal, provider, status, requested_at, payload_json
                  ) VALUES
                    ('run-1', 'thread-parent', 1, 'codex', 'completed', ${oldIso}, '{}'),
                    ('run-2', 'thread-parent', 2, 'codex', 'completed', ${oldIso}, '{}')
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_context_transfers (
                    context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json
                  ) VALUES (
                    'xfer-1', 'thread-parent', 'thread-fork', 'fork', 'completed', ${oldIso}, '{}'
                  )
                `;
                yield* sql`
                  INSERT INTO orchestration_v2_projection_messages (
                    message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
                  ) VALUES
                    ('m-1', 'thread-parent', 'run-1', 'user', 0, ${oldIso}, ${oldIso},
                      ${JSON.stringify({ attachments: [{ id: keptByForkId }] })}),
                    ('m-2', 'thread-parent', 'run-2', 'user', 0, ${oldIso}, ${oldIso},
                      ${JSON.stringify({ attachments: [{ id: afterForkId }] })})
                `;
              }),
            );

            yield* Effect.promise(async () => {
              const { handler, dispose } = harness.startHandler();
              try {
                const overviewRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_OVERVIEW_PATH}`),
                );
                expect(overviewRes.status).toBe(200);
                const overview = (await overviewRes.json()) as {
                  readonly heavyDataDir?: {
                    readonly configuredPath: string | null;
                    readonly activePath: string | null;
                    readonly mounted: boolean;
                    readonly warning: string | null;
                  };
                  readonly reclaimScheduled?: boolean;
                  readonly database: {
                    readonly breakdown?: {
                      readonly turnItemsBytes: number;
                      readonly nodesBytes: number;
                      readonly eventsBytes: number;
                      readonly legacyEventsBytes: number;
                      readonly messagesBytes: number;
                      readonly indexesBytes: number;
                      readonly freelistBytes: number;
                    };
                  };
                };
                expect(overview.heavyDataDir).toEqual({
                  configuredPath: null,
                  activePath: harness.fixture.stateDir,
                  mounted: false,
                  warning: null,
                });
                expect(overview.reclaimScheduled).toBe(false);
                if (overview.database.breakdown) {
                  expect(typeof overview.database.breakdown.turnItemsBytes).toBe("number");
                  expect(typeof overview.database.breakdown.nodesBytes).toBe("number");
                  expect(typeof overview.database.breakdown.indexesBytes).toBe("number");
                }

                const cleanRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_CLEAN_PROVIDER_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ bucketIds: ["orphan-attachments"], olderThanDays: 0 }),
                  }),
                );
                expect(cleanRes.status).toBe(200);
                expect(await exists(keptByForkPath)).toBe(true);
                expect(await exists(recentUnrefPath)).toBe(true);
                expect(await exists(afterForkPath)).toBe(false);
                expect(await exists(oldUnrefPath)).toBe(false);

                const reclaimRes = await handler(
                  new Request(`http://127.0.0.1:3773${SESSION_DATA_REQUEST_RECLAIM_PATH}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: "{}",
                  }),
                );
                expect(reclaimRes.status).toBe(200);
                expect(await reclaimRes.json()).toEqual({ ok: true, scheduled: true });
              } finally {
                await dispose();
              }
            });
          }),
          Effect.promise(() => harness.fixture.cleanup()),
        );

        const conflictHarness = yield* makeRouteHarness({
          requestReclaim: Effect.fail(new DatabaseReclaimError({ reason: "已有缩容任务待执行。" })),
        });
        yield* Effect.ensuring(
          Effect.promise(async () => {
            const { handler, dispose } = conflictHarness.startHandler();
            try {
              const res = await handler(
                new Request(`http://127.0.0.1:3773${SESSION_DATA_REQUEST_RECLAIM_PATH}`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: "{}",
                }),
              );
              expect(res.status).toBe(409);
              expect(await res.json()).toEqual({ error: "已有缩容任务待执行。" });
            } finally {
              await dispose();
            }
          }),
          Effect.promise(() => conflictHarness.fixture.cleanup()),
        );
      }),
  );
});
