// @effect-diagnostics-next-line nodeBuiltinImport:off - Effect's File.Info has no ctime or sub-millisecond mtime, which the cache tests compare.
import * as NodeFSP from "node:fs/promises";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } from "@t3tools/contracts";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { parseRateTable, priceUsage } from "../../usage/usagePricing.ts";
import * as AntigravityUsage from "./AntigravityUsage.ts";

import {
  MAX_ANTIGRAVITY_USAGE_CACHE_ENTRIES,
  makeAntigravityUsageCache,
  readAntigravityUsage,
  setBoundedAntigravityUsageCacheEntry,
} from "./antigravityUsageReader.ts";

const openDatabase = Effect.fn("openDatabase")(function* (filename: string) {
  const context = yield* Layer.build(NodeSqliteClient.layer({ filename }));
  const sql = Context.get(context, SqlClient.SqlClient);
  return {
    exec: (statement: string) => sql.unsafe(statement),
    run: (statement: string, params: ReadonlyArray<unknown>) => sql.unsafe(statement, params),
  };
});

const seedDatabase = <E>(
  filename: string,
  seed: (db: Effect.Success<ReturnType<typeof openDatabase>>) => Effect.Effect<void, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed(yield* openDatabase(filename));
    }),
  );

const tempDir = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.makeTempDirectoryScoped({ prefix: "usage-reader-test-" });
});

function protoNumber(field: number, value: number): number[] {
  const varint = (number: number) => {
    const bytes: number[] = [];
    do {
      const byte = number % 128;
      number = Math.floor(number / 128);
      bytes.push(byte + (number > 0 ? 128 : 0));
    } while (number > 0);
    return bytes;
  };
  return [...varint(field * 8), ...varint(value)];
}

function protoBytes(field: number, bytes: readonly number[]): number[] {
  const encoded = protoNumber(field, bytes.length);
  encoded[0] = encoded[0]! + 2;
  return [...encoded, ...bytes];
}

function protoText(field: number, value: string): number[] {
  return protoBytes(field, [...Buffer.from(value)]);
}

const TABLES =
  "CREATE TABLE gen_metadata (idx INTEGER, data BLOB); CREATE TABLE steps (idx INTEGER, metadata BLOB)";

const createTables = (db: Effect.Success<ReturnType<typeof openDatabase>>) =>
  Effect.forEach(TABLES.split("; "), db.exec, { discard: true });

const records = (result: Effect.Success<ReturnType<typeof readAntigravityUsage>>) =>
  result.files.flatMap((file) => file.records);

