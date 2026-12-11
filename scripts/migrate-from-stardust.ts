#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off -- SQLite's read-only probe checks the native server ownership lock.
import * as NodeSqlite from "node:sqlite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import { Command, Flag } from "effect/cli";
import {
  fields,
  glimmerHome,
  GlimmerScriptError,
  readJson,
  resolveUserPath,
  runGlimmerCommand,
  runTool,
} from "./lib/glimmer-release-common.ts";

const files = [
  "statev2.sqlite",
  "statev2.sqlite-wal",
  "settings.json",
  "client-settings.json",
  "desktop-settings.json",
  "keybindings.json",
  "keybindings-migrations",
];

const canonicalPath = Effect.fn("Glimmer.migrate.canonicalPath")(function* (input: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let candidate = yield* resolveUserPath(input);
  const missing: string[] = [];
  while (!(yield* fs.exists(candidate))) {
    const parent = path.dirname(candidate);
    if (parent === candidate)
      return yield* new GlimmerScriptError({ message: `找不到可用的父目录：${input}` });
    missing.unshift(path.basename(candidate));
    candidate = parent;
  }
  return path.join(yield* fs.realPath(candidate), ...missing);
});

const runningServer = Effect.fn("Glimmer.migrate.runningServer")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lock = path.join(dir, "server-owner.sqlite");
  if (yield* fs.exists(lock)) {
    const held = yield* Effect.try({
      try: () => {
        using db = new NodeSqlite.DatabaseSync(lock, { readOnly: true, timeout: 0 });
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        return false;
      },
      catch: () => new GlimmerScriptError({ message: "无法读取服务器占用锁。" }),
    }).pipe(Effect.orElseSucceed(() => true));
    if (held) return true;
  }
  const { pid } = fields(
    yield* readJson(path.join(dir, "server-runtime.json")).pipe(Effect.orElseSucceed(() => null)),
  );
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return false;
  return yield* Effect.sync(() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (cause) {
      return fields(cause).code !== "ESRCH";
    }
  });
});

const runningApps = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const { stdout } =
    platform === "win32"
      ? yield* runTool("tasklist.exe", ["/FO", "CSV", "/NH"])
      : yield* runTool("ps", ["-ax", "-o", "comm="]);
  const names = stdout.split(/\r?\n/u).map((line) => {
    const executable = platform === "win32" ? (line.match(/^"([^"]+)"/u)?.[1] ?? "") : line.trim();
    return (
      executable
        .split(/[\\/]/u)
        .at(-1)
        ?.replace(/\.exe$/iu, "")
        .toLowerCase() ?? ""
    );
  });
  return {
    glimmer: names.some((name) => ["glimmer", "stardustcustom", "微光"].includes(name)),
    original: names.some((name) =>
      /^(?:星尘|stardust|t3 code(?: \((?:alpha|beta|nightly)\))?)$/u.test(name),
    ),
  };
});

const assertPlainTree = Effect.fn("Glimmer.migrate.assertPlainTree")(function* (
  directory: string,
): Effect.fn.Return<void, GlimmerScriptError | PlatformError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const entry of yield* fs.readDirectoryEntries(directory)) {
    const child = path.join(directory, entry.name);
    if (entry.type === "Directory") yield* assertPlainTree(child);
    else if (entry.type !== "File")
      return yield* new GlimmerScriptError({ message: `迁移目录包含链接或特殊文件：${child}` });
  }
});

