// @effect-diagnostics nodeBuiltinImport:off - bounded host filesystem archive/restore operations behind fixed guards.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { ServerConfig } from "../config.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import {
  MoveSourceCleanupError,
  isInside,
  isProtectedSystemPath,
  movePathSafely,
  normalizePathForCompare,
} from "../storageTidyFs.ts";
import {
  MAX_CANDIDATES_PER_BUCKET,
  candidateIdForPath,
  defaultWriteManifestFile,
  discoverAllowedContainers,
  existsPath,
  inspectCandidateTree,
  isProtectedCoreBasename,
  matchAllowedRestoreTarget,
  readChildDirectoryNames,
  statRealDirectory,
  type SubagentArchiveSourceKind,
} from "./subagentArchiveFs.ts";

export const SUBAGENT_ARCHIVES_PATH = "/api/custom/subagent-archives";
export const SUBAGENT_ARCHIVE_ACTION_PATH = "/api/custom/subagent-archives/archive";
export const SUBAGENT_DELETE_ACTION_PATH = "/api/custom/subagent-archives/delete";
export const SUBAGENT_RESTORE_ACTION_PATH = "/api/custom/subagent-archives/restore";

const DAY_MS = 86_400_000;
const DEFAULT_STALE_AFTER_DAYS = 7;
const SCAN_CACHE_TTL_MS = 30_000;
const MAX_SCAN_CACHE_ENTRIES = 16;
const JSON_HEADERS = { "cache-control": "no-store" } as const;

interface SubagentArchiveCandidate {
  readonly id: string;
  readonly name: string;
  readonly sourceKind: SubagentArchiveSourceKind;
  readonly path: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly modifiedAt: string;
  readonly ageDays: number;
}

interface SubagentArchiveManifest {
  readonly id: string;
  readonly originalPath: string;
  readonly name: string;
  readonly sourceKind: SubagentArchiveSourceKind;
  readonly archivedAt: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly sha256Sample: string;
}

export interface SubagentArchiveEntry extends SubagentArchiveManifest {
  readonly originalExists: boolean;
}

export interface SubagentArchivesResponse {
  readonly scannedAt: string;
  readonly staleAfterDays: number;
  readonly candidates: ReadonlyArray<SubagentArchiveCandidate>;
  readonly archives: ReadonlyArray<SubagentArchiveEntry>;
}

const ArchiveRequestBody = Schema.Struct({
  candidateId: Schema.String.check(Schema.isPattern(/^cand-[a-f0-9]{24}$/)),
});

const RestoreRequestBody = Schema.Struct({
  archiveId: Schema.String.check(Schema.isPattern(/^arc-[a-z0-9-]+$/)),
});

const ArchiveManifestSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^arc-[a-z0-9-]+$/)),
  originalPath: Schema.String,
  name: Schema.String,
  sourceKind: Schema.Literals(["antigravity-brain", "scratch"]),
  archivedAt: Schema.String,
  fileCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  totalBytes: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  sha256Sample: Schema.String,
});

const decodeArchiveBody = Schema.decodeUnknownEffect(ArchiveRequestBody);
const decodeRestoreBody = Schema.decodeUnknownEffect(RestoreRequestBody);
const decodeManifest = Schema.decodeUnknownOption(ArchiveManifestSchema);

class SubagentArchiveRouteError {
  readonly _tag = "SubagentArchiveRouteError" as const;
  readonly status: number;
  readonly code: string;
  readonly message: string;
  constructor(status: number, code: string, message: string) {
    this.status = status;
    this.code = code;
    this.message = message;
  }
}

const restoreCleanupIncomplete = new SubagentArchiveRouteError(
  409,
  "restore_cleanup_incomplete",
  "Files have been restored to their original location, but part of the archive copy remains. You can use the restored files. If you want to remove the leftover copy, first check that your files are all there, then ask your Glimmer server administrator to clean up the archive.",
);

