// @effect-diagnostics nodeBuiltinImport:off -- Stores fingerprints of existing allowlist entries.
import * as NodeCrypto from "node:crypto";

import { it } from "@effect/vitest";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import allowlist from "../oxlint-plugin-t3code/rules/cjk-allowlist.json" with { type: "json" };
import baseline from "./tech-debt-ratchet-baseline.json" with { type: "json" };

const SUPPRESSION = String.raw`(//|/\*|<!--|^[[:space:]]*\*)[[:space:]]*oxlint-disable(-next-line|-line)?([[:space:]]|$|\*/)`;
const SOURCE = /\.(?:[cm]?[jt]sx?|astro|vue|svelte)$/u;
const CUSTOM_SOURCE = /\.tsx?$/u;
const TEST_FILE = /\.(?:test|browser\.test)\.tsx?$/u;
const SUPPRESSION_LIMIT = 1243;
const ALLOWLIST_LIMIT = 101;
const CUSTOM_MODULE_LINE_LIMIT = 1000;
const CUSTOM_MODULE_DIRS = [
  "apps/server/src/custom",
  "apps/web/src/custom",
  "apps/mobile/src/custom",
  "apps/mobile/src/features/assistants",
  "apps/mobile/src/features/board",
] as const;

it.live("keeps source lint debt within the existing limits", () =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const grep = yield* spawner.spawn(
      ChildProcess.make(
        "git",
        [
          "-c",
          "core.quotePath=false",
          "grep",
          "--untracked",
          "--full-name",
          "--no-color",
          "-InoE",
          SUPPRESSION,
          "--",
          "apps",
          "packages",
          "scripts",
          "native",
          "oxlint-plugin-t3code",
          ".github",
          "evals",
          "infra",
          "packaging",
          "stardust-kit",
          "vite.config.ts",
        ],
        { cwd: `${import.meta.dirname}/..`, stderr: "inherit" },
      ),
    );
    const [output, exitCode] = yield* Effect.all(
      [Stream.mkString(Stream.decodeText(grep.stdout)), grep.exitCode],
      { concurrency: "unbounded" },
    );
    expect(exitCode, "Git 无法扫描源码中的 oxlint-disable。").toBeLessThanOrEqual(1);
    const locations = new Map<string, string[]>();
    for (const line of output.split(/\r?\n/u)) {
      const [path, number] = line.split(":", 2);
      if (path === undefined || number === undefined || !SOURCE.test(path)) continue;
      const occurrences = locations.get(path) ?? [];
      occurrences.push(`${path}:${number}`);
      locations.set(path, occurrences);
    }
    const suppressionBaseline: Readonly<Record<string, number>> = baseline.suppressions;
    const suppressionCount = Array.from(locations.values()).reduce(
      (sum, rows) => sum + rows.length,
      0,
    );
    const suppressionChanges = Array.from(locations).flatMap(([path, rows]) => {
      const limit = suppressionBaseline[path] ?? 0;
      return rows.length > limit ? [`${path} (${rows.length}/${limit}): ${rows.join(", ")}`] : [];
    });

    const allowlistBaseline: Readonly<Record<string, number>> = baseline.allowlist;
    const seen = new Set<string>();
    const allowlistChanges = allowlist.flatMap(({ path, kind, text, count }, index) => {
      const key = NodeCrypto.createHash("sha256")
        .update(JSON.stringify([path, kind, text]))
        .digest("hex")
        .slice(0, 16);
      const limit = allowlistBaseline[key] ?? 0;
      const duplicate = seen.has(key);
      seen.add(key);
      return duplicate || count > limit || limit === 0
        ? [`第 ${index + 1} 项 ${path} (${kind}, ${count}/${limit}): ${JSON.stringify(text)}`]
        : [];
    });

    expect(
      suppressionCount <= SUPPRESSION_LIMIT &&
        allowlist.length <= ALLOWLIST_LIMIT &&
        suppressionChanges.length === 0 &&
        allowlistChanges.length === 0,
      [
        `oxlint-disable 当前 ${suppressionCount} 处，上限 ${SUPPRESSION_LIMIT} 处。`,
        `cjk-allowlist.json 当前 ${allowlist.length} 项，上限 ${ALLOWLIST_LIMIT} 项。`,
        "新增位置或超出上限的文件如下。",
        ...suppressionChanges,
        ...allowlistChanges,
        "请直接修复问题而非新增 oxlint-disable 或放宽白名单。",
      ].join("\n"),
    ).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps custom core modules within the line-count limit", () =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.resolve(import.meta.dirname, "..");
    const ls = yield* spawner.spawn(
      ChildProcess.make(
        "git",
        [
          "-c",
          "core.quotePath=false",
          "ls-files",
          "--cached",
          "--others",
          "--exclude-standard",
          "--",
          ...CUSTOM_MODULE_DIRS,
        ],
        { cwd: root, stderr: "inherit" },
      ),
    );
    const [output, exitCode] = yield* Effect.all(
      [Stream.mkString(Stream.decodeText(ls.stdout)), ls.exitCode],
      { concurrency: "unbounded" },
    );
    expect(exitCode, "Git 无法列出自研核心模块文件。").toBe(0);

    const lineBaseline: Readonly<Record<string, number>> = baseline.customMaxLines;
    const files = output
      .split(/\r?\n/u)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && CUSTOM_SOURCE.test(entry) && !TEST_FILE.test(entry));

    const violations: string[] = [];
    for (const relativePath of files) {
      const content = yield* fs.readFileString(path.join(root, relativePath));
      const lines =
        content.length === 0 ? 0 : content.replace(/\r?\n$/u, "").split(/\r?\n/u).length;
      const limit = lineBaseline[relativePath] ?? CUSTOM_MODULE_LINE_LIMIT;
      if (lines > limit) {
        violations.push(`${relativePath} (${lines} 行 / 上限 ${limit} 行)`);
      }
    }

    expect(
      violations,
      [
        `自研目录新增或已拆分模块默认上限为 ${CUSTOM_MODULE_LINE_LIMIT} 行，存量超长文件只许减不许增。`,
        "以下文件超出上限：",
        ...violations,
        "请按职责拆分成独立子模块，不要放宽 scripts/tech-debt-ratchet-baseline.json 的行数基线。",
      ].join("\n"),
    ).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
