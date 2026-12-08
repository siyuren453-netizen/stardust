import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ExpoConfig } from "expo/config";
import { withPlugins, type ExportedConfig, type StaticPlugin } from "expo/config-plugins";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";
import releaseConfig from "../../stardust.version.json";
import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";
import withGlimmerPhoneControl from "./plugins/withGlimmerPhoneControl.cjs";
import withoutIosPersonalTeamCapabilities from "./plugins/withoutIosPersonalTeamCapabilities.cjs";

const glimmerIosIcon = `../../${BRAND_ASSET_PATHS.productionIosIconPng}`;
const glimmerAndroidForeground = "./assets/glimmer-android-adaptive-1024.png";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({
    APP_VARIANT: process.env.APP_VARIANT,
    T3CODE_IOS_PERSONAL_TEAM: process.env.T3CODE_IOS_PERSONAL_TEAM,
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: process.env.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID,
    T3CODE_ANDROID_CUSTOM_PACKAGE_ID: process.env.T3CODE_ANDROID_CUSTOM_PACKAGE_ID,
    T3CODE_ANDROID_PACKAGE_ID: process.env.T3CODE_ANDROID_PACKAGE_ID,
    T3CODE_MOBILE_VERSION: process.env.T3CODE_MOBILE_VERSION,
    T3CODE_ANDROID_VERSION_CODE: process.env.T3CODE_ANDROID_VERSION_CODE,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(env: {
  readonly APP_VARIANT?: string | undefined;
  readonly T3CODE_IOS_PERSONAL_TEAM?: string | undefined;
  readonly T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?: string | undefined;
  readonly T3CODE_ANDROID_CUSTOM_PACKAGE_ID?: string | undefined;
  readonly T3CODE_ANDROID_PACKAGE_ID?: string | undefined;
  readonly T3CODE_MOBILE_VERSION?: string | undefined;
  readonly T3CODE_ANDROID_VERSION_CODE?: string | undefined;
}): Promise<ExpoConfig> {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", env.APP_VARIANT);
  vi.stubEnv("T3CODE_IOS_PERSONAL_TEAM", env.T3CODE_IOS_PERSONAL_TEAM);
  vi.stubEnv("T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID", env.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID);
  vi.stubEnv("T3CODE_ANDROID_CUSTOM_PACKAGE_ID", env.T3CODE_ANDROID_CUSTOM_PACKAGE_ID);
  vi.stubEnv("T3CODE_ANDROID_PACKAGE_ID", env.T3CODE_ANDROID_PACKAGE_ID);
  vi.stubEnv("T3CODE_MOBILE_VERSION", env.T3CODE_MOBILE_VERSION);
  vi.stubEnv("T3CODE_ANDROID_VERSION_CODE", env.T3CODE_ANDROID_VERSION_CODE);
  return (await import("./app.config.ts")).default;
}

function findPluginEntry(plugins: ExpoConfig["plugins"], name: string) {
  return (plugins ?? []).find((entry) => (Array.isArray(entry) ? entry[0] : entry) === name);
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig({ APP_VARIANT: value })).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([undefined, "", "glimmer"])(
  "rejects invalid T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=%j when T3CODE_IOS_PERSONAL_TEAM=1",
  async (bundleId) => {
    await expect(
      loadConfig({
        APP_VARIANT: "production",
        T3CODE_IOS_PERSONAL_TEAM: "1",
        T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: bundleId,
      }),
    ).rejects.toThrow(
      "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.t3code when T3CODE_IOS_PERSONAL_TEAM=1.",
    );
  },
);

it.each([
  [undefined, "com.t3tools.t3code", "Glimmer", "glimmer"],
  ["development", "com.t3tools.t3code.dev", "T3 Code Dev", "t3code-dev"],
  ["preview", "com.t3tools.t3code.preview", "T3 Code Preview", "t3code-preview"],
  ["production", "com.t3tools.t3code", "Glimmer", "glimmer"],
])(
  "keeps the iOS and Android identifiers and branding for APP_VARIANT=%j",
  async (value, identifier, expectedName, expectedScheme) => {
    const config = await loadConfig({ APP_VARIANT: value });
    expect(config.name).toBe(expectedName);
    expect(config.scheme).toBe(expectedScheme);
    expect(config.ios?.bundleIdentifier).toBe(identifier);
    expect(config.android?.package).toBe(identifier);
    expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
      `${config.ios?.appleTeamId}.${identifier}`,
    );
    expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);

    if (value === undefined || value === "production") {
      expect(config.ios?.infoPlist?.CFBundleDisplayName).toBe("微光");
      expect(typeof config.icon).toBe("string");
      expect(typeof config.ios?.icon).toBe("string");
      expect(config.icon).toMatch(/\.png$/);
      expect(config.ios?.icon).toBe(glimmerIosIcon);
      expect(config.android?.icon).toBe(config.icon);
      expect(config.android?.adaptiveIcon?.foregroundImage).toBe(glimmerAndroidForeground);
      expect(config.android?.adaptiveIcon?.monochromeImage).toBeUndefined();
      expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, config.icon!))).toBe(true);
      const splash = findPluginEntry(config.plugins, "expo-splash-screen");
      const splashOptions = Array.isArray(splash)
        ? (splash[1] as {
            image?: string;
            dark?: { image?: string };
            android?: { image?: string; dark?: { image?: string } };
          })
        : undefined;
      expect(splashOptions?.image).toBe(config.icon);
      expect(splashOptions?.dark?.image).toBe(config.icon);
      expect(splashOptions?.android?.image).toBe(config.icon);
      expect(splashOptions?.android?.dark?.image).toBe(config.icon);
    }
  },
);

