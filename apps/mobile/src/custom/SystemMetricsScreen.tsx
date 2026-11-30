import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Line, Path } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppBar } from "../components/ui/AppBar";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import { cn } from "../lib/cn";
import {
  getGlimmerDepthCardStyle,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { HeavyLoadQueueSettingsCard } from "./HeavyLoadQueueSettingsCard";
import type { CustomServerConnection } from "./customHttp";
import {
  MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS,
  buildSparklinePaths,
  createMobileSystemMetricsPoller,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatSampleClockTime,
  formatTemperature,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
  type MobileSystemMetricsPoller,
  type SystemDiskMetrics,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type SystemProcessMetrics,
  type TemperatureSeverity,
} from "./systemMetrics";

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

interface SurfacePalette {
  readonly tokens: GlimmerDepthTokens | null;
  readonly activeCardStyle: ViewStyle | undefined;
  readonly groupCardStyle: ViewStyle | undefined;
  readonly subtleStyle: ViewStyle | undefined;
  readonly pillStyle: ViewStyle | undefined;
}

interface ChartColors {
  readonly grid: string;
  readonly cpu: string;
  readonly cpuFill: string;
  readonly mem: string;
  readonly memFill: string;
  readonly gpu: string;
  readonly gpuFill: string;
  readonly netRx: string;
  readonly netRxFill: string;
  readonly netTx: string;
  readonly netTxFill: string;
  readonly warn: string;
  readonly crit: string;
  readonly trackBg: string;
}

interface MetricsSyncState {
  readonly connectionKey: string;
  readonly payload: SystemMetricsPayload | null;
  readonly error: string | null;
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 112;
const CHART_PADDING = 6;

function resolveTemperatureColor(severity: TemperatureSeverity, colors: ChartColors): string {
  if (severity === "critical") return colors.crit;
  if (severity === "warning") return colors.warn;
  return colors.netRx;
}

function ThermometerSvgIcon({
  color,
  size = 14,
}: {
  readonly color: string;
  readonly size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function resolveSurfacePalette(
  isRainyWindow: boolean,
  appearance: MobileThemeAppearance,
): SurfacePalette {
  if (!isRainyWindow) {
    return {
      tokens: null,
      activeCardStyle: undefined,
      groupCardStyle: undefined,
      subtleStyle: undefined,
      pillStyle: undefined,
    };
  }
  const tokens = getGlimmerDepthTokens(appearance);
  const isDark = appearance === "dark";
  return {
    tokens,
    activeCardStyle: getGlimmerDepthCardStyle(appearance, "active", 18),
    groupCardStyle: getGlimmerDepthCardStyle(appearance, "group", 18),
    subtleStyle: {
      backgroundColor: isDark ? "rgba(255, 255, 255, 0.045)" : "rgba(15, 23, 42, 0.038)",
    },
    pillStyle: {
      backgroundColor: tokens.iconButtonBg,
    },
  };
}

function resolveChartColors(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
): ChartColors {
  if (appearance === "dark") {
    return {
      grid: "rgba(148, 163, 184, 0.22)",
      cpu: "#60A5FA",
      cpuFill: "rgba(96, 165, 250, 0.18)",
      mem: "#A78BFA",
      memFill: "rgba(167, 139, 250, 0.14)",
      gpu: "#FBBF24",
      gpuFill: "rgba(251, 191, 36, 0.14)",
      netRx: "#34D399",
      netRxFill: "rgba(52, 211, 153, 0.18)",
      netTx: "#38BDF8",
      netTxFill: "rgba(56, 189, 248, 0.14)",
      warn: "#F59E0B",
      crit: "#F87171",
      trackBg: isRainyWindow ? "rgba(255, 255, 255, 0.085)" : "rgba(148, 163, 184, 0.18)",
    };
  }
  return {
    grid: "rgba(100, 116, 139, 0.2)",
    cpu: "#2563EB",
    cpuFill: "rgba(37, 99, 235, 0.15)",
    mem: "#7C3AED",
    memFill: "rgba(124, 58, 237, 0.12)",
    gpu: "#D97706",
    gpuFill: "rgba(217, 119, 6, 0.12)",
    netRx: "#059669",
    netRxFill: "rgba(5, 150, 105, 0.15)",
    netTx: "#0284C7",
    netTxFill: "rgba(2, 132, 199, 0.12)",
    warn: "#D97706",
    crit: "#DC2626",
    trackBg: isRainyWindow ? "rgba(15, 23, 42, 0.08)" : "rgba(100, 116, 139, 0.16)",
  };
}

function ProgressBar({
  percent,
  color,
  trackBg,
}: {
  readonly percent: number;
  readonly color: string;
  readonly trackBg: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <View
      className="h-1.5 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: trackBg }}
    >
      <View
        className="h-full rounded-full"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </View>
  );
}

function ComputeTrendCard({
  history,
  hasGpu,
  colors,
  isRainyWindow,
  cardStyle,
  subtleStyle,
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly hasGpu: boolean;
  readonly colors: ChartColors;
  readonly isRainyWindow: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleStyle: ViewStyle | undefined;
}) {
  const cpuSeries = buildSparklinePaths({
    values: history.map((point) => point.cpuPercent),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: 100,
  });
  const memSeries = buildSparklinePaths({
    values: history.map((point) => point.memoryPercent),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: 100,
  });
  const gpuSeries = hasGpu
    ? buildSparklinePaths({
        values: history.map((point) => point.gpuPercent),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: 100,
      })
    : null;
  const latest = history[history.length - 1];

  return (
    <View
      className={cn(
        "gap-3 p-4",
        !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={isRainyWindow ? cardStyle : { borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <SymbolView name="chart.bar.xaxis" size={14} tintColorClassName="accent-primary" />
          <AppText textRole="caption" className="font-t3-semibold text-foreground">
            60 秒核心负载趋势
          </AppText>
        </View>
        <View className="flex-row flex-wrap items-center gap-2.5">
          <View className="flex-row items-center gap-1">
            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.cpu }} />
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              CPU {latest ? formatPercent(latest.cpuPercent) : "--"}
            </AppText>
          </View>
          <View className="flex-row items-center gap-1">
            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.mem }} />
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              内存 {latest ? formatPercent(latest.memoryPercent) : "--"}
            </AppText>
          </View>
          {hasGpu ? (
            <View className="flex-row items-center gap-1">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.gpu }} />
              <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                GPU {latest && latest.gpuPercent !== null ? formatPercent(latest.gpuPercent) : "--"}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>

      {history.length === 0 ? (
        <View
          className={cn(
            "h-28 items-center justify-center rounded-xl",
            !isRainyWindow && "bg-subtle",
          )}
          style={subtleStyle}
        >
          <AppText textRole="micro" className="text-foreground-muted">
            正在收集实时曲线...
          </AppText>
        </View>
      ) : (
        <View className="h-28 w-full overflow-hidden rounded-xl">
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
          >
            <Line
              x1={CHART_PADDING}
              y1={CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_PADDING}
              stroke={colors.grid}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT / 2}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT / 2}
              stroke={colors.grid}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              stroke={colors.grid}
              strokeWidth={1}
            />
            {memSeries.areaPath ? <Path d={memSeries.areaPath} fill={colors.memFill} /> : null}
            {cpuSeries.areaPath ? <Path d={cpuSeries.areaPath} fill={colors.cpuFill} /> : null}
            {gpuSeries?.areaPath ? <Path d={gpuSeries.areaPath} fill={colors.gpuFill} /> : null}
            {memSeries.linePath ? (
              <Path
                d={memSeries.linePath}
                fill="none"
                stroke={colors.mem}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {gpuSeries?.linePath ? (
              <Path
                d={gpuSeries.linePath}
                fill="none"
                stroke={colors.gpu}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {cpuSeries.linePath ? (
              <Path
                d={cpuSeries.linePath}
                fill="none"
                stroke={colors.cpu}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>
        </View>
      )}
    </View>
  );
}

function NetworkTrendCard({
  history,
  colors,
  isRainyWindow,
  cardStyle,
  subtleStyle,
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly colors: ChartColors;
  readonly isRainyWindow: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleStyle: ViewStyle | undefined;
}) {
  let maxSpeed = 1024;
  for (const point of history) {
    if (point.rxBytesPerSec > maxSpeed) maxSpeed = point.rxBytesPerSec;
    if (point.txBytesPerSec > maxSpeed) maxSpeed = point.txBytesPerSec;
  }
  const scaleMax = Math.ceil(maxSpeed * 1.15);

  const rxSeries = buildSparklinePaths({
    values: history.map((point) => point.rxBytesPerSec),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: scaleMax,
  });
  const txSeries = buildSparklinePaths({
    values: history.map((point) => point.txBytesPerSec),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: scaleMax,
  });

  return (
    <View
      className={cn(
        "gap-3 p-4",
        !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={isRainyWindow ? cardStyle : { borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <SymbolView name="wifi" size={14} tintColorClassName="accent-primary" />
          <AppText textRole="caption" className="font-t3-semibold text-foreground">
            60 秒网络吞吐
          </AppText>
        </View>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          峰值 {formatNetworkSpeed(scaleMax)}
        </AppText>
      </View>

      {history.length === 0 ? (
        <View
          className={cn(
            "h-24 items-center justify-center rounded-xl",
            !isRainyWindow && "bg-subtle",
          )}
          style={subtleStyle}
        >
          <AppText textRole="micro" className="text-foreground-muted">
            正在收集实时曲线...
          </AppText>
        </View>
      ) : (
        <View className="h-24 w-full overflow-hidden rounded-xl">
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
          >
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT / 2}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT / 2}
              stroke={colors.grid}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              stroke={colors.grid}
              strokeWidth={1}
            />
            {rxSeries.areaPath ? <Path d={rxSeries.areaPath} fill={colors.netRxFill} /> : null}
            {txSeries.areaPath ? <Path d={txSeries.areaPath} fill={colors.netTxFill} /> : null}
            {txSeries.linePath ? (
              <Path
                d={txSeries.linePath}
                fill="none"
                stroke={colors.netTx}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {rxSeries.linePath ? (
              <Path
                d={rxSeries.linePath}
                fill="none"
                stroke={colors.netRx}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>
        </View>
      )}
    </View>
  );
}

function TemperatureTrendCard({
  history,
  hasCpuTemp,
  hasGpuTemp,
  colors,
  isRainyWindow,
  cardStyle,
  subtleStyle,
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly hasCpuTemp: boolean;
  readonly hasGpuTemp: boolean;
  readonly colors: ChartColors;
  readonly isRainyWindow: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleStyle: ViewStyle | undefined;
}) {
  let peakTemp = 100;
  for (const point of history) {
    if (point.cpuTempC !== null && point.cpuTempC > peakTemp) peakTemp = point.cpuTempC;
    if (point.gpuTempC !== null && point.gpuTempC > peakTemp) peakTemp = point.gpuTempC;
  }
  const scaleMax = peakTemp > 100 ? Math.ceil(peakTemp / 10) * 10 : 100;

  const cpuSeries = hasCpuTemp
    ? buildSparklinePaths({
        values: history.map((point) => point.cpuTempC),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: scaleMax,
      })
    : null;
  const gpuSeries = hasGpuTemp
    ? buildSparklinePaths({
        values: history.map((point) => point.gpuTempC),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: scaleMax,
      })
    : null;
  const latest = history[history.length - 1];

  return (
    <View
      className={cn(
        "gap-3 p-4",
        !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={isRainyWindow ? cardStyle : { borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <ThermometerSvgIcon color={colors.warn} size={14} />
          <AppText textRole="caption" className="font-t3-semibold text-foreground">
            60 秒温度趋势
          </AppText>
        </View>
        <View className="flex-row flex-wrap items-center gap-2.5">
          {hasCpuTemp ? (
            <View className="flex-row items-center gap-1">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.cpu }} />
              <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                CPU {formatTemperature(latest?.cpuTempC ?? null)}
              </AppText>
            </View>
          ) : null}
          {hasGpuTemp ? (
            <View className="flex-row items-center gap-1">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.gpu }} />
              <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                GPU {formatTemperature(latest?.gpuTempC ?? null)}
              </AppText>
            </View>
          ) : null}
          <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
            0–{scaleMax}°C
          </AppText>
        </View>
      </View>

      {history.length === 0 ? (
        <View
          className={cn(
            "h-24 items-center justify-center rounded-xl",
            !isRainyWindow && "bg-subtle",
          )}
          style={subtleStyle}
        >
          <AppText textRole="micro" className="text-foreground-muted">
            正在收集实时曲线...
          </AppText>
        </View>
      ) : (
        <View className="h-24 w-full overflow-hidden rounded-xl">
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
          >
            <Line
              x1={CHART_PADDING}
              y1={CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_PADDING}
              stroke={colors.grid}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT / 2}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT / 2}
              stroke={colors.grid}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <Line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              stroke={colors.grid}
              strokeWidth={1}
            />
            {gpuSeries?.areaPath ? <Path d={gpuSeries.areaPath} fill={colors.gpuFill} /> : null}
            {cpuSeries?.areaPath ? <Path d={cpuSeries.areaPath} fill={colors.cpuFill} /> : null}
            {gpuSeries?.linePath ? (
              <Path
                d={gpuSeries.linePath}
                fill="none"
                stroke={colors.gpu}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {cpuSeries?.linePath ? (
              <Path
                d={cpuSeries.linePath}
                fill="none"
                stroke={colors.cpu}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>
        </View>
      )}
    </View>
  );
}

function DiskItemRow({
  disk,
  colors,
  isRainyWindow,
  subtleStyle,
}: {
  readonly disk: SystemDiskMetrics;
  readonly colors: ChartColors;
  readonly isRainyWindow: boolean;
  readonly subtleStyle: ViewStyle | undefined;
}) {
  const severity = resolveDiskSeverity(disk.usagePercent);
  const barColor =
    severity === "critical" ? colors.crit : severity === "warning" ? colors.warn : colors.cpu;

  return (
    <View
      className={cn(
        "gap-2 rounded-2xl px-3.5 py-2.5",
        !isRainyWindow && "rounded-xl border border-border-subtle bg-subtle",
      )}
      style={isRainyWindow ? subtleStyle : { borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <AppText textRole="footnote" className="font-t3-semibold text-foreground">
            {disk.mount}
          </AppText>
          {disk.label ? (
            <AppText textRole="micro" numberOfLines={1} className="flex-1 text-foreground-muted">
              {disk.label}
            </AppText>
          ) : null}
        </View>
        <AppText
          textRole="micro"
          className="font-t3-semibold tabular-nums"
          style={{ color: barColor }}
        >
          {formatPercent(disk.usagePercent)}
        </AppText>
      </View>
      <ProgressBar percent={disk.usagePercent} color={barColor} trackBg={colors.trackBg} />
      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          可用 {formatMetricBytes(disk.freeBytes)}
        </AppText>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
        </AppText>
      </View>
    </View>
  );
}

function ProcessItemRow({
  proc,
  isLast,
  accentColor,
  tokens,
}: {
  readonly proc: SystemProcessMetrics;
  readonly isLast: boolean;
  readonly accentColor: string;
  readonly tokens: GlimmerDepthTokens | null;
}) {
  return (
    <View
      className={cn(
        "flex-row items-center justify-between gap-2 py-2.5",
        !isLast && !tokens && "border-b border-border-subtle",
      )}
      style={
        !isLast
          ? {
              borderBottomWidth: StyleSheet.hairlineWidth,
              ...(tokens ? { borderBottomColor: tokens.insetDividerColor } : {}),
            }
          : undefined
      }
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className="shrink font-t3-medium text-foreground"
          >
            {proc.name}
          </AppText>
          {proc.isGlimmer ? (
            <View
              className="rounded-full px-2 py-0.5"
              style={{ backgroundColor: tokens ? tokens.statusAccentBg : `${accentColor}22` }}
            >
              <AppText
                textRole="micro"
                className="font-t3-semibold"
                style={{ color: tokens ? tokens.statusAccentColor : accentColor }}
              >
                微光
              </AppText>
            </View>
          ) : null}
        </View>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          PID {proc.pid}
        </AppText>
      </View>
      <View className="items-end gap-0.5">
        <AppText textRole="footnote" className="font-t3-semibold tabular-nums text-foreground">
          {formatMetricBytes(proc.memoryBytes)}
        </AppText>
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          CPU {formatPercent(proc.cpuPercent)}
        </AppText>
      </View>
    </View>
  );
}

export function SystemMetricsScreen(props: SystemMetricsScreenProps) {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const isRainyWindow = props.isRainyWindow === true;
  const surface = resolveSurfacePalette(isRainyWindow, props.appearance);
  const colors = resolveChartColors(props.appearance, isRainyWindow);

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

  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={props.appearance} /> : null}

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
        className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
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
          paddingBottom: Math.max(insets.bottom + 28, 36),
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
            className={cn(
              "items-center gap-2.5 px-5 py-8",
              !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
            )}
            style={
              isRainyWindow ? surface.groupCardStyle : { borderWidth: StyleSheet.hairlineWidth }
            }
          >
            <View
              className={cn(
                "h-12 w-12 items-center justify-center rounded-2xl",
                !isRainyWindow && "bg-subtle",
              )}
              style={surface.subtleStyle}
            >
              <SymbolView name="wifi.slash" size={24} tintColorClassName="accent-icon-muted" />
            </View>
            <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
              未连接到微光主机
            </AppText>
            <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
              请先连接电脑端微光服务，连接后即可按需查看实时 CPU、内存、显卡、磁盘与进程负载。
            </AppText>
          </View>
        ) : (
          <>
            {/* Status & Quick Controls Row */}
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <View
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: paused
                      ? colors.warn
                      : errorMessage
                        ? colors.crit
                        : colors.netRx,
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
              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={paused ? "继续监控" : "暂停监控"}
                  onPress={handleTogglePause}
                  className={cn(
                    "flex-row items-center gap-1 rounded-full px-3 py-1 active:opacity-70",
                    !isRainyWindow && "border border-border-subtle bg-card",
                  )}
                  style={
                    isRainyWindow ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }
                  }
                >
                  <SymbolView
                    name={paused ? "play" : "pause"}
                    size={11}
                    tintColorClassName="accent-primary"
                  />
                  <AppText textRole="micro" className="font-t3-medium text-foreground">
                    {paused ? "继续" : "暂停"}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="手动刷新"
                  disabled={manualRefreshing}
                  onPress={() => void handleManualRefresh()}
                  className={cn(
                    "flex-row items-center gap-1 rounded-full px-3 py-1 active:opacity-70",
                    !isRainyWindow && "border border-border-subtle bg-card",
                    manualRefreshing && "opacity-55",
                  )}
                  style={
                    isRainyWindow ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }
                  }
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={11}
                    tintColorClassName="accent-icon-muted"
                  />
                  <AppText textRole="micro" className="font-t3-medium text-foreground">
                    刷新
                  </AppText>
                </Pressable>
              </View>
            </View>

            {errorMessage ? (
              <Notice message={errorMessage} tone="danger" icon="exclamationmark.triangle" />
            ) : null}

            {initialLoading ? (
              <View
                className={cn(
                  "items-center gap-3 px-5 py-10",
                  !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                )}
                style={
                  isRainyWindow ? surface.groupCardStyle : { borderWidth: StyleSheet.hairlineWidth }
                }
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
                    className={cn(
                      "flex-1 justify-between gap-2 p-3.5",
                      !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                    )}
                    style={
                      isRainyWindow
                        ? surface.activeCardStyle
                        : { borderWidth: StyleSheet.hairlineWidth }
                    }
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
                    className={cn(
                      "flex-1 justify-between gap-2 p-3.5",
                      !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                    )}
                    style={
                      isRainyWindow
                        ? surface.activeCardStyle
                        : { borderWidth: StyleSheet.hairlineWidth }
                    }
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
                    className={cn(
                      "flex-1 justify-between gap-2 p-3.5",
                      !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                    )}
                    style={
                      isRainyWindow
                        ? surface.activeCardStyle
                        : { borderWidth: StyleSheet.hairlineWidth }
                    }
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
                    className={cn(
                      "flex-1 justify-between gap-2 p-3.5",
                      !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                    )}
                    style={
                      isRainyWindow
                        ? surface.activeCardStyle
                        : { borderWidth: StyleSheet.hairlineWidth }
                    }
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
                <HeavyLoadQueueSettingsCard connection={connection} />

                <ComputeTrendCard
                  history={history}
                  hasGpu={hasGpuHistory}
                  colors={colors}
                  isRainyWindow={isRainyWindow}
                  cardStyle={surface.groupCardStyle}
                  subtleStyle={surface.subtleStyle}
                />
                <NetworkTrendCard
                  history={history}
                  colors={colors}
                  isRainyWindow={isRainyWindow}
                  cardStyle={surface.groupCardStyle}
                  subtleStyle={surface.subtleStyle}
                />
                {hasTemperatureData ? (
                  <TemperatureTrendCard
                    history={history}
                    hasCpuTemp={hasCpuTemp}
                    hasGpuTemp={hasGpuTemp}
                    colors={colors}
                    isRainyWindow={isRainyWindow}
                    cardStyle={surface.groupCardStyle}
                    subtleStyle={surface.subtleStyle}
                  />
                ) : null}

                {/* Local Disks */}
                <View
                  className={cn(
                    "gap-2.5 p-4",
                    !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                  )}
                  style={
                    isRainyWindow
                      ? surface.groupCardStyle
                      : { borderWidth: StyleSheet.hairlineWidth }
                  }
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
                        <DiskItemRow
                          key={disk.mount}
                          disk={disk}
                          colors={colors}
                          isRainyWindow={isRainyWindow}
                          subtleStyle={surface.subtleStyle}
                        />
                      ))}
                    </View>
                  )}
                </View>

                {/* Top 8 Processes */}
                <View
                  className={cn(
                    "gap-1 p-4",
                    !isRainyWindow && "rounded-2xl border border-border-subtle bg-card",
                  )}
                  style={
                    isRainyWindow
                      ? surface.groupCardStyle
                      : { borderWidth: StyleSheet.hairlineWidth }
                  }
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
                        tokens={surface.tokens}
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
