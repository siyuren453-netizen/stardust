// @effect-diagnostics nodeBuiltinImport:off -- Copying build artifacts preserves platform-specific symlinks.
import * as NodeFSP from "node:fs/promises";
import Plist from "plist";
import { extractAll } from "@electron/asar";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";
import { BuildPlatform } from "./BuildTargets.ts";
import {
  BundledClientAssetsMissingError,
  BundleNotSelfContainedError,
  StaleBundledClientError,
  DesktopBuildArtifactCopyError,
} from "./BuildErrors.ts";
import { runCommand } from "./BuildCommands.ts";
import { type DesktopBuildIconAssets } from "./BuildConfig.ts";
import { ancestorNodeModulesPaths, copyDirectoryPreservingSymlinks } from "./StageDependencies.ts";
import { stageMacIcons, stageLinuxIcons, stageWindowsIcons } from "./NativeResources.ts";

const BUNDLE_SELF_CHECK_TIMEOUT = Duration.seconds(120);

export const verifyPackagedBundleIsSelfContained = Effect.fn("verifyPackagedBundleIsSelfContained")(
  function* (input: { readonly asarPath: string; readonly verbose: boolean }) {
    // A PR preview's bundle is untrusted and this job may hold signing secrets, so never run it.
    if (yield* Config.Boolean("T3CODE_DESKTOP_UNTRUSTED_BUNDLE").pipe(Config.withDefault(false))) {
      yield* Effect.log(
        "[desktop-artifact] Skipped the bundle self-check for an untrusted bundle.",
      );
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const probeRoot = yield* fs.makeTempDirectoryScoped({
      prefix: "t3code-bundle-selfcheck-",
    });
    const extractedApp = path.join(probeRoot, "extracted");
    const probeApp = path.join(probeRoot, "app");
    yield* Effect.try({
      try: () => extractAll(input.asarPath, extractedApp),
      catch: (cause) =>
        new BundleNotSelfContainedError({
          exitCode: -1,
          output: `Could not extract ${input.asarPath} for the bundle self-containment check: ${String(cause)}`,
        }),
    });
    yield* copyDirectoryPreservingSymlinks(extractedApp, probeApp);

    // Ancestor node_modules could satisfy missing packaged dependencies and hide a broken stage.
    for (const candidate of ancestorNodeModulesPaths(probeApp, path.sep)) {
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        return yield* new BundleNotSelfContainedError({
          exitCode: -1,
          output: `Refusing to report success: ${candidate} is visible from the probe directory, so bare imports could resolve outside the packaged tree. Remove or rename it, or point TMPDIR somewhere without one.`,
        });
      }
    }

    const entryPoint = path.join(probeApp, "apps/server/dist/bin.mjs");
    if (!(yield* fs.exists(entryPoint).pipe(Effect.orElseSucceed(() => false)))) {
      return yield* new BundleNotSelfContainedError({
        exitCode: -1,
        output: `Expected the server entry at ${entryPoint}.`,
      });
    }

    yield* runCommand(
      ChildProcess.make(
        process.execPath,
        // Clearing NODE_PATH leaves CommonJS global fallbacks; disable them so host packages cannot satisfy missing dependencies.
        ["--no-global-search-paths", entryPoint, "--version"],
        {
          cwd: probeApp,
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, NODE_PATH: "" },
        },
      ),
      {
        label: "server sidecar self-containment check (node bin.mjs --version)",
        verbose: input.verbose,
      },
    ).pipe(
      Effect.timeout(BUNDLE_SELF_CHECK_TIMEOUT),
      Effect.catchTags({
        TimeoutError: () =>
          Effect.fail(
            new BundleNotSelfContainedError({
              exitCode: -1,
              output: `The packaged bundle did not print its version within ${Duration.toSeconds(BUNDLE_SELF_CHECK_TIMEOUT)}s; it is hanging rather than failing to resolve.`,
            }),
          ),
        BuildCommandFailedError: (error) =>
          Effect.fail(
            new BundleNotSelfContainedError({
              exitCode: error.exitCode,
              output: `${error.stderrTail ?? ""}${error.stdoutTail ?? ""}`.trim(),
            }),
          ),
      }),
    );
  },
);

