import gnomeCaptureBundle from "../../../apps/desktop/gnome-extension/bundle.json" with { type: "json" };
import { BuildPlatform, BuildArch } from "./BuildTargets.ts";

export const STAGE_INSTALL_ARGS = ["install", "--prod"] as const;

export const DESKTOP_ELECTRON_LANGUAGES = ["en-US"] as const;

export const DESKTOP_FILE_EXCLUSIONS = [
  // Cursor walks from argv[1] to platform assets; helpers and native addons need real paths outside ASAR.
  "!**/node_modules/@cursor/sdk-*/**/*",
  "!apps/desktop/prod-resources/cursor-sdk",
  "!apps/desktop/prod-resources/cursor-sdk/**/*",
  // The installed Claude CLI is supplied explicitly; exclude optional bundled executables, retaining SDK JavaScript.
  "!**/node_modules/@anthropic-ai/claude-agent-sdk-*/**/*",
  "!**/*.map",
  "!**/*.pdb",
  "!**/*.d.ts",
  "!**/*.d.mts",
  "!**/*.d.cts",
  "!patches",
  "!patches/**/*",
  "!apps/desktop/resources/resource-monitor",
  "!apps/desktop/resources/resource-monitor/**/*",
  "!apps/desktop/prod-resources/resource-monitor",
  "!apps/desktop/prod-resources/resource-monitor/**/*",
  "!apps/desktop/prod-resources/third-party-licenses.json",
  "!apps/desktop/prod-resources/LICENSE",
  "!apps/desktop/prod-resources/NOTICE",
  "!apps/desktop/prod-resources/stardust-build.json",
  "!apps/desktop/resources/dmg",
  "!apps/desktop/resources/dmg/**/*",
  "!apps/desktop/prod-resources/dmg",
  "!apps/desktop/prod-resources/dmg/**/*",
  "!apps/desktop/resources/linux",
  "!apps/desktop/resources/linux/**/*",
  "!apps/desktop/prod-resources/linux",
  "!apps/desktop/prod-resources/linux/**/*",
  "!apps/desktop/resources/installer.nsh",
  "!apps/desktop/prod-resources/installer.nsh",
  "!apps/desktop/resources/browser-secret",
  "!apps/desktop/resources/browser-secret/**/*",
  "!apps/desktop/prod-resources/browser-secret",
  "!apps/desktop/prod-resources/browser-secret/**/*",
  "!apps/desktop/prod-resources/apple-speech",
  "!apps/desktop/prod-resources/apple-speech/**/*",
  "!apps/desktop/prod-resources/windows-server",
  "!apps/desktop/prod-resources/windows-server/**/*",
  "!apps/desktop/prod-resources/wsl-runtime.tar.gz",
  "!apps/desktop/prod-resources/wsl-runtime.tar.gz.sha256",
  "!apps/desktop/gnome-extension",
  "!apps/desktop/gnome-extension/**/*",
  // Offline local speech runtime (transcribe-cpp + koffi) is omitted from desktop bundles.
  "!**/node_modules/transcribe-cpp",
  "!**/node_modules/transcribe-cpp/**/*",
  "!**/node_modules/@transcribe-cpp",
  "!**/node_modules/@transcribe-cpp/**/*",
  "!**/node_modules/koffi",
  "!**/node_modules/koffi/**/*",
  "!**/node_modules/@koromix/koffi-*",
  "!**/node_modules/@koromix/koffi-*/**/*",
] as const;

