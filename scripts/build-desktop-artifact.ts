#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off -- Node crypto verifies the staged archive integrity.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import rootPackageJson from "../package.json" with { type: "json" };
import desktopPackageJson from "../apps/desktop/package.json" with { type: "json" };
import gnomeCaptureBundle from "../apps/desktop/gnome-extension/bundle.json" with { type: "json" };
import serverPackageJson from "../apps/server/package.json" with { type: "json" };
import {
  ReleasePackageManifestError,
  releasePackageFiles,
  updateReleasePackageVersions,
} from "./update-release-package-versions.ts";
import { applyWebBrandAssets } from "./apply-web-brand-assets.ts";
import { type WebAssetBrand } from "./lib/brand-assets.ts";
import {
  findInlinedExternalPackages,
  selectCliRuntimeExternalDependencies,
} from "./lib/cli-external-packages.ts";
import { loadRepoEnv } from "./lib/public-config.ts";
import { resolveCatalogDependencies } from "./lib/resolve-catalog.ts";
import { resolveTaggedSourceVersion } from "./lib/tagged-source-version.ts";
import { reportBuildProgress } from "./report-build-progress.mjs";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";
import { STARDUST_WINDOWS_BRAND } from "@t3tools/shared/stardustWindowsBrand";
import {
  BuildPlatform,
  BuildArch,
  type StagePackageJson,
} from "./lib/desktop-artifact/BuildTargets.ts";
import {
  RepoRoot,
  encodeJsonString,
  decodeReleasePackageManifest,
  encodeStageWorkspaceConfig,
  readWorkspaceConfig,
  PLATFORM_CONFIG,
  resolveBuildOptions,
} from "./lib/desktop-artifact/BuildOptions.ts";
import {
  UnsupportedDesktopBuildPlatformError,
  DesktopBuildDependencyResolutionError,
  MissingServerProductionDependenciesError,
  ExternalizedBundleError,
  InlinedNativePackageError,
  InlinedExternalPackageError,
  MissingDesktopBuildInputError,
  MacProvisioningProfileNotFoundError,
  DesktopBuildDistDirectoryMissingError,
  DesktopBuildNoArtifactsProducedError,
} from "./lib/desktop-artifact/BuildErrors.ts";
import {
  resolveGitCommitHash,
  resolvePythonForNodeGyp,
  type ResolvedBuildOptions,
  runCommand,
  withDesktopBuildLock,
  preflightLinuxDesktopBuild,
  preflightMacDesktopBuild,
  preflightWindowsDesktopBuild,
} from "./lib/desktop-artifact/BuildCommands.ts";
import {
  STAGE_INSTALL_ARGS,
  WINDOWS_SERVER_ASAR_RESOURCE,
  WINDOWS_SERVER_RESOURCE_SOURCE_DIR,
  WSL_RUNTIME_ARCHIVE_EXTRA_RESOURCE,
  WSL_RUNTIME_ARCHIVE_HASH_EXTRA_RESOURCE,
  bundlesWslRuntime,
} from "./lib/desktop-artifact/BuildResources.ts";
import {
  resolveDesktopUpdateChannel,
  resolveDesktopWebAssetBrand,
  resolveDesktopBuildIconAssets,
  resolvePackageManagerUserAgent,
  createBuildConfig,
} from "./lib/desktop-artifact/BuildConfig.ts";
import {
  MacPasskeySigningConfigurationResolutionError,
  resolveMacPasskeySigningConfiguration,
  type MacWebAuthnEntitlements,
  resolveMacWebAuthnEntitlements,
  renderMacPasskeyEntitlements,
} from "./lib/desktop-artifact/MacSigning.ts";
import {
  omitDesktopOfflineSpeechDependencies,
  resolveMergedStageDependencies,
  stageCursorSdkPlatformPackages,
  stageKeyringNativeBinaries,
  stageClerkPasskeyNativeBinaries,
  createStageWorkspaceConfig,
  createStagePatchedDependencies,
  findStorePackageDirectory,
  hasNativeLoaderMarkers,
  resolveDesktopRuntimeDependencies,
} from "./lib/desktop-artifact/StageDependencies.ts";
import {
  stageLinuxCaptureHelper,
  stageResourceMonitor,
  stageBrowserSecret,
  stageAppleSpeech,
  stageDesktopDmgBackground,
} from "./lib/desktop-artifact/NativeResources.ts";
import {
  validateBundledClientAssets,
  validateBundledClientFreshness,
  assertPlatformBuildResources,
  validateMacPackagedPayload,
  validateLinuxPackagedPayload,
  copyDesktopBuildArtifacts,
} from "./lib/desktop-artifact/BuildValidation.ts";
import {
  BUNDLE_SELF_CONTAINED_SENTINEL,
  stageWslRuntimeArchive,
  copyDistWithoutSourcemaps,
  stageWindowsServerSidecar,
  validateWindowsPackagedPayload,
} from "./lib/desktop-artifact/WindowsPayload.ts";
export {
  readWorkspaceConfig,
  resolveResourceMonitorRustTargets,
  resourceMonitorExecutableName,
  UnsupportedHostBuildPlatformError,
  UnsupportedDesktopBuildArchitectureError,
  InvalidMockUpdateServerPortError,
  resolveMockUpdateServerPort,
  resolveBuildOptions,
} from "./lib/desktop-artifact/BuildOptions.ts";
export {
  KeyringNativePackageMissingError,
  ClerkPasskeyNativePackageMissingError,
  BuildCommandFailedError,
  LINUX_DESKTOP_BUILD_PREREQUISITES,
  LinuxDesktopBuildPrerequisitesMissingError,
  MacDesktopBuildPrerequisitesMissingError,
  WindowsDesktopBuildPrerequisitesMissingError,
  ResourceMonitorBuildOutputMissingError,
  LinuxBrowserSecretHostError,
  DesktopIconSourceMissingError,
  DesktopDmgBackgroundSourceMissingError,
  BundledClientAssetsMissingError,
  UnsupportedDesktopBuildPlatformError,
  DesktopBuildDependencyResolutionError,
  MissingServerProductionDependenciesError,
  ExternalizedBundleError,
  BundleNotSelfContainedError,
  InlinedNativePackageError,
  InlinedExternalPackageError,
  MissingDesktopBuildInputError,
  StaleBundledClientError,
  MacProvisioningProfileNotFoundError,
  DesktopBuildDistDirectoryMissingError,
  DesktopBuildArtifactCopyError,
  DesktopBuildNoArtifactsProducedError,
  WslRuntimeArchiveMissingError,
  WindowsServerSidecarPackError,
  WindowsPrimaryNativeProbeError,
  WindowsPackagedPayloadValidationError,
  LinuxIconResizeError,
} from "./lib/desktop-artifact/BuildErrors.ts";
export {
  DesktopBuildAlreadyRunningError,
  preflightLinuxDesktopBuild,
  preflightMacDesktopBuild,
  preflightWindowsDesktopBuild,
} from "./lib/desktop-artifact/BuildCommands.ts";
export {
  STAGE_INSTALL_ARGS,
  DESKTOP_ELECTRON_LANGUAGES,
  DESKTOP_FILE_EXCLUSIONS,
  WINDOWS_FILE_EXCLUSIONS,
  resolveWindowsFileExclusions,
  MAC_FILE_EXCLUSIONS,
  LINUX_FILE_EXCLUSIONS,
  resolveMacFileExclusions,
  WINDOWS_SERVER_ASAR_RESOURCE,
  WINDOWS_NATIVE_ASAR_UNPACK_GLOB,
  WINDOWS_SERVER_ASAR_UNPACK_GLOBS,
  WINDOWS_SERVER_ASAR_IGNORE_GLOBS,
  resolveWindowsServerAsarIgnoreGlobs,
  WINDOWS_PACKAGED_PAYLOAD_FILE_LIMIT,
  WINDOWS_SERVER_RESOURCE_SOURCE_DIR,
  WINDOWS_SERVER_EXTRA_RESOURCES,
  WSL_RUNTIME_ARCHIVE_NAME,
  WSL_RUNTIME_ARCHIVE_HASH_NAME,
  WSL_RUNTIME_ARCHIVE_EXTRA_RESOURCE,
  WSL_RUNTIME_ARCHIVE_HASH_EXTRA_RESOURCE,
  bundlesWslRuntime,
  WSL_RUNTIME_EXTRA_RESOURCES,
  DESKTOP_EXTRA_RESOURCES,
  LINUX_CAPTURE_EXTRA_RESOURCES,
  LINUX_BROWSER_SECRET_EXTRA_RESOURCES,
  MAC_APPLE_SPEECH_EXTRA_RESOURCES,
} from "./lib/desktop-artifact/BuildResources.ts";
export {
  resolveGitHubPublishConfig,
  resolveDesktopUpdateChannel,
  isDesktopPreviewVersion,
  resolveDesktopWebAssetBrand,
  resolveDesktopBuildIconAssets,
  resolveMockUpdateServerUrl,
  resolvePackageManagerUserAgent,
  resolveDesktopProductName,
  createBuildConfig,
} from "./lib/desktop-artifact/BuildConfig.ts";
export {
  MacPasskeySigningConfigurationResolutionError,
  type MacPasskeySigningConfiguration,
  InvalidMacPasskeyRpDomainReason,
  InvalidMacPasskeyRpDomainError,
  InvalidAppleTeamIdError,
  MissingMacPasskeyProvisioningProfileError,
  MissingMacPasskeyDomainConfigurationError,
  InvalidMacPasskeyPublishableKeyError,
  MissingMacPasskeyRpDomainError,
  MacPasskeySigningConfigurationError,
  isMacPasskeySigningConfigurationError,
  resolveMacPasskeySigningConfiguration,
  type MacWebAuthnEntitlements,
  resolveMacWebAuthnEntitlements,
  renderMacPasskeyEntitlements,
} from "./lib/desktop-artifact/MacSigning.ts";
export {
  resolveFffNativeDependencies,
  resolveMergedStageDependencies,
  stageCursorSdkPlatformPackages,
  type ClerkPasskeyNativeArtifact,
  resolveClerkPasskeyNativeArtifacts,
  resolveKeyringNativeArtifacts,
  createStageWorkspaceConfig,
  createStagePatchedDependencies,
  ancestorNodeModulesPaths,
  copyDirectoryPreservingSymlinks,
  resolveDesktopRuntimeDependencies,
} from "./lib/desktop-artifact/StageDependencies.ts";
export {
  stageLinuxCaptureHelper,
  stageResourceMonitor,
  stageBrowserSecret,
  stageAppleSpeech,
  stageDesktopDmgBackground,
  stageLinuxIconSize,
} from "./lib/desktop-artifact/NativeResources.ts";
export {
  verifyPackagedBundleIsSelfContained,
  validateBundledClientFreshness,
  MacPackagedAppMissingError,
  MacPackagedBundleMetadataError,
  validateMacPackagedPayload,
  LinuxPackagedAppMissingError,
  validateLinuxPackagedPayload,
  copyDesktopBuildArtifacts,
} from "./lib/desktop-artifact/BuildValidation.ts";
export {
  stageWslRuntimeArchive,
  wslRuntimeArchiveStem,
  parseWslRuntimeArchiveMembers,
  packWindowsServerAsar,
  copyDistWithoutSourcemaps,
  pruneServerStageBeforePack,
  stageWindowsServerSidecar,
  verifyWindowsPrimaryFffNativeLoad,
  verifyWindowsPackagedRuntime,
  validateWindowsPackagedPayload,
} from "./lib/desktop-artifact/WindowsPayload.ts";