function jsonError(status: number, error: string, code: string) {
  return HttpServerResponse.jsonUnsafe({ error, code }, { status, headers: JSON_HEADERS });
}

async function listArchiveEntries(archiveRoot: string): Promise<SubagentArchiveEntry[]> {
  const archiveRootReal = await statRealDirectory(archiveRoot);
  if (!archiveRootReal) return [];
  const names = await readChildDirectoryNames(archiveRootReal, MAX_CANDIDATES_PER_BUCKET);
  const results: SubagentArchiveEntry[] = [];

  for (const name of names) {
    if (!/^arc-[a-z0-9-]+$/.test(name)) continue;
    const entryDir = NodePath.join(archiveRootReal, name);
    const entryReal = await statRealDirectory(entryDir);
    if (!entryReal || !isInside(entryReal, archiveRootReal)) continue;
    const manifestPath = NodePath.join(entryReal, "manifest.json");
    const payloadPath = NodePath.join(entryReal, "payload");
    const [manifestStat, payloadReal] = await Promise.all([
      NodeFSP.lstat(manifestPath).catch(() => null),
      statRealDirectory(payloadPath),
    ]);
    if (!manifestStat || manifestStat.isSymbolicLink() || !manifestStat.isFile() || !payloadReal) {
      continue;
    }
    const rawText = await NodeFSP.readFile(manifestPath, "utf8").catch(() => null);
    if (rawText === null) continue;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      continue;
    }
    const decoded = decodeManifest(parsedJson);
    if (Option.isNone(decoded) || decoded.value.id !== name) continue;
    const originalExists = await existsPath(decoded.value.originalPath);
    results.push({
      ...decoded.value,
      originalExists,
    });
  }

  return results.toSorted((left, right) => right.archivedAt.localeCompare(left.archivedAt));
}

async function scanSubagentArchives(input: {
  readonly scanRoots: ReadonlyArray<string>;
  readonly archiveRoot: string;
  readonly staleAfterDays?: number | undefined;
  readonly nowMs?: number | undefined;
}): Promise<SubagentArchivesResponse> {
  const staleAfterDays =
    typeof input.staleAfterDays === "number" && Number.isFinite(input.staleAfterDays)
      ? Math.max(0, Math.trunc(input.staleAfterDays))
      : DEFAULT_STALE_AFTER_DAYS;
  const nowMs = input.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const cutoffMs = nowMs - staleAfterDays * DAY_MS;
  const archiveRootReal = await statRealDirectory(input.archiveRoot);
  const buckets = await discoverAllowedContainers(input.scanRoots);
  const candidates: SubagentArchiveCandidate[] = [];
  const seenCandidateIds = new Set<string>();

  for (const bucket of buckets) {
    const names = await readChildDirectoryNames(
      bucket.containerRealPath,
      MAX_CANDIDATES_PER_BUCKET,
    );
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(8, names.length) }, async () => {
        while (cursor < names.length) {
          const name = names[cursor++]!;
          const targetPath = NodePath.join(bucket.containerRealPath, name);
          const inspected = await inspectCandidateTree({
            targetPath,
            allowedContainerReal: bucket.containerRealPath,
            archiveRootReal,
            computeSha256Sample: false,
            skipIfNewerThanMs: cutoffMs,
          });
          if (!inspected.ok || inspected.latestMtimeMs > cutoffMs) continue;
          const id = candidateIdForPath(inspected.realPath);
          if (seenCandidateIds.has(id)) continue;
          seenCandidateIds.add(id);
          candidates.push({
            id,
            name,
            sourceKind: bucket.sourceKind,
            path: inspected.realPath,
            fileCount: inspected.fileCount,
            totalBytes: inspected.totalBytes,
            modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(inspected.latestMtimeMs)),
            ageDays: Math.max(0, Math.floor((nowMs - inspected.latestMtimeMs) / DAY_MS)),
          });
        }
      }),
    );
  }

  candidates.sort(
    (left, right) => right.totalBytes - left.totalBytes || left.name.localeCompare(right.name),
  );
  const archives = await listArchiveEntries(input.archiveRoot);

  return {
    scannedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    staleAfterDays,
    candidates,
    archives,
  };
}

