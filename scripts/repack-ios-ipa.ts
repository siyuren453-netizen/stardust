#!/usr/bin/env node
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";
import {
  decodeJson,
  fields,
  glimmerAssetNames,
  glimmerRepoRoot,
  GlimmerScriptError,
  glimmerVersion,
  mobileBuildProgress,
  runGlimmerCommand,
  runTool,
} from "./lib/glimmer-release-common.ts";

const optionalPath = (name: string) => Flag.String(name).pipe(Flag.optional);
const hermesMagic = Buffer.from("c61fbc03c103191f", "hex");

const cli = Command.make("repack-ios-ipa", {
  baseIpa: optionalPath("base-ipa"),
  outIpa: optionalPath("out-ipa"),
  version: Flag.String("version").pipe(Flag.withDefault("")),
  skipBundle: Flag.Boolean("skip-bundle").pipe(Flag.withDefault(false)),
  bundlePath: optionalPath("bundle-path"),
  assetsDir: optionalPath("assets-dir"),
  resetCache: Flag.Boolean("reset-cache").pipe(Flag.withDefault(false)),
  tempDir: optionalPath("temp-dir"),
  keepTemp: Flag.Boolean("keep-temp").pipe(Flag.withDefault(false)),
}).pipe(
  Command.withHandler((options) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* glimmerRepoRoot;
      const home = yield* HostProcess.HomeDirectory;
      const platform = yield* HostProcess.Platform;
      const environment = yield* HostProcess.Environment;
      const version = yield* glimmerVersion(options.version.trim().replace(/^v/u, ""));
      const explicitBase = Option.getOrUndefined(options.baseIpa);
      const explicitBundle = Option.getOrUndefined(options.bundlePath);
      if (options.skipBundle && !explicitBundle)
        return yield* new GlimmerScriptError({ message: "--skip-bundle 需要提供 --bundle-path。" });
      const baseName = "Glimmer-iOS-unsigned.ipa";
      const downloads = path.join(home, "Downloads");
      const downloadEntries = explicitBase
        ? []
        : yield* fs.readDirectoryEntries(downloads).pipe(Effect.orElseSucceed(() => []));
      const baseCandidates = explicitBase
        ? [path.resolve(root, explicitBase)]
        : [
            path.join(root, "build", "base", baseName),
            path.join(root, ".build", "base", baseName),
            ...downloadEntries
              .filter(
                ({ name, type }) => type === "Directory" && name.startsWith("Glimmer-iOS-unsigned"),
              )
              .map(({ name }) => path.join(downloads, name, baseName)),
            path.join(downloads, baseName),
          ];
      const base = yield* Effect.findFirst(baseCandidates, (candidate) =>
        fs.stat(candidate).pipe(
          Effect.map((stat) => stat.type === "File"),
          Effect.orElseSucceed(() => false),
        ),
      );
      if (Option.isNone(base))
        return yield* new GlimmerScriptError({ message: "找不到基座 IPA，请用 --base-ipa 指定。" });
      const output = path.resolve(
        root,
        Option.getOrUndefined(options.outIpa) ??
          path.join("release", "Glimmer", glimmerAssetNames(version).ios),
      );
      if (yield* fs.exists(output)) {
        const realOutput = yield* fs.realPath(output);
        const realBase = yield* fs.realPath(base.value);
        if (realOutput.toLowerCase() === realBase.toLowerCase())
          return yield* new GlimmerScriptError({ message: "输出路径不能覆盖基座 IPA。" });
      }
      const tempRoot = Option.map(options.tempDir, (dir) => path.resolve(root, dir));
      if (Option.isSome(tempRoot)) yield* fs.makeDirectory(tempRoot.value, { recursive: true });
      const tempOptions = Option.isSome(tempRoot)
        ? { directory: tempRoot.value, prefix: "glimmer-ios-" }
        : { prefix: "glimmer-ios-" };
      const temp = yield* options.keepTemp
        ? fs.makeTempDirectory(tempOptions)
        : fs.makeTempDirectoryScoped(tempOptions);
      if (options.keepTemp) yield* Console.log(`临时文件目录：${temp}`);
      const python = platform === "win32" ? "python" : "python3";
      const repacker = path.join(root, "scripts", "repack-ios-ipa.py");
      const baseArgs = [repacker, "--base-ipa", base.value];
      const { stdout } = yield* runTool(python, [...baseArgs, "--print-app-info"]);
      const info = fields(yield* decodeJson(stdout));
      const mobile = path.join(root, "apps", "mobile");
      const raw = explicitBundle
        ? path.resolve(root, explicitBundle)
        : path.join(temp, "main.raw.jsbundle");
      let assets = Option.map(options.assetsDir, (dir) => path.resolve(root, dir)).pipe(
        Option.getOrUndefined,
      );

      const progress = yield* mobileBuildProgress(root, "ios", version);
      if (!explicitBundle) {
        yield* progress(20, "生成 iOS 应用代码和资源");
        const assetsParent = path.join(temp, "staging");
        yield* fs.makeDirectory(assetsParent, { recursive: true });
        yield* runTool(
          "node",
          [
            path.join(mobile, "node_modules", "expo", "bin", "cli"),
            "export:embed",
            "--entry-file",
            "index.ts",
            "--platform",
            "ios",
            "--dev",
            "false",
            "--minify",
            "false",
            "--bundle-output",
            raw,
            "--assets-dest",
            assetsParent,
            ...(options.resetCache ? ["--reset-cache"] : []),
          ],
          {
            cwd: mobile,
            stream: true,
            env: {
              APP_VARIANT: "production",
              NODE_OPTIONS: environment.NODE_OPTIONS || "--max-old-space-size=6144",
              T3CODE_MOBILE_VERSION: version,
              T3CODE_IOS_PERSONAL_TEAM: environment.T3CODE_IOS_PERSONAL_TEAM || "1",
              T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID:
                environment.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID ||
                (typeof info.bundle_id === "string" && info.bundle_id
                  ? info.bundle_id
                  : "com.siyu.glimmer"),
            },
          },
        );
        assets ??= path.join(assetsParent, "assets");
      }
      const header = yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(raw);
          return Option.getOrUndefined(yield* file.readAlloc(hermesMagic.length));
        }),
      );

      let bundle = raw;
      if (!header || !Buffer.from(header).equals(hermesMagic)) {
        yield* progress(60, "编译 iOS 应用字节码");
        const binaryParts =
          platform === "win32"
            ? ["win64-bin", "hermesc.exe"]
            : platform === "darwin"
              ? ["osx-bin", "hermesc"]
              : ["linux64-bin", "hermesc"];
        const compiler =
          environment.HERMES_CLI_PATH?.trim() ||
          (yield* runTool(
            "node",
            [
              "-e",
              `
        const path = require('node:path');
        const rn = path.dirname(require.resolve('react-native/package.json'));
        const hc = path.dirname(require.resolve('hermes-compiler/package.json', { paths: [rn] }));
        process.stdout.write(path.join(hc, 'hermesc', ...process.argv.slice(1)));
      `,
              ...binaryParts,
            ],
            { cwd: mobile },
          )).stdout;
        const versionOutput = yield* runTool(compiler, ["--version"]);
        const hbc = /HBC bytecode version:\s*(\d+)/iu.exec(
          `${versionOutput.stdout}\n${versionOutput.stderr}`,
        )?.[1];
        if (hbc && Number(hbc) !== info.hbc_version)
          return yield* new GlimmerScriptError({
            message: "本地 Hermes 编译器与基座 IPA 的字节码版本不同。",
          });
        bundle = path.join(temp, "main.jsbundle");
        yield* runTool(compiler, ["-emit-binary", "-O", "-out", bundle, raw], { stream: true });
      }
      yield* progress(85, "重打包并校验 iOS 安装包");
      yield* fs.makeDirectory(path.dirname(output), { recursive: true });
      yield* runTool(
        python,
        [
          ...baseArgs,
          "--bundle",
          bundle,
          "--out-ipa",
          output,
          ...(assets ? ["--assets-dir", assets] : []),
          "--version",
          version,
        ],
        { stream: true },
      );
      yield* progress(100, "打包完成", output);
      yield* Console.log(`iOS 安装包已生成：${output}`);
    }).pipe(Effect.scoped),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
