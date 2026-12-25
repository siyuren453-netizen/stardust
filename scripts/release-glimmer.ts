#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off -- Detach the Windows updater.
import * as NodeChildProcess from "node:child_process";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Command, Flag } from "effect/cli";
import { fileHash, uploadGlimmerFiles } from "./glimmer-transfer-upload.ts";
import {
  compareVersions,
  decodeJson,
  encodeJson,
  fields,
  glimmerAssetNames,
  glimmerRepoRoot,
  GlimmerScriptError,
  glimmerVersion,
  readJson,
  releaseDirtyFiles,
  releaseNotes,
  runGlimmerCommand,
  runTool,
  shouldMarkLatest,
  uploadedAsset,
} from "./lib/glimmer-release-common.ts";
import { matchesWindowsVersion } from "./lib/glimmer-windows-version.mjs";
import { pruneGlimmerOldReleases } from "./prune-glimmer-old-releases.ts";

const branch = "my-custom";
const manifestPaths = [
  "apps/server/package.json",
  "apps/desktop/package.json",
  "apps/web/package.json",
  "packages/contracts/package.json",
];
const versionFile = "stardust.version.json";
const changelogFile = "GLIMMER_CHANGELOG.md";
const releaseFiles = [versionFile, changelogFile, ...manifestPaths];

const platforms = ["win", "mac", "android", "ios"] as const;
type Platform = (typeof platforms)[number];
type AssetKey = keyof ReturnType<typeof glimmerAssetNames>;
const cloudWorkflows = {
  win: {
    workflow: "glimmer-windows-setup.yml",
    title: "Glimmer Windows",
    artifact: "Glimmer-Windows-setup",
  },
  mac: { workflow: "glimmer-macos-dmg.yml", title: "Glimmer macOS", artifact: "Glimmer-macOS-dmg" },
  android: {
    workflow: "glimmer-android-apk.yml",
    title: "Glimmer Android release",
    artifact: "Glimmer-Android-apk-release",
  },
  ios: {
    workflow: "glimmer-ios-ipa.yml",
    title: "Glimmer iOS release",
    artifact: "Glimmer-iOS-unsigned-release",
  },
} as const;

const rows = (value: unknown) => (Array.isArray(value) ? value.map(fields) : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const windowsProductVersion = (version: string, file: string) =>
  runTool(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "(Get-Item -LiteralPath $env:GLIMMER_VERSION_CHECK_PATH).VersionInfo.ProductVersion",
    ],
    { env: { GLIMMER_VERSION_CHECK_PATH: file } },
  ).pipe(
    Effect.flatMap(({ stdout }) =>
      stdout === version || stdout === `${version}.0`
        ? Effect.void
        : new GlimmerScriptError({ message: `Windows 产物版本与 v${version} 不符。` }),
    ),
  );

const copyVerified = Effect.fn("Glimmer.release.copyVerified")(function* (
  from: string,
  to: string,
  hash: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const temporary = `${to}.${yield* random.uuidV4()}.tmp`;
  yield* Effect.gen(function* () {
    yield* fs.copyFile(from, temporary);
    if ((yield* fileHash(temporary)) !== hash)
      return yield* new GlimmerScriptError({ message: `保存后的文件校验值与原产物不符：${to}` });
    yield* fs.rename(temporary, to);
  }).pipe(Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)));
});

const archivePrevious = Effect.fn("Glimmer.release.archive")(function* (
  directory: string,
  version: string,
  names: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const archive = path.join(directory, "old");
  const variants = names.map((name) => name.split(`v${version}`));
  for (const { name, type } of yield* fs.readDirectoryEntries(directory)) {
    if (type !== "File") continue;
    const oldVersion = name.match(/v(\d+\.\d+\.\d+)/u)?.[1];
    if (
      !oldVersion ||
      compareVersions(oldVersion, version) >= 0 ||
      !variants.some(([prefix, suffix]) => name === `${prefix}v${oldVersion}${suffix}`)
    )
      continue;
    yield* fs.makeDirectory(archive, { recursive: true });
    if ((yield* fs.lstat(archive)).type !== "Directory") {
      return yield* new GlimmerScriptError({ message: `归档路径必须是普通目录：${archive}` });
    }
    const destination = path.join(archive, name);
    const ext = path.extname(name);
    const target = (yield* fs.exists(destination))
      ? path.join(archive, `${path.basename(name, ext)}-${yield* random.uuidV4()}${ext}`)
      : destination;
    yield* fs.rename(path.join(directory, name), target);
  }
  yield* pruneGlimmerOldReleases(archive, 3, false);
});

