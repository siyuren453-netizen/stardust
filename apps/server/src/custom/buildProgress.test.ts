// @effect-diagnostics nodeBuiltinImport:off - Persistence tests create and inspect temporary state files on disk.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { browserApiCorsAllowedMethods } from "../httpCors.ts";
import * as BarkPushService from "./barkPushService.ts";
import * as BuildProgressRoute from "./buildProgressRoute.ts";
import * as BuildProgressService from "./buildProgressService.ts";
import * as FileTransferService from "./fileTransferService.ts";

function makeWebHandler(
  service: BuildProgressService.BuildProgressService["Service"],
  credential: "operate" | "read" | "none",
  options?: {
    readonly fileTransfer?: FileTransferService.FileTransferService["Service"];
    readonly platform?: NodeJS.Platform;
  },
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("bp-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const baseServices = Layer.mergeAll(
    Layer.succeed(BuildProgressService.BuildProgressService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
    ...(options?.platform ? [Layer.succeed(HostProcess.Platform, options.platform)] : []),
    ...(options?.fileTransfer
      ? [Layer.succeed(FileTransferService.FileTransferService, options.fileTransfer)]
      : []),
  );
  return HttpRouter.toWebHandler(
    BuildProgressRoute.layer.pipe(HttpRouter.provideRequest(baseServices)),
    { disableLogger: true },
  );
}

describe("buildProgressService & buildProgressRoute", () => {
  it.effect("sleeps while idle and resumes checks after a report", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let reads = 0;
        const service = yield* BuildProgressService.make(
          undefined,
          () => false,
          Clock.currentTimeMillis.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                reads++;
              }),
            ),
          ),
        );
        const idleReads = reads;
        yield* TestClock.adjust("10 seconds");
        assert.equal(reads, idleReads);
        yield* service.report({
          jobId: "exited",
          project: "Glimmer",
          platform: "windows",
          version: "2.7.8",
          stage: "building",
          percent: 10,
          status: "running",
          pid: 123,
        });
        const reportedReads = reads;
        yield* TestClock.adjust("4 seconds");
        assert.isAtLeast(reads, reportedReads + 2);
      }),
    ),
  );

  it.effect.each([false, true])(
    "wakes an idle service for a fallback report (legacy: %s)",
    (legacy) =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const stateDir = yield* fs.makeTempDirectoryScoped({
            prefix: "t3-build-progress-watch-",
          });
          const service = yield* BuildProgressService.make(stateDir, () => true);
          const observed = yield* Deferred.make<void>();
          const job = {
            jobId: "fallback-build",
            project: "Glimmer",
            platform: "windows",
            version: "2.7.8",
            stage: "building",
            percent: 10,
            status: "running",
            updatedAtMs: yield* Clock.currentTimeMillis,
          };
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              service.subscribe((snapshot) => {
                if (snapshot.jobs.some(({ jobId }) => jobId === job.jobId)) {
                  Deferred.doneUnsafe(observed, Effect.void);
                }
              }, job.updatedAtMs),
            ),
            (unsubscribe) => Effect.sync(unsubscribe),
          );
          const reportDir = legacy ? stateDir : NodePath.join(stateDir, "build-progress");
          const temp = NodePath.join(reportDir, "new-progress.json");
          yield* fs.writeFileString(temp, JSON.stringify(job));
          yield* fs.rename(temp, NodePath.join(reportDir, "build-progress.json"));
          yield* Deferred.await(observed);
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "ignores unrelated files in stateDir while watching legacy build-progress.json via directory watch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const stateDir = yield* fs.makeTempDirectoryScoped({
            prefix: "t3-build-progress-ignore-unrelated-",
          });
          const observed = yield* Deferred.make<void>();
          const jobCounts: number[] = [];
          const service = yield* BuildProgressService.make(stateDir, () => true);
          const now = yield* Clock.currentTimeMillis;
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              service.subscribe((snapshot) => {
                jobCounts.push(snapshot.jobs.length);
                if (snapshot.jobs.some((item) => item.jobId === "legacy-watch-job")) {
                  Deferred.doneUnsafe(observed, Effect.void);
                }
              }, now),
            ),
            (unsubscribe) => Effect.sync(unsubscribe),
          );
          yield* fs.writeFileString(NodePath.join(stateDir, "unrelated-state.tmp"), "noise");
          const temp = NodePath.join(stateDir, "new-legacy-progress.json");
          yield* fs.writeFileString(
            temp,
            JSON.stringify({
              jobId: "legacy-watch-job",
              project: "微光",
              platform: "windows",
              version: "2.6.2",
              stage: "building",
              percent: 45,
              status: "running",
              startedAtMs: now,
              updatedAtMs: now,
            }),
          );
          yield* fs.rename(temp, NodePath.join(stateDir, "build-progress.json"));
          yield* Deferred.await(observed);
          const status = yield* service.getStatus;
          assert.equal(status.jobs.length, 1);
          assert.equal(status.jobs[0]?.jobId, "legacy-watch-job");
          assert.deepEqual(jobCounts, [0, 1]);
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps same-millisecond progress and excludes sleep from the idle timeout", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let now = 1_000;
        const buildProgress = yield* BuildProgressService.make(
          undefined,
          () => true,
          Effect.sync(() => now),
        );
        const running = {
          jobId: "same-tick",
          project: "微光",
          platform: "windows",
          version: "2.6.2",
          stage: "building",
          percent: 10,
          status: "running",
        } as const;
        yield* buildProgress.report(running);
        yield* buildProgress.report({ ...running, percent: 30 });
        assert.equal((yield* buildProgress.getStatus).jobs[0]?.percent, 30);
        now += 30 * 60_000;
        assert.equal((yield* buildProgress.getStatus).jobs[0]?.status, "running");
        yield* buildProgress.report({ ...running, percent: 40 });
        yield* buildProgress.report({ ...running, percent: 40, status: "succeeded" });
        assert.equal((yield* buildProgress.getStatus).jobs[0]?.status, "succeeded");

        yield* buildProgress.report({ ...running, jobId: "idle" });
        for (let tick = 0; tick < 50; tick++) {
          now += 30_000;
          yield* buildProgress.getStatus;
        }
        assert.equal((yield* buildProgress.getStatus).jobs[0]?.status, "failed");
      }),
    ),
  );

  it("estimates ETA smoothly using baseline early on and blends live pace later", () => {
    const early = BuildProgressService.estimateBuildProgress(
      {
        platform: "windows",
        percent: 5,
        status: "running",
        startedAtMs: 1_000,
      },
      11_000,
    );
    assert.equal(early.estimatedRemainingMs, 410_000);

    const mid = BuildProgressService.estimateBuildProgress(
      {
        platform: "windows",
        percent: 50,
        status: "running",
        startedAtMs: 0,
      },
      100_000,
      400_000,
    );
    assert.isTrue((mid.estimatedRemainingMs ?? 0) > 100_000);
    assert.isTrue((mid.estimatedRemainingMs ?? 0) < 300_000);

    const nearDone = BuildProgressService.estimateBuildProgress(
      {
        platform: "android",
        percent: 99,
        status: "running",
        startedAtMs: 0,
      },
      10_000,
    );
    assert.isTrue((nearDone.estimatedRemainingMs ?? 0) <= 30_000);
    assert.isTrue((nearDone.estimatedRemainingMs ?? 0) >= 5_000);

    const done = BuildProgressService.estimateBuildProgress(
      {
        platform: "ios",
        percent: 100,
        status: "succeeded",
        startedAtMs: 1_000,
        finishedAtMs: 91_000,
      },
      95_000,
    );
    assert.equal(done.estimatedTotalMs, 90_000);
    assert.equal(done.estimatedRemainingMs, 0);
  });

  it.effect("persists EMA history, cleans dead-PID zombies, and supports dismiss", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const tempDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "build-progress-test-")),
        );
        try {
          const alivePids = new Set<number>([1001]);
          const service = yield* BuildProgressService.make(tempDir, (pid: number) =>
            alivePids.has(pid),
          );

          yield* TestClock.adjust("10 seconds");
          yield* service.report({
            jobId: "win-1",
            project: "微光",
            platform: "windows",
            version: "2.5.5",
            stage: "编译中",
            percent: 40,
            status: "running",
            pid: 1001,
          });

          const runningStatus = yield* service.getStatus;
          assert.equal(runningStatus.jobs.length, 1);
          assert.equal(runningStatus.jobs[0]?.status, "running");

          yield* TestClock.adjust("60 seconds");
          yield* service.report({
            jobId: "win-1",
            project: "微光",
            platform: "windows",
            version: "2.5.5",
            stage: "打包完成",
            percent: 100,
            status: "succeeded",
          });
          const afterDone = yield* service.getStatus;
          assert.equal(afterDone.historyAvgDurationMs["微光:windows"], 60_000);

          const dismissed = yield* service.dismiss("win-1");
          assert.isTrue(dismissed.removed);
          assert.equal(dismissed.jobs.length, 0);

          yield* TestClock.adjust("5 seconds");
          yield* service.report({
            jobId: "android-dead",
            project: "微光",
            platform: "android",
            version: "2.5.5",
            stage: "Gradle 编译",
            percent: 30,
            status: "running",
            pid: 9999,
          });
          const swept = yield* service.getStatus;
          assert.equal(swept.jobs[0]?.jobId, "android-dead");
          assert.equal(swept.jobs[0]?.status, "failed");

          const reloaded = yield* BuildProgressService.make(tempDir, () => true);
          const reloadedStatus = yield* reloaded.getStatus;
          assert.equal(reloadedStatus.historyAvgDurationMs["微光:windows"], 60_000);
        } finally {
          yield* Effect.promise(() =>
            NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => undefined),
          );
        }
      }),
    ),
  );

  it.effect("enforces auth scopes and handles report, status, and delete routes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const service = yield* BuildProgressService.make(undefined, () => true);

        const unauth = makeWebHandler(service, "none");
        try {
          const res = yield* Effect.promise(() =>
            unauth.handler(new Request("http://localhost/api/custom/build-progress/status")),
          );
          assert.equal(res.status, 401);
        } finally {
          yield* Effect.promise(() => unauth.dispose());
        }

        const readOnly = makeWebHandler(service, "read");
        try {
          const res = yield* Effect.promise(() =>
            readOnly.handler(
              new Request("http://localhost/api/custom/build-progress/report", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  jobId: "j1",
                  project: "微光",
                  platform: "ios",
                  version: "2.5.5",
                  stage: "导出中",
                  percent: 25,
                  status: "running",
                }),
              }),
            ),
          );
          assert.equal(res.status, 403);
        } finally {
          yield* Effect.promise(() => readOnly.dispose());
        }

        const full = makeWebHandler(service, "operate");
        try {
          const postRes = yield* Effect.promise(() =>
            full.handler(
              new Request("http://localhost/api/custom/build-progress/report", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  jobId: "ios-1",
                  project: "微光",
                  platform: "ios",
                  version: "2.5.5",
                  stage: "打包完成",
                  percent: 100,
                  status: "succeeded",
                }),
              }),
            ),
          );
          assert.equal(postRes.status, 200);

          const statusRes = yield* Effect.promise(() =>
            full.handler(new Request("http://localhost/api/custom/build-progress/status")),
          );
          assert.equal(statusRes.status, 200);
          const payload = (yield* Effect.promise(() => statusRes.json())) as {
            readonly ok: boolean;
            readonly jobs: ReadonlyArray<{ readonly jobId: string }>;
          };
          assert.isTrue(payload.ok);
          assert.equal(payload.jobs[0]?.jobId, "ios-1");

          const delRes = yield* Effect.promise(() =>
            full.handler(
              new Request("http://localhost/api/custom/build-progress/jobs/ios-1", {
                method: "DELETE",
              }),
            ),
          );
          assert.equal(delRes.status, 200);
          const delBody = (yield* Effect.promise(() => delRes.json())) as {
            readonly removed: boolean;
            readonly jobs: ReadonlyArray<unknown>;
          };
          assert.isTrue(delBody.removed);
          assert.equal(delBody.jobs.length, 0);
          assert.include(browserApiCorsAllowedMethods, "DELETE");
        } finally {
          yield* Effect.promise(() => full.dispose());
        }
      }),
    ),
  );

  it.effect(
    "retains up to 20 completed history entries with metadata even after active cards expire and persists them",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const tempDir = yield* Effect.promise(() =>
            NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "build-progress-history-")),
          );
          try {
            let now = 10_000;
            const service = yield* BuildProgressService.make(
              tempDir,
              () => true,
              Effect.sync(() => now),
            );
            for (let i = 1; i <= 25; i += 1) {
              const startedAtMs = now;
              yield* service.report({
                jobId: `job-${i}`,
                project: "微光",
                platform: "windows",
                version: `2.7.${i}`,
                stage: "building",
                percent: 40,
                status: "running",
                startedAtMs,
                sourceThreadId: `thread-${i}`,
              });
              now += 15_000;
              yield* service.report({
                jobId: `job-${i}`,
                project: "微光",
                platform: "windows",
                version: `2.7.${i}`,
                stage: i % 2 === 0 ? "finalizing" : "building",
                percent: i % 2 === 0 ? 100 : 60,
                status: i % 2 === 0 ? "succeeded" : "failed",
                startedAtMs,
                sourceThreadId: `thread-${i}`,
                ...(i % 2 === 0
                  ? { artifactPath: `D:\\builds\\Glimmer-2.7.${i}-Setup.exe` }
                  : { error: "编译失败", tailError: `error TS2304 at build ${i}` }),
              });
              now += 1_000;
            }

            // Advance past active visibility window so active cards collapse while history stays intact.
            now += 6 * 60_000;
            const status = yield* service.getStatus;
            assert.equal(status.jobs.length, 0);
            assert.equal(status.builds.length, 0);
            assert.equal(status.history.length, 20);
            assert.equal(status.history[0]?.jobId, "job-25");
            assert.equal(status.history[0]?.sourceThreadId, "thread-25");
            assert.equal(status.history[0]?.tailError, "error TS2304 at build 25");
            assert.equal(status.history[1]?.jobId, "job-24");
            assert.equal(status.history[1]?.artifactPath, "D:\\builds\\Glimmer-2.7.24-Setup.exe");
            assert.equal(status.history[19]?.jobId, "job-6");

            const reloaded = yield* BuildProgressService.make(
              tempDir,
              () => true,
              Effect.sync(() => now),
            );
            const reloadedStatus = yield* reloaded.getStatus;
            assert.equal(reloadedStatus.history.length, 20);
            assert.equal(reloadedStatus.history[0]?.jobId, "job-25");
            assert.equal(
              reloadedStatus.history[1]?.artifactPath,
              "D:\\builds\\Glimmer-2.7.24-Setup.exe",
            );
          } finally {
            yield* Effect.promise(() =>
              NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => undefined),
            );
          }
        }),
      ),
  );

  it.effect(
    "pushes verified build artifacts to FileTransferService and blocks invalid/symlink/missing paths",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const tempDir = yield* Effect.promise(() =>
            NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "build-progress-push-")),
          );
          try {
            const artifactFile = NodePath.join(tempDir, "Glimmer-2.7.0-Setup.exe");
            yield* Effect.promise(() =>
              NodeFSP.writeFile(artifactFile, Buffer.from("installer-binary-payload")),
            );
            const fileTransfer = yield* FileTransferService.makeFileTransferServiceForDir(
              NodePath.join(tempDir, "transfer"),
              { enableBackgroundCleanup: false },
            );
            const service = yield* BuildProgressService.make(undefined, () => true);

            yield* service.report({
              jobId: "build-ok",
              project: "微光",
              platform: "windows",
              version: "2.7.0",
              stage: "finalizing",
              percent: 100,
              status: "succeeded",
              artifactPath: artifactFile,
              sourceThreadId: "thread-win",
            });
            // Dismiss from active card; push-transfer must still resolve from history.
            yield* service.dismiss("build-ok");

            yield* service.report({
              jobId: "build-no-artifact",
              project: "微光",
              platform: "web",
              version: "2.7.0",
              stage: "finalizing",
              percent: 100,
              status: "succeeded",
            });

            yield* service.report({
              jobId: "build-missing-file",
              project: "微光",
              platform: "windows",
              version: "2.7.0",
              stage: "finalizing",
              percent: 100,
              status: "succeeded",
              artifactPath: NodePath.join(tempDir, "missing.exe"),
            });

            yield* service.report({
              jobId: "build-relative-path",
              project: "微光",
              platform: "windows",
              version: "2.7.0",
              stage: "finalizing",
              percent: 100,
              status: "succeeded",
              artifactPath: "../relative/evil.exe",
            });

            // Scope enforcement: read-only cannot push to transfer box.
            const readOnly = makeWebHandler(service, "read", { fileTransfer });
            try {
              const forbidden = yield* Effect.promise(() =>
                readOnly.handler(
                  new Request("http://localhost/api/custom/build-progress/build-ok/push-transfer", {
                    method: "POST",
                  }),
                ),
              );
              assert.equal(forbidden.status, 403);
            } finally {
              yield* Effect.promise(() => readOnly.dispose());
            }

            const full = makeWebHandler(service, "operate", { fileTransfer });
            try {
              // Root alias GET /api/custom/build-progress returns builds and history.
              const rootRes = yield* Effect.promise(() =>
                full.handler(new Request("http://localhost/api/custom/build-progress")),
              );
              assert.equal(rootRes.status, 200);
              const rootBody = (yield* Effect.promise(() => rootRes.json())) as {
                readonly ok: boolean;
                readonly builds: ReadonlyArray<unknown>;
                readonly history: ReadonlyArray<{ readonly jobId: string }>;
              };
              assert.isTrue(rootBody.ok);
              assert.isTrue(Array.isArray(rootBody.builds));
              assert.isTrue(rootBody.history.some((entry) => entry.jobId === "build-ok"));

              const pushRes = yield* Effect.promise(() =>
                full.handler(
                  new Request("http://localhost/api/custom/build-progress/build-ok/push-transfer", {
                    method: "POST",
                  }),
                ),
              );
              assert.equal(pushRes.status, 200);
              const pushBody = (yield* Effect.promise(() => pushRes.json())) as {
                readonly ok: boolean;
                readonly item: {
                  readonly id: string;
                  readonly name: string;
                  readonly sizeBytes: number;
                };
              };
              assert.isTrue(pushBody.ok);
              assert.equal(pushBody.item.name, "Glimmer-2.7.0-Setup.exe");
              assert.equal(pushBody.item.sizeBytes, Buffer.byteLength("installer-binary-payload"));

              const listed = yield* fileTransfer.listItems;
              assert.isTrue(listed.items.some((item) => item.id === pushBody.item.id));

              const noArtifactRes = yield* Effect.promise(() =>
                full.handler(
                  new Request(
                    "http://localhost/api/custom/build-progress/build-no-artifact/push-transfer",
                    { method: "POST" },
                  ),
                ),
              );
              assert.equal(noArtifactRes.status, 400);

              const missingFileRes = yield* Effect.promise(() =>
                full.handler(
                  new Request(
                    "http://localhost/api/custom/build-progress/build-missing-file/push-transfer",
                    { method: "POST" },
                  ),
                ),
              );
              assert.equal(missingFileRes.status, 404);

              const relRes = yield* Effect.promise(() =>
                full.handler(
                  new Request(
                    "http://localhost/api/custom/build-progress/build-relative-path/push-transfer",
                    { method: "POST" },
                  ),
                ),
              );
              assert.equal(relRes.status, 400);

              const unknownRes = yield* Effect.promise(() =>
                full.handler(
                  new Request(
                    "http://localhost/api/custom/build-progress/does-not-exist/push-transfer",
                    { method: "POST" },
                  ),
                ),
              );
              assert.equal(unknownRes.status, 404);

              // Symlink check when filesystem permits symlink creation.
              const linkPath = NodePath.join(tempDir, "linked.exe");
              const symlinkCreated = yield* Effect.promise(async () => {
                try {
                  await NodeFSP.symlink(artifactFile, linkPath);
                  return NodeFS.lstatSync(linkPath).isSymbolicLink();
                } catch {
                  return false;
                }
              });
              if (symlinkCreated) {
                yield* service.report({
                  jobId: "build-symlink",
                  project: "微光",
                  platform: "windows",
                  version: "2.7.0",
                  stage: "finalizing",
                  percent: 100,
                  status: "succeeded",
                  artifactPath: linkPath,
                });
                const symRes = yield* Effect.promise(() =>
                  full.handler(
                    new Request(
                      "http://localhost/api/custom/build-progress/build-symlink/push-transfer",
                      { method: "POST" },
                    ),
                  ),
                );
                assert.equal(symRes.status, 400);
              }
            } finally {
              yield* Effect.promise(() => full.dispose());
            }
          } finally {
            yield* Effect.promise(() =>
              NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => undefined),
            );
          }
        }),
      ),
  );

  it.effect(
    "sends a Bark push notification only when build duration exceeds 30 seconds (both succeeded and failed)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const sentNotifications: BarkPushService.BarkNotification[] = [];
          const mockBarkLayer = Layer.mock(BarkPushService.BarkPushService)({
            getConfig: Effect.succeed({
              enabled: true,
              configured: true,
              serverUrl: "https://api.day.app/testkey1234",
              maskedUrl: "https://api.day.app/te***34",
              updatedAt: "2026-12-01T00:00:00.000Z",
            }),
            send: (notification) =>
              Effect.sync(() => {
                sentNotifications.push(notification);
                return { ok: true, statusCode: 200 };
              }),
          });
          const mockEnvLayer = Layer.mock(ServerEnvironment.ServerEnvironment)({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-test-1")),
          });

          const service = yield* BuildProgressService.BuildProgressService.pipe(
            Effect.provide(
              BuildProgressService.layer.pipe(
                Layer.provide(Layer.mergeAll(mockBarkLayer, mockEnvLayer)),
              ),
            ),
          );

          // 1) Short build (< 30s): must NOT trigger Bark push.
          yield* TestClock.setTime(100_000);
          yield* service.report({
            jobId: "fast-build",
            project: "微光",
            platform: "web",
            version: "2.7.0",
            stage: "building",
            percent: 30,
            status: "running",
            startedAtMs: 100_000,
          });
          yield* TestClock.setTime(125_000);
          yield* service.report({
            jobId: "fast-build",
            project: "微光",
            platform: "web",
            version: "2.7.0",
            stage: "finalizing",
            percent: 100,
            status: "succeeded",
            startedAtMs: 100_000,
          });
          assert.equal(sentNotifications.length, 0);

          // 2) Boundary 30s exact build: must NOT trigger Bark push.
          yield* TestClock.setTime(200_000);
          yield* service.report({
            jobId: "exact-30s",
            project: "微光",
            platform: "web",
            version: "2.7.0",
            stage: "finalizing",
            percent: 100,
            status: "succeeded",
            startedAtMs: 170_000,
          });
          assert.equal(sentNotifications.length, 0);

          // 3) Long build (> 30s) succeeded: MUST send one concise Chinese push.
          yield* TestClock.setTime(300_000);
          yield* service.report({
            jobId: "long-success",
            project: "微光",
            platform: "windows",
            version: "2.7.0",
            label: "Windows 安装包",
            stage: "building",
            percent: 45,
            status: "running",
            startedAtMs: 300_000,
            sourceThreadId: "thread-build-1",
          });
          yield* TestClock.setTime(345_000);
          yield* service.report({
            jobId: "long-success",
            project: "微光",
            platform: "windows",
            version: "2.7.0",
            label: "Windows 安装包",
            stage: "finalizing",
            percent: 100,
            status: "succeeded",
            startedAtMs: 300_000,
            sourceThreadId: "thread-build-1",
          });
          // Re-reporting the same finished job must not duplicate notification.
          yield* TestClock.setTime(346_000);
          yield* service.report({
            jobId: "long-success",
            project: "微光",
            platform: "windows",
            version: "2.7.0",
            stage: "finalizing",
            percent: 100,
            status: "succeeded",
            startedAtMs: 300_000,
          });
          assert.equal(sentNotifications.length, 1);
          assert.equal(sentNotifications[0]?.title, "编译完成 · 微光");
          assert.include(sentNotifications[0]?.body ?? "", "Windows 安装包");
          assert.include(sentNotifications[0]?.body ?? "", "45 秒");
          assert.equal(sentNotifications[0]?.url, "glimmer://thread/env-test-1/thread-build-1");

          // 4) Long build (> 30s) failed: MUST send one concise Chinese failure push.
          yield* TestClock.setTime(400_000);
          yield* service.report({
            jobId: "long-fail",
            project: "微光",
            platform: "android",
            version: "2.7.0",
            stage: "building",
            percent: 55,
            status: "running",
            startedAtMs: 400_000,
          });
          yield* TestClock.setTime(490_000);
          yield* service.report({
            jobId: "long-fail",
            project: "微光",
            platform: "android",
            version: "2.7.0",
            stage: "building",
            percent: 55,
            status: "failed",
            startedAtMs: 400_000,
            error: "编译失败（退出码 1）",
          });
          assert.equal(sentNotifications.length, 2);
          assert.equal(sentNotifications[1]?.title, "编译失败 · 微光");
          assert.include(sentNotifications[1]?.body ?? "", "1 分 30 秒");
          assert.include(sentNotifications[1]?.body ?? "", "退出码 1");
        }),
      ),
  );
});
