import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import type { CustomServerConnection } from "./customHttp";
import {
  MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS,
  createMobileSystemMetricsPoller,
  type MobileSystemMetricsPoller,
  type SystemMetricsPayload,
} from "./systemMetrics";
import { resolveChartColors } from "./systemMetricsPresentation";
import { RainySystemMetricsView } from "./RainySystemMetricsView";

export interface SystemMetricsEnvironmentOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export interface SystemMetricsScreenProps {
  readonly connection: CustomServerConnection | null;
  readonly environmentLabel?: string | null | undefined;
  readonly environments?: ReadonlyArray<SystemMetricsEnvironmentOption> | undefined;
  readonly selectedEnvironmentId?: EnvironmentId | null | undefined;
  readonly onSelectEnvironment?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}

interface MetricsSyncState {
  readonly connectionKey: string;
  readonly payload: SystemMetricsPayload | null;
  readonly error: string | null;
}

export function SystemMetricsScreen(props: SystemMetricsScreenProps) {
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const isFocused = useIsFocused();
  const depthTokens = getGlimmerDepthTokens(props.appearance);
  const colors = resolveChartColors(props.appearance, props.isRainyWindow);
  const bottomPadding = Math.max(insets.bottom + 28, (workspace?.bottomClearance ?? 0) + 24, 36);

  const [paused, setPaused] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [syncState, setSyncState] = useState<MetricsSyncState | null>(null);

  const pollerRef = useRef<MobileSystemMetricsPoller | null>(null);

  const connection = props.connection;
  const connectionKey = connection
    ? `${connection.httpBaseUrl}|${connection.authorizationHeader ?? ""}|${connection.bearerToken ?? ""}|${connection.dpop?.accessToken ?? ""}`
    : null;
  const isConnected = connection !== null && connectionKey !== null;

  const shouldSubscribe = isConnected && isFocused && !paused;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Owns the metrics stream for the focused screen.
  useEffect(() => {
    if (!connection || !connectionKey) {
      pollerRef.current?.dispose();
      pollerRef.current = null;
      return;
    }

    const poller = createMobileSystemMetricsPoller({
      connection,
      intervalMs: MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS,
      onData: (payload) => {
        setSyncState({ connectionKey, payload, error: null });
      },
      onError: (message) => {
        setSyncState((prev) => ({
          connectionKey,
          payload: prev?.connectionKey === connectionKey ? prev.payload : null,
          error: message,
        }));
      },
    });
    pollerRef.current = poller;

    if (shouldSubscribe) {
      poller.start();
    }

    return () => {
      poller.dispose();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
      }
    };
  }, [connection, connectionKey, shouldSubscribe]);

  const currentSync =
    syncState !== null && syncState.connectionKey === connectionKey ? syncState : null;
  const payload = currentSync?.payload ?? null;
  const snapshot = payload?.snapshot ?? null;
  const history = payload?.history ?? [];
  const errorMessage = currentSync?.error ?? null;
  const initialLoading = isConnected && !snapshot && !errorMessage && !paused;

  const handleTogglePause = () => {
    void Haptics.selectionAsync();
    setPaused((current) => !current);
  };

  const handleManualRefresh = async () => {
    if (!pollerRef.current || !isConnected) return;
    setManualRefreshing(true);
    await pollerRef.current.refreshNow();
    setManualRefreshing(false);
  };

  const hasGpuHistory =
    snapshot?.gpu !== null || history.some((point) => point.gpuPercent !== null);
  const hasCpuTemp =
    (snapshot !== null && snapshot.cpu.temperatureC !== null) ||
    history.some((point) => point.cpuTempC !== null);
  const hasGpuTemp =
    (snapshot?.gpu !== null && snapshot?.gpu !== undefined && snapshot.gpu.temperatureC !== null) ||
    history.some((point) => point.gpuTempC !== null);
  const hasTemperatureData = hasCpuTemp || hasGpuTemp;

  return (
    <RainySystemMetricsView
      props={props}
      rainyTokens={depthTokens}
      colors={colors}
      bottomPadding={bottomPadding}
      isConnected={isConnected}
      paused={paused}
      errorMessage={errorMessage}
      snapshot={snapshot}
      history={history}
      manualRefreshing={manualRefreshing}
      initialLoading={initialLoading}
      handleTogglePause={handleTogglePause}
      handleManualRefresh={handleManualRefresh}
      hasGpuHistory={hasGpuHistory}
      hasTemperatureData={hasTemperatureData}
      hasCpuTemp={hasCpuTemp}
      hasGpuTemp={hasGpuTemp}
      connection={connection}
    />
  );
}
