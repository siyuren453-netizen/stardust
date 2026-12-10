import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { HeavyLoadQueueSettingsCard } from "./HeavyLoadQueueSettingsCard";
import type { CustomServerConnection } from "./customHttp";
import {
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  resolveTemperatureSeverity,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type TemperatureSeverity,
} from "./systemMetrics";
import type { SystemMetricsScreenProps } from "./systemMetricsPresentation";
import type { ChartColors } from "./systemMetricsPresentation";
import { DiskItemRow, ProcessItemRow } from "./SystemMetricsCards";
import {
  buildMetricsChartSeries,
  MetricsCoreLoadCard,
  MetricsNetworkChartSection,
} from "./SystemMetricsV3Charts";

export { buildMetricsChartSeries };

function formatPercentNumber(value: number): string {
  return formatPercent(value).replace(/%$/, "");
}

function shortenCpuModel(model: string): string {
  return model
    .replace(/Intel\(R\)\s*Core\(TM\)\s*/i, "")
    .replace(/AMD\s*Ryzen\s*/i, "Ryzen ")
    .replace(/\s+CPU\s*@.*$/i, "")
    .replace(/\s+\d+-Core Processor$/i, "")
    .trim();
}

function temperatureStatusWord(
  severity: TemperatureSeverity,
  gt: ReturnType<typeof useGT>,
): string {
  if (severity === "critical") return gt("High", { $context: "temperature status, too hot" });
  if (severity === "warning") return gt("Warm", { $context: "temperature status, elevated" });
  return gt("Steady", { $context: "temperature status, normal steady temperature" });
}

