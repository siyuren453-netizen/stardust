import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppBar } from "../components/ui/AppBar";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { HeavyLoadQueueSettingsCard } from "./HeavyLoadQueueSettingsCard";
import type { CustomServerConnection } from "./customHttp";
import {
  MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS,
  createMobileSystemMetricsPoller,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatSampleClockTime,
  formatTemperature,
  resolveTemperatureSeverity,
  type MobileSystemMetricsPoller,
  type SystemMetricsPayload,
} from "./systemMetrics";
import { resolveTemperatureColor, resolveChartColors } from "./systemMetricsPresentation";
import {
  ProgressBar,
  ComputeTrendCard,
  NetworkTrendCard,
  TemperatureTrendCard,
  DiskItemRow,
  ProcessItemRow,
} from "./SystemMetricsCards";
import { RainySystemMetricsView } from "./RainySystemMetricsView";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile host metrics screen intentionally renders concise Chinese UI copy */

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
  const isRainyWindow = props.isRainyWindow === true;
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(props.appearance) : null;
  const colors = resolveChartColors(props.appearance, isRainyWindow);
  const bottomPadding = Math.max(insets.bottom + 28, (workspace?.bottomClearance ?? 0) + 24, 36);

  const [paused, setPaused] = useState(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [syncState, setSyncState] = useState<MetricsSyncState | null>(null);

  const pollerRef = useRef<MobileSystemMetricsPoller | null>(null);

  const connection = props.connection;
  const connectionKey = connection
    ? `${connection.httpBaseUrl}|${connection.authorizationHeader ?? ""}|${connection.bearerToken ?? ""}|${connection.dpop?.accessToken ?? ""}`
    : null;
  const isConnected = connection !== null && connectionKey !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks app foreground state so polling stops immediately when app enters background.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => subscription.remove();
  }, []);

  const shouldPoll = isConnected && isFocused && appActive && !paused;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Creates and owns the on-demand 2s metrics poller, stopping and aborting immediately on blur, background, pause, or unmount.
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

    if (shouldPoll) {
      poller.start();
    }

    return () => {
      poller.dispose();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
      }
    };
  }, [connection, connectionKey, shouldPoll]);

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

  const cpuBarColor =
    snapshot && snapshot.cpu.usagePercent > 90
      ? colors.crit
      : snapshot && snapshot.cpu.usagePercent > 75
        ? colors.warn
        : colors.cpu;

  const memBarColor =
    snapshot && snapshot.memory.usagePercent > 90
      ? colors.crit
      : snapshot && snapshot.memory.usagePercent > 80
        ? colors.warn
        : colors.mem;

  const gpuBarColor =
    snapshot?.gpu && snapshot.gpu.utilizationPercent > 90 ? colors.crit : colors.gpu;

  const cpuTempColor = resolveTemperatureColor(
    resolveTemperatureSeverity(snapshot?.cpu.temperatureC ?? null, "cpu"),
    colors,
  );
  const gpuTempColor = resolveTemperatureColor(
    resolveTemperatureSeverity(snapshot?.gpu?.temperatureC ?? null, "gpu"),
    colors,
  );

  const hasGpuHistory =
    snapshot?.gpu !== null || history.some((point) => point.gpuPercent !== null);
  const hasCpuTemp =
    (snapshot !== null && snapshot.cpu.temperatureC !== null) ||
    history.some((point) => point.cpuTempC !== null);
  const hasGpuTemp =
    (snapshot?.gpu !== null && snapshot?.gpu !== undefined && snapshot.gpu.temperatureC !== null) ||
    history.some((point) => point.gpuTempC !== null);
  const hasTemperatureData = hasCpuTemp || hasGpuTemp;

  if (rainyTokens) {
    return (
      <RainySystemMetricsView
        props={props}
        rainyTokens={rainyTokens}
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

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title="电脑性能"
        subtitle={props.environmentLabel ?? undefined}
        onBack={props.onBack}
        hideBottomBorder
        actions={
          isConnected
            ? [
                {
                  icon: paused ? "play" : "pause",
                  accessibilityLabel: paused ? "继续监控" : "暂停监控",
                  onPress: handleTogglePause,
                },
              ]
            : undefined
        }
        refresh={
          isConnected
            ? {
                accessibilityLabel: "手动刷新性能数据",
                disabled: manualRefreshing,
                onPress: () => void handleManualRefresh(),
              }
            : undefined
        }
      />

      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-screen"
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
            enabled={isConnected}
          />
        }
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: bottomPadding,
          gap: 14,
        }}
      >
        {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2 py-0.5"
          >
            {props.environments.map((env) => (
              <Chip
                key={env.environmentId}
                label={env.label}
                selected={env.environmentId === props.selectedEnvironmentId}
                onPress={() => props.onSelectEnvironment?.(env.environmentId)}
              />
            ))}
          </ScrollView>
        ) : null}

        {!isConnected ? (
          <View
            className="items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-5 py-8"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="h-12 w-12 items-center justify-center rounded-2xl bg-subtle">
              <SymbolView name="wifi.slash" size={24} tintColorClassName="accent-icon-muted" />
            </View>
            <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
              未连接任何环境
            </AppText>
            <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
              添加环境后即可查看实时处理器、内存、显卡、磁盘与进程负载。
            </AppText>
          </View>
        ) : (
          <>
            {/* Live status readout (pause and refresh actions live in the AppBar) */}
            <View className="flex-row items-center gap-2">
              <View
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: paused ? colors.warn : errorMessage ? colors.crit : colors.netRx,
                }}
              />
              <AppText
                textRole="micro"
                numberOfLines={1}
                className="flex-1 tabular-nums text-foreground-muted"
              >
                {paused
                  ? "已暂停采样（服务端零负载）"
                  : snapshot
                    ? `实时监控中 · ${formatSampleClockTime(snapshot.sampledAt)}`
                    : "正在连接主机..."}
              </AppText>
            </View>

            {errorMessage ? (
              <Notice message={errorMessage} tone="danger" icon="exclamationmark.triangle" />
            ) : null}

            {initialLoading ? (
              <View
                className="items-center gap-3 rounded-2xl border border-border-subtle bg-card px-5 py-10"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <AppActivityIndicator colorClassName="accent-primary" />
                <AppText textRole="caption" className="text-foreground-muted">
                  正在采集主机性能指标...
                </AppText>
              </View>
            ) : snapshot ? (
              <>
                {/* Host Ribbon */}
                <View className="flex-row flex-wrap items-center justify-between gap-2 px-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <SymbolView
                      name="desktopcomputer"
                      size={13}
                      tintColorClassName="accent-icon-muted"
                    />
                    <AppText textRole="caption" className="font-t3-semibold text-foreground">
                      {snapshot.hostname || "主机"}
                    </AppText>
                    <AppText textRole="micro" className="text-foreground-tertiary">
                      · {formatPlatformLabel(snapshot.platform)}
                    </AppText>
                  </View>
                  <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                    已运行 {formatHostUptime(snapshot.uptimeSec)}
                  </AppText>
                </View>

                {/* KPI Grid Row 1: CPU + Memory */}
                <View className="flex-row gap-3">
                  <View
                    className="flex-1 justify-between gap-2 rounded-2xl border border-border-subtle bg-card p-3.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <View className="flex-row items-center justify-between gap-1">
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        处理器 (CPU)
                      </AppText>
                      {snapshot.cpu.temperatureC !== null ? (
                        <AppText
                          textRole="micro"
                          numberOfLines={1}
                          className="font-t3-semibold tabular-nums"
                          style={{ color: cpuTempColor }}
                        >
                          {snapshot.cpu.temperatureSource === "thermal_zone"
                            ? `温区 ${formatTemperature(snapshot.cpu.temperatureC)}`
                            : formatTemperature(snapshot.cpu.temperatureC)}
                        </AppText>
                      ) : (
                        <SymbolView
                          name="bolt.circle"
                          size={14}
                          tintColorClassName="accent-primary"
                        />
                      )}
                    </View>
                    <AppText
                      textRole="body"
                      className="font-t3-bold text-2xl tabular-nums text-foreground"
                    >
                      {formatPercent(snapshot.cpu.usagePercent)}
                    </AppText>
                    <ProgressBar
                      percent={snapshot.cpu.usagePercent}
                      color={cpuBarColor}
                      trackBg={colors.trackBg}
                    />
                    <View className="gap-0.5">
                      <AppText
                        textRole="micro"
                        numberOfLines={1}
                        className="text-foreground-secondary"
                      >
                        {snapshot.cpu.model}
                      </AppText>
                      <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                        {snapshot.cpu.physicalCores
                          ? `${snapshot.cpu.physicalCores} 核 / ${snapshot.cpu.logicalCores} 线程`
                          : `${snapshot.cpu.logicalCores} 逻辑线程`}
                      </AppText>
                    </View>
                  </View>

                  <View
                    className="flex-1 justify-between gap-2 rounded-2xl border border-border-subtle bg-card p-3.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <View className="flex-row items-center justify-between gap-1">
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        内存
                      </AppText>
                      <SymbolView name="cube" size={14} tintColorClassName="accent-icon-muted" />
                    </View>
                    <AppText
                      textRole="body"
                      className="font-t3-bold text-2xl tabular-nums text-foreground"
                    >
                      {formatPercent(snapshot.memory.usagePercent)}
                    </AppText>
                    <ProgressBar
                      percent={snapshot.memory.usagePercent}
                      color={memBarColor}
                      trackBg={colors.trackBg}
                    />
                    <View className="gap-0.5">
                      <AppText
                        textRole="micro"
                        numberOfLines={1}
                        className="tabular-nums text-foreground-secondary"
                      >
                        {formatMetricBytes(snapshot.memory.usedBytes)} /{" "}
                        {formatMetricBytes(snapshot.memory.totalBytes)}
                      </AppText>
                      <AppText
                        textRole="micro"
                        numberOfLines={1}
                        className="font-t3-medium tabular-nums"
                        style={{ color: colors.cpu }}
                      >
                        微光 {formatMetricBytes(snapshot.memory.glimmerBytes)} ·{" "}
                        {snapshot.memory.glimmerProcessCount} 进程
                      </AppText>
                    </View>
                  </View>
                </View>

                {/* KPI Grid Row 2: GPU + Network */}
                <View className="flex-row gap-3">
                  <View
                    className="flex-1 justify-between gap-2 rounded-2xl border border-border-subtle bg-card p-3.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <View className="flex-row items-center justify-between gap-1">
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        显卡 (GPU)
                      </AppText>
                      {snapshot.gpu !== null && snapshot.gpu.temperatureC !== null ? (
                        <AppText
                          textRole="micro"
                          className="font-t3-semibold tabular-nums"
                          style={{ color: gpuTempColor }}
                        >
                          {formatTemperature(snapshot.gpu.temperatureC)}
                        </AppText>
                      ) : null}
                    </View>
                    {snapshot.gpu ? (
                      <>
                        <AppText
                          textRole="body"
                          className="font-t3-bold text-2xl tabular-nums text-foreground"
                        >
                          {formatPercent(snapshot.gpu.utilizationPercent)}
                        </AppText>
                        <ProgressBar
                          percent={snapshot.gpu.utilizationPercent}
                          color={gpuBarColor}
                          trackBg={colors.trackBg}
                        />
                        <View className="gap-0.5">
                          <AppText
                            textRole="micro"
                            numberOfLines={1}
                            className="text-foreground-secondary"
                          >
                            {snapshot.gpu.name}
                          </AppText>
                          <AppText
                            textRole="micro"
                            numberOfLines={1}
                            className="tabular-nums text-foreground-tertiary"
                          >
                            显存 {formatMetricBytes(snapshot.gpu.memoryUsedBytes)} /{" "}
                            {formatMetricBytes(snapshot.gpu.memoryTotalBytes)}
                          </AppText>
                        </View>
                      </>
                    ) : (
                      <View className="flex-1 justify-center gap-1 py-2">
                        <AppText textRole="caption" className="font-t3-medium text-foreground">
                          未检测到独显
                        </AppText>
                        <AppText textRole="micro" className="text-foreground-muted">
                          当前为核显模式或无 NVIDIA 驱动
                        </AppText>
                      </View>
                    )}
                  </View>

                  <View
                    className="flex-1 justify-between gap-2 rounded-2xl border border-border-subtle bg-card p-3.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <View className="flex-row items-center justify-between gap-1">
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        实时网络
                      </AppText>
                      <SymbolView name="wifi" size={14} tintColorClassName="accent-icon-muted" />
                    </View>
                    <View className="gap-1.5">
                      <View className="flex-row items-center justify-between gap-1">
                        <AppText
                          textRole="micro"
                          className="font-t3-medium"
                          style={{ color: colors.netRx }}
                        >
                          ↓ 下行
                        </AppText>
                        <AppText
                          textRole="footnote"
                          numberOfLines={1}
                          className="font-t3-semibold tabular-nums text-foreground"
                        >
                          {formatNetworkSpeed(snapshot.network.rxBytesPerSec)}
                        </AppText>
                      </View>
                      <View className="flex-row items-center justify-between gap-1">
                        <AppText
                          textRole="micro"
                          className="font-t3-medium"
                          style={{ color: colors.netTx }}
                        >
                          ↑ 上行
                        </AppText>
                        <AppText
                          textRole="footnote"
                          numberOfLines={1}
                          className="font-t3-medium tabular-nums text-foreground"
                        >
                          {formatNetworkSpeed(snapshot.network.txBytesPerSec)}
                        </AppText>
                      </View>
                    </View>
                    <AppText
                      textRole="micro"
                      numberOfLines={1}
                      className="tabular-nums text-foreground-tertiary"
                    >
                      累计 ↓ {formatMetricBytes(snapshot.network.totalRxBytes)}
                    </AppText>
                  </View>
                </View>

                {/* 60s Trend Charts */}
                <HeavyLoadQueueSettingsCard
                  environmentId={props.selectedEnvironmentId ?? null}
                  connection={connection}
                />

                <ComputeTrendCard history={history} hasGpu={hasGpuHistory} colors={colors} />
                <NetworkTrendCard history={history} colors={colors} />
                {hasTemperatureData ? (
                  <TemperatureTrendCard
                    history={history}
                    hasCpuTemp={hasCpuTemp}
                    hasGpuTemp={hasGpuTemp}
                    colors={colors}
                  />
                ) : null}

                {/* Local Disks */}
                <View
                  className="gap-2.5 rounded-2xl border border-border-subtle bg-card p-4"
                  style={{ borderWidth: StyleSheet.hairlineWidth }}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="internaldrive"
                        size={14}
                        tintColorClassName="accent-primary"
                      />
                      <AppText textRole="caption" className="font-t3-semibold text-foreground">
                        本地磁盘空间
                      </AppText>
                    </View>
                    <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                      {snapshot.disks.length} 个卷
                    </AppText>
                  </View>
                  {snapshot.disks.length === 0 ? (
                    <AppText textRole="micro" className="text-foreground-muted">
                      暂未检测到本地磁盘分区
                    </AppText>
                  ) : (
                    <View className="gap-2">
                      {snapshot.disks.map((disk) => (
                        <DiskItemRow key={disk.mount} disk={disk} colors={colors} tokens={null} />
                      ))}
                    </View>
                  )}
                </View>

                {/* Top 8 Processes */}
                <View
                  className="gap-1 rounded-2xl border border-border-subtle bg-card p-4"
                  style={{ borderWidth: StyleSheet.hairlineWidth }}
                >
                  <View className="mb-1 flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="list.number"
                        size={14}
                        tintColorClassName="accent-primary"
                      />
                      <AppText textRole="caption" className="font-t3-semibold text-foreground">
                        高占用进程 Top 8
                      </AppText>
                    </View>
                    <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                      微光 {formatMetricBytes(snapshot.memory.glimmerBytes)}
                    </AppText>
                  </View>
                  {snapshot.topProcesses.length === 0 ? (
                    <AppText textRole="micro" className="py-3 text-foreground-muted">
                      暂无进程采样数据
                    </AppText>
                  ) : (
                    snapshot.topProcesses.map((proc, index) => (
                      <ProcessItemRow
                        key={`${proc.pid}-${proc.name}`}
                        proc={proc}
                        isLast={index === snapshot.topProcesses.length - 1}
                        accentColor={colors.cpu}
                        tokens={null}
                      />
                    ))
                  )}
                </View>
              </>
            ) : null}
          </>
        )}
      </ScreenScrollView>
    </View>
  );
}
