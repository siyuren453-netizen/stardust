import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  ProjectId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as BuildCommandObserver from "./buildCommandObserver.ts";
import * as BuildProgressService from "./buildProgressService.ts";

const BASE_TIME_MS = Date.parse("2026-12-01T15:00:00.000Z");

function makeCommandItem(
  overrides: Omit<Partial<BuildCommandObserver.CommandExecutionTurnItem>, "id" | "threadId"> & {
    readonly id?: string;
    readonly threadId?: string;
    readonly input: string;
  },
): BuildCommandObserver.CommandExecutionTurnItem {
  const startedAt =
    overrides.startedAt === undefined ? DateTime.makeUnsafe(BASE_TIME_MS) : overrides.startedAt;
  const updatedAt = overrides.updatedAt ?? DateTime.makeUnsafe(BASE_TIME_MS + 1_000);
  return {
    id: TurnItemId.make(overrides.id ?? "cmd-item-1"),
    threadId: ThreadId.make(overrides.threadId ?? "thread-1"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: overrides.status ?? "running",
    title: null,
    startedAt,
    completedAt: overrides.completedAt ?? null,
    updatedAt,
    type: "command_execution",
    input: overrides.input,
    ...(overrides.output === undefined ? {} : { output: overrides.output }),
    ...(overrides.outputOmitted === undefined ? {} : { outputOmitted: overrides.outputOmitted }),
    ...(overrides.outputIndicatesFailure === undefined
      ? {}
      : { outputIndicatesFailure: overrides.outputIndicatesFailure }),
    ...(overrides.exitCode === undefined ? {} : { exitCode: overrides.exitCode }),
  };
}

function makeTurnItemEvent(
  item: BuildCommandObserver.CommandExecutionTurnItem,
  eventSeq: number,
): OrchestrationV2DomainEvent {
  return {
    id: EventId.make(`evt-${eventSeq}`),
    type: "turn-item.updated",
    threadId: item.threadId,
    occurredAt: item.updatedAt,
    payload: item,
  };
}

describe("buildCommandObserver", () => {
  describe("classifyBuildCommand", () => {
    it("matches multi-statement PowerShell Tauri build and tracks live Cargo/Vite/Bundling stages", () => {
      const cmd =
        '$runningExe = Get-Process -Name "surge-verge" -ErrorAction SilentlyContinue; if ($runningExe) { $runningExe | Stop-Process -Force }; pnpm tauri build --no-bundle';

      const initial = BuildCommandObserver.classifyBuildCommand(cmd, undefined, "win32");
      assert.deepEqual(initial, {
        platform: "windows",
        label: "Tauri 构建",
        stage: "preparing",
        percent: 8,
        version: "实时",
      });

      const vite = BuildCommandObserver.classifyBuildCommand(
        cmd,
        "vite v6.1.0 building for production...",
        "win32",
      );
      assert.equal(vite?.stage, "building");
      assert.equal(vite?.percent, 15);

      const viteDone = BuildCommandObserver.classifyBuildCommand(
        cmd,
        "vite v6.1.0 building for production...\n✓ built in 3.42s",
        "win32",
      );
      assert.equal(viteDone?.stage, "building");
      assert.equal(viteDone?.percent, 24);

      const compiling = BuildCommandObserver.classifyBuildCommand(
        cmd,
        "   Compiling serde v1.0.219\n   Compiling tauri v2.5.0\n   Compiling surge-verge v2.6.4",
        "win32",
      );
      assert.equal(compiling?.stage, "building");
      assert.isTrue((compiling?.percent ?? 0) >= 28 && (compiling?.percent ?? 0) < 85);

      const cargoBar = BuildCommandObserver.classifyBuildCommand(
        cmd,
        "   Compiling serde v1.0.219\n   Building [=====>     ] 100/200: surge-verge",
        "win32",
      );
      assert.equal(cargoBar?.stage, "building");
      assert.equal(cargoBar?.percent, 56);

      const finishedNoBundle = BuildCommandObserver.classifyBuildCommand(
        cmd,
        "   Building [==========] 200/200\n    Finished `release` profile [optimized] target(s) in 1m 20s",
        "win32",
      );
      assert.equal(finishedNoBundle?.stage, "finalizing");
      assert.equal(finishedNoBundle?.percent, 96);

      const bundling = BuildCommandObserver.classifyBuildCommand(
        "pnpm tauri build",
        "    Finished `release` profile [optimized] target(s)\n    Bundling Surge Verge_2.6.4_x64-setup.exe (nsis)",
        "win32",
      );
      assert.equal(bundling?.stage, "packaging");
      assert.equal(bundling?.percent, 92);
      assert.equal(bundling?.version, "2.6.4");
    });

    it("recognizes Tauri mobile, Android Gradle, Xcode, Electron, Cargo, native/container, and web builds", () => {
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("pnpm run tauri android build", "", "win32")
          ?.platform,
        "android",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("yarn tauri ios build", "", "darwin")?.platform,
        "ios",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("tauri build", "", "darwin")?.platform,
        "macos",
      );

      const gradleConfiguring = BuildCommandObserver.classifyBuildCommand(
        ".\\gradlew.bat assembleRelease",
        "Configuring projects",
        "win32",
      );
      assert.equal(gradleConfiguring?.platform, "android");
      assert.equal(gradleConfiguring?.stage, "preparing");
      assert.equal(gradleConfiguring?.percent, 18);

      const gradleCompile = BuildCommandObserver.classifyBuildCommand(
        "./gradlew :app:bundleRelease",
        "> Task :app:mergeReleaseResources\n> Task :app:compileReleaseKotlin",
        "darwin",
      );
      assert.equal(gradleCompile?.stage, "building");

      const gradleR8 = BuildCommandObserver.classifyBuildCommand(
        "./gradlew assembleRelease",
        "> Task :app:minifyReleaseWithR8",
        "darwin",
      );
      assert.equal(gradleR8?.stage, "packaging");
      assert.equal(gradleR8?.percent, 76);

      const gradlePackage = BuildCommandObserver.classifyBuildCommand(
        "./gradlew assembleRelease",
        "> Task :app:minifyReleaseWithR8\n> Task :app:packageRelease",
        "darwin",
      );
      assert.equal(gradlePackage?.stage, "packaging");
      assert.equal(gradlePackage?.percent, 86);

      const gradleSign = BuildCommandObserver.classifyBuildCommand(
        "./gradlew bundleRelease",
        "> Task :app:packageRelease\n> Task :app:signReleaseBundle",
        "darwin",
      );
      assert.equal(gradleSign?.stage, "signing");
      assert.equal(gradleSign?.percent, 92);

      const xcode = BuildCommandObserver.classifyBuildCommand(
        "xcodebuild -workspace App.xcworkspace -scheme App archive",
        "CompileSwift normal arm64 App.swift",
        "darwin",
      );
      assert.equal(xcode?.platform, "ios");
      assert.equal(xcode?.stage, "building");

      const xcodeExport = BuildCommandObserver.classifyBuildCommand(
        "xcodebuild -exportArchive -archivePath App.xcarchive -exportPath build",
        "** EXPORT SUCCEEDED **",
        "darwin",
      );
      assert.equal(xcodeExport?.platform, "ios");
      assert.equal(xcodeExport?.stage, "finalizing");

      const electron = BuildCommandObserver.classifyBuildCommand(
        "pnpm exec electron-builder --win",
        "building NSIS installer",
        "win32",
      );
      assert.equal(electron?.platform, "windows");
      assert.equal(electron?.stage, "packaging");

      assert.equal(
        BuildCommandObserver.classifyBuildCommand("electron-forge make", "", "linux")?.platform,
        "linux",
      );

      const cargo = BuildCommandObserver.classifyBuildCommand(
        "cargo build --release --target x86_64-unknown-linux-gnu",
        "   Building [=====>    ] 40/80",
        "win32",
      );
      assert.equal(cargo?.platform, "linux");
      assert.equal(cargo?.stage, "building");
      assert.equal(cargo?.percent, 53);

      assert.equal(
        BuildCommandObserver.classifyBuildCommand("flutter build apk --release", "", "win32")
          ?.platform,
        "android",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("eas build --platform ios", "", "darwin")
          ?.platform,
        "ios",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("pyinstaller --onefile app.py", "", "win32")
          ?.platform,
        "windows",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand(
          "dotnet publish -c Release -r linux-x64",
          "",
          "win32",
        )?.platform,
        "linux",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("GOOS=darwin go build ./cmd/app", "", "win32")
          ?.platform,
        "macos",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand(
          "cmake --build build",
          "[ 50%] Building CXX",
          "linux",
        )?.percent,
        53,
      );
      const docker = BuildCommandObserver.classifyBuildCommand(
        "docker buildx build --platform linux/amd64 -t glimmer:v2.6.4 .",
        "Step 3/6 : RUN pnpm build",
        "win32",
      );
      assert.equal(docker?.platform, "linux");
      assert.equal(docker?.version, "v2.6.4");
      assert.equal(docker?.stage, "building");

      assert.equal(
        BuildCommandObserver.classifyBuildCommand("pnpm --filter @app/web build", "", "win32")
          ?.platform,
        "web",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("pnpm -w build", "", "win32")?.platform,
        "web",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("vp run build", "✓ built in 2.1s", "win32")
          ?.stage,
        "finalizing",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("next build", "", "linux")?.label,
        "Next.js 构建",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("turbo run build", "", "linux")?.label,
        "Turbo 构建",
      );
      assert.equal(
        BuildCommandObserver.classifyBuildCommand("tsc -b tsconfig.json", "", "win32")?.label,
        "TypeScript 构建",
      );

      // Chained web + Tauri command prefers the higher-level Tauri packager.
      const chained = BuildCommandObserver.classifyBuildCommand(
        "pnpm build && pnpm tauri build --no-bundle",
        "",
        "win32",
      );
      assert.equal(chained?.label, "Tauri 构建");
      assert.equal(chained?.platform, "windows");

      // Shell wrapper unwrapping works for PowerShell and bash invocations.
      const wrapped = BuildCommandObserver.classifyBuildCommand(
        'powershell -NoProfile -Command "Set-Location D:\\proj; pnpm tauri build --no-bundle"',
        "",
        "win32",
      );
      assert.equal(wrapped?.label, "Tauri 构建");

      // Ignores IPv4 addresses when extracting semver.
      const ipOutput = BuildCommandObserver.classifyBuildCommand(
        "vite build",
        "Listening on 127.0.0.1:3773",
        "win32",
      );
      assert.equal(ipOutput?.version, "实时");
    });

    it("skips already-instrumented Glimmer scripts, search/print/git verbs, and test/check/lint commands", () => {
      const ignored = [
        "node scripts/build-desktop-artifact.ts --platform win --arch x64",
        ".\\scripts\\build-win-custom.ps1 -Target nsis",
        "pwsh scripts/repack-ios-ipa.ps1",
        ".\\scripts\\build-android-custom.ps1",
        "pnpm build && node scripts/report-build-progress.mjs --status running",
        'git commit -m "fix pnpm tauri build --no-bundle"',
        'git commit -m "fix; pnpm tauri build"',
        'rg "pnpm tauri build" apps/',
        'grep -rn "cargo build" src/',
        'findstr /s "gradlew assembleRelease" *',
        'Select-String -Pattern "electron-builder" -Path README.md',
        'echo "running pnpm build"',
        'Write-Output "cargo build --release"',
        'Write-Host "vite build"',
        "cat package.json",
        "type build.log",
        "head -n 20 build.log",
        "tail -f build.log",
        "cargo check --all-targets",
        "cargo test --no-run",
        "cargo clippy -- -D warnings",
        "cargo fmt --check",
        "pnpm run typecheck",
        "vp run typecheck",
        "tsc --noEmit",
        "tsc -b --noEmit",
        "vitest run",
        "jest --coverage",
        "pytest -q",
        "oxlint apps/server",
        "eslint src/",
        "knip",
        "xcodebuild test -scheme App",
        "xcodebuild build-for-testing -scheme App",
        "./gradlew testDebugUnitTest",
      ];

      for (const cmd of ignored) {
        assert.isNull(
          BuildCommandObserver.classifyBuildCommand(cmd, undefined, "win32"),
          `Expected command to be ignored: ${cmd}`,
        );
      }
    });
  });

  describe("observeCommandExecutionItem & layer", () => {
    it.effect("reports running progress, completion, failure, and ignores non-build commands", () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(BASE_TIME_MS + 10_000);
          const buildProgress = yield* BuildProgressService.make(undefined, () => true);
          const trackedJobs = new Map<string, BuildCommandObserver.TrackedBuildCommand>();
          const deps: BuildCommandObserver.ObserveCommandExecutionDeps = {
            buildProgress,
            resolveProjectName: () => Effect.succeed("Surge Verge"),
            trackedJobs,
            hostPlatform: "win32",
          };

          const nonBuildReported = yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({ id: "non-build", input: "git status", status: "running" }),
            deps,
          );
          assert.isFalse(nonBuildReported);

          const nonBuildDone = yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "non-build",
              input: "git status",
              status: "completed",
              exitCode: 0,
            }),
            deps,
          );
          assert.isFalse(nonBuildDone);
          assert.equal((yield* buildProgress.getStatus).jobs.length, 0);

          const started = yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "tauri-1",
              input: "$x = 1; pnpm tauri build --no-bundle",
              status: "running",
              output: "   Compiling surge-verge v2.6.4\n   Building [=====>    ] 100/200",
            }),
            deps,
          );
          assert.isTrue(started);

          const runningSnapshot = yield* buildProgress.getStatus;
          assert.equal(runningSnapshot.jobs.length, 1);
          assert.equal(runningSnapshot.jobs[0]?.jobId, "cmd:tauri-1");
          assert.equal(runningSnapshot.jobs[0]?.project, "Surge Verge");
          assert.equal(runningSnapshot.jobs[0]?.platform, "windows");
          assert.equal(runningSnapshot.jobs[0]?.stage, "building");
          assert.equal(runningSnapshot.jobs[0]?.percent, 56);
          assert.equal(runningSnapshot.jobs[0]?.version, "v2.6.4");
          assert.equal(runningSnapshot.jobs[0]?.startedAtMs, BASE_TIME_MS);

          const partial =
            "   Compiling surge-verge v2.6.4\n" + " ".repeat(10_000) + "\nFinished 1 bun";
          for (const output of [partial, partial + "dle"]) {
            yield* BuildCommandObserver.observeCommandExecutionItem(
              makeCommandItem({ id: "tauri-1", input: "pnpm tauri build", output }),
              deps,
            );
          }
          assert.equal((yield* buildProgress.getStatus).jobs[0]?.percent, 98);

          // Output omitted mid-build must preserve previous percent/stage/version.
          yield* TestClock.adjust("5 seconds");
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "tauri-1",
              input: "$x = 1; pnpm tauri build --no-bundle",
              status: "running",
              outputOmitted: true,
              updatedAt: DateTime.makeUnsafe(BASE_TIME_MS + 15_000),
            }),
            deps,
          );
          const preserved = (yield* buildProgress.getStatus).jobs[0];
          assert.equal(preserved?.percent, 98);
          assert.equal(preserved?.stage, "finalizing");
          assert.equal(preserved?.version, "v2.6.4");

          yield* TestClock.adjust("20 seconds");
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "tauri-1",
              input: "$x = 1; pnpm tauri build --no-bundle",
              status: "completed",
              exitCode: 0,
              updatedAt: DateTime.makeUnsafe(BASE_TIME_MS + 35_000),
            }),
            deps,
          );
          const doneSnapshot = yield* buildProgress.getStatus;
          assert.equal(doneSnapshot.jobs[0]?.status, "succeeded");
          assert.equal(doneSnapshot.jobs[0]?.percent, 100);
          assert.equal(doneSnapshot.jobs[0]?.stage, "finalizing");
          assert.equal(doneSnapshot.historyAvgDurationMs["Surge Verge:windows"], 35_000);

          // Non-zero exit code reports concise Chinese error.
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "cargo-fail",
              input: "cargo build --release",
              status: "running",
            }),
            deps,
          );
          yield* TestClock.adjust("2 seconds");
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "cargo-fail",
              input: "cargo build --release",
              status: "completed",
              exitCode: 101,
            }),
            deps,
          );
          const failJob = (yield* buildProgress.getStatus).jobs.find(
            (job) => job.jobId === "cmd:cargo-fail",
          );
          assert.equal(failJob?.status, "failed");
          assert.equal(failJob?.error, "编译失败（退出码 101）");

          // outputIndicatesFailure on exitCode 0 still reports failed.
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({
              id: "web-fail",
              input: "pnpm build",
              status: "completed",
              exitCode: 0,
              outputIndicatesFailure: true,
            }),
            deps,
          );
          const outputFailJob = (yield* buildProgress.getStatus).jobs.find(
            (job) => job.jobId === "cmd:web-fail",
          );
          assert.equal(outputFailJob?.status, "failed");
          assert.equal(outputFailJob?.error, "编译失败（输出包含错误）");

          // Cancelled and interrupted map to failed with concise Chinese errors.
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({ id: "cmd-cancel", input: "vite build", status: "cancelled" }),
            deps,
          );
          yield* BuildCommandObserver.observeCommandExecutionItem(
            makeCommandItem({ id: "cmd-interrupt", input: "vite build", status: "interrupted" }),
            deps,
          );
          const afterErrors = (yield* buildProgress.getStatus).jobs;
          assert.equal(
            afterErrors.find((job) => job.jobId === "cmd:cmd-cancel")?.error,
            "构建已取消",
          );
          assert.equal(
            afterErrors.find((job) => job.jobId === "cmd:cmd-interrupt")?.error,
            "构建已中断",
          );
        }),
      ),
    );

    it.effect(
      "subscribes to OrchestratorV2 domain events, caches project names, and falls back gracefully",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* TestClock.setTime(BASE_TIME_MS + 5_000);
            const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
            const buildProgress = yield* BuildProgressService.make(undefined, () => true);

            let threadLookupCount = 0;
            let projectLookupCount = 0;

            const threadWithProject = ThreadId.make("thread-surge");
            const threadWithoutProject = ThreadId.make("thread-fallback");
            const missingThread = ThreadId.make("thread-missing");
            const surgeProjectId = ProjectId.make("proj-surge");
            const missingProjectId = ProjectId.make("proj-missing");

            const reported = yield* Queue.unbounded<{
              readonly jobId: string;
              readonly status: string;
            }>();
            const spyBuildProgress: BuildProgressService.BuildProgressService["Service"] = {
              ...buildProgress,
              report: (input) =>
                buildProgress
                  .report(input)
                  .pipe(
                    Effect.tap(() =>
                      Queue.offer(reported, { jobId: input.jobId, status: input.status }),
                    ),
                  ),
            };

            const testLayer = BuildCommandObserver.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(HostProcess.Platform, "win32"),
                  Layer.succeed(BuildProgressService.BuildProgressService, spyBuildProgress),
                  Layer.mock(Orchestrator.OrchestratorV2)({
                    streamDomainEvents: Stream.fromQueue(events),
                  }),
                  Layer.mock(ProjectionStore.ProjectionStoreV2)({
                    findThread: (threadId) =>
                      Effect.sync(() => {
                        if (threadId === threadWithProject) {
                          threadLookupCount += 1;
                          return {
                            id: threadWithProject,
                            projectId: surgeProjectId,
                            title: "打包 Windows 安装包",
                          } as never;
                        }
                        if (threadId === threadWithoutProject) {
                          return {
                            id: threadWithoutProject,
                            projectId: missingProjectId,
                            title: "仅会话标题回退",
                          } as never;
                        }
                        return null;
                      }),
                  }),
                  Layer.mock(ProjectStore.ProjectStoreV2)({
                    get: (projectId) =>
                      Effect.sync(() => {
                        if (projectId === surgeProjectId) {
                          projectLookupCount += 1;
                          return Option.some({
                            projectId: surgeProjectId,
                            title: "Surge Verge",
                          } as never);
                        }
                        return Option.none();
                      }),
                  }),
                ),
              ),
            );

            yield* Effect.gen(function* () {
              // Ignored non-command event.
              yield* Queue.offer(events, {
                id: EventId.make("evt-0"),
                type: "turn-item.updated",
                threadId: threadWithProject,
                occurredAt: DateTime.makeUnsafe(BASE_TIME_MS + 5_000),
                payload: { type: "assistant_message" },
              } as never);

              // First build item starts and finishes.
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "stream-1",
                    threadId: threadWithProject,
                    input: "pnpm tauri build --no-bundle",
                    status: "running",
                    output: "   Building [===>     ] 50/100",
                  }),
                  1,
                ),
              );
              assert.deepEqual(yield* Queue.take(reported), {
                jobId: "cmd:stream-1",
                status: "running",
              });

              yield* TestClock.adjust("15 seconds");
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "stream-1",
                    threadId: threadWithProject,
                    input: "pnpm tauri build --no-bundle",
                    status: "completed",
                    exitCode: 0,
                  }),
                  2,
                ),
              );
              assert.deepEqual(yield* Queue.take(reported), {
                jobId: "cmd:stream-1",
                status: "succeeded",
              });

              // Second command in the same thread hits projectNameCache without re-querying stores.
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "stream-2",
                    threadId: threadWithProject,
                    input: "cargo build --release",
                    status: "running",
                  }),
                  3,
                ),
              );
              assert.deepEqual(yield* Queue.take(reported), {
                jobId: "cmd:stream-2",
                status: "running",
              });

              // Thread without a matching project falls back to thread.title.
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "stream-fallback",
                    threadId: threadWithoutProject,
                    input: "vite build",
                    status: "running",
                  }),
                  4,
                ),
              );
              assert.deepEqual(yield* Queue.take(reported), {
                jobId: "cmd:stream-fallback",
                status: "running",
              });

              // Missing thread falls back to "未命名项目".
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "stream-unnamed",
                    threadId: missingThread,
                    input: "vite build",
                    status: "running",
                  }),
                  5,
                ),
              );
              assert.deepEqual(yield* Queue.take(reported), {
                jobId: "cmd:stream-unnamed",
                status: "running",
              });

              const snapshot = yield* buildProgress.getStatus;
              assert.equal(threadLookupCount, 1);
              assert.equal(projectLookupCount, 1);
              assert.equal(
                snapshot.jobs.find((j) => j.jobId === "cmd:stream-1")?.project,
                "Surge Verge",
              );
              assert.equal(
                snapshot.jobs.find((j) => j.jobId === "cmd:stream-2")?.project,
                "Surge Verge",
              );
              assert.equal(
                snapshot.jobs.find((j) => j.jobId === "cmd:stream-fallback")?.project,
                "仅会话标题回退",
              );
              assert.equal(
                snapshot.jobs.find((j) => j.jobId === "cmd:stream-unnamed")?.project,
                "未命名项目",
              );
              yield* Queue.offer(events, {
                id: EventId.make("evt-delete"),
                type: "thread.deleted",
                threadId: threadWithProject,
                occurredAt: DateTime.makeUnsafe(BASE_TIME_MS + 20_000),
                payload: {} as never,
              });
              yield* Queue.offer(
                events,
                makeTurnItemEvent(
                  makeCommandItem({
                    id: "after-delete",
                    threadId: missingThread,
                    input: "vite build",
                  }),
                  6,
                ),
              );
              assert.equal((yield* Queue.take(reported)).jobId, "cmd:after-delete");
              const afterDelete = yield* buildProgress.getStatus;
              assert.isFalse(afterDelete.jobs.some((job) => job.jobId === "cmd:stream-2"));
              assert.equal(
                afterDelete.jobs.find((job) => job.jobId === "cmd:stream-1")?.status,
                "succeeded",
              );
              assert.equal(
                afterDelete.jobs.find((job) => job.jobId === "cmd:stream-fallback")?.status,
                "running",
              );
            }).pipe(Effect.provide(testLayer));
          }),
        ),
    );
  });
});
