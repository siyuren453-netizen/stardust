import * as HostProcess from "@t3tools/shared/HostProcess";
import desktopPackageJson from "../../../apps/desktop/package.json" with { type: "json" };
import {
  BRAND_ASSET_PATHS,
  resolveWebAssetBrandForChannel,
  type WebAssetBrand,
} from "../brand-assets.ts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { STARDUST_WINDOWS_BRAND } from "@t3tools/shared/stardustWindowsBrand";
import { DESKTOP_APP_ID, BuildPlatform, BuildArch } from "./BuildTargets.ts";
import { RepoRoot, AzureTrustedSigningOptionsConfig } from "./BuildOptions.ts";
import {
  DESKTOP_ELECTRON_LANGUAGES,
  DESKTOP_FILE_EXCLUSIONS,
  resolveWindowsFileExclusions,
  LINUX_FILE_EXCLUSIONS,
  resolveMacFileExclusions,
  WINDOWS_NATIVE_ASAR_UNPACK_GLOB,
  WINDOWS_SERVER_EXTRA_RESOURCES,
  WSL_RUNTIME_EXTRA_RESOURCES,
  DESKTOP_EXTRA_RESOURCES,
  LINUX_CAPTURE_EXTRA_RESOURCES,
  LINUX_BROWSER_SECRET_EXTRA_RESOURCES,
  MAC_APPLE_SPEECH_EXTRA_RESOURCES,
} from "./BuildResources.ts";

export interface DesktopBuildIconAssets {
  readonly macIconPng: string;
  readonly linuxIconPng: string;
  readonly windowsIconIco: string;
}

export const resolveGitHubPublishConfig = Effect.fn("resolveGitHubPublishConfig")(function* (
  updateChannel: "latest" | "nightly",
) {
  const env = yield* Config.all({
    updateRepository: Config.String("T3CODE_DESKTOP_UPDATE_REPOSITORY").pipe(Config.option),
    githubRepository: Config.String("GITHUB_REPOSITORY").pipe(Config.option),
  });
  const rawRepo = (
    Option.getOrUndefined(env.updateRepository)?.trim() ||
    Option.getOrUndefined(env.githubRepository)?.trim() ||
    ""
  ).trim();
  if (!rawRepo) return undefined;

  const [owner, repo, ...rest] = rawRepo.split("/");
  if (!owner || !repo || rest.length > 0) return undefined;
  // This fork must never bake the upstream project's feed into an app: that app would offer
  // upstream builds as updates. No feed is the safe default; the installed app then has no updater.
  if (["pingdotgg", "zds-xiaoxin"].includes(owner.toLowerCase())) return undefined;

  return {
    provider: "github",
    owner,
    repo,
    releaseType: updateChannel === "nightly" ? "prerelease" : "release",
    ...(updateChannel === "nightly" ? { channel: "nightly" as const } : {}),
  };
});

export function resolveDesktopUpdateChannel(version: string): "latest" | "nightly" {
  return /-nightly\.\d{8}\.\d+$/.test(version) ? "nightly" : "latest";
}

export function isDesktopPreviewVersion(version: string): boolean {
  return /-pr\./.test(version) || /-preview\.\d{8}\.\d+$/.test(version);
}

export function resolveDesktopWebAssetBrand(version: string): WebAssetBrand {
  return resolveWebAssetBrandForChannel(resolveDesktopUpdateChannel(version));
}

export function resolveDesktopBuildIconAssets(version: string): DesktopBuildIconAssets {
  if (resolveDesktopUpdateChannel(version) === "nightly") {
    return {
      macIconPng: BRAND_ASSET_PATHS.nightlyMacIconPng,
      linuxIconPng: BRAND_ASSET_PATHS.nightlyLinuxIconPng,
      windowsIconIco: BRAND_ASSET_PATHS.stardustWindowsIconIco,
    };
  }

  return {
    macIconPng: BRAND_ASSET_PATHS.productionMacIconPng,
    linuxIconPng: BRAND_ASSET_PATHS.productionLinuxIconPng,
    windowsIconIco: BRAND_ASSET_PATHS.stardustWindowsIconIco,
  };
}

export function resolveMockUpdateServerUrl(mockUpdateServerPort: number | undefined): string {
  return `http://localhost:${mockUpdateServerPort ?? 3000}`;
}

