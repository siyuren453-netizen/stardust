// @effect-diagnostics nodeBuiltinImport:off -- Workspace metadata uses bounded filesystem reads with symlink checks.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { isProtectedSystemPath } from "../storageTidyFs.ts";

import { setBounded, type WorkspaceBuildMetadata } from "./buildCommandTypes.ts";
import { SEMVER_RE } from "./buildCommandShell.ts";

const MAX_WORKSPACE_META_CACHE = 128;

const WORKSPACE_META_TTL_MS = 30_000;

export const WORKSPACE_META_TIMEOUT_MS = 150;

const MAX_METADATA_JSON_BYTES = 256 * 1024;

const MAX_BUILD_SCRIPT_ENTRIES = 32;

const MAX_BUILD_SCRIPT_CHARS = 1_024;

async function readSafeSmallJsonFile(filePath: string): Promise<Record<string, unknown> | null> {
  if (filePath.includes("\0") || isProtectedSystemPath(filePath)) return null;
  const lstat = await NodeFSP.lstat(filePath).catch(() => null);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > MAX_METADATA_JSON_BYTES) {
    return null;
  }
  const realPath = await NodeFSP.realpath(filePath).catch(() => "");
  if (!realPath || isProtectedSystemPath(realPath)) return null;
  let handle: NodeFSP.FileHandle | null = null;
  try {
    handle = await NodeFSP.open(
      realPath,
      NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
    );
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_METADATA_JSON_BYTES) return null;
    const raw = await handle.readFile("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    if (handle !== null) {
      await handle.close().catch(() => undefined);
    }
  }
}

export async function readWorkspaceBuildMetadataFromDisk(
  workspaceRoot: string,
): Promise<WorkspaceBuildMetadata | null> {
  const trimmedRoot = workspaceRoot.trim();
  if (
    trimmedRoot.length === 0 ||
    trimmedRoot.includes("\0") ||
    isProtectedSystemPath(trimmedRoot)
  ) {
    return null;
  }
  const [pkg, tauriConf] = await Promise.all([
    readSafeSmallJsonFile(NodePath.join(trimmedRoot, "package.json")),
    readSafeSmallJsonFile(NodePath.join(trimmedRoot, "src-tauri", "tauri.conf.json")),
  ]);
  if (pkg === null && tauriConf === null) return null;

  let packageVersion: string | undefined;
  if (typeof pkg?.version === "string") {
    const matched = pkg.version.trim().match(SEMVER_RE)?.[1];
    if (matched) packageVersion = matched;
  }

  let buildScripts: Record<string, string> | undefined;
  if (
    pkg &&
    typeof pkg.scripts === "object" &&
    pkg.scripts !== null &&
    !Array.isArray(pkg.scripts)
  ) {
    const scripts: Record<string, string> = {};
    let count = 0;
    for (const [key, value] of Object.entries(pkg.scripts as Record<string, unknown>)) {
      if (count >= MAX_BUILD_SCRIPT_ENTRIES) break;
      if (typeof value !== "string") continue;
      if (!/^build(?::[a-z0-9_-]+)?$/i.test(key)) continue;
      const body = value.trim();
      if (body.length === 0 || body.length > MAX_BUILD_SCRIPT_CHARS) continue;
      scripts[key.toLowerCase()] = body;
      count += 1;
    }
    if (count > 0) buildScripts = scripts;
  }

  let tauriVersion: string | undefined;
  if (typeof tauriConf?.version === "string") {
    const matched = tauriConf.version.trim().match(SEMVER_RE)?.[1];
    if (matched) tauriVersion = matched;
  } else if (
    tauriConf &&
    typeof tauriConf.package === "object" &&
    tauriConf.package !== null &&
    !Array.isArray(tauriConf.package) &&
    typeof (tauriConf.package as Record<string, unknown>).version === "string"
  ) {
    const raw = ((tauriConf.package as Record<string, unknown>).version as string).trim();
    const matched = raw.match(SEMVER_RE)?.[1];
    if (matched) tauriVersion = matched;
  }

  if (!packageVersion && !tauriVersion && !buildScripts) return null;
  return {
    ...(packageVersion ? { packageVersion } : {}),
    ...(tauriVersion ? { tauriVersion } : {}),
    ...(buildScripts ? { buildScripts } : {}),
  };
}

export function createWorkspaceBuildMetadataResolver() {
  const cache = new Map<
    string,
    { readonly expiresAtMs: number; readonly value: WorkspaceBuildMetadata | null }
  >();
  return Effect.fn("BuildCommandObserver.resolveWorkspaceMetadata")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<WorkspaceBuildMetadata | null> {
    const key = workspaceRoot.trim();
    if (key.length === 0) return null;
    const nowMs = yield* DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
    const cached = cache.get(key);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      return cached.value;
    }
    const fetched = yield* Effect.promise(() => readWorkspaceBuildMetadataFromDisk(key)).pipe(
      Effect.timeoutOption(Duration.millis(WORKSPACE_META_TIMEOUT_MS)),
      Effect.map(Option.getOrNull),
    );
    setBounded(
      cache,
      key,
      { expiresAtMs: nowMs + WORKSPACE_META_TTL_MS, value: fetched },
      MAX_WORKSPACE_META_CACHE,
    );
    return fetched;
  });
}
