import { Fragment } from "react";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import { AppText } from "../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";

interface ChartPoint {
  readonly x: number;
  readonly y: number;
}

export const METRICS_CHART_WINDOW_MS = 60_000;

export function buildMetricsChartSeries(options: {
  readonly values: ReadonlyArray<number | null>;
  readonly timestamps: readonly number[];
  readonly xStart: number;
  readonly xEnd: number;
  readonly yTop: number;
  readonly yBottom: number;
  readonly maxValue: number;
}) {
  const { values, timestamps, xStart, xEnd, yTop, yBottom, maxValue } = options;
  const end = timestamps.at(-1) ?? 0;
  const spanX = xEnd - xStart;
  const spanY = yBottom - yTop;
  const lines: string[] = [];
  const areas: string[] = [];
  const dots: ChartPoint[] = [];
  let segment: ChartPoint[] = [];

  const finishSegment = () => {
    const first = segment[0];
    const last = segment.at(-1);
    if (!first || !last) return;
    if (segment.length > 1) {
      const path = segment.map(({ x, y }, i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
      lines.push(path);
      areas.push(`${path} L${last.x} ${yBottom} L${first.x} ${yBottom} Z`);
    }
    dots.push(last);
    segment = [];
  };
  for (const [index, value] of values.entries()) {
    const time = timestamps[index];
    if (
      value === null ||
      !Number.isFinite(value) ||
      time === undefined ||
      time < end - METRICS_CHART_WINDOW_MS
    ) {
      finishSegment();
      continue;
    }
    const ratio = Math.max(0, Math.min(1, value / Math.max(1, maxValue)));
    segment.push({
      x: Number((xEnd - ((end - time) / METRICS_CHART_WINDOW_MS) * spanX).toFixed(1)),
      y: Number((yBottom - ratio * spanY).toFixed(1)),
    });
  }
  finishSegment();
  return { linePath: lines.join(" "), areaPath: areas.join(" "), dots };
}

interface MetricSeries {
  readonly label: string;
  readonly value: string;
  readonly color: string;
  readonly dash?: string;
  readonly values: readonly (number | null)[];
}

export function MetricsChart(props: {
  readonly series: readonly MetricSeries[];
  readonly tokens: GlimmerDepthTokens;
  readonly timestamps: readonly number[];
  readonly networkScale?: number;
}) {
  const gt = useGT();
  const { tokens, timestamps, series } = props;
  const load = props.networkScale === undefined;
  const height = load ? 112 : 68;
  const plots = series.map((item) => ({
    ...item,
    ...buildMetricsChartSeries({
      timestamps,
      values: item.values,
      xStart: 4,
      xEnd: 316,
      yTop: 5,
      yBottom: height - 5,
      maxValue: props.networkScale ?? 100,
    }),
  }));
  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        {series.map(({ label, value, color, dash }) => (
          <View key={label} className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-1">
              <Svg width={16} height={8}>
                <Line
                  x1={1}
                  x2={15}
                  y1={4}
                  y2={4}
                  stroke={color}
                  strokeWidth={2.5}
                  strokeDasharray={dash}
                  strokeLinecap="round"
                />
              </Svg>
              <AppText className="shrink text-[13px] font-t3-medium text-foreground-muted">
                {label}
              </AppText>
            </View>
            <AppText
              numberOfLines={1}
              adjustsFontSizeToFit
              className="text-[22px] leading-7 font-t3-semibold"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.numColor }]}
            >
              {value}
            </AppText>
          </View>
        ))}
      </View>
      <View className="flex-row gap-1.5">
        {load ? (
          <View style={{ height }} className="items-end justify-between">
            {["100%", "50%", "0%"].map((label) => (
              <AppText
                key={label}
                className="text-xs text-foreground-muted"
                style={GLIMMER_TABULAR_NUM_STYLE}
              >
                {label}
              </AppText>
            ))}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 gap-1">
          <Svg
            width="100%"
            height={height}
            viewBox={`0 0 320 ${height}`}
            preserveAspectRatio="none"
          >
            {[5, height / 2, height - 5].map((y) => (
              <Line
                key={y}
                x1={4}
                y1={y}
                x2={316}
                y2={y}
                stroke={tokens.hairline}
                strokeWidth={1}
                strokeDasharray={y === height / 2 ? "3 4" : undefined}
              />
            ))}
            {plots.map(({ label, areaPath, linePath, dots, color, dash }) => (
              <Fragment key={label}>
                {!dash && areaPath ? <Path d={areaPath} fill={color} fillOpacity={0.09} /> : null}
                {linePath ? (
                  <Path
                    d={linePath}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    strokeDasharray={dash}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}
                {dots.map(({ x, y }) => (
                  <Circle
                    key={x}
                    cx={x}
                    cy={y}
                    r={2.5}
                    strokeWidth={1.5}
                    stroke={color}
                    fill={dash ? tokens.surfaceCardSolid : color}
                  />
                ))}
              </Fragment>
            ))}
          </Svg>
          <View className="flex-row justify-between">
            <AppText className="shrink text-xs text-foreground-muted">{gt("60s ago")}</AppText>
            <AppText className="shrink text-xs text-foreground-muted">{gt("30s ago")}</AppText>
            <AppText className="shrink text-xs text-foreground-muted">{gt("Now")}</AppText>
          </View>
        </View>
      </View>
    </View>
  );
}
