import type { ExpoConfig } from "expo/config";
import { AndroidConfig, withAndroidManifest, withStringsXml } from "expo/config-plugins";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";
import { loadRepoEnv } from "../../scripts/lib/public-config.ts";
import releaseConfig from "../../stardust.version.json";

type AppVariant = "development" | "preview" | "production";

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
const isIosPersonalTeamBuild = repoEnv.T3CODE_IOS_PERSONAL_TEAM === "1";
const runtimeVersionPolicy =
  process.env.MOBILE_VERSION_POLICY ??
  (APP_VARIANT === "development" ? "appVersion" : "fingerprint");

const personalTeamBundleIdentifier = repoEnv.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim();
const IOS_BUNDLE_IDENTIFIER_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/;
const rawCustomAndroidPackage =
  repoEnv.T3CODE_ANDROID_CUSTOM_PACKAGE_ID !== undefined
    ? repoEnv.T3CODE_ANDROID_CUSTOM_PACKAGE_ID
    : repoEnv.T3CODE_ANDROID_PACKAGE_ID;
const customAndroidPackage = rawCustomAndroidPackage?.trim();
const isAndroidCustomPackageBuild = rawCustomAndroidPackage !== undefined;

const fromRepoRoot = (relativePath: string) => `../../${relativePath}`;
const androidAdaptiveForeground = "./assets/android-icon-foreground.png";
const glimmerIcon = fromRepoRoot(BRAND_ASSET_PATHS.productionLinuxIconPng);
const glimmerIosIcon = fromRepoRoot(BRAND_ASSET_PATHS.productionIosIconPng);
const glimmerAndroidAdaptiveForeground = "./assets/glimmer-android-adaptive-1024.png";
const GLIMMER_ADAPTIVE_ICON_BACKGROUND = "#0a5fd2";
const isGlimmerBrand =
  isIosPersonalTeamBuild || isAndroidCustomPackageBuild || APP_VARIANT === "production";

if (
  isIosPersonalTeamBuild &&
  (!personalTeamBundleIdentifier ||
    !IOS_BUNDLE_IDENTIFIER_PATTERN.test(personalTeamBundleIdentifier))
) {
  throw new Error(
    "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.t3code when T3CODE_IOS_PERSONAL_TEAM=1.",
  );
}

if (
  isAndroidCustomPackageBuild &&
  (!customAndroidPackage || !ANDROID_PACKAGE_IDENTIFIER_PATTERN.test(customAndroidPackage))
) {
  throw new Error(
    "T3CODE_ANDROID_CUSTOM_PACKAGE_ID must be a valid reverse-DNS Android package name such as com.siyu.glimmer.",
  );
}

const DEVELOPMENT_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIconComposerProject),
  splashIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIosIconPng),
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor: "#347FF8",
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-dev.png",
  androidSplashIcon: "./assets/android-splash-icon-dev.png",
  androidMonochromeIcon: "./assets/android-icon-mark.png",
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#00639B",
} as const;

const PREVIEW_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIconComposerProject),
  splashIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng),
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor: "#111533",
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-nightly.png",
  androidSplashIcon: "./assets/android-splash-icon-nightly.png",
  androidMonochromeIcon: "./assets/android-icon-mark.png",
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#7565C7",
} as const;

const RELEASE_ASSETS = {
  appIcon: glimmerIcon,
  iosIcon: glimmerIosIcon,
  splashIcon: glimmerIcon,
  androidAdaptiveForeground: glimmerAndroidAdaptiveForeground,
  androidAdaptiveBackgroundColor: GLIMMER_ADAPTIVE_ICON_BACKGROUND,
  androidAdaptiveBackgroundImage: undefined,
  androidSplashIcon: glimmerIcon,
  androidMonochromeIcon: undefined,
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#FFFFFF",
} as const;

