import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { uiText } from "../i18n";
/** Community releases are independent of upstream Electron version numbers. */
// Earlier Mac builds stamp only their app resources, so keep their source fallback.
const bundledVersion = import.meta.env.APP_VERSION ?? "";
export const COMMUNITY_BASE_TAG = /^[1-9]\d*\.\d+\.\d+$/.test(bundledVersion)
  ? `v${bundledVersion}`
  : "v1.2.4";
export const COMMUNITY_REPOSITORY = "siyuren453-netizen/stardust";
export const COMMUNITY_RELEASES_URL = `https://github.com/${COMMUNITY_REPOSITORY}/releases`;
export const COMMUNITY_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export type CommunityUpdateMode = "standard" | "custom";
export interface CommunityRelease {
  tag: string;
  number: number;
  url: string;
  compareUrl: string;
}
/**
 * Maps community release tags onto a monotonically increasing integer order:
 * - Legacy C-series tags: `xiaoxin-c48-macos-20261112` -> 48
 * - Stardust semver tags (major >= 1): `v1.0.0` -> 1_010_000 (keeps upstream `v0.x.y` tags rejected)
 */
export function communityReleaseNumber(tag: string): number | null {
  const legacy = /^xiaoxin-c([1-9]\d*)-macos-\d{8}$/.exec(tag);
  if (legacy) {
    const number = Number(legacy[1]);
    return Number.isSafeInteger(number) ? number : null;
  }
  const semver = /^v([1-9]\d*)\.(\d+)\.(\d+)$/.exec(tag);
  if (semver) {
    const major = Number(semver[1]);
    const minor = Number(semver[2]);
    const patch = Number(semver[3]);
    if (minor < 100 && patch < 100) {
      const encoded = 1_000_000 + major * 10_000 + minor * 100 + patch;
      return Number.isSafeInteger(encoded) ? encoded : null;
    }
  }
  return null;
}
function expectedMacAssetNames(tag: string, number: number): ReadonlyArray<string> {
  const semver = /^v([1-9]\d*\.\d+\.\d+)$/.exec(tag);
  // Published assets keep the tag's "v" (Glimmer-macOS-v4.2.0-arm64.zip).
  if (semver)
    return [
      `Glimmer-macOS-v${semver[1]}-arm64.zip`,
      `Stardust-v${semver[1]}-macOS-arm64.zip`,
      `Stardust-${semver[1]}-macOS-arm64.zip`,
      `T3-Stardust-v${semver[1]}-macOS-arm64.zip`,
      `T3-Stardust-${semver[1]}-macOS-arm64.zip`,
    ];
  return [`Xiaoxin-T3-Code-C${number}-macOS-arm64.zip`];
}
export function parseCommunityRelease(value: unknown): CommunityRelease {
  if (!value || typeof value !== "object") throw new Error(uiText("Invalid release information"));
  const release = value as Record<string, unknown>;
  const tag = typeof release.tag_name === "string" ? release.tag_name : "";
  const number = communityReleaseNumber(tag);
  if (number === null || release.draft !== false || release.prerelease !== false) {
    throw new Error(uiText("The latest release is unavailable for Mac"));
  }
  const allowedAssetNames = expectedMacAssetNames(tag, number);
  if (
    !Array.isArray(release.assets) ||
    !release.assets.some((asset: unknown) => {
      if (!asset || typeof asset !== "object") return false;
      const file = asset as Record<string, unknown>;
      return (
        typeof file.name === "string" &&
        allowedAssetNames.includes(file.name) &&
        file.state === "uploaded" &&
        typeof file.size === "number" &&
        file.size > 0 &&
        typeof file.digest === "string" &&
        /^sha256:[a-f0-9]{64}$/.test(file.digest)
      );
    })
  )
    throw new Error(
      uiText("No complete, verifiable Mac Apple Silicon build is available for this release"),
    );
  // Construct trusted URLs; do not follow arbitrary URLs supplied by a response.
  return communityReleaseFromTag(tag, number);
}

export function communityReleaseFromTag(tag: string, number: number): CommunityRelease {
  return {
    tag,
    number,
    url: `${COMMUNITY_RELEASES_URL}/tag/${tag}`,
    compareUrl: `https://github.com/${COMMUNITY_REPOSITORY}/compare/${COMMUNITY_BASE_TAG}...${tag}`,
  };
}
/**
 * `canSelfUpdate`: the desktop app can install releases itself (Stardust's desktop updater).
 * Source mode never installs, since replacing the app can overwrite a customized fork.
 */
export function communityUpdateActions(mode: CommunityUpdateMode, canSelfUpdate = false) {
  return {
    canOpenDownloadPage: mode === "standard",
    canViewSourceDiff: mode === "custom",
    canInstall: mode === "standard" && canSelfUpdate,
  };
}

