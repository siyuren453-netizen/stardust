// @effect-diagnostics nodeBuiltinImport:off - disposable temp fixtures for subagent archive/restore route tests.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { ServerConfig } from "../config.ts";
import {
  MoveSourceCleanupError,
  movePathSafely,
  normalizePathForCompare,
} from "../storageTidyFs.ts";
import {
  SUBAGENT_ARCHIVE_ACTION_PATH,
  SUBAGENT_ARCHIVES_PATH,
  SUBAGENT_DELETE_ACTION_PATH,
  SUBAGENT_RESTORE_ACTION_PATH,
  createSubagentArchiveRouteLayer,
  type SubagentArchiveEntry,
  type SubagentArchivesResponse,
} from "./subagentArchiveRoute.ts";

const DAY_MS = 86_400_000;
const BASE_NOW_MS = Date.parse("2026-11-27T12:00:00.000Z");

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await NodeFSP.realpath(await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  }
});

async function writeAgedFile(filePath: string, content: string, ageDays: number): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  await NodeFSP.writeFile(filePath, content, "utf8");
  const ts = (BASE_NOW_MS - ageDays * DAY_MS) / 1000;
  await NodeFSP.utimes(filePath, ts, ts);
}

async function ageTree(dirPath: string, ageDays: number): Promise<void> {
  const ts = (BASE_NOW_MS - ageDays * DAY_MS) / 1000;
  for (const name of await NodeFSP.readdir(dirPath)) {
    const child = NodePath.join(dirPath, name);
    const st = await NodeFSP.lstat(child);
    if (st.isDirectory()) {
      await ageTree(child, ageDays);
    } else if (st.isFile()) {
      await NodeFSP.utimes(child, ts, ts);
    }
  }
  await NodeFSP.utimes(dirPath, ts, ts);
}

function makeAuthLayer(
  mode: "unauthenticated" | "no-scope" | "read-only" | "full",
): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "full"
      ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
      : mode === "read-only"
        ? [AuthOrchestrationReadScope]
        : [];
  const stub = {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-archive-test"),
            subject: "tester",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];
  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

function makeHarness(input: {
  readonly auth: "unauthenticated" | "no-scope" | "read-only" | "full";
  readonly database?: typeof Sqlite.layerMemory;
  readonly isLive?: (id: string) => boolean;
  readonly scanRoots?: ReadonlyArray<string>;
  readonly archiveRoot?: string;
  readonly stateDir?: string;
  readonly nowMs?: () => number;
  readonly movePath?: (source: string, destination: string) => Promise<void>;
  readonly writeManifestFile?: (
    tempPath: string,
    finalPath: string,
    content: string,
  ) => Promise<void>;
}) {
  let layer = createSubagentArchiveRouteLayer({
    scanRoots: input.scanRoots,
    archiveRoot: input.archiveRoot,
    nowMs: input.nowMs ?? (() => BASE_NOW_MS),
    movePath: input.movePath,
    writeManifestFile: input.writeManifestFile,
  }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        makeAuthLayer(input.auth),
        input.database ?? Sqlite.layerMemory,
        Layer.mock(ProviderSessionManagerV2)({
          isLive: (id) => Effect.succeed(input.isLive?.(id) ?? false),
        }),
      ),
    ),
  );
  if (input.stateDir !== undefined) {
    layer = layer.pipe(
      Layer.provideMerge(
        Layer.succeed(ServerConfig, {
          stateDir: input.stateDir,
        } as unknown as ServerConfig["Service"]),
      ),
    );
  }
  return HttpRouter.toWebHandler(layer, { disableLogger: true });
}

