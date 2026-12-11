#!/usr/bin/env node
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import {
  compareVersions,
  glimmerRepoRoot,
  GlimmerScriptError,
  runGlimmerCommand,
} from "./lib/glimmer-release-common.ts";

const platforms: Readonly<Record<string, string>> = {
  exe: "win",
  msi: "win",
  msix: "win",
  apk: "android",
  idsig: "android",
  ipa: "ios",
  dmg: "mac",
  pkg: "mac",
  deb: "linux",
  rpm: "linux",
  appimage: "linux",
  zip: "archive",
};

export function expiredGlimmerInstallers(names: ReadonlyArray<string>, keep: number) {
  const groups = new Map<string, Map<string, string[]>>();
  for (const name of names) {
    const match = /^(.*?)v(\d+\.\d+\.\d+)(?!\.\d)(?=[-_. ])[^/]*\.([a-z0-9]+)$/iu.exec(name);
    if (!match) continue;
    const [, product, rawVersion, extension] = match;
    const platform = platforms[extension!.toLowerCase()];
    if (!platform) continue;
    const parts = rawVersion!.split(".").map(Number);
    if (parts.some((part) => !Number.isSafeInteger(part) || part > 2_147_483_647)) continue;
    const version = parts.join(".");
    const groupName = `${product!.replace(/[-_ ]+$/u, "").toLowerCase()}:${platform}`;
    const versions = groups.get(groupName) ?? new Map<string, string[]>();
    const files = versions.get(version) ?? [];
    files.push(name);
    versions.set(version, files);
    groups.set(groupName, versions);
  }
  return [...groups.values()].flatMap((versions) =>
    [...versions.keys()]
      .sort((a, b) => compareVersions(b, a))
      .slice(keep)
      .flatMap((version) => versions.get(version)!),
  );
}

export const pruneGlimmerOldReleases = Effect.fn("Glimmer.prune")(function* (
  directory: string,
  keep: number,
  dryRun: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stat = yield* fs.lstat(directory).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );
  if (stat === null) return;
  if (stat.type !== "Directory") {
    return yield* new GlimmerScriptError({ message: `归档路径必须是普通目录：${directory}` });
  }
  const entries = yield* fs.readDirectoryEntries(directory);
  for (const name of expiredGlimmerInstallers(
    entries.filter(({ type }) => type === "File").map(({ name }) => name),
    keep,
  )) {
    const file = path.join(directory, name);
    if (!dryRun) yield* fs.remove(file);
    yield* Console.log(dryRun ? `将删除 ${file}` : `已删除 ${file}`);
  }
});

const cli = Command.make("prune-glimmer-old-releases", {
  oldDir: Flag.String("old-dir").pipe(Flag.withDefault("release/Glimmer/old")),
  keep: Flag.Int("keep-versions").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 }))),
    Flag.withDefault(3),
  ),
  dryRun: Flag.Boolean("dry-run").pipe(Flag.withDefault(false), Flag.withAlias("what-if")),
}).pipe(
  Command.withHandler(({ oldDir, keep, dryRun }) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* glimmerRepoRoot;
      yield* pruneGlimmerOldReleases(path.resolve(root, oldDir), keep, dryRun);
    }),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