async function archiveSubagentCandidate(input: {
  readonly candidateId: string;
  readonly scanRoots: ReadonlyArray<string>;
  readonly archiveRoot: string;
  readonly staleAfterDays?: number | undefined;
  readonly nowMs?: number | undefined;
  readonly movePath?: ((source: string, destination: string) => Promise<void>) | undefined;
  readonly writeManifestFile?:
    | ((tempPath: string, finalPath: string, content: string) => Promise<void>)
    | undefined;
}): Promise<SubagentArchiveEntry> {
  const staleAfterDays =
    typeof input.staleAfterDays === "number" && Number.isFinite(input.staleAfterDays)
      ? Math.max(0, Math.trunc(input.staleAfterDays))
      : DEFAULT_STALE_AFTER_DAYS;
  const nowMs = input.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const cutoffMs = nowMs - staleAfterDays * DAY_MS;
  const movePath = input.movePath ?? movePathSafely;
  const writeManifestFile = input.writeManifestFile ?? defaultWriteManifestFile;

  const archiveRootParent = NodePath.resolve(input.archiveRoot);
  const existingArchiveRootStat = await NodeFSP.lstat(archiveRootParent).catch(() => null);
  if (existingArchiveRootStat?.isSymbolicLink()) {
    throw new SubagentArchiveRouteError(
      400,
      "invalid_archive_root",
      "Archive root cannot be a symlink.",
    );
  }
  await NodeFSP.mkdir(archiveRootParent, { recursive: true });
  const archiveRootReal = await statRealDirectory(archiveRootParent);
  if (!archiveRootReal) {
    throw new SubagentArchiveRouteError(
      500,
      "archive_root_unavailable",
      "Archive directory is unavailable.",
    );
  }

  const buckets = await discoverAllowedContainers(input.scanRoots);
  let matched:
    | {
        readonly targetPath: string;
        readonly name: string;
        readonly sourceKind: SubagentArchiveSourceKind;
        readonly containerRealPath: string;
      }
    | undefined;

  for (const bucket of buckets) {
    const names = await readChildDirectoryNames(
      bucket.containerRealPath,
      MAX_CANDIDATES_PER_BUCKET,
    );
    for (const name of names) {
      const targetPath = NodePath.join(bucket.containerRealPath, name);
      const st = await NodeFSP.lstat(targetPath).catch(() => null);
      if (!st) continue;
      // Match both direct target path and realpath so symlinked candidates produce an explicit security refusal.
      const realOrTarget = st.isSymbolicLink()
        ? NodePath.resolve(targetPath)
        : await NodeFSP.realpath(targetPath).catch(() => NodePath.resolve(targetPath));
      if (
        candidateIdForPath(realOrTarget) === input.candidateId ||
        candidateIdForPath(NodePath.resolve(targetPath)) === input.candidateId
      ) {
        matched = {
          targetPath,
          name,
          sourceKind: bucket.sourceKind,
          containerRealPath: bucket.containerRealPath,
        };
        break;
      }
    }
    if (matched) break;
  }

  if (!matched) {
    throw new SubagentArchiveRouteError(
      404,
      "candidate_not_found",
      "The requested subagent directory was not found.",
    );
  }

  const inspected = await inspectCandidateTree({
    targetPath: matched.targetPath,
    allowedContainerReal: matched.containerRealPath,
    archiveRootReal,
    computeSha256Sample: true,
    staleCutoffMs: cutoffMs,
  });
  if (!inspected.ok) {
    throw new SubagentArchiveRouteError(
      400,
      inspected.reason,
      `Refused to archive directory due to safety guard: ${inspected.reason}.`,
    );
  }
  if (inspected.latestMtimeMs > cutoffMs) {
    throw new SubagentArchiveRouteError(
      409,
      "candidate_not_stale",
      "This directory was modified too recently to archive safely.",
    );
  }

  const archiveId = `arc-${nowMs.toString(36)}-${NodeCrypto.randomBytes(3).toString("hex")}`;
  const archiveDir = NodePath.join(archiveRootReal, archiveId);
  const payloadDir = NodePath.join(archiveDir, "payload");
  const manifestPath = NodePath.join(archiveDir, "manifest.json");
  const manifestTempPath = `${manifestPath}.tmp`;

  await NodeFSP.mkdir(archiveDir, { recursive: false });
  let moved = false;
  try {
    await movePath(inspected.realPath, payloadDir);
    moved = true;
    const manifest: SubagentArchiveManifest = {
      id: archiveId,
      originalPath: inspected.realPath,
      name: matched.name,
      sourceKind: matched.sourceKind,
      archivedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
      fileCount: inspected.fileCount,
      totalBytes: inspected.totalBytes,
      sha256Sample: inspected.sha256Sample,
    };
    await writeManifestFile(manifestTempPath, manifestPath, JSON.stringify(manifest, null, 2));
    return {
      ...manifest,
      originalExists: false,
    };
  } catch (error) {
    await NodeFSP.rm(manifestTempPath, { force: true }).catch(() => undefined);
    if (moved) {
      let rollbackSucceeded = false;
      try {
        await movePath(payloadDir, inspected.realPath);
        const [restoredExists, payloadStillExists] = await Promise.all([
          existsPath(inspected.realPath),
          existsPath(payloadDir),
        ]);
        rollbackSucceeded = restoredExists && !payloadStillExists;
      } catch {
        rollbackSucceeded = false;
      }
      if (rollbackSucceeded) {
        await NodeFSP.rmdir(archiveDir).catch(() => undefined);
        if (error instanceof SubagentArchiveRouteError) throw error;
        throw new SubagentArchiveRouteError(
          500,
          "archive_failed",
          "Failed to write archive manifest; original directory was restored.",
        );
      }
      throw new SubagentArchiveRouteError(
        500,
        "archive_preserved_after_failure",
        `Failed to finalize archive and rollback did not complete. Your data was NOT deleted and remains preserved at: ${archiveDir}`,
      );
    }

    const sourceCleanupFailed = error instanceof MoveSourceCleanupError;
    const [payloadExists, sourceExists] = await Promise.all([
      existsPath(payloadDir),
      existsPath(inspected.realPath),
    ]);
    // Remove the new archive folder only when we can prove the original directory was untouched and no payload moved.
    if (!sourceCleanupFailed && !payloadExists && sourceExists) {
      await NodeFSP.rmdir(archiveDir).catch(() => undefined);
      if (error instanceof SubagentArchiveRouteError) throw error;
      throw new SubagentArchiveRouteError(
        500,
        "archive_failed",
        "Failed to move directory into archive; original directory is unchanged.",
      );
    }
    throw new SubagentArchiveRouteError(
      500,
      "archive_preserved_after_failure",
      `Failed to finish moving directory and source cleanup may be incomplete. Your archived copy was NOT deleted and remains preserved at: ${archiveDir}`,
    );
  }
}