const VARIANT_CONFIG = {
  development: {
    appName: "T3 Code Dev",
    scheme: "t3code-dev",
    iosBundleIdentifier: "com.t3tools.t3code.dev",
    androidPackage: "com.t3tools.t3code.dev",
    assets: DEVELOPMENT_ASSETS,
  },
  preview: {
    appName: "T3 Code Preview",
    scheme: "t3code-preview",
    iosBundleIdentifier: "com.t3tools.t3code.preview",
    androidPackage: "com.t3tools.t3code.preview",
    assets: PREVIEW_ASSETS,
  },
  production: {
    appName: "T3 Code",
    scheme: "t3code",
    iosBundleIdentifier: "com.t3tools.t3code",
    androidPackage: "com.t3tools.t3code",
    assets: RELEASE_ASSETS,
  },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const assets = isGlimmerBrand ? RELEASE_ASSETS : variant.assets;
const iosBundleIdentifier = isIosPersonalTeamBuild
  ? personalTeamBundleIdentifier!
  : variant.iosBundleIdentifier;
const androidPackage = isAndroidCustomPackageBuild ? customAndroidPackage! : variant.androidPackage;

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: `group.${iosBundleIdentifier}`,
    enablePushNotifications: true,
    // Frequent updates need the iOS entitlement to avoid early throttling.
    frequentUpdates: true,
    enableAndroid: true,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: isGlimmerBrand ? "订阅用量" : "Subscription usage",
        description: isGlimmerBrand
          ? "查看已连接微光环境的订阅额度。"
          : "Subscription quotas from your connected T3 Code environments.",
        ios: {
          configuration: {
            title: isGlimmerBrand ? "订阅用量" : "Subscription usage",
            description: isGlimmerBrand
              ? "“全部”在可用时同时显示会话与每周额度。锁屏将显示最紧张的已选额度。"
              : "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: isGlimmerBrand ? "Codex 额度" : "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: isGlimmerBrand ? "全部" : "Both", value: "auto" },
                  { name: isGlimmerBrand ? "会话" : "Session", value: "session" },
                  { name: isGlimmerBrand ? "每周" : "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: isGlimmerBrand ? "Claude 额度" : "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: isGlimmerBrand ? "全部" : "Both", value: "auto" },
                  { name: isGlimmerBrand ? "会话" : "Session", value: "session" },
                  { name: isGlimmerBrand ? "每周" : "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
      {
        name: "AgentActivity",
        displayName: isGlimmerBrand ? "智能体动态" : "Agent Activity",
        description: isGlimmerBrand
          ? "显示活跃微光智能体的当前状态。"
          : "Shows the current state of active T3 Code agents.",
        android: null,
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "accessoryRectangular"],
          // Embeds the layout so the gallery preview and a new widget render
          // before the app has run once; the app replaces it on publish.
          initialLayout: "./src/widgets/AgentActivityWidget.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      // Personal Teams cannot sign App Groups or extension targets; keep local builds usable.
      enabled: !isIosPersonalTeamBuild,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: `group.${iosBundleIdentifier}`,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

// Match iOS PostScript names on Android so RN and the native composer share fonts before runtime loading.

const resolvedMobileVersion = repoEnv.T3CODE_MOBILE_VERSION?.trim() || releaseConfig.version;

function resolveDefaultAndroidVersionCode(version: string): number | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version.replace(/^v/i, ""));
  if (!match) return undefined;
  const major = Number.parseInt(match[1]!, 10);
  const minor = Number.parseInt(match[2]!, 10);
  const patch = Number.parseInt(match[3]!, 10);
  const shiftedMinor = major > 2 || (major === 2 && minor >= 5) ? minor + 1 : minor;
  if (shiftedMinor > 99 || patch > (major === 2 && minor === 4 ? 199 : 99)) return undefined;
  const code = major * 10_000 + shiftedMinor * 100 + patch;
  return Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000 ? code : undefined;
}

function resolveIosBuildNumber(version: string): string | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version.replace(/^v/i, ""));
  if (!match) return undefined;
  const major = Number.parseInt(match[1]!, 10);
  const minor = Number.parseInt(match[2]!, 10);
  const patch = Number.parseInt(match[3]!, 10);
  if (minor > 99 || patch > 99) return undefined;
  const build = major * 10_000 + minor * 100 + patch;
  return Number.isSafeInteger(build) && build > 0 ? String(build) : undefined;
}

