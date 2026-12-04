// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's filesystem lacks directory entry types and the ctime used by the fingerprint.
import * as NodeFSP from "node:fs/promises";
import { pipe } from "effect/Function";

import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { backgroundSpan } from "@t3tools/shared/observability";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type FieldValue = number | bigint | Uint8Array;
type Fields = Map<number, FieldValue[]>;

function fields(bytes: Uint8Array): Fields {
  let offset = 0;
  const result: Fields = new Map();
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[offset++];
      if (byte === undefined || (shift === 63n && byte > 1)) {
        throw new Error("Invalid Antigravity protobuf varint");
      }
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) {
        return value > BigInt(Number.MAX_SAFE_INTEGER) ? value : Number(value);
      }
    }
    throw new Error("Invalid Antigravity protobuf varint");
  };
  while (offset < bytes.length) {
    const tag = varint();
    if (typeof tag !== "number") throw new Error("Invalid protobuf field");
    const number = Math.floor(tag / 8);
    const wire = tag % 8;
    if (number === 0) throw new Error("Invalid protobuf field");
    let value: FieldValue;
    if (wire === 0) {
      value = varint();
    } else if (wire === 1 || wire === 5 || wire === 2) {
      const length = wire === 2 ? varint() : wire === 1 ? 8 : 4;
      if (typeof length !== "number") throw new Error("Invalid protobuf field length");
      if (length > bytes.length - offset) throw new Error("Truncated protobuf field");
      value = bytes.subarray(offset, offset + length);
      offset += length;
      if (wire !== 2) continue;
    } else {
      throw new Error("Unsupported protobuf wire type");
    }
    const entries = result.get(number) ?? [];
    entries.push(value);
    result.set(number, entries);
  }
  return result;
}

const numberAt = (value: Fields, key: number) => {
  const entry = value.get(key)?.[0];
  return typeof entry === "number" ? entry : 0;
};
const bytesAt = (value: Fields, key: number) => {
  const entry = value.get(key)?.[0];
  return entry instanceof Uint8Array ? entry : undefined;
};
const nested = (value: Fields, key: number) => {
  const bytes = bytesAt(value, key);
  return bytes === undefined ? new Map<number, FieldValue[]>() : fields(bytes);
};
const textAt = (value: Fields, key: number) => {
  const bytes = bytesAt(value, key);
  return bytes === undefined ? "" : new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
};
const timestamp = (value: Fields) => {
  const seconds = numberAt(value, 1);
  return seconds > 0 ? seconds * 1000 + Math.floor(numberAt(value, 2) / 1_000_000) : null;
};