/** True when the desktop shell runs its own updater, on a supported platform. */
export function desktopCanSelfUpdate(state: DesktopUpdateState | null): boolean {
  return state !== null && state.enabled && state.status !== "disabled";
}

export type CommunityInstallPhase = "none" | "ready" | "downloading" | "downloaded";

export function communityInstallPhase(state: DesktopUpdateState | null): CommunityInstallPhase {
  if (!desktopCanSelfUpdate(state) || state === null) return "none";
  if (state.status === "downloading") return "downloading";
  if (state.downloadedVersion !== null) return "downloaded";
  if (state.status === "available" || (state.status === "error" && state.availableVersion)) {
    return "ready";
  }
  return "none";
}

/** The version a one-click update would install, if the desktop updater has found one. */
export function communityOfferedVersion(state: DesktopUpdateState | null): string | null {
  return state?.downloadedVersion ?? state?.availableVersion ?? null;
}

type CommunityUpdateBridge = Pick<
  DesktopBridge,
  "getUpdateState" | "checkForUpdate" | "downloadUpdate" | "installUpdate" | "onUpdateState"
>;

export type CommunityUpdateAndRestartResult =
  | { readonly ok: true; readonly version: string }
  | {
      readonly ok: false;
      readonly message: string | null;
      readonly blockedByActiveWork?: boolean;
      readonly version?: string;
    };

export function isActiveWorkBlockedMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /^Restart paused\./i.test(message) ||
    /Active tasks or builds are still running/i.test(message) ||
    // oxlint-disable-next-line t3code/no-hardcoded-ui-han -- Matches localized desktop active-work pause warnings emitted by the updater.
    /当前仍有任务或编译正在运行|重启已暂停|强制重启以安装更新/.test(message)
  );
}

export function isDesktopUpdateBlockedByActiveWork(state: DesktopUpdateState | null): boolean {
  return (
    state !== null &&
    state.downloadedVersion !== null &&
    state.status === "error" &&
    state.errorContext === "install" &&
    isActiveWorkBlockedMessage(state.message)
  );
}

function waitWhileDownloading(
  bridge: CommunityUpdateBridge,
  current: DesktopUpdateState,
): Promise<DesktopUpdateState> {
  if (current.status !== "downloading") return Promise.resolve(current);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state: DesktopUpdateState) => {
      if (settled || state.status === "downloading") return;
      settled = true;
      unsubscribe();
      resolve(state);
    };
    const unsubscribe = bridge.onUpdateState(finish);
    // The download can finish between the caller's read and the subscription.
    void bridge.getUpdateState().then(finish, () => undefined);
  });
}

const hasInstallableDownload = (state: DesktopUpdateState) =>
  state.downloadedVersion !== null &&
  (state.status === "downloaded" ||
    (state.status === "error" &&
      (state.errorContext === null || state.errorContext === "install")));

/**
 * One click: find, download and verify the release, then quit, swap the app and relaunch.
 * Resolves after the desktop accepted the install (the app is quitting) or with why it could not.
 */
export async function runCommunityUpdateAndRestart(
  bridge: CommunityUpdateBridge,
  options?: { readonly force?: boolean },
): Promise<CommunityUpdateAndRestartResult> {
  let state = await bridge.getUpdateState();
  if (!desktopCanSelfUpdate(state)) return { ok: false, message: state.message };
  if (
    state.downloadedVersion === null &&
    state.status !== "available" &&
    state.status !== "downloading"
  ) {
    state = (await bridge.checkForUpdate()).state;
  }
  state = await waitWhileDownloading(bridge, state);
  if (!hasInstallableDownload(state) && state.availableVersion !== null) {
    state = (await bridge.downloadUpdate()).state;
    state = await waitWhileDownloading(bridge, state);
  }
  if (!hasInstallableDownload(state) || state.downloadedVersion === null) {
    return { ok: false, message: state.message };
  }
  const version = state.downloadedVersion;
  const result =
    options?.force === true
      ? await bridge.installUpdate(version, { force: true })
      : await bridge.installUpdate(version);
  const warning =
    typeof result.warning === "string" && result.warning.trim().length > 0
      ? result.warning.trim()
      : null;
  if (!result.accepted || result.state.status === "error") {
    if (
      warning !== null ||
      (!result.accepted && isActiveWorkBlockedMessage(result.state.message))
    ) {
      return {
        ok: false,
        message: warning ?? result.state.message,
        blockedByActiveWork: true,
        version,
      };
    }
    return { ok: false, message: result.state.message };
  }
  return { ok: true, version };
}