async function readStoredArchive(input: {
  readonly archiveId: string;
  readonly archiveRoot: string;
}) {
  if (!/^arc-[a-z0-9-]+$/.test(input.archiveId)) {
    throw new SubagentArchiveRouteError(400, "invalid_archive_id", "Invalid archiveId.");
  }
  const archiveRootReal = await statRealDirectory(input.archiveRoot);
  if (!archiveRootReal) {
    throw new SubagentArchiveRouteError(404, "archive_not_found", "Archive not found.");
  }

  const archiveDir = NodePath.join(archiveRootReal, input.archiveId);
  const archiveDirReal = await statRealDirectory(archiveDir);
  if (!archiveDirReal || !isInside(archiveDirReal, archiveRootReal)) {
    throw new SubagentArchiveRouteError(404, "archive_not_found", "Archive not found.");
  }

  const manifestPath = NodePath.join(archiveDirReal, "manifest.json");
  const payloadPath = NodePath.join(archiveDirReal, "payload");
  const [manifestStat, payloadReal] = await Promise.all([
    NodeFSP.lstat(manifestPath).catch(() => null),
    statRealDirectory(payloadPath),
  ]);
  if (!manifestStat || manifestStat.isSymbolicLink() || !manifestStat.isFile() || !payloadReal) {
    throw new SubagentArchiveRouteError(
      400,
      "archive_corrupt",
      "Archive manifest or payload is missing.",
    );
  }

  const rawManifest = await NodeFSP.readFile(manifestPath, "utf8").catch(() => null);
  if (rawManifest === null) {
    throw new SubagentArchiveRouteError(400, "archive_corrupt", "Could not read archive manifest.");
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawManifest);
  } catch {
    throw new SubagentArchiveRouteError(
      400,
      "archive_corrupt",
      "Archive manifest is not valid JSON.",
    );
  }
  const decoded = decodeManifest(parsedJson);
  if (Option.isNone(decoded) || decoded.value.id !== input.archiveId) {
    throw new SubagentArchiveRouteError(
      400,
      "archive_corrupt",
      "Archive manifest schema is invalid.",
    );
  }
  if (
    NodePath.dirname(archiveDirReal) !== archiveRootReal ||
    NodePath.dirname(payloadReal) !== archiveDirReal ||
    NodePath.basename(payloadReal) !== "payload"
  ) {
    throw new SubagentArchiveRouteError(400, "archive_corrupt", "Archive paths are invalid.");
  }
  return {
    archiveRootReal,
    archiveDirReal,
    manifestPath,
    payloadReal,
    manifest: decoded.value,
  };
}