// Offline fallback for records without names. New names are learned from the scanned metadata.
// Cross-checked against ccusage's Antigravity parser and mrexodia/agent-cost-dashboard.
const MODEL_IDS: Record<number, string> = {
  246: "gemini-2.5-pro",
  312: "gemini-2.5-flash",
  313: "gemini-2.5-flash-thinking",
  329: "gemini-2.5-flash-thinking",
  330: "gemini-2.5-flash-lite",
  281: "claude-sonnet-4",
  282: "claude-sonnet-4",
  290: "claude-opus-4",
  291: "claude-opus-4",
  333: "claude-sonnet-4-5",
  334: "claude-sonnet-4-5",
  340: "claude-haiku-4-5",
  341: "claude-haiku-4-5",
  342: "gpt-oss-120b-medium",
  1026: "claude-opus-4-6",
  1035: "claude-sonnet-4-6",
  1016: "gemini-3.1-pro",
  1036: "gemini-3.1-pro",
  1037: "gemini-3.1-pro",
  1018: "gemini-3-flash-preview",
  1084: "gemini-3-flash-preview",
  1047: "gemini-3-flash-preview",
  1020: "gemini-3.5-flash-medium",
  1021: "gemini-3.1-flash-image",
  1050: "gemini-3.1-flash-lite",
  1071: "gemini-3.6-flash-high",
  1072: "gemini-3.6-flash-medium",
  1073: "gemini-3.6-flash-low",
  1132: "gemini-3.5-flash-high",
  1133: "gemini-3.5-flash-high",
  1187: "gemini-3.5-flash-extra-low",
  1196: "gemini-3.6-flash",
  1266: "gemini-3.6-flash",
  1298: "gemini-3.7-flash-high",
  1299: "gemini-3.7-flash-medium",
  1300: "gemini-3.7-flash-low",
  1301: "gemini-3.7-flash-tiered",
  1318: "gemini-3.8-flash-high",
  1319: "gemini-3.8-flash-medium",
  1320: "gemini-3.8-flash-low",
  1322: "gemini-3.8-flash-tiered",
  1402: "claude-opus-5-5",
  1417: "gemini-4-argon",
  1418: "gemini-4-argon",
  1419: "gemini-4-argon",
  1427: "gemini-4-carbon",
  1437: "gemini-4-carbon",
  1525: "gemini-4-hydrogen",
  1526: "gemini-4-hydrogen",
  1527: "gemini-4-hydrogen",
  1532: "gemini-4-neon",
  1533: "gemini-4-neon",
  1537: "gemini-pro-orchestrator-neon",
  1667: "gemini-pro-orchestrator",
  1669: "gemini-4-hydrogen-orchestrator",
};

// Effort and routing variants share the base model's price.
export const antigravityRateModel = (model: string) => {
  const base = model.replace(
    /-(?:extra-low|low|medium|high|tiered|control|thinking|agent|orchestrator|trial|n|r)$/,
    "",
  );
  return /^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(model)
    ? "gemini-3.5-flash"
    : model === "gemini-3.7-flash-safety-le"
      ? "gemini-3.7-flash"
      : model === "gemini-pro-orchestrator-neon"
        ? "gemini-4-neon"
        : model === "gemini-pro-orchestrator-g1-pro"
          ? "gemini-4-argon"
          : model === "gemini-pro-orchestrator"
            ? "gemini-4-carbon"
            : base === "gemini-3-flash"
              ? "gemini-3-flash-preview"
              : base;
};

function withRateModel(record: UsageRecord): UsageRecord {
  const rateModel = antigravityRateModel(record.model);
  return rateModel === record.model ? record : { ...record, rateModel };
}

function modelName(name: string): string {
  if (name) {
    const normalized = name
      .toLowerCase()
      .replace(/\s*\(([^)]*)\)\s*$/, "-$1")
      .replace(/\s+/g, "-");
    if (normalized.startsWith("claude-")) {
      return normalized
        .replace(/^claude-(\d+(?:\.\d+)?)-(sonnet|opus|haiku)/, "claude-$2-$1")
        .replaceAll(".", "-");
    }
    return normalized;
  }
  return "";
}

function isConcreteModel(model: string): boolean {
  return (
    /^(?:gemini-\d|claude-(?:sonnet|opus|haiku)-\d|gpt-)/.test(model) &&
    !/^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(model)
  );
}

function rememberModel(models: Map<number, string | null>, id: number, model: string | null) {
  const previous = models.get(id);
  if (previous === undefined) models.set(id, model);
  else if (
    previous !== model &&
    (previous === null ||
      model === null ||
      antigravityRateModel(previous) !== antigravityRateModel(model))
  )
    models.set(id, null);
}

interface Metadata {
  model: string;
  modelId: number;
  timestampMs: number | null;
  usages: Fields[];
}

