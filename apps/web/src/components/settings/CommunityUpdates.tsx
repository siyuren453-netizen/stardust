import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useLocale } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { readUiLocale, uiText } from "../../i18n";
import { isChineseLocale } from "../../i18n/customLocale";
import { isElectron } from "../../env";
import { useCommunityUpdates } from "../../state/communityUpdates";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  COMMUNITY_RELEASES_URL,
  communityOfferedVersion,
  communityReleaseFromTag,
  communityReleaseNumber,
  communityUpdateActions,
  desktopCanSelfUpdate,
  isActiveWorkBlockedMessage,
  isDesktopUpdateBlockedByActiveWork,
  runCommunityUpdateAndRestart,
} from "../../state/communityUpdates.logic";
import { environmentThreadShells } from "../../state/threads";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";

const IDLE_INSTALL_INITIAL_SETTLE_MS = 1_500;
const IDLE_INSTALL_RETRY_MS = 5_000;

/* oxlint-disable t3code/no-hardcoded-ui-han -- localized zh-CN copy for desktop active-work update guard kept self-contained without editing shared i18n catalogs */
const ACTIVE_WORK_UPDATE_ZH_CN = {
  "Auto-restart scheduled": "已预约自动重启安装",
  "Glimmer will restart and install v{version} once running tasks finish.":
    "当前任务完成后，微光将自动重启并安装 v{version}。",
  "Restart paused while tasks are running": "检测到运行中任务，已暂停重启",
  "Restart automatically after current tasks": "等当前任务完成后自动重启安装",
  "Force restart and install now": "强制立即重启安装",
  "Cancel auto-restart": "取消自动重启",
  "Scheduled: will restart to install v{version} once tasks finish":
    "已开启：当前任务完成后将自动重启安装 v{version}",
} as const satisfies Record<string, string>;
/* oxlint-enable t3code/no-hardcoded-ui-han */

type ActiveWorkUpdateCopyKey = keyof typeof ACTIVE_WORK_UPDATE_ZH_CN;

function formatActiveWorkCopy(
  key: ActiveWorkUpdateCopyKey,
  zh: boolean,
  values?: Readonly<Record<string, string>>,
): string {
  const template = zh ? ACTIVE_WORK_UPDATE_ZH_CN[key] : key;
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : placeholder,
  );
}

const activeWorkText = (key: ActiveWorkUpdateCopyKey, values?: Readonly<Record<string, string>>) =>
  formatActiveWorkCopy(key, readUiLocale() === "zh-CN", values);

function useActiveWorkText() {
  const zh = isChineseLocale(useLocale());
  return (key: ActiveWorkUpdateCopyKey, values?: Readonly<Record<string, string>>) =>
    formatActiveWorkCopy(key, zh, values);
}

const normalizeBrandCopy = (text: string) => text.replace(/\bStardust\b/g, uiText("Glimmer"));

export const openCommunityUpdatePage = (url: string) => {
  void openDesktopUpdateReleaseNotes(window.desktopBridge, url);
};
export const releaseNotesUrl = (version: string) =>
  `${COMMUNITY_RELEASES_URL}/tag/v${version.replace(/^v/, "")}`;

/** Desktop updater messages are fixed English sentences; translate known ones and normalize brand names. */
export const updaterMessage = (message: string | null | undefined) => {
  if (!message) return uiText("The update couldn’t be installed. Try again later.");
  return normalizeBrandCopy(uiText(message));
};

export function scheduleCommunityUpdateAfterActiveTasks(version: string): void {
  useCommunityUpdates.getState().setWaitingForIdleInstallVersion(version);
  const title = activeWorkText("Auto-restart scheduled");
  const description = activeWorkText(
    "Glimmer will restart and install v{version} once running tasks finish.",
    { version },
  );
  toastManager.add({
    type: "info",
    title,
    description,
  });
}

export function cancelScheduledCommunityUpdateAfterActiveTasks(): void {
  useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
}

