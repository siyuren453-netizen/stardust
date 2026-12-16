// @effect-diagnostics nodeBuiltinImport:off -- File identity and directory probes require native filesystem APIs.
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { readImageDimensions, type ImageDimensions } from "@t3tools/shared/imageDimensions";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { openMediaFile, readMediaFileHeader } from "../assets/MediaFile.ts";
import {
  artifactKind,
  artifactReferenceIsFresh,
  dedupeCandidates,
  excludedArtifactPath,
  extractThreadArtifactHints,
  plausibleArtifactPath,
  resolveArtifactCandidatesFromHints,
  type ExtractedThreadArtifactHints,
} from "./collection.ts";
import { artifactRevision, readArtifactVerification } from "./verification.ts";
import { ArtifactScanError, type ArtifactScanOptions } from "./artifactProtocol.ts";

const MAX_THREAD_ARTIFACT_HINTS_CACHE = 256;
const MAX_ARTIFACT_PATH_RESOLUTION_CACHE = 4096;
const MAX_ARTIFACT_DIRECTORY_CACHE = 2048;
const MISSING_ARTIFACT_DIRECTORY_TTL_MS = 1_000;
const PAYLOAD_BATCH_BYTES = 512 * 1024;
const PAYLOAD_BATCH_ROWS = 128;

interface ArtifactRowVersion {
  readonly row_id: number;
  readonly source: "message" | "item";
  readonly updated_at: string;
  readonly created_at: string | null;
  readonly bytes: number;
}

interface CachedArtifactRow {
  readonly version: ArtifactRowVersion;
  readonly hints: ExtractedThreadArtifactHints | null;
}

function mergeRowHints(rows: Iterable<CachedArtifactRow>): ExtractedThreadArtifactHints {
  const candidates = new Map<string, ExtractedThreadArtifactHints["candidates"][number]>();
  const directories = new Map<string, ExtractedThreadArtifactHints["commandDirectories"][number]>();
  let cwds: ExtractedThreadArtifactHints["cwds"] = [];
  for (const { hints } of rows) {
    if (hints === null) continue;
    cwds = hints.cwds;
    for (const candidate of hints.candidates) {
      const key = JSON.stringify([candidate.reference, candidate.source, candidate.name]);
      const previous = candidates.get(key);
      if (previous === undefined || candidate.createdAt < previous.createdAt) {
        candidates.set(key, candidate);
      }
    }
    for (const entry of hints.commandDirectories) directories.set(entry.directory, entry);
  }
  return {
    candidates: [...candidates.values()],
    cwds,
    commandDirectories: [...directories.values()],
  };
}

const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeThreadIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

