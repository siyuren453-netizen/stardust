const fs = require("node:fs");
const path = require("node:path");
const {
  IOSConfig,
  withAndroidManifest,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const LAUNCHER_ACTION = "android.intent.action.MAIN";
const LAUNCHER_CATEGORY = "android.intent.category.LAUNCHER";
const APP_INTENTS_BRIDGE_FILE = "GlimmerPhoneControlAppIntentsBridge.swift";

const APP_INTENTS_BRIDGE_SOURCE = `import AppIntents
// ExpoModulesProvider.swift imports Expo modules as \`internal import\`; Swift 6 rejects a bare import in the same target.
internal import GlimmerPhoneControl

struct GlimmerAppIntentsRegistration: AppIntentsPackage {
  static var includedPackages: [any AppIntentsPackage.Type] {
    [GlimmerPhoneControlAppIntentsPackage.self]
  }
}
`;

const IOS_QUERY_SCHEMES = [
  "shortcuts",
  "weixin",
  "alipay",
  "iosamap",
  "imeituan",
  "xhsdiscover",
  "bilibili",
  "tg",
  "mobilenotes",
  "calshow",
  "photos-redirect",
];

function hasLauncherQueryIntent(queries) {
  return queries.some((query) =>
    query.intent?.some(
      (intent) =>
        intent.action?.some((entry) => entry.$?.["android:name"] === LAUNCHER_ACTION) &&
        intent.category?.some((entry) => entry.$?.["android:name"] === LAUNCHER_CATEGORY),
    ),
  );
}

function withPhoneControlAndroidQueries(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const manifest = nextConfig.modResults.manifest;
    const queries = (manifest.queries ??= []);

    if (!hasLauncherQueryIntent(queries)) {
      let queryGroup = queries[0];
      if (!queryGroup) {
        queryGroup = {};
        queries.push(queryGroup);
      }
      queryGroup.intent ??= [];
      queryGroup.intent.push({
        action: [{ $: { "android:name": LAUNCHER_ACTION } }],
        category: [{ $: { "android:name": LAUNCHER_CATEGORY } }],
      });
    }

    return nextConfig;
  });
}

function withPhoneControlIosQuerySchemes(config) {
  return withInfoPlist(config, (nextConfig) => {
    const existing = Array.isArray(nextConfig.modResults.LSApplicationQueriesSchemes)
      ? nextConfig.modResults.LSApplicationQueriesSchemes.filter(
          (entry) => typeof entry === "string" && entry.length > 0,
        )
      : [];
    const seen = new Set(existing);
    const merged = [...existing];
    for (const scheme of IOS_QUERY_SCHEMES) {
      if (!seen.has(scheme)) {
        seen.add(scheme);
        merged.push(scheme);
      }
    }
    nextConfig.modResults.LSApplicationQueriesSchemes = merged;
    return nextConfig;
  });
}

function withPhoneControlIosAppIntentsBridge(config) {
  return withXcodeProject(config, (nextConfig) => {
    const projectName =
      nextConfig.modRequest.projectName ??
      IOSConfig.XcodeUtils.getProjectName(nextConfig.modRequest.projectRoot);
    const targetDir = path.join(nextConfig.modRequest.platformProjectRoot, projectName);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(
      path.join(targetDir, APP_INTENTS_BRIDGE_FILE),
      APP_INTENTS_BRIDGE_SOURCE,
      "utf8",
    );

    const relativePath = path.posix.join(projectName, APP_INTENTS_BRIDGE_FILE);
    if (!nextConfig.modResults.hasFile(relativePath)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath: relativePath,
        groupName: projectName,
        project: nextConfig.modResults,
      });
    }
    return nextConfig;
  });
}

module.exports = function withGlimmerPhoneControl(config) {
  return withPhoneControlIosAppIntentsBridge(
    withPhoneControlIosQuerySchemes(withPhoneControlAndroidQueries(config)),
  );
};
