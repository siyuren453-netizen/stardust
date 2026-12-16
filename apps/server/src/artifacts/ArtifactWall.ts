import * as Config from "effect/Config";
// @effect-diagnostics nodeBuiltinImport:off - bounded header reads and canonical inode identities.
import * as NodeCrypto from "node:crypto";
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { WallArtifact, WallArtifactVerification } from "@t3tools/contracts";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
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
import {
  artifactRevision,
  readArtifactVerification,
  writeArtifactCheck,
  type ArtifactCheckReceipt,
} from "./verification.ts";

export class ArtifactCheckRejected extends Schema.TaggedError<ArtifactCheckRejected>()(
  "ArtifactCheckRejected",
  {
    reason: Schema.Literals([
      "file_changed",
      "evidence_missing",
      "evidence_unfinished",
      "evidence_outdated",
    ]),
  },
) {
  override get message() {
    return `Artifact check rejected: ${this.reason}. Refresh the artifact list or read the original command record before retrying.`;
  }
}

export class ArtifactWallError extends Schema.TaggedError<ArtifactWallError>()(
  "ArtifactWallError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Unable to collect artifacts.";
  }
}
interface AllowedFile {
  artifact: WallArtifact;
  device: string;
  inode: string;
  expires: number;
}
const isArtifactCheckRejected = Schema.is(ArtifactCheckRejected);
const isArtifactWallError = Schema.is(ArtifactWallError);
export class ArtifactWall extends Context.Service<
  ArtifactWall,
  {
    readonly list: (
      threadId: string,
      scope: "thread" | "project",
    ) => Effect.Effect<readonly WallArtifact[], ArtifactWallError>;
    readonly recordCheck: (input: {
      readonly threadId: string;
      readonly path: string;
      readonly revision: string;
      readonly label: string;
      readonly evidenceItemId: string;
    }) => Effect.Effect<WallArtifactVerification, ArtifactWallError | ArtifactCheckRejected>;
    readonly open: (id: string) => Effect.Effect<
      {
        artifact: WallArtifact;
        file: NonNullable<Effect.Success<ReturnType<typeof openMediaFile>>>;
      } | null,
      ArtifactWallError,
      import("effect/Scope").Scope
    >;
  }