it.each(["production", "development"] as const)(
  "configures Glimmer personal-team build without paid capabilities for APP_VARIANT=%s",
  async (variant) => {
    const config = await loadConfig({
      APP_VARIANT: variant,
      T3CODE_IOS_PERSONAL_TEAM: "1",
      T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "com.siyu.glimmer",
    });

    expect(config.name).toBe("Glimmer");
    expect(config.ios?.infoPlist?.CFBundleDisplayName).toBe("微光");
    expect(config.scheme).toBe("glimmer");
    expect(config.ios?.bundleIdentifier).toBe("com.siyu.glimmer");
    expect(config.ios?.appleTeamId).toBeUndefined();
    expect(config.extra?.iosPersonalTeamBuild).toBe(true);

    expect(typeof config.icon).toBe("string");
    expect(config.icon).toMatch(/\.png$/);
    expect(config.ios?.icon).toBe(glimmerIosIcon);
    expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, glimmerIosIcon))).toBe(true);
    expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, config.icon!))).toBe(true);

    const entitlements = config.ios?.entitlements ?? {};
    expect(entitlements).not.toHaveProperty("aps-environment");
    expect(entitlements).not.toHaveProperty("com.apple.developer.applesignin");
    expect(entitlements).not.toHaveProperty("com.apple.security.application-groups");

    expect(findPluginEntry(config.plugins, "expo-widgets")).toBeUndefined();
    expect(findPluginEntry(config.plugins, "./plugins/withWidgetLogoAsset.cjs")).toBeUndefined();
    expect(
      findPluginEntry(config.plugins, "./plugins/withShareExtensionDisplayName.cjs"),
    ).toBeUndefined();
    expect(
      findPluginEntry(config.plugins, "./plugins/withoutIosPersonalTeamCapabilities.cjs"),
    ).toBe("./plugins/withoutIosPersonalTeamCapabilities.cjs");

    const sharing = findPluginEntry(config.plugins, "expo-sharing");
    expect(
      Array.isArray(sharing)
        ? (sharing[1] as { ios?: { enabled?: boolean } }).ios?.enabled
        : undefined,
    ).toBe(false);

    const clerk = findPluginEntry(config.plugins, "@clerk/expo");
    expect(
      Array.isArray(clerk) ? (clerk[1] as { appleSignIn?: boolean }).appleSignIn : undefined,
    ).toBe(false);

    const notifications = findPluginEntry(config.plugins, "expo-notifications");
    expect(
      Array.isArray(notifications)
        ? (notifications[1] as { enableRemoteNotifications?: boolean }).enableRemoteNotifications
        : undefined,
    ).toBe(false);
  },
);