// Windows desktop main uses DPAPI, Windows Hello, and staged passkey binaries beside index.js.
export const WINDOWS_FILE_EXCLUSIONS = [
  "!apps/desktop/resources/icon.ico",
  "!**/node_modules/@napi-rs/keyring",
  "!**/node_modules/@napi-rs/keyring/**/*",
  "!**/node_modules/@napi-rs/keyring-*",
  "!**/node_modules/@napi-rs/keyring-*/**/*",
  "!**/node_modules/electron-webauthn",
  "!**/node_modules/electron-webauthn/**/*",
  "!**/node_modules/@electron-webauthn",
  "!**/node_modules/@electron-webauthn/**/*",
  "!**/node_modules/@clerk/electron-passkeys-*",
  "!**/node_modules/@clerk/electron-passkeys-*/**/*",
  "!**/node_modules/@yuuang/ffi-rs-darwin-*",
  "!**/node_modules/@yuuang/ffi-rs-darwin-*/**/*",
  "!**/node_modules/@yuuang/ffi-rs-linux-*",
  "!**/node_modules/@yuuang/ffi-rs-linux-*/**/*",
  "!**/node_modules/**/prebuilds/darwin-*",
  "!**/node_modules/**/prebuilds/darwin-*/**/*",
  "!**/node_modules/**/prebuilds/linux-*",
  "!**/node_modules/**/prebuilds/linux-*/**/*",
  "!**/*.so",
  "!**/*.so.*",
  "!**/*.dylib",
  "!**/node_modules/**/test/**/*",
  "!**/node_modules/**/tests/**/*",
  "!**/node_modules/**/__tests__/**/*",
  "!**/node_modules/**/{README,CHANGELOG,HISTORY,CONTRIBUTING}.md",
] as const;

export function resolveWindowsFileExclusions(arch?: typeof BuildArch.Type) {
  if (arch === undefined || arch === "universal") {
    return [...WINDOWS_FILE_EXCLUSIONS];
  }
  const unusedArches = ["x64", "arm64", "ia32"].filter((candidate) => candidate !== arch);
  return [
    ...WINDOWS_FILE_EXCLUSIONS,
    ...unusedArches.flatMap((unused) => [
      `!**/node_modules/@yuuang/ffi-rs-win32-${unused}-*`,
      `!**/node_modules/@yuuang/ffi-rs-win32-${unused}-*/**/*`,
      `!**/node_modules/**/prebuilds/win32-${unused}`,
      `!**/node_modules/**/prebuilds/win32-${unused}/**/*`,
    ]),
  ];
}

// Windows terminal helpers cannot run on macOS and slow signing and notarization.
export const MAC_FILE_EXCLUSIONS = [
  "!**/node_modules/node-pty/prebuilds/win32-*/**/*",
  "!**/node_modules/node-pty/third_party/conpty/**/*",
] as const;

// Linux builds node-pty from source; its prebuilds target other platforms.
export const LINUX_FILE_EXCLUSIONS = [
  ...MAC_FILE_EXCLUSIONS,
  "!**/node_modules/node-pty/prebuilds/darwin-*/**/*",
] as const;

// Native packages (node-pty, objc-js) ship prebuilds for both Darwin architectures; only universal
// apps need both. macOS 27 warns that an arm64 app holding x64-only code won't open on macOS 28.
export function resolveMacFileExclusions(arch?: typeof BuildArch.Type) {
  if (arch === undefined || arch === "universal") {
    return [...MAC_FILE_EXCLUSIONS];
  }

  const unusedArch = arch === "arm64" ? "x64" : "arm64";
  return [...MAC_FILE_EXCLUSIONS, `!**/node_modules/**/prebuilds/darwin-${unusedArch}/**/*`];
}

// Large ASAR sidecars avoid NSIS extracting thousands of loose files during installs and updates.
export const WINDOWS_SERVER_ASAR_RESOURCE = "server.asar";

// Native modules and executables need real paths, so place them in ASAR's .unpacked sibling.
export const WINDOWS_NATIVE_ASAR_UNPACK_GLOB = "{**/*.node,**/*.dll,**/*.exe}";

export const WINDOWS_SERVER_ASAR_UNPACK_GLOBS = ["**/*.dll", "**/*.exe"] as const;

