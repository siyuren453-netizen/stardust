import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Activity, use, useMemo, useState } from "react";

import { FileTransferScreen } from "../../../custom/FileTransferScreen";
import { resolveMobileFileTransferConnection } from "../../../custom/fileTransfer";
import { SystemMetricsScreen } from "../../../custom/SystemMetricsScreen";
import { resolveMobileSystemMetricsConnection } from "../../../custom/systemMetrics";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { useEnvironments } from "../../../state/environments";
import { usePreparedConnection } from "../../../state/session";
import { AssistantHubWorkspaceView } from "../../assistants/AssistantHubWorkspaceView";
import { OverviewScreen } from "../../home/OverviewScreen";
import { useNavigation } from "@react-navigation/native";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";
import type { SinglePageWorkspaceTab } from "./workspace-tabs-state";

function useWorkspaceHostSelection() {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);

  const activeEnvironment = useMemo(() => {
    if (selectedEnvironmentId !== null) {
      const matched = environments.find((entry) => entry.environmentId === selectedEnvironmentId);
      if (matched) return matched;
    }
    return (
      environments.find((entry) => entry.connection.phase === "connected") ??
      environments[0] ??
      null
    );
  }, [environments, selectedEnvironmentId]);

  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const preparedOption = usePreparedConnection(activeEnvironmentId);
  const environmentOptions = useMemo(
    () =>
      environments.map((entry) => ({
        environmentId: entry.environmentId,
        label: entry.label,
        connected: entry.connection.phase === "connected",
      })),
    [environments],
  );

  return {
    themeAppearance,
    isRainyWindow: themeId === "rainy-window",
    environmentLabel: environments.length > 1 ? activeEnvironment?.label : undefined,
    environmentOptions,
    activeEnvironmentId,
    preparedOption,
    setSelectedEnvironmentId,
  };
}

function FileTransferWorkspaceTab() {
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const {
    themeAppearance,
    isRainyWindow,
    environmentLabel,
    environmentOptions,
    activeEnvironmentId,
    preparedOption,
    setSelectedEnvironmentId,
  } = useWorkspaceHostSelection();
  const connection = useMemo(
    () => resolveMobileFileTransferConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );

  // Activity pauses polling effects while retained in an inactive iOS tab slot without losing state.
  return (
    <Activity mode={tabActive ? "visible" : "hidden"}>
      <FileTransferScreen
        connection={connection}
        environmentLabel={environmentLabel}
        environments={environmentOptions}
        selectedEnvironmentId={activeEnvironmentId}
        onSelectEnvironment={setSelectedEnvironmentId}
        appearance={themeAppearance}
        isRainyWindow={isRainyWindow}
      />
    </Activity>
  );
}

function SystemMetricsWorkspaceTab() {
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const {
    themeAppearance,
    isRainyWindow,
    environmentLabel,
    environmentOptions,
    activeEnvironmentId,
    preparedOption,
    setSelectedEnvironmentId,
  } = useWorkspaceHostSelection();
  const connection = useMemo(
    () => resolveMobileSystemMetricsConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );

  // Activity stops the 2s host metrics poller while retained in an inactive iOS tab slot.
  return (
    <Activity mode={tabActive ? "visible" : "hidden"}>
      <SystemMetricsScreen
        connection={connection}
        environmentLabel={environmentLabel}
        environments={environmentOptions}
        selectedEnvironmentId={activeEnvironmentId}
        onSelectEnvironment={setSelectedEnvironmentId}
        appearance={themeAppearance}
        isRainyWindow={isRainyWindow}
      />
    </Activity>
  );
}

export function WorkspaceExtraTab(props: { tab: SinglePageWorkspaceTab }) {
  const navigation = useNavigation();
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "assistants" ? (
        <AssistantHubWorkspaceView mode="workspace" />
      ) : props.tab === "board" ? (
        <OverviewScreen onBoard={() => navigation.navigate("TaskBoard")} />
      ) : props.tab === "fileTransfer" ? (
        <FileTransferWorkspaceTab />
      ) : props.tab === "systemMetrics" ? (
        <SystemMetricsWorkspaceTab />
      ) : props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : (
        <UsageRouteScreen workspace />
      )}
    </>
  );
}