it("strips paid iOS entitlements via withoutIosPersonalTeamCapabilities", async () => {
  const withMod = withoutIosPersonalTeamCapabilities({
    name: "微光",
    slug: "t3-code",
  }) as ExpoConfig & {
    mods?: {
      ios?: {
        entitlements?: (config: { modResults: Record<string, unknown> }) => Promise<{
          modResults: Record<string, unknown>;
        }>;
      };
    };
  };
  const mod = withMod.mods?.ios?.entitlements;
  expect(typeof mod).toBe("function");
  const result = await mod!({
    modResults: {
      "aps-environment": "production",
      "com.apple.developer.applesignin": ["Default"],
      "com.apple.security.application-groups": ["group.com.siyu.glimmer"],
      "keychain-access-groups": ["$(AppIdentifierPrefix)com.siyu.glimmer"],
    },
  });
  expect(result.modResults).toEqual({
    "keychain-access-groups": ["$(AppIdentifierPrefix)com.siyu.glimmer"],
  });
});

it.each(["", "   ", "glimmer", "com.siyu.my-app", "123.siyu.glimmer"])(
  "rejects invalid T3CODE_ANDROID_CUSTOM_PACKAGE_ID=%j",
  async (packageId) => {
    await expect(
      loadConfig({
        APP_VARIANT: "production",
        T3CODE_ANDROID_CUSTOM_PACKAGE_ID: packageId,
      }),
    ).rejects.toThrow(
      "T3CODE_ANDROID_CUSTOM_PACKAGE_ID must be a valid reverse-DNS Android package name such as com.siyu.glimmer.",
    );
  },
);

it.each(["production", "development"] as const)(
  "configures Glimmer Android branding and custom package ID for APP_VARIANT=%s",
  async (variant) => {
    const config = (await loadConfig({
      APP_VARIANT: variant,
      T3CODE_ANDROID_CUSTOM_PACKAGE_ID: "com.siyu.glimmer",
    })) as ExpoConfig & {
      mods?: {
        android?: {
          strings?: (config: {
            modRequest: { nextMod: (value: unknown) => unknown };
            modResults: {
              resources: {
                string?: Array<{ $: Record<string, string>; _: string }>;
              };
            };
          }) => Promise<{
            modResults: {
              resources: {
                string?: Array<{ $: Record<string, string>; _: string }>;
              };
            };
          }>;
        };
      };
    };

    expect(config.name).toBe("Glimmer");
    expect(config.scheme).toBe("glimmer");
    expect(config.android?.package).toBe("com.siyu.glimmer");
    expect(config.extra?.androidCustomPackageBuild).toBe(true);
    expect(typeof config.icon).toBe("string");
    expect(config.icon).toMatch(/\.png$/);
    expect(config.android?.icon).toBe(config.icon);
    expect(config.android?.adaptiveIcon?.foregroundImage).toBe(glimmerAndroidForeground);
    expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, glimmerAndroidForeground))).toBe(
      true,
    );
    expect(config.android?.adaptiveIcon?.backgroundColor).toBe("#0a5fd2");
    expect(config.android?.adaptiveIcon?.backgroundImage).toBeUndefined();
    expect(config.android?.adaptiveIcon?.monochromeImage).toBeUndefined();
    expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, config.icon!))).toBe(true);

    const splash = findPluginEntry(config.plugins, "expo-splash-screen");
    const splashOptions = Array.isArray(splash)
      ? (splash[1] as {
          image?: string;
          dark?: { image?: string };
          android?: { image?: string; dark?: { image?: string } };
        })
      : undefined;
    expect(splashOptions?.image).toBe(config.icon);
    expect(splashOptions?.dark?.image).toBe(config.icon);
    expect(splashOptions?.android?.image).toBe(config.icon);
    expect(splashOptions?.android?.dark?.image).toBe(config.icon);

    const quickActions = findPluginEntry(config.plugins, "expo-quick-actions");
    const shortcutIcon = Array.isArray(quickActions)
      ? (
          quickActions[1] as {
            androidIcons?: {
              shortcut_icon?: {
                foregroundImage?: string;
                backgroundColor?: string;
                backgroundImage?: string;
              };
            };
          }
        ).androidIcons?.shortcut_icon
      : undefined;
    expect(shortcutIcon?.foregroundImage).toBe(config.android?.adaptiveIcon?.foregroundImage);
    expect(shortcutIcon?.backgroundColor).toBe(config.android?.adaptiveIcon?.backgroundColor);
    expect(shortcutIcon?.backgroundImage).toBeUndefined();

    // Android custom package builds keep widgets and sharing enabled.
    expect(findPluginEntry(config.plugins, "expo-widgets")).toBeDefined();
    expect(findPluginEntry(config.plugins, "expo-sharing")).toBeDefined();

    const stringsMod = config.mods?.android?.strings;
    expect(typeof stringsMod).toBe("function");
    const stringsResult = await stringsMod!({
      modRequest: { nextMod: (value) => value },
      modResults: {
        resources: {
          string: [{ $: { name: "app_name" }, _: "Glimmer" }],
        },
      },
    });
    expect(stringsResult.modResults.resources.string).toContainEqual({
      $: { name: "app_name", translatable: "false" },
      _: "微光",
    });
  },
);