export class DesktopBuildManifestRestoreError extends Schema.TaggedError<DesktopBuildManifestRestoreError>()(
  "DesktopBuildManifestRestoreError",
  { failures: Schema.Array(ReleasePackageManifestError) },
) {
  override get message(): string {
    return `Failed to restore release manifests: ${this.failures.map((failure) => failure.filePath).join(", ")}`;
  }
}

// The artifact entry point holds the checkout lock through staging/packaging,
// so it calls this implementation without reacquiring its own lock.
const buildDesktopBundlesUnlocked = Effect.fn("buildDesktopBundlesUnlocked")(function* (
  repoRoot: string,
  appVersion: string,
  verbose: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Packaging stages the native helpers separately for the requested target architecture.
  const task = "build:desktop:bundle";
  const spawnCommand = yield* resolveSpawnCommand("vp", ["run", task]);
  yield* Effect.acquireUseRelease(
    Effect.forEach(releasePackageFiles, (relativePath) =>
      Effect.gen(function* () {
        const filePath = path.join(repoRoot, relativePath);
        const contents = yield* fs.readFileString(filePath);
        const needsRestore = yield* decodeReleasePackageManifest(contents).pipe(
          Effect.map((manifest) => manifest.version !== appVersion),
          // Let alignment report invalid manifests after any preceding writes.
          Effect.orElseSucceed(() => false),
        );
        return { filePath, contents, needsRestore };
      }),
    ),
    () =>
      Effect.gen(function* () {
        yield* updateReleasePackageVersions(appVersion, { rootDir: repoRoot });
        // The compiler must stop reading the aligned manifests before restoration.
        yield* runCommand(
          ChildProcess.make(spawnCommand.command, spawnCommand.args, {
            cwd: repoRoot,
            shell: spawnCommand.shell,
            env: {
              APP_VERSION: appVersion,
              T3CODE_DESKTOP_SOURCEMAP: "false",
              T3CODE_WEB_SOURCEMAP: "false",
            },
            extendEnv: true,
          }),
          { label: `vp run ${task}`, verbose },
        ).pipe(Effect.scoped);
      }),
    (originals, exit) =>
      Effect.gen(function* () {
        const [, failures] = yield* Effect.partition(
          originals.filter(({ needsRestore }) => needsRestore),
          ({ filePath, contents }) =>
            fs
              .writeFileString(filePath, contents)
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new ReleasePackageManifestError({ operation: "write", filePath, cause }),
                ),
              ),
        );
        if (failures.length === 0) return;
        const error = new DesktopBuildManifestRestoreError({ failures });
        if (Exit.isFailure(exit)) {
          // Cleanup must not hide the original build or alignment failure.
          yield* Effect.logError(error);
        } else {
          return yield* error;
        }
      }),
  );
});

