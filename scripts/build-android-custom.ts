#!/usr/bin/env node
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";
import {
  glimmerAssetNames,
  glimmerHome,
  glimmerRepoRoot,
  GlimmerScriptError,
  glimmerVersion,
  mobileBuildProgress,
  runGlimmerCommand,
  runTool,
} from "./lib/glimmer-release-common.ts";

import { computeAndroidVersionCode } from "../.github/scripts/extract-glimmer-release-notes.mjs";

const stripJarSigning = `
import re, shutil, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as raw, zipfile.ZipFile(sys.argv[2], 'w') as clean:
    for item in raw.infolist():
        if re.fullmatch(r"META-INF/(?:[^/]+\\.(?:SF|RSA|DSA|EC)|MANIFEST\\.MF)", item.filename, re.I):
            continue
        with raw.open(item) as source, clean.open(item, 'w') as target:
            shutil.copyfileobj(source, target)
`;

const cli = Command.make("build-android-custom", {
  packageId: Flag.String("package-id").pipe(Flag.withDefault("com.siyu.glimmer")),
  version: Flag.String("version").pipe(Flag.withDefault("")),
  versionCode: Flag.Int("version-code").pipe(Flag.withDefault(0)),
  abi: Flag.Literals("abi", ["arm64-v8a", "universal"]).pipe(Flag.withDefault("arm64-v8a")),
  outApk: Flag.String("out-apk").pipe(Flag.optional),
  javaHome: Flag.String("java-home").pipe(Flag.optional),
  androidSdk: Flag.String("android-sdk").pipe(Flag.optional),
  gradleHome: Flag.String("gradle-home").pipe(Flag.optional),
  keystorePath: Flag.String("keystore-path").pipe(Flag.optional),
  keyAlias: Flag.String("key-alias").pipe(Flag.withDefault("glimmer")),
  skipPrebuild: Flag.Boolean("skip-prebuild").pipe(Flag.withDefault(false)),
  clean: Flag.Boolean("clean").pipe(Flag.withDefault(false)),
  skipGradle: Flag.Boolean("skip-gradle").pipe(Flag.withDefault(false)),
  cleanAndroid: Flag.Boolean("clean-android").pipe(Flag.withDefault(false)),
}).pipe(
  Command.withHandler((options) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* glimmerRepoRoot;
      const userHome = yield* HostProcess.HomeDirectory;
      const platform = yield* HostProcess.Platform;
      const windows = platform === "win32";
      const hostEnv = yield* HostProcess.Environment;
      const version = yield* glimmerVersion(options.version.trim().replace(/^v/u, ""));
      const versionCode = options.versionCode || computeAndroidVersionCode(version);
      if (
        versionCode === null ||
        !Number.isInteger(versionCode) ||
        versionCode < 1 ||
        versionCode > 2_100_000_000 ||
        !/^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)+$/u.test(options.packageId)
      ) {
        return yield* new GlimmerScriptError({ message: "Android 包名或版本编号无效。" });
      }
      if (options.clean && (options.skipGradle || options.skipPrebuild)) {
        return yield* new GlimmerScriptError({
          message: "--clean 需要重新生成和编译 Android 工程。",
        });
      }
      const mobile = path.join(root, "apps", "mobile");
      const android = path.join(mobile, "android");
      const java =
        Option.getOrUndefined(options.javaHome) ??
        hostEnv.JAVA_HOME?.trim() ??
        (platform === "darwin"
          ? (yield* runTool("/usr/libexec/java_home", ["-v", "17"], { allowFailure: true })).stdout
          : undefined);
      const sdk =
        Option.getOrUndefined(options.androidSdk) ??
        hostEnv.ANDROID_HOME?.trim() ??
        hostEnv.ANDROID_SDK_ROOT?.trim() ??
        (windows && hostEnv.LOCALAPPDATA
          ? path.join(hostEnv.LOCALAPPDATA, "Android", "Sdk")
          : path.join(
              userHome,
              ...(platform === "darwin" ? ["Library", "Android", "sdk"] : ["Android", "Sdk"]),
            ));
      if (!java || !(yield* fs.exists(path.join(java, "bin", windows ? "javac.exe" : "javac"))))
        return yield* new GlimmerScriptError({
          message: "找不到 JDK，请设置 JAVA_HOME 或 --java-home。",
        });
      const buildTools = path.join(sdk, "build-tools");
      const toolVersions = (yield* fs.readDirectoryEntries(buildTools))
        .filter(({ type, name }) => type === "Directory" && /^\d+\.\d+\.\d+$/u.test(name))
        .map(({ name }) => name)
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      const toolPaths = yield* Effect.findFirst(toolVersions, (name) =>
        fs.exists(path.join(buildTools, name, windows ? "aapt2.exe" : "aapt2")),
      );
      if (Option.isNone(toolPaths))
        return yield* new GlimmerScriptError({ message: "Android SDK 缺少可用的构建工具。" });
      const tools = path.join(buildTools, toolPaths.value);
      const signPath = Option.getOrUndefined(options.keystorePath);
      const home = yield* glimmerHome;
      const keystore = signPath
        ? path.resolve(root, signPath)
        : path.join(home, "glimmer-android-release.keystore");
      const password = signPath
        ? Option.getOrUndefined(
            yield* Config.String("GLIMMER_ANDROID_KEYSTORE_PASSWORD").pipe(Config.option),
          )
        : (yield* fs
            .readFileString(path.join(home, "glimmer-android-release.pass"))
            .pipe(Effect.orElseSucceed(() => "")))
            .replace(/^\uFEFF/u, "")
            .trim();
      const keyPassword = signPath
        ? Option.getOrUndefined(
            yield* Config.String("GLIMMER_ANDROID_KEY_PASSWORD").pipe(Config.option),
          )
        : password;
      if (!password || !keyPassword || !(yield* fs.exists(keystore)))
        return yield* new GlimmerScriptError({
          message: "找不到已有的 Android 签名证书或口令，请恢复原证书，或用 --keystore-path 指定。",
        });

      const progress = yield* mobileBuildProgress(root, "android", version);
      yield* progress(10, "检查原生工程");
      const env = {
        JAVA_HOME: java,
        ANDROID_HOME: sdk,
        ANDROID_SDK_ROOT: sdk,
        GRADLE_USER_HOME:
          Option.getOrUndefined(options.gradleHome) ??
          hostEnv.GRADLE_USER_HOME ??
          path.join(userHome, ".gradle"),
        APP_VARIANT: "production",
        EXPO_NO_GIT_STATUS: "1",
        NODE_OPTIONS: hostEnv.NODE_OPTIONS || "--max-old-space-size=6144",
        T3CODE_ANDROID_CUSTOM_PACKAGE_ID: options.packageId,
        T3CODE_MOBILE_VERSION: version,
        T3CODE_ANDROID_VERSION_CODE: String(versionCode),
        ORG_GRADLE_PROJECT_reactNativeArchitectures:
          options.abi === "universal" ? "armeabi-v7a,arm64-v8a" : options.abi,
      };
      const fingerprintFile = path.join(android, ".native-fingerprint.sha256");
      const fingerprint = (yield* runTool(
        "node",
        [
          "-e",
          "require('expo/fingerprint').createFingerprintAsync(process.cwd(), { platforms: ['android'], silent: true, ignorePaths: ['android/**', 'ios/**'] }).then(({hash}) => console.log(hash)).catch(error => { console.error(error); process.exitCode = 1; })",
        ],
        { cwd: mobile, env },
      )).stdout;
      const savedFingerprint = (yield* fs
        .readFileString(fingerprintFile)
        .pipe(Effect.orElseSucceed(() => ""))).trim();
      const gradle = path.join(android, windows ? "gradlew.bat" : "gradlew");
      const needsPrebuild =
        options.clean || fingerprint !== savedFingerprint || !(yield* fs.exists(gradle));
      if (needsPrebuild && options.skipGradle)
        return yield* new GlimmerScriptError({ message: "原生工程已变更，无法复用旧 APK。" });
      if (needsPrebuild) {
        if (options.skipPrebuild) yield* Console.warn("原生工程已变更，将重新生成。");
        yield* runTool(
          "node",
          [
            path.join(mobile, "node_modules", "expo", "bin", "cli"),
            "prebuild",
            "--platform",
            "android",
            "--clean",
            "--no-install",
          ],
          { cwd: mobile, env, stream: true },
        );
        yield* fs.writeFileString(fingerprintFile, `${fingerprint}\n`);
      }

      const tool = (name: string) =>
        path.join(tools, name + (windows ? (name === "apksigner" ? ".bat" : ".exe") : ""));
      const checkApk = (apk: string) =>
        runTool(tool("aapt2"), ["dump", "badging", apk]).pipe(
          Effect.flatMap(({ stdout }) => {
            const metadata = stdout.match(
              /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/mu,
            );
            const abis = stdout
              .match(/^native-code:\s*(.+)$/mu)?.[1]
              ?.replaceAll("'", "")
              .trim()
              .split(/\s+/u)
              .toSorted();
            return abis?.join(",") ===
              env.ORG_GRADLE_PROJECT_reactNativeArchitectures.split(",").toSorted().join(",") &&
              metadata?.[1] === options.packageId &&
              metadata[2] === String(versionCode) &&
              metadata[3] === version
              ? Effect.void
              : new GlimmerScriptError({ message: "APK 的包名、架构或版本与请求不符。" });
          }),
        );

      yield* Effect.gen(function* () {
        if (!options.skipGradle) {
          yield* progress(35, "编译 Android 安装包");
          yield* runTool(gradle, [":app:assembleRelease", "--console=plain", "--no-daemon"], {
            cwd: android,
            env,
            stream: true,
          });
        }
        const apkDir = path.join(android, "app", "build", "outputs", "apk", "release");
        const candidates = yield* fs.readDirectory(apkDir);
        const rawName = ["app-release-unsigned.apk", "app-release.apk"].find((name) =>
          candidates.includes(name),
        );
        if (!rawName)
          return yield* new GlimmerScriptError({ message: "找不到 Gradle 生成的 Release APK。" });
        const raw = path.join(apkDir, rawName);
        yield* checkApk(raw);

        const output = path.resolve(
          root,
          Option.getOrUndefined(options.outApk) ??
            path.join("release", "Glimmer", glimmerAssetNames(version).android),
        );
        yield* fs.makeDirectory(path.dirname(output), { recursive: true });
        const work = yield* fs.makeTempDirectoryScoped({
          directory: path.dirname(output),
          prefix: "android-",
        });
        const unsigned = path.join(work, "unsigned.apk");
        const aligned = path.join(work, "aligned.apk");
        const signed = path.join(work, "signed.apk");
        yield* progress(85, "签名并校验 Android 安装包");
        yield* runTool(windows ? "python" : "python3", ["-c", stripJarSigning, raw, unsigned]);
        yield* runTool(tool("zipalign"), ["-f", "-P", "16", "4", unsigned, aligned]);
        yield* runTool(tool("zipalign"), ["-c", "-P", "16", "4", aligned]);
        yield* runTool(
          tool("apksigner"),
          [
            "sign",
            "--ks",
            keystore,
            "--ks-key-alias",
            options.keyAlias,
            "--ks-pass",
            "env:SIGN_KEYSTORE_PASSWORD",
            "--key-pass",
            "env:SIGN_KEY_PASSWORD",
            "--v1-signing-enabled",
            "true",
            "--v2-signing-enabled",
            "true",
            "--v3-signing-enabled",
            "true",
            "--out",
            signed,
            aligned,
          ],
          { env: { ...env, SIGN_KEYSTORE_PASSWORD: password, SIGN_KEY_PASSWORD: keyPassword } },
        );
        const { stdout: verified } = yield* runTool(
          tool("apksigner"),
          ["verify", "--verbose", "--print-certs", signed],
          { env },
        );
        if (
          ![2, 3].every((scheme) =>
            new RegExp(`^Verified using v${scheme} scheme .*: true$`, "mu").test(verified),
          )
        )
          return yield* new GlimmerScriptError({ message: "APK 的 v2/v3 签名校验未通过。" });
        const expectedCert = hostEnv.GLIMMER_ANDROID_CERT_SHA256?.replaceAll(":", "").toLowerCase();
        const actualCert = /^Signer #1 certificate SHA-256 digest: ([a-f0-9]{64})$/imu
          .exec(verified)?.[1]
          ?.toLowerCase();
        if (expectedCert && actualCert !== expectedCert)
          return yield* new GlimmerScriptError({ message: "APK 签名证书指纹与配置不符。" });
        yield* checkApk(signed);
        yield* fs.rename(signed, output);
        yield* Console.log(`Android 安装包已生成：${output}`);
      }).pipe(
        Effect.ensuring(
          options.cleanAndroid
            ? fs.remove(android, { recursive: true, force: true }).pipe(Effect.orDie)
            : Effect.void,
        ),
      );
    }).pipe(Effect.scoped),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