let updateInFlight: Promise<void> | null = null;
/** "Update and restart": download, verify, quit, replace the app and relaunch in one click. */
export function updateAndRestartCommunityRelease(options?: {
  readonly force?: boolean;
}): Promise<void> {
  const bridge = window.desktopBridge;
  if (!bridge) return Promise.resolve();
  if (updateInFlight) return updateInFlight;
  if (options?.force === true) {
    useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
  }
  const failed = (message: string | null) => {
    useCommunityUpdates.getState().setBlockedInstall(null);
    toastManager.add({
      type: "error",
      title: uiText("Update not installed"),
      description: updaterMessage(message),
    });
  };
  updateInFlight = runCommunityUpdateAndRestart(bridge, options)
    .then((result) => {
      if (result.ok) {
        useCommunityUpdates.getState().setBlockedInstall(null);
        useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
        return;
      }
      if (result.blockedByActiveWork && result.version) {
        const blockedVersion = result.version;
        const warning = updaterMessage(result.message);
        const title = activeWorkText("Restart paused while tasks are running");
        const waitLabel = activeWorkText("Restart automatically after current tasks");
        const forceLabel = activeWorkText("Force restart and install now");
        useCommunityUpdates.getState().setBlockedInstall({ version: blockedVersion, warning });
        toastManager.add({
          type: "warning",
          title,
          description: (
            <>
              <span>{warning}</span>
              <button
                type="button"
                className="ml-2 font-medium underline"
                onClick={() => scheduleCommunityUpdateAfterActiveTasks(blockedVersion)}
              >
                {waitLabel}
              </button>
              <button
                type="button"
                className="ml-2 font-medium underline"
                onClick={() => {
                  void updateAndRestartCommunityRelease({ force: true });
                }}
              >
                {forceLabel}
              </button>
            </>
          ),
        });
        return;
      }
      failed(result.message);
    })
    .catch(() => failed(null))
    .finally(() => {
      updateInFlight = null;
    });
  return updateInFlight;
}