export const validateBundledClientAssets = Effect.fn(
  "build-desktop-artifact.validateBundledClientAssets",
)(function* (clientDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const indexPath = path.join(clientDir, "index.html");
  const indexHtml = yield* fs.readFileString(indexPath);
  const refs = [...indexHtml.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((value): value is string => value !== undefined);
  const missing: string[] = [];

  for (const ref of refs) {
    const normalizedRef = ref.split("#")[0]?.split("?")[0] ?? "";
    if (!normalizedRef) continue;
    if (normalizedRef.startsWith("http://") || normalizedRef.startsWith("https://")) continue;
    if (normalizedRef.startsWith("data:") || normalizedRef.startsWith("mailto:")) continue;

    const ext = path.extname(normalizedRef);
    if (!ext) continue;

    const relativePath = normalizedRef.replace(/^\/+/, "");
    const assetPath = path.join(clientDir, relativePath);
    if (!(yield* fs.exists(assetPath))) {
      missing.push(normalizedRef);
    }
  }

  if (missing.length > 0) {
    return yield* new BundledClientAssetsMissingError({
      indexPath,
      missingFiles: missing,
    });
  }
});

function extractHashedMainClientAssets(indexHtml: string): readonly string[] {
  return [...indexHtml.matchAll(/\b(?:src|href)=["'][^"']*\/(main-[^"'/?#]+\.(?:js|css))["']/g)]
    .map((match) => match[1])
    .filter((value): value is string => value !== undefined)
    .toSorted();
}

export const validateBundledClientFreshness = Effect.fn(
  "build-desktop-artifact.validateBundledClientFreshness",
)(function* (webIndexPath: string, bundledIndexPath: string) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(webIndexPath))) return;
  const [webHtml, bundledHtml] = yield* Effect.all([
    fs.readFileString(webIndexPath),
    fs.readFileString(bundledIndexPath),
  ]);
  const webAssets = extractHashedMainClientAssets(webHtml);
  const bundledAssets = extractHashedMainClientAssets(bundledHtml);
  if (webAssets.length === 0) return;
  if (
    webAssets.length !== bundledAssets.length ||
    webAssets.some((asset, index) => asset !== bundledAssets[index])
  ) {
    return yield* new StaleBundledClientError({
      webIndexPath,
      bundledIndexPath,
      webAssets: [...webAssets],
      bundledAssets: [...bundledAssets],
    });
  }
});

export const assertPlatformBuildResources = Effect.fn("assertPlatformBuildResources")(function* (
  platform: typeof BuildPlatform.Type,
  stageResourcesDir: string,
  iconAssets: DesktopBuildIconAssets,
  verbose: boolean,
) {
  if (platform === "mac") {
    yield* stageMacIcons(stageResourcesDir, iconAssets.macIconPng, verbose);
    return;
  }

  if (platform === "linux") {
    yield* stageLinuxIcons(stageResourcesDir, iconAssets.linuxIconPng, verbose);
    return;
  }

  if (platform === "win") {
    yield* stageWindowsIcons(stageResourcesDir, iconAssets.windowsIconIco);
  }
});

export class MacPackagedAppMissingError extends Schema.TaggedError<MacPackagedAppMissingError>()(
  "MacPackagedAppMissingError",
  { stageDistDir: Schema.String },
) {
  override get message(): string {
    return `Expected electron-builder to leave a packaged .app with Contents/Resources/app.asar under ${this.stageDistDir}/mac*.`;
  }
}

export class MacPackagedBundleMetadataError extends Schema.TaggedError<MacPackagedBundleMetadataError>()(
  "MacPackagedBundleMetadataError",
  {
    appPath: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `Invalid macOS app bundle metadata for ${this.appPath}: ${this.detail}`;
  }
}

const validateMacAppBundleHelpers = Effect.fn("desktopArtifact.validateMacAppBundleHelpers")(
  function* (appPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const infoPlistPath = path.join(appPath, "Contents", "Info.plist");
    if (!(yield* fs.exists(infoPlistPath))) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Missing Contents/Info.plist.`,
      });
    }
    const rawPlist = yield* fs.readFileString(infoPlistPath);
    const parsed: unknown = yield* Effect.try({
      try: () => Plist.parse(rawPlist),
      catch: (cause) =>
        new MacPackagedBundleMetadataError({
          appPath,
          detail: `Failed to parse Contents/Info.plist: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
    });
    if (typeof parsed !== "object" || parsed === null) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Contents/Info.plist did not decode to a dictionary.`,
      });
    }
    const plistRecord = parsed as Record<string, unknown>;
    const bundleName =
      typeof plistRecord.CFBundleName === "string" ? plistRecord.CFBundleName.trim() : "";
    if (bundleName.length === 0) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Contents/Info.plist is missing a non-empty CFBundleName.`,
      });
    }
    const bundleExecutable =
      typeof plistRecord.CFBundleExecutable === "string"
        ? plistRecord.CFBundleExecutable.trim()
        : "";
    if (bundleExecutable.length === 0) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Contents/Info.plist is missing a non-empty CFBundleExecutable.`,
      });
    }
    const mainExecutablePath = path.join(appPath, "Contents", "MacOS", bundleExecutable);
    if (!(yield* fs.exists(mainExecutablePath))) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Missing main executable Contents/MacOS/${bundleExecutable} referenced by CFBundleExecutable.`,
      });
    }
    const frameworksDir = path.join(appPath, "Contents", "Frameworks");
    const expectedHelperPrefix = `${bundleName} Helper`;
    const primaryHelperExecutable = path.join(
      frameworksDir,
      `${expectedHelperPrefix}.app`,
      "Contents",
      "MacOS",
      expectedHelperPrefix,
    );
    const frameworkEntries = yield* fs
      .readDirectory(frameworksDir)
      .pipe(Effect.orElseSucceed(() => []));
    const helperBundles = frameworkEntries.filter(
      (entry) => entry.endsWith(".app") && entry.includes(" Helper"),
    );
    if (!(yield* fs.exists(primaryHelperExecutable))) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `CFBundleName is "${bundleName}", so Electron expects Contents/Frameworks/${expectedHelperPrefix}.app/Contents/MacOS/${expectedHelperPrefix}, but Contents/Frameworks contains [${helperBundles.join(", ") || "none"}]. Do not override mac.extendInfo.CFBundleName independently of productName; use CFBundleDisplayName for display names.`,
      });
    }
    const mismatchedHelpers = helperBundles.filter(
      (entry) => !entry.startsWith(expectedHelperPrefix),
    );
    if (mismatchedHelpers.length > 0) {
      return yield* new MacPackagedBundleMetadataError({
        appPath,
        detail: `Helper bundles [${mismatchedHelpers.join(", ")}] do not match CFBundleName "${bundleName}". Keep CFBundleName aligned with productName.`,
      });
    }
  },
);