describe("subagentArchiveRoute", () => {
  it("enforces authentication (401) and scope checks (403) across GET and POST routes", async () => {
    const stateDir = await makeTempDir("subagent-auth-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");

    const unauth = makeHarness({ auth: "unauthenticated", scanRoots: [stateDir], archiveRoot });
    try {
      const res = await unauth.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      expect(res.status).toBe(401);
    } finally {
      await unauth.dispose();
    }

    const readOnly = makeHarness({ auth: "read-only", scanRoots: [stateDir], archiveRoot });
    try {
      const getRes = await readOnly.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      expect(getRes.status).toBe(200);

      const postArchive = await readOnly.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: "cand-0123456789abcdef01234567" }),
        }),
      );
      expect(postArchive.status).toBe(403);

      const postRestore = await readOnly.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_RESTORE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archiveId: "arc-demo-123" }),
        }),
      );
      expect(postRestore.status).toBe(403);
    } finally {
      await readOnly.dispose();
    }
  });

  it("deletes only the requested archived copy and invalidates the listing", async () => {
    const stateDir = await makeTempDir("subagent-delete-");
    const archived = NodePath.join(stateDir, "scratch", "archived-worker");
    await writeAgedFile(NodePath.join(archived, "result.txt"), "archived", 14);
    await ageTree(archived, 14);
    const liveFile = NodePath.join(stateDir, "settings.json");
    await NodeFSP.writeFile(liveFile, "{}");
    const harness = makeHarness({ auth: "full", stateDir });
    const request = (path: string, body?: unknown) =>
      harness.handler(
        new Request(
          `http://127.0.0.1:3773${path}`,
          body === undefined
            ? undefined
            : {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              },
        ),
      );
    try {
      const list = (await (
        await request(SUBAGENT_ARCHIVES_PATH)
      ).json()) as SubagentArchivesResponse;
      const response = await request(SUBAGENT_ARCHIVE_ACTION_PATH, {
        candidateId: list.candidates[0]?.id,
      });
      expect(response.status).toBe(200);
      const { archive } = (await response.json()) as { archive: SubagentArchiveEntry };
      expect(
        (await request(SUBAGENT_DELETE_ACTION_PATH, { archiveId: "../settings.json" })).status,
      ).toBe(400);
      expect((await request(SUBAGENT_DELETE_ACTION_PATH, { archiveId: archive.id })).status).toBe(
        200,
      );
      expect((await request(SUBAGENT_DELETE_ACTION_PATH, { archiveId: archive.id })).status).toBe(
        404,
      );
      expect(await NodeFSP.readFile(liveFile, "utf8")).toBe("{}");
      expect(
        ((await (await request(SUBAGENT_ARCHIVES_PATH)).json()) as SubagentArchivesResponse)
          .archives,
      ).toEqual([]);
    } finally {
      await harness.dispose();
    }
  });

  it("scans stale brain and scratch directories, performs lossless archive with manifest, and restores cleanly", async () => {
    const stateDir = await makeTempDir("subagent-roundtrip-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");

    const staleBrain = NodePath.join(
      stateDir,
      "providers",
      "antigravity",
      "profile-1",
      "antigravity-acp",
      "brain",
      "conv-old-subagent",
    );
    await writeAgedFile(NodePath.join(staleBrain, "notes.md"), "subagent-output-content", 14);
    await writeAgedFile(NodePath.join(staleBrain, "nested", "result.json"), '{"ok":true}', 14);
    await ageTree(staleBrain, 14);

    const freshBrain = NodePath.join(
      stateDir,
      "providers",
      "antigravity",
      "profile-1",
      "antigravity-acp",
      "brain",
      "conv-active-subagent",
    );
    await writeAgedFile(NodePath.join(freshBrain, "notes.md"), "active-work", 1);
    await ageTree(freshBrain, 1);

    const staleScratch = NodePath.join(stateDir, "scratch", "old-worker-tmp");
    await writeAgedFile(NodePath.join(staleScratch, "draft.txt"), "scratch-payload", 10);
    await ageTree(staleScratch, 10);

    // Core protected files in stateDir must never appear as candidates.
    await writeAgedFile(NodePath.join(stateDir, "statev2.sqlite"), "db", 30);
    await writeAgedFile(NodePath.join(stateDir, "settings.json"), "{}", 30);

    const harness = makeHarness({ auth: "full", stateDir });
    try {
      const listRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as SubagentArchivesResponse;
      expect(listBody.candidates.map((c) => c.name).toSorted()).toEqual([
        "conv-old-subagent",
        "old-worker-tmp",
      ]);
      expect(listBody.archives).toEqual([]);

      const brainCandidate = listBody.candidates.find((c) => c.name === "conv-old-subagent")!;
      expect(brainCandidate.sourceKind).toBe("antigravity-brain");
      expect(brainCandidate.fileCount).toBe(2);
      expect(brainCandidate.totalBytes).toBeGreaterThan(0);

      // Archive the stale brain directory losslessly.
      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: brainCandidate.id }),
        }),
      );
      expect(archiveRes.status).toBe(200);
      const { archive } = (await archiveRes.json()) as { archive: SubagentArchiveEntry };
      expect(archive.id).toMatch(/^arc-/);
      expect(archive.originalPath).toBe(staleBrain);
      expect(archive.fileCount).toBe(2);
      expect(archive.sha256Sample).toMatch(/^[a-f0-9]{64}$/);

      // Original location is moved; manifest and payload exist inside subagent-archives.
      expect(
        await NodeFSP.lstat(staleBrain).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
      const manifestRaw = await NodeFSP.readFile(
        NodePath.join(archiveRoot, archive.id, "manifest.json"),
        "utf8",
      );
      expect(JSON.parse(manifestRaw)).toMatchObject({
        id: archive.id,
        originalPath: staleBrain,
        name: "conv-old-subagent",
        fileCount: 2,
      });
      expect(
        await NodeFSP.readFile(
          NodePath.join(archiveRoot, archive.id, "payload", "notes.md"),
          "utf8",
        ),
      ).toBe("subagent-output-content");

      // Restore back to originalPath losslessly.
      const restoreRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_RESTORE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archiveId: archive.id }),
        }),
      );
      expect(restoreRes.status).toBe(200);
      expect(await NodeFSP.readFile(NodePath.join(staleBrain, "notes.md"), "utf8")).toBe(
        "subagent-output-content",
      );
      expect(
        await NodeFSP.readFile(NodePath.join(staleBrain, "nested", "result.json"), "utf8"),
      ).toBe('{"ok":true}');
      expect(
        await NodeFSP.lstat(NodePath.join(archiveRoot, archive.id)).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    } finally {
      await harness.dispose();
    }
  });

  it("refuses restore overwrite when originalPath already exists, and blocks symlinks and protected core files", async () => {
    const stateDir = await makeTempDir("subagent-guards-");
    const outsideDir = await makeTempDir("subagent-outside-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");

    // 1. Directory containing protected statev2.sqlite must be skipped and refused.
    const poisonedScratch = NodePath.join(stateDir, "scratch", "poisoned");
    await writeAgedFile(NodePath.join(poisonedScratch, "statev2.sqlite"), "secret-db", 20);
    await ageTree(poisonedScratch, 20);

    // 2. Directory containing symlink escaping outside must be skipped and refused.
    const symlinkScratch = NodePath.join(stateDir, "scratch", "linked");
    await writeAgedFile(NodePath.join(outsideDir, "secret.txt"), "do-not-touch", 20);
    await NodeFSP.mkdir(symlinkScratch, { recursive: true });
    let linkCreated = false;
    try {
      await NodeFSP.symlink(outsideDir, NodePath.join(symlinkScratch, "escape"), "junction");
      linkCreated = true;
    } catch {
      linkCreated = false;
    }
    await ageTree(symlinkScratch, 20);

    // 3. Normal stale scratch for conflict test.
    const conflictScratch = NodePath.join(stateDir, "scratch", "conflict-case");
    await writeAgedFile(NodePath.join(conflictScratch, "old.txt"), "archived-version", 20);
    await ageTree(conflictScratch, 20);

    const harness = makeHarness({ auth: "full", scanRoots: [stateDir], archiveRoot });
    try {
      const listRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      const listBody = (await listRes.json()) as SubagentArchivesResponse;
      expect(listBody.candidates.map((c) => c.name)).toEqual(["conflict-case"]);

      // Direct POST with forged candidateId for poisonedScratch is refused with 400.
      const poisonedId = `cand-${NodeCrypto.createHash("sha256").update(normalizePathForCompare(poisonedScratch)).digest("hex").slice(0, 24)}`;
      const poisonedRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: poisonedId }),
        }),
      );
      expect(poisonedRes.status).toBe(400);
      expect(((await poisonedRes.json()) as { code: string }).code).toBe("protected_path");

      if (linkCreated) {
        const linkedId = `cand-${NodeCrypto.createHash("sha256").update(normalizePathForCompare(symlinkScratch)).digest("hex").slice(0, 24)}`;
        const linkedRes = await harness.handler(
          new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ candidateId: linkedId }),
          }),
        );
        expect(linkedRes.status).toBe(400);
        expect(((await linkedRes.json()) as { code: string }).code).toBe("symlink_detected");
      }

      // Archive conflict-case, recreate a file at originalPath, and confirm restore refuses with 409.
      const candidate = listBody.candidates[0]!;
      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: candidate.id }),
        }),
      );
      expect(archiveRes.status).toBe(200);
      const { archive } = (await archiveRes.json()) as { archive: SubagentArchiveEntry };

      await writeAgedFile(NodePath.join(conflictScratch, "new.txt"), "do-not-overwrite", 0);

      const restoreConflict = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_RESTORE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archiveId: archive.id }),
        }),
      );
      expect(restoreConflict.status).toBe(409);
      expect(((await restoreConflict.json()) as { code: string }).code).toBe("target_exists");
      // Both the new data and the archive payload remain completely intact.
      expect(await NodeFSP.readFile(NodePath.join(conflictScratch, "new.txt"), "utf8")).toBe(
        "do-not-overwrite",
      );
      expect(
        await NodeFSP.readFile(
          NodePath.join(archiveRoot, archive.id, "payload", "old.txt"),
          "utf8",
        ),
      ).toBe("archived-version");
    } finally {
      await harness.dispose();
    }
  });

  it("preserves archived payload intact when manifest write fails and rollback move also fails", async () => {
    const stateDir = await makeTempDir("subagent-rollback-fail-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const staleScratch = NodePath.join(stateDir, "scratch", "precious-run");
    await writeAgedFile(NodePath.join(staleScratch, "important.txt"), "only-copy-of-data", 15);
    await ageTree(staleScratch, 15);

    let moveCalls = 0;
    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      movePath: async (source, destination) => {
        moveCalls += 1;
        if (moveCalls === 1) {
          await movePathSafely(source, destination);
          return;
        }
        throw new Error("EACCES: rollback move failed");
      },
      writeManifestFile: async () => {
        throw new Error("ENOSPC: disk full while writing manifest");
      },
    });
    try {
      const listRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      const listBody = (await listRes.json()) as SubagentArchivesResponse;
      const candidate = listBody.candidates[0]!;

      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: candidate.id }),
        }),
      );
      expect(archiveRes.status).toBe(500);
      const errorBody = (await archiveRes.json()) as { code: string; error: string };
      expect(errorBody.code).toBe("archive_preserved_after_failure");

      const preservedDirs = await NodeFSP.readdir(archiveRoot);
      expect(preservedDirs).toHaveLength(1);
      const preservedArchiveDir = NodePath.join(archiveRoot, preservedDirs[0]!);
      expect(errorBody.error).toBe(`归档未完成，文件保存在 ${preservedArchiveDir}。`);
      expect(
        await NodeFSP.readFile(
          NodePath.join(preservedArchiveDir, "payload", "important.txt"),
          "utf8",
        ),
      ).toBe("only-copy-of-data");
    } finally {
      await harness.dispose();
    }
  });

  it("preserves archived payload intact when cross-volume source deletion fails midway", async () => {
    const stateDir = await makeTempDir("subagent-exdev-cleanup-fail-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const staleScratch = NodePath.join(stateDir, "scratch", "cross-volume-run");
    await writeAgedFile(NodePath.join(staleScratch, "a.txt"), "file-a", 12);
    await writeAgedFile(NodePath.join(staleScratch, "b.txt"), "file-b", 12);
    await ageTree(staleScratch, 12);

    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      movePath: async (source, destination) => {
        await NodeFSP.cp(source, destination, { recursive: true });
        await NodeFSP.rm(NodePath.join(source, "a.txt"));
        throw new MoveSourceCleanupError(destination, new Error("EBUSY: b.txt is locked"));
      },
    });
    try {
      const listRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      const listBody = (await listRes.json()) as SubagentArchivesResponse;
      const candidate = listBody.candidates[0]!;

      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: candidate.id }),
        }),
      );
      expect(archiveRes.status).toBe(500);
      const errorBody = (await archiveRes.json()) as { code: string; error: string };
      expect(errorBody.code).toBe("archive_preserved_after_failure");

      const preservedDirs = await NodeFSP.readdir(archiveRoot);
      expect(preservedDirs).toHaveLength(1);
      const preservedArchiveDir = NodePath.join(archiveRoot, preservedDirs[0]!);
      expect(errorBody.error).toBe(`目录未能完整移动，归档副本保存在 ${preservedArchiveDir}。`);
      expect(
        await NodeFSP.readFile(NodePath.join(preservedArchiveDir, "payload", "a.txt"), "utf8"),
      ).toBe("file-a");
      expect(
        await NodeFSP.readFile(NodePath.join(preservedArchiveDir, "payload", "b.txt"), "utf8"),
      ).toBe("file-b");
    } finally {
      await harness.dispose();
    }
  });

  it("recognizes a cross-volume restore when archive cleanup fails midway", async () => {
    const stateDir = await makeTempDir("subagent-restore-cleanup-fail-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const staleScratch = NodePath.join(stateDir, "scratch", "cross-volume-restore");
    await writeAgedFile(NodePath.join(staleScratch, "a.txt"), "file-a", 12);
    await writeAgedFile(NodePath.join(staleScratch, "b.txt"), "file-b", 12);
    await ageTree(staleScratch, 12);

    const duringRestore = Promise.withResolvers<SubagentArchivesResponse>();
    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      movePath: async (source, destination) => {
        if (destination !== staleScratch) {
          await movePathSafely(source, destination);
          return;
        }
        duringRestore.resolve(await fetchInventory());
        await NodeFSP.cp(source, destination, { recursive: true });
        await NodeFSP.rm(NodePath.join(source, "a.txt"));
        throw new MoveSourceCleanupError(destination, new Error("EBUSY: b.txt is locked"));
      },
    });

    async function fetchInventory(): Promise<SubagentArchivesResponse> {
      const response = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      return (await response.json()) as SubagentArchivesResponse;
    }

    const restore = (archiveId: string) =>
      harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_RESTORE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archiveId }),
        }),
      );

    try {
      const { candidates } = await fetchInventory();
      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: candidates[0]!.id }),
        }),
      );
      expect(archiveRes.status).toBe(200);
      const { archive } = (await archiveRes.json()) as { archive: SubagentArchiveEntry };
      const failedRestore = await restore(archive.id);
      const afterFailure = await fetchInventory();
      const retry = await restore(archive.id);
      expect(retry.status).toBe(409);
      expect(await retry.json()).toMatchObject({ code: "restore_cleanup_incomplete" });
      expect(failedRestore.status).toBe(409);
      expect(await failedRestore.json()).toMatchObject({ code: "restore_cleanup_incomplete" });
      expect((await duringRestore.promise).archives).toMatchObject([{ originalExists: false }]);
      expect(afterFailure.archives).toMatchObject([{ originalExists: true }]);

      const payload = NodePath.join(archiveRoot, archive.id, "payload");
      expect(await NodeFSP.readdir(payload)).toEqual(["b.txt"]);
      expect(await NodeFSP.readFile(NodePath.join(staleScratch, "a.txt"), "utf8")).toBe("file-a");
      expect(await NodeFSP.readFile(NodePath.join(staleScratch, "b.txt"), "utf8")).toBe("file-b");

      await NodeFSP.writeFile(NodePath.join(staleScratch, "a.txt"), "edited");
      const conflict = await restore(archive.id);
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: "target_exists" });
      expect(await NodeFSP.readFile(NodePath.join(staleScratch, "a.txt"), "utf8")).toBe("edited");
    } finally {
      await harness.dispose();
    }
  });

  it("restores original directory and removes empty archive dir only when rollback fully succeeds", async () => {
    const stateDir = await makeTempDir("subagent-rollback-ok-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const staleScratch = NodePath.join(stateDir, "scratch", "rollback-clean");
    await writeAgedFile(NodePath.join(staleScratch, "ok.txt"), "safe-content", 12);
    await ageTree(staleScratch, 12);

    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      writeManifestFile: async () => {
        throw new Error("EIO: manifest write failed");
      },
    });
    try {
      const listRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      const candidate = ((await listRes.json()) as SubagentArchivesResponse).candidates[0]!;

      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: candidate.id }),
        }),
      );
      expect(archiveRes.status).toBe(500);
      expect(((await archiveRes.json()) as { code: string }).code).toBe("archive_failed");
      expect(await NodeFSP.readFile(NodePath.join(staleScratch, "ok.txt"), "utf8")).toBe(
        "safe-content",
      );
      expect(await NodeFSP.readdir(archiveRoot)).toEqual([]);
    } finally {
      await harness.dispose();
    }
  });

  it("refuses restore into arbitrary subdirectories of stateDir outside allowed archive containers", async () => {
    const stateDir = await makeTempDir("subagent-restore-scope-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const forgedArchiveId = "arc-forged-1";
    const forgedDir = NodePath.join(archiveRoot, forgedArchiveId);
    await NodeFSP.mkdir(NodePath.join(forgedDir, "payload"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(forgedDir, "payload", "data.txt"), "payload", "utf8");
    const arbitraryTarget = NodePath.join(stateDir, "unauthorized-dir", "escaped");
    await NodeFSP.writeFile(
      NodePath.join(forgedDir, "manifest.json"),
      JSON.stringify({
        id: forgedArchiveId,
        originalPath: arbitraryTarget,
        name: "escaped",
        sourceKind: "scratch",
        archivedAt: "2026-11-20T00:00:00.000Z",
        fileCount: 1,
        totalBytes: 7,
        sha256Sample: "0".repeat(64),
      }),
      "utf8",
    );

    const harness = makeHarness({ auth: "full", scanRoots: [stateDir], archiveRoot });
    try {
      const res = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_RESTORE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archiveId: forgedArchiveId }),
        }),
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("invalid_restore_target");
      expect(
        await NodeFSP.lstat(arbitraryTarget).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    } finally {
      await harness.dispose();
    }
  });

  it("serializes concurrent archive requests for the same directory", async () => {
    const stateDir = await makeTempDir("subagent-concurrent-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const scratch = NodePath.join(stateDir, "scratch", "old");
    await writeAgedFile(NodePath.join(scratch, "sample.txt"), "old", 12);
    await ageTree(scratch, 12);
    let moves = 0;
    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      movePath: async (source, destination) => {
        moves++;
        await movePathSafely(source, destination);
      },
    });
    try {
      const url = "http://127.0.0.1:3773";
      const response = await harness.handler(new Request(url + SUBAGENT_ARCHIVES_PATH));
      const { candidates } = (await response.json()) as SubagentArchivesResponse;
      const archive = () =>
        harness.handler(
          new Request(url + SUBAGENT_ARCHIVE_ACTION_PATH, {
            method: "POST",
            body: JSON.stringify({ candidateId: candidates[0]!.id }),
          }),
        );
      const results = await Promise.all([archive(), archive()]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 404]);
      expect(moves).toBe(1);
    } finally {
      await harness.dispose();
    }
  });

  it("caches GET listing briefly (5s) and invalidates immediately after archive", async () => {
    const stateDir = await makeTempDir("subagent-cache-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const firstScratch = NodePath.join(stateDir, "scratch", "first-old");
    await writeAgedFile(NodePath.join(firstScratch, "a.txt"), "one", 12);
    await ageTree(firstScratch, 12);

    let now = BASE_NOW_MS;
    const duringArchive = Promise.withResolvers<SubagentArchivesResponse>();
    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
      nowMs: () => now,
      movePath: async (source, destination) => {
        duringArchive.resolve(await fetchInventory());
        await movePathSafely(source, destination);
      },
    });

    async function fetchInventory(): Promise<SubagentArchivesResponse> {
      const response = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      return (await response.json()) as SubagentArchivesResponse;
    }

    try {
      const firstList = await fetchInventory();
      expect(firstList.candidates.map((c) => c.name)).toEqual(["first-old"]);

      // New candidate created within 5s is served from cache until TTL expires or mutation invalidates.
      const secondScratch = NodePath.join(stateDir, "scratch", "second-old");
      await writeAgedFile(NodePath.join(secondScratch, "b.txt"), "two", 12);
      await ageTree(secondScratch, 12);
      now += 2_000;
      const cachedList = await fetchInventory();
      expect(cachedList.candidates.map((c) => c.name)).toEqual(["first-old"]);

      const archiveRes = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVE_ACTION_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateId: firstList.candidates[0]!.id }),
        }),
      );
      expect(archiveRes.status).toBe(200);
      const inProgressList = await duringArchive.promise;
      expect(inProgressList.candidates.map((c) => c.name)).toEqual(["first-old", "second-old"]);
      const afterMutationList = await fetchInventory();
      expect(afterMutationList.candidates.map((c) => c.name)).toEqual(["second-old"]);
      expect(afterMutationList.archives).toHaveLength(1);
    } finally {
      await harness.dispose();
    }
  });

  it("short-circuits recently modified directories during GET scan while still listing stale ones", async () => {
    const stateDir = await makeTempDir("subagent-fast-skip-");
    const archiveRoot = NodePath.join(stateDir, "subagent-archives");
    const freshDir = NodePath.join(stateDir, "scratch", "fresh-nested");
    const staleDir = NodePath.join(stateDir, "scratch", "stale-candidate");
    await writeAgedFile(NodePath.join(freshDir, "sub", "deep.txt"), "recent", 1);
    await writeAgedFile(NodePath.join(staleDir, "old.txt"), "expired", 12);
    await ageTree(staleDir, 12);

    const harness = makeHarness({
      auth: "full",
      scanRoots: [stateDir],
      archiveRoot,
    });
    try {
      const response = await harness.handler(
        new Request(`http://127.0.0.1:3773${SUBAGENT_ARCHIVES_PATH}`),
      );
      expect(response.status).toBe(200);
      const payload = (await response.json()) as SubagentArchivesResponse;
      expect(payload.candidates.map((c) => c.name)).toEqual(["stale-candidate"]);
    } finally {
      await harness.dispose();
    }
  });
});