// Keep sidecar exclusions aligned with the app; .bin symlinks are unused and unsupported by ASAR extraction.
export const WINDOWS_SERVER_ASAR_IGNORE_GLOBS = [
  "**/node_modules/@cursor/sdk-*",
  "**/node_modules/@cursor/sdk-*/**",
  // Cursor server provider loads CJS via createRequire; bundled (Bun) and ESM copies are unused.
  "**/node_modules/@cursor/sdk/dist/bundled",
  "**/node_modules/@cursor/sdk/dist/bundled/**",
  "**/node_modules/@cursor/sdk/dist/esm",
  "**/node_modules/@cursor/sdk/dist/esm/**",
  "**/node_modules/@anthropic-ai/claude-agent-sdk-*",
  "**/node_modules/@anthropic-ai/claude-agent-sdk-*/**",
  "**/node_modules/@napi-rs/keyring",
  "**/node_modules/@napi-rs/keyring/**",
  "**/node_modules/@napi-rs/keyring-*",
  "**/node_modules/@napi-rs/keyring-*/**",
  "**/node_modules/@yuuang/ffi-rs-darwin-*",
  "**/node_modules/@yuuang/ffi-rs-darwin-*/**",
  "**/node_modules/@yuuang/ffi-rs-linux-*",
  "**/node_modules/@yuuang/ffi-rs-linux-*/**",
  "**/node_modules/**/prebuilds/darwin-*",
  "**/node_modules/**/prebuilds/darwin-*/**",
  "**/node_modules/**/prebuilds/linux-*",
  "**/node_modules/**/prebuilds/linux-*/**",
  // node-pty loads conpty.dll/OpenConsole.exe beside conpty.node; third_party and C++ sources are unused at runtime.
  "**/node_modules/node-pty/third_party/conpty",
  "**/node_modules/node-pty/third_party/conpty/**",
  "**/node_modules/node-pty/src",
  "**/node_modules/node-pty/src/**",
  // Playwright UI/trace viewer Vite assets and CLI shims are unused by headless server automation.
  "**/node_modules/playwright-core/lib/vite",
  "**/node_modules/playwright-core/lib/vite/**",
  "**/node_modules/playwright-core/bin",
  "**/node_modules/playwright-core/bin/**",
  // Build-only TypeScript/C++ sources and package docs; keep runtime JS entrypoints and native binaries.
  "**/node_modules/zod/src",
  "**/node_modules/zod/src/**",
  "**/node_modules/undici/docs",
  "**/node_modules/undici/docs/**",
  "**/node_modules/undici/types",
  "**/node_modules/undici/types/**",
  // Offline local speech runtime (transcribe-cpp + its exclusive koffi dependency) is omitted from desktop bundles.
  "**/node_modules/transcribe-cpp",
  "**/node_modules/transcribe-cpp/**",
  "**/node_modules/@transcribe-cpp",
  "**/node_modules/@transcribe-cpp/**",
  "**/node_modules/koffi",
  "**/node_modules/koffi/**",
  "**/node_modules/@koromix/koffi-*",
  "**/node_modules/@koromix/koffi-*/**",
  "**/node_modules/node-addon-api",
  "**/node_modules/node-addon-api/**",
  "**/node_modules/@statsig/js-client/src",
  "**/node_modules/@statsig/js-client/src/**",
  "**/node_modules/**/{README,CHANGELOG,HISTORY,CONTRIBUTING}.md",
  "**/node_modules/**/test",
  "**/node_modules/**/test/**",
  "**/node_modules/**/tests",
  "**/node_modules/**/tests/**",
  "**/node_modules/**/__tests__",
  "**/node_modules/**/__tests__/**",
  "**/node_modules/.bin",
  "**/node_modules/.bin/**",
  "patches",
  "patches/**",
  "**/*.map",
  "**/*.pdb",
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
  "**/*.so",
  "**/*.so.*",
  "**/*.dylib",
] as const;

