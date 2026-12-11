// @effect-diagnostics nodeBuiltinImport:off - disposable temp fixtures for Windows storage tidy tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, expect } from "vite-plus/test";

import * as ServerConfig from "./config.ts";
import * as ServerSettings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as StorageManagement from "./storageManagement.ts";
import { createStorageTidyEngine } from "./storageTidy.ts";
import { isProtectedSystemPath, runGit, runTar, windowsTrashRoot } from "./storageTidyFs.ts";
import * as StorageTidy from "./storageTidyService.ts";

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

it.effect("enables StorageTidy on linux while keeping StorageManagement gated", () =>
  Effect.gen(function* () {
    const tidy = yield* StorageTidy.StorageTidy;
    const management = yield* StorageManagement.StorageManagement;
    const unavailable = { message: "unsupported-platform" };
    const state = yield* tidy.state;
    expect(state.phase).toBe("idle");
    expect(state.settings.keepNewest).toBeGreaterThanOrEqual(1);
    expect(yield* Effect.flip(management.inspect({}))).toMatchObject({
      ...unavailable,
      _tag: "StorageManagementError",
    });
    expect(yield* Effect.flip(management.manage({ action: "logs-plan" }))).toMatchObject({
      ...unavailable,
      _tag: "StorageManagementError",
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(StorageTidy.layer, StorageManagement.layer).pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-storage-platform-linux-" }),
            Layer.mock(ServerSettings.ServerSettingsService)({}),
            Layer.mock(StorageCleanup.StorageCleanup)({}),
            Layer.succeed(HostProcess.Platform, "linux"),
          ).pipe(Layer.provideMerge(NodeServices.layer)),
        ),
      ),
    ),
  ),
);

it.effect("rejects StorageTidy on unsupported platforms", () =>
  Effect.gen(function* () {
    const tidy = yield* StorageTidy.StorageTidy;
    const unavailable = { message: "unsupported-platform", _tag: "StorageTidyError" };
    expect(yield* Effect.flip(tidy.state)).toMatchObject(unavailable);
    expect(yield* Effect.flip(tidy.act({ action: "scan" }))).toMatchObject(unavailable);
  }).pipe(
    Effect.provide(
      StorageTidy.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-storage-platform-freebsd-" }),
            Layer.mock(ServerSettings.ServerSettingsService)({}),
            Layer.mock(StorageCleanup.StorageCleanup)({}),
            Layer.succeed(HostProcess.Platform, "freebsd"),
          ).pipe(Layer.provideMerge(NodeServices.layer)),
        ),
      ),
    ),
  ),
);

it.effect("enables StorageTidy on win32 while keeping StorageManagement gated", () =>
  Effect.gen(function* () {
    const tidy = yield* StorageTidy.StorageTidy;
    const management = yield* StorageManagement.StorageManagement;
    const state = yield* tidy.state;
    expect(state.phase).toBe("idle");
    expect(state.settings.keepNewest).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(state.volumes)).toBe(true);
    if (NodePath.sep === "\\") {
      expect(state.volumes.length).toBeGreaterThan(0);
      expect(state.volumes.some((volume) => volume.internal)).toBe(true);
    }
    expect(yield* Effect.flip(management.inspect({}))).toMatchObject({
      message: "unsupported-platform",
      _tag: "StorageManagementError",
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(StorageTidy.layer, StorageManagement.layer).pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-storage-platform-win-" }),
            Layer.mock(ServerSettings.ServerSettingsService)({}),
            Layer.mock(StorageCleanup.StorageCleanup)({}),
            Layer.succeed(HostProcess.Platform, "win32"),
          ).pipe(Layer.provideMerge(NodeServices.layer)),
        ),
      ),
    ),
  ),
);

it("blocks Windows and macOS protected system directories case-insensitively", () => {
  for (const forbidden of [
    "C:\\",
    "D:\\",
    "c:\\",
    "C:\\Windows",
    "c:\\windows\\System32",
    "C:\\Program Files",
    "c:\\program files\\Common Files",
    "C:\\Program Files (x86)",
    "C:\\ProgramData",
    "c:\\programdata\\Microsoft",
    "C:\\Users",
    "C:\\$Recycle.Bin",
    "/",
    "/System",
    "/Library",
    "/usr/local",
  ]) {
    expect(isProtectedSystemPath(forbidden), forbidden).toBe(true);
  }
  for (const allowed of [
    "D:\\my-builds",
    "C:\\dev\\stardust-builds",
    "C:\\Users\\tester\\builds",
    "/Users/tester/builds",
  ]) {
    expect(isProtectedSystemPath(allowed), allowed).toBe(false);
  }
});

