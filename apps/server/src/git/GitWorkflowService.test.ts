import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitManager from "./GitManager.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "t3/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        GitWorkflowService.layer.pipe(
          Layer.provide(
            Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
              resolve: () => Effect.succeed({ kind: "git" } as VcsDriverRegistry.VcsDriverHandle),
            }),
          ),
          Layer.provide(Layer.mock(GitManager.GitManager)({})),
          Layer.provideMerge(GitVcsDriver.layer),
          Layer.provideMerge(VcsProcess.layer),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-ref-named-" }).pipe(
              Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
            ),
          ),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );

  it.effect("reads no HEAD path from a removed worktree without spawning Git", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const parent = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-removed-wt-" });
      const removed = `${parent}/removed`;
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      assert.strictEqual(yield* workflow.headPath(removed), null);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        GitWorkflowService.layer.pipe(
          Layer.provide(Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({})),
          Layer.provide(Layer.mock(GitManager.GitManager)({})),
          Layer.provide(
            Layer.mock(GitVcsDriver.GitVcsDriver)({
              execute: (input) => Effect.die(`spawned Git in ${input.cwd}`),
            }),
          ),
        ),
      ),
    ),
  );

  it.effect("reads live branch and status across edits, commits and linked worktree switches", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-branch-status-" });
      const cwd = path.join(parent, "repo");
      const linked = path.join(parent, "linked");
      yield* fs.makeDirectory(cwd);
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const run = (directory: string, args: ReadonlyArray<string>) =>
        driver.execute({ operation: "test.branchStatus", cwd: directory, args });
      const commit = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-am"];
      yield* run(cwd, ["init", "-b", "main"]);
      yield* fs.writeFileString(path.join(cwd, "tracked.txt"), "before\n");
      yield* run(cwd, ["add", "tracked.txt"]);
      yield* run(cwd, [...commit, "initial"]);
      yield* run(cwd, ["worktree", "add", "-b", "feature", linked]);
      const physicalDirectories = yield* Effect.forEach([cwd, linked], fs.realPath);
      const commonDir = path.join(physicalDirectories[0]!, ".git");
      let headCommands = 0;
      const expectedHeadPaths = new Map(
        yield* Effect.forEach([cwd, linked], (directory) =>
          run(directory, ["rev-parse", "--path-format=absolute", "--git-path", "HEAD"]).pipe(
            Effect.map(({ stdout }) => [directory, path.normalize(stdout.trim())] as const),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const workflow = yield* GitWorkflowService.GitWorkflowService;
        const read = (directory: string) =>
          Effect.gen(function* () {
            const headPath = yield* workflow.headPath(directory);
            assert.isNotNull(headPath);
            assert.strictEqual(path.normalize(headPath!), expectedHeadPaths.get(directory));
            const branch = yield* workflow.currentBranch(directory);
            const status = yield* driver.statusDetailsLocal(directory, {
              includeDivergence: false,
            });
            assert.strictEqual(status.branch, branch);
            return { branch, dirty: status.hasWorkingTreeChanges };
          });
        assert.deepStrictEqual(yield* read(cwd), { branch: "main", dirty: false });
        assert.deepStrictEqual(yield* read(linked), { branch: "feature", dirty: false });
        yield* fs.writeFileString(path.join(linked, "tracked.txt"), "changed\n");
        assert.deepStrictEqual(yield* read(linked), { branch: "feature", dirty: true });
        yield* run(linked, [...commit, "edit"]);
        assert.deepStrictEqual(yield* read(linked), { branch: "feature", dirty: false });
        yield* run(linked, ["switch", "-c", "other"]);
        assert.deepStrictEqual(yield* read(linked), { branch: "other", dirty: false });
        yield* run(linked, ["switch", "--detach"]);
        assert.deepStrictEqual(yield* read(linked), { branch: null, dirty: false });
        assert.strictEqual(headCommands, 1);
      }).pipe(
        Effect.provide(
          GitWorkflowService.layer.pipe(
            Layer.provide(
              Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
                detect: ({ cwd: directory }) =>
                  Effect.succeed({
                    kind: "git",
                    repository: {
                      rootPath: physicalDirectories[directory === cwd ? 0 : 1]!,
                      metadataPath: commonDir,
                    },
                  } as VcsDriverRegistry.VcsDriverHandle),
              }),
            ),
            Layer.provide(Layer.mock(GitManager.GitManager)({})),
            Layer.provide(
              Layer.succeed(GitVcsDriver.GitVcsDriver, {
                ...driver,
                execute: (input) =>
                  Effect.sync(() => headCommands++).pipe(Effect.andThen(driver.execute(input))),
              }),
            ),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        GitVcsDriver.layer.pipe(
          Layer.provideMerge(VcsProcess.layer),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-branch-status-" }),
          ),
        ),
      ),
    ),
  );
});
