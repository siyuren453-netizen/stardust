import { uiText } from "../../i18n";
import { useState } from "react";
import { useCommunityUpdates } from "../../state/communityUpdates";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  COMMUNITY_BASE_TAG,
  COMMUNITY_RELEASES_URL,
  communityInstallPhase,
  communityOfferedVersion,
  communityUpdateActions,
  desktopCanSelfUpdate,
  isDesktopUpdateBlockedByActiveWork,
} from "../../state/communityUpdates.logic";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { AboutVersionTitle } from "./AboutVersionTitle";
import { useUiText } from "../../i18n/useUiText";
import {
  CommunityUpdateActiveWorkActions,
  openCommunityUpdatePage,
  releaseNotesUrl,
  updateAndRestartCommunityRelease,
  updaterMessage,
} from "./CommunityUpdates";

export function CommunityUpdatePreferences() {
  const state = useCommunityUpdates();
  const canSelfUpdate = desktopCanSelfUpdate(useDesktopUpdateState());
  return (
    <>
      <SettingsRow
        title={uiText("Community update mode")}
        description={
          canSelfUpdate
            ? uiText(
                "Standard mode updates in one click: download, verify, replace and restart. Source mode only links to source changes.",
              )
            : uiText(
                "Standard mode links to release downloads. Source mode links to source changes. Updating and restarting are manual in both modes.",
              )
        }
        control={
          <select
            aria-label={uiText("Community update mode")}
            className="rounded-md border bg-background px-2 py-1 text-sm"
            value={state.mode}
            onChange={(e) => state.setMode(e.target.value === "standard" ? "standard" : "custom")}
          >
            <option value="standard">
              {canSelfUpdate
                ? uiText("Standard · One-click update")
                : uiText("Standard · Confirm updates manually")}
            </option>
            <option value="custom">{uiText("Source mode · Notify only")}</option>
          </select>
        }
      />
      {canSelfUpdate && state.mode === "standard" && (
        <SettingsRow
          title={uiText("Download updates automatically and install on next launch")}
          description={uiText(
            "Downloads and verifies new versions in the background, then installs them when you quit. The next launch opens the new version.",
          )}
          control={
            <Switch
              aria-label={uiText("Download updates automatically and install on next launch")}
              checked={state.autoInstall}
              onCheckedChange={state.setAutoInstall}
            />
          }
        />
      )}
    </>
  );
}

export function CommunityUpdateSettings({ versionRowId }: { versionRowId?: string }) {
  const copy = useUiText();
  const state = useCommunityUpdates();
  const desktopState = useDesktopUpdateState();
  const canSelfUpdate = desktopCanSelfUpdate(desktopState);
  const actions = communityUpdateActions(state.mode, canSelfUpdate);
  const phase = communityInstallPhase(desktopState);
  const [installing, setInstalling] = useState(false);
  const currentVersion =
    canSelfUpdate && desktopState ? `v${desktopState.currentVersion}` : COMMUNITY_BASE_TAG;
  const offeredVersion = communityOfferedVersion(desktopState);
  const newVersion = offeredVersion ? `v${offeredVersion}` : (state.release?.tag ?? null);
  const updateFound = state.status === "available" || phase !== "none";
  const showInstall = actions.canInstall && updateFound;
  const desktopError =
    canSelfUpdate && desktopState?.status === "error" ? desktopState.message : null;
  const displayError = canSelfUpdate
    ? desktopError
      ? updaterMessage(desktopError)
      : state.status === "error" && desktopState?.status === "idle"
        ? state.error
        : null
    : state.error;
  const blockedByActiveWork =
    showInstall &&
    desktopState?.downloadedVersion !== null &&
    (state.blockedInstall !== null ||
      state.waitingForIdleInstallVersion !== null ||
      isDesktopUpdateBlockedByActiveWork(desktopState));
  const percent =
    typeof desktopState?.downloadPercent === "number"
      ? Math.floor(desktopState.downloadPercent)
      : 0;
  const statusText =
    phase === "downloading"
      ? copy("Downloading {version}… {percent}%", { version: newVersion, percent })
      : phase === "downloaded"
        ? copy("Current {current} · {version} is downloaded and ready to install", {
            current: currentVersion,
            version: newVersion,
          })
        : state.status === "checking" || desktopState?.status === "checking"
          ? copy("Checking…")
          : updateFound && newVersion
            ? actions.canInstall
              ? copy("Current {current} · New version {version}", {
                  current: currentVersion,
                  version: newVersion,
                })
              : copy("{version} available · {action}", {
                  version: newVersion,
                  action:
                    state.mode === "custom"
                      ? copy("Review and merge source changes as needed")
                      : copy("Review the notes, then download manually"),
                })
            : state.status === "current"
              ? copy("You have the latest community release.")
              : null;
  return (
    <>
      <SettingsRow
        id={versionRowId}
        title={
          <span className="inline-flex flex-wrap items-baseline gap-x-2">
            <AboutVersionTitle version={currentVersion} />
            <span aria-hidden="true">·</span>
            <Button
              size="xs"
              variant="link"
              disabled={
                state.status === "checking" ||
                desktopState?.status === "checking" ||
                phase === "downloading" ||
                installing
              }
              onClick={() => {
                void state.check(true);
              }}
            >
              {copy("Check for Updates")}
            </Button>
          </span>
        }
        description={
          statusText || displayError ? (
            <span role="status">{displayError ?? statusText}</span>
          ) : null
        }
      />
      {updateFound && (
        <div className="space-y-2 px-1 text-sm text-muted-foreground">
          <div className="flex flex-wrap gap-2">
            {showInstall &&
              (blockedByActiveWork ? (
                <CommunityUpdateActiveWorkActions />
              ) : (
                <Button
                  size="sm"
                  disabled={phase === "downloading" || installing}
                  onClick={() => {
                    setInstalling(true);
                    void updateAndRestartCommunityRelease().finally(() => setInstalling(false));
                  }}
                >
                  {phase === "downloading"
                    ? copy("Downloading {percent}%", { percent })
                    : installing
                      ? copy("Preparing update…")
                      : copy("Update and restart")}
                </Button>
              ))}
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                openCommunityUpdatePage(
                  offeredVersion
                    ? releaseNotesUrl(offeredVersion)
                    : (state.release?.url ?? COMMUNITY_RELEASES_URL),
                )
              }
            >
              {actions.canInstall ? copy("View update notes") : copy("View release notes")}
            </Button>
            {state.status === "available" &&
              state.release &&
              actions.canOpenDownloadPage &&
              !showInstall && (
                <Button size="sm" onClick={() => openCommunityUpdatePage(state.release!.url)}>
                  {copy("Open download page")}
                </Button>
              )}
            {state.status === "available" && state.release && actions.canViewSourceDiff && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openCommunityUpdatePage(state.release!.compareUrl)}
              >
                {copy("View source changes")}
              </Button>
            )}
          </div>
          {showInstall && (
            <p>
              {copy(
                "Updating keeps your conversations and settings. The previous version is kept as a backup and restored automatically if the update fails.",
              )}
            </p>
          )}
          {state.mode === "custom" && (
            <p>
              {copy(
                "Review and merge the changes in your fork before building. Replacing the app can overwrite your customizations.",
              )}
            </p>
          )}
        </div>
      )}
    </>
  );
}