it("protects old main conversations and nested children of live provider sessions", async () => {
  const stateDir = await makeTempDir("subagent-protected-");
  const brain = NodePath.join(
    stateDir,
    "providers",
    "antigravity",
    "profile",
    "antigravity-acp",
    "brain",
  );
  const activeMain = "10000000-0000-4000-8000-000000000001";
  const liveArchived = "10000000-0000-4000-8000-000000000002";
  const childId = "10000000-0000-4000-8000-000000000003";
  const memberId = "10000000-0000-4000-8000-000000000004";
  const orphanId = "10000000-0000-4000-8000-000000000005";
  for (const id of [activeMain, liveArchived, childId, memberId, orphanId]) {
    await writeAgedFile(NodePath.join(brain, id, "result.txt"), "output", 12);
  }
  await writeAgedFile(
    NodePath.join(brain, liveArchived, ".system_generated", "subagents", childId + ".json"),
    "{}",
    12,
  );
  await writeAgedFile(
    NodePath.join(brain, childId, ".system_generated", "swarm", "members.json"),
    JSON.stringify({ members: { nested: { conversation_id: memberId } } }),
    12,
  );
  await ageTree(brain, 12);

  const database = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const [id, archived] of [
        [activeMain, null],
        [liveArchived, "2026-11-01"],
      ] as const) {
        yield* sql`
        INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
           created_at, updated_at, archived_at, payload_json)
        VALUES (${id}, 'project', 'Test', 'account', 'full-access', 'default',
          '2026-11-01', '2026-11-01', ${archived}, '{}')
      `;
        yield* sql`
        INSERT INTO orchestration_v2_projection_nodes
          (node_id, thread_id, root_node_id, kind, status, payload_json)
        VALUES (${id}, ${id}, ${id}, 'provider', 'completed', '{}')
      `;
        yield* sql`
        INSERT INTO orchestration_v2_projection_provider_threads
          (provider_thread_id, owner_node_id, provider, driver, provider_session_id, status, updated_at, payload_json)
        VALUES (${id}, ${id}, 'account', 'antigravity', ${id}, 'idle', '2026-11-01',
          ${JSON.stringify({ nativeThreadRef: { nativeId: id } })})
      `;
      }
    }),
  ).pipe(Layer.provideMerge(Sqlite.layerMemory));
  const { handler, dispose } = makeHarness({
    auth: "full",
    stateDir,
    database,
    isLive: (id) => id === liveArchived,
  });
  try {
    const list = await handler(new Request("http://localhost" + SUBAGENT_ARCHIVES_PATH));
    expect(list.status).toBe(200);
    const payload = (await list.json()) as SubagentArchivesResponse;
    expect(payload.candidates.map(({ name }) => name)).toEqual([orphanId]);
    for (const id of [activeMain, memberId]) {
      const target = NodePath.join(brain, id);
      const candidateId =
        "cand-" +
        NodeCrypto.createHash("sha256")
          .update(normalizePathForCompare(target))
          .digest("hex")
          .slice(0, 24);
      const result = await handler(
        new Request("http://localhost" + SUBAGENT_ARCHIVE_ACTION_PATH, {
          method: "POST",
          body: JSON.stringify({ candidateId }),
        }),
      );
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({ code: "candidate_protected" });
      expect((await NodeFSP.stat(target)).isDirectory()).toBe(true);
    }
  } finally {
    await dispose();
  }
});