const rawAndroidVersionCode = repoEnv.T3CODE_ANDROID_VERSION_CODE?.trim();
const parsedAndroidVersionCode =
  rawAndroidVersionCode && /^\d+$/.test(rawAndroidVersionCode)
    ? Number.parseInt(rawAndroidVersionCode, 10)
    : undefined;
const androidVersionCode =
  rawAndroidVersionCode !== undefined
    ? parsedAndroidVersionCode !== undefined &&
      Number.isSafeInteger(parsedAndroidVersionCode) &&
      parsedAndroidVersionCode > 0
      ? parsedAndroidVersionCode
      : undefined
    : resolveDefaultAndroidVersionCode(resolvedMobileVersion);
const iosBuildNumber = resolveIosBuildNumber(resolvedMobileVersion);

const photoLibraryPermission = isGlimmerBrand
  ? "允许微光访问你的相册，以便在聊天时快速预览和选择最近照片。"
  : "Allow T3 Code to access your photos so you can preview and attach recent photos.";
const photoLibraryAddPermission = isGlimmerBrand
  ? "允许微光将图片保存到你的相册。"
  : "Allow T3 Code to save images to your photo library.";
const microphonePermission = isGlimmerBrand
  ? "允许微光使用你的麦克风进行语音输入。"
  : "Allow T3 Code to use your microphone for voice input.";
const remindersPermission = isGlimmerBrand
  ? "允许微光读写你的提醒事项，以便帮你查看、创建和完成待办。"
  : "Allow T3 Code to access your reminders so it can list, create, and complete tasks.";
const calendarsPermission = isGlimmerBrand
  ? "允许微光读写你的日历日程，以便帮你查询行程和创建日程。"
  : "Allow T3 Code to access your calendars so it can view and create events.";
const contactsPermission = isGlimmerBrand
  ? "允许微光访问你的通讯录，以便帮你查找联系人或起草短信。"
  : "Allow T3 Code to access your contacts so it can look up contact details or draft messages.";

