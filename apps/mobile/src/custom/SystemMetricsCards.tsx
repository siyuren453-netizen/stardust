import { StyleSheet, View } from "react-native";
import Svg, { Line, Path } from "react-native-svg";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import {
  buildSparklinePaths,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatTemperature,
  resolveDiskSeverity,
  type SystemDiskMetrics,
  type SystemMetricsHistoryPoint,
  type SystemProcessMetrics,
} from "./systemMetrics";
import { SYSTEM_METRICS_COPY } from "./systemMetricsCopy";
import { type ChartColors, ThermometerSvgIcon } from "./systemMetricsPresentation";

const CHART_WIDTH = 320;
const CHART_HEIGHT = 112;
const CHART_PADDING = 6;

export function ProgressBar({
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

export function ComputeTrendCard({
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
            {SYSTEM_METRICS_COPY.computeTrend}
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
              {SYSTEM_METRICS_COPY.memoryPrefix}
              {latest ? formatPercent(latest.memoryPercent) : "--"}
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
            {SYSTEM_METRICS_COPY.collectingTrend}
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

export function NetworkTrendCard({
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
            {SYSTEM_METRICS_COPY.networkTrend}
          </AppText>
        </View>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          {SYSTEM_METRICS_COPY.peakPrefix}
          {formatNetworkSpeed(scaleMax)}
        </AppText>
      </View>

      {history.length === 0 ? (
        <View className="h-24 items-center justify-center rounded-xl bg-subtle">
          <AppText textRole="micro" className="text-foreground-muted">
            {SYSTEM_METRICS_COPY.collectingTrend}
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

export function TemperatureTrendCard({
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
            {SYSTEM_METRICS_COPY.temperatureTrend}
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
            {SYSTEM_METRICS_COPY.collectingTrend}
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

export function DiskItemRow({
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
            {SYSTEM_METRICS_COPY.availablePrefix}
            {formatMetricBytes(disk.freeBytes)}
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
          {SYSTEM_METRICS_COPY.availablePrefix}
          {formatMetricBytes(disk.freeBytes)}
        </AppText>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
        </AppText>
      </View>
    </View>
  );
}

export function ProcessItemRow({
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
                {SYSTEM_METRICS_COPY.glimmer}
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
                {SYSTEM_METRICS_COPY.glimmer}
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
