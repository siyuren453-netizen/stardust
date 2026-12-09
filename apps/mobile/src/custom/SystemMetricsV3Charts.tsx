import { useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";

import { AppText } from "../components/ui/AppText";
import type { GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { ChartColors } from "./systemMetricsPresentation";

export interface ChartPoint {
  readonly x: number;
  readonly y: number;
}

export function buildMetricsChartSeries(options: {
  readonly values: ReadonlyArray<number | null>;
  readonly xStart: number;
  readonly xEnd: number;
  readonly yTop: number;
  readonly yBottom: number;
  readonly maxValue: number;
}): {
  readonly polylinePoints: string;
  readonly areaPath: string;
  readonly lastPoint: ChartPoint | null;
} {
  const { values, xStart, xEnd, yTop, yBottom, maxValue } = options;
  const safeMax = maxValue > 0 ? maxValue : 1;
  const spanX = xEnd - xStart;
  const spanY = yBottom - yTop;
  const points: ChartPoint[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const raw = values[index];
    if (raw === null || raw === undefined || !Number.isFinite(raw)) continue;
    const ratioX = values.length <= 1 ? 1 : index / (values.length - 1);
    const ratioY = Math.max(0, Math.min(1, raw / safeMax));
    const x = Number((xStart + ratioX * spanX).toFixed(1));
    const y = Number((yBottom - ratioY * spanY).toFixed(1));
    points.push({ x, y });
  }

  if (points.length === 0) {
    return { polylinePoints: "", areaPath: "", lastPoint: null };
  }

  const normalized =
    points.length === 1
      ? [
          { x: xStart, y: points[0]!.y },
          { x: xEnd, y: points[0]!.y },
        ]
      : points;
  const polylinePoints = normalized.map((point) => `${point.x},${point.y}`).join(" ");
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  const areaSegments = normalized
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join(" ");
  const areaPath = `${areaSegments} L${last.x} ${yBottom} L${first.x} ${yBottom} Z`;

  return {
    polylinePoints,
    areaPath,
    lastPoint: last,
  };
}

export function MetricsCoreLoadCard(props: {
  readonly ramValues: ReadonlyArray<number | null>;
  readonly cpuValues: ReadonlyArray<number | null>;
  readonly gpuValues: ReadonlyArray<number | null>;
  readonly hasGpuHistory: boolean;
  readonly tokens: GlimmerDepthTokens;
  readonly colors: ChartColors;
}) {
  const gt = useGT();
  const { tokens, colors } = props;
  const ramSeries = buildMetricsChartSeries({
    values: props.ramValues,
    xStart: 36,
    xEnd: 317,
    yTop: 12,
    yBottom: 122,
    maxValue: 100,
  });
  const cpuSeries = buildMetricsChartSeries({
    values: props.cpuValues,
    xStart: 36,
    xEnd: 317,
    yTop: 12,
    yBottom: 122,
    maxValue: 100,
  });
  const gpuSeries = props.hasGpuHistory
    ? buildMetricsChartSeries({
        values: props.gpuValues,
        xStart: 36,
        xEnd: 317,
        yTop: 12,
        yBottom: 122,
        maxValue: 100,
      })
    : null;

  return (
    <View
      style={{
        backgroundColor: tokens.surfaceCard,
        borderRadius: 18,
        paddingTop: 14,
        paddingHorizontal: 14,
        paddingBottom: 12,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <AppText style={{ fontSize: 14.5, fontWeight: "500", color: tokens.t1 }}>
          {gt("60s core load")}
        </AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Svg width={20} height={10} viewBox="0 0 20 10">
              <Line
                x1={1}
                y1={5}
                x2={14}
                y2={5}
                stroke={colors.mem}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <Circle cx={15} cy={5} r={2.5} fill={colors.mem} />
            </Svg>
            <AppText style={{ fontSize: 12, color: tokens.t2 }}>{gt("Memory")}</AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Svg width={20} height={10} viewBox="0 0 20 10">
              <Line
                x1={1}
                y1={5}
                x2={14}
                y2={5}
                stroke={colors.cpu}
                strokeWidth={1.8}
                strokeDasharray="5 2.5"
                strokeLinecap="round"
              />
              <Circle
                cx={15}
                cy={5}
                r={2.5}
                fill={tokens.surfaceCardSolid}
                stroke={colors.cpu}
                strokeWidth={1.6}
              />
            </Svg>
            <AppText style={{ fontSize: 12, color: tokens.t2 }}>{gt("CPU")}</AppText>
          </View>
          {props.hasGpuHistory ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Svg width={20} height={10} viewBox="0 0 20 10">
                <Line
                  x1={1}
                  y1={5}
                  x2={14}
                  y2={5}
                  stroke={colors.gpu}
                  strokeWidth={1.8}
                  strokeDasharray="2 2.8"
                  strokeLinecap="round"
                />
                <Rect
                  x={13}
                  y={3}
                  width={4.2}
                  height={4.2}
                  transform="rotate(45 15.1 5.1)"
                  fill={colors.gpu}
                />
              </Svg>
              <AppText style={{ fontSize: 12, color: tokens.t2 }}>{gt("GPU")}</AppText>
            </View>
          ) : null}
        </View>
      </View>

      <View style={{ width: "100%", height: 144 }}>
        <Svg width="100%" height="100%" viewBox="0 0 330 144">
          <Line x1={36} y1={12} x2={322} y2={12} stroke={colors.grid} strokeWidth={1} />
          <Line
            x1={36}
            y1={68}
            x2={322}
            y2={68}
            stroke={colors.grid}
            strokeWidth={1}
            strokeDasharray="3 4"
          />
          <Line x1={36} y1={122} x2={322} y2={122} stroke={colors.grid} strokeWidth={1} />

          <SvgText x={30} y={16} textAnchor="end" fontSize={11} fill={tokens.t3}>
            100%
          </SvgText>
          <SvgText x={30} y={72} textAnchor="end" fontSize={11} fill={tokens.t3}>
            50%
          </SvgText>
          <SvgText x={30} y={125} textAnchor="end" fontSize={11} fill={tokens.t3}>
            0%
          </SvgText>

          {ramSeries.areaPath ? <Path d={ramSeries.areaPath} fill={colors.memFill} /> : null}
          {ramSeries.polylinePoints ? (
            <Polyline
              fill="none"
              stroke={colors.mem}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={ramSeries.polylinePoints}
            />
          ) : null}
          {ramSeries.lastPoint ? (
            <Circle
              cx={ramSeries.lastPoint.x}
              cy={ramSeries.lastPoint.y}
              r={3.2}
              fill={colors.mem}
            />
          ) : null}

          {cpuSeries.polylinePoints ? (
            <Polyline
              fill="none"
              stroke={colors.cpu}
              strokeWidth={1.9}
              strokeDasharray="6 3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={cpuSeries.polylinePoints}
            />
          ) : null}
          {cpuSeries.lastPoint ? (
            <Circle
              cx={cpuSeries.lastPoint.x}
              cy={cpuSeries.lastPoint.y}
              r={3.2}
              fill={tokens.surfaceCardSolid}
              stroke={colors.cpu}
              strokeWidth={1.8}
            />
          ) : null}

          {gpuSeries?.polylinePoints ? (
            <Polyline
              fill="none"
              stroke={colors.gpu}
              strokeWidth={1.9}
              strokeDasharray="2.2 3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={gpuSeries.polylinePoints}
            />
          ) : null}
          {gpuSeries?.lastPoint ? (
            <Rect
              x={gpuSeries.lastPoint.x - 2.8}
              y={gpuSeries.lastPoint.y - 2.8}
              width={5.6}
              height={5.6}
              transform={`rotate(45 ${gpuSeries.lastPoint.x} ${gpuSeries.lastPoint.y})`}
              fill={colors.gpu}
            />
          ) : null}

          <SvgText x={36} y={139} fontSize={11} fill={tokens.t3}>
            {gt("60s ago")}
          </SvgText>
          <SvgText x={178} y={139} textAnchor="middle" fontSize={11} fill={tokens.t3}>
            {gt("30s ago")}
          </SvgText>
          <SvgText x={322} y={139} textAnchor="end" fontSize={11} fill={tokens.t3}>
            {gt("Now")}
          </SvgText>
        </Svg>
      </View>
    </View>
  );
}

export function MetricsNetworkChartSection(props: {
  readonly rxValues: ReadonlyArray<number | null>;
  readonly txValues: ReadonlyArray<number | null>;
  readonly maxScale: number;
  readonly tokens: GlimmerDepthTokens;
  readonly colors: ChartColors;
}) {
  const gt = useGT();
  const { tokens, colors } = props;
  const rxSeries = buildMetricsChartSeries({
    values: props.rxValues,
    xStart: 6,
    xEnd: 320,
    yTop: 10,
    yBottom: 68,
    maxValue: props.maxScale,
  });
  const txSeries = buildMetricsChartSeries({
    values: props.txValues,
    xStart: 6,
    xEnd: 320,
    yTop: 10,
    yBottom: 68,
    maxValue: props.maxScale,
  });

  return (
    <View
      style={{
        backgroundColor: tokens.surfaceCard,
        borderRadius: 18,
        paddingTop: 14,
        paddingHorizontal: 14,
        paddingBottom: 12,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <AppText style={{ fontSize: 14.5, fontWeight: "500", color: tokens.t1 }}>
          {gt("60s network throughput")}
        </AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Svg width={20} height={10} viewBox="0 0 20 10">
              <Line
                x1={1}
                y1={5}
                x2={14}
                y2={5}
                stroke={colors.cpu}
                strokeWidth={1.9}
                strokeLinecap="round"
              />
              <Circle cx={15} cy={5} r={2.4} fill={colors.cpu} />
            </Svg>
            <AppText style={{ fontSize: 12, color: tokens.t2 }}>{gt("Down")}</AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Svg width={20} height={10} viewBox="0 0 20 10">
              <Line
                x1={1}
                y1={5}
                x2={14}
                y2={5}
                stroke={colors.mem}
                strokeWidth={1.6}
                strokeDasharray="4.5 2.5"
                strokeLinecap="round"
              />
              <Circle
                cx={15}
                cy={5}
                r={2.4}
                fill={tokens.surfaceCardSolid}
                stroke={colors.mem}
                strokeWidth={1.5}
              />
            </Svg>
            <AppText style={{ fontSize: 12, color: tokens.t2 }}>{gt("Up")}</AppText>
          </View>
        </View>
      </View>

      <View style={{ width: "100%", height: 96 }}>
        <Svg width="100%" height="100%" viewBox="0 0 330 96">
          <Line x1={6} y1={10} x2={324} y2={10} stroke={colors.grid} strokeWidth={1} />
          <Line
            x1={6}
            y1={40}
            x2={324}
            y2={40}
            stroke={colors.grid}
            strokeWidth={1}
            strokeDasharray="3 4"
          />
          <Line x1={6} y1={68} x2={324} y2={68} stroke={colors.grid} strokeWidth={1} />
          {rxSeries.polylinePoints ? (
            <Polyline
              fill="none"
              stroke={colors.cpu}
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={rxSeries.polylinePoints}
            />
          ) : null}
          {rxSeries.lastPoint ? (
            <Circle cx={rxSeries.lastPoint.x} cy={rxSeries.lastPoint.y} r={2.8} fill={colors.cpu} />
          ) : null}
          {txSeries.polylinePoints ? (
            <Polyline
              fill="none"
              stroke={colors.mem}
              strokeWidth={1.5}
              strokeDasharray="4.5 3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={txSeries.polylinePoints}
            />
          ) : null}
          {txSeries.lastPoint ? (
            <Circle
              cx={txSeries.lastPoint.x}
              cy={txSeries.lastPoint.y}
              r={2.8}
              fill={tokens.surfaceCardSolid}
              stroke={colors.mem}
              strokeWidth={1.5}
            />
          ) : null}
          <SvgText x={6} y={87} fontSize={11} fill={tokens.t3}>
            {gt("60s ago")}
          </SvgText>
          <SvgText x={165} y={87} textAnchor="middle" fontSize={11} fill={tokens.t3}>
            {gt("30s ago")}
          </SvgText>
          <SvgText x={324} y={87} textAnchor="end" fontSize={11} fill={tokens.t3}>
            {gt("Now")}
          </SvgText>
        </Svg>
      </View>
    </View>
  );
}
