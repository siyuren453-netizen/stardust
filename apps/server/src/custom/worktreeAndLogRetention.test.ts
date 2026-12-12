import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { cleanMergedWorktrees, rotateRuntimeLogs } from "./worktreeAndLogRetention.ts";

const HOUR_MS = 3_600_000;
const MIB = 1024 * 1024;
const now = Date.parse("2026-12-01T00:00:00Z");
const hoursAgo = (hours: number) => DateTime.toDateUtc(DateTime.makeUnsafe(now - hours * HOUR_MS));
const old = hoursAgo(13);
const young = hoursAgo(1);
const worktreeLayer = Layer.merge(Sqlite.layerMemory, VcsProcess.layer).pipe(
  Layer.provideMerge(NodeServices.layer),
);

it.live("removes only old, merged, clean Git worktrees that are no longer in use", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const vcs = yield* VcsProcess.VcsProcess;
    const home = yield* fs.makeTempDirectoryScoped();
    const stateDir = path.join(home, "userdata");
    const repository = path.join(home, "main-repo");
    const worktreesDir = path.join(home, "worktrees", "repo");
    yield* fs.makeDirectory(repository);
    yield* fs.makeDirectory(worktreesDir, { recursive: true });
    yield* fs.makeDirectory(stateDir);

    const git = (cwd: string, args: ReadonlyArray<string>) =>
      vcs.run({ operation: "test", command: "git", args, cwd });
    yield* git(repository, ["init", "-b", "base"]);
    yield* git(repository, ["config", "user.name", "Test"]);
    yield* git(repository, ["config", "user.email", "test@example.invalid"]);
    yield* git(repository, ["config", "commit.gpgsign", "false"]);
    yield* fs.writeFileString(path.join(repository, "tracked.txt"), "base");
    yield* fs.writeFileString(path.join(repository, ".gitignore"), "/release/\n");
    yield* fs.writeFileString(path.join(repository, ".git", "info", "exclude"), "/.env\n");
    yield* git(repository, ["add", "tracked.txt", ".gitignore"]);
    yield* git(repository, ["commit", "-m", "base"]);

    const addWorktree = Effect.fnUntraced(function* (name: string) {
      const worktree = path.join(worktreesDir, name);
      yield* git(repository, ["worktree", "add", "-b", name, worktree]);
      return worktree;
    });
    const addThread = Effect.fnUntraced(function* (
      id: string,
      worktreePath: string,
      archived: boolean,
      deleted = false,
    ) {
      const updated = old.toISOString();
      yield* sql`INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (${id}, 'project', ${id}, 'codex', 'full-access', 'default', ${updated}, ${updated},
        ${archived ? updated : null}, ${deleted ? updated : null}, ${JSON.stringify({ worktreePath })})`;
    });

    const merged = yield* addWorktree("merged");
    yield* git(merged, ["commit", "--allow-empty", "-m", "merge this"]);
    yield* git(repository, ["merge", "--ff-only", "merged"]);
    yield* addThread("archived", merged, true);
    const tracked = yield* addWorktree("dirty-tracked");
    yield* fs.writeFileString(path.join(tracked, "tracked.txt"), "changed");
    const untracked = yield* addWorktree("dirty-untracked");
    yield* fs.writeFileString(path.join(untracked, "untracked.txt"), "keep");
    const ignoredDirectory = yield* addWorktree("ignored-directory");
    yield* fs.makeDirectory(path.join(ignoredDirectory, "release"));
    const releaseFile = path.join(ignoredDirectory, "release", "sample-output.txt");
    yield* fs.writeFileString(releaseFile, "local build output");
    const locallyExcluded = yield* addWorktree("locally-excluded");
    const envFile = path.join(locallyExcluded, ".env");
    yield* fs.writeFileString(envFile, "LOCAL_SETTING=example");
    for (const worktree of [ignoredDirectory, locallyExcluded]) {
      const status = yield* git(worktree, ["status", "--porcelain", "--untracked-files=normal"]);
      assert.equal(status.stdout, "");
    }
    const unmerged = yield* addWorktree("unmerged");
    yield* git(unmerged, ["commit", "--allow-empty", "-m", "keep this"]);
    const youngDirectory = yield* addWorktree("young-directory");
    const youngGitFile = yield* addWorktree("young-git-file");
    const unarchived = yield* addWorktree("unarchived");
    yield* addThread("open", unarchived, false);
    const running = yield* addWorktree("running");
    yield* addThread("running", running, true);
    yield* sql`INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, payload_json
    ) VALUES ('run', 'running', 0, 'codex', 'running', ${old.toISOString()}, '{}')`;
    const deleted = yield* addWorktree("deleted");
    yield* addThread("deleted", deleted, false, true);
    const fallback = yield* addWorktree("fallback");
    yield* git(fallback, ["commit", "--allow-empty", "-m", "merge into default branch"]);
    yield* git(repository, ["branch", "my-custom", "fallback"]);
    const locked = yield* addWorktree("locked");
    yield* git(repository, ["worktree", "lock", locked]);
    const stale = path.join(home, "stale");
    yield* git(repository, ["worktree", "add", "-b", "stale", stale]);
    const staleGitDir = (yield* git(stale, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
    yield* fs.rename(stale, path.join(home, "moved"));
    const expiredGitdir = hoursAgo(365 * 24);
    yield* fs.utimes(path.join(staleGitDir, "gitdir"), expiredGitdir, expiredGitdir);

    const kept = [
      tracked,
      untracked,
      ignoredDirectory,
      locallyExcluded,
      unmerged,
      youngDirectory,
      youngGitFile,
      unarchived,
      running,
      locked,
    ];
    for (const worktree of [merged, deleted, fallback, ...kept]) {
      const directoryTime = worktree === youngDirectory ? young : old;
      const gitFileTime = worktree === youngGitFile ? young : old;
      yield* fs.utimes(worktree, directoryTime, directoryTime);
      yield* fs.utimes(path.join(worktree, ".git"), gitFileTime, gitFileTime);
    }
    const broken = path.join(worktreesDir, "broken");
    yield* fs.makeDirectory(broken);
    yield* fs.writeFileString(path.join(broken, ".git"), "gitdir: missing");
    yield* fs.utimes(broken, old, old);
    yield* fs.utimes(path.join(broken, ".git"), old, old);

    assert.equal(yield* cleanMergedWorktrees(stateDir, now), 3);
    const listed = yield* git(repository, ["worktree", "list", "--porcelain"]);
    for (const worktree of [merged, deleted, fallback]) {
      assert.isFalse(yield* fs.exists(worktree));
      assert.notInclude(listed.stdout, `branch refs/heads/${path.basename(worktree)}\n`);
    }
    assert.notInclude(listed.stdout, "branch refs/heads/stale\n");
    assert.isFalse(yield* fs.exists(staleGitDir));
    for (const worktree of kept) {
      assert.isTrue(yield* fs.exists(worktree), worktree);
      assert.include(listed.stdout, `branch refs/heads/${path.basename(worktree)}\n`);
    }
    assert.isTrue(yield* fs.exists(broken));
    assert.equal(yield* cleanMergedWorktrees(stateDir, now, HOUR_MS / 2), 2);
    assert.isFalse(yield* fs.exists(youngDirectory));
    assert.isFalse(yield* fs.exists(youngGitFile));
    assert.equal(yield* fs.readFileString(releaseFile), "local build output");
    assert.equal(yield* fs.readFileString(envFile), "LOCAL_SETTING=example");
  }).pipe(Effect.provide(worktreeLayer)),
);