it("supports T3CODE_ANDROID_PACKAGE_ID as a fallback and prioritizes T3CODE_ANDROID_CUSTOM_PACKAGE_ID", async () => {
  const fallbackConfig = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_ANDROID_PACKAGE_ID: "com.siyu.glimmer.alt",
  });
  expect(fallbackConfig.android?.package).toBe("com.siyu.glimmer.alt");
  expect(fallbackConfig.extra?.androidCustomPackageBuild).toBe(true);

  const overrideConfig = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_ANDROID_PACKAGE_ID: "com.siyu.glimmer.alt",
    T3CODE_ANDROID_CUSTOM_PACKAGE_ID: "com.siyu.glimmer",
  });
  expect(overrideConfig.android?.package).toBe("com.siyu.glimmer");
});

it("uses Glimmer Chinese permission and widget copy under Glimmer builds while preserving upstream variants", async () => {
  const glimmerConfig = await loadConfig({ APP_VARIANT: "production" });
  expect(glimmerConfig.ios?.infoPlist?.NSLocalNetworkUsageDescription).toContain("微光");
  expect(glimmerConfig.ios?.infoPlist?.NSLocalNetworkUsageDescription).not.toContain("T3 Code");
  expect(glimmerConfig.ios?.infoPlist?.NSPhotoLibraryAddUsageDescription).toContain("微光");
  expect(glimmerConfig.ios?.infoPlist?.NSPhotoLibraryAddUsageDescription).not.toContain("T3 Code");

  const glimmerAudio = findPluginEntry(glimmerConfig.plugins, "expo-audio");
  const glimmerCamera = findPluginEntry(glimmerConfig.plugins, "expo-camera");
  const glimmerPicker = findPluginEntry(glimmerConfig.plugins, "expo-image-picker");
  const glimmerMediaLibrary = findPluginEntry(glimmerConfig.plugins, "expo-media-library");
  const glimmerWidgets = findPluginEntry(glimmerConfig.plugins, "expo-widgets");

  expect(
    Array.isArray(glimmerAudio)
      ? (glimmerAudio[1] as { microphonePermission?: string }).microphonePermission
      : undefined,
  ).toContain("微光");
  expect(
    Array.isArray(glimmerCamera)
      ? (glimmerCamera[1] as { cameraPermission?: string }).cameraPermission
      : undefined,
  ).toContain("微光");
  expect(
    Array.isArray(glimmerPicker)
      ? (glimmerPicker[1] as { photosPermission?: string; microphonePermission?: string })
      : undefined,
  ).toMatchObject({
    photosPermission: expect.stringContaining("微光"),
    microphonePermission: expect.stringContaining("微光"),
  });
  expect(
    Array.isArray(glimmerMediaLibrary)
      ? (glimmerMediaLibrary[1] as {
          photosPermission?: string;
          savePhotosPermission?: string;
          preventAutomaticLimitedAccessAlert?: boolean;
          granularPermissions?: string[];
        })
      : undefined,
  ).toMatchObject({
    photosPermission: expect.stringContaining("微光"),
    savePhotosPermission: expect.stringContaining("微光"),
    preventAutomaticLimitedAccessAlert: true,
    granularPermissions: ["photo"],
  });

  const glimmerWidgetList = Array.isArray(glimmerWidgets)
    ? ((
        glimmerWidgets[1] as {
          widgets?: Array<{ name: string; displayName: string; description: string }>;
        }
      ).widgets ?? [])
    : [];
  expect(glimmerWidgetList.map((widget) => widget.displayName)).toEqual(["订阅用量", "智能体动态"]);
  for (const widget of glimmerWidgetList) {
    expect(widget.description).toContain("微光");
    expect(widget.description).not.toContain("T3 Code");
  }

  const devConfig = await loadConfig({ APP_VARIANT: "development" });
  expect(devConfig.ios?.infoPlist?.NSLocalNetworkUsageDescription).toContain("T3 Code");
  expect(devConfig.ios?.infoPlist?.NSPhotoLibraryAddUsageDescription).toContain("T3 Code");
  const devWidgets = findPluginEntry(devConfig.plugins, "expo-widgets");
  const devWidgetList = Array.isArray(devWidgets)
    ? ((
        devWidgets[1] as {
          widgets?: Array<{ name: string; displayName: string; description: string }>;
        }
      ).widgets ?? [])
    : [];
  expect(devWidgetList.map((widget) => widget.displayName)).toEqual([
    "Subscription usage",
    "Agent Activity",
  ]);
  for (const widget of devWidgetList) {
    expect(widget.description).toContain("T3 Code");
  }
});