>()("t3/artifacts/ArtifactWall") {}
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

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const allowed = new Map<string, AllowedFile>();
  const keys = new Map<string, string>();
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
  const extraRoots = (yield* Config.String("T3CODE_ARTIFACT_EXCLUDE_DIRS").pipe(
    Config.withDefault(""),
  ))
    .split(NodePath.delimiter)
    .filter(Boolean)
    .map((p) => NodePath.resolve(p));
  const list = Effect.fn("ArtifactWall.list")(function* (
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
                  'changes', CASE WHEN json_type(payload_json, '$.changes') = 'array' THEN (
                    SELECT json_group_array(json_object('path', value -> '$.path'))
                    FROM json_each(payload_json, '$.changes') WHERE type = 'object'
                  ) END,
                  'attachments', CASE WHEN json_type(payload_json, '$.attachments') = 'array' THEN (
                    SELECT json_group_array(json_object(
                      'id', value -> '$.id', 'name', value -> '$.name',
                      'type', value -> '$.type', 'mimeType', value -> '$.mimeType'
                    ))
                    FROM json_each(payload_json, '$.attachments') WHERE type = 'object'
                  ) END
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
      catch: (cause) => new ArtifactWallError({ cause }),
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
    const now = yield* Clock.currentTimeMillis;
    for (const [id, entry] of allowed)
      if (entry.expires < now) {
        allowed.delete(id);
        keys.delete(entry.artifact.path);
      }
    const context = yield* Effect.context<never>();
    return yield* Effect.forEach(
      unique,
      (candidate) =>
        Effect.tryPromise({
          try: async () => {
            const stat = stats.get(candidate.path)!;
            const extension = NodePath.extname(candidate.path).slice(1).toLowerCase();
            const kind = artifactKind(extension);
            const revision = artifactRevision(stat);
            const previousId = keys.get(candidate.path);
            const previous = previousId === undefined ? undefined : allowed.get(previousId);
            // Re-stat every poll, but read a valid image header only once per full file revision.
            // The revision includes device/inode/size/mtime/ctime; file serving still validates its descriptor.
            const dimensions =
              kind === "image" &&
              previous?.artifact.revision === revision &&
              previous.artifact.width !== undefined &&
              previous.artifact.height !== undefined
                ? { width: previous.artifact.width, height: previous.artifact.height }
                : kind === "image"
                  ? await Effect.runPromiseWith(context)(
                      Effect.scoped(
                        openMediaFile(candidate.path, {
                          device: String(stat.dev),
                          inode: String(stat.ino),
                        }).pipe(
                          Effect.flatMap((file) =>
                            file
                              ? readMediaFileHeader(candidate.path, file, 65536).pipe(
                                  Effect.map(readImageDimensions),
                                )
                              : Effect.succeed(null),
                          ),
                          Effect.orElseSucceed(() => null),
                        ),
                      ),
                    )
                  : null;
            const id =
              previous?.artifact.revision === revision
                ? previousId!
                : NodeCrypto.randomBytes(32).toString("hex");
            if (previousId !== undefined && previousId !== id) allowed.delete(previousId);
            const artifact: WallArtifact = {
              ...candidate,
              id,
              extension,
              kind,
              sizeBytes: Number(stat.size),
              revision,
              modifiedAt: stat.mtime.toISOString(),
              verification: await readArtifactVerification(
                config.baseDir,
                candidate.threadId,
                candidate.path,
                revision,
              ),
              ...dimensions,
            };
            keys.set(candidate.path, id);
            allowed.set(id, {
              artifact,
              device: String(stat.dev),
              inode: String(stat.ino),
              expires: now + 15 * 60_000,
            });
            return artifact;
          },
          catch: (cause) => new ArtifactWallError({ cause }),
        }),
      { concurrency: 8 },
    ).pipe(Effect.withSpan("ArtifactWall.describeFiles"));
  });
  const open = Effect.fn("ArtifactWall.open")(function* (id: string) {
    const entry = allowed.get(id);
    if (!entry || entry.expires < (yield* Clock.currentTimeMillis)) return null;
    // Do not accept paths, even if they exist. Hold the validated descriptor through streaming.
    const file = yield* openMediaFile(entry.artifact.path, entry).pipe(
      Effect.orElseSucceed(() => null),
    );
    return file && artifactRevision(file.info) === entry.artifact.revision
      ? { artifact: entry.artifact, file }
      : null;
  });
  const recordCheck = Effect.fn("ArtifactWall.recordCheck")(function* (input: {
    readonly threadId: string;
    readonly path: string;
    readonly revision: string;
    readonly label: string;
    readonly evidenceItemId: string;
  }) {
    const artifact = (yield* list(input.threadId, "thread")).find(
      (entry) => entry.path === input.path,
    );
    if (!artifact || artifact.revision !== input.revision)
      return yield* new ArtifactCheckRejected({ reason: "file_changed" });
    const rows = yield* sql<{ payload_json: string; updated_at: string }>`
      SELECT payload_json, updated_at FROM orchestration_v2_projection_turn_items
      WHERE thread_id=${input.threadId} AND turn_item_id=${input.evidenceItemId}
        AND type='command_execution' LIMIT 1`;
    const row = rows[0];
    const decode = Schema.decodeUnknownOption(
      Schema.fromJsonString(
        Schema.Struct({
          type: Schema.Literal("command_execution"),
          status: Schema.String,
          exitCode: Schema.NullOr(Schema.Number),
          completedAt: Schema.NullOr(Schema.String),
        }),
      ),
    );
    const decoded = row === undefined ? Option.none() : decode(row.payload_json);
    if (Option.isNone(decoded))
      return yield* new ArtifactCheckRejected({ reason: "evidence_missing" });
    const evidence = decoded.value;
    if (
      !["completed", "failed"].includes(evidence.status) ||
      evidence.exitCode === null ||
      evidence.completedAt === null
    )
      return yield* new ArtifactCheckRejected({ reason: "evidence_unfinished" });
    const checkedAt = Date.parse(evidence.completedAt);
    if (!Number.isFinite(checkedAt) || checkedAt < Date.parse(artifact.modifiedAt!))
      return yield* new ArtifactCheckRejected({ reason: "evidence_outdated" });
    const status = evidence.status === "completed" && evidence.exitCode === 0 ? "passed" : "failed";
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* open(artifact.id);
        if (!opened) return yield* new ArtifactCheckRejected({ reason: "file_changed" });
        const sha256 = yield* Effect.tryPromise({
          try: async () => {
            const hash = NodeCrypto.createHash("sha256");
            const buffer = new Uint8Array(256 * 1024);
            let position = 0;
            while (position < Number(opened.file.info.size)) {
              const { bytesRead } = await opened.file.handle.read(
                buffer,
                0,
                Math.min(buffer.length, Number(opened.file.info.size) - position),
                position,
              );
              if (bytesRead === 0) break;
              hash.update(buffer.subarray(0, bytesRead));
              position += bytesRead;
            }
            return hash.digest("hex");
          },
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        const current = yield* Effect.tryPromise({
          try: () => opened.file.handle.stat({ bigint: true }),
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        if (artifactRevision(current) !== artifact.revision)
          return yield* new ArtifactCheckRejected({ reason: "file_changed" });
        const receipt: ArtifactCheckReceipt = {
          revision: artifact.revision!,
          sha256,
          status,
          label: input.label,
          checkedAt: evidence.completedAt!,
          evidenceItemId: input.evidenceItemId,
        };
        yield* Effect.tryPromise({
          try: () => writeArtifactCheck(config.baseDir, input.threadId, artifact.path, receipt),
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        return {
          status,
          label: receipt.label,
          checkedAt: receipt.checkedAt,
          evidenceItemId: receipt.evidenceItemId,
        } satisfies WallArtifactVerification;
      }),
    );
  });
  return ArtifactWall.of({
    list: Effect.fn("ArtifactWall.list")((threadId, scope) =>
      list(threadId, scope).pipe(Effect.mapError((cause) => new ArtifactWallError({ cause }))),
    ),
    open,
    recordCheck: Effect.fn("ArtifactWall.recordCheck")((input) =>
      recordCheck(input).pipe(
        Effect.mapError((cause) =>
          isArtifactCheckRejected(cause) || isArtifactWallError(cause)
            ? cause
            : new ArtifactWallError({ cause }),
        ),
      ),
    ),
  });
});
export const layer = Layer.effect(ArtifactWall, make);
