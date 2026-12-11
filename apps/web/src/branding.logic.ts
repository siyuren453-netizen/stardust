const NIGHTLY_SERVER_VERSION_PATTERN = /^[^-+]+-(?:nightly|preview)\.\d{8}\.\d+$/;

export function formatAppDisplayName(input: {
  readonly baseName: string;
  readonly stageLabel: string;
}): string {
  if (input.stageLabel.trim().toLowerCase() === "latest") {
    return input.baseName;
  }

  return `${input.baseName} (${input.stageLabel})`;
}

function resolveHostedAppChannelLabel(channel: string | null | undefined): string | null {
  const normalized = channel?.trim().toLowerCase();
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel name, part of the product name
  return normalized === "nightly" ? "Nightly" : normalized === "latest" ? "Latest" : null;
}

/** Stage label of a web build. vite.config.ts stamps it into index.html's title too. */
export function resolveWebAppStageLabel(input: {
  readonly hostedAppChannel: string | null | undefined;
  readonly development: boolean;
}): string {
  return (
    // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel name, part of the product name
    resolveHostedAppChannelLabel(input.hostedAppChannel) ?? (input.development ? "Dev" : "Beta")
  );
}

/**
 * Whether this client was built as the stable release (`VITE_RELEASE_CHANNEL=stable`). The Stardust
 * stable build is stamped with the upstream base version string, which still matches the Nightly
 * pattern, so the version alone cannot tell a stable build from a nightly one.
 */
export function isStableReleaseChannel(releaseChannel: string | null | undefined): boolean {
  return releaseChannel?.trim().toLowerCase() === "stable";
}

/** Stable builds never show the "Nightly" stage; Dev and other labels are left alone. */
export function resolveReleaseStageLabel(input: {
  readonly stageLabel: string;
  readonly releaseChannel: string | null | undefined;
}): string {
  return isStableReleaseChannel(input.releaseChannel) &&
    input.stageLabel.trim().toLowerCase() === "nightly"
    ? // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel name, part of the product name
      "Latest"
    : input.stageLabel;
}

export function resolveServerBackedAppStageLabel(input: {
  readonly primaryServerVersion: string | null | undefined;
  readonly fallbackStageLabel: string;
  readonly releaseChannel?: string | null | undefined;
}): string {
  return input.primaryServerVersion &&
    NIGHTLY_SERVER_VERSION_PATTERN.test(input.primaryServerVersion) &&
    !isStableReleaseChannel(input.releaseChannel)
    ? // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel name, part of the product name
      "Nightly"
    : input.fallbackStageLabel;
}

/**
 * Names the open thread: `project / thread` on desktop, where the OS already
 * shows the app, with the app name appended in browser tabs.
 */
export function resolveWindowTitle(input: {
  readonly appDisplayName: string;
  readonly projectTitle: string | null;
  readonly threadTitle: string | null;
  /** The screen reader title: status, then thread, then project, since a screen reader reads from the start. */
  readonly screenReader?: { readonly threadStatus: string | null };
  readonly desktop: boolean;
}): string {
  const threadTitle = input.threadTitle?.trim() ?? "";
  const status = input.screenReader?.threadStatus;
  if (threadTitle === "") {
    return status ? `${status}: ${input.appDisplayName}` : input.appDisplayName;
  }

  const projectTitle = input.projectTitle?.trim() ?? "";
  const context =
    projectTitle === ""
      ? threadTitle
      : input.screenReader
        ? `${threadTitle} - ${projectTitle}`
        : `${projectTitle} / ${threadTitle}`;
  const title = status ? `${status}: ${context}` : context;
  return input.desktop ? title : `${title} - ${input.appDisplayName}`;
}
