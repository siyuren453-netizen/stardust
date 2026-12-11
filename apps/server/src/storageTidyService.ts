// @effect-diagnostics nodeBuiltinImport:off - host paths, statfs and a fixed `open` for the rescue folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  StorageTidyError,
  type StorageTidyActionInput,
  type StorageTidyState,
  type StorageTidyVolume,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";

import * as ServerConfig from "./config.ts";
import * as ServerSettings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import { cleanupRoots, cleanupStagingDir, scanCleanup } from "./storageMole.ts";
import { previewWithMole } from "./storageMoleList.ts";
import { createStorageTidyEngine } from "./storageTidy.ts";
import {
  createRunTar,
  guardCode,
  isInside,
  isProtectedSystemPath,
  normalizePathForCompare,
  runGit,
} from "./storageTidyFs.ts";
import { managedWorktreesDirectories } from "./worktreesDirectory.ts";

export class StorageTidy extends Context.Service<
  StorageTidy,
  {
    readonly state: Effect.Effect<StorageTidyState, StorageTidyError>;
    readonly act: (
      input: StorageTidyActionInput,
    ) => Effect.Effect<StorageTidyState, StorageTidyError>;
  }
>()("t3/storageTidyService/StorageTidy") {}

const WINDOWS_DRIVE_LETTERS = Array.from({ length: 26 }, (_, index) =>
  String.fromCharCode(65 + index),
);
const WINDOWS_STATFS_TIMEOUT_MS = 600;

type StatfsResult = {
  readonly blocks: number;
  readonly bsize: number;
  readonly bavail: number;
};
type StatfsFn = (targetPath: string) => Promise<StatfsResult>;

async function statfsWithTimeout(
  drivePath: string,
  timeoutMs: number,
  statfsFn: StatfsFn,
): Promise<StatfsResult | null> {
  const result = await Effect.runPromise(
    Effect.promise(() => statfsFn(drivePath).catch(() => null)).pipe(
      Effect.timeoutOption(timeoutMs),
    ),
  );
  return Option.getOrNull(result);
}

async function listWindowsVolumes(
  env?: NodeJS.ProcessEnv,
  options?: {
    readonly timeoutMs?: number | undefined;
    readonly statfs?: StatfsFn | undefined;
  },
): Promise<StorageTidyVolume[]> {
  const systemLetter = (env?.SystemDrive ?? "C:").trim().slice(0, 1).toUpperCase() || "C";
  const timeoutMs = options?.timeoutMs ?? WINDOWS_STATFS_TIMEOUT_MS;
  const statfsFn = options?.statfs ?? ((targetPath: string) => NodeFSP.statfs(targetPath));
  const probed = await Promise.all(
    WINDOWS_DRIVE_LETTERS.map(async (letter): Promise<StorageTidyVolume | null> => {
      const drivePath = `${letter}:\\`;
      const fs = await statfsWithTimeout(drivePath, timeoutMs, statfsFn);
      if (!fs) return null;
      const totalBytes = fs.blocks * fs.bsize;
      const freeBytes = fs.bavail * fs.bsize;
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
      const internal = letter === systemLetter;
      return {
        id: `win-drive-${letter}`,
        name: internal ? `Local Disk (${letter}:)` : `Drive (${letter}:)`,
        path: drivePath,
        totalBytes,
        freeBytes: Math.max(0, freeBytes),
        internal,
      };
    }),
  );
  return probed
    .filter((row): row is StorageTidyVolume => row !== null)
    .toSorted(
      (left, right) =>
        Number(right.internal) - Number(left.internal) || left.path.localeCompare(right.path),
    );
}