it("preserves mobile version and Android versionCode overrides", async () => {
  const versioned = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_MOBILE_VERSION: "2.4.12",
    T3CODE_ANDROID_VERSION_CODE: "20412",
  });
  expect(versioned.version).toBe("2.4.12");
  expect(versioned.android?.versionCode).toBe(20412);

  const ignored = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_ANDROID_VERSION_CODE: "0",
  });
  expect(ignored.version).toBe(releaseConfig.version);
  expect(ignored.android?.versionCode).toBeUndefined();
});

it("extracts native libraries so the arm64-only APK runs on x86_64 emulators", async () => {
  const config = await loadConfig({ APP_VARIANT: "production" });
  const entry = findPluginEntry(config.plugins, "expo-build-properties");
  const options = Array.isArray(entry) ? entry[1] : undefined;
  expect(options?.android?.useLegacyPackaging).toBe(true);
});

it("keeps all required iOS Info.plist privacy descriptions after executing permission config plugins", async () => {
  const config = await loadConfig({ APP_VARIANT: "production" });
  const permissionPlugins: Array<string | StaticPlugin> = [];
  for (const entry of config.plugins ?? []) {
    const name = Array.isArray(entry) ? entry[0] : entry;
    if (
      name === "expo-audio" ||
      name === "expo-camera" ||
      name === "expo-image-picker" ||
      name === "expo-media-library"
    ) {
      permissionPlugins.push(Array.isArray(entry) ? ([name, entry[1]] as StaticPlugin) : name);
    }
  }
  const withMods: ExportedConfig = withPlugins(
    { ...config, _internal: { projectRoot: import.meta.dirname } },
    permissionPlugins,
  );
  const infoPlistMod = withMods.mods?.ios?.infoPlist;
  expect(infoPlistMod).toBeDefined();
  const resolved = await infoPlistMod!({
    ...withMods,
    modRequest: {
      projectRoot: import.meta.dirname,
      platformProjectRoot: NodePath.join(import.meta.dirname, "ios"),
      modName: "infoPlist",
      platform: "ios",
      introspect: false,
    },
    modResults: { ...config.ios?.infoPlist },
    modRawConfig: config,
  });

  // Never pass `false` for shared iOS privacy keys (photosPermission/savePhotosPermission/microphonePermission):
  // Expo config-plugins run LIFO and `false` deletes the key set by another plugin, causing an immediate iOS TCC crash.
  expect(
    resolved.modResults.NSPhotoLibraryUsageDescription,
    "Missing NSPhotoLibraryUsageDescription in resolved Info.plist — do not pass photosPermission: false in expo-image-picker or expo-media-library.",
  ).toContain("微光");
  expect(
    resolved.modResults.NSPhotoLibraryAddUsageDescription,
    "Missing NSPhotoLibraryAddUsageDescription in resolved Info.plist — do not pass savePhotosPermission: false in expo-media-library.",
  ).toContain("微光");
  expect(
    resolved.modResults.NSCameraUsageDescription,
    "Missing NSCameraUsageDescription in resolved Info.plist.",
  ).toContain("微光");
  expect(
    resolved.modResults.NSMicrophoneUsageDescription,
    "Missing NSMicrophoneUsageDescription in resolved Info.plist — do not pass microphonePermission: false in expo-camera.",
  ).toContain("微光");
  expect(resolved.modResults.NSLocalNetworkUsageDescription).toContain("微光");
  expect(resolved.modResults.PHPhotoLibraryPreventAutomaticLimitedAccessAlert).toBe(true);
});