export function CommunityUpdateActiveWorkActions({
  compact = false,
}: {
  readonly compact?: boolean;
}) {
  const copy = useActiveWorkText();
  const blockedInstall = useCommunityUpdates((s) => s.blockedInstall);
  const waitingForIdleInstallVersion = useCommunityUpdates((s) => s.waitingForIdleInstallVersion);
  const desktopState = useDesktopUpdateState();
  const [forcing, setForcing] = useState(false);

  const downloadedVersion = desktopState?.downloadedVersion ?? null;
  const blockedByState = isDesktopUpdateBlockedByActiveWork(desktopState);
  const targetVersion =
    waitingForIdleInstallVersion ??
    blockedInstall?.version ??
    (blockedByState ? downloadedVersion : null);

  if (!targetVersion || downloadedVersion === null) return null;

  const isWaiting = waitingForIdleInstallVersion === targetVersion;
  const buttonSize = compact ? "xs" : "sm";

  return (
    <div className={compact ? "flex flex-col gap-1.5" : "flex flex-wrap items-center gap-2"}>
      {isWaiting ? (
        <>
          <span className="text-xs text-muted-foreground">
            {copy("Scheduled: will restart to install v{version} once tasks finish", {
              version: targetVersion,
            })}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size={buttonSize}
              variant="outline"
              disabled={forcing}
              onClick={cancelScheduledCommunityUpdateAfterActiveTasks}
            >
              {copy("Cancel auto-restart")}
            </Button>
            <Button
              size={buttonSize}
              variant="destructive"
              disabled={forcing}
              onClick={() => {
                setForcing(true);
                void updateAndRestartCommunityRelease({ force: true }).finally(() =>
                  setForcing(false),
                );
              }}
            >
              {copy("Force restart and install now")}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button
            size={buttonSize}
            disabled={forcing}
            onClick={() => scheduleCommunityUpdateAfterActiveTasks(targetVersion)}
          >
            {copy("Restart automatically after current tasks")}
          </Button>
          <Button
            size={buttonSize}
            variant="outline"
            disabled={forcing}
            onClick={() => {
              setForcing(true);
              void updateAndRestartCommunityRelease({ force: true }).finally(() =>
                setForcing(false),
              );
            }}
          >
            {copy("Force restart and install now")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CommunityUpdateCoordinator() {
  const autoInstall = useCommunityUpdates((s) => s.autoInstall);
  const mode = useCommunityUpdates((s) => s.mode);
  const release = useCommunityUpdates((s) => s.release);
  const status = useCommunityUpdates((s) => s.status);
  const waitingForIdleInstallVersion = useCommunityUpdates((s) => s.waitingForIdleInstallVersion);
  const desktopState = useDesktopUpdateState();
  const threadShells = useAtomValue(environmentThreadShells.threadShellsAtom);
  const canSelfUpdate = desktopCanSelfUpdate(desktopState);
  const downloadedVersion = desktopState?.downloadedVersion ?? null;
  const announcedDownloadRef = useRef<string | null>(null);
  const hasActiveRendererTasks = threadShells.some(
    (thread) =>
      threadRuntimeIsActive(thread.runtime) ||
      backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []),
  );

  const offeredRelease = (() => {
    const offeredVersion = canSelfUpdate ? communityOfferedVersion(desktopState) : null;
    if (offeredVersion) {
      const tag = `v${offeredVersion}`;
      const number = communityReleaseNumber(tag);
      if (number !== null) return communityReleaseFromTag(tag, number);
    }
    return status === "available" ? release : null;
  })();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The desktop process keeps no copy of this preference, so push it at start and on every change.
  useEffect(() => {
    if (!isElectron) return;
    void window.desktopBridge?.setUpdateAutoInstall?.(autoInstall && mode === "standard");
  }, [autoInstall, mode]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the imperative toast surface with a newly observed community release.
  useEffect(() => {
    if (!isElectron || !offeredRelease) return;
    const state = useCommunityUpdates.getState();
    if (state.notifiedTag === offeredRelease.tag) return;
    state.markNotified(offeredRelease.tag);
    const canInstall = communityUpdateActions(state.mode, canSelfUpdate).canInstall;
    toastManager.add({
      type: "info",
      title: normalizeBrandCopy(uiText("Stardust {tag} is available", { tag: offeredRelease.tag })),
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
              openCommunityUpdatePage(
                state.mode === "custom" ? offeredRelease.compareUrl : offeredRelease.url,
              )
            }
          >
            {canInstall ? uiText("View update notes") : uiText("View update")}
          </button>
        </>
      ),
    });
  }, [canSelfUpdate, offeredRelease]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Announce each finished background download once through the imperative toast surface.
  useEffect(() => {
    if (!isElectron || !autoInstall || mode !== "standard" || !canSelfUpdate) return;
    if (!downloadedVersion || announcedDownloadRef.current === downloadedVersion) return;
    announcedDownloadRef.current = downloadedVersion;
    toastManager.add({
      type: "success",
      title: normalizeBrandCopy(
        uiText("Stardust {version} is ready", { version: `v${downloadedVersion}` }),
      ),
      description: (
        <>
          <span>{normalizeBrandCopy(uiText("It installs the next time you quit Stardust."))}</span>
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Coordinate deferred desktop restart with external Electron updater IPC once running tasks finish.
  useEffect(() => {
    if (!isElectron || !waitingForIdleInstallVersion) return;
    const bridge = window.desktopBridge;
    if (!bridge || !canSelfUpdate) return;
    if (downloadedVersion !== waitingForIdleInstallVersion) {
      if (desktopState?.status !== "downloading") {
        useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
      }
      return;
    }
    if (hasActiveRendererTasks) return;

    let cancelled = false;
    let timerId: number | null = null;
    const attemptInstall = async () => {
      if (cancelled) return;
      try {
        const result = await bridge.installUpdate(waitingForIdleInstallVersion, { force: false });
        if (cancelled) return;
        if (result.accepted) {
          useCommunityUpdates.getState().setBlockedInstall(null);
          useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
          return;
        }
        const warning =
          typeof result.warning === "string" && result.warning.trim().length > 0
            ? result.warning.trim()
            : null;
        if (warning !== null || isActiveWorkBlockedMessage(result.state.message)) {
          useCommunityUpdates.getState().setBlockedInstall({
            version: waitingForIdleInstallVersion,
            warning: updaterMessage(warning ?? result.state.message),
          });
          timerId = window.setTimeout(() => {
            void attemptInstall();
          }, IDLE_INSTALL_RETRY_MS);
          return;
        }
        useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
        useCommunityUpdates.getState().setBlockedInstall(null);
        toastManager.add({
          type: "error",
          title: uiText("Update not installed"),
          description: updaterMessage(result.state.message),
        });
      } catch {
        if (!cancelled) {
          useCommunityUpdates.getState().setWaitingForIdleInstallVersion(null);
        }
      }
    };

    timerId = window.setTimeout(() => {
      void attemptInstall();
    }, IDLE_INSTALL_INITIAL_SETTLE_MS);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [
    canSelfUpdate,
    desktopState?.status,
    downloadedVersion,
    hasActiveRendererTasks,
    waitingForIdleInstallVersion,
  ]);

  return null;
}