export function resolveWindowsServerAsarIgnoreGlobs(arch: typeof BuildArch.Type) {
  const unusedArches = ["x64", "arm64", "ia32"].filter((candidate) => candidate !== arch);
  const unusedPrebuilds = unusedArches.map(
    (candidate) => `**/node_modules/node-pty/prebuilds/win32-${candidate}`,
  );
  const unusedFfiRs = unusedArches.map(
    (candidate) => `**/node_modules/@yuuang/ffi-rs-win32-${candidate}-*`,
  );

  return [
    ...WINDOWS_SERVER_ASAR_IGNORE_GLOBS,
    ...[...unusedPrebuilds, ...unusedFfiRs].flatMap((directory) => [directory, `${directory}/**`]),
  ];
}

export const WINDOWS_PACKAGED_PAYLOAD_FILE_LIMIT = 80;

export const WINDOWS_SERVER_RESOURCE_SOURCE_DIR = "apps/desktop/prod-resources/windows-server";

export const WINDOWS_SERVER_EXTRA_RESOURCES = [
  {
    from: WINDOWS_SERVER_RESOURCE_SOURCE_DIR,
    to: ".",
    filter: [WINDOWS_SERVER_ASAR_RESOURCE, `${WINDOWS_SERVER_ASAR_RESOURCE}.unpacked/**/*`],
  },
] as const;

export const WSL_RUNTIME_ARCHIVE_NAME = "wsl-runtime.tar.gz";

export const WSL_RUNTIME_ARCHIVE_HASH_NAME = `${WSL_RUNTIME_ARCHIVE_NAME}.sha256`;

export const WSL_RUNTIME_ARCHIVE_EXTRA_RESOURCE = {
  from: `apps/desktop/prod-resources/${WSL_RUNTIME_ARCHIVE_NAME}`,
  to: WSL_RUNTIME_ARCHIVE_NAME,
} as const;

export const WSL_RUNTIME_ARCHIVE_HASH_EXTRA_RESOURCE = {
  from: `apps/desktop/prod-resources/${WSL_RUNTIME_ARCHIVE_HASH_NAME}`,
  to: WSL_RUNTIME_ARCHIVE_HASH_NAME,
} as const;

export const bundlesWslRuntime = (input: {
  readonly platform: typeof BuildPlatform.Type;
  readonly runtimeArchivePath: string | undefined;
}): boolean => input.platform === "win" && input.runtimeArchivePath !== undefined;

export const WSL_RUNTIME_EXTRA_RESOURCES = [
  WSL_RUNTIME_ARCHIVE_EXTRA_RESOURCE,
  WSL_RUNTIME_ARCHIVE_HASH_EXTRA_RESOURCE,
] as const;

export const DESKTOP_EXTRA_RESOURCES = [
  { from: "apps/desktop/prod-resources/LICENSE", to: "LICENSE" },
  { from: "apps/desktop/prod-resources/NOTICE", to: "NOTICE" },
  {
    from: "apps/desktop/prod-resources/third-party-licenses.json",
    to: "third-party-licenses.json",
  },
  {
    from: "apps/desktop/prod-resources/cursor-sdk",
    to: "node_modules/@cursor",
  },
  {
    from: "apps/desktop/prod-resources/resource-monitor",
    to: "resource-monitor",
  },
] as const;

export const LINUX_CAPTURE_EXTRA_RESOURCES = [
  {
    from: "apps/desktop/prod-resources/hyprland-capture",
    to: "hyprland-capture",
  },
  {
    from: "apps/desktop/prod-resources/kde-capture",
    to: "kde-capture",
  },
  {
    from: "apps/desktop/gnome-extension",
    to: "gnome-extension",
    filter: gnomeCaptureBundle.files,
  },
] as const;

export const LINUX_BROWSER_SECRET_EXTRA_RESOURCES = [
  { from: "apps/desktop/prod-resources/browser-secret", to: "browser-secret" },
] as const;

export const MAC_APPLE_SPEECH_EXTRA_RESOURCES = [
  { from: "apps/desktop/prod-resources/apple-speech", to: "apple-speech" },
] as const;
