import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as VcsProcess from "../vcs/VcsProcess.ts";

const MINUTE_MS = 60_000;
const WORKTREE_MIN_AGE_MS = 12 * 60 * MINUTE_MS;
const ACTIVE_LOG_AGE_MS = 15 * MINUTE_MS;
const LOG_MAX_AGE_MS = 14 * 24 * 60 * MINUTE_MS;
const LOG_BUDGET_BYTES = 32 * 1024 * 1024;
const LOG_FILE = /\.(?:log(?:\..+)?|ndjson(?:\.\d+)?|txt)$/u;
const MERGE_REFS = ["HEAD", "refs/remotes/origin/HEAD", "refs/heads/my-custom", "refs/heads/main"];

const modifiedAt = (info: FileSystem.File.Info) =>
  Option.getOrUndefined(info.mtime)?.getTime() ?? Infinity;

const readDirectory = Effect.fn("WorktreeAndLogRetention.readDirectory")(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem;
    if ((yield* fs.lstat(directory)).type !== "Directory") return [];
    return yield* fs.readDirectory(directory);
  },
  Effect.orElseSucceed(() => []),
);

const isWorktreeInUse = Effect.fn("WorktreeAndLogRetention.isWorktreeInUse")(function* (
  worktree: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ worktreePath: string }>`
    SELECT DISTINCT json_extract(t.payload_json, '$.worktreePath') AS "worktreePath"
    FROM orchestration_v2_projection_threads t
    WHERE json_type(t.payload_json, '$.worktreePath') = 'text'
      AND (
        (t.deleted_at IS NULL AND t.archived_at IS NULL)
        OR t.thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_runs
          WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
        )
        OR t.thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_provider_threads WHERE status = 'active'
        )
      )
  `.pipe(NodeSqliteClient.readOnly);
  const key = worktree.toLowerCase();
  for (const row of rows) {
    const resolved = path.resolve(row.worktreePath);
    if (resolved.toLowerCase() === key) return true;
    const canonical = yield* fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
    if (canonical.toLowerCase() === key) return true;
  }
  return false;
});

export const cleanMergedWorktrees = Effect.fn("WorktreeAndLogRetention.cleanMergedWorktrees")(
  function* (stateDir: string, now: number, minAgeMs = WORKTREE_MIN_AGE_MS) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const vcs = yield* VcsProcess.VcsProcess;
    const root = path.resolve(stateDir, "..", "worktrees");
    const repos = yield* readDirectory(root);
    if (repos.length === 0) return 0;
    const canonicalRoot = yield* fs.realPath(root);
    const cutoff = now - minAgeMs;
    const modifiedRepositories = new Set<string>();
    let removed = 0;

    const git = (cwd: string, args: ReadonlyArray<string>) =>
      vcs.run({
        operation: "worktree-retention",
        command: "git",
        args: ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
        cwd,
        allowNonZeroExit: true,
        timeoutMs: 15_000,
        outputMode: "error",
      });

    const isOldWorktree = Effect.fn("WorktreeAndLogRetention.isOldWorktree")(function* (
      worktree: string,
    ) {
      const checkout = yield* fs.lstat(worktree);
      if (checkout.type !== "Directory" || modifiedAt(checkout) >= cutoff) return false;
      const gitFile = yield* fs.lstat(path.join(worktree, ".git"));
      if (gitFile.type !== "File" || modifiedAt(gitFile) >= cutoff) return false;
      return (yield* fs.realPath(worktree)) === worktree;
    });

    const removeIfMerged = Effect.fn("WorktreeAndLogRetention.removeIfMerged")(
      function* (worktree: string) {
        if (!(yield* isOldWorktree(worktree))) return;

        const common = yield* git(worktree, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]);
        const commonPath = common.stdout.replace(/\r?\n$/u, "");
        if (common.exitCode !== 0 || !path.isAbsolute(commonPath)) return;
        const repository = yield* fs.realPath(commonPath);
        const repoGit = (args: ReadonlyArray<string>) =>
          git(repository, [`--git-dir=${repository}`, ...args]);
        const head = yield* git(worktree, ["rev-parse", "HEAD"]);
        const commit = head.stdout.trim();
        if (head.exitCode !== 0 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit)) return;
        const merged = yield* Effect.findFirst(MERGE_REFS, (ref) =>
          repoGit(["merge-base", "--is-ancestor", commit, ref]).pipe(
            Effect.map((result) => result.exitCode === 0),
          ),
        );
        if (Option.isNone(merged)) return;

        const currentHead = yield* git(worktree, ["rev-parse", "HEAD"]);
        if (currentHead.exitCode !== 0 || currentHead.stdout !== head.stdout) return;
        if (yield* isWorktreeInUse(worktree)) return;
        if (!(yield* isOldWorktree(worktree))) return;
        const status = yield* git(worktree, [
          "status",
          "--porcelain",
          "--untracked-files=normal",
          "--ignored",
        ]);
        if (status.exitCode !== 0 || status.stdout !== "" || status.stderr !== "") return;
        const result = yield* repoGit(["worktree", "remove", "--", worktree]);
        if (result.exitCode === 0) {
          modifiedRepositories.add(repository);
          removed++;
        }
      },
      (effect) => Effect.ignore(effect),
    );

    for (const name of repos) {
      const directory = path.join(canonicalRoot, name);
      for (const checkout of yield* readDirectory(directory)) {
        yield* removeIfMerged(path.join(directory, checkout));
      }
    }
    for (const repository of modifiedRepositories) {
      yield* git(repository, [`--git-dir=${repository}`, "worktree", "prune"]).pipe(Effect.ignore);
    }
    return removed;
  },
);