function metadata(bytes: Uint8Array, step: boolean): Metadata {
  const root = fields(bytes);
  if (!step && bytesAt(root, 1) === undefined) {
    throw new Error("Missing Antigravity generation metadata");
  }
  const data = step ? root : nested(root, 1);
  const model = step ? nested(data, 24) : data;
  const usage = bytesAt(data, step ? 9 : 4);
  // Copy the usage bytes: subarrays kept in usages would hold each row's whole blob alive.
  const primaryUsage = usage === undefined ? undefined : fields(usage.slice());
  const usages = primaryUsage === undefined ? [] : [primaryUsage];
  for (const retry of data.get(step ? 28 : 17) ?? []) {
    if (!(retry instanceof Uint8Array)) throw new Error("Invalid retry metadata");
    const retryUsage = bytesAt(fields(retry), 2);
    if (retryUsage !== undefined) usages.push(fields(retryUsage.slice()));
  }
  const names = [textAt(model, step ? 12 : 19), textAt(model, step ? 8 : 21)].map(modelName);
  return {
    model:
      names.find(isConcreteModel) ?? names.find((name) => name && !/^model[_-]/.test(name)) ?? "",
    modelId:
      numberAt(model, step ? 1 : 3) || (primaryUsage === undefined ? 0 : numberAt(primaryUsage, 1)),
    timestampMs: step
      ? (timestamp(nested(data, 8)) ?? timestamp(nested(data, 1)))
      : timestamp(nested(nested(data, 9), 4)),
    usages,
  };
}

function blob(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error("Invalid Antigravity metadata blob");
  return value;
}

interface UsageCandidate {
  record: UsageRecord;
  modelId: number;
  modelQuality: number;
  keys: readonly string[];
  timestampQuality: number;
}