export const buildDesktopBundles = Effect.fn("buildDesktopBundles")(
  (repoRoot: string, appVersion: string, verbose: boolean) =>
    withDesktopBuildLock(repoRoot, buildDesktopBundlesUnlocked(repoRoot, appVersion, verbose)),
);

const buildDesktopArtifactUnlocked = Effect.fn("buildDesktopArtifactUnlocked")(function* (
  options: ResolvedBuildOptions,
  appVersion: string,
  report: (percent: number, stage: string) => Effect.Effect<void>,
) {
  const repoRoot = yield* RepoRoot;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const hostPlatform = yield* HostProcess.Platform;
  if (hostPlatform === "linux" && options.platform === "linux") {
    yield* preflightLinuxDesktopBuild(options.arch);
  }
  if (hostPlatform === "darwin" && options.platform === "mac") {
    yield* preflightMacDesktopBuild(options.arch);
  }
  if (hostPlatform === "win32" && options.platform === "win") {
    yield* preflightWindowsDesktopBuild({
      arch: options.arch,
      bundlesWslRuntime: bundlesWslRuntime({
        platform: options.platform,
        runtimeArchivePath: options.wslRuntime,
      }),
    });
  }
  const workspaceConfig = yield* readWorkspaceConfig();
  const workspaceCatalog = workspaceConfig.catalog ?? {};
  const workspaceOverrides = workspaceConfig.overrides ?? {};
  const workspacePatchedDependencies = workspaceConfig.patchedDependencies ?? {};
  const workspaceAllowBuilds = workspaceConfig.allowBuilds ?? {};

  const platformConfig = PLATFORM_CONFIG[options.platform];
  if (!platformConfig) {
    return yield* new UnsupportedDesktopBuildPlatformError({
      platform: options.platform,
    });
  }

  const electronVersion = desktopPackageJson.dependencies.electron;

  const serverDependencies = serverPackageJson.dependencies;
  if (!serverDependencies || Object.keys(serverDependencies).length === 0) {
    return yield* new MissingServerProductionDependenciesError({
      manifestPath: "apps/server/package.json",
    });
  }

  const resolvedOverrides = yield* Effect.try({
    try: () => resolveCatalogDependencies(workspaceOverrides, workspaceCatalog, "apps/desktop"),
    catch: (cause) =>
      new DesktopBuildDependencyResolutionError({
        kind: "workspace-overrides",
        manifestPath: "pnpm-workspace.yaml",
        cause,
      }),
  });

  const resolvedServerDependencies = yield* Effect.try({
    try: () => resolveCatalogDependencies(serverDependencies, workspaceCatalog, "apps/server"),
    catch: (cause) =>
      new DesktopBuildDependencyResolutionError({
        kind: "server-production",
        manifestPath: "apps/server/package.json",
        cause,
      }),
  });
  const resolvedServerRuntimeExternalDependencies = omitDesktopOfflineSpeechDependencies(
    selectCliRuntimeExternalDependencies(resolvedServerDependencies),
  );
  const resolvedDesktopRuntimeDependencies = yield* Effect.try({
    try: () =>
      resolveDesktopRuntimeDependencies(
        desktopPackageJson.dependencies,
        workspaceCatalog,
        options.platform,
      ),
    catch: (cause) =>
      new DesktopBuildDependencyResolutionError({
        kind: "desktop-runtime",
        manifestPath: "apps/desktop/package.json",
        cause,
      }),
  });

  const iconAssets = resolveDesktopBuildIconAssets(appVersion);
  const commitHash = yield* resolveGitCommitHash(repoRoot);
  const mkdir = options.keepStage ? fs.makeTempDirectory : fs.makeTempDirectoryScoped;
  const stageRoot = yield* mkdir({
    prefix: `t3code-desktop-${options.platform}-stage-`,
  });

  const stageAppDir = path.join(stageRoot, "app");
  const stageResourcesDir = path.join(stageAppDir, "apps/desktop/resources");
  const distDirs = {
    desktopDist: path.join(repoRoot, "apps/desktop/dist-electron"),
    desktopResources: path.join(repoRoot, "apps/desktop/resources"),
    serverDist: path.join(repoRoot, "apps/server/dist"),
  };
  const bundledClientEntry = path.join(distDirs.serverDist, "client/index.html");

  if (!options.skipBuild) {
    yield* report(15, "编译桌面应用");
    yield* Effect.log("[desktop-artifact] Building desktop/server/web artifacts...");
    yield* buildDesktopBundlesUnlocked(repoRoot, appVersion, options.verbose);
  } else {
    yield* Effect.log(
      "[desktop-artifact] Reusing existing desktop/server/web bundles (--skip-build).",
    );
  }

  yield* report(40, "核对编译产物");
  const requiredBuildInputs = [
    { artifact: "desktop-dist", artifactPath: distDirs.desktopDist },
    { artifact: "desktop-resources", artifactPath: distDirs.desktopResources },
    { artifact: "server-dist", artifactPath: distDirs.serverDist },
  ] as const;
  for (const input of requiredBuildInputs) {
    if (!(yield* fs.exists(input.artifactPath))) {
      return yield* new MissingDesktopBuildInputError({
        ...input,
        buildCommand: "vp run build:desktop",
      });
    }
  }

  // Inlined native loaders resolve relative to the bundle and can silently fall back to slower JS; reject them.
  {
    const chunkNames = (yield* fs.readDirectory(distDirs.serverDist)).filter((entry) =>
      entry.endsWith(".mjs"),
    );
    let totalRegions = 0;
    const inlined = new Set<string>();
    const inlinedPackages = new Set<string>();
    for (const chunkName of chunkNames) {
      const source = yield* fs.readFileString(path.join(distDirs.serverDist, chunkName));
      const scan = findInlinedExternalPackages(source);
      totalRegions += scan.regionCount;
      for (const name of scan.inlined) inlined.add(name);
      for (const name of scan.inlinedPackages) inlinedPackages.add(name);
    }
    if (inlined.size > 0) {
      return yield* new InlinedExternalPackageError({
        packages: [...inlined].sort(),
      });
    }
    // Zero regions means the marker scan failed, not that the bundle is clean.
    if (totalRegions === 0) {
      return yield* new InlinedExternalPackageError({
        packages: ["<no module regions found; the bundle scan needs updating>"],
      });
    }
    const nativeInlined: string[] = [];
    for (const name of [...inlinedPackages].sort()) {
      const packageDir = yield* findStorePackageDirectory(repoRoot, name);
      if (packageDir === null) continue;
      if (yield* hasNativeLoaderMarkers(packageDir)) nativeInlined.push(name);
    }
    if (nativeInlined.length > 0) {
      return yield* new InlinedNativePackageError({ packages: nativeInlined });
    }

    if (!inlinedPackages.has(BUNDLE_SELF_CONTAINED_SENTINEL)) {
      return yield* new ExternalizedBundleError({
        sentinel: BUNDLE_SELF_CONTAINED_SENTINEL,
        inlinedPackageCount: inlinedPackages.size,
      });
    }
  }

  if (!(yield* fs.exists(bundledClientEntry))) {
    return yield* new MissingDesktopBuildInputError({
      artifact: "bundled-server-client",
      artifactPath: bundledClientEntry,
      buildCommand: "vp run build:desktop",
    });
  }

  yield* validateBundledClientFreshness(
    path.join(repoRoot, "apps/web/dist/index.html"),
    bundledClientEntry,
  );

  // Stardust: keep the production web brand under the nightly-named native shell.
  const webAssetBrandOverride = yield* Config.String("T3CODE_DESKTOP_WEB_ASSET_BRAND").pipe(
    Config.option,
  );
  const webAssetBrand: WebAssetBrand = Option.contains(webAssetBrandOverride, "production")
    ? "production"
    : resolveDesktopWebAssetBrand(appVersion);
  yield* applyWebBrandAssets(webAssetBrand, "apps/server/dist/client");
  yield* Effect.log(`[desktop-artifact] Applied ${webAssetBrand} web client branding.`);
  yield* validateBundledClientAssets(path.dirname(bundledClientEntry));

  yield* fs.makeDirectory(path.join(stageAppDir, "apps/desktop"), { recursive: true });
  if (options.platform !== "win") {
    yield* fs.makeDirectory(path.join(stageAppDir, "apps/server"), { recursive: true });
  }

  yield* report(50, "准备打包文件");
  yield* Effect.log("[desktop-artifact] Staging release app...");
  yield* copyDistWithoutSourcemaps(
    distDirs.desktopDist,
    path.join(stageAppDir, "apps/desktop/dist-electron"),
  );
  yield* fs.copy(distDirs.desktopResources, stageResourcesDir);
  if (options.platform === "linux") {
    const extensionDir = path.join(stageAppDir, "apps/desktop/gnome-extension");
    yield* fs.makeDirectory(extensionDir, { recursive: true });
    for (const file of gnomeCaptureBundle.files) {
      yield* fs.copyFile(
        path.join(repoRoot, "apps/desktop/gnome-extension", file),
        path.join(extensionDir, file),
      );
    }
  }
  if (options.platform === "mac" && options.target === "dmg") {
    yield* stageDesktopDmgBackground(
      stageResourcesDir,
      resolveDesktopUpdateChannel(appVersion),
      options.verbose,
    );
  }
  if (options.platform !== "win") {
    yield* copyDistWithoutSourcemaps(
      distDirs.serverDist,
      path.join(stageAppDir, "apps/server/dist"),
    );
  }
  yield* stageResourceMonitor({
    repoRoot,
    stageResourcesDir,
    platform: options.platform,
    arch: options.arch,
    verbose: options.verbose,
  });
  if (options.platform === "linux") {
    for (const backend of ["kde", "hyprland"] as const)
      yield* stageLinuxCaptureHelper({
        backend,
        repoRoot,
        stageResourcesDir,
        arch: options.arch,
        verbose: options.verbose,
      });
  }
  yield* stageBrowserSecret({
    repoRoot,
    stageResourcesDir,
    platform: options.platform,
    arch: options.arch,
    verbose: options.verbose,
  });
  yield* stageAppleSpeech({
    repoRoot,
    stageResourcesDir,
    platform: options.platform,
    arch: options.arch,
    verbose: options.verbose,
  });

  yield* assertPlatformBuildResources(
    options.platform,
    stageResourcesDir,
    {
      macIconPng: path.join(repoRoot, iconAssets.macIconPng),
      linuxIconPng: path.join(repoRoot, iconAssets.linuxIconPng),
      windowsIconIco: path.join(repoRoot, iconAssets.windowsIconIco),
    },
    options.verbose,
  );

  // electron-builder is filtering out stageResourcesDir directory in the AppImage for production
  const stageProdResourcesDir = path.join(stageAppDir, "apps/desktop/prod-resources");
  yield* fs.copy(stageResourcesDir, stageProdResourcesDir);
  for (const file of ["LICENSE", "NOTICE"]) {
    yield* fs.copyFile(path.join(repoRoot, file), path.join(stageProdResourcesDir, file));
  }
  yield* fs.copyFile(
    path.join(path.dirname(bundledClientEntry), "third-party-licenses.json"),
    path.join(stageProdResourcesDir, "third-party-licenses.json"),
  );

  const configuredMacPasskeySigning =
    options.platform === "mac" && options.signed
      ? yield* Effect.try({
          try: () => resolveMacPasskeySigningConfiguration(loadRepoEnv({ repoRoot })),
          catch: MacPasskeySigningConfigurationResolutionError.fromCause,
        })
      : undefined;
  const macPasskeySigning = configuredMacPasskeySigning
    ? {
        ...configuredMacPasskeySigning,
        provisioningProfilePath: path.resolve(
          repoRoot,
          configuredMacPasskeySigning.provisioningProfilePath,
        ),
      }
    : undefined;
  const macEntitlementsPath = macPasskeySigning
    ? path.join(stageAppDir, "entitlements.mac.plist")
    : undefined;
  let macWebAuthn: MacWebAuthnEntitlements | undefined;
  if (macPasskeySigning && macEntitlementsPath) {
    if (!(yield* fs.exists(macPasskeySigning.provisioningProfilePath))) {
      return yield* new MacProvisioningProfileNotFoundError({
        provisioningProfilePath: macPasskeySigning.provisioningProfilePath,
      });
    }
    macWebAuthn = resolveMacWebAuthnEntitlements(
      yield* fs.readFileString(macPasskeySigning.provisioningProfilePath),
      macPasskeySigning,
    );
    yield* Effect.log(
      `[desktop-artifact] In-app browser passkeys: Touch ID ${macWebAuthn.touchIdKeychainAccessGroup ? "enabled" : "disabled"}, browser passkeys ${macWebAuthn.browserPasskeys ? "enabled" : "disabled"}.`,
    );
    yield* fs.writeFileString(
      macEntitlementsPath,
      renderMacPasskeyEntitlements(macPasskeySigning, macWebAuthn),
    );
  }

  const stageDependencies =
    options.platform === "win"
      ? { ...resolvedDesktopRuntimeDependencies }
      : resolveMergedStageDependencies({
          platform: options.platform,
          serverDependencies: resolvedServerDependencies,
          desktopDependencies: resolvedDesktopRuntimeDependencies,
          arch: options.arch,
          fffNodeVersion: serverPackageJson.dependencies["@ff-labs/fff-node"],
        });
  const stagePatchedDependencies = createStagePatchedDependencies(
    workspacePatchedDependencies,
    stageDependencies,
  );
  const windowsServerAsarPath =
    options.platform === "win"
      ? path.join(stageAppDir, WINDOWS_SERVER_RESOURCE_SOURCE_DIR, WINDOWS_SERVER_ASAR_RESOURCE)
      : undefined;
  if (
    (options.platform === "win" || options.platform === "mac") &&
    /^[1-9]\d*\.\d+\.\d+$/.test(appVersion)
  ) {
    yield* fs.writeFileString(
      path.join(stageProdResourcesDir, "stardust-build.json"),
      yield* encodeJsonString({ communityVersion: appVersion, sourceCommit: commitHash }),
    );
  }
  const stagePackageJson: StagePackageJson = {
    name: "stardust",
    version: appVersion,
    buildVersion: appVersion,
    t3codeCommitHash: commitHash,
    // Read by apps/desktop/src/preview/Passkeys.ts; must match the signed entitlements.
    ...(macWebAuthn ? { t3codeWebAuthn: macWebAuthn } : {}),
    private: true,
    packageManager: rootPackageJson.packageManager,
    description:
      options.platform === "win"
        ? STARDUST_WINDOWS_BRAND.description
        : "Stardust is an open-source desktop app for coding agents. Work with your existing agent subscriptions, review code changes, and run commands in your projects. Connect from desktop, web, or mobile to continue working remotely.",
    license: "MIT",
    homepage: "https://github.com/zds-xiaoxin/stardust",
    author: options.platform === "win" ? STARDUST_WINDOWS_BRAND.publisher : "T3 Tools",
    main: "apps/desktop/dist-electron/boot.cjs",
    build: yield* createBuildConfig(
      options.platform,
      options.target,
      appVersion,
      options.signed,
      options.mockUpdates,
      options.mockUpdateServerPort,
      macPasskeySigning && macEntitlementsPath
        ? {
            entitlementsPath: macEntitlementsPath,
            provisioningProfilePath: macPasskeySigning.provisioningProfilePath,
          }
        : undefined,
      bundlesWslRuntime({ platform: options.platform, runtimeArchivePath: options.wslRuntime }),
      options.arch,
    ),
    dependencies: stageDependencies,
    devDependencies: {
      electron: electronVersion,
    },
  };

  const stagePackageJsonString = yield* encodeJsonString(stagePackageJson);
  yield* fs.writeFileString(path.join(stageAppDir, "package.json"), `${stagePackageJsonString}\n`);
  const stageWorkspaceConfig = createStageWorkspaceConfig({
    platform: options.platform,
    arch: options.arch,
    allowBuilds: workspaceAllowBuilds,
    patchedDependencies: stagePatchedDependencies,
    overrides: resolvedOverrides,
  });
  const stageWorkspaceConfigString = yield* encodeStageWorkspaceConfig(stageWorkspaceConfig);
  yield* fs.writeFileString(
    path.join(stageAppDir, "pnpm-workspace.yaml"),
    stageWorkspaceConfigString,
  );

  if (Object.keys(stagePatchedDependencies).length > 0) {
    yield* fs.copy(path.join(repoRoot, "patches"), path.join(stageAppDir, "patches"));
  }

  yield* report(60, "安装打包依赖");
  yield* Effect.log("[desktop-artifact] Installing staged production dependencies...");
  const installCommand = yield* resolveSpawnCommand("vp", [...STAGE_INSTALL_ARGS]);
  yield* runCommand(
    ChildProcess.make(installCommand.command, installCommand.args, {
      cwd: stageAppDir,
      shell: installCommand.shell,
    }),
    { label: "vp install --prod", verbose: options.verbose },
  );
  if (Object.keys(stagePatchedDependencies).length > 0) {
    yield* fs.remove(path.join(stageAppDir, "patches"), { recursive: true, force: true });
  }
  yield* stageClerkPasskeyNativeBinaries(stageAppDir, options.platform, options.arch);
  if (options.platform !== "win") {
    yield* stageKeyringNativeBinaries(stageAppDir, options.platform, options.arch);
  }

  if (options.platform === "win" && windowsServerAsarPath) {
    yield* report(70, "打包服务端");
    yield* stageWindowsServerSidecar({
      stageRoot,
      repoRoot,
      serverDistDir: distDirs.serverDist,
      arch: options.arch,
      appVersion,
      runtimeExternalDependencies: resolvedServerRuntimeExternalDependencies,
      fffNodeVersion: serverPackageJson.dependencies["@ff-labs/fff-node"],
      allowBuilds: workspaceAllowBuilds,
      patchedDependencies: workspacePatchedDependencies,
      overrides: resolvedOverrides,
      asarPath: windowsServerAsarPath,
      verbose: options.verbose,
    });
  }
  yield* stageCursorSdkPlatformPackages(
    path.join(
      options.platform === "win" ? path.join(stageRoot, "server") : stageAppDir,
      "node_modules",
    ),
    path.join(stageProdResourcesDir, "cursor-sdk"),
  );
  if (
    options.wslRuntime !== undefined &&
    bundlesWslRuntime({ platform: options.platform, runtimeArchivePath: options.wslRuntime })
  ) {
    yield* stageWslRuntimeArchive({
      sourceArchivePath: options.wslRuntime,
      archivePath: path.join(stageAppDir, WSL_RUNTIME_ARCHIVE_EXTRA_RESOURCE.from),
      hashPath: path.join(stageAppDir, WSL_RUNTIME_ARCHIVE_HASH_EXTRA_RESOURCE.from),
    });
  }

  // electron-builder treats empty signing variables as enabled; scrub them before spawning.
  const buildEnv: NodeJS.ProcessEnv = {
    ...process.env,
  };
  buildEnv.npm_config_user_agent = resolvePackageManagerUserAgent(rootPackageJson.packageManager);
  for (const [key, value] of Object.entries(buildEnv)) {
    if (value === "") {
      delete buildEnv[key];
    }
  }
  if (options.platform === "linux") {
    // fpm uses system xz through tar; threading cuts compression time on many-core runners.
    buildEnv.XZ_DEFAULTS = "-T0";
  }
  if (options.platform === "win") {
    // Windows signs only through Azure Trusted Signing. Off Windows,
    // electron-builder's signtool manager would read CSC_LINK (the macOS
    // certificate) as a Windows certificate.
    delete buildEnv.CSC_LINK;
    delete buildEnv.CSC_KEY_PASSWORD;
  }
  if (!options.signed) {
    buildEnv.CSC_IDENTITY_AUTO_DISCOVERY = "false";
    delete buildEnv.CSC_LINK;
    delete buildEnv.CSC_KEY_PASSWORD;
    delete buildEnv.APPLE_API_KEY;
    delete buildEnv.APPLE_API_KEY_ID;
    delete buildEnv.APPLE_API_ISSUER;
  }

  if (hostPlatform === "win32") {
    const python = yield* resolvePythonForNodeGyp();
    if (python) {
      buildEnv.PYTHON = python;
      buildEnv.npm_config_python = python;
    }
    buildEnv.npm_config_msvs_version = buildEnv.npm_config_msvs_version ?? "2022";
    buildEnv.GYP_MSVS_VERSION = buildEnv.GYP_MSVS_VERSION ?? "2022";
  }
  if (options.verbose) {
    const debugNamespaces = [
      "electron-builder",
      "electron-builder:*",
      ...(options.platform === "mac" ? ["electron-osx-sign*", "electron-notarize*"] : []),
    ];
    buildEnv.DEBUG = [buildEnv.DEBUG, ...debugNamespaces].filter(Boolean).join(",");
  }

  yield* Effect.log(
    `[desktop-artifact] Building ${options.platform}/${options.target} (arch=${options.arch}, version=${appVersion})...`,
  );
  const builderArgs = [
    "exec",
    "--filter",
    "@t3tools/desktop",
    "--",
    "electron-builder",
    "--projectDir",
    stageAppDir,
    platformConfig.cliFlag,
    `--${options.arch}`,
    "--publish",
    "never",
  ];
  yield* report(80, options.target === "dir" ? "生成应用目录" : "生成安装包");
  const builderCommand = yield* resolveSpawnCommand("vp", builderArgs, { env: buildEnv });
  yield* runCommand(
    ChildProcess.make(builderCommand.command, builderCommand.args, {
      cwd: repoRoot,
      env: buildEnv,
      shell: builderCommand.shell,
    }),
    {
      label: `vp exec --filter @t3tools/desktop -- electron-builder --projectDir ${stageAppDir} ${platformConfig.cliFlag} --${options.arch} --publish never`,
      verbose: options.verbose,
    },
  );

  yield* report(92, "校验打包产物");
  const stageDistDir = path.join(stageAppDir, "dist");
  if (!(yield* fs.exists(stageDistDir))) {
    return yield* new DesktopBuildDistDirectoryMissingError({
      distPath: stageDistDir,
      platform: options.platform,
      arch: options.arch,
    });
  }

  if (options.platform === "win") {
    yield* validateWindowsPackagedPayload({
      stageDistDir,
      appExecutableName: `${STARDUST_WINDOWS_BRAND.executableName}.exe`,
      targetArch: options.arch,
      appVersion,
      expectWslRuntime: bundlesWslRuntime({
        platform: options.platform,
        runtimeArchivePath: options.wslRuntime,
      }),
      verbose: options.verbose,
    });
  }
  // The probe runs on the host Node, so a cross-arch build skips it.
  if (
    options.platform === "linux" &&
    hostPlatform === "linux" &&
    options.arch === (yield* HostProcess.Architecture)
  ) {
    yield* validateLinuxPackagedPayload({ stageDistDir, verbose: options.verbose });
  }
  // x64 builds on arm64 runners; the arm64 check covers the shared JS bundle.
  if (options.platform === "mac" && options.arch === "arm64" && hostPlatform === "darwin") {
    yield* validateMacPackagedPayload({ stageDistDir, verbose: options.verbose });
  }

  yield* report(97, "复制打包产物");
  const copiedArtifacts = yield* copyDesktopBuildArtifacts(
    stageDistDir,
    options.outputDir,
    options.target === "dir" ||
      (options.platform === "win" && options.target === "nsis-with-unpacked"),
  );

  if (copiedArtifacts.length === 0) {
    return yield* new DesktopBuildNoArtifactsProducedError({
      distPath: stageDistDir,
      platform: options.platform,
      arch: options.arch,
    });
  }

  yield* Effect.log("[desktop-artifact] Done. Artifacts:").pipe(
    Effect.annotateLogs({ artifacts: copiedArtifacts }),
  );
  return copiedArtifacts.find((file) => /\.exe$/iu.test(file));
});