async function restoreSubagentArchive(input: {
  readonly archiveId: string;
  readonly scanRoots: ReadonlyArray<string>;
  readonly archiveRoot: string;
  readonly movePath?: ((source: string, destination: string) => Promise<void>) | undefined;
}): Promise<SubagentArchiveManifest> {
  const { archiveRootReal, archiveDirReal, manifestPath, payloadReal, manifest } =
    await readStoredArchive(input);

  if (
    !NodePath.isAbsolute(manifest.originalPath) ||
    normalizePathForCompare(NodePath.resolve(manifest.originalPath)) !==
      normalizePathForCompare(manifest.originalPath) ||
    isProtectedSystemPath(manifest.originalPath) ||
    isProtectedCoreBasename(NodePath.basename(manifest.originalPath)) ||
    normalizePathForCompare(manifest.originalPath) === normalizePathForCompare(archiveRootReal) ||
    isInside(manifest.originalPath, archiveRootReal) ||
    isInside(archiveRootReal, manifest.originalPath)
  ) {
    throw new SubagentArchiveRouteError(
      400,
      "invalid_restore_target",
      "Restore destination is not allowed.",
    );
  }

  // Require originalPath to land inside an allowed matching archive container, not anywhere in stateDir.
  let matchedRestore:
    | {
        readonly scanRootReal: string;
        readonly parentSegments: readonly string[];
        readonly expectedParent: string;
      }
    | undefined;
  for (const rawRoot of input.scanRoots) {
    const scanRootReal = await statRealDirectory(NodePath.resolve(rawRoot));
    if (!scanRootReal) continue;
    const match = matchAllowedRestoreTarget({
      originalPath: manifest.originalPath,
      sourceKind: manifest.sourceKind,
      scanRootReal,
    });
    if (match) {
      matchedRestore = { scanRootReal, ...match };
      break;
    }
  }
  if (!matchedRestore) {
    throw new SubagentArchiveRouteError(
      400,
      "invalid_restore_target",
      "Restore destination must be inside an allowed subagent archive directory.",
    );
  }

  // Zero-overwrite guarantee: refuse restore whenever anything already exists at originalPath.
  if (await existsPath(manifest.originalPath)) {
    if (manifest.fileCount > 0) {
      const target = await inspectCandidateTree({
        targetPath: manifest.originalPath,
        allowedContainerReal: matchedRestore.expectedParent,
        archiveRootReal,
        computeSha256Sample: true,
      });
      if (
        target.ok &&
        normalizePathForCompare(target.realPath) ===
          normalizePathForCompare(manifest.originalPath) &&
        target.fileCount === manifest.fileCount &&
        target.totalBytes === manifest.totalBytes &&
        target.sha256Sample === manifest.sha256Sample
      ) {
        throw restoreCleanupIncomplete;
      }
    }
    throw new SubagentArchiveRouteError(
      409,
      "target_exists",
      "Original path already exists; restore refused to avoid overwriting data.",
    );
  }

  // Re-verify payload contains no symlinks or protected core files before restoring.
  const payloadCheck = await inspectCandidateTree({
    targetPath: payloadReal,
    allowedContainerReal: archiveDirReal,
    archiveRootReal: null,
    computeSha256Sample: false,
  });
  if (!payloadCheck.ok) {
    throw new SubagentArchiveRouteError(
      400,
      payloadCheck.reason,
      `Archive payload failed safety check: ${payloadCheck.reason}.`,
    );
  }

  let cursor = matchedRestore.scanRootReal;
  for (const segment of matchedRestore.parentSegments) {
    cursor = NodePath.join(cursor, segment);
    const segmentStat = await NodeFSP.lstat(cursor).catch(() => null);
    if (!segmentStat) continue;
    if (segmentStat.isSymbolicLink()) {
      throw new SubagentArchiveRouteError(
        400,
        "symlink_detected",
        "Restore parent directory is a symlink.",
      );
    }
    if (!segmentStat.isDirectory()) {
      throw new SubagentArchiveRouteError(
        400,
        "invalid_restore_target",
        "Restore parent path is not a directory.",
      );
    }
  }

  const targetParent = NodePath.dirname(manifest.originalPath);
  await NodeFSP.mkdir(targetParent, { recursive: true });
  const targetParentReal = await statRealDirectory(targetParent);
  if (
    !targetParentReal ||
    normalizePathForCompare(targetParentReal) !==
      normalizePathForCompare(matchedRestore.expectedParent)
  ) {
    throw new SubagentArchiveRouteError(
      400,
      "invalid_restore_target",
      "Restore parent directory escaped allowed root.",
    );
  }

  const movePath = input.movePath ?? movePathSafely;
  try {
    await movePath(payloadReal, manifest.originalPath);
  } catch (error) {
    if (error instanceof MoveSourceCleanupError) throw restoreCleanupIncomplete;
    throw error;
  }
  await NodeFSP.rm(manifestPath, { force: true }).catch(() => undefined);
  await NodeFSP.rmdir(archiveDirReal).catch(() => undefined);

  return manifest;
}