export const rotateRuntimeLogs = Effect.fn("WorktreeAndLogRetention.rotateRuntimeLogs")(function* (
  stateDir: string,
  now: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(stateDir, "logs");
  if ((yield* readDirectory(root)).length === 0) return 0;
  const canonicalRoot = yield* fs.realPath(root);
  const coldBefore = now - ACTIVE_LOG_AGE_MS;
  const expiredBefore = now - LOG_MAX_AGE_MS;
  const files: { path: string; modified: number; size: number }[] = [];

  const collect = Effect.fn("WorktreeAndLogRetention.collectLogs")(function* (
    directory: string,
  ): Effect.fn.Return<void, never, FileSystem.FileSystem> {
    for (const name of yield* readDirectory(directory)) {
      if (directory === canonicalRoot && name.toLowerCase() === "terminals") continue;
      const target = path.join(directory, name);
      const info = yield* fs.lstat(target).pipe(Effect.orElseSucceed(() => null));
      if (info?.type === "Directory") {
        yield* collect(target);
      } else if (info?.type === "File" && LOG_FILE.test(name)) {
        const modified = modifiedAt(info);
        if (modified < coldBefore) {
          files.push({ path: target, modified, size: Number(info.size) });
        }
      }
    }
  });
  yield* collect(canonicalRoot);

  let bytes = files.reduce((total, file) => total + file.size, 0);
  let removed = 0;
  for (const file of files.sort((a, b) => a.modified - b.modified)) {
    if (file.modified >= expiredBefore && bytes <= LOG_BUDGET_BYTES) break;
    const current = yield* fs.lstat(file.path).pipe(Effect.orElseSucceed(() => null));
    const canonical = yield* fs.realPath(file.path).pipe(Effect.orElseSucceed(() => null));
    if (current?.type !== "File" || canonical !== file.path || modifiedAt(current) >= coldBefore) {
      bytes -= file.size;
      continue;
    }
    const size = Number(current.size);
    bytes += size - file.size;
    if (modifiedAt(current) >= expiredBefore && bytes <= LOG_BUDGET_BYTES) continue;
    const success = yield* fs.remove(file.path).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (success) {
      removed++;
      bytes -= size;
    }
  }
  return removed;
});
