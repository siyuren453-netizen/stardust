import { uiText } from "../../i18n";
import { useEffect, useRef } from "react";
import { isElectron } from "../../env";
import { useCommunityUpdates } from "../../state/communityUpdates";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  COMMUNITY_RELEASES_URL,
  communityUpdateActions,
  desktopCanSelfUpdate,
  runCommunityUpdateAndRestart,
} from "../../state/communityUpdates.logic";
import { toastManager } from "../ui/toast";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
export const openCommunityUpdatePage = (url: string) => {
  void openDesktopUpdateReleaseNotes(window.desktopBridge, url);
};
export const releaseNotesUrl = (version: string) =>
  `${COMMUNITY_RELEASES_URL}/tag/v${version.replace(/^v/, "")}`;
/** Desktop updater messages are fixed English sentences; translate the known ones. */
export const updaterMessage = (message: string | null | undefined) =>
  message ? uiText(message) : uiText("The update couldn’t be installed. Try again later.");

let updateInFlight: Promise<void> | null = null;
/** "Update and restart": download, verify, quit, replace the app and relaunch in one click. */
export function updateAndRestartCommunityRelease(): Promise<void> {
  const bridge = window.desktopBridge;
  if (!bridge) return Promise.resolve();
  if (updateInFlight) return updateInFlight;
  const failed = (message: string | null) => {
    toastManager.add({
      type: "error",
      title: uiText("Update not installed"),
      description: updaterMessage(message),
    });
  };
  updateInFlight = runCommunityUpdateAndRestart(bridge)
    .then((result) => {
      if (!result.ok) failed(result.message);
    })
    .catch(() => failed(null))
    .finally(() => {
      updateInFlight = null;
    });
  return updateInFlight;
}

export function CommunityUpdateCoordinator() {
  const autoInstall = useCommunityUpdates((s) => s.autoInstall);
  const mode = useCommunityUpdates((s) => s.mode);
  const release = useCommunityUpdates((s) => s.release);
  const status = useCommunityUpdates((s) => s.status);
  const desktopState = useDesktopUpdateState();
  const canSelfUpdate = desktopCanSelfUpdate(desktopState);
  const downloadedVersion = desktopState?.downloadedVersion ?? null;
  const announcedDownloadRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The desktop process keeps no copy of this preference, so push it at start and on every change.
  useEffect(() => {
    if (!isElectron) return;
    void window.desktopBridge?.setUpdateAutoInstall?.(autoInstall && mode === "standard");
  }, [autoInstall, mode]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the imperative toast surface with a newly observed community release.
  useEffect(() => {
    if (!isElectron || status !== "available" || !release) return;
    const state = useCommunityUpdates.getState();
    if (state.notifiedTag === release.tag) return;
    state.markNotified(release.tag);
    const canInstall = communityUpdateActions(state.mode, canSelfUpdate).canInstall;
    toastManager.add({
      type: "info",
      title: uiText("Stardust {tag} is available", { tag: release.tag }),
      description: (
        <>
          <span>
            {state.mode === "custom"
              ? uiText("Source mode lets you review and merge changes in your fork.")
              : !canInstall
                ? uiText("Review the update and download it when you’re ready.")
                : state.autoInstall
                  ? uiText("It downloads in the background and installs the next time you quit.")
                  : uiText("Update now in one click, or review the notes first.")}
          </span>
          {canInstall && (
            <button
              type="button"
              className="ml-2 font-medium underline"
              onClick={() => {
                void updateAndRestartCommunityRelease();
              }}
            >
              {uiText("Update and restart")}
            </button>
          )}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() =>
              openCommunityUpdatePage(state.mode === "custom" ? release.compareUrl : release.url)
            }
          >
            {canInstall ? uiText("View update notes") : uiText("View update")}
          </button>
        </>
      ),
    });
  }, [canSelfUpdate, release, status]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Announce each finished background download once through the imperative toast surface.
  useEffect(() => {
    if (!isElectron || !autoInstall || mode !== "standard" || !canSelfUpdate) return;
    if (!downloadedVersion || announcedDownloadRef.current === downloadedVersion) return;
    announcedDownloadRef.current = downloadedVersion;
    toastManager.add({
      type: "success",
      title: uiText("Stardust {version} is ready", { version: `v${downloadedVersion}` }),
      description: (
        <>
          <span>{uiText("It installs the next time you quit Stardust.")}</span>
          <button
            type="button"
            className="ml-2 font-medium underline"
            onClick={() => {
              void updateAndRestartCommunityRelease();
            }}
          >
            {uiText("Restart now")}
          </button>
        </>
      ),
    });
  }, [autoInstall, canSelfUpdate, downloadedVersion, mode]);
  return null;
}