const buildDesktopArtifact = Effect.fn("buildDesktopArtifact")(function* (
  options: ResolvedBuildOptions,
) {
  const repoRoot = yield* RepoRoot;
  const version =
    options.version ?? resolveTaggedSourceVersion(repoRoot, serverPackageJson.version);
  const sourceThreadId = (yield* HostProcess.Environment).T3CODE_THREAD_ID?.trim();
  const jobId = NodeCrypto.randomUUID();
  const startedAtMs = yield* Clock.currentTimeMillis;
  let percent = 0;
  const report = (
    nextPercent: number,
    stage: string,
    status: "running" | "succeeded" | "failed" = "running",
    artifactPath?: string,
  ) => {
    if (options.platform !== "win") return Effect.void;
    return Effect.promise(() => {
      percent = nextPercent;
      return reportBuildProgress({
        jobId,
        ...(sourceThreadId ? { sourceThreadId } : {}),
        ...(artifactPath ? { artifactPath } : {}),
        project: "Glimmer",
        platform: "windows",
        version,
        label: options.target === "dir" ? "应用目录" : "安装包",
        stage,
        percent,
        status,
        startedAtMs,
        pid: process.pid,
        ...(status === "failed" ? { error: "请查看 Windows 打包日志。" } : {}),
      });
    });
  };
  yield* report(5, "准备打包");
  return yield* withDesktopBuildLock(
    repoRoot,
    buildDesktopArtifactUnlocked(options, version, report),
  ).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit)
        ? report(100, "打包完成", "succeeded", exit.value)
        : report(percent, "打包失败", "failed"),
    ),
    Effect.asVoid,
  );
});