/** Internal disk plus mounted external disks, from statfs; no helper program is needed. */
export async function listTidyVolumes(
  platform: NodeJS.Platform = "darwin",
  env?: NodeJS.ProcessEnv,
  options?: {
    readonly timeoutMs?: number | undefined;
    readonly statfs?: StatfsFn | undefined;
  },
): Promise<StorageTidyVolume[]> {
  if (platform === "win32") {
    return listWindowsVolumes(env, options);
  }
  const rows: StorageTidyVolume[] = [];
  const seen = new Set<number>();
  const add = async (path: string, name: string, internal: boolean) => {
    try {
      const [st, fs] = await Promise.all([NodeFSP.stat(path), NodeFSP.statfs(path)]);
      if (seen.has(st.dev)) return;
      seen.add(st.dev);
      rows.push({
        id: String(st.dev),
        name,
        path,
        totalBytes: fs.blocks * fs.bsize,
        freeBytes: fs.bavail * fs.bsize,
        internal,
      });
    } catch {
      /* Offline or unreadable. */
    }
  };
  if (platform === "linux") {
    await add("/", "System disk", true);
    return rows;
  }
  let internalName = "Macintosh HD";
  const names = await NodeFSP.readdir("/Volumes").catch(() => [] as string[]);
  for (const name of names) {
    const link = await NodeFSP.lstat(NodePath.join("/Volumes", name)).catch(() => null);
    if (
      link?.isSymbolicLink() &&
      (await NodeFSP.realpath(NodePath.join("/Volumes", name)).catch(() => "")) === "/"
    )
      internalName = name;
  }
  await add("/", internalName, true);
  for (const name of names.toSorted().slice(0, 12)) {
    const path = NodePath.join("/Volumes", name);
    const link = await NodeFSP.lstat(path).catch(() => null);
    if (link?.isDirectory() && !link.isSymbolicLink()) await add(path, name, false);
  }
  // Recovery and other volumes of the internal APFS container report the container's own numbers.
  const internal = rows[0];
  return rows.filter(
    (row, index) =>
      index === 0 ||
      !(internal && row.totalBytes === internal.totalBytes && row.freeBytes === internal.freeBytes),
  );
}

function overlapsProtectedPath(candidate: string, protectedPaths: ReadonlyArray<string>): boolean {
  const normalizedCandidate = normalizePathForCompare(candidate);
  return protectedPaths.some((protectedPath) => {
    const normalizedProtected = normalizePathForCompare(protectedPath);
    return (
      normalizedCandidate === normalizedProtected ||
      isInside(candidate, protectedPath) ||
      isInside(protectedPath, candidate)
    );
  });
}

/** Safe, rebuildable Windows developer/AI caches only; never touches live T3 or Stardust data. */
export async function listWindowsDevCaches(
  home: string,
  env: NodeJS.ProcessEnv,
  protectedDirs: ReadonlyArray<string>,
): Promise<Array<{ path: string; name: string }>> {
  const path = NodePath.isAbsolute(home) ? NodePath : NodePath.win32;
  const localAppData = env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
  const candidates = [
    { name: "npm cache", path: path.join(localAppData, "npm-cache") },
    { name: "npm _cacache", path: path.join(home, ".npm", "_cacache") },
    { name: "pnpm store", path: path.join(localAppData, "pnpm", "store") },
    { name: "pip cache", path: path.join(localAppData, "pip", "cache") },
    { name: "uv cache", path: path.join(localAppData, "uv", "cache") },
    { name: "Yarn cache", path: path.join(localAppData, "Yarn", "Cache") },
  ] as const;

  const seen = new Set<string>();
  const resolved: Array<{ path: string; name: string }> = [];
  for (const candidate of candidates) {
    const stat = await NodeFSP.lstat(candidate.path).catch(() => null);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    const real = await NodeFSP.realpath(candidate.path).catch(() => "");
    if (real === "") continue;
    const key = normalizePathForCompare(real);
    if (seen.has(key) || overlapsProtectedPath(real, protectedDirs)) continue;
    seen.add(key);
    resolved.push({ name: candidate.name, path: real });
  }
  return resolved;
}