export function createSubagentArchiveRouteLayer(options?: {
  readonly scanRoots?: ReadonlyArray<string> | undefined;
  readonly archiveRoot?: string | undefined;
  readonly staleAfterDays?: number | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly movePath?: ((source: string, destination: string) => Promise<void>) | undefined;
  readonly writeManifestFile?:
    | ((tempPath: string, finalPath: string, content: string) => Promise<void>)
    | undefined;
}) {
  const scanCache = new Map<
    string,
    { readonly expiresAtMs: number; readonly response: SubagentArchivesResponse }
  >();
  let scanCacheGeneration = 0;
  const invalidateScanCache = () => {
    scanCacheGeneration += 1;
    scanCache.clear();
  };

  const resolveRoots = Effect.gen(function* () {
    const configOption = yield* Effect.serviceOption(ServerConfig);
    const stateDir = Option.isSome(configOption) ? configOption.value.stateDir : null;
    const scanRoots =
      options?.scanRoots !== undefined ? options.scanRoots : stateDir !== null ? [stateDir] : [];
    const archiveRoot =
      options?.archiveRoot !== undefined
        ? options.archiveRoot
        : stateDir !== null
          ? NodePath.join(stateDir, "subagent-archives")
          : "";
    return { scanRoots, archiveRoot };
  });

  const getRoute = HttpRouter.add(
    "GET",
    SUBAGENT_ARCHIVES_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const { scanRoots, archiveRoot } = yield* resolveRoots;
      const nowMs = options?.nowMs ? options.nowMs() : yield* Clock.currentTimeMillis;
      const cacheKey = `${archiveRoot}\0${options?.staleAfterDays ?? DEFAULT_STALE_AFTER_DAYS}\0${scanRoots.join("\0")}`;
      const cached = scanCache.get(cacheKey);
      if (cached && nowMs < cached.expiresAtMs) {
        return HttpServerResponse.jsonUnsafe(cached.response, {
          status: 200,
          headers: JSON_HEADERS,
        });
      }
      const scanGeneration = scanCacheGeneration;
      const payload = yield* Effect.tryPromise({
        try: () =>
          scanSubagentArchives({
            scanRoots,
            archiveRoot,
            staleAfterDays: options?.staleAfterDays,
            nowMs,
          }),
        catch: (cause) =>
          cause instanceof SubagentArchiveRouteError
            ? cause
            : new SubagentArchiveRouteError(
                500,
                "scan_failed",
                "Failed to scan subagent archives.",
              ),
      });
      if (scanGeneration === scanCacheGeneration) {
        if (scanCache.size >= MAX_SCAN_CACHE_ENTRIES) {
          scanCache.clear();
        }
        scanCache.set(cacheKey, { expiresAtMs: nowMs + SCAN_CACHE_TTL_MS, response: payload });
      }
      return HttpServerResponse.jsonUnsafe(payload, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      Effect.catchTags({
        SubagentArchiveRouteError: (cause) =>
          Effect.succeed(jsonError(cause.status, cause.message, cause.code)),
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:read permission.", "forbidden"),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "Unexpected error while handling subagent archives.", "internal_error"),
      ),
    ),
  );

  const archiveMutation = Semaphore.makeUnsafe(1);
  const archiveRoute = HttpRouter.add(
    "POST",
    SUBAGENT_ARCHIVE_ACTION_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "Request body must be valid JSON.", "invalid_json");
      }
      const decoded = yield* decodeArchiveBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({ ok: false as const })),
      );
      if (!decoded.ok) {
        return jsonError(400, "Provide a valid candidateId.", "invalid_body");
      }
      const { scanRoots, archiveRoot } = yield* resolveRoots;
      if (archiveRoot === "") {
        return jsonError(500, "Archive directory is not configured.", "archive_root_unavailable");
      }
      const nowMs = options?.nowMs ? options.nowMs() : yield* Clock.currentTimeMillis;
      invalidateScanCache();
      const archive = yield* Effect.tryPromise({
        try: () =>
          archiveSubagentCandidate({
            candidateId: decoded.body.candidateId,
            scanRoots,
            archiveRoot,
            staleAfterDays: options?.staleAfterDays,
            nowMs,
            movePath: options?.movePath,
            writeManifestFile: options?.writeManifestFile,
          }).finally(invalidateScanCache),
        catch: (cause) =>
          cause instanceof SubagentArchiveRouteError
            ? cause
            : new SubagentArchiveRouteError(500, "archive_failed", "Failed to archive directory."),
      }).pipe(Effect.uninterruptible);
      return HttpServerResponse.jsonUnsafe({ archive }, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      archiveMutation.withPermits(1),
      Effect.catchTags({
        SubagentArchiveRouteError: (cause) =>
          Effect.succeed(jsonError(cause.status, cause.message, cause.code)),
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:operate permission.", "forbidden"),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "Unexpected error while handling subagent archives.", "internal_error"),
      ),
    ),
  );

  const restoreRoute = HttpRouter.add(
    "POST",
    SUBAGENT_RESTORE_ACTION_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "Request body must be valid JSON.", "invalid_json");
      }
      const decoded = yield* decodeRestoreBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({ ok: false as const })),
      );
      if (!decoded.ok) {
        return jsonError(400, "Provide a valid archiveId.", "invalid_body");
      }
      const { scanRoots, archiveRoot } = yield* resolveRoots;
      if (archiveRoot === "") {
        return jsonError(500, "Archive directory is not configured.", "archive_root_unavailable");
      }
      invalidateScanCache();
      const restored = yield* Effect.tryPromise({
        try: () =>
          restoreSubagentArchive({
            archiveId: decoded.body.archiveId,
            scanRoots,
            archiveRoot,
            movePath: options?.movePath,
          }).finally(invalidateScanCache),
        catch: (cause) =>
          cause instanceof SubagentArchiveRouteError
            ? cause
            : new SubagentArchiveRouteError(500, "restore_failed", "Failed to restore archive."),
      }).pipe(Effect.uninterruptible);
      return HttpServerResponse.jsonUnsafe({ restored }, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      archiveMutation.withPermits(1),
      Effect.catchTags({
        SubagentArchiveRouteError: (cause) =>
          Effect.succeed(jsonError(cause.status, cause.message, cause.code)),
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:operate permission.", "forbidden"),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "Unexpected error while handling subagent archives.", "internal_error"),
      ),
    ),
  );

  const deleteRoute = HttpRouter.add(
    "POST",
    SUBAGENT_DELETE_ACTION_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const raw = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      const decoded = yield* decodeRestoreBody(raw).pipe(Effect.option);
      if (Option.isNone(decoded))
        return jsonError(400, "Provide a valid archiveId.", "invalid_body");
      const { archiveRoot } = yield* resolveRoots;
      if (!archiveRoot)
        return jsonError(500, "Archive directory is not configured.", "archive_root_unavailable");
      const archiveId = decoded.value.archiveId;
      invalidateScanCache();
      const deletedManifest = yield* Effect.tryPromise({
        try: async () => {
          const { archiveDirReal, manifest } = await readStoredArchive({ archiveId, archiveRoot });
          await NodeFSP.rm(archiveDirReal, { recursive: true });
          return manifest;
        },
        catch: (cause) =>
          cause instanceof SubagentArchiveRouteError
            ? cause
            : new SubagentArchiveRouteError(500, "delete_failed", "Failed to delete archive."),
      }).pipe(Effect.ensuring(Effect.sync(invalidateScanCache)), Effect.uninterruptible);
      return HttpServerResponse.jsonUnsafe(
        {
          deleted: archiveId,
          archiveId,
          freedBytes: deletedManifest.totalBytes,
          deletedFiles: deletedManifest.fileCount,
        },
        { status: 200, headers: JSON_HEADERS },
      );
    }).pipe(
      archiveMutation.withPermits(1),
      Effect.catchTags({
        SubagentArchiveRouteError: (cause) =>
          Effect.succeed(jsonError(cause.status, cause.message, cause.code)),
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:operate permission.", "forbidden"),
          ),
      }),
    ),
  );

  return Layer.mergeAll(getRoute, archiveRoute, restoreRoute, deleteRoute);
}

export const layerSubagentArchiveRoute = createSubagentArchiveRouteLayer();