export function RainySystemMetricsView({
  props,
  rainyTokens,
  colors,
  bottomPadding,
  isConnected,
  paused,
  errorMessage,
  snapshot,
  history,
  manualRefreshing,
  initialLoading,
  handleTogglePause,
  handleManualRefresh,
  hasGpuHistory,
  hasTemperatureData,
  hasGpuTemp,
  connection,
}: {
  readonly props: SystemMetricsScreenProps;
  readonly rainyTokens: GlimmerDepthTokens;
  readonly colors: ChartColors;
  readonly bottomPadding: number;
  readonly isConnected: boolean;
  readonly paused: boolean;
  readonly errorMessage: string | null;
  readonly snapshot: SystemMetricsPayload["snapshot"] | null;
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly manualRefreshing: boolean;
  readonly initialLoading: boolean;
  readonly handleTogglePause: () => void;
  readonly handleManualRefresh: () => Promise<void>;
  readonly hasGpuHistory: boolean;
  readonly hasTemperatureData: boolean;
  readonly hasCpuTemp: boolean;
  readonly hasGpuTemp: boolean;
  readonly connection: CustomServerConnection | null;
}) {
  const gt = useGT();
  const isDark = props.appearance === "dark";

  let peakNetSpeed = Math.max(
    snapshot?.network.rxBytesPerSec ?? 0,
    snapshot?.network.txBytesPerSec ?? 0,
  );
  for (const point of history) {
    if (point.rxBytesPerSec > peakNetSpeed) peakNetSpeed = point.rxBytesPerSec;
    if (point.txBytesPerSec > peakNetSpeed) peakNetSpeed = point.txBytesPerSec;
  }
  const netScaleMax = Math.max(1024, Math.ceil(peakNetSpeed * 1.15));

  const ramValues =
    history.length > 0
      ? history.map((point) => point.memoryPercent)
      : snapshot
        ? [snapshot.memory.usagePercent]
        : [];
  const cpuValues =
    history.length > 0
      ? history.map((point) => point.cpuPercent)
      : snapshot
        ? [snapshot.cpu.usagePercent]
        : [];
  const gpuValues =
    history.length > 0
      ? history.map((point) => point.gpuPercent)
      : snapshot?.gpu
        ? [snapshot.gpu.utilizationPercent]
        : [];
  const rxValues =
    history.length > 0
      ? history.map((point) => point.rxBytesPerSec)
      : snapshot
        ? [snapshot.network.rxBytesPerSec]
        : [];
  const txValues =
    history.length > 0
      ? history.map((point) => point.txBytesPerSec)
      : snapshot
        ? [snapshot.network.txBytesPerSec]
        : [];

  const activePillStyle = isDark
    ? {
        backgroundColor: "#232C3B",
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: "rgba(255, 255, 255, 0.08)",
      }
    : {
        backgroundColor: rainyTokens.surfaceCardSolid,
        shadowColor: "#0F1724",
        shadowOpacity: 0.08,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 1 },
        elevation: 1,
      };

  const hostSummaryLine = !isConnected
    ? gt("No computer connected")
    : paused
      ? gt("Monitoring paused")
      : snapshot
        ? `${snapshot.hostname || props.environmentLabel || gt("This computer")} · ${formatPlatformLabel(snapshot.platform)} · ${gt("Up {uptime}", { uptime: formatHostUptime(snapshot.uptimeSec) })}`
        : gt("Connecting to computer…");

  const activeTempC = hasGpuTemp
    ? (snapshot?.gpu?.temperatureC ?? history[history.length - 1]?.gpuTempC ?? null)
    : (snapshot?.cpu.temperatureC ?? history[history.length - 1]?.cpuTempC ?? null);
  const activeTempSeverity = resolveTemperatureSeverity(activeTempC, hasGpuTemp ? "gpu" : "cpu");

  const cpuShortName = snapshot ? shortenCpuModel(snapshot.cpu.model) : "";
  const cpuSubtitle = snapshot
    ? cpuShortName
      ? gt("{threads} threads · {model}", {
          threads: snapshot.cpu.logicalCores,
          model: cpuShortName,
        })
      : gt("{threads} threads", { threads: snapshot.cpu.logicalCores })
    : "";

  const refreshTrailing = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Refresh performance data")}
      disabled={!isConnected || manualRefreshing}
      onPress={() => {
        void Haptics.selectionAsync();
        void handleManualRefresh();
      }}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: rainyTokens.surfaceCard,
        alignItems: "center",
        justifyContent: "center",
        opacity: !isConnected || manualRefreshing ? 0.45 : pressed ? 0.72 : 1,
      })}
    >
      <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
        <Path
          d="M13.2 8a5.2 5.2 0 1 1-1.4-3.5M13.2 2.8v2.5h-2.5"
          stroke={rainyTokens.t1}
          strokeWidth={1.55}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </Pressable>
  );

  const environments = props.environments ?? [];
  const showHostSwitcher = environments.length > 1 && props.onSelectEnvironment !== undefined;

  return (
    <View collapsable={false} style={{ flex: 1, backgroundColor: rainyTokens.bgCanvas }}>
      <WorkspacePageBar
        onBack={props.onBack}
        title={gt("System metrics")}
        trailing={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={paused ? gt("Resume") : gt("Pause")}
              disabled={!isConnected && !paused}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                handleTogglePause();
              }}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: rainyTokens.surfaceCard,
                alignItems: "center",
                justifyContent: "center",
                opacity: !isConnected && !paused ? 0.45 : pressed ? 0.72 : 1,
              })}
            >
              <Svg width={16} height={16} viewBox="0 0 16 16">
                <Path
                  d={paused ? "M5 3v10l8-5z" : "M4 3h2.5v10H4zM9.5 3H12v10H9.5z"}
                  fill={rainyTokens.t1}
                />
              </Svg>
            </Pressable>
            {refreshTrailing}
          </View>
        }
      />

      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
            enabled={isConnected}
          />
        }
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: bottomPadding,
          gap: 13,
        }}
      >
        <View style={{ gap: 7 }}>
          {showHostSwitcher ? (
            environments.length <= 3 ? (
              <View
                accessibilityRole="tablist"
                style={{
                  flexDirection: "row",
                  gap: 4,
                  padding: 4,
                  borderRadius: 14,
                  backgroundColor: rainyTokens.surfaceSubtle,
                }}
              >
                {environments.map((env) => {
                  const selected = env.environmentId === props.selectedEnvironmentId;
                  return (
                    <Pressable
                      key={env.environmentId}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      hitSlop={{ top: 4, bottom: 4 }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSelectEnvironment?.(env.environmentId);
                      }}
                      style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 40,
                        paddingVertical: 7,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                        paddingHorizontal: 8,
                        opacity: pressed ? 0.78 : 1,
                        ...(selected ? activePillStyle : {}),
                      })}
                    >
                      <AppText
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                        style={{
                          fontSize: 14,
                          fontWeight: selected ? "500" : "400",
                          color: selected ? rainyTokens.t1 : rainyTokens.t2,
                        }}
                      >
                        {env.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  flexDirection: "row",
                  gap: 4,
                  padding: 4,
                  borderRadius: 14,
                  backgroundColor: rainyTokens.surfaceSubtle,
                }}
              >
                {environments.map((env) => {
                  const selected = env.environmentId === props.selectedEnvironmentId;
                  return (
                    <Pressable
                      key={env.environmentId}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      hitSlop={{ top: 4, bottom: 4 }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSelectEnvironment?.(env.environmentId);
                      }}
                      style={({ pressed }) => ({
                        minHeight: 40,
                        paddingVertical: 7,
                        paddingHorizontal: 14,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.78 : 1,
                        ...(selected ? activePillStyle : {}),
                      })}
                    >
                      <AppText
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                        style={{
                          fontSize: 14,
                          fontWeight: selected ? "500" : "400",
                          color: selected ? rainyTokens.t1 : rainyTokens.t2,
                        }}
                      >
                        {env.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )
          ) : null}

          <AppText
            numberOfLines={1}
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { paddingHorizontal: 2, fontSize: 12.5, color: rainyTokens.t3 },
            ]}
          >
            {hostSummaryLine}
          </AppText>
        </View>

        {!isConnected ? (
          <View
            style={{
              backgroundColor: rainyTokens.surfaceCard,
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 32,
              alignItems: "center",
              gap: 8,
            }}
          >
            <SymbolView name="wifi.slash" size={24} tintColor={rainyTokens.t3} />
            <AppText style={{ fontSize: 15, fontWeight: "500", color: rainyTokens.t1 }}>
              {gt("No computer connected")}
            </AppText>
            <AppText
              style={{
                textAlign: "center",
                fontSize: 13,
                lineHeight: 19,
                color: rainyTokens.t3,
              }}
            >
              {gt("Connect a computer to view real-time memory, CPU, GPU, and network metrics.")}
            </AppText>
          </View>
        ) : (
          <>
            {errorMessage ? (
              <Notice message={errorMessage} tone="danger" icon="exclamationmark.triangle" />
            ) : null}

            {initialLoading ? (
              <View
                style={{
                  backgroundColor: rainyTokens.surfaceCard,
                  borderRadius: 18,
                  paddingVertical: 36,
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <AppActivityIndicator color={rainyTokens.t2} />
                <AppText style={{ fontSize: 13, color: rainyTokens.t3 }}>
                  {gt("Collecting metrics…")}
                </AppText>
              </View>
            ) : snapshot ? (
              <>
                <View
                  style={{
                    backgroundColor: rainyTokens.surfaceCard,
                    borderRadius: 18,
                    overflow: "hidden",
                  }}
                >
                  <View style={{ flexDirection: "row" }}>
                    <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 13, gap: 6 }}>
                      <AppText style={{ fontSize: 12.5, color: rainyTokens.t2 }}>
                        {gt("Memory")}
                      </AppText>
                      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                        <AppText
                          numberOfLines={1}
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 22,
                              lineHeight: 26,
                              fontWeight: "500",
                              letterSpacing: -0.4,
                              color: rainyTokens.t1,
                            },
                          ]}
                        >
                          {formatPercentNumber(snapshot.memory.usagePercent)}
                        </AppText>
                        <AppText
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            { fontSize: 13, color: rainyTokens.t3, marginLeft: 2 },
                          ]}
                        >
                          %
                        </AppText>
                      </View>
                      <View
                        style={{
                          width: "100%",
                          height: 5,
                          borderRadius: 9999,
                          backgroundColor: colors.trackBg,
                          overflow: "hidden",
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.max(0, Math.min(100, snapshot.memory.usagePercent))}%`,
                            height: "100%",
                            borderRadius: 9999,
                            backgroundColor: colors.mem,
                          }}
                        />
                      </View>
                      <AppText
                        numberOfLines={1}
                        style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                      >
                        {`${formatMetricBytes(snapshot.memory.usedBytes)} / ${formatMetricBytes(snapshot.memory.totalBytes)}`}
                      </AppText>
                    </View>

                    <View
                      style={{
                        flex: 1,
                        paddingHorizontal: 14,
                        paddingVertical: 13,
                        gap: 6,
                        borderLeftWidth: StyleSheet.hairlineWidth,
                        borderLeftColor: rainyTokens.hairline,
                      }}
                    >
                      <AppText style={{ fontSize: 12.5, color: rainyTokens.t2 }}>
                        {gt("CPU")}
                      </AppText>
                      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                        <AppText
                          numberOfLines={1}
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 22,
                              lineHeight: 26,
                              fontWeight: "500",
                              letterSpacing: -0.4,
                              color: rainyTokens.t1,
                            },
                          ]}
                        >
                          {formatPercentNumber(snapshot.cpu.usagePercent)}
                        </AppText>
                        <AppText
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            { fontSize: 13, color: rainyTokens.t3, marginLeft: 2 },
                          ]}
                        >
                          %
                        </AppText>
                      </View>
                      <View
                        style={{
                          width: "100%",
                          height: 5,
                          borderRadius: 9999,
                          backgroundColor: colors.trackBg,
                          overflow: "hidden",
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.max(0, Math.min(100, snapshot.cpu.usagePercent))}%`,
                            height: "100%",
                            borderRadius: 9999,
                            backgroundColor: colors.cpu,
                          }}
                        />
                      </View>
                      <AppText
                        numberOfLines={1}
                        style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                      >
                        {cpuSubtitle}
                      </AppText>
                    </View>
                  </View>

                  <View
                    style={{
                      flexDirection: "row",
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: rainyTokens.hairline,
                    }}
                  >
                    <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 13, gap: 6 }}>
                      <AppText style={{ fontSize: 12.5, color: rainyTokens.t2 }}>
                        {gt("GPU")}
                      </AppText>
                      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                        <AppText
                          numberOfLines={1}
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 22,
                              lineHeight: 26,
                              fontWeight: "500",
                              letterSpacing: -0.4,
                              color: rainyTokens.t1,
                            },
                          ]}
                        >
                          {snapshot.gpu
                            ? formatPercentNumber(snapshot.gpu.utilizationPercent)
                            : "–"}
                        </AppText>
                        {snapshot.gpu ? (
                          <AppText
                            style={[
                              GLIMMER_TABULAR_NUM_STYLE,
                              { fontSize: 13, color: rainyTokens.t3, marginLeft: 2 },
                            ]}
                          >
                            %
                          </AppText>
                        ) : null}
                      </View>
                      <View
                        style={{
                          width: "100%",
                          height: 5,
                          borderRadius: 9999,
                          backgroundColor: colors.trackBg,
                          overflow: "hidden",
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.max(0, Math.min(100, snapshot.gpu?.utilizationPercent ?? 0))}%`,
                            height: "100%",
                            borderRadius: 9999,
                            backgroundColor: colors.gpu,
                          }}
                        />
                      </View>
                      <AppText
                        numberOfLines={1}
                        style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                      >
                        {snapshot.gpu
                          ? gt("VRAM {used} / {total}", {
                              used: formatMetricBytes(snapshot.gpu.memoryUsedBytes),
                              total: formatMetricBytes(snapshot.gpu.memoryTotalBytes),
                            })
                          : gt("No discrete GPU")}
                      </AppText>
                    </View>

                    <View
                      style={{
                        flex: 1,
                        paddingHorizontal: 14,
                        paddingVertical: 13,
                        gap: 6,
                        borderLeftWidth: StyleSheet.hairlineWidth,
                        borderLeftColor: rainyTokens.hairline,
                      }}
                    >
                      <AppText style={{ fontSize: 12.5, color: rainyTokens.t2 }}>
                        {gt("Live network")}
                      </AppText>
                      <View style={{ gap: 3 }}>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                          }}
                        >
                          <AppText style={{ fontSize: 13, color: rainyTokens.t3 }}>
                            {gt("Down")}
                          </AppText>
                          <AppText
                            numberOfLines={1}
                            style={[
                              GLIMMER_TABULAR_NUM_STYLE,
                              { fontSize: 13, fontWeight: "500", color: rainyTokens.t1 },
                            ]}
                          >
                            {formatNetworkSpeed(snapshot.network.rxBytesPerSec)}
                          </AppText>
                        </View>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                          }}
                        >
                          <AppText style={{ fontSize: 13, color: rainyTokens.t3 }}>
                            {gt("Up")}
                          </AppText>
                          <AppText
                            numberOfLines={1}
                            style={[
                              GLIMMER_TABULAR_NUM_STYLE,
                              { fontSize: 13, fontWeight: "500", color: rainyTokens.t1 },
                            ]}
                          >
                            {formatNetworkSpeed(snapshot.network.txBytesPerSec)}
                          </AppText>
                        </View>
                      </View>
                      <AppText
                        numberOfLines={1}
                        style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                      >
                        {gt("Peak {speed}", { speed: formatNetworkSpeed(peakNetSpeed) })}
                      </AppText>
                    </View>
                  </View>
                </View>

                <MetricsCoreLoadCard
                  ramValues={ramValues}
                  cpuValues={cpuValues}
                  gpuValues={gpuValues}
                  hasGpuHistory={hasGpuHistory}
                  tokens={rainyTokens}
                  colors={colors}
                />

                <MetricsNetworkChartSection
                  rxValues={rxValues}
                  txValues={txValues}
                  maxScale={netScaleMax}
                  tokens={rainyTokens}
                  colors={colors}
                />

                {hasTemperatureData && activeTempC !== null ? (
                  <View
                    style={{
                      paddingTop: 10,
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: rainyTokens.hairline,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <AppText style={{ fontSize: 13, color: rainyTokens.t2 }}>
                      {hasGpuTemp
                        ? gt("GPU temperature (0–100°C)")
                        : gt("CPU temperature (0–100°C)")}
                    </AppText>
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 13,
                          fontWeight: "500",
                          color:
                            activeTempSeverity === "critical"
                              ? rainyTokens.paceOverText
                              : rainyTokens.t1,
                        },
                      ]}
                    >
                      {gt("Now {temp}°C · {status}", {
                        temp: Math.round(activeTempC),
                        status: temperatureStatusWord(activeTempSeverity, gt),
                      })}
                    </AppText>
                  </View>
                ) : null}

                <View style={{ marginTop: 8 }}>
                  <HeavyLoadQueueSettingsCard
                    environmentId={props.selectedEnvironmentId ?? null}
                    connection={connection}
                  />
                </View>

                <View
                  style={{
                    marginTop: 6,
                    paddingTop: 12,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: rainyTokens.hairline,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 4,
                    }}
                  >
                    <AppText style={{ fontSize: 13, fontWeight: "500", color: rainyTokens.t2 }}>
                      {gt("Local disks")}
                    </AppText>
                    <AppText
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                    >
                      {gt("{count, plural, one {{count} volume} other {{count} volumes}}", {
                        count: snapshot.disks.length,
                      })}
                    </AppText>
                  </View>
                  {snapshot.disks.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {gt("No local disk partitions detected")}
                    </AppText>
                  ) : (
                    snapshot.disks.map((disk, index) => (
                      <DiskItemRow
                        key={disk.mount}
                        disk={disk}
                        colors={colors}
                        tokens={rainyTokens}
                        isFirst={index === 0}
                      />
                    ))
                  )}
                </View>

                <View
                  style={{
                    marginTop: 6,
                    paddingTop: 12,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: rainyTokens.hairline,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 4,
                    }}
                  >
                    <AppText style={{ fontSize: 13, fontWeight: "500", color: rainyTokens.t2 }}>
                      {gt("Top 8 processes")}
                    </AppText>
                    <AppText
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                    >
                      {gt("Glimmer {size}", {
                        size: formatMetricBytes(snapshot.memory.glimmerBytes),
                      })}
                    </AppText>
                  </View>
                  {snapshot.topProcesses.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {gt("No process data yet")}
                    </AppText>
                  ) : (
                    snapshot.topProcesses.map((proc, index) => (
                      <ProcessItemRow
                        key={`${proc.pid}-${proc.name}`}
                        proc={proc}
                        isLast={index === snapshot.topProcesses.length - 1}
                        accentColor={colors.cpu}
                        tokens={rainyTokens}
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
