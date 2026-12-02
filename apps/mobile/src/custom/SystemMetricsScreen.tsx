import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import { cn } from "../lib/cn";
import {
  GLIMMER_TABULAR_NUM_STYLE,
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

function resolveChartColors(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
): ChartColors {
  if (isRainyWindow) {
    const tokens = getGlimmerDepthTokens(appearance);
    return {
      grid: tokens.line,
      cpu: tokens.accent,
      cpuFill: tokens.statusAccentBg,
      mem: tokens.avatarPalette.violet,
      memFill: tokens.isDark ? "rgba(169, 156, 245, 0.16)" : "rgba(134, 118, 226, 0.12)",
      gpu: tokens.warn,
      gpuFill: tokens.statusWarnBg,
      netRx: tokens.ok,
      netRxFill: tokens.statusLiveBg,
      netTx: tokens.accent,
      netTxFill: tokens.statusAccentBg,
      warn: tokens.warn,
      crit: tokens.bad,
      trackBg: tokens.line,
    };
  }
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
      trackBg: "rgba(148, 163, 184, 0.18)",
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
    trackBg: "rgba(100, 116, 139, 0.16)",
  };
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
          <AppText style={{ fontSize: 12, color: tokens.t3 }}>正在收集实时曲线...</AppText>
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
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly hasGpu: boolean;
  readonly colors: ChartColors;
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
      className="gap-3 rounded-2xl border border-border-subtle bg-card p-4"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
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
        <View className="h-28 items-center justify-center rounded-xl bg-subtle">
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
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly colors: ChartColors;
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
      className="gap-3 rounded-2xl border border-border-subtle bg-card p-4"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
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
        <View className="h-24 items-center justify-center rounded-xl bg-subtle">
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
}: {
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
  readonly hasCpuTemp: boolean;
  readonly hasGpuTemp: boolean;
  readonly colors: ChartColors;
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
      className="gap-3 rounded-2xl border border-border-subtle bg-card p-4"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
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
        <View className="h-24 items-center justify-center rounded-xl bg-subtle">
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
  tokens,
  isFirst = false,
}: {
  readonly disk: SystemDiskMetrics;
  readonly colors: ChartColors;
  readonly tokens: GlimmerDepthTokens | null;
  readonly isFirst?: boolean;
}) {
  const severity = resolveDiskSeverity(disk.usagePercent);
  const clamped = Math.max(0, Math.min(100, disk.usagePercent));

  if (tokens) {
    const isHot = severity === "critical" || disk.usagePercent >= 85;
    return (
      <View
        style={{
          paddingVertical: 12,
          gap: 7,
          ...(!isFirst ? { borderTopWidth: 1, borderTopColor: tokens.line } : null),
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 6 }}
          >
            <AppText style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: tokens.t1 }}>
              {disk.mount}
            </AppText>
            {disk.label ? (
              <AppText
                numberOfLines={1}
                style={{ flex: 1, fontSize: 13, lineHeight: 18, color: tokens.t3 }}
              >
                {disk.label}
              </AppText>
            ) : null}
          </View>
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 15,
                lineHeight: 18,
                fontWeight: "600",
                color: isHot ? tokens.bad : tokens.t1,
              },
            ]}
          >
            {formatPercent(disk.usagePercent)}
          </AppText>
        </View>
        <View
          style={{
            height: 6,
            borderRadius: 3,
            backgroundColor: tokens.line,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${clamped}%`,
              height: 6,
              borderRadius: 3,
              backgroundColor: isHot ? tokens.bad : tokens.t1,
              opacity: isHot ? 1 : 0.86,
            }}
          />
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            可用 {formatMetricBytes(disk.freeBytes)}
          </AppText>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
          </AppText>
        </View>
      </View>
    );
  }

  const barColor =
    severity === "critical" ? colors.crit : severity === "warning" ? colors.warn : colors.cpu;

  return (
    <View
      className="gap-2 rounded-xl border border-border-subtle bg-subtle px-3.5 py-2.5"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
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
  if (tokens) {
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingVertical: 11,
          ...(!isLast ? { borderBottomWidth: 1, borderBottomColor: tokens.line } : null),
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <AppText
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "500",
                color: tokens.t1,
              }}
            >
              {proc.name}
            </AppText>
            {proc.isGlimmer ? (
              <AppText
                style={{
                  fontSize: 11,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: tokens.lampText,
                }}
              >
                微光
              </AppText>
            ) : null}
          </View>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            PID {proc.pid}
          </AppText>
        </View>
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { fontSize: 15, lineHeight: 20, fontWeight: "600", color: tokens.t1 },
            ]}
          >
            {formatMetricBytes(proc.memoryBytes)}
          </AppText>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            CPU {formatPercent(proc.cpuPercent)}
          </AppText>
        </View>
      </View>
    );
  }

  return (
    <View
      className={cn(
        "flex-row items-center justify-between gap-2 py-2.5",
        !isLast && "border-b border-border-subtle",
      )}
      style={!isLast ? { borderBottomWidth: StyleSheet.hairlineWidth } : undefined}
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
              style={{ backgroundColor: `${accentColor}22` }}
            >
              <AppText textRole="micro" className="font-t3-semibold" style={{ color: accentColor }}>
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
      ? "未连接到微光主机"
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
        <GlimmerHeaderTitle title="电脑性能" appearance={props.appearance} fit />
      ) : undefined;

    return (
      <View collapsable={false} className="flex-1 bg-transparent">
        <RainyWindowBackground appearance={props.appearance} />

        <AppBar
          title="电脑性能"
          titleContent={rainyHeaderTitleNode}
          iosTitleContent={rainyHeaderTitleNode}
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
                {formatPlatformLabel(snapshot.platform)} · 已运行{" "}
                {formatHostUptime(snapshot.uptimeSec)}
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
                未连接到微光主机
              </AppText>
              <AppText
                style={{
                  textAlign: "center",
                  fontSize: 13,
                  lineHeight: 19,
                  color: rainyTokens.t3,
                }}
              >
                请先连接电脑端微光服务，连接后即可按需查看实时处理器、内存、显卡、磁盘与进程负载。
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
                    正在采集主机性能指标...
                  </AppText>
                </View>
              ) : snapshot ? (
                <>
                  {/* 2x2 Frameless Big-Number Vitals Grid */}
                  <View style={{ paddingHorizontal: 16, marginTop: 22, gap: 18 }}>
                    <View style={{ flexDirection: "row", gap: 16 }}>
                      <RainyVitalCell
                        label="处理器"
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
                        label="内存"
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
                            label="显卡温度"
                            value={`${Math.round(snapshot.gpu.temperatureC)}`}
                            unit="°C"
                            caption={`占用 ${formatPercent(snapshot.gpu.utilizationPercent)}`}
                            secondaryCaption={snapshot.gpu.name}
                            severity={gpuTempSeverity}
                            tokens={rainyTokens}
                          />
                        ) : (
                          <RainyVitalCell
                            label="显卡"
                            value={formatPercentNumber(snapshot.gpu.utilizationPercent)}
                            unit="%"
                            caption={snapshot.gpu.name || "运行中"}
                            critical={snapshot.gpu.utilizationPercent >= 90}
                            tokens={rainyTokens}
                          />
                        )
                      ) : (
                        <RainyVitalCell
                          label="显卡温度"
                          value="–"
                          caption="未检测到独显"
                          secondaryCaption="核显或无 NVIDIA 驱动"
                          tokens={rainyTokens}
                        />
                      )}

                      {snapshot.gpu && vramSplit ? (
                        <RainyVitalCell
                          label="显存"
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
                          label="显存"
                          value="–"
                          caption="无独立显存"
                          tokens={rainyTokens}
                        />
                      )}
                    </View>
                  </View>

                  {/* Distinct-color 60s CPU & Memory Trend Sparkline */}
                  <RainyTrendChartSection
                    title="最近 60 秒处理器占用"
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
                    title="最近 60 秒网络吞吐"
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
                      title="最近 60 秒温度趋势"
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
                        hasCpuTemp && hasGpuTemp
                          ? history.map((point) => point.cpuTempC)
                          : undefined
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
                        本地磁盘空间
                      </AppText>
                      <AppText
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          { fontSize: 12, lineHeight: 18, color: rainyTokens.t3 },
                        ]}
                      >
                        {snapshot.disks.length} 个卷
                      </AppText>
                    </View>
                    {snapshot.disks.length === 0 ? (
                      <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                        暂未检测到本地磁盘分区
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
                        高占用进程 Top 8
                      </AppText>
                      <AppText
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          { fontSize: 12, lineHeight: 18, color: rainyTokens.t3 },
                        ]}
                      >
                        微光 {formatMetricBytes(snapshot.memory.glimmerBytes)}
                      </AppText>
                    </View>
                    {snapshot.topProcesses.length === 0 ? (
                      <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                        暂无进程采样数据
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
              未连接到微光主机
            </AppText>
            <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
              请先连接电脑端微光服务，连接后即可按需查看实时 CPU、内存、显卡、磁盘与进程负载。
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
