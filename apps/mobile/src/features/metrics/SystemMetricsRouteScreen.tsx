import { EnvironmentId, isPhoneLocalEnvironmentId } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Option from "effect/Option";
import { useMemo, useState } from "react";

import {
  SystemMetricsScreen,
  type SystemMetricsEnvironmentOption,
} from "../../custom/SystemMetricsScreen";
import { resolveMobileSystemMetricsConnection } from "../../custom/systemMetrics";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export type SystemMetricsRouteParams = {
  readonly environmentId?: string | string[];
};

function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw !== undefined && raw.trim().length > 0 ? raw.trim() : null;
}

export function SystemMetricsRouteScreen({
  route,
}: StaticScreenProps<SystemMetricsRouteParams | undefined>) {
  const navigation = useNavigation();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();

  const hostEnvironments = useMemo(
    () => environments.filter((entry) => !isPhoneLocalEnvironmentId(entry.environmentId)),
    [environments],
  );

  const routeEnvironmentRaw = firstParam(route.params?.environmentId);
  const initialEnvironmentId =
    routeEnvironmentRaw && !isPhoneLocalEnvironmentId(routeEnvironmentRaw)
      ? EnvironmentId.make(routeEnvironmentRaw)
      : null;
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () => initialEnvironmentId,
  );

  const activeEnvironment = useMemo(() => {
    if (selectedEnvironmentId !== null && !isPhoneLocalEnvironmentId(selectedEnvironmentId)) {
      const matched = hostEnvironments.find(
        (entry) => entry.environmentId === selectedEnvironmentId,
      );
      if (matched) return matched;
    }
    return (
      hostEnvironments.find((entry) => entry.connection.phase === "connected") ??
      hostEnvironments[0] ??
      null
    );
  }, [hostEnvironments, selectedEnvironmentId]);

  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const preparedOption = usePreparedConnection(activeEnvironmentId);
  const connection = useMemo(
    () => resolveMobileSystemMetricsConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );

  const environmentOptions = useMemo<ReadonlyArray<SystemMetricsEnvironmentOption>>(
    () =>
      hostEnvironments.map((entry) => ({
        environmentId: entry.environmentId,
        label: entry.label,
        connected: entry.connection.phase === "connected",
      })),
    [hostEnvironments],
  );

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.getParent()?.goBack();
    }
  };

  return (
    <SystemMetricsScreen
      connection={connection}
      environmentLabel={hostEnvironments.length > 1 ? activeEnvironment?.label : undefined}
      environments={environmentOptions}
      selectedEnvironmentId={activeEnvironmentId}
      onSelectEnvironment={setSelectedEnvironmentId}
      appearance={themeAppearance}
      isRainyWindow={themeId === "rainy-window"}
      onBack={handleBack}
    />
  );
}