function resolveProtectedDataDirs(input: {
  readonly stateDir: string;
  readonly baseDir: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
}): {
  readonly protectedDataDirs: ReadonlyArray<string>;
  readonly protectedWorktreeExclusions: ReadonlyArray<string>;
} {
  const dedupe = (paths: ReadonlyArray<string>) => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const candidate of paths) {
      const trimmed = candidate.trim();
      if (trimmed === "") continue;
      const key = normalizePathForCompare(trimmed);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
    return result;
  };

  const normalizedHome = normalizePathForCompare(input.home);
  const normalizedStateDir = normalizePathForCompare(input.stateDir);
  const normalizedBaseDir = normalizePathForCompare(input.baseDir);
  const defaultOriginalUserdata = NodePath.join(input.home, ".t3", "userdata");

  const stardustHome = NodePath.join(input.home, ".stardust-custom");
  const stardustUserdata = NodePath.join(stardustHome, "userdata");
  const dataDirs = [input.stateDir, defaultOriginalUserdata, stardustHome, stardustUserdata];
  const worktreeExclusions = [
    input.stateDir,
    defaultOriginalUserdata,
    stardustHome,
    stardustUserdata,
  ];

  const rawT3Home = input.env.T3CODE_HOME?.trim();
  if (rawT3Home && rawT3Home.length > 0) {
    const resolvedT3Home = NodePath.resolve(rawT3Home);
    const normalizedT3Home = normalizePathForCompare(resolvedT3Home);
    const t3HomeUserdata = NodePath.join(resolvedT3Home, "userdata");
    dataDirs.push(t3HomeUserdata);
    worktreeExclusions.push(t3HomeUserdata);
    if (
      normalizedT3Home !== normalizedHome &&
      normalizedT3Home !== normalizedStateDir &&
      !isProtectedSystemPath(resolvedT3Home)
    ) {
      dataDirs.push(resolvedT3Home);
      if (normalizedT3Home !== normalizedBaseDir) {
        worktreeExclusions.push(resolvedT3Home);
      }
    }
  }

  return {
    protectedDataDirs: dedupe(dataDirs),
    protectedWorktreeExclusions: dedupe(worktreeExclusions),
  };
}