const config: ExpoConfig = {
  name: isGlimmerBrand ? "Glimmer" : variant.appName,
  slug: "t3-code",
  platforms: ["ios", "android"],
  scheme: isGlimmerBrand ? "glimmer" : variant.scheme,
  version: repoEnv.T3CODE_MOBILE_VERSION ?? releaseConfig.version,
  runtimeVersion: {
    // Skip costly fingerprinting on dev launches; preview and production OTAs require matching native projects.
    policy: runtimeVersionPolicy,
  },
  orientation: "portrait",
  icon: assets.appIcon,
  userInterfaceStyle: "automatic",
  updates: { enabled: false, checkAutomatically: "NEVER" },
  ios: {
    icon: assets.iosIcon,
    ...(iosBuildNumber !== undefined ? { buildNumber: iosBuildNumber } : {}),
    supportsTablet: true,
    requireFullScreen: process.env.T3_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    // Avoid Personal Team fallback: it cannot sign App Groups, Apple sign-in or push entitlements.
    ...(isIosPersonalTeamBuild
      ? {}
      : {
          appleTeamId: "ARK85ZXQ4Z",
          entitlements: {
            "keychain-access-groups": [`$(AppIdentifierPrefix)${iosBundleIdentifier}`],
          },
        }),
    infoPlist: {
      ...(isGlimmerBrand ? { CFBundleDisplayName: "微光" } : {}),
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription: isGlimmerBrand
        ? "允许微光连接本地网络或 Tailscale 网络中的微光服务器。"
        : "Allow T3 Code to connect to T3 Code servers on your local network or tailnet.",
      // Built with the iOS 27 SDK, only view controllers can hide or style the status bar.
      UIViewControllerBasedStatusBarAppearance: true,
      NSPhotoLibraryUsageDescription: photoLibraryPermission,
      NSPhotoLibraryAddUsageDescription: photoLibraryAddPermission,
      NSRemindersUsageDescription: remindersPermission,
      NSRemindersFullAccessUsageDescription: remindersPermission,
      NSCalendarsUsageDescription: calendarsPermission,
      NSCalendarsFullAccessUsageDescription: calendarsPermission,
      NSContactsUsageDescription: contactsPermission,
      LSApplicationQueriesSchemes: [
        "weixin",
        "alipay",
        "iosamap",
        "baidumap",
        "imeituan",
        "xhsdiscover",
        "bilibili",
        "tg",
        "shortcuts",
        "sms",
        "maps",
        "mobilenotes",
        "calshow",
      ],
      // System picture in picture needs background audio to start and survive outside the app.
      UIBackgroundModes: ["audio"],
      ITSAppUsesNonExemptEncryption: false,
      // Capture builds disable multitasking because iPadOS otherwise ignores orientation requests.
      ...(process.env.T3_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            "UISupportedInterfaceOrientations~ipad": [
              "UIInterfaceOrientationPortrait",
              "UIInterfaceOrientationPortraitUpsideDown",
              "UIInterfaceOrientationLandscapeLeft",
              "UIInterfaceOrientationLandscapeRight",
            ],
          }
        : {}),
    },
  },
  android: {
    icon: assets.appIcon,
    package: androidPackage,
    permissions: [
      "android.permission.REQUEST_INSTALL_PACKAGES",
      "android.permission.WRITE_EXTERNAL_STORAGE",
    ],
    ...(androidVersionCode !== undefined ? { versionCode: androidVersionCode } : {}),
    ...(repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE
      ? { googleServicesFile: repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE }
      : {}),
    adaptiveIcon: {
      backgroundColor: assets.androidAdaptiveBackgroundColor,
      ...(assets.androidAdaptiveBackgroundImage
        ? { backgroundImage: assets.androidAdaptiveBackgroundImage }
        : {}),
      foregroundImage: assets.androidAdaptiveForeground,
      ...(assets.androidMonochromeIcon ? { monochromeImage: assets.androidMonochromeIcon } : {}),
    },
    // JS back dispatch needs RN's Android 16 shim and withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
  web: {
    favicon: assets.appIcon,
  },
  plugins: [
    "expo-asset",
    "expo-secure-store",
    "expo-sqlite",
    ...(isIosPersonalTeamBuild
      ? [sharingPlugin]
      : ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]),
    [
      "expo-notifications",
      {
        icon: assets.androidNotificationIcon,
        color: assets.androidNotificationColor,
        mode: APP_VARIANT === "development" ? "development" : "production",
        enableRemoteNotifications: !isIosPersonalTeamBuild,
      },
    ],
    // Gate Clerk here: withoutIosPersonalTeamCapabilities runs too early to strip its entitlement.
    ["@clerk/expo", { theme: "./clerk-theme.json", appleSignIn: !isIosPersonalTeamBuild }],
    "expo-web-browser",
    [
      "expo-quick-actions",
      {
        androidIcons: {
          shortcut_icon: {
            foregroundImage: assets.androidAdaptiveForeground,
            backgroundColor: assets.androidAdaptiveBackgroundColor,
            ...(assets.androidAdaptiveBackgroundImage
              ? { backgroundImage: assets.androidAdaptiveBackgroundImage }
              : {}),
          },
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: false,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission: isGlimmerBrand
          ? "允许微光访问你的相机以扫描配对二维码。"
          : "Allow T3 Code to access your camera so you can scan pairing QR codes.",
        // Keep the shared iOS prompt so LIFO config-plugin execution cannot delete NSMicrophoneUsageDescription.
        microphonePermission,
        barcodeScannerEnabled: true,
        recordAudioAndroid: false,
      },
    ],
    [
      "expo-image-picker",
      {
        // Keep the shared iOS prompt so LIFO config-plugin execution cannot delete NSPhotoLibraryUsageDescription.
        photosPermission: photoLibraryPermission,
        // `false` makes this plugin add RECORD_AUDIO to blockedPermissions, breaking Android dictation.
        microphonePermission,
      },
    ],
    [
      "expo-media-library",
      {
        photosPermission: photoLibraryPermission,
        // Keep the shared iOS prompt so expo-media-library does not delete NSPhotoLibraryAddUsageDescription.
        savePhotosPermission: photoLibraryAddPermission,
        preventAutomaticLimitedAccessAlert: true,
        granularPermissions: ["photo"],
      },
    ],
    [
      "expo-splash-screen",
      {
        image: assets.splashIcon,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
        imageWidth: 220,
        dark: {
          image: assets.splashIcon,
          backgroundColor: "#18191c",
        },
        android: {
          // Android 12+ masks the central two thirds of the 288dp canvas; adaptive layers avoid clipped corners.
          image: assets.androidSplashIcon,
          imageWidth: isGlimmerBrand ? 192 : 288,
          dark: { image: assets.androidSplashIcon },
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          // The APK ships arm64 only. Extracted libraries let x86_64 emulators run it through ARM
          // translation; SoLoader looks in the APK's missing x86_64 folder otherwise.
          useLegacyPackaging: true,
          // SDK 58 lacks Kotlin 2.3's runtime-inert annotation. R8 needs explicit InputMerger constructors for widgets.
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
            "-keep class expo.modules.glimmerphonecontrol.** { *; }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
          // AppCheckCore 11.3+ includes Swift and needs module maps for these Objective-C dependencies.
          extraPods: [
            { name: "GoogleUtilities", modular_headers: true },
            { name: "RecaptchaInterop", modular_headers: true },
          ],
        },
      },
    ],
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Compile out the unused pedometer to avoid an iOS motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    // Mods run in reverse order; expo-widgets must create and wipe the target before assets are added.
    ...(!isIosPersonalTeamBuild ? ["./plugins/withWidgetLogoAsset.cjs", widgetsPlugin] : []),
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withGlimmerPhoneControl.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    ...(isIosPersonalTeamBuild ? ["./plugins/withoutIosPersonalTeamCapabilities.cjs"] : []),
  ],
  extra: {
    appVariant: APP_VARIANT,
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    androidCustomPackageBuild: isAndroidCustomPackageBuild,
  },
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

const configWithDownloadIntents = withAndroidManifest(config, (modConfig) => {
  modConfig.modResults = AndroidConfig.Manifest.ensureToolsAvailable(modConfig.modResults);
  AndroidConfig.Permissions.addPermission(
    modConfig.modResults,
    "android.permission.REQUEST_INSTALL_PACKAGES",
  );
  const manifest = modConfig.modResults.manifest;
  const storagePermission = manifest["uses-permission"]?.find(
    (permission) => permission.$["android:name"] === "android.permission.WRITE_EXTERNAL_STORAGE",
  );
  if (storagePermission) {
    const attributes = storagePermission.$ as Record<string, string | undefined>;
    attributes["android:maxSdkVersion"] = "28";
    attributes["tools:replace"] = "android:maxSdkVersion";
  }
  const queries = (manifest.queries ??= []);
  for (const action of ["android.intent.action.VIEW", "android.intent.action.SEND"]) {
    const exists = queries.some((query) =>
      query.intent?.some(
        (intent) =>
          intent.action?.some((entry) => entry.$["android:name"] === action) &&
          intent.data?.some((entry) => entry.$["android:mimeType"] === "*/*"),
      ),
    );
    if (!exists) {
      let queryGroup = queries[0];
      if (!queryGroup) {
        queryGroup = {};
        queries.push(queryGroup);
      }
      queryGroup.intent ??= [];
      queryGroup.intent.push({
        action: [{ $: { "android:name": action } }],
        data: [{ $: { "android:mimeType": "*/*" } }],
      });
    }
  }
  return modConfig;
});

const exportedConfig: ExpoConfig = isGlimmerBrand
  ? withStringsXml(configWithDownloadIntents, (modConfig) => {
      modConfig.modResults = AndroidConfig.Strings.setStringItem(
        [{ $: { name: "app_name", translatable: "false" }, _: "微光" }],
        modConfig.modResults,
      );
      return modConfig;
    })
  : configWithDownloadIntents;

export default exportedConfig;