const cli = Command.make("release-glimmer", {
  version: Flag.String("version").pipe(Flag.withDefault("")),
  platforms: Flag.String("platforms").pipe(Flag.withDefault(platforms.join(","))),
  dryRun: Flag.Boolean("dry-run").pipe(Flag.withDefault(false)),
  updateLocal: Flag.Boolean("update-local").pipe(Flag.withDefault(false)),
  skipTests: Flag.Boolean("skip-tests").pipe(Flag.withDefault(false)),
  localAndroid: Flag.Boolean("local-android").pipe(Flag.withDefault(false)),
  localMac: Flag.Boolean("local-mac").pipe(Flag.withDefault(false)),
  localIos: Flag.Boolean("local-ios").pipe(Flag.withDefault(false)),
  windowsArtifact: Flag.String("windows-artifact").pipe(
    Flag.optional,
    Flag.withDescription("需有本仓库当前提交的 GitHub 构建证明的 Windows 安装包路径。"),
  ),
}).pipe(
  Command.withHandler((options) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* glimmerRepoRoot;
      const host = yield* HostProcess.Platform;
      const hostEnv = yield* HostProcess.Environment;
      const windows = host === "win32";
      const desktopProductName = hostEnv.T3CODE_DESKTOP_PRODUCT_NAME?.trim() || "Glimmer";
      const command = (tool: string, args: ReadonlyArray<string>, stream = false) =>
        runTool(tool, args, { cwd: root, stream }).pipe(Effect.map(({ stdout }) => stdout));
      const git = (...args: string[]) => command("git", args);
      const gh = (...args: string[]) => command("gh", args);
      const version = yield* glimmerVersion(options.version);
      const currentVersion = yield* glimmerVersion();
      const tag = `v${version}`;
      const title = `微光 ${tag}`;
      if (compareVersions(version, currentVersion) < 0)
        return yield* new GlimmerScriptError({ message: `发版版本不能低于 ${currentVersion}。` });
      const selected = [
        ...new Set(options.platforms.split(",").map((value) => value.trim().toLowerCase())),
      ];
      if (
        !selected.every((value): value is Platform =>
          platforms.some((platform) => platform === value),
        )
      )
        return yield* new GlimmerScriptError({
          message: "发版平台必须是 win、mac、android 或 ios，以逗号分隔。",
        });

      const windowsArtifact = Option.getOrUndefined(options.windowsArtifact);
      if (options.updateLocal && (!windows || !selected.includes("win") || windowsArtifact))
        return yield* new GlimmerScriptError({
          message: "--update-local 需要在 Windows 上现场构建 Windows 便携版。",
        });
      const names = glimmerAssetNames(version);
      const keys: AssetKey[] = [
        ...selected,
        ...(selected.includes("mac") ? ["macZip" as const] : []),
      ];
      const mobilePlatforms = selected.filter(
        (platform) => platform === "android" || platform === "ios",
      );
      const notes = releaseNotes(yield* fs.readFileString(path.join(root, changelogFile)), version);
      if (typeof notes !== "string") return yield* notes;
      const origin = yield* git("remote", "get-url", "origin");
      const pushOrigin = yield* git("remote", "get-url", "--push", "origin");
      const repository =
        /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/u.exec(
          origin,
        )?.[1];
      if (!repository || origin !== pushOrigin)
        return yield* new GlimmerScriptError({
          message: "origin 的读取和推送地址须指向同一个 GitHub 仓库。",
        });
      const api = Effect.fn("Glimmer.release.github")(function* (
        endpoint: string,
        allowMissing = false,
      ) {
        const { code, stdout, stderr } = yield* runTool(
          "gh",
          ["api", `repos/${repository}${endpoint ? `/${endpoint}` : ""}`],
          {
            allowFailure: allowMissing,
          },
        );
        if (code === 0) return fields(yield* decodeJson(stdout));
        if (/\(HTTP 404\)\s*$/mu.test(stderr)) return {};
        return yield* new GlimmerScriptError({
          message: `无法读取 GitHub 发布资料（${endpoint}）。`,
        });
      });
      const currentBranch = yield* git("branch", "--show-current");
      const releaseRoot = path.join(root, "release");
      const releaseDir = path.join(releaseRoot, "Glimmer");
      const mobileDir = path.join(releaseRoot, "mobile");
      const mismatches = yield* Effect.filter(manifestPaths, (file) =>
        readJson(path.join(root, file)).pipe(
          Effect.map((value) => fields(value).version !== version),
        ),
      );

      if (options.dryRun) {
        yield* Console.log(`[试运行] ${title} ｜ ${repository} ｜ ${selected.join("、")}`);
        yield* Console.log(
          `校验通过。将同步 ${mismatches.length} 个版本清单，构建或复用 ${keys.map((key) => names[key]).join("、")}。`,
        );
        if (currentBranch !== branch) yield* Console.warn(`正式发版请切换到 ${branch}。`);
        if (selected.includes("mac") && options.localMac && host !== "darwin")
          yield* Console.warn("--local-mac 仅支持在 macOS 上执行。");
        return;
      }
      if (currentBranch !== branch)
        return yield* new GlimmerScriptError({ message: `正式发版须在 ${branch} 分支执行。` });
      if (selected.includes("mac") && options.localMac && host !== "darwin")
        return yield* new GlimmerScriptError({ message: "--local-mac 需要在 macOS 上执行。" });
      if (
        selected.includes("android") &&
        options.localAndroid &&
        !/^[a-f0-9]{64}$/iu.test(hostEnv.GLIMMER_ANDROID_CERT_SHA256?.replaceAll(":", "") ?? "")
      ) {
        return yield* new GlimmerScriptError({
          message: "本地正式打包前需用 GLIMMER_ANDROID_CERT_SHA256 指定可信的签名证书指纹。",
        });
      }

      yield* fs.makeDirectory(releaseDir, { recursive: true });
      const lock = path.join(releaseDir, ".release-lock-v2");
      yield* Effect.acquireRelease(
        fs.writeFileString(lock, "", { flag: "wx" }).pipe(
          Effect.mapError(
            () =>
              new GlimmerScriptError({
                message: `无法取得发版锁 ${lock}。请确认没有其他发版正在进行。`,
              }),
          ),
        ),
        () => fs.remove(lock).pipe(Effect.ignore),
      );
      yield* api("");
      const dirty = yield* releaseDirtyFiles(root, releaseFiles);
      let head = yield* git("rev-parse", "HEAD");
      // Supplied installers must already be attested for the exact release commit. Check
      // before any local commit/push, and compare the digest again when saving the artifact.
      let suppliedHash = "";
      if (windowsArtifact) {
        if (
          !selected.includes("win") ||
          dirty.length ||
          version !== currentVersion ||
          mismatches.length
        )
          return yield* new GlimmerScriptError({
            message: "外部 Windows 安装包必须匹配已提交的发版版本，不能在发版时再修改清单。",
          });
        const file = path.resolve(root, windowsArtifact);
        suppliedHash = yield* fileHash(file);
        yield* gh(
          "attestation",
          "verify",
          file,
          "--repo",
          repository,
          "--source-digest",
          head,
          "--source-ref",
          `refs/heads/${branch}`,
        );
        const bytes = yield* fs.readFile(file);
        const valid = yield* Effect.try({
          try: () => matchesWindowsVersion(bytes, version),
          catch: () =>
            new GlimmerScriptError({ message: "无法读取 Windows 安装包的 PE 版本信息。" }),
        });
        if (!valid)
          return yield* new GlimmerScriptError({ message: "Windows 安装包版本与当前发版不符。" });
      }
      const localTag = yield* git("tag", "--list", tag);
      const remote = yield* git(
        "ls-remote",
        "--tags",
        "origin",
        `refs/tags/${tag}`,
        `refs/tags/${tag}^{}`,
      );
      const remoteLines = remote.split(/\r?\n/u);
      const remoteHead = (
        remoteLines.find((line) => line.endsWith("^{}")) ?? remoteLines[0]
      )?.split("\t")[0];
      if (
        (localTag && (yield* git("rev-parse", `${tag}^{}`)) !== head) ||
        (remoteHead && remoteHead !== head) ||
        ((localTag || remoteHead) &&
          (dirty.length > 0 || version !== currentVersion || mismatches.length > 0))
      ) {
        return yield* new GlimmerScriptError({
          message: `${tag} 已绑定发版内容，请在原提交重跑或使用新版本号。`,
        });
      }
      if (!options.skipTests) {
        yield* command(
          "vp",
          [
            "test",
            "run",
            "scripts/glimmer-release-common.test.ts",
            "scripts/glimmer-transfer-upload.test.ts",
            "scripts/build-desktop-artifact.test.ts",
            "scripts/update-release-package-versions.test.ts",
          ],
          true,
        );
      }
      if (currentVersion !== version) {
        const manifest = fields(yield* readJson(path.join(root, versionFile)));
        yield* fs.writeFileString(
          path.join(root, versionFile),
          `${yield* encodeJson({ ...manifest, version })}\n`,
        );
      }
      if (mismatches.length > 0)
        yield* command("node", ["scripts/update-release-package-versions.ts", version]);
      if (yield* git("status", "--porcelain", "--", ...releaseFiles)) {
        yield* git("add", "--", ...releaseFiles);
        yield* git("commit", "-m", `chore(glimmer): 发布 ${tag}`, "--", ...releaseFiles);
        head = yield* git("rev-parse", "HEAD");
      }
      yield* git("push", "origin", `HEAD:refs/heads/${branch}`);
      const stage = path.join(releaseRoot, `glimmer-${version}-${head}`);
      yield* fs.makeDirectory(stage, { recursive: true });

      const receipt = (key: AssetKey) => path.join(stage, `${names[key]}.release-v2.sha256`);
      const artifact = (key: AssetKey) => path.join(releaseDir, names[key]);
      const readReceipt = (file: string) =>
        fs.readFileString(file).pipe(
          Effect.map((value) => value.trim().toLowerCase()),
          Effect.orElseSucceed(() => ""),
        );
      const reusable = Effect.fn("Glimmer.release.reusable")(function* (key: AssetKey) {
        const expected = yield* readReceipt(receipt(key));
        if (!expected || !(yield* fs.exists(artifact(key)))) return "";
        const actual = yield* fileHash(artifact(key));
        return actual === expected ? actual : "";
      });
      const hashes = new Map<AssetKey, string>();
      for (const key of keys) {
        // Mobile receipts alone cannot attest identity or signing. Reuse the production
        // workflow run and verify its manifest, never a detached local APK/IPA hash.
        if (key === "android" || key === "ios") continue;
        const hash = yield* reusable(key);
        if (hash) hashes.set(key, hash);
      }
      if (!hashes.has("macZip")) hashes.delete("mac");
      const save = Effect.fn("Glimmer.release.save")(function* (key: AssetKey, built: string) {
        const hash = yield* fileHash(built);
        if (key === "win" && suppliedHash && suppliedHash !== hash)
          return yield* new GlimmerScriptError({
            message: "已核验的 Windows 安装包在发布前发生变化。",
          });
        yield* copyVerified(built, artifact(key), hash);
        if (key !== "android" && key !== "ios")
          yield* fs.writeFileString(receipt(key), `${hash}\n`);
        hashes.set(key, hash);
      });

      const download = Effect.fn("Glimmer.release.download")(function* (platform: Platform) {
        const spec = cloudWorkflows[platform];
        const findRun = Effect.gen(function* () {
          const result = yield* gh(
            "run",
            "list",
            "-R",
            repository,
            "-w",
            spec.workflow,
            "-b",
            branch,
            "-c",
            head,
            "-e",
            "workflow_dispatch",
            "-L",
            "30",
            "--json",
            "databaseId,status,conclusion,displayTitle",
          );
          return rows(yield* decodeJson(result)).find(
            (row) => row.displayTitle === `${spec.title} ${version}`,
          );
        });
        let run = yield* findRun;
        if (run?.conclusion === "success") {
          const artifacts = yield* api(
            `actions/runs/${run.databaseId}/artifacts?name=${spec.artifact}`,
          );
          if (!rows(artifacts.artifacts).some((item) => item.expired === false)) run = undefined;
        }
        let runId = typeof run?.databaseId === "number" ? String(run.databaseId) : undefined;
        if (runId && run?.status === "completed" && run.conclusion !== "success") {
          yield* gh("run", "rerun", runId, "-R", repository);
        } else if (!runId) {
          const dispatch = yield* gh(
            "workflow",
            "run",
            spec.workflow,
            "-R",
            repository,
            "--ref",
            branch,
            "-f",
            `app_version=${version}`,
            ...(platform === "mac" || platform === "win" ? [] : ["-f", "production=true"]),
          );
          runId = dispatch.match(/\/actions\/runs\/(\d+)/u)?.[1];
          for (let attempt = 0; !runId && attempt < 12; attempt++) {
            yield* Effect.sleep("5 seconds");
            const visible = yield* findRun;
            if (typeof visible?.databaseId === "number") runId = String(visible.databaseId);
          }
        }
        if (!runId)
          return yield* new GlimmerScriptError({
            message: `GitHub 尚未显示 ${spec.title} 构建任务，可稍后重跑。`,
          });
        yield* command("gh", ["run", "watch", runId, "-R", repository, "--exit-status"], true);
        const completed = yield* api(`actions/runs/${runId}`);
        if (
          completed.head_sha !== head ||
          completed.conclusion !== "success" ||
          completed.head_branch !== branch ||
          completed.event !== "workflow_dispatch" ||
          completed.display_title !== `${spec.title} ${version}` ||
          completed.path !== `.github/workflows/${spec.workflow}`
        )
          return yield* new GlimmerScriptError({
            message: `${spec.title} 构建未成功，或产物不属于当前提交。`,
          });
        const dir = yield* fs.makeTempDirectoryScoped({
          directory: stage,
          prefix: `${platform}-`,
        });
        yield* gh("run", "download", runId, "-R", repository, "-n", spec.artifact, "-D", dir);
        if (platform === "mac") yield* save("macZip", path.join(dir, names.macZip));
        else if (platform === "win") {
          const setup = path.join(dir, names.win);
          const shaFile = `${setup}.sha256`;
          if (yield* fs.exists(shaFile)) {
            const expectedSha = (yield* fs.readFileString(shaFile))
              .trim()
              .split(/\s+/u)[0]
              ?.toLowerCase();
            if (
              !expectedSha ||
              !/^[a-f0-9]{64}$/u.test(expectedSha) ||
              (yield* fileHash(setup)) !== expectedSha
            ) {
              return yield* new GlimmerScriptError({
                message: `Windows 云端产物的 SHA-256 校验失败：${names.win}`,
              });
            }
          }
          const bytes = yield* fs.readFile(setup);
          const valid = yield* Effect.try({
            try: () => matchesWindowsVersion(bytes, version),
            catch: () =>
              new GlimmerScriptError({ message: "无法读取 Windows 安装包的 PE 版本信息。" }),
          });
          if (!valid)
            return yield* new GlimmerScriptError({
              message: "Windows 安装包版本与当前发版不符。",
            });
        } else
          yield* command("node", [
            ".github/scripts/glimmer-mobile-artifact.mjs",
            "verify",
            platform,
            path.join(dir, names[platform]),
            version,
            head,
          ]);
        yield* save(platform, path.join(dir, names[platform]));
      }, Effect.scoped);

      const nextDir = path.join(releaseRoot, "custom-win-next");
      const portable = path.join(nextDir, "win-unpacked", "Glimmer.exe");
      const portableReceipt = path.join(stage, "portable.sha256");
      const build = Effect.fn("Glimmer.release.build")(function* (platform: Platform) {
        yield* Console.log(`[微光] 核对 ${names[platform]}`);
        if (platform === "win") {
          if (windowsArtifact) {
            yield* save("win", path.resolve(root, windowsArtifact));
          } else if (!windows) {
            if (!hashes.has("win")) yield* download("win");
          } else {
            const earlierHash = yield* readReceipt(portableReceipt);
            const ready =
              earlierHash &&
              (yield* fs.exists(portable)) &&
              (yield* fileHash(portable)) === earlierHash;
            if (hashes.has("win") && ready) {
              yield* windowsProductVersion(version, artifact("win"));
              yield* windowsProductVersion(version, portable);
            } else {
              const fallback = hostEnv.LOCALAPPDATA
                ? path.join(hostEnv.LOCALAPPDATA, "Temp")
                : undefined;
              const safeTemp = [hostEnv.TEMP, fallback].find(
                (item) => item && !/(^|[/\\])\.[^/\\]+/u.test(item),
              );
              yield* runTool(
                "node",
                [
                  "scripts/build-desktop-artifact.ts",
                  "--platform",
                  "win",
                  "--arch",
                  "x64",
                  "--target",
                  "nsis-with-unpacked",
                  "--output-dir",
                  nextDir,
                  "--build-version",
                  version,
                ],
                {
                  cwd: root,
                  stream: true,
                  env: {
                    ...(safeTemp ? { TEMP: safeTemp, TMP: safeTemp, TMPDIR: safeTemp } : {}),
                    T3CODE_DESKTOP_PRODUCT_NAME: desktopProductName,
                    T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR: "true",
                  },
                },
              );
              yield* windowsProductVersion(version, portable);
              yield* fs.writeFileString(portableReceipt, `${yield* fileHash(portable)}\n`);
              const glimmerSetup = path.join(nextDir, names.win);
              const legacySetup = path.join(nextDir, `Stardust-v${version}-Windows-x64-Setup.exe`);
              const setup = (yield* fs.exists(glimmerSetup)) ? glimmerSetup : legacySetup;
              yield* windowsProductVersion(version, setup);
              yield* save("win", setup);
            }
          }
        } else if (!hashes.has(platform)) {
          if (platform === "mac" && options.localMac) {
            const macOutDir = path.join(releaseRoot, "glimmer-mac");
            yield* runTool(
              "node",
              [
                "scripts/build-desktop-artifact.ts",
                "--platform",
                "mac",
                "--arch",
                "arm64",
                "--target",
                "dmg",
                "--no-signed",
                "--output-dir",
                macOutDir,
                "--build-version",
                version,
              ],
              {
                cwd: root,
                stream: true,
                env: {
                  COPYFILE_DISABLE: "1",
                  T3CODE_DESKTOP_PRODUCT_NAME: desktopProductName,
                  T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR: "true",
                  T3CODE_TELEMETRY_ENABLED: "false",
                  VITE_RELEASE_CHANNEL: "stable",
                  T3CODE_DESKTOP_WEB_ASSET_BRAND: "production",
                },
              },
            );
            yield* save("macZip", path.join(macOutDir, names.macZip));
            yield* save("mac", path.join(macOutDir, names.mac));
          } else if (platform === "android" && options.localAndroid) {
            const built = path.join(stage, names.android);
            yield* command(
              "node",
              ["scripts/build-android-custom.ts", "--version", version, "--out-apk", built],
              true,
            );
            yield* save("android", built);
          } else if (platform === "ios" && options.localIos) {
            const built = path.join(stage, names.ios);
            yield* command(
              "node",
              ["scripts/repack-ios-ipa.ts", "--version", version, "--out-ipa", built],
              true,
            );
            yield* save("ios", built);
          } else {
            yield* download(platform);
          }
        }
      });
      // Cloud jobs have distinct artifact directories. Keep local builds serialized because
      // they share the workspace; never tag until all selected artifacts are verified.
      const local = (platform: Platform) =>
        (platform === "win" && (windows || Boolean(windowsArtifact))) ||
        (platform === "mac" && options.localMac) ||
        (platform === "android" && options.localAndroid) ||
        (platform === "ios" && options.localIos);
      yield* Effect.all(
        [
          Effect.forEach(selected.filter(local), build, { concurrency: 1, discard: true }),
          Effect.forEach(
            selected.filter((item) => !local(item)),
            build,
            { concurrency: 4, discard: true },
          ),
        ],
        { concurrency: 2, discard: true },
      );

      if (!localTag) yield* git("tag", tag, head);
      if (!remoteHead) yield* git("push", "origin", `refs/tags/${tag}`);
      const notesFile = path.join(stage, "release-notes.md");
      yield* fs.writeFileString(notesFile, `${notes}\n`);
      const metadata = ["-R", repository, "--title", title, "--notes-file", notesFile];
      let release = yield* api(`releases/tags/${tag}`, true);
      if (!release.id) {
        const draft = yield* gh(
          "api",
          `repos/${repository}/releases?per_page=100`,
          "--paginate",
          "--jq",
          `.[] | select(.draft and .tag_name == "${tag}")`,
        );
        if (draft) release = fields(yield* decodeJson(draft));
        else {
          yield* gh(
            "release",
            "create",
            tag,
            "--draft",
            "--verify-tag",
            "--latest=false",
            ...metadata,
          );
          const id = yield* gh(
            "release",
            "view",
            tag,
            "-R",
            repository,
            "--json",
            "databaseId",
            "--jq",
            ".databaseId",
          );
          release = yield* api(`releases/${id}`);
        }
      }
      for (const key of keys) {
        const remoteAsset = rows(release.assets).find((asset) => asset.name === names[key]);
        if (uploadedAsset(remoteAsset, names[key], hashes.get(key)!)) continue;
        if (remoteAsset?.state === "uploaded")
          return yield* new GlimmerScriptError({
            message: `GitHub 已有不同的 ${names[key]}，请先核对产物。`,
          });
        yield* gh(
          "release",
          "upload",
          tag,
          artifact(key),
          "-R",
          repository,
          ...(remoteAsset ? ["--clobber"] : []),
        );
      }
      release = yield* api(`releases/${release.id}`);
      for (const key of keys) {
        if (
          !uploadedAsset(
            rows(release.assets).find((asset) => asset.name === names[key]),
            names[key],
            hashes.get(key)!,
          )
        )
          return yield* new GlimmerScriptError({
            message: `GitHub 尚未确认 ${names[key]} 的校验值。`,
          });
      }
      const latest = text((yield* api("releases/latest", true)).tag_name);
      const windowsHash = hashes.get("win") ?? (yield* readReceipt(receipt("win")));
      const markLatest = shouldMarkLatest(
        rows(release.assets).find((asset) => asset.name === names.win),
        version,
        windowsHash,
        latest,
      );
      if (
        release.draft ||
        release.prerelease ||
        release.name !== title ||
        text(release.body).trim() !== notes ||
        markLatest !== (latest === tag)
      ) {
        yield* gh(
          "release",
          "edit",
          tag,
          "--draft=false",
          "--prerelease=false",
          `--latest=${markLatest}`,
          ...metadata,
        );
      }
      const verifiedLatest = text((yield* api("releases/latest", true)).tag_name);
      if (markLatest !== (verifiedLatest === tag))
        return yield* new GlimmerScriptError({ message: "GitHub 上的最新发布状态与预期不符。" });

      if (mobilePlatforms.length > 0) {
        yield* fs.makeDirectory(mobileDir, { recursive: true });
        const files = [];
        for (const platform of mobilePlatforms) {
          const file = path.join(mobileDir, names[platform]);
          yield* copyVerified(artifact(platform), file, hashes.get(platform)!);
          files.push(file);
        }
        yield* uploadGlimmerFiles(files);
        yield* archivePrevious(
          mobileDir,
          version,
          mobilePlatforms.map((key) => names[key]),
        );
      }
      yield* archivePrevious(
        releaseDir,
        version,
        keys.map((key) => names[key]),
      );
      const oldStages = yield* Effect.forEach(
        (yield* fs.readDirectoryEntries(releaseRoot)).filter(
          ({ name, type }) =>
            type === "Directory" && /^glimmer-\d+\.\d+\.\d+-[0-9a-f]{40}$/u.test(name),
        ),
        ({ name }) =>
          fs.stat(path.join(releaseRoot, name)).pipe(
            Effect.map((info) => ({
              name,
              modified: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
            })),
          ),
      );
      const otherStages = oldStages
        .filter(({ name }) => name !== path.basename(stage))
        .sort((a, b) => b.modified - a.modified);
      for (const expired of otherStages.slice(1))
        yield* fs.remove(path.join(releaseRoot, expired.name), { recursive: true });

      if (options.updateLocal) {
        const script = path.join(root, "scripts", "update-local-glimmer.ps1");
        const log = path.join(releaseRoot, "update-local-glimmer.log");
        const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
        const inline = `& ${quote(script)} -ExpectedVersion '${version}' -Restart *> ${quote(log)}`;
        yield* Effect.tryPromise({
          try: () =>
            new Promise<void>((resolve, reject) => {
              const child = NodeChildProcess.spawn(
                "powershell.exe",
                [
                  "-NoProfile",
                  "-NonInteractive",
                  "-ExecutionPolicy",
                  "Bypass",
                  "-EncodedCommand",
                  Buffer.from(inline, "utf16le").toString("base64"),
                ],
                { cwd: root, detached: true, windowsHide: true, stdio: "ignore" },
              );
              child.once("error", reject);
              child.once("spawn", () => {
                child.unref();
                resolve();
              });
            }),
          catch: () => new GlimmerScriptError({ message: "无法启动 Windows 本机更新。" }),
        });
      }
      yield* Console.log(`${title} 发布完成。https://github.com/${repository}/releases/tag/${tag}`);
    }).pipe(Effect.scoped, Effect.provide(SecureRandom.layerWebCrypto)),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