describe("readAntigravityUsage", () => {
  it.effect("learns numeric models from offline metadata and refreshes cached resolutions", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* tempDir;
      const cache = makeAntigravityUsageCache();
      yield* seedDatabase(path.join(dir, "a-usage.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, id] of [9001, 9002, 1319].entries()) {
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(9, [...protoNumber(1, id), ...protoNumber(2, 10)])),
            ]);
          }
        }),
      );
      const first = yield* readAntigravityUsage(dir, 0, cache);
      assert.strictEqual(records(first)[0]?.model, "antigravity-model-9001");
      const evidence = path.join(dir, "z-names.db");
      yield* seedDatabase(evidence, (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, [id, name]] of (
            [
              [9001, "Gemini 9.1 Flash (High)"],
              [9002, "Gemini default"],
              [1319, "Gemini 9.2 Flash"],
            ] as const
          ).entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(
                protoBytes(1, [
                  ...protoNumber(3, id),
                  ...protoText(19, "gemini-default"),
                  ...protoText(21, name),
                ]),
              ),
            ]);
          }
        }),
      );
      const next = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(
        records(next).map(({ model, rateModel }) => [model, rateModel]),
        [
          ["gemini-9.1-flash-high", "gemini-9.1-flash"],
          ["antigravity-model-9002", undefined],
          ["gemini-9.2-flash", undefined],
        ],
      );
      assert.deepStrictEqual(records(yield* readAntigravityUsage(dir, 0, cache)), records(next));
      yield* fs.remove(evidence);
      assert.deepStrictEqual(records(yield* readAntigravityUsage(dir, 0, cache)), records(first));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps explicit model evidence separate from retries and conflicting names", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "conflicts.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, name] of ["Gemini 9.1 Flash", "Gemini 9.2 Flash"].entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(
                protoBytes(1, [
                  ...protoNumber(3, 1319),
                  ...protoText(19, name),
                  ...protoBytes(4, [
                    ...protoNumber(1, 1319),
                    ...protoNumber(2, 10),
                    ...protoText(11, `r-${idx}`),
                  ]),
                  ...protoBytes(
                    17,
                    protoBytes(2, [...protoNumber(1, 1026), ...protoNumber(2, 12)]),
                  ),
                ]),
              ),
            ]);
          }
          for (const [idx, id] of [1319, 9003].entries()) {
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              10 + idx,
              new Uint8Array(
                protoBytes(9, [
                  ...protoNumber(1, id),
                  ...protoNumber(2, 10),
                  ...(idx === 0 ? protoText(11, "r-0") : []),
                ]),
              ),
            ]);
          }
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            2,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1319), ...protoNumber(2, 10)])),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            3,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "Gemini 9.3 Flash"),
                ...protoBytes(17, protoBytes(2, [...protoNumber(1, 9004), ...protoNumber(2, 10)])),
              ]),
            ),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            4,
            new Uint8Array([
              ...protoBytes(24, protoText(12, "Claude 5.5 Opus (Thinking)")),
              ...protoBytes(9, [...protoNumber(1, 9005), ...protoNumber(2, 10)]),
            ]),
          ]);
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result)
          .map(({ model }) => model)
          .sort(),
        [
          "gemini-9.1-flash",
          "antigravity-model-9003",
          "antigravity-model-1319",
          "claude-opus-4-6",
          "gemini-9.2-flash",
          "claude-opus-4-6",
          "antigravity-model-9004",
          "claude-opus-5-5-thinking",
        ].sort(),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "deduplicates Antigravity generation and step usage while preserving retry model and token buckets",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const stamp = protoNumber(1, 1780000000);
        const usage = [
          ...protoNumber(2, 100),
          ...protoNumber(3, 40),
          ...protoNumber(4, 5),
          ...protoNumber(5, 20),
          ...protoNumber(9, 10),
          ...protoText(11, "response-1"),
        ];
        const retry = [
          ...protoNumber(1, 1026),
          ...protoNumber(2, 12),
          ...protoNumber(3, 3),
          ...protoText(11, "retry-1"),
        ];
        const generation = protoBytes(1, [
          ...protoBytes(4, usage),
          ...protoText(19, "Gemini 3 Pro"),
          ...protoBytes(9, protoBytes(4, stamp)),
        ]);
        const step = [
          ...protoBytes(9, usage),
          ...protoBytes(8, stamp),
          ...protoBytes(28, protoBytes(2, retry)),
        ];
        yield* seedDatabase(path.join(dir, "session-1.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              0,
              new Uint8Array(generation),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [0, new Uint8Array(step)]);
          }),
        );
        const result = yield* readAntigravityUsage(dir, 0);
        assert.deepStrictEqual(result.errors, []);
        const read = records(result);
        assert.strictEqual(read.length, 2);
        const main = read.find((record) => record.model === "gemini-3-pro");
        assert.isDefined(main);
        assert.strictEqual(main?.timestampMs, 1780000000000);
        assert.strictEqual(main?.sessionId, "session-1");
        assert.deepStrictEqual(main?.totals, {
          uncachedInputTokens: 100,
          cachedInputTokens: 20,
          cacheCreationTokens: 5,
          outputTokens: 40,
          reasoningTokens: 10,
        });
        assert.strictEqual(
          read.find((record) => record.model === "claude-opus-4-6")?.totals.uncachedInputTokens,
          12,
        );
        assert.deepStrictEqual(records(yield* readAntigravityUsage(dir, 1780000000001)), []);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("uses the matching Antigravity generation model for each model-less step", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "model-switch.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, name] of ["Gemini 3 Pro", "Claude Opus 4.6"].entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(1, protoText(19, name))),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(9, protoNumber(2, 10 + idx))),
            ]);
          }
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map((record) => record.model),
        ["gemini-3-pro", "claude-opus-4-6"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("prices Antigravity effort and routing variants at their base model", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "variants.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(1, protoText(19, "Gemini 3.7 Flash Control"))),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(9, protoNumber(2, 10))),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            1,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1319), ...protoNumber(2, 11)])),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            2,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1132), ...protoNumber(2, 12)])),
          ]);
          // A model-less step that only learns its model by merging with a named generation.
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            5,
            new Uint8Array(protoBytes(9, [...protoNumber(2, 100), ...protoText(11, "response")])),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            3,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "Gemini 3.8 Flash High"),
                ...protoBytes(4, [...protoNumber(2, 100), ...protoText(11, "response")]),
              ]),
            ),
          ]);
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map((record) => [record.model, record.rateModel]),
        [
          ["gemini-3.7-flash-control", "gemini-3.7-flash"],
          ["gemini-3.8-flash-medium", "gemini-3.8-flash"],
          ["gemini-3.5-flash-high", "gemini-3.5-flash"],
          ["gemini-3.8-flash-high", "gemini-3.8-flash"],
        ],
      );
      const table = parseRateTable({
        "gemini-3.7-flash": { input_cost_per_token: 0.75e-6, output_cost_per_token: 3.75e-6 },
        "gemini-3.8-flash": { input_cost_per_token: 0.75e-6, output_cost_per_token: 3.75e-6 },
        "gemini-3.5-flash": { input_cost_per_token: 0.5e-6, output_cost_per_token: 3e-6 },
      });
      const priced = records(result).map((record) => priceUsage(table, record));
      assert.deepStrictEqual(
        priced.map(({ costSource }) => costSource),
        Array(4).fill("modelPriced"),
      );
      for (const [index, expected] of [7.5e-6, 8.25e-6, 6e-6, 75e-6].entries()) {
        assert.closeTo(priced[index]!.costUsd, expected, 1e-12);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("prices ACP effort variants at the base model rate", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "effort.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, name] of [
            "gemini-4-argon-high",
            "gemini-4-argon",
            "gemini-3.7-flash-safety-le",
            "gemini-3-flash-agent",
            "gemini-3-flash",
            "gemini-default",
            "gemini-pro-orchestrator-neon",
            "gemini-4-hydrogen-orchestrator",
            "gemini-pro-orchestrator-g1-pro",
            "gemini-pro-orchestrator",
            "gemini-3.8-flash-n",
            "gemini-4-argon-r",
            "gemini-4-argon-trial",
          ].entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(1, protoText(19, name))),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(9, protoNumber(2, 10 + idx))),
            ]);
          }
          // Orchestrator (Neon), MODEL_PLACEHOLDER_M537, with no name in the metadata.
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            20,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1537), ...protoNumber(2, 30)])),
          ]);
          for (const [offset, id] of [1525, 1527].entries()) {
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              21 + offset,
              new Uint8Array(
                protoBytes(9, [...protoNumber(1, id), ...protoNumber(2, 31 + offset)]),
              ),
            ]);
          }
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(
        records(result).map(({ model, rateModel }) => [model, rateModel]),
        [
          ["gemini-4-argon-high", "gemini-4-argon"],
          ["gemini-4-argon", undefined],
          ["gemini-3.7-flash-safety-le", "gemini-3.7-flash"],
          ["gemini-3-flash-agent", "gemini-3.5-flash"],
          ["gemini-3-flash", "gemini-3-flash-preview"],
          ["gemini-default", undefined],
          ["gemini-pro-orchestrator-neon", "gemini-4-neon"],
          ["gemini-4-hydrogen-orchestrator", "gemini-4-hydrogen"],
          ["gemini-pro-orchestrator-g1-pro", "gemini-4-argon"],
          ["gemini-pro-orchestrator", "gemini-4-carbon"],
          ["gemini-3.8-flash-n", "gemini-3.8-flash"],
          ["gemini-4-argon-r", "gemini-4-argon"],
          ["gemini-4-argon-trial", "gemini-4-argon"],
          ["gemini-pro-orchestrator-neon", "gemini-4-neon"],
          ["gemini-4-hydrogen", undefined],
          ["gemini-4-hydrogen", undefined],
        ],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("learns one model for an id seen as both its bare and effort-suffixed name", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "effort-names.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          // agy sometimes leaves field 19 empty and only the display name in field 21 names the model.
          for (const [idx, [id, field, name]] of (
            [
              [1532, 19, "gemini-4-neon"],
              [1532, 21, "Gemini 4 Neon (High)"],
              [1318, 19, "gemini-3.8-flash"],
              [1318, 21, "Gemini 3.8 Flash (High)"],
            ] as const
          ).entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(1, [...protoNumber(3, id), ...protoText(field, name)])),
            ]);
          }
          for (const [offset, id] of [1532, 1318].entries()) {
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              50 + offset,
              new Uint8Array(protoBytes(9, [...protoNumber(1, id), ...protoNumber(2, 10)])),
            ]);
          }
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map(({ model, rateModel }) => rateModel ?? model),
        ["gemini-4-neon", "gemini-3.8-flash"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("merges Antigravity aliases that bridge previously separate step records", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "bridge.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(9, [...protoNumber(2, 100), ...protoText(11, "response")])),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            1,
            new Uint8Array(protoBytes(9, [...protoNumber(3, 40), ...protoText(12, "provider")])),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            0,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "Gemini 3 Pro"),
                ...protoBytes(4, [
                  ...protoNumber(2, 50),
                  ...protoNumber(5, 20),
                  ...protoText(11, "response"),
                  ...protoText(12, "provider"),
                ]),
              ]),
            ),
          ]);
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      const read = records(result);
      assert.strictEqual(read.length, 1);
      assert.deepStrictEqual(read[0]?.totals, {
        uncachedInputTokens: 100,
        cachedInputTokens: 20,
        cacheCreationTokens: 0,
        outputTokens: 40,
        reasoningTokens: 0,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "merges Antigravity provider and message aliases across configured roots while keeping original ownership",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const roots = [path.join(dir, "first"), path.join(dir, "second")];
        for (const [index, root] of roots.entries()) {
          yield* fileSystem.makeDirectory(root);
          yield* seedDatabase(path.join(root, `session-${index}.db`), (db) =>
            Effect.gen(function* () {
              yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
              for (const identity of [7, 12]) {
                const usage = [
                  ...protoNumber(1, 246),
                  ...protoNumber(2, index === 0 ? 100 : 150),
                  ...protoText(11, `response-${index}-${identity}`),
                  ...protoText(identity, `shared-${identity}`),
                ];
                yield* db.run("INSERT INTO steps VALUES (?, ?)", [
                  identity,
                  new Uint8Array(protoBytes(9, usage)),
                ]);
              }
            }),
          );
        }
        const result = yield* readAntigravityUsage(roots, 0);
        assert.deepStrictEqual(result.errors, []);
        assert.strictEqual(result.files.length, 2);
        assert.strictEqual(result.files[0]?.root, roots[0]);
        assert.strictEqual(result.files[0]?.records.length, 2);
        assert.strictEqual(result.files[1]?.records.length, 0);
        assert.deepStrictEqual(
          result.files[0]?.records.map((record) => record.totals.uncachedInputTokens),
          [150, 150],
        );
        assert.isTrue(result.files[0]?.records.every((record) => record.sessionId === "session-0"));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("upgrades Antigravity fallback timestamps before applying the date window", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      for (const fallback of ["mtime", "trajectory"]) {
        const file = path.join(dir, `${fallback}.db`);
        yield* seedDatabase(file, (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            if (fallback === "trajectory") {
              yield* db.exec("CREATE TABLE trajectory_metadata_blob (data BLOB)");
              yield* db.run("INSERT INTO trajectory_metadata_blob VALUES (?)", [
                new Uint8Array(protoBytes(2, protoNumber(1, 1780000200))),
              ]);
            }
            for (const [index, seconds] of [1780000000, 1780000200].entries()) {
              const usage = [...protoNumber(2, 10), ...protoText(11, `${fallback}-${index}`)];
              yield* db.run("INSERT INTO steps VALUES (?, ?)", [
                index,
                new Uint8Array(protoBytes(9, usage)),
              ]);
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                index,
                new Uint8Array(
                  protoBytes(1, [
                    ...protoBytes(4, usage),
                    ...protoBytes(9, protoBytes(4, protoNumber(1, seconds))),
                  ]),
                ),
              ]);
            }
          }),
        );
        yield* fileSystem.utimes(file, 1780000000, 1780000000);
      }
      const result = yield* readAntigravityUsage(dir, 1780000100000);
      assert.deepStrictEqual(result.errors, []);
      const read = records(result);
      assert.strictEqual(read.length, 2);
      assert.deepStrictEqual(
        read.map((record) => record.timestampMs),
        [1780000200000, 1780000200000],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  const antigravityGeneration = (responseId: string) =>
    new Uint8Array(
      protoBytes(1, [
        ...protoBytes(4, [
          ...protoNumber(2, 100),
          ...protoNumber(3, 40),
          ...protoText(11, responseId),
        ]),
        ...protoText(19, "Gemini 3 Pro"),
        ...protoBytes(9, protoBytes(4, protoNumber(1, 1780000000))),
      ]),
    );

  it.effect("rereads only the Antigravity database that created or updated a WAL", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* tempDir;
      const path = pathService.join(dir, "session-1.db");
      const unchangedPath = pathService.join(dir, "a", "session-0.db");
      const cache = makeAntigravityUsageCache();
      const insert = (
        db: Effect.Success<ReturnType<typeof openDatabase>>,
        idx: number,
        id: string,
      ) => db.run("INSERT INTO gen_metadata VALUES (?, ?)", [idx, antigravityGeneration(id)]);
      yield* seedDatabase(path, (db) =>
        db.exec("CREATE TABLE gen_metadata (idx INTEGER, data BLOB)").pipe(Effect.asVoid),
      );
      yield* fs.makeDirectory(pathService.dirname(unchangedPath));
      yield* fs.copyFile(path, unchangedPath);
      yield* seedDatabase(unchangedPath, (db) => insert(db, 0, "other").pipe(Effect.asVoid));
      const cold = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(cold.errors, []);
      assert.deepStrictEqual(
        records(cold).map((record) => record.dedupeKey),
        ["antigravity:11:other"],
      );
      const unchanged = cache.get(unchangedPath);
      const cached = cache.get(path);
      assert.isDefined(unchanged);
      assert.isDefined(cached);
      assert.deepStrictEqual(yield* readAntigravityUsage(dir, 0, cache), cold);
      assert.strictEqual(cache.get(path), cached);
      assert.isFalse(yield* fs.exists(`${path}-wal`));

      const db = yield* openDatabase(path);
      yield* db.exec("PRAGMA journal_mode = WAL");
      yield* db.exec("PRAGMA wal_autocheckpoint = 0");
      yield* insert(db, 0, "r-1");
      assert.isTrue(yield* fs.exists(`${path}-wal`));
      const first = yield* readAntigravityUsage(dir, 0, cache);
      assert.strictEqual(records(first).length, 2);
      assert.strictEqual(cache.get(unchangedPath), unchanged);

      const before = yield* Effect.promise(() => NodeFSP.stat(path));
      yield* insert(db, 1, "r-2");
      const after = yield* Effect.promise(() => NodeFSP.stat(path));
      assert.strictEqual(after.size, before.size);
      assert.strictEqual(after.mtimeMs, before.mtimeMs);

      const next = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(
        records(next).map((record) => record.dedupeKey),
        ["antigravity:11:other", "antigravity:11:r-1", "antigravity:11:r-2"],
      );
      assert.strictEqual(cache.get(unchangedPath), unchanged);
      assert.deepStrictEqual(next, yield* readAntigravityUsage(dir, 0));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("shares matching windows and rediscovers renamed and removed instance histories", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = yield* tempDir;
      const profiles = path.join(stateDir, "providers", "antigravity");
      const older = path.join(profiles, "old");
      const newer = path.join(profiles, "renamed");
      const acp = path.join(older, "antigravity-acp");
      const dataDir = path.join(stateDir, "external");
      yield* fs.makeDirectory(acp, { recursive: true });
      yield* seedDatabase(path.join(acp, "session.db"), (db) =>
        Effect.gen(function* () {
          yield* db.exec("CREATE TABLE gen_metadata (idx INTEGER, data BLOB)");
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [0, antigravityGeneration("r")]);
        }),
      );
      yield* fs.utimes(path.join(acp, "session.db"), 1_781_000_000, 1_781_000_000);
      let discoveryCount = 0;
      const countedFs = FileSystem.FileSystem.of({
        ...fs,
        readDirectory: (dir, options) =>
          Effect.sync(() => {
            if (dir === profiles) discoveryCount++;
          }).pipe(Effect.andThen(fs.readDirectory(dir, options))),
      });
      const run = Effect.gen(function* () {
        const { scan } = yield* AntigravityUsage.AntigravityUsage;
        const instance = {
          instanceId: ProviderInstanceId.make("old"),
          config: undefined,
          environment: { ANTIGRAVITY_DATA_DIR: dataDir },
          configured: true,
        };
        const initial = { instances: [instance], windowStartMs: 0 };
        const [a, b] = yield* Effect.all([scan(initial), scan(initial)], { concurrency: 2 });
        assert.strictEqual(discoveryCount, 1);
        assert.deepStrictEqual(a, b);
        assert.strictEqual(a.find((source) => source.dir === acp)?.files?.[0]?.records.length, 1);

        yield* fs.rename(older, newer);
        const renamed = {
          ...initial,
          instances: [{ ...instance, instanceId: ProviderInstanceId.make("renamed") }],
        };
        const [full, narrow] = yield* Effect.all(
          [scan(renamed), scan({ ...renamed, windowStartMs: 1_781_000_000_000 })],
          { concurrency: 2 },
        );
        const moved = path.join(newer, "antigravity-acp");
        assert.strictEqual(discoveryCount, 3);
        assert.strictEqual(
          full.find((source) => source.dir === moved)?.files?.[0]?.records.length,
          1,
        );
        assert.strictEqual(
          narrow.find((source) => source.dir === moved)?.files?.[0]?.records.length,
          0,
        );
        assert.isFalse(full.some((source) => source.dir === acp));
        const removed = yield* scan({ instances: [], windowStartMs: 0 });
        assert.deepStrictEqual(
          removed.find((source) => source.dir === moved),
          full.find((source) => source.dir === moved),
        );
        yield* fs.remove(newer, { recursive: true });
        assert.deepStrictEqual(yield* scan({ instances: [], windowStartMs: 0 }), []);
      });
      const layer = AntigravityUsage.layer.pipe(
        Layer.provide([
          Layer.succeed(FileSystem.FileSystem, countedFs),
          NodeCrypto.layer,
          Layer.mock(ProviderHost.ProviderHost)({
            paths: {
              cwd: stateDir,
              baseDir: stateDir,
              stateDir,
              providerStatusCacheDir: stateDir,
              attachmentsDir: stateDir,
            },
            settings: {
              get: Effect.succeed(DEFAULT_SERVER_SETTINGS),
              withSnapshot: (use) => use(DEFAULT_SERVER_SETTINGS),
              changes: Stream.empty,
              subscribe: Effect.succeed(Stream.empty),
            },
            resolveAttachmentPath: () => null,
          }),
        ]),
      );
      yield* run.pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reads Antigravity step-only stores, skips index files and reports malformed databases",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        // agy 1.5.x keeps this index beside its conversations; it is not a conversation store.
        yield* seedDatabase(path.join(dir, "conversation_summaries.db"), (db) =>
          db.exec(
            "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, step_count INTEGER)",
          ),
        );
        yield* seedDatabase(path.join(dir, "steps.db"), (db) =>
          Effect.gen(function* () {
            yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
            const usage = [...protoNumber(1, 246), ...protoNumber(2, 10), ...protoNumber(3, 5)];
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([
                ...protoBytes(9, usage),
                ...protoBytes(8, protoNumber(1, 1780000000)),
              ]),
            ]);
          }),
        );
        yield* fileSystem.writeFileString(path.join(dir, "broken.db"), "not a sqlite database");
        const result = yield* readAntigravityUsage(dir, 0);
        assert.deepStrictEqual(result.errors, [path.join(dir, "broken.db")]);
        assert.strictEqual(records(result)[0]?.model, "gemini-2.5-pro");
        assert.strictEqual(records(result)[0]?.totals.outputTokens, 5);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("ignores large values in unused Antigravity protobuf fields", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "large-varint.db"), (db) =>
        Effect.gen(function* () {
          yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
          const unusedField = [...protoNumber(99, 0).slice(0, -1), ...Array(9).fill(0xff), 0x01];
          const usage = [...protoNumber(1, 246), ...protoNumber(2, 10), ...unusedField];
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(9, usage)),
          ]);
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.strictEqual(records(result)[0]?.totals.uncachedInputTokens, 10);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  const stepUsage = (responseId: string) =>
    new Uint8Array(protoBytes(9, [...protoNumber(2, 10), ...protoText(11, responseId)]));

  it.effect("returns Antigravity records in idx order however the rows are stored", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "session-1.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          yield* db.exec("BEGIN");
          for (let idx = 99; idx >= 0; idx--) {
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [idx, stepUsage(`s-${idx}`)]);
          }
          for (const idx of [1, 0]) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              antigravityGeneration(`g-${idx}`),
            ]);
          }
          yield* db.exec("COMMIT");
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map((record) => record.dedupeKey),
        [
          ...Array.from({ length: 100 }, (_, idx) => `antigravity:11:s-${idx}`),
          "antigravity:11:g-0",
          "antigravity:11:g-1",
        ],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("evicts the least recently used entries from the Antigravity usage cache when bounded", () => {
    const cache = makeAntigravityUsageCache();
    const empty = { fingerprint: "fp", data: null };
    setBoundedAntigravityUsageCacheEntry(cache, "a.db", empty, 2);
    setBoundedAntigravityUsageCacheEntry(cache, "b.db", empty, 2);
    setBoundedAntigravityUsageCacheEntry(cache, "a.db", empty, 2);
    setBoundedAntigravityUsageCacheEntry(cache, "c.db", empty, 2);
    assert.deepStrictEqual([...cache.keys()], ["a.db", "c.db"]);
  });

  it.effect("retains and reuses more than 128 cached databases across repeated scans", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      const template = path.join(dir, "session-000.db");
      yield* seedDatabase(template, (db) =>
        Effect.gen(function* () {
          yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            0,
            new Uint8Array(
              protoBytes(9, [...protoNumber(1, 246), ...protoNumber(2, 10), ...protoNumber(3, 5)]),
            ),
          ]);
        }),
      );
      const count = 140;
      for (let index = 1; index < count; index++) {
        yield* fileSystem.copyFile(
          template,
          path.join(dir, `session-${String(index).padStart(3, "0")}.db`),
        );
      }

      assert.isAtLeast(MAX_ANTIGRAVITY_USAGE_CACHE_ENTRIES, 2048);
      const cache = makeAntigravityUsageCache();
      const first = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(first.errors, []);
      assert.strictEqual(records(first).length, count);
      assert.strictEqual(cache.size, count);

      const snapshotBeforeSecondScan = new Map(cache);
      let freshlyStored = 0;
      const originalSet = cache.set.bind(cache);
      cache.set = (key, value) => {
        if (snapshotBeforeSecondScan.get(key) !== value) freshlyStored += 1;
        return originalSet(key, value);
      };

      const second = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(second.errors, []);
      assert.strictEqual(records(second).length, count);
      assert.strictEqual(cache.size, count);
      assert.strictEqual(freshlyStored, 0);

      const added = path.join(dir, "session-new.db");
      yield* fileSystem.copyFile(template, added);
      yield* fileSystem.writeFileString(path.join(dir, "unrelated.log"), "ignored");
      yield* fileSystem.remove(template);
      const incremental = yield* readAntigravityUsage([dir, dir], 0, cache);
      assert.deepStrictEqual(incremental.errors, []);
      assert.strictEqual(records(incremental).length, count);
      assert.strictEqual(cache.size, count);
      assert.strictEqual(freshlyStored, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "skips opening databases older than the date window while respecting fresh WAL mtimes and later full scans",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const sinceSeconds = 1_780_000_000;
        const sinceMs = sinceSeconds * 1000;
        const oldSeconds = sinceSeconds - 600;
        const freshSeconds = sinceSeconds + 60;

        // A corrupt file older than sinceMs proves the reader never opens skipped databases.
        const corruptOld = path.join(dir, "corrupt-old.db");
        yield* fileSystem.writeFileString(corruptOld, "not a sqlite database");
        yield* fileSystem.utimes(corruptOld, oldSeconds, oldSeconds);

        const validOld = path.join(dir, "valid-old.db");
        yield* seedDatabase(validOld, (db) =>
          Effect.gen(function* () {
            yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([
                ...protoBytes(9, [...protoNumber(1, 246), ...protoNumber(2, 25)]),
                ...protoBytes(8, protoNumber(1, oldSeconds)),
              ]),
            ]);
          }),
        );
        yield* fileSystem.utimes(validOld, oldSeconds, oldSeconds);

        const walFresh = path.join(dir, "wal-fresh.db");
        const db = yield* openDatabase(walFresh);
        yield* db.exec("PRAGMA journal_mode = WAL");
        yield* db.exec("PRAGMA wal_autocheckpoint = 0");
        yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
        yield* db.run("INSERT INTO steps VALUES (?, ?)", [
          0,
          new Uint8Array([
            ...protoBytes(9, [...protoNumber(1, 246), ...protoNumber(2, 40)]),
            ...protoBytes(8, protoNumber(1, freshSeconds)),
          ]),
        ]);
        yield* fileSystem.utimes(walFresh, oldSeconds, oldSeconds);
        yield* fileSystem.utimes(`${walFresh}-wal`, freshSeconds, freshSeconds);

        const cache = makeAntigravityUsageCache();
        const windowed = yield* readAntigravityUsage(dir, sinceMs, cache);
        assert.deepStrictEqual(windowed.errors, []);
        assert.deepStrictEqual(
          records(windowed).map((record) => [record.sessionId, record.totals.uncachedInputTokens]),
          [["wal-fresh", 40]],
        );
        assert.strictEqual(cache.size, 1);

        yield* fileSystem.remove(corruptOld);
        const full = yield* readAntigravityUsage(dir, 0, cache);
        const narrowed = yield* readAntigravityUsage(dir, sinceMs, cache);
        assert.deepStrictEqual(narrowed, windowed);
        assert.deepStrictEqual(full.errors, []);
        assert.deepStrictEqual(
          records(full).map((record) => [record.sessionId, record.totals.uncachedInputTokens]),
          [
            ["valid-old", 25],
            ["wal-fresh", 40],
          ],
        );
        assert.strictEqual(cache.size, 2);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