export const validateMacPackagedPayload = Effect.fn("desktopArtifact.validateMacPackagedPayload")(
  function* (input: { readonly stageDistDir: string; readonly verbose?: boolean }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const appPaths: string[] = [];
    for (const entry of yield* fs.readDirectory(input.stageDistDir)) {
      if (!entry.startsWith("mac")) continue;
      const outputDir = path.join(input.stageDistDir, entry);
      const apps = yield* fs.readDirectory(outputDir).pipe(Effect.orElseSucceed(() => []));
      for (const app of apps) {
        if (app.endsWith(".app")) {
          appPaths.push(path.join(outputDir, app));
        }
      }
    }
    if (appPaths.length === 0) {
      return yield* new MacPackagedAppMissingError({ stageDistDir: input.stageDistDir });
    }
    for (const appPath of appPaths) {
      const asarPath = path.join(appPath, "Contents/Resources/app.asar");
      yield* verifyPackagedBundleIsSelfContained({ asarPath, verbose: input.verbose ?? false });
      yield* validateMacAppBundleHelpers(appPath);
    }
    yield* Effect.log(
      `[desktop-artifact] Validated macOS payload (${String(appPaths.length)} app bundle(s)).`,
    );
  },
);

export class LinuxPackagedAppMissingError extends Schema.TaggedError<LinuxPackagedAppMissingError>()(
  "LinuxPackagedAppMissingError",
  { stageDistDir: Schema.String },
) {
  override get message(): string {
    return `Expected electron-builder to leave resources/app.asar under ${this.stageDistDir}/linux*-unpacked.`;
  }
}

export const validateLinuxPackagedPayload = Effect.fn(
  "desktopArtifact.validateLinuxPackagedPayload",
)(function* (input: { readonly stageDistDir: string; readonly verbose?: boolean }) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const asarPaths = (yield* fs.readDirectory(input.stageDistDir))
    .filter((entry) => entry.startsWith("linux") && entry.endsWith("-unpacked"))
    .map((entry) => path.join(input.stageDistDir, entry, "resources/app.asar"));
  if (asarPaths.length === 0) {
    return yield* new LinuxPackagedAppMissingError({ stageDistDir: input.stageDistDir });
  }
  for (const asarPath of asarPaths) {
    yield* verifyPackagedBundleIsSelfContained({ asarPath, verbose: input.verbose ?? false });
  }
  yield* Effect.log(
    `[desktop-artifact] Validated Linux payload (${String(asarPaths.length)} app bundle(s)).`,
  );
});

export const copyDesktopBuildArtifacts = Effect.fn("copyDesktopBuildArtifacts")(function* (
  stageDistDir: string,
  outputDir: string,
  includeDirectories = false,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stageEntries = yield* fs.readDirectory(stageDistDir);
  yield* fs.makeDirectory(outputDir, { recursive: true });

  const copiedArtifacts: string[] = [];
  for (const entry of stageEntries) {
    const from = path.join(stageDistDir, entry);
    const stat = yield* fs.stat(from).pipe(Effect.orElseSucceed(() => null));
    if (!stat || (stat.type !== "File" && !(includeDirectories && stat.type === "Directory")))
      continue;

    const to = path.join(outputDir, entry);
    // Replace whatever a reused output dir already holds at this path. fs.cp refuses to
    // overwrite a directory with a file or a file with a directory, and only merges into
    // an existing directory, so a stale entry of either type must go first.
    yield* fs.remove(to, { recursive: true, force: true });
    yield* Effect.tryPromise({
      try: () =>
        NodeFSP.cp(from, to, {
          recursive: true,
          force: true,
          verbatimSymlinks: true,
        }),
      catch: (cause) => new DesktopBuildArtifactCopyError({ from, to, cause }),
    });
    copiedArtifacts.push(to);
  }

  return copiedArtifacts;
});
