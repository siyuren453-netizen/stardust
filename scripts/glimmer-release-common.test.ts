import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodePath from "@effect/platform-node/NodePath";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { it, expect } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { countGlimmerActiveWork } from "./glimmer-hot-reload-status.ts";
import {
  glimmerAssetNames,
  glimmerRuntime,
  glimmerVersion,
  isGlimmerScriptError,
  releaseDirtyFiles,
  releaseNotes,
  runTool,
  shouldMarkLatest,
} from "./lib/glimmer-release-common.ts";
import { expiredGlimmerInstallers } from "./prune-glimmer-old-releases.ts";

it.effect.each([
  ["/Users/test", "/Users/test/.stardust-custom/userdata", NodePath.layerPosix],
  ["C:\\Users\\test", "C:\\Users\\test\\.stardust-custom\\userdata", NodePath.layerWin32],
] as const)("finds the default userdata directory under %s", ([home, stateDir, layer]) =>
  glimmerRuntime.pipe(
    Effect.tap((runtime) =>
      Effect.sync(() => expect(runtime).toEqual({ stateDir, port: 3773, pid: null })),
    ),
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
    Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
    Effect.provide(layer),
  ),
);

it.effect("prefers T3CODE_HOME and uses the port from the runtime record", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const stateDir = path.join(home, "glimmer", "userdata");
    const runtimeFile = path.join(stateDir, "server-runtime.json");
    yield* fs.makeDirectory(stateDir, { recursive: true });
    yield* fs.writeFileString(runtimeFile, '\uFEFF{"port":42009,"pid":123}');
    const runtime = glimmerRuntime.pipe(
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            T3CODE_HOME: " ~/glimmer ",
            STARDUST_CUSTOM_HOME: "~/legacy",
          }),
        ),
      ),
      Effect.provideService(HostProcess.HomeDirectory, home),
    );
    expect(yield* runtime).toEqual({ stateDir, port: 42009, pid: 123 });
    for (const record of ['{"port":"42009"}', '{"port":65536}', '{"port":3.5}', "invalid"]) {
      yield* fs.writeFileString(runtimeFile, record);
      expect((yield* runtime).port).toBe(3773);
    }
  }).pipe(Effect.provide([NodeFileSystem.layer, NodePath.layer])),
);

it.effect.each(["v2.1.0", "02.1.0", "2.1.65536", "0.1.0", "2.1.0-rc"])(
  "rejects an invalid release version %s",
  (value) =>
    glimmerVersion(value).pipe(
      Effect.flip,
      Effect.tap((error) => Effect.sync(() => expect(isGlimmerScriptError(error)).toBe(true))),
      Effect.provide([NodeFileSystem.layer, NodePath.layer]),
    ),
);

it("extracts the first dated changelog entry and rejects stale, empty and impossible dates", () => {
  const valid = "## v3.1.33（2026-12-11）\r\n- 更新预览。";
  expect(
    releaseNotes(
      `\uFEFF# 更新记录\r\n${valid}\r\n\r\n---\r\n\r\n## v3.1.32（2026-12-10）\r\n- 旧版`,
      "3.1.33",
    ),
  ).toBe(valid);
  expect(isGlimmerScriptError(releaseNotes(valid, "3.1.32"))).toBe(true);
  expect(isGlimmerScriptError(releaseNotes(valid.replace("12-11", "02-30"), "3.1.33"))).toBe(true);
  expect(isGlimmerScriptError(releaseNotes(valid.split("\r\n")[0]!, "3.1.33"))).toBe(true);
});

it("marks a release latest only for a verified Windows installer and protects newer releases", () => {
  const version = "3.1.33";
  const hash = "ab".repeat(32);
  const asset = {
    name: glimmerAssetNames(version).win,
    size: 42,
    state: "uploaded",
    digest: `sha256:${hash}`,
  };
  expect(shouldMarkLatest(asset, version, hash.toUpperCase(), "v3.1.9")).toBe(true);
  expect(shouldMarkLatest(asset, version, hash, "v3.1.34")).toBe(false);
  expect(shouldMarkLatest(asset, version, "", "v3.1.33")).toBe(true);
  expect(shouldMarkLatest(asset, version, "", "v3.1.32")).toBe(false);
  expect(shouldMarkLatest({ ...asset, digest: "sha256:other" }, version, hash, "")).toBe(false);
  expect(shouldMarkLatest({ ...asset, size: 0 }, version, hash, "")).toBe(false);
  expect(shouldMarkLatest({ ...asset, state: "new" }, version, hash, "")).toBe(false);
});

it("counts activity in current and archived threads and rejects invalid status replies", () => {
  const shell = {
    threads: [
      { status: "running" },
      { status: "idle", activeRunId: "run" },
      { status: "complete" },
    ],
    archivedThreads: [{ activityRunStatus: "waiting" }],
  };
  const builds = { ok: true, jobs: [{ status: "running" }, { status: "complete" }] };
  expect(countGlimmerActiveWork(shell, builds)).toEqual({ activeTasks: 3, activeBuilds: 1 });
  expect(isGlimmerScriptError(countGlimmerActiveWork(shell, { ok: false, jobs: [] }))).toBe(true);
});

it("prunes distinct numeric versions per product and platform, keeping related variants together", () => {
  const files = [
    "Glimmer-Android-v3.1.9.apk",
    "Glimmer-Android-v3.1.10.apk",
    "Glimmer-Android-v3.1.10.apk.idsig",
    "Glimmer-Android-v3.1.11.apk",
    "Glimmer-macOS-v3.1.8-arm64.dmg",
    "Other-v1.0.0.apk",
    "Glimmer-Android-v1.0.0.1.apk",
    "Glimmer-Android-v1.0.0.txt",
  ];
  expect(expiredGlimmerInstallers(files, 2)).toEqual(["Glimmer-Android-v3.1.9.apk"]);
  expect(expiredGlimmerInstallers(files, 1)).toEqual([
    "Glimmer-Android-v3.1.10.apk",
    "Glimmer-Android-v3.1.10.apk.idsig",
    "Glimmer-Android-v3.1.9.apk",
  ]);
});

it.effect("preserves both git status columns and rejects untracked files", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const file = "GLIMMER_CHANGELOG.md";
    yield* runTool("git", ["init", "-q"], { cwd });
    yield* fs.writeFileString(path.join(cwd, file), "first");
    yield* runTool("git", ["add", file], { cwd });
    yield* runTool(
      "git",
      [
        "-c",
        "user.name=CI",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "base",
      ],
      { cwd },
    );
    yield* fs.writeFileString(path.join(cwd, file), "changed");
    expect(yield* releaseDirtyFiles(cwd, [file])).toEqual([` M ${file}`]);
    yield* fs.writeFileString(path.join(cwd, "unknown.txt"), "untracked");
    expect(yield* Effect.isFailure(releaseDirtyFiles(cwd, [file]))).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