it("lists mounted Windows volumes without spawning child processes and marks C: internal", async () => {
  if (NodePath.sep !== "\\") return;
  const volumes = await StorageTidy.listTidyVolumes("win32", { SystemDrive: "C:" });
  expect(volumes.length).toBeGreaterThan(0);
  const internal = volumes.find((v) => v.internal);
  expect(internal?.path).toBe("C:\\");
  expect(internal?.totalBytes).toBeGreaterThan(0);
  expect(internal?.freeBytes).toBeGreaterThanOrEqual(0);
});

it("discovers only rebuildable Windows dev caches and excludes protected data directories", async () => {
  const base = await makeTempDir("win-devcache-");
  const home = NodePath.join(base, "home");
  const localAppData = NodePath.join(home, "AppData", "Local");
  const npmCache = NodePath.join(localAppData, "npm-cache");
  const uvCache = NodePath.join(localAppData, "uv", "cache");
  const pipCache = NodePath.join(localAppData, "pip", "cache");
  await NodeFSP.mkdir(npmCache, { recursive: true });
  await NodeFSP.mkdir(uvCache, { recursive: true });
  await NodeFSP.mkdir(pipCache, { recursive: true });

  const found = await StorageTidy.listWindowsDevCaches(home, { LOCALAPPDATA: localAppData }, [
    pipCache,
  ]);
  const paths = found.map((entry) => entry.path);
  expect(paths).toContain(npmCache);
  expect(paths).toContain(uvCache);
  expect(paths).not.toContain(pipCache);
});

it("supports Windows managed trash staging, undo restore, and 7-day expiry purge", async () => {
  const base = await makeTempDir("win-tidy-engine-");
  const home = NodePath.join(base, "home");
  const stateDir = NodePath.join(base, "state");
  const builds = NodePath.join(base, "builds");
  const tmp = NodePath.join(base, "tmp");
  for (const dir of [home, stateDir, builds, tmp]) {
    await NodeFSP.mkdir(dir, { recursive: true });
  }

  let clock = DateTime.toEpochMillis(DateTime.nowUnsafe());
  const dayMs = 86_400_000;
  for (const [index, gen] of [1, 2, 3].entries()) {
    const file = NodePath.join(builds, `c${gen}-build`, "artifact.bin");
    await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
    await NodeFSP.writeFile(file, "x".repeat(4096));
    const ts = (clock - (30 - index * 5) * dayMs) / 1000;
    await NodeFSP.utimes(file, ts, ts);
    await NodeFSP.utimes(NodePath.dirname(file), ts, ts);
  }

  const engine = createStorageTidyEngine({
    platform: "win32",
    roots: {
      home,
      applications: NodePath.join(home, "AppData", "Local"),
      tmp,
      stateDir,
      rescueRoot: NodePath.join(home, "Documents", "T3 Stardust 抢救"),
      codexSessions: NodePath.join(home, ".codex", "sessions"),
      claudeProjects: NodePath.join(home, ".claude", "projects"),
      t3Data: [NodePath.join(stateDir, "statev2.sqlite")],
      stagingDir: "",
    },
    now: () => clock,
    uid: null,
    git: runGit,
    tar: runTar,
    mole: async () => ({ status: "missing" as const }),
    devCaches: async () => [],
    volumes: async () => [
      {
        id: "win-drive-C",
        name: "Local Disk (C:)",
        path: "C:\\",
        totalBytes: 500e9,
        freeBytes: 80e9,
        internal: true,
      },
    ],
    worktreeDirs: async () => [],
    openPath: async () => undefined,
  });

  await expect(engine.saveSettings({ buildDirectory: "C:\\Windows" })).rejects.toMatchObject({
    code: "build-directory-invalid",
  });
  await expect(engine.saveSettings({ buildDirectory: "C:\\" })).rejects.toMatchObject({
    code: "build-directory-invalid",
  });

  await engine.saveSettings({ buildDirectory: builds, keepNewest: 2, rescueFirst: false });
  await engine.scan();
  const scanned = await engine.state();
  const buildItem = scanned.scan?.items.find((item) => item.kind === "build-generation");
  expect(buildItem).toBeDefined();
  expect(buildItem?.disposal).toBe("trash");
  expect(buildItem?.bytes).toBeGreaterThan(0);

  await engine.execute([buildItem!.id], false);
  const afterExec = await engine.state();
  const op = afterExec.operation!;
  expect(op.phase).toBe("completed");
  expect(op.trashedBytes).toBeGreaterThan(0);
  expect(
    await NodeFSP.lstat(NodePath.join(builds, "c1-build")).then(
      () => true,
      () => false,
    ),
  ).toBe(false);

  const trashRoot = windowsTrashRoot(stateDir);
  expect(await NodeFSP.readdir(trashRoot)).toEqual([`T3 Stardust ${op.id}`]);

  // Undo moves the build folder back losslessly.
  await engine.undo(op.id);
  expect(
    await NodeFSP.lstat(NodePath.join(builds, "c1-build", "artifact.bin")).then(
      () => true,
      () => false,
    ),
  ).toBe(true);
  expect((await engine.state()).operation?.undone).toBe(true);
  expect(await NodeFSP.readdir(trashRoot)).toEqual([]);

  // Re-run and verify 7-day purge removes only this app's batch folder.
  await engine.scan();
  const secondItem = (await engine.state()).scan!.items.find((i) => i.kind === "build-generation")!;
  await engine.execute([secondItem.id], false);
  const secondOp = (await engine.state()).operation!;
  const bystander = NodePath.join(trashRoot, "keep-me.txt");
  await NodeFSP.writeFile(bystander, "preserve");
  clock += 8 * dayMs;
  await engine.purgeExpired();
  expect(await NodeFSP.readdir(trashRoot)).toEqual(["keep-me.txt"]);
  expect((await engine.state()).operation).toMatchObject({ id: secondOp.id, purged: true });
});

