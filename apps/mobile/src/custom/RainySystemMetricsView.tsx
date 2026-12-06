import { ScrollView, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppBar } from "../components/ui/AppBar";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { GlimmerHeaderTitle } from "../components/ui/GlimmerHeaderTitle";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { HeavyLoadQueueSettingsCard } from "./HeavyLoadQueueSettingsCard";
import type { CustomServerConnection } from "./customHttp";
import {
  buildSparklinePaths,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatSampleClockTime,
  formatTemperature,
  resolveTemperatureSeverity,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
} from "./systemMetrics";
import type { SystemMetricsScreenProps } from "./SystemMetricsScreen";
import { SYSTEM_METRICS_COPY } from "./systemMetricsCopy";
import type { ChartColors } from "./systemMetricsPresentation";
import { DiskItemRow, ProcessItemRow } from "./SystemMetricsCards";

const RAINY_CHART_WIDTH = 330;
const RAINY_CHART_HEIGHT = 76;
const RAINY_CHART_PADDING = 8;

function formatPercentNumber(value: number): string {
  return formatPercent(value).replace(/%$/, "");
}

function splitMetricBytes(bytes: number): { readonly num: string; readonly unit: string } {
  const formatted = formatMetricBytes(bytes);
  const spaceIndex = formatted.lastIndexOf(" ");
  if (spaceIndex <= 0) return { num: formatted, unit: "" };
  return {
    num: formatted.slice(0, spaceIndex),
    unit: formatted.slice(spaceIndex + 1),
  };
}

function describeCpuLoad(usagePercent: number): string {
  if (usagePercent >= 85) return "负载较高";
  if (usagePercent >= 50) return "负载适中";
  return "负载很轻";
}

function RainyVitalCell({
  label,
  value,
  unit,
  caption,
  secondaryCaption,
  severity = "normal",
  critical = false,
  tokens,
}: {
  readonly label: string;
  readonly value: string;
  readonly unit?: string | undefined;
  readonly caption: string;
  readonly secondaryCaption?: string | undefined;
  readonly severity?: "normal" | "warning" | "critical" | undefined;
  readonly critical?: boolean | undefined;
  readonly tokens: GlimmerDepthTokens;
}) {
  const effectiveSeverity = critical ? "critical" : severity;
  const valueColor =
    effectiveSeverity === "critical"
      ? tokens.bad
      : effectiveSeverity === "warning"
        ? tokens.warn
        : tokens.t1;
  const unitColor =
    effectiveSeverity === "critical"
      ? tokens.bad
      : effectiveSeverity === "warning"
        ? tokens.warn
        : tokens.t2;

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <AppText style={{ fontSize: 13, lineHeight: 18, fontWeight: "400", color: tokens.t2 }}>
        {label}
      </AppText>
      <View
        style={{
          flexDirection: "row",
          alignItems: "baseline",
          marginTop: 1,
        }}
      >
        <AppText
          numberOfLines={1}
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              fontSize: 30,
              lineHeight: 36,
              fontWeight: "600",
              color: valueColor,
            },
          ]}
        >
          {value}
        </AppText>
        {unit ? (
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "500",
                color: unitColor,
                marginLeft: 3,
              },
            ]}
          >
            {unit}
          </AppText>
        ) : null}
      </View>
      <AppText
        numberOfLines={1}
        style={{
          marginTop: 1,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: "400",
          color: tokens.t3,
        }}
      >
        {caption}
      </AppText>
      {secondaryCaption ? (
        <AppText
          numberOfLines={1}
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              marginTop: 1,
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "400",
              color: tokens.t3,
            },
          ]}
        >
          {secondaryCaption}
        </AppText>
      ) : null}
    </View>
  );
}

