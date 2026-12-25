// @effect-diagnostics nodeBuiltinImport:off -- Mount and canonical directory checks need filesystem metadata.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ServerSettingsService } from "../serverSettings.ts";
import { isProtectedSystemPath } from "../storageTidyFs.ts";

const DEFAULT_FILE_TRANSFER_MAX_BYTES = 4 * 1024 ** 3;

interface SettingsDiskCache {
  readonly mtimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly heavyDataDir: string | null;
  readonly fileTransferMaxBytes: number | null;
}

const settingsFileCache = new Map<string, SettingsDiskCache>();

async function readSettingsFromDisk(stateDir: string): Promise<{
  readonly heavyDataDir: string | null;
  readonly fileTransferMaxBytes: number | null;
}> {
  const settingsPath = NodePath.join(stateDir, "settings.json");
  try {
    const st = await NodeFSP.lstat(settingsPath);
    if (!st.isFile() || st.isSymbolicLink()) {
      settingsFileCache.delete(settingsPath);
      return { heavyDataDir: null, fileTransferMaxBytes: null };
    }
    const cached = settingsFileCache.get(settingsPath);
    if (
      cached &&
      cached.mtimeMs === st.mtimeMs &&
      cached.size === st.size &&
      cached.ino === st.ino
    ) {
      return {
        heavyDataDir: cached.heavyDataDir,
        fileTransferMaxBytes: cached.fileTransferMaxBytes,
      };
    }
    const raw = await NodeFSP.readFile(settingsPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      settingsFileCache.delete(settingsPath);
      return { heavyDataDir: null, fileTransferMaxBytes: null };
    }
    const record = parsed as Record<string, unknown>;
    const heavyDataDir =
      typeof record.heavyDataDir === "string" && record.heavyDataDir.trim().length > 0
        ? record.heavyDataDir.trim()
        : null;
    const rawMax = record.fileTransferMaxBytes;
    const fileTransferMaxBytes =
      typeof rawMax === "number" && Number.isSafeInteger(rawMax) && rawMax > 0 ? rawMax : null;
    settingsFileCache.set(settingsPath, {
      mtimeMs: st.mtimeMs,
      size: st.size,
      ino: st.ino,
      heavyDataDir,
      fileTransferMaxBytes,
    });
    return { heavyDataDir, fileTransferMaxBytes };
  } catch {
    settingsFileCache.delete(settingsPath);
    return { heavyDataDir: null, fileTransferMaxBytes: null };
  }
}

export async function resolveHeavyDataDir(stateDir: string, setting?: string | null) {
  const configuredPath = process.env.STARDUST_HEAVY_DATA_DIR?.trim() || setting?.trim() || null;
  if (!configuredPath)
    return { configuredPath, activePath: stateDir, mounted: false, warning: null };
  const fallback = {
    configuredPath,
    activePath: stateDir,
    mounted: false,
    warning: "大容量目录不可用，已使用本地数据目录。",
  };
  if (!NodePath.isAbsolute(configuredPath) || isProtectedSystemPath(configuredPath))
    return fallback;
  const target = NodePath.resolve(configuredPath);
  try {
    if (target.startsWith("/Volumes/")) {
      const mount = target.split("/").slice(0, 3).join("/");
      if ((await NodeFSP.stat(mount)).dev === (await NodeFSP.stat("/Volumes")).dev) return fallback;
    }
    await NodeFSP.mkdir(target, { recursive: true, mode: 0o700 });
    const activePath = await NodeFSP.realpath(target);
    if (isProtectedSystemPath(activePath) || !(await NodeFSP.lstat(target)).isDirectory()) {
      return fallback;
    }
    await NodeFSP.access(target, NodeFSP.constants.W_OK | NodeFSP.constants.X_OK);
    return { configuredPath, activePath, mounted: true, warning: null };
  } catch {
    return fallback;
  }
}

const readHeavySettings = Effect.fn("HeavyDataDir.readSettings")(function* (stateDir: string) {
  const service = yield* Effect.serviceOption(ServerSettingsService);
  if (Option.isSome(service)) {
    const settings = yield* service.value.getSettings.pipe(Effect.orDie);
    return {
      heavyDataDir: settings.heavyDataDir ?? null,
      fileTransferMaxBytes: settings.fileTransferMaxBytes ?? DEFAULT_FILE_TRANSFER_MAX_BYTES,
    };
  }
  const disk = yield* Effect.promise(() => readSettingsFromDisk(stateDir));
  return {
    heavyDataDir: disk.heavyDataDir,
    fileTransferMaxBytes: disk.fileTransferMaxBytes ?? DEFAULT_FILE_TRANSFER_MAX_BYTES,
  };
});

export const readFileTransferMaxBytes = Effect.fn("HeavyDataDir.readFileTransferMaxBytes")(
  function* (stateDir: string) {
    const { fileTransferMaxBytes } = yield* readHeavySettings(stateDir);
    return fileTransferMaxBytes;
  },
);

export const heavyStorage = Effect.fn("HeavyDataDir.resolve")(function* (stateDir: string) {
  const { heavyDataDir, fileTransferMaxBytes } = yield* readHeavySettings(stateDir);
  const location = yield* Effect.promise(() => resolveHeavyDataDir(stateDir, heavyDataDir));
  if (location.warning)
    yield* Effect.logWarning(location.warning, { path: location.configuredPath });
  return { location, maxBytes: fileTransferMaxBytes };
});