it("times out stalled Windows network drives without blocking healthy mounted volumes", async () => {
  const volumes = await StorageTidy.listTidyVolumes(
    "win32",
    { SystemDrive: "C:" },
    {
      timeoutMs: 40,
      statfs: async (drivePath) => {
        if (drivePath === "C:\\") {
          return {
            type: 0,
            bsize: 4096,
            blocks: 250_000,
            bfree: 100_000,
            bavail: 100_000,
            files: 0,
            ffree: 0,
          };
        }
        if (drivePath === "Z:\\") {
          return new Promise(() => undefined);
        }
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
    },
  );
  expect(volumes).toHaveLength(1);
  expect(volumes[0]).toMatchObject({
    id: "win-drive-C",
    path: "C:\\",
    internal: true,
    totalBytes: 250_000 * 4096,
    freeBytes: 100_000 * 4096,
  });
});

it.effect("dynamically protects ~/.t3/userdata and T3CODE_HOME from build directory cleanup", () =>
  Effect.gen(function* () {
    const base = yield* Effect.promise(() => makeTempDir("win-protected-home-"));
    const fakeHome = NodePath.join(base, "home");
    const fakeT3Home = NodePath.join(base, "other-t3-home");
    const originalUserdata = NodePath.join(fakeHome, ".t3", "userdata");
    yield* Effect.promise(() =>
      Promise.all([
        NodeFSP.mkdir(originalUserdata, { recursive: true }),
        NodeFSP.mkdir(NodePath.join(fakeT3Home, "userdata"), { recursive: true }),
      ]),
    );

    const layer = StorageTidy.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-storage-protected-" }),
          Layer.mock(ServerSettings.ServerSettingsService)({}),
          Layer.mock(StorageCleanup.StorageCleanup)({}),
          Layer.succeed(HostProcess.Platform, "win32"),
          Layer.succeed(HostProcess.HomeDirectory, fakeHome),
          Layer.succeed(HostProcess.Environment, { T3CODE_HOME: fakeT3Home }),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    );

    yield* Effect.gen(function* () {
      const tidy = yield* StorageTidy.StorageTidy;
      expect(
        yield* Effect.flip(tidy.act({ action: "settings", buildDirectory: originalUserdata })),
      ).toMatchObject({
        _tag: "StorageTidyError",
        message: "build-directory-invalid",
      });
      expect(
        yield* Effect.flip(tidy.act({ action: "settings", buildDirectory: fakeT3Home })),
      ).toMatchObject({
        _tag: "StorageTidyError",
        message: "build-directory-invalid",
      });
    }).pipe(Effect.provide(layer));
  }),
);
