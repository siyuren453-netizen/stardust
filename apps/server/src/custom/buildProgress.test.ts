// @effect-diagnostics nodeBuiltinImport:off - Persistence tests create and inspect temporary state files on disk.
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
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { browserApiCorsAllowedMethods } from "../httpCors.ts";
import * as BuildProgressRoute from "./buildProgressRoute.ts";
import * as BuildProgressService from "./buildProgressService.ts";

function makeWebHandler(
  service: BuildProgressService.BuildProgressService["Service"],
  credential: "operate" | "read" | "none",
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
  const services = Layer.mergeAll(
    Layer.succeed(BuildProgressService.BuildProgressService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    BuildProgressRoute.layer.pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("buildProgressService & buildProgressRoute", () => {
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
});