it("registers Glimmer phone control plugin and ProGuard keep rules across variants", async () => {
  const production = await loadConfig({ APP_VARIANT: "production" });
  expect(findPluginEntry(production.plugins, "./plugins/withGlimmerPhoneControl.cjs")).toBe(
    "./plugins/withGlimmerPhoneControl.cjs",
  );
  const buildProps = findPluginEntry(production.plugins, "expo-build-properties");
  const proguardRules = Array.isArray(buildProps)
    ? (buildProps[1] as { android?: { extraProguardRules?: string } }).android?.extraProguardRules
    : undefined;
  expect(proguardRules).toContain("-keep class expo.modules.glimmerphonecontrol.** { *; }");

  const personalTeam = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "com.siyu.glimmer",
  });
  expect(findPluginEntry(personalTeam.plugins, "./plugins/withGlimmerPhoneControl.cjs")).toBe(
    "./plugins/withGlimmerPhoneControl.cjs",
  );
});

it("merges Android launcher queries and iOS query schemes idempotently via withGlimmerPhoneControl", async () => {
  const withMods = withGlimmerPhoneControl({
    name: "Glimmer",
    slug: "t3-code",
  }) as ExpoConfig & {
    mods?: {
      android?: {
        manifest?: (config: {
          modResults: {
            manifest: {
              queries?: Array<{
                intent?: Array<{
                  action?: Array<{ $: Record<string, string> }>;
                  category?: Array<{ $: Record<string, string> }>;
                  data?: Array<{ $: Record<string, string> }>;
                }>;
              }>;
            };
          };
        }) => Promise<{
          modResults: {
            manifest: {
              queries?: Array<{
                intent?: Array<{
                  action?: Array<{ $: Record<string, string> }>;
                  category?: Array<{ $: Record<string, string> }>;
                  data?: Array<{ $: Record<string, string> }>;
                }>;
              }>;
            };
          };
        }>;
      };
      ios?: {
        infoPlist?: (config: { modResults: Record<string, unknown> }) => Promise<{
          modResults: Record<string, unknown>;
        }>;
        xcodeproj?: (config: {
          modRequest: {
            projectRoot: string;
            platformProjectRoot: string;
            projectName: string;
          };
          modResults: Record<string, unknown>;
        }) => Promise<{ modResults: Record<string, unknown> }>;
        entitlements?: unknown;
      };
    };
  };

  expect(withMods.mods?.ios?.entitlements).toBeUndefined();

  const manifestMod = withMods.mods?.android?.manifest;
  expect(typeof manifestMod).toBe("function");
  const existingManifest = {
    manifest: {
      queries: [
        {
          intent: [
            {
              action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
              data: [{ $: { "android:mimeType": "*/*" } }],
            },
          ],
        },
      ],
    },
  };
  const once = await manifestMod!({ modResults: existingManifest });
  const twice = await manifestMod!({ modResults: once.modResults });
  const intents = twice.modResults.manifest.queries?.[0]?.intent ?? [];
  expect(intents).toHaveLength(2);
  expect(intents[0]?.action?.[0]?.$["android:name"]).toBe("android.intent.action.VIEW");
  expect(intents[1]).toEqual({
    action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
    category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
  });

  const infoPlistMod = withMods.mods?.ios?.infoPlist;
  expect(typeof infoPlistMod).toBe("function");
  const firstPlist = await infoPlistMod!({
    modResults: {
      LSApplicationQueriesSchemes: ["weixin", "customscheme"],
    },
  });
  const secondPlist = await infoPlistMod!({ modResults: firstPlist.modResults });
  const schemes = secondPlist.modResults.LSApplicationQueriesSchemes as string[];
  expect(schemes).toEqual([
    "weixin",
    "customscheme",
    "shortcuts",
    "alipay",
    "iosamap",
    "imeituan",
    "xhsdiscover",
    "bilibili",
    "tg",
    "mobilenotes",
    "calshow",
    "photos-redirect",
  ]);

  const xcodeMod = withMods.mods?.ios?.xcodeproj;
  expect(typeof xcodeMod).toBe("function");
  const tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "glimmer-phone-control-"));
  try {
    const addedFiles: string[] = [];
    const appGroup = {
      name: "Glimmer",
      children: [] as Array<{ value: string; comment: string }>,
    };
    const mainGroup = {
      children: [{ value: "APP_GROUP_KEY", comment: "Glimmer" }],
    };
    const fakeProject = {
      hasFile: (filePath: string) => addedFiles.includes(filePath),
      getFirstProject: () => ({ firstProject: { mainGroup: "MAIN_GROUP_KEY" } }),
      getPBXGroupByKey: (key: string) => {
        if (key === "MAIN_GROUP_KEY") return mainGroup;
        if (key === "APP_GROUP_KEY") return appGroup;
        return null;
      },
      getTarget: () => ({ uuid: "APP_TARGET_UUID" }),
      generateUuid: () => `UUID_${addedFiles.length + 1}`,
      addToPbxFileReferenceSection: (file: { path: string }) => {
        addedFiles.push(file.path);
      },
      addToPbxBuildFileSection: () => {},
      addToPbxSourcesBuildPhase: () => {},
    };
    const modRequest = {
      projectRoot: tempRoot,
      platformProjectRoot: NodePath.join(tempRoot, "ios"),
      projectName: "Glimmer",
    };
    await xcodeMod!({ modRequest, modResults: fakeProject });
    await xcodeMod!({ modRequest, modResults: fakeProject });

    const bridgePath = NodePath.join(
      tempRoot,
      "ios",
      "Glimmer",
      "GlimmerPhoneControlAppIntentsBridge.swift",
    );
    expect(NodeFS.existsSync(bridgePath)).toBe(true);
    const bridgeSource = NodeFS.readFileSync(bridgePath, "utf8");
    expect(bridgeSource).toContain("internal import GlimmerPhoneControl");
    expect(bridgeSource).not.toMatch(/^import GlimmerPhoneControl$/m);
    expect(bridgeSource).toContain("GlimmerPhoneControlAppIntentsPackage.self");
    expect(addedFiles).toEqual(["Glimmer/GlimmerPhoneControlAppIntentsBridge.swift"]);
    expect(appGroup.children).toHaveLength(1);
    expect(appGroup.children[0]?.comment).toBe("GlimmerPhoneControlAppIntentsBridge.swift");
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
  }
});