it.effect("expires and evicts runtime logs while keeping terminal history", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stateDir = yield* fs.makeTempDirectoryScoped();
    const root = path.join(stateDir, "logs");
    yield* fs.makeDirectory(path.join(root, "provider"), { recursive: true });
    yield* fs.makeDirectory(path.join(root, "terminals"), { recursive: true });
    const createLog = Effect.fnUntraced(function* (name: string, hours: number, size: number) {
      const filename = path.join(root, name);
      const mtime = hoursAgo(hours);
      yield* fs.writeFileString(filename, "original log");
      yield* fs.truncate(filename, size);
      yield* fs.utimes(filename, mtime, mtime);
      return filename;
    });

    const expired = yield* createLog("server.log.9", 15 * 24, 64);
    const oldestCold = yield* createLog("provider/server.log.1", 4, 18 * MIB);
    const newerCold = yield* createLog("provider/server.log", 2, 20 * MIB);
    const newestCold = yield* createLog("server.txt", 1, 12 * MIB);
    const active = yield* createLog("active.log", 0.2, 40 * MIB);
    const other = yield* createLog("other.json", 15 * 24, 64);
    const terminalHistory = yield* createLog("terminals/terminal_dGhyZWFk.log", 1, 33 * MIB);
    const legacyTerminalHistory = yield* createLog("terminals/legacy-thread.log", 15 * 24, 64);
    const sibling = path.join(stateDir, "outside");
    yield* fs.makeDirectory(sibling);
    const outside = path.join(sibling, "keep.log");
    yield* fs.writeFileString(outside, "outside");
    yield* fs.utimes(outside, old, old);
    yield* fs.symlink(sibling, path.join(root, "linked"));

    assert.equal(yield* rotateRuntimeLogs(stateDir, now), 2);
    for (const filename of [expired, oldestCold]) {
      assert.isFalse(yield* fs.exists(filename));
    }
    for (const filename of [
      newerCold,
      newestCold,
      active,
      other,
      outside,
      terminalHistory,
      legacyTerminalHistory,
    ]) {
      assert.isTrue(yield* fs.exists(filename), filename);
    }
    assert.equal(Number((yield* fs.stat(active)).size), 40 * MIB);
    const activeFile = yield* fs.open(active);
    const contents = yield* activeFile.readAlloc(12);
    assert.equal(new TextDecoder().decode(Option.getOrThrow(contents)), "original log");
    const expiredBelowQuota = yield* createLog("expired.txt", 15 * 24, 64);
    yield* fs.remove(newestCold);
    assert.equal(yield* rotateRuntimeLogs(stateDir, now), 1);
    assert.isFalse(yield* fs.exists(expiredBelowQuota));
    assert.isTrue(yield* fs.exists(newerCold));
    assert.equal(yield* rotateRuntimeLogs(stateDir, now), 0);
  }).pipe(Effect.provide(NodeServices.layer)),
);