function RainyTrendChartSection({
  title,
  trailing,
  subTrailing,
  primaryValues,
  secondaryValues,
  primaryColor,
  secondaryColor,
  maxValue,
  tokens,
}: {
  readonly title: string;
  readonly trailing: string;
  readonly subTrailing?: string | undefined;
  readonly primaryValues: ReadonlyArray<number | null>;
  readonly secondaryValues?: ReadonlyArray<number | null> | undefined;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly maxValue: number;
  readonly tokens: GlimmerDepthTokens;
}) {
  const primary = buildSparklinePaths({
    values: primaryValues,
    width: RAINY_CHART_WIDTH,
    height: RAINY_CHART_HEIGHT,
    padding: RAINY_CHART_PADDING,
    maxValue,
  });
  const secondary = secondaryValues
    ? buildSparklinePaths({
        values: secondaryValues,
        width: RAINY_CHART_WIDTH,
        height: RAINY_CHART_HEIGHT,
        padding: RAINY_CHART_PADDING,
        maxValue,
      })
    : null;
  const baselineY = RAINY_CHART_HEIGHT - RAINY_CHART_PADDING;
  const midY = RAINY_CHART_HEIGHT / 2;

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 22,
        paddingTop: 16,
        borderTopWidth: 1,
        borderTopColor: tokens.line,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <AppText
          numberOfLines={1}
          style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: tokens.t2 }}
        >
          {title}
        </AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {subTrailing ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: secondaryColor,
                }}
              />
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 12, lineHeight: 18, color: tokens.t2 },
                ]}
              >
                {subTrailing}
              </AppText>
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: primaryColor,
              }}
            />
            <AppText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 13, lineHeight: 18, fontWeight: "600", color: tokens.t1 },
              ]}
            >
              {trailing}
            </AppText>
          </View>
        </View>
      </View>

      {primaryValues.length === 0 ? (
        <View
          style={{ height: RAINY_CHART_HEIGHT, alignItems: "center", justifyContent: "center" }}
        >
          <AppText style={{ fontSize: 12, color: tokens.t3 }}>
            {SYSTEM_METRICS_COPY.collectingTrend}
          </AppText>
        </View>
      ) : (
        <View style={{ height: RAINY_CHART_HEIGHT, width: "100%", marginTop: 8 }}>
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${RAINY_CHART_WIDTH} ${RAINY_CHART_HEIGHT}`}
            preserveAspectRatio="none"
          >
            <Line
              x1={RAINY_CHART_PADDING}
              y1={baselineY}
              x2={RAINY_CHART_WIDTH - RAINY_CHART_PADDING}
              y2={baselineY}
              stroke={tokens.line}
              strokeWidth={1}
            />
            <Line
              x1={RAINY_CHART_PADDING}
              y1={midY}
              x2={RAINY_CHART_WIDTH - RAINY_CHART_PADDING}
              y2={midY}
              stroke={tokens.line}
              strokeWidth={1}
              strokeDasharray="2 5"
            />
            {primary.areaPath ? (
              <Path d={primary.areaPath} fill={primaryColor} fillOpacity={0.12} />
            ) : null}
            {secondary?.linePath ? (
              <Path
                d={secondary.linePath}
                fill="none"
                stroke={secondaryColor}
                strokeOpacity={0.85}
                strokeWidth={1.4}
                strokeDasharray="3 3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {primary.linePath ? (
              <Path
                d={primary.linePath}
                fill="none"
                stroke={primaryColor}
                strokeOpacity={0.95}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {primary.lastPoint ? (
              <>
                <Circle
                  cx={primary.lastPoint.x}
                  cy={primary.lastPoint.y}
                  r={6}
                  fill={primaryColor}
                  fillOpacity={0.2}
                />
                <Circle
                  cx={primary.lastPoint.x}
                  cy={primary.lastPoint.y}
                  r={3.2}
                  fill={primaryColor}
                />
              </>
            ) : null}
          </Svg>
        </View>
      )}
    </View>
  );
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
  hasCpuTemp,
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
  let maxNetSpeed = 1024;
  for (const point of history) {
    if (point.rxBytesPerSec > maxNetSpeed) maxNetSpeed = point.rxBytesPerSec;
    if (point.txBytesPerSec > maxNetSpeed) maxNetSpeed = point.txBytesPerSec;
  }
  const netScaleMax = Math.ceil(maxNetSpeed * 1.15);

  let peakTemp = 100;
  for (const point of history) {
    if (point.cpuTempC !== null && point.cpuTempC > peakTemp) peakTemp = point.cpuTempC;
    if (point.gpuTempC !== null && point.gpuTempC > peakTemp) peakTemp = point.gpuTempC;
  }
  const tempScaleMax = peakTemp > 100 ? Math.ceil(peakTemp / 10) * 10 : 100;

  const latestHistory = history[history.length - 1];
  const isLiveOnline = isConnected && !paused && !errorMessage;
  const hostDisplayName = snapshot?.hostname || props.environmentLabel || "这台电脑";
  const statusSubtitle = !isConnected
    ? "未连接任何环境"
    : paused
      ? "已暂停采样（服务端零负载）"
      : errorMessage
        ? "读取性能失败，请重试"
        : snapshot
          ? `${hostDisplayName}在线 · ${formatSampleClockTime(snapshot.sampledAt)} 更新`
          : "正在连接主机…";

  const vramSplit = snapshot?.gpu ? splitMetricBytes(snapshot.gpu.memoryUsedBytes) : null;
  const cpuCoresLabel = snapshot
    ? snapshot.cpu.physicalCores
      ? `${snapshot.cpu.physicalCores} 核 ${snapshot.cpu.logicalCores} 线程`
      : `${snapshot.cpu.logicalCores} 线程`
    : "";
  const gpuTempSeverity = resolveTemperatureSeverity(snapshot?.gpu?.temperatureC ?? null, "gpu");
  const cpuTempSeverity = resolveTemperatureSeverity(snapshot?.cpu.temperatureC ?? null, "cpu");

  const rainyHeaderTitleNode =
    props.onBack === undefined ? (
      <GlimmerHeaderTitle title={SYSTEM_METRICS_COPY.screen} appearance={props.appearance} fit />
    ) : undefined;

  return (
    <View collapsable={false} className="flex-1 bg-transparent">
      <RainyWindowBackground appearance={props.appearance} />

      <AppBar
        title={SYSTEM_METRICS_COPY.screen}
        titleContent={rainyHeaderTitleNode}
        iosTitleContent={rainyHeaderTitleNode}
        onBack={props.onBack}
        hideBottomBorder
        actions={
          isConnected
            ? [
                {
                  icon: paused ? "play" : "pause",
                  accessibilityLabel: paused
                    ? SYSTEM_METRICS_COPY.resumeMonitoring
                    : SYSTEM_METRICS_COPY.pauseMonitoring,
                  onPress: handleTogglePause,
                },
              ]
            : undefined
        }
        refresh={
          isConnected
            ? {
                accessibilityLabel: SYSTEM_METRICS_COPY.refreshMetrics,
                disabled: manualRefreshing,
                onPress: () => void handleManualRefresh(),
              }
            : undefined
        }
      />

      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-transparent"
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
            enabled={isConnected}
          />
        }
        contentContainerStyle={{
          paddingTop: 2,
          paddingBottom: bottomPadding,
        }}
      >
        {/* Live Status Subtitle (title and pause/refresh actions sit in top AppBar) */}
        <View style={{ paddingHorizontal: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {isLiveOnline ? (
              <GlimmerLampDot appearance={props.appearance} size="sm" />
            ) : (
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: errorMessage
                    ? rainyTokens.bad
                    : paused
                      ? rainyTokens.warn
                      : rainyTokens.t3,
                }}
              />
            )}
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { flex: 1, fontSize: 14, lineHeight: 20, color: rainyTokens.t2 },
              ]}
            >
              {statusSubtitle}
            </AppText>
          </View>
          {snapshot ? (
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { marginTop: 3, fontSize: 12, lineHeight: 16, color: rainyTokens.t3 },
              ]}
            >
              {formatPlatformLabel(snapshot.platform)}
              {SYSTEM_METRICS_COPY.uptimePrefix} {formatHostUptime(snapshot.uptimeSec)}
            </AppText>
          ) : null}
        </View>

        {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 14,
              gap: 8,
              flexDirection: "row",
              alignItems: "center",
            }}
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
          <View style={{ paddingHorizontal: 16, paddingTop: 40, alignItems: "center", gap: 8 }}>
            <SymbolView name="wifi.slash" size={26} tintColor={rainyTokens.t3} />
            <AppText
              style={{ fontSize: 16, lineHeight: 22, fontWeight: "600", color: rainyTokens.t1 }}
            >
              {SYSTEM_METRICS_COPY.disconnected}
            </AppText>
            <AppText
              style={{
                textAlign: "center",
                fontSize: 13,
                lineHeight: 19,
                color: rainyTokens.t3,
              }}
            >
              {SYSTEM_METRICS_COPY.connectEnvironment}
            </AppText>
          </View>
        ) : (
          <>
            {errorMessage ? (
              <View style={{ paddingHorizontal: 16, marginTop: 14 }}>
                <Notice message={errorMessage} tone="danger" icon="exclamationmark.triangle" />
              </View>
            ) : null}

            {initialLoading ? (
              <View
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 44,
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <AppActivityIndicator color={rainyTokens.lampText} />
                <AppText style={{ fontSize: 13, lineHeight: 18, color: rainyTokens.t3 }}>
                  {SYSTEM_METRICS_COPY.collectingMetrics}
                </AppText>
              </View>
            ) : snapshot ? (
              <>
                {/* 2x2 Frameless Big-Number Vitals Grid */}
                <View style={{ paddingHorizontal: 16, marginTop: 22, gap: 18 }}>
                  <View style={{ flexDirection: "row", gap: 16 }}>
                    <RainyVitalCell
                      label={SYSTEM_METRICS_COPY.cpu}
                      value={formatPercentNumber(snapshot.cpu.usagePercent)}
                      unit="%"
                      caption={
                        snapshot.cpu.temperatureC !== null
                          ? `${describeCpuLoad(snapshot.cpu.usagePercent)} · ${formatTemperature(snapshot.cpu.temperatureC)}`
                          : describeCpuLoad(snapshot.cpu.usagePercent)
                      }
                      secondaryCaption={cpuCoresLabel}
                      severity={
                        snapshot.cpu.usagePercent >= 90 || cpuTempSeverity === "critical"
                          ? "critical"
                          : snapshot.cpu.usagePercent >= 75 || cpuTempSeverity === "warning"
                            ? "warning"
                            : "normal"
                      }
                      tokens={rainyTokens}
                    />
                    <RainyVitalCell
                      label={SYSTEM_METRICS_COPY.memory}
                      value={formatPercentNumber(snapshot.memory.usagePercent)}
                      unit="%"
                      caption={`${formatMetricBytes(snapshot.memory.usedBytes)} / ${formatMetricBytes(snapshot.memory.totalBytes)}`}
                      secondaryCaption={`微光 ${formatMetricBytes(snapshot.memory.glimmerBytes)} · ${snapshot.memory.glimmerProcessCount} 进程`}
                      severity={
                        snapshot.memory.usagePercent >= 90
                          ? "critical"
                          : snapshot.memory.usagePercent >= 80
                            ? "warning"
                            : "normal"
                      }
                      tokens={rainyTokens}
                    />
                  </View>

                  <View style={{ flexDirection: "row", gap: 16 }}>
                    {snapshot.gpu ? (
                      snapshot.gpu.temperatureC !== null ? (
                        <RainyVitalCell
                          label={SYSTEM_METRICS_COPY.gpuTemperature}
                          value={`${Math.round(snapshot.gpu.temperatureC)}`}
                          unit="°C"
                          caption={`${SYSTEM_METRICS_COPY.utilizationPrefix}${formatPercent(snapshot.gpu.utilizationPercent)}`}
                          secondaryCaption={snapshot.gpu.name}
                          severity={gpuTempSeverity}
                          tokens={rainyTokens}
                        />
                      ) : (
                        <RainyVitalCell
                          label={SYSTEM_METRICS_COPY.gpu}
                          value={formatPercentNumber(snapshot.gpu.utilizationPercent)}
                          unit="%"
                          caption={snapshot.gpu.name || SYSTEM_METRICS_COPY.gpuRunning}
                          critical={snapshot.gpu.utilizationPercent >= 90}
                          tokens={rainyTokens}
                        />
                      )
                    ) : (
                      <RainyVitalCell
                        label={SYSTEM_METRICS_COPY.gpuTemperature}
                        value="–"
                        caption={SYSTEM_METRICS_COPY.noDiscreteGpu}
                        secondaryCaption="核显或无 NVIDIA 驱动"
                        tokens={rainyTokens}
                      />
                    )}

                    {snapshot.gpu && vramSplit ? (
                      <RainyVitalCell
                        label={SYSTEM_METRICS_COPY.videoMemory}
                        value={vramSplit.num}
                        unit={vramSplit.unit}
                        caption={`共 ${formatMetricBytes(snapshot.gpu.memoryTotalBytes)}`}
                        secondaryCaption={`已用 ${formatPercent(snapshot.gpu.memoryUsagePercent)}`}
                        severity={
                          snapshot.gpu.memoryUsagePercent >= 92
                            ? "critical"
                            : snapshot.gpu.memoryUsagePercent >= 82
                              ? "warning"
                              : "normal"
                        }
                        tokens={rainyTokens}
                      />
                    ) : (
                      <RainyVitalCell
                        label={SYSTEM_METRICS_COPY.videoMemory}
                        value="–"
                        caption={SYSTEM_METRICS_COPY.noVideoMemory}
                        tokens={rainyTokens}
                      />
                    )}
                  </View>
                </View>

                {/* Distinct-color 60s CPU & Memory Trend Sparkline */}
                <RainyTrendChartSection
                  title={SYSTEM_METRICS_COPY.recentCpu}
                  trailing={
                    latestHistory
                      ? formatPercent(latestHistory.cpuPercent)
                      : formatPercent(snapshot.cpu.usagePercent)
                  }
                  subTrailing={
                    latestHistory
                      ? hasGpuHistory && latestHistory.gpuPercent !== null
                        ? `内存 ${formatPercent(latestHistory.memoryPercent)} · GPU ${formatPercent(latestHistory.gpuPercent)}`
                        : `内存 ${formatPercent(latestHistory.memoryPercent)}`
                      : undefined
                  }
                  primaryValues={history.map((point) => point.cpuPercent)}
                  secondaryValues={history.map((point) => point.memoryPercent)}
                  primaryColor={colors.cpu}
                  secondaryColor={colors.mem}
                  maxValue={100}
                  tokens={rainyTokens}
                />

                {/* Distinct-color 60s Network Rx / Tx Sparkline */}
                <RainyTrendChartSection
                  title={SYSTEM_METRICS_COPY.recentNetwork}
                  trailing={`↓ ${formatNetworkSpeed(snapshot.network.rxBytesPerSec)}`}
                  subTrailing={`↑ ${formatNetworkSpeed(snapshot.network.txBytesPerSec)} · 峰值 ${formatNetworkSpeed(netScaleMax)}`}
                  primaryValues={history.map((point) => point.rxBytesPerSec)}
                  secondaryValues={history.map((point) => point.txBytesPerSec)}
                  primaryColor={colors.netRx}
                  secondaryColor={colors.netTx}
                  maxValue={netScaleMax}
                  tokens={rainyTokens}
                />

                {hasTemperatureData ? (
                  <RainyTrendChartSection
                    title={SYSTEM_METRICS_COPY.recentTemperature}
                    trailing={
                      hasGpuTemp
                        ? `GPU ${formatTemperature(latestHistory?.gpuTempC ?? snapshot.gpu?.temperatureC ?? null)}`
                        : `CPU ${formatTemperature(latestHistory?.cpuTempC ?? snapshot.cpu.temperatureC)}`
                    }
                    subTrailing={
                      hasCpuTemp && hasGpuTemp
                        ? `CPU ${formatTemperature(latestHistory?.cpuTempC ?? snapshot.cpu.temperatureC)}`
                        : `0–${tempScaleMax}°C`
                    }
                    primaryValues={history.map((point) =>
                      hasGpuTemp ? point.gpuTempC : point.cpuTempC,
                    )}
                    secondaryValues={
                      hasCpuTemp && hasGpuTemp ? history.map((point) => point.cpuTempC) : undefined
                    }
                    primaryColor={
                      hasGpuTemp
                        ? gpuTempSeverity === "critical"
                          ? colors.crit
                          : colors.warn
                        : cpuTempSeverity === "critical"
                          ? colors.crit
                          : colors.warn
                    }
                    secondaryColor={colors.cpu}
                    maxValue={tempScaleMax}
                    tokens={rainyTokens}
                  />
                ) : null}

                {/* Heavy-Load Concurrency Control */}
                <View style={{ paddingHorizontal: 16, marginTop: 22 }}>
                  <HeavyLoadQueueSettingsCard
                    environmentId={props.selectedEnvironmentId ?? null}
                    connection={connection}
                  />
                </View>

                {/* Hairline-Separated Local Disks */}
                <View
                  style={{
                    marginHorizontal: 16,
                    marginTop: 22,
                    paddingTop: 16,
                    borderTopWidth: 1,
                    borderTopColor: rainyTokens.line,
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
                    <AppText
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        letterSpacing: 0.2,
                        color: rainyTokens.t2,
                      }}
                    >
                      {SYSTEM_METRICS_COPY.localDisks}
                    </AppText>
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 12, lineHeight: 18, color: rainyTokens.t3 },
                      ]}
                    >
                      {snapshot.disks.length}
                      {SYSTEM_METRICS_COPY.volumeSuffix}
                    </AppText>
                  </View>
                  {snapshot.disks.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {SYSTEM_METRICS_COPY.noDiskPartitions}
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

                {/* Hairline-Separated Top 8 Processes */}
                <View
                  style={{
                    marginHorizontal: 16,
                    marginTop: 20,
                    paddingTop: 16,
                    borderTopWidth: 1,
                    borderTopColor: rainyTokens.line,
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
                    <AppText
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        letterSpacing: 0.2,
                        color: rainyTokens.t2,
                      }}
                    >
                      {SYSTEM_METRICS_COPY.topProcesses}
                    </AppText>
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 12, lineHeight: 18, color: rainyTokens.t3 },
                      ]}
                    >
                      {SYSTEM_METRICS_COPY.glimmerPrefix}
                      {formatMetricBytes(snapshot.memory.glimmerBytes)}
                    </AppText>
                  </View>
                  {snapshot.topProcesses.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {SYSTEM_METRICS_COPY.noProcesses}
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