const buildDesktopArtifactCli = Command.make("build-desktop-artifact", {
  platform: Flag.Literals("platform", BuildPlatform.literals).pipe(
    Flag.withDescription("Build platform (env: T3CODE_DESKTOP_PLATFORM)."),
    Flag.optional,
  ),
  target: Flag.String("target").pipe(
    Flag.withDescription(
      "Artifact target, for example dmg/AppImage/nsis (env: T3CODE_DESKTOP_TARGET).",
    ),
    Flag.optional,
  ),
  arch: Flag.Literals("arch", BuildArch.literals).pipe(
    Flag.withDescription("Build arch, for example arm64/x64/universal (env: T3CODE_DESKTOP_ARCH)."),
    Flag.optional,
  ),
  buildVersion: Flag.String("build-version").pipe(
    Flag.withDescription(
      "Compiled bundle and desktop package version (env: T3CODE_DESKTOP_VERSION).",
    ),
    Flag.optional,
  ),
  outputDir: Flag.String("output-dir").pipe(
    Flag.withDescription("Output directory for artifacts (env: T3CODE_DESKTOP_OUTPUT_DIR)."),
    Flag.optional,
  ),
  skipBuild: Flag.Boolean("skip-build").pipe(
    Flag.withDescription(
      "Skip `vp run build:desktop` and use existing dist artifacts (env: T3CODE_DESKTOP_SKIP_BUILD).",
    ),
    Flag.optional,
  ),
  keepStage: Flag.Boolean("keep-stage").pipe(
    Flag.withDescription("Keep temporary staging files (env: T3CODE_DESKTOP_KEEP_STAGE)."),
    Flag.optional,
  ),
  signed: Flag.Boolean("signed").pipe(
    Flag.withDescription(
      "Enable signing/notarization discovery; Windows uses Azure Trusted Signing (env: T3CODE_DESKTOP_SIGNED).",
    ),
    Flag.optional,
  ),
  verbose: Flag.Boolean("verbose").pipe(
    Flag.withDescription("Stream subprocess stdout (env: T3CODE_DESKTOP_VERBOSE)."),
    Flag.optional,
  ),
  mockUpdates: Flag.Boolean("mock-updates").pipe(
    Flag.withDescription("Enable mock updates (env: T3CODE_DESKTOP_MOCK_UPDATES)."),
    Flag.optional,
  ),
  mockUpdateServerPort: Flag.Int("mock-update-server-port").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))),
    Flag.withDescription("Mock update server port (env: T3CODE_DESKTOP_MOCK_UPDATE_SERVER_PORT)."),
    Flag.optional,
  ),
  wslRuntime: Flag.String("wsl-runtime").pipe(
    Flag.withDescription(
      "Path to the Linux CLI release archive (t3-<version>-linux-x64.tar.gz) to embed as the WSL runtime of a Windows build (env: T3CODE_DESKTOP_WSL_RUNTIME).",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription("Build a desktop artifact for T3 Code."),
  Command.withHandler((input) => Effect.flatMap(resolveBuildOptions(input), buildDesktopArtifact)),
);

const cliRuntimeLayer = Layer.mergeAll(Logger.layer([Logger.consolePretty()]), NodeServices.layer);

if (import.meta.main) {
  Command.run(buildDesktopArtifactCli, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide(cliRuntimeLayer),
    NodeRuntime.runMain,
  );
}