// electron-builder reads user-agent syntax (pnpm/version), not packageManager syntax (pnpm@version).
export function resolvePackageManagerUserAgent(packageManager: string): string {
  const trimmed = packageManager.trim();
  const versionSeparator = trimmed.lastIndexOf("@");
  if (versionSeparator <= 0 || versionSeparator === trimmed.length - 1) {
    return trimmed;
  }

  return `${trimmed.slice(0, versionSeparator)}/${trimmed.slice(versionSeparator + 1)}`;
}

export function resolveDesktopProductName(version: string): string {
  return resolveDesktopUpdateChannel(version) === "nightly"
    ? "T3 Code (Nightly)"
    : (desktopPackageJson.productName ?? "T3 Code");
}

export const createBuildConfig = Effect.fn("createBuildConfig")(function* (
  platform: typeof BuildPlatform.Type,
  target: string,
  version: string,
  signed: boolean,
  mockUpdates: boolean,
  mockUpdateServerPort: number | undefined,
  macPasskeySigning:
    | {
        readonly entitlementsPath: string;
        readonly provisioningProfilePath: string;
      }
    | undefined,
  wslRuntimeBundled = false,
  arch?: typeof BuildArch.Type,
) {
  const productNameOverride = Option.getOrUndefined(
    yield* Config.String("T3CODE_DESKTOP_PRODUCT_NAME").pipe(Config.option),
  )?.trim();
  const resolvedProductName =
    platform === "win"
      ? STARDUST_WINDOWS_BRAND.displayName
      : productNameOverride || resolveDesktopProductName(version);
  const buildConfig: Record<string, unknown> = {
    // Keep Windows within the NSIS loose-file budget. It can compile the cache at runtime.
    ...(platform === "win"
      ? {}
      : {
          afterPack: (yield* Path.Path).join(
            yield* RepoRoot,
            "scripts/prepare-server-compile-cache.cjs",
          ),
        }),
    appId: DESKTOP_APP_ID,
    productName: resolvedProductName,
    artifactName:
      platform === "win"
        ? "Stardust-v${version}-Windows-${arch}-Setup.${ext}"
        : "T3-Code-${version}-${arch}.${ext}",
    ...(platform === "win" ? { copyright: STARDUST_WINDOWS_BRAND.publisher } : {}),
    electronLanguages: [...DESKTOP_ELECTRON_LANGUAGES],
    // runAsNode stays on: the app starts its server, helpers and the `t3` shim by running this
    // binary as Node, and that mode still accepts inspector flags.
    electronFuses: {
      enableNodeCliInspectArguments: false,
      // Nothing signs an unsigned macOS build after the flip, which voids its ad hoc signature.
      resetAdHocDarwinSignature: platform === "mac" && !signed,
    },
    files: [
      ...DESKTOP_FILE_EXCLUSIONS,
      ...(platform === "mac"
        ? resolveMacFileExclusions(arch)
        : platform === "linux"
          ? LINUX_FILE_EXCLUSIONS
          : platform === "win"
            ? resolveWindowsFileExclusions(arch)
            : []),
    ],
    directories: {
      buildResources: "apps/desktop/resources",
    },
    // Disable smart unpack so native packages' JS/metadata stay archived and avoid slowing NSIS with loose files.
    ...(platform === "win"
      ? { asar: { smartUnpack: false }, asarUnpack: [WINDOWS_NATIVE_ASAR_UNPACK_GLOB] }
      : {
          asarUnpack: ["apps/server/dist/client/assets/heic-to-*.js"],
        }),
    extraResources: [
      ...DESKTOP_EXTRA_RESOURCES,
      ...(platform === "linux" ? LINUX_CAPTURE_EXTRA_RESOURCES : []),
      ...(platform === "linux" ? LINUX_BROWSER_SECRET_EXTRA_RESOURCES : []),
      ...(platform === "mac" ? MAC_APPLE_SPEECH_EXTRA_RESOURCES : []),
      ...(platform === "win" ? WINDOWS_SERVER_EXTRA_RESOURCES : []),
      ...((platform === "win" || platform === "mac") && /^[1-9]\d*\.\d+\.\d+$/.test(version)
        ? [{ from: "apps/desktop/prod-resources/stardust-build.json", to: "stardust-build.json" }]
        : []),
      ...(platform === "win" && wslRuntimeBundled ? WSL_RUNTIME_EXTRA_RESOURCES : []),
    ],
  };
  const updateChannel = resolveDesktopUpdateChannel(version);
  // Missing publish config infers a GitHub feed from tokens; staging has no repository, so manifest generation would crash.
  buildConfig.publish = null;
  if (!isDesktopPreviewVersion(version)) {
    const publishConfig = yield* resolveGitHubPublishConfig(updateChannel);
    if (publishConfig && platform !== "win") {
      buildConfig.publish = [publishConfig];
    } else if (mockUpdates) {
      buildConfig.publish = [
        {
          provider: "generic",
          url: resolveMockUpdateServerUrl(mockUpdateServerPort),
        },
      ];
    }
  }

  if (platform === "mac") {
    const path = yield* Path.Path;
    const repoRoot = yield* RepoRoot;
    if (!signed) buildConfig.afterSign = path.join(repoRoot, "scripts/sign-macos-ad-hoc.cjs");
    buildConfig.mac = {
      target: target === "dmg" ? [target, "zip"] : [target],
      artifactName: "Glimmer-macOS-v${version}-${arch}.${ext}",
      icon: "icon.icns",
      category: "public.app-category.developer-tools",
      // Without a zh_CN.lproj, macOS shows the menus and dialogs it adds itself
      // (Window, AutoFill, Dictation, open/save panels) in English on a Chinese Mac.
      electronLanguages: [...DESKTOP_ELECTRON_LANGUAGES, "zh-CN"],
      extendInfo: {
        // Only override CFBundleDisplayName (used by Finder/Dock). Leave CFBundleName equal
        // to productName because Electron resolves Contents/Frameworks/<CFBundleName> Helper.app
        // from CFBundleName at startup and aborts if they diverge.
        CFBundleDisplayName: STARDUST_WINDOWS_BRAND.displayName,
        // macOS 26 offers Messages/Mail codes in every text field unless opted out.
        NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac: true,
        NSLocalNetworkUsageDescription:
          "Stardust connects to devices on your local network for remote environments and commands run by terminals and coding agents.",
        NSCalendarsUsageDescription:
          "Commands you run in Stardust may need access to your calendars.",
        NSCalendarsFullAccessUsageDescription:
          "Commands you run in Stardust may need to read and write your calendar events.",
        NSCalendarsWriteOnlyAccessUsageDescription:
          "Commands you run in Stardust may need to add events to your calendars.",
        NSScreenCaptureUsageDescription:
          "Stardust captures the active window when you use the window capture shortcut.",
        NSCameraUsageDescription:
          "Stardust lets commands run by terminals and coding agents use the camera.",
        NSMicrophoneUsageDescription:
          "Stardust lets commands run by terminals and coding agents use the microphone.",
        NSAppleEventsUsageDescription:
          "Stardust lets commands run by terminals and coding agents control other apps.",
        NSSpeechRecognitionUsageDescription:
          "Stardust transcribes your dictation on this Mac when you choose Apple Speech.",
        // macOS lists an app under Default web browser only when it opens web
        // pages as documents as well as http and https links (see protocols).
        CFBundleDocumentTypes: [
          {
            CFBundleTypeName: "Web page",
            CFBundleTypeRole: "Viewer",
            LSHandlerRank: "Alternate",
            LSItemContentTypes: ["public.html", "public.xhtml"],
          },
        ],
      },
      protocols: [
        {
          name: "Stardust",
          schemes: ["t3code", "t3code-dev"],
        },
        {
          name: "Web site URL",
          schemes: ["http", "https"],
          role: "Viewer",
        },
      ],
      ...(signed ? { sign: path.join(repoRoot, "scripts/sign-macos.ts") } : { identity: null }),
      ...(macPasskeySigning
        ? {
            entitlements: macPasskeySigning.entitlementsPath,
            provisioningProfile: macPasskeySigning.provisioningProfilePath,
          }
        : {}),
    };
  }

  if (platform === "mac" && target === "dmg") {
    buildConfig.dmg = {
      // Finder caches DMG backgrounds by volume name; give each installer its own.
      title: `${resolvedProductName} ${version} Installer`,
      background: `dmg/dmg-background-${updateChannel}.png`,
      window: {
        width: 640,
        // DMG bounds include Finder's 32px title bar; keep that artwork strip clear.
        height: 432,
      },
      contents: [
        { x: 166, y: 214, type: "file" },
        { x: 474, y: 214, type: "link", path: "/Applications" },
      ],
      iconSize: 120,
      iconTextSize: 12,
    };
  }

  if (platform === "linux") {
    // Pin the static AppImage runtime so hosts with only FUSE 3 do not need libfuse2.
    buildConfig.toolsets = { appimage: "1.0.3" };
    const path = yield* Path.Path;
    const repoRoot = yield* RepoRoot;
    buildConfig.afterPack = path.join(repoRoot, "scripts/linux-after-pack.ts");
    buildConfig.linux = {
      target: target === "AppImage" ? [target, "deb"] : [target],
      executableName: "stardust",
      icon: "icons",
      category: "Development",
      synopsis: "Desktop GUI for coding agents",
      maintainer: "T3 Tools <hello@t3.codes>",
      protocols: [
        {
          name: "Stardust",
          schemes: ["t3code", "t3code-dev"],
        },
      ],
      desktop: {
        entry: {
          // Match Electron's WM_CLASS from setDesktopName so docks use this launcher.
          StartupWMClass: DESKTOP_APP_ID,
        },
      },
    };
    // electron-updater replaces an installed AppImage in place only when its name has no x.y.z version.
    if (buildConfig.publish) {
      buildConfig.appImage = {
        artifactName:
          updateChannel === "nightly" ? "T3-Code-Nightly-${arch}.${ext}" : "T3-Code-${arch}.${ext}",
      };
    }
    buildConfig.deb = {
      // FPM runs outside the staged app directory, so source paths must be absolute.
      fpm: [
        `${path.join(repoRoot, "apps/desktop/resources/linux/com.opensourcexiaoxin.stardust.metainfo.xml")}=/usr/share/metainfo/com.opensourcexiaoxin.stardust.metainfo.xml`,
        `${path.join(repoRoot, "LICENSE")}=/usr/share/doc/stardust/copyright`,
      ],
      // Debian 13 and Ubuntu 24.04 use 64-bit-time names; retain old-name fallbacks.
      depends: [
        "libasound2t64 | libasound2",
        "libatspi2.0-0t64 | libatspi2.0-0",
        "libgbm1",
        "libgtk-3-0t64 | libgtk-3-0",
        "libnotify4",
        "libnss3",
        "libsecret-1-0",
        "libuuid1",
        "libxss1",
        "libxtst6",
        "xdg-utils",
      ],
    };
  }

  if (platform === "win") {
    buildConfig.npmRebuild = false;
    if (target !== "dir") {
      buildConfig.compression = "maximum";
    }
    buildConfig.nsis = {
      oneClick: true,
      perMachine: false,
      allowElevation: false,
      runAfterFinish: false,
      differentialPackage: false,
      shortcutName: STARDUST_WINDOWS_BRAND.displayName,
      uninstallDisplayName: STARDUST_WINDOWS_BRAND.displayName,
      installerIcon: "icon.ico",
      uninstallerIcon: "icon.ico",
      include: "apps/desktop/resources/installer.nsh",
    };
    const winConfig: Record<string, unknown> = {
      target: [target === "nsis-with-unpacked" ? "nsis" : target],
      executableName: STARDUST_WINDOWS_BRAND.executableName,
      icon: "icon.ico",
      // Smart App Control validates unpacked native libraries independently; sign them too.
      signExts: [".node", ".dll"],
      // Resource editing sets product icons even when code signing is disabled.
      signAndEditExecutable: true,
    };
    if (signed && (yield* HostProcess.Platform) === "win32") {
      winConfig.azureSignOptions = yield* AzureTrustedSigningOptionsConfig;
    } else if (signed) {
      const path = yield* Path.Path;
      const { publisherName } = yield* AzureTrustedSigningOptionsConfig;
      winConfig.signtoolOptions = {
        sign: yield* path.fromFileUrl(new URL("../windows-jsign.ts", import.meta.url)),
        signingHashAlgorithms: ["sha256"],
        publisherName: [publisherName],
      };
    }
    buildConfig.win = winConfig;
  }

  return buildConfig;
});
