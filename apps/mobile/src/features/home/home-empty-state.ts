import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { isWorkspaceCatalogPending, type WorkspaceState } from "../../state/workspaceModel";

export interface HomeEmptyState {
  readonly title: string;
  readonly detail: string;
  readonly loading: boolean;
  readonly action: "add" | "manage" | null;
}

export function deriveHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  selectedPhase?: WorkspaceState["connectionState"],
  resolve: MessageResolver = m,
): HomeEmptyState {
  const phase = selectedPhase ?? catalogState.connectionState;
  if (catalogState.isLoadingConnections) {
    return {
      title: resolve(msg("Loading environments")),
      detail: resolve(msg("Checking saved environments on this device.")),
      loading: true,
      action: null,
    };
  }

  if (!catalogState.hasConnections) {
    return {
      title: resolve(msg("No environments connected")),
      detail: resolve(msg("Add an environment to load projects and start coding sessions.")),
      loading: false,
      action: "add",
    };
  }

  if (catalogState.networkStatus === "offline") {
    return {
      title: resolve(msg("This device is offline")),
      detail: resolve(msg("Connect this device to the internet. Stardust reconnects on its own.")),
      loading: false,
      action: "manage",
    };
  }

  if (
    phase === "available" ||
    phase === "offline" ||
    phase === "error" ||
    phase === "unsupported"
  ) {
    return {
      title:
        phase === "unsupported"
          ? resolve(msg("Client not supported"))
          : resolve(msg("Environment unavailable")),
      detail:
        (selectedPhase === undefined ? catalogState.connectionError : null) ??
        resolve(
          msg(
            "The saved environment is offline. Check the URL or start the environment, then retry.",
          ),
        ),
      loading: false,
      action: "manage",
    };
  }

  if (
    selectedPhase === undefined
      ? isWorkspaceCatalogPending(catalogState)
      : phase === "connecting" ||
        phase === "reconnecting" ||
        catalogState.hasSyncingConnectedEnvironment
  ) {
    return {
      title:
        phase === "connected"
          ? resolve(msg("Loading threads"))
          : resolve(msg("Connecting to environment")),
      detail: resolve(msg("Loading projects and threads from the saved environment.")),
      loading: true,
      action: null,
    };
  }

  if (projectCount === 0 && catalogState.hasLoadedShellSnapshot) {
    return {
      title: resolve(msg("No projects found")),
      detail: resolve(msg("The connected environment did not report any projects.")),
      loading: false,
      action: null,
    };
  }

  return {
    title: resolve(msg("No threads yet")),
    detail: resolve(msg("Create a task to start a new coding session.")),
    loading: false,
    action: null,
  };
}