const cli = Command.make("migrate-from-stardust", {
  source: Flag.String("source-dir").pipe(Flag.optional),
  target: Flag.String("target-dir").pipe(Flag.optional),
  includeSecrets: Flag.Boolean("include-secrets").pipe(Flag.withDefault(false)),
  includeAttachments: Flag.Boolean("include-attachments").pipe(Flag.withDefault(false)),
  force: Flag.Boolean("force").pipe(Flag.withDefault(false)),
  dryRun: Flag.Boolean("dry-run").pipe(Flag.withDefault(false), Flag.withAlias("what-if")),
}).pipe(
  Command.withHandler((options) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* HostProcess.HomeDirectory;
      const defaultOriginal = path.join(home, ".t3");
      const originalOverride = Option.getOrUndefined(
        yield* Config.String("STARDUST_ORIGINAL_HOME").pipe(Config.option),
      );
      const target = yield* canonicalPath(
        Option.getOrUndefined(options.target) ?? path.join(yield* glimmerHome, "userdata"),
      );
      const original = yield* canonicalPath(originalOverride ?? defaultOriginal);
      const source = yield* canonicalPath(
        Option.getOrUndefined(options.source) ?? path.join(original, "userdata"),
      );
      const overlaps = (a: string, b: string) =>
        [
          path.relative(a.toLowerCase(), b.toLowerCase()),
          path.relative(b.toLowerCase(), a.toLowerCase()),
        ].some(
          (relative) =>
            !relative ||
            (!path.isAbsolute(relative) &&
              relative !== ".." &&
              !relative.startsWith(`..${path.sep}`)),
        );
      if (
        overlaps(source, target) ||
        overlaps(yield* canonicalPath(defaultOriginal), target) ||
        overlaps(original, target)
      ) {
        return yield* new GlimmerScriptError({
          message: "目标与原版数据目录重叠，请选择独立目录。",
        });
      }
      const apps = yield* runningApps;
      if (apps.glimmer || (yield* runningServer(target)))
        return yield* new GlimmerScriptError({ message: "目标微光仍在运行，请完全退出后再迁移。" });
      if (apps.original || (yield* runningServer(source))) {
        if (!options.force)
          return yield* new GlimmerScriptError({
            message: "原版星尘仍在运行，请完全退出后再迁移。",
          });
        yield* Console.warn("原版仍在运行，强制复制可能得到不完整的数据库快照。");
      }

      const sourceEntries = yield* fs.readDirectoryEntries(source);
      const targetEntries = yield* fs.readDirectoryEntries(target).pipe(
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound" ? Effect.succeed([]) : Effect.fail(error),
        }),
      );
      const directories = [
        "themes",
        ...(options.includeSecrets ? ["secrets"] : []),
        ...(options.includeAttachments ? ["attachments"] : []),
      ];
      const hasDatabase = sourceEntries.some(
        ({ name, type }) => name === "statev2.sqlite" && type === "File",
      );
      const selected = sourceEntries.filter(({ name, type }) =>
        files.includes(name)
          ? type === "File" && (name !== "statev2.sqlite-wal" || hasDatabase)
          : directories.includes(name) && type === "Directory",
      );
      if (selected.length === 0)
        return yield* new GlimmerScriptError({ message: `源目录没有可迁移的数据：${source}` });
      for (const { name, type } of selected) {
        if (type === "Directory") yield* assertPlainTree(path.join(source, name));
      }
      const copiedNames = new Set(selected.map(({ name }) => name));
      const staleWal = copiedNames.has("statev2.sqlite")
        ? [
            "statev2.sqlite-shm",
            ...(copiedNames.has("statev2.sqlite-wal") ? [] : ["statev2.sqlite-wal"]),
          ]
        : [];
      const changed = targetEntries.filter(
        ({ name }) => copiedNames.has(name) || staleWal.includes(name),
      );
      yield* Console.log(`从 ${source} 迁移到 ${target}：${[...copiedNames].join("、")}。`);
      if (options.dryRun) return;

      yield* fs.makeDirectory(target, { recursive: true });
      const backupParent = path.join(path.dirname(target), "backups");
      yield* fs.makeDirectory(backupParent, { recursive: true, mode: 0o700 });
      if ((yield* fs.lstat(backupParent)).type !== "Directory")
        return yield* new GlimmerScriptError({
          message: `备份路径必须是普通目录：${backupParent}`,
        });
      const backup = yield* fs.makeTempDirectory({ directory: backupParent, prefix: "migrate-" });
      yield* fs.chmod(backup, 0o700);
      yield* Console.log(`原目标备份目录：${backup}`);
      const staging = yield* fs.makeTempDirectoryScoped({ directory: target, prefix: ".migrate-" });
      for (const { name } of selected)
        yield* fs.copy(path.join(source, name), path.join(staging, name));
      if (yield* runningServer(target)) {
        return yield* new GlimmerScriptError({ message: "迁移期间目标微光已启动，已取消写入。" });
      }
      yield* Effect.gen(function* () {
        const saved: string[] = [];
        const installed: string[] = [];
        yield* Effect.gen(function* () {
          for (const { name } of changed) {
            yield* fs.rename(path.join(target, name), path.join(backup, name));
            saved.push(name);
          }
          for (const { name } of selected) {
            yield* fs.rename(path.join(staging, name), path.join(target, name));
            installed.push(name);
          }
        }).pipe(
          Effect.onError(() =>
            Effect.gen(function* () {
              for (const name of installed)
                yield* fs.rename(path.join(target, name), path.join(staging, name));
              for (const name of saved)
                yield* fs.rename(path.join(backup, name), path.join(target, name));
            }).pipe(Effect.orDie),
          ),
        );
      }).pipe(Effect.uninterruptible);
      yield* Console.log(`迁移完成，共复制 ${selected.length} 项。`);
    }).pipe(Effect.scoped),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