export const makeScanner = Effect.fn("ArtifactWall.makeScanner")(function* (
  config: ArtifactScanOptions,
) {
  const sql = yield* SqlClient.SqlClient;
  const extraRoots = config.extraRoots;
  const imageDimensions = new Map<string, ImageDimensions>();
  // Cache only lightweight extracted path references per thread, never raw message/tool payloads.
  const threadHintsCache = new Map<
    string,
    {
      readonly cwd: string;
      readonly rows: ReadonlyMap<string, CachedArtifactRow>;
      readonly hints: ExtractedThreadArtifactHints;
    }
  >();
  const artifactPathResolutionCache = new Map<string, string>();
  const missingDirectoryCache = new Map<string, number>();
  const list = Effect.fn("ArtifactWall.scan")(function* (
    threadId: string,
    scope: "thread" | "project",
  ) {
    const homeDir = NodeOS.homedir();
    const { threads, hintsList } = yield* NodeSqliteClient.readOnly(
      Effect.gen(function* () {
        const threads = yield* sql<{ thread_id: string; cwd: string; created_at: string }>`
          SELECT t.thread_id, t.created_at, COALESCE(json_extract(t.payload_json, '$.worktreePath'), p.workspace_root) AS cwd
          FROM orchestration_v2_projection_threads t JOIN projection_projects p ON p.project_id=t.project_id
          WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND
            ((${scope}='thread' AND t.thread_id=${threadId}) OR
             (${scope}='project' AND t.archived_at IS NULL AND t.project_id=(
               SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id=${threadId} AND deleted_at IS NULL)))`;
        const hintsList: ExtractedThreadArtifactHints[] = [];
        if (threads.length === 0) return { threads, hintsList };
        const threadIdsJson = yield* encodeThreadIds(threads.map((thread) => thread.thread_id));
        const allVersions = yield* sql<ArtifactRowVersion & { readonly thread_id: string }>`
          WITH selected_threads AS (SELECT value FROM json_each(${threadIdsJson}))
          SELECT thread_id, rowid AS row_id, 'message' AS source, updated_at, created_at, octet_length(payload_json) AS bytes
            FROM orchestration_v2_projection_messages
            WHERE thread_id IN (SELECT value FROM selected_threads) AND role IN ('assistant','user')
          UNION ALL
          SELECT thread_id, rowid AS row_id, 'item' AS source, updated_at, NULL AS created_at, octet_length(payload_json) AS bytes
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (SELECT value FROM selected_threads)
              AND type IN ('file_change','command_execution','dynamic_tool','assistant_message','user_message')`;
        const versionsByThread = Map.groupBy(allVersions, (version) => version.thread_id);
        for (const thread of threads) {
          const versions = versionsByThread.get(thread.thread_id) ?? [];
          const cached = threadHintsCache.get(thread.thread_id);
          threadHintsCache.delete(thread.thread_id);
          if (versions.length === 0) continue;
          const cwd = thread.cwd ?? "";
          const previousRows = cached?.cwd === cwd ? cached.rows : undefined;
          const rows = new Map<string, CachedArtifactRow>();
          const changed: ArtifactRowVersion[] = [];
          for (const version of versions) {
            const key = `${version.source}:${version.row_id}`;
            const previous = previousRows?.get(key);
            if (
              previous?.version.updated_at === version.updated_at &&
              previous.version.created_at === version.created_at &&
              previous.version.bytes === version.bytes
            ) {
              rows.set(key, previous);
            } else {
              changed.push(version);
              rows.set(key, { version, hints: null });
            }
          }
          for (let offset = 0; offset < changed.length;) {
            const source = changed[offset]!.source;
            const ids: number[] = [];
            let bytes = 0;
            // Read oversized individual outputs alone so they cannot accumulate in one reply.
            while (ids.length < PAYLOAD_BATCH_ROWS && offset < changed.length) {
              const version = changed[offset]!;
              if (
                version.source !== source ||
                (ids.length > 0 && bytes + version.bytes > PAYLOAD_BATCH_BYTES)
              )
                break;
              ids.push(version.row_id);
              bytes += version.bytes;
              offset++;
            }
            const table =
              source === "message"
                ? sql("orchestration_v2_projection_messages")
                : sql("orchestration_v2_projection_turn_items");
            const payloads = yield* sql<{
              readonly row_id: number;
              readonly started_at: string | null;
              readonly payload_json: string | null;
            }>`
              SELECT rowid AS row_id,
                CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.startedAt') END AS started_at,
                CASE WHEN typeof(payload_json) = 'text' AND json_valid(payload_json)
                          AND json_type(payload_json) = 'object' THEN json_object(
                  'type', payload_json -> '$.type',
                  'role', payload_json -> '$.role',
                  'toolName', payload_json -> '$.toolName',
                  'fileName', payload_json -> '$.fileName',
                  'text', payload_json -> '$.text',
                  'input', payload_json -> '$.input',
                  'output', payload_json -> '$.output',
                  'changes', json(CASE WHEN json_type(payload_json, '$.changes') = 'array' THEN (
                    SELECT json_group_array(json_object('path', value -> '$.path'))
                    FROM json_each(payload_json, '$.changes') WHERE type = 'object'
                  ) END),
                  'attachments', json(CASE WHEN json_type(payload_json, '$.attachments') = 'array' THEN (
                    SELECT json_group_array(json_object(
                      'id', value -> '$.id', 'name', value -> '$.name',
                      'type', value -> '$.type', 'mimeType', value -> '$.mimeType'
                    ))
                    FROM json_each(payload_json, '$.attachments') WHERE type = 'object'
                  ) END)
                ) END AS payload_json
              FROM ${table}
              WHERE rowid IN ${sql.in(ids)}`;
            for (const payloadRow of payloads) {
              const payload = decodePayload(payloadRow.payload_json);
              if (
                Option.isNone(payload) ||
                typeof payload.value !== "object" ||
                payload.value === null ||
                Array.isArray(payload.value)
              )
                continue;
              const key = `${source}:${payloadRow.row_id}`;
              const { version } = rows.get(key)!;
              const hints = extractThreadArtifactHints(
                [
                  {
                    threadId: thread.thread_id,
                    cwd,
                    createdAt: version.created_at ?? payloadRow.started_at ?? version.updated_at,
                    payload: payload.value as Record<string, unknown>,
                  },
                ],
                config.attachmentsDir,
                homeDir,
              );
              rows.set(key, { version, hints });
            }
          }
          const hints =
            cached !== undefined && previousRows?.size === rows.size && changed.length === 0
              ? cached.hints
              : mergeRowHints(rows.values());
          while (threadHintsCache.size >= MAX_THREAD_ARTIFACT_HINTS_CACHE) {
            const oldestKey = threadHintsCache.keys().next().value;
            if (oldestKey === undefined) break;
            threadHintsCache.delete(oldestKey);
          }
          threadHintsCache.set(thread.thread_id, { cwd, rows, hints });
          hintsList.push(hints);
        }
        return { threads, hintsList };
      }).pipe(sql.withTransaction, Effect.withSpan("ArtifactWall.readThreadHints")),
    );
    const inspected = new Map<string, { canonical: string; stat: NodeFS.BigIntStats }>();
    const statsByCanonicalPath = new Map<string, Promise<NodeFS.BigIntStats>>();
    const directoryChecks = new Map<string, Promise<boolean>>();
    const directoryProbes = new Map<string, number>();
    const realDirectories = new Map<string, Promise<string | null>>();
    const directoryNames = new Map<
      string,
      Promise<{ exact: Set<string>; folded: Set<string> } | null>
    >();
    const resolutionTime = yield* Clock.currentTimeMillis;
    const namesFor = (directory: string) => {
      let pending = directoryNames.get(directory);
      if (!pending) {
        pending = readDirectoryNames(directory);
        directoryNames.set(directory, pending);
      }
      return pending;
    };
    const readDirectoryNames = async (directory: string) => {
      try {
        const exact = new Set<string>();
        const folded = new Set<string>();
        const entries = await NodeFSP.opendir(directory);
        for await (const entry of entries) {
          if (exact.size >= 4096) return null;
          exact.add(entry.name);
          folded.add(entry.name.normalize("NFC").toUpperCase());
        }
        return { exact, folded };
      } catch {
        return null;
      }
    };
    const directoryMayExist = (directory: string): Promise<boolean> => {
      if (!plausibleArtifactPath(directory)) return Promise.resolve(false);
      const expiresAt = missingDirectoryCache.get(directory);
      if (expiresAt !== undefined && expiresAt > resolutionTime) return Promise.resolve(false);
      if (expiresAt !== undefined) missingDirectoryCache.delete(directory);
      const pending = directoryChecks.get(directory);
      if (pending) return pending;
      const parent = NodePath.dirname(directory);
      if (directory === parent) return Promise.resolve(true);
      const request = directoryMayExist(parent).then(async (parentExists) => {
        if (!parentExists) return false;
        try {
          if ((await NodeFSP.stat(directory)).isDirectory()) return true;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "ENOTDIR") return true;
        }
        missingDirectoryCache.set(directory, resolutionTime + MISSING_ARTIFACT_DIRECTORY_TTL_MS);
        if (missingDirectoryCache.size > MAX_ARTIFACT_DIRECTORY_CACHE)
          missingDirectoryCache.delete(missingDirectoryCache.keys().next().value!);
        return false;
      });
      directoryChecks.set(directory, request);
      return request;
    };
    const candidates = yield* Effect.tryPromise({
      try: () =>
        resolveArtifactCandidatesFromHints(hintsList, {
          homeDir,
          isFile: async (path) => {
            if (
              !plausibleArtifactPath(path) ||
              !NodePath.isAbsolute(path) ||
              excludedArtifactPath(path, extraRoots)
            )
              return false;
            const directory = NodePath.dirname(path);
            const name = NodePath.basename(path);
            // Windows short names and alternate data streams need a direct lookup.
            const directLookup = /[~:]/.test(name);
            try {
              const cached = artifactPathResolutionCache.get(path);
              if (cached !== undefined) {
                let realDirectory = realDirectories.get(directory);
                if (!realDirectory) {
                  realDirectory = NodeFSP.realpath(directory).catch(() => null);
                  realDirectories.set(directory, realDirectory);
                }
                // Inode equality alone cannot detect a link retargeted to another hard link.
                if (
                  (await realDirectory) === NodePath.dirname(cached) &&
                  (await namesFor(directory))?.exact.has(name)
                ) {
                  const stat = await NodeFSP.lstat(path, { bigint: true });
                  if (stat.isFile() && stat.ino !== 0n) {
                    if (excludedArtifactPath(cached, extraRoots)) return false;
                    artifactPathResolutionCache.delete(path);
                    artifactPathResolutionCache.set(path, cached);
                    inspected.set(path, { canonical: cached, stat });
                    return true;
                  }
                }
                artifactPathResolutionCache.delete(path);
              }
              if (!(await directoryMayExist(directory))) return false;
              const probes = directoryProbes.get(directory) ?? 0;
              directoryProbes.set(directory, probes + 1);
              if (probes >= 4 && !directLookup) {
                const names = await namesFor(directory);
                if (names && !names.folded.has(name.normalize("NFC").toUpperCase())) return false;
              }
              const canonical = await NodeFSP.realpath(path);
              if (excludedArtifactPath(canonical, extraRoots)) return false;
              let statRequest = statsByCanonicalPath.get(canonical);
              if (statRequest === undefined) {
                statRequest = NodeFSP.stat(canonical, { bigint: true });
                statsByCanonicalPath.set(canonical, statRequest);
              }
              const canonicalStat = await statRequest;
              if (!canonicalStat.isFile() || canonicalStat.ino === 0n) return false;
              if (!directLookup && name === NodePath.basename(canonical)) {
                artifactPathResolutionCache.set(path, canonical);
                if (artifactPathResolutionCache.size > MAX_ARTIFACT_PATH_RESOLUTION_CACHE)
                  artifactPathResolutionCache.delete(
                    artifactPathResolutionCache.keys().next().value!,
                  );
              }
              inspected.set(path, { canonical, stat: canonicalStat });
              return true;
            } catch {
              return false;
            }
          },
        }),
      catch: (cause) => new ArtifactScanError({ cause }),
    }).pipe(Effect.withSpan("ArtifactWall.resolvePaths"));
    const threadCreatedAt = new Map(threads.map((thread) => [thread.thread_id, thread.created_at]));
    const existing = candidates.flatMap((candidate) => {
      const file = inspected.get(candidate.path);
      if (
        file === undefined ||
        !artifactReferenceIsFresh(
          candidate.source,
          Number(file.stat.mtimeMs),
          threadCreatedAt.get(candidate.threadId) ?? "",
        )
      )
        return [];
      return [{ candidate: { ...candidate, path: file.canonical }, stat: file.stat }];
    });
    const stats = new Map(existing.map((f) => [f.candidate.path, f.stat]));
    const unique = dedupeCandidates(existing.map((f) => f.candidate));
    return yield* Effect.forEach(
      unique,
      (candidate) =>
        Effect.gen(function* () {
          const stat = stats.get(candidate.path)!;
          const device = String(stat.dev);
          const inode = String(stat.ino);
          const extension = NodePath.extname(candidate.path).slice(1).toLowerCase();
          const kind = artifactKind(extension);
          const revision = artifactRevision(stat);
          let dimensions = imageDimensions.get(revision);
          if (kind === "image" && !dimensions) {
            const header = yield* Effect.scoped(
              openMediaFile(candidate.path, { device, inode }).pipe(
                Effect.flatMap((file) =>
                  file
                    ? readMediaFileHeader(candidate.path, file, 65536).pipe(
                        Effect.map(readImageDimensions),
                      )
                    : Effect.succeed(null),
                ),
                Effect.orElseSucceed(() => null),
              ),
            );
            if (header) {
              dimensions = header;
              imageDimensions.set(revision, header);
              if (imageDimensions.size > MAX_ARTIFACT_PATH_RESOLUTION_CACHE)
                imageDimensions.delete(imageDimensions.keys().next().value!);
            }
          }
          const verification = yield* Effect.tryPromise({
            try: () =>
              readArtifactVerification(
                config.baseDir,
                candidate.threadId,
                candidate.path,
                revision,
              ),
            catch: (cause) => new ArtifactScanError({ cause }),
          });
          return {
            device,
            inode,
            artifact: {
              ...candidate,
              extension,
              kind,
              sizeBytes: Number(stat.size),
              revision,
              modifiedAt: stat.mtime.toISOString(),
              verification,
              ...dimensions,
            },
          };
        }),
      { concurrency: 8 },
    ).pipe(Effect.withSpan("ArtifactWall.describeFiles"));
  });
  return list;
});