class AntigravityDatabaseDecodeError extends Schema.TaggedError<AntigravityDatabaseDecodeError>()(
  "AntigravityDatabaseDecodeError",
  { path: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Antigravity usage could not be decoded from ${this.path}.`;
  }
}

/** Generation rows can hold megabytes of context; read one at a time to bound blocking statement.all(). */
const GENERATION_PAGE_ROWS = 1;
const STEP_PAGE_ROWS = 64;

const readDatabase = Effect.fn("readDatabase")(function* (
  path: string,
  sessionId: string,
  fallbackTimestamp: number,
  stats: { rowsRead: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const decode = <A>(evaluate: () => A) =>
    Effect.try({
      try: evaluate,
      catch: (cause) => new AntigravityDatabaseDecodeError({ path, cause }),
    });
  yield* sql.unsafe("PRAGMA busy_timeout = 100");
  return yield* Effect.gen(function* () {
    const tables = new Set(
      (yield* sql.unsafe<{ readonly name: unknown }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )).map((row) => row.name),
    );
    // Not a conversation store, e.g. agy's conversation_summaries.db index.
    if (!tables.has("gen_metadata") && !tables.has("steps")) return null;
    // Seek by rowid regardless of indexes; idx normally aliases rowid, but sort for layouts where it does not.
    const readMetadata = Effect.fnUntraced(function* (
      query: string,
      pageRows: number,
      step: boolean,
    ) {
      const entries: Array<{ idx: number; entry: Metadata }> = [];
      let after = -Infinity;
      while (true) {
        const rows = yield* sql
          .unsafe<{
            readonly row_id: number;
            readonly idx: unknown;
            readonly data: unknown;
          }>(query, [after, pageRows])
          .pipe(Effect.withTracerEnabled(false));
        stats.rowsRead += rows.length;
        for (const row of rows) {
          // Filter outside SQL to bound scans to one page, including rows without metadata.
          if (step && row.data === null) continue;
          const idx = row.idx;
          if (typeof idx !== "number") {
            return yield* new AntigravityDatabaseDecodeError({ path });
          }
          entries.push({ idx, entry: yield* decode(() => metadata(blob(row.data), step)) });
        }
        if (rows.length < pageRows) break;
        after = rows[rows.length - 1]!.row_id;
        yield* Effect.yieldNow;
      }
      return entries.sort((a, b) => a.idx - b.idx);
    });
    const generations = tables.has("gen_metadata")
      ? yield* readMetadata(
          "SELECT rowid AS row_id, idx, data FROM gen_metadata WHERE rowid > ? ORDER BY rowid LIMIT ?",
          GENERATION_PAGE_ROWS,
          false,
        )
      : [];
    let trajectoryTimestamp: number | null = null;
    if (tables.has("trajectory_metadata_blob")) {
      const rows = yield* sql.unsafe<{ readonly data: unknown }>(
        "SELECT data FROM trajectory_metadata_blob",
      );
      stats.rowsRead += rows.length;
      for (const row of rows) {
        trajectoryTimestamp ??= yield* decode(() =>
          pipe(blob(row.data), fields, (message) => nested(message, 2), timestamp),
        );
      }
    }
    const steps = tables.has("steps")
      ? yield* readMetadata(
          "SELECT rowid AS row_id, idx, metadata AS data FROM steps WHERE rowid > ? ORDER BY rowid LIMIT ?",
          STEP_PAGE_ROWS,
          true,
        )
      : [];
    return yield* decode(() => {
      const models = new Map<number, string | null>();
      for (const { entry } of [...generations, ...steps]) {
        if (entry.modelId > 0 && isConcreteModel(entry.model))
          rememberModel(models, entry.modelId, entry.model);
      }
      return {
        candidates: usageCandidates(
          sessionId,
          generations,
          steps,
          trajectoryTimestamp,
          fallbackTimestamp,
        ),
        models,
      };
    });
  }).pipe(sql.withTransaction);
});

function usageCandidates(
  sessionId: string,
  generations: ReadonlyArray<{ idx: number; entry: Metadata }>,
  steps: ReadonlyArray<{ idx: number; entry: Metadata }>,
  trajectoryTimestamp: number | null,
  fallbackTimestamp: number,
): UsageCandidate[] {
  const records: UsageCandidate[] = [];
  const generationModels = new Map(generations.map(({ idx, entry }) => [idx, entry]));
  for (const [source, entries] of [
    ["step", steps],
    ["generation", generations],
  ] as const) {
    for (const [index, { idx, entry }] of entries.entries()) {
      for (const [usageIndex, usage] of entry.usages.entries()) {
        const modelId = numberAt(usage, 1) || entry.modelId;
        const generation = source === "step" ? generationModels.get(idx) : undefined;
        // A retry can use a different model than its enclosing generation or step.
        const matches = (metadata: Metadata) => modelId === 0 || metadata.modelId === modelId;
        const model =
          matches(entry) && entry.model
            ? entry.model
            : generation && matches(generation)
              ? generation.model
              : "";
        const outputTokens = Math.max(numberAt(usage, 3), numberAt(usage, 9) + numberAt(usage, 10));
        const totals = {
          uncachedInputTokens: numberAt(usage, 2),
          cachedInputTokens: numberAt(usage, 5),
          cacheCreationTokens: numberAt(usage, 4),
          outputTokens,
          reasoningTokens: Math.min(outputTokens, numberAt(usage, 9)),
        };
        if (
          totals.uncachedInputTokens +
            totals.cachedInputTokens +
            totals.cacheCreationTokens +
            outputTokens ===
          0
        )
          continue;
        const keys = ([11, 12, 7] as const).flatMap((key) => {
          const id = textAt(usage, key);
          return id ? [`antigravity:${key}:${id}`] : [];
        });
        const record: UsageRecord = {
          provider: "antigravity",
          sessionId,
          timestampMs: entry.timestampMs ?? trajectoryTimestamp ?? fallbackTimestamp,
          model,
          totals,
          reportedCostUsd: null,
          speed: "standard",
          dedupeKey: keys[0] ?? `antigravity:${sessionId}:${source}:${index}:${usageIndex}`,
        };
        records.push({
          record,
          modelId,
          modelQuality: isConcreteModel(model) ? 4 : model ? 1 : 0,
          keys,
          timestampQuality: entry.timestampMs !== null ? 2 : trajectoryTimestamp !== null ? 1 : 0,
        });
      }
    }
  }
  return records;
}

interface CachedDatabase {
  readonly fingerprint: string;
  readonly data: Effect.Success<ReturnType<typeof readDatabase>>;
}

export const MAX_ANTIGRAVITY_USAGE_CACHE_ENTRIES = 2048;

// Guard against small clock skew or mtimes slightly older than an embedded record timestamp.
const OLD_DATABASE_MTIME_SLACK_MS = 5 * 60 * 1000;
const SCAN_CONCURRENCY = 8;

interface ScanPath {
  readonly root: string;
  readonly path: string;
  readonly canonicalPath: string;
}

interface ScanDirectory extends ScanPath {
  readonly kind: "directory";
  readonly children: ScanEntry[];
}

type ScanEntry =
  | ScanDirectory
  | (ScanPath & { readonly kind: "database"; readonly hasWal: boolean })
  | { readonly kind: "error"; readonly path: string };

function* inWalkOrder(entries: readonly ScanEntry[]): Generator<Exclude<ScanEntry, ScanDirectory>> {
  for (const entry of entries) {
    if (entry.kind === "directory") yield* inWalkOrder(entry.children);
    else yield entry;
  }
}

/** Fingerprint canonical DB/WAL paths by size, mtime and ctime; WAL holds new rows, and ctime catches restored mtimes. */
export const makeAntigravityUsageCache = () => new Map<string, CachedDatabase>();

export function setBoundedAntigravityUsageCacheEntry(
  cache: Map<string, CachedDatabase>,
  key: string,
  value: CachedDatabase,
  maxEntries = MAX_ANTIGRAVITY_USAGE_CACHE_ENTRIES,
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export const readAntigravityUsage = Effect.fn("readAntigravityUsage")(function* (
  conversationsDirectories: string | readonly string[],
  sinceMs: number,
  cache?: Map<string, CachedDatabase>,
) {
  const startedAt = yield* Clock.currentTimeNanos;
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const roots =
    typeof conversationsDirectories === "string"
      ? [conversationsDirectories]
      : conversationsDirectories;
  const files: Array<{ root: string; path: string; records: UsageRecord[] }> = [];
  const errors: string[] = [];
  const models = new Map<number, string | null>();
  const pending: Array<{ data: NonNullable<CachedDatabase["data"]>; fileIndex: number }> = [];
  const identities = new Map<string, number>();
  const groups: Array<
    UsageCandidate & { parent: number; size: number; owner: number; fileIndex: number }
  > = [];
  const find = (index: number): number => {
    let root = index;
    while (groups[root]!.parent !== root) root = groups[root]!.parent;
    while (index !== root) {
      const parent = groups[index]!.parent;
      groups[index]!.parent = root;
      index = parent;
    }
    return root;
  };
  const merge = (left: number, right: number): number => {
    let a = find(left);
    let b = find(right);
    if (a === b) return a;
    if (groups[a]!.size < groups[b]!.size) [a, b] = [b, a];
    const target = groups[a]!;
    const source = groups[b]!;
    const first = target.owner < source.owner ? target : source;
    const bestModel =
      source.modelQuality === target.modelQuality
        ? first
        : source.modelQuality > target.modelQuality
          ? source
          : target;
    const bestTime =
      source.timestampQuality > target.timestampQuality ||
      (source.timestampQuality === target.timestampQuality &&
        source.record.timestampMs < target.record.timestampMs)
        ? source
        : target;
    const x = target.record.totals;
    const y = source.record.totals;
    target.record = {
      ...first.record,
      model: bestModel.record.model,
      timestampMs: bestTime.record.timestampMs,
      totals: {
        uncachedInputTokens: Math.max(x.uncachedInputTokens, y.uncachedInputTokens),
        cachedInputTokens: Math.max(x.cachedInputTokens, y.cachedInputTokens),
        cacheCreationTokens: Math.max(x.cacheCreationTokens, y.cacheCreationTokens),
        outputTokens: Math.max(x.outputTokens, y.outputTokens),
        reasoningTokens: Math.max(x.reasoningTokens, y.reasoningTokens),
      },
    };
    target.timestampQuality = bestTime.timestampQuality;
    target.modelQuality = bestModel.modelQuality;
    target.owner = first.owner;
    target.fileIndex = first.fileIndex;
    target.size += source.size;
    source.parent = a;
    return a;
  };
  const append = (candidate: UsageCandidate, fileIndex: number) => {
    const index = groups.length;
    groups.push({ ...candidate, parent: index, size: 1, owner: index, fileIndex });
    for (const key of candidate.keys) {
      const existing = identities.get(key);
      if (existing !== undefined) merge(index, existing);
      identities.set(key, index);
    }
  };
  const visited = new Set<string>();
  const stats = { rowsRead: 0, cacheHits: 0, directoriesVisited: 0 };
  // Per-file fingerprint checks share the scan's timing. Database reads have their own span.
  const readFile = Effect.fnUntraced(function* (path: string, hasWal: boolean) {
    const fingerprintOf = (file: string) =>
      Effect.tryPromise({
        try: () => NodeFSP.stat(file),
        catch: (cause) => new AntigravityDatabaseDecodeError({ path: file, cause }),
      }).pipe(
        Effect.map((stat) => ({ stat, part: `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` })),
      );
    const [{ stat, part }, wal] = yield* Effect.all(
      [
        fingerprintOf(path),
        hasWal ? fingerprintOf(`${path}-wal`).pipe(Effect.option) : Effect.succeedNone,
      ],
      { concurrency: "unbounded" },
    );
    const latestMtimeMs =
      wal._tag === "Some" ? Math.max(stat.mtimeMs, wal.value.stat.mtimeMs) : stat.mtimeMs;
    if (sinceMs > 0 && latestMtimeMs + OLD_DATABASE_MTIME_SLACK_MS < sinceMs) {
      return null;
    }
    const fingerprint = `${part}/${wal._tag === "Some" ? wal.value.part : "-"}`;
    const cached = cache?.get(path);
    if (cached?.fingerprint === fingerprint) {
      stats.cacheHits++;
      return cached;
    }
    const data = yield* readDatabase(
      path,
      pathService.basename(path, ".db"),
      stat.mtimeMs,
      stats,
    ).pipe(Effect.provide(NodeSqliteClient.layer({ filename: path, readonly: true })));
    return { fingerprint, data };
  });
  // The outer span records directory counts and total traversal time.
  const listDirectory = Effect.fnUntraced(function* (directory: ScanDirectory) {
    const entries = yield* Effect.tryPromise({
      try: () => NodeFSP.readdir(directory.canonicalPath, { withFileTypes: true }),
      catch: (cause) => new AntigravityDatabaseDecodeError({ path: directory.path, cause }),
    }).pipe(
      Effect.catch((error) => {
        if ((error.cause as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
          directory.children.push({ kind: "error", path: directory.path });
        }
        return Effect.succeed(null);
      }),
    );
    const subdirectories: ScanDirectory[] = [];
    if (entries === null) return subdirectories;
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const names = new Set(entries.map((entry) => entry.name));
    for (const entry of entries) {
      const isDirectory = entry.isDirectory();
      if (!isDirectory && !(entry.isFile() && entry.name.endsWith(".db"))) continue;
      const location = {
        root: directory.root,
        path: pathService.join(directory.path, entry.name),
        canonicalPath: pathService.join(directory.canonicalPath, entry.name),
      };
      if (isDirectory) {
        const child: ScanDirectory = { ...location, kind: "directory", children: [] };
        directory.children.push(child);
        subdirectories.push(child);
      } else {
        directory.children.push({
          ...location,
          kind: "database",
          hasWal: names.has(`${entry.name}-wal`),
        });
      }
    }
    return subdirectories;
  });
  const rootEntries = yield* Effect.forEach(
    roots,
    (root) =>
      fileSystem.realPath(root).pipe(
        Effect.orElseSucceed(() => root),
        Effect.map((canonicalPath): ScanDirectory => ({
          kind: "directory",
          root,
          path: root,
          canonicalPath,
          children: [],
        })),
      ),
    { concurrency: SCAN_CONCURRENCY },
  );
  let directories = rootEntries;
  while (directories.length > 0) {
    stats.directoriesVisited += directories.length;
    directories = (yield* Effect.forEach(directories, listDirectory, {
      concurrency: SCAN_CONCURRENCY,
    })).flat();
  }
  // Preserve depth-first order for aliases, duplicate ownership and conflicting model metadata.
  const entries = [...inWalkOrder(rootEntries)].filter((entry) => {
    if (entry.kind === "error") return true;
    if (visited.has(entry.canonicalPath)) return false;
    visited.add(entry.canonicalPath);
    return true;
  });
  const enumeratedAt = yield* Clock.currentTimeNanos;
  const results = yield* Effect.forEach(
    entries,
    (entry) =>
      entry.kind === "error"
        ? Effect.succeed({ entry, value: null })
        : readFile(entry.canonicalPath, entry.hasWal).pipe(
            Effect.map((value) => ({ entry, value })),
            Effect.orElseSucceed(() => ({
              entry: { kind: "error" as const, path: entry.path },
              value: null,
            })),
          ),
    { concurrency: SCAN_CONCURRENCY },
  ).pipe(Effect.annotateSpans(backgroundSpan));
  const checkedAt = yield* Clock.currentTimeNanos;
  for (const { entry, value } of results) {
    if (entry.kind === "error") {
      errors.push(entry.path);
      continue;
    }
    if (value === null) continue;
    if (cache !== undefined)
      setBoundedAntigravityUsageCacheEntry(cache, entry.canonicalPath, value);
    if (value.data === null) continue;
    for (const [id, model] of value.data.models) rememberModel(models, id, model);
    const fileIndex = files.length;
    files.push({ root: entry.root, path: entry.path, records: [] });
    pending.push({ data: value.data, fileIndex });
  }
  if (cache !== undefined) {
    for (const key of cache.keys()) if (!visited.has(key)) cache.delete(key);
  }
  for (const { data, fileIndex } of pending) {
    for (const [index, candidate] of data.candidates.entries()) {
      const learned = models.get(candidate.modelId);
      const fallback = learned === null ? undefined : MODEL_IDS[candidate.modelId];
      const model =
        (candidate.modelQuality === 4 ? candidate.record.model : "") ||
        learned ||
        fallback ||
        candidate.record.model ||
        (candidate.modelId > 0 ? `antigravity-model-${candidate.modelId}` : "antigravity-unknown");
      append(
        {
          ...candidate,
          record: { ...candidate.record, model },
          modelQuality:
            candidate.modelQuality === 4 ? 4 : learned ? 3 : fallback ? 2 : candidate.modelQuality,
        },
        fileIndex,
      );
      if (index % 256 === 255) yield* Effect.yieldNow;
    }
  }
  for (const [index, group] of groups.entries()) {
    if (group.parent === index && group.record.timestampMs >= sinceMs) {
      files[group.fileIndex]!.records.push(withRateModel(group.record));
    }
  }
  const finishedAt = yield* Clock.currentTimeNanos;
  yield* Effect.annotateCurrentSpan({
    ...stats,
    databasesFound: visited.size,
    enumerateMs: Number(enumeratedAt - startedAt) / 1e6,
    checkDatabasesMs: Number(checkedAt - enumeratedAt) / 1e6,
    mergeMs: Number(finishedAt - checkedAt) / 1e6,
  });
  return { files, errors };
});