const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin" && platform !== "win32" && platform !== "linux") {
    const unavailable = Effect.fail(new StorageTidyError({ message: "unsupported-platform" }));
    return StorageTidy.of({
      state: unavailable,
      act: Effect.fn("StorageTidy.act")(() => unavailable),
    });
  }

  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const cleanup = yield* StorageCleanup.StorageCleanup;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const userId = yield* HostProcess.UserId;
  const path = yield* Path.Path;
  const scope = yield* Scope.Scope;
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  const isWin32 = platform === "win32";
  const { protectedDataDirs, protectedWorktreeExclusions } = resolveProtectedDataDirs({
    stateDir: config.stateDir,
    baseDir: config.baseDir,
    home,
    env,
  });
  const rawStagingDir = isWin32 ? (env.T3_CLEANUP_STAGING_DIR?.trim() ?? "") : cleanupStagingDir();
  const safeStagingDir =
    rawStagingDir !== "" &&
    overlapsProtectedPath(NodePath.resolve(rawStagingDir), protectedDataDirs)
      ? ""
      : rawStagingDir;

  const engine = createStorageTidyEngine({
    platform,
    roots: {
      home,
      applications: isWin32
        ? env.LOCALAPPDATA?.trim() || NodePath.win32.join(home, "AppData", "Local")
        : platform === "linux"
          ? NodePath.join(home, ".local", "share", "applications")
          : "/Applications",
      tmp: isWin32 ? NodeOS.tmpdir() : "/tmp",
      stateDir: config.stateDir,
      rescueRoot: (isWin32 ? NodePath.win32 : NodePath).join(home, "Documents", "T3 Stardust 抢救"),
      codexSessions: NodePath.join(home, ".codex", "sessions"),
      claudeProjects: NodePath.join(home, ".claude", "projects"),
      t3Data: [config.dbPath, config.attachmentsDir, config.logsDir],
      protectedDataDirs,
      xdgDataHome: env.XDG_DATA_HOME,
      stagingDir: safeStagingDir,
    },
    now: Date.now,
    uid: isWin32 ? null : (userId ?? null),
    git: runGit,
    tar: createRunTar(platform, env),
    mole:
      platform !== "darwin"
        ? () => Promise.resolve({ status: "missing" as const })
        : async () => {
            const preview = await previewWithMole({ home });
            if (preview.status !== "found") return preview;
            return {
              ...preview,
              items: preview.items.filter(
                (entry) => !overlapsProtectedPath(entry.path, protectedDataDirs),
              ),
            };
          },
    devCaches: isWin32
      ? () => listWindowsDevCaches(home, env, protectedDataDirs)
      : async () =>
          (await scanCleanup(cleanupRoots(), [], undefined, 12_000)).entries
            .filter(
              (entry) =>
                entry.category === "developer-cache" &&
                entry.rebuildable &&
                !entry.locked &&
                entry.canRelease &&
                !overlapsProtectedPath(entry.path, protectedDataDirs),
            )
            .map((entry) => ({ path: entry.path, name: entry.name })),
    volumes: () => listTidyVolumes(platform, env),
    worktreeDirs: () =>
      runPromise(
        settings.getSettings.pipe(
          Effect.map((current) =>
            managedWorktreesDirectories(current, config.worktreesDir, path, home).filter(
              (dir) => !overlapsProtectedPath(dir, protectedWorktreeExclusions),
            ),
          ),
          Effect.orElseSucceed(
            () =>
              [config.worktreesDir].filter(
                (dir) => !overlapsProtectedPath(dir, protectedWorktreeExclusions),
              ) as ReadonlyArray<string>,
          ),
        ),
      ),
    openPath: (target) =>
      new Promise<void>((resolve, reject) => {
        if (isWin32) {
          NodeChildProcess.execFile("explorer.exe", [target], { windowsHide: true }, (error) => {
            // explorer.exe routinely exits with status 1 even after opening the folder cleanly.
            const code = (error as { code?: unknown } | null)?.code;
            if (error && code !== 1) reject(error);
            else resolve();
          });
          return;
        }
        // Fixed program; the folder was recorded by this app inside its own rescue root.
        NodeChildProcess.execFile(
          platform === "linux" ? "xdg-open" : "/usr/bin/open",
          [target],
          { windowsHide: true },
          (error) => (error ? reject(error) : resolve()),
        );
      }),
  });

  const fail = (error: unknown) => new StorageTidyError({ message: guardCode(error) });
  const state = Effect.tryPromise({ try: () => engine.state(), catch: fail });
  const logged = (name: string, work: (signal: AbortSignal) => Promise<unknown>) =>
    Effect.tryPromise({ try: work, catch: fail }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`Storage tidy ${name} failed`, { error: error.message }),
      ),
    );

  const act = Effect.fn("StorageTidy.act")(function* (input: StorageTidyActionInput) {
    switch (input.action) {
      case "scan":
        yield* logged("scan", engine.scan).pipe(Effect.forkIn(scope, { startImmediately: true }));
        break;
      case "execute":
        yield* cleanup
          .withMaintenanceLock(logged("execute", () => engine.execute(input.itemIds, input.rescue)))
          .pipe(Effect.forkIn(scope));
        break;
      case "undo":
        yield* Effect.tryPromise({ try: () => engine.undo(input.operationId), catch: fail });
        break;
      case "settings": {
        const requestedBuildDir = input.buildDirectory?.trim();
        if (
          requestedBuildDir !== undefined &&
          requestedBuildDir !== "" &&
          overlapsProtectedPath(NodePath.resolve(requestedBuildDir), protectedDataDirs)
        ) {
          return yield* new StorageTidyError({ message: "build-directory-invalid" });
        }
        yield* Effect.tryPromise({
          try: () =>
            engine.saveSettings({
              ...(input.buildDirectory !== undefined
                ? { buildDirectory: input.buildDirectory }
                : {}),
              ...(input.keepNewest !== undefined ? { keepNewest: input.keepNewest } : {}),
              ...(input.rescueFirst !== undefined ? { rescueFirst: input.rescueFirst } : {}),
            }),
          catch: fail,
        });
        break;
      }
      case "open-archive":
        yield* Effect.tryPromise({ try: () => engine.openArchive(input.operationId), catch: fail });
        break;
    }
    return yield* state;
  });

  return StorageTidy.of({ state, act });
});
export const layer = Layer.effect(StorageTidy, make);
