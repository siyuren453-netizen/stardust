import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Pattern,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface RainyWindowBackgroundProps {
  readonly appearance: MobileThemeAppearance;
}

const STAR_POINTS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly fill: string;
  readonly opacity: number;
}> = [
  { cx: 34, cy: 152, r: 1.2, fill: "#E9E1CE", opacity: 0.42 },
  { cx: 96, cy: 144, r: 0.95, fill: "#BFD3FF", opacity: 0.36 },
  { cx: 154, cy: 168, r: 1.25, fill: "#FFD38A", opacity: 0.38 },
  { cx: 218, cy: 148, r: 1.0, fill: "#E9E1CE", opacity: 0.32 },
  { cx: 282, cy: 162, r: 1.3, fill: "#BFD3FF", opacity: 0.4 },
  { cx: 356, cy: 156, r: 1.1, fill: "#E9E1CE", opacity: 0.4 },
  { cx: 52, cy: 244, r: 1.05, fill: "#BFD3FF", opacity: 0.3 },
  { cx: 122, cy: 274, r: 0.95, fill: "#E9E1CE", opacity: 0.28 },
  { cx: 192, cy: 226, r: 1.15, fill: "#FFD38A", opacity: 0.32 },
  { cx: 258, cy: 252, r: 0.95, fill: "#E9E1CE", opacity: 0.28 },
  { cx: 332, cy: 234, r: 1.25, fill: "#BFD3FF", opacity: 0.36 },
  { cx: 368, cy: 294, r: 1.0, fill: "#E9E1CE", opacity: 0.28 },
  { cx: 40, cy: 364, r: 0.95, fill: "#E9E1CE", opacity: 0.24 },
  { cx: 164, cy: 342, r: 1.1, fill: "#BFD3FF", opacity: 0.26 },
  { cx: 298, cy: 356, r: 1.0, fill: "#FFD38A", opacity: 0.24 },
  { cx: 76, cy: 462, r: 0.95, fill: "#BFD3FF", opacity: 0.2 },
  { cx: 232, cy: 446, r: 1.0, fill: "#E9E1CE", opacity: 0.22 },
  { cx: 352, cy: 476, r: 0.95, fill: "#FFD38A", opacity: 0.2 },
];

const AMBIENT_EDGE_GLOWS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly haloR: number;
  readonly coreR: number;
  readonly color: string;
  readonly haloOpacity: number;
  readonly coreOpacity: number;
}> = [
  {
    cx: 22,
    cy: 194,
    haloR: 5.5,
    coreR: 1.2,
    color: "#FFD38A",
    haloOpacity: 0.12,
    coreOpacity: 0.45,
  },
  {
    cx: 368,
    cy: 212,
    haloR: 6.0,
    coreR: 1.25,
    color: "#BFD3FF",
    haloOpacity: 0.14,
    coreOpacity: 0.48,
  },
  {
    cx: 26,
    cy: 420,
    haloR: 5.0,
    coreR: 1.1,
    color: "#F7A1B5",
    haloOpacity: 0.1,
    coreOpacity: 0.36,
  },
  {
    cx: 364,
    cy: 526,
    haloR: 5.5,
    coreR: 1.15,
    color: "#F7A1B5",
    haloOpacity: 0.09,
    coreOpacity: 0.32,
  },
];

const DARK_RAIN_STREAKS: ReadonlyArray<{
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
  readonly opacity: number;
  readonly width: number;
}> = [
  { x: 28, y1: 174, y2: 208, opacity: 0.14, width: 1.1 },
  { x: 74, y1: 292, y2: 332, opacity: 0.12, width: 1.0 },
  { x: 118, y1: 188, y2: 218, opacity: 0.13, width: 1.05 },
  { x: 158, y1: 396, y2: 436, opacity: 0.11, width: 1.0 },
  { x: 204, y1: 256, y2: 292, opacity: 0.13, width: 1.1 },
  { x: 248, y1: 182, y2: 214, opacity: 0.12, width: 1.0 },
  { x: 286, y1: 312, y2: 352, opacity: 0.14, width: 1.1 },
  { x: 324, y1: 198, y2: 234, opacity: 0.15, width: 1.15 },
  { x: 358, y1: 344, y2: 384, opacity: 0.13, width: 1.05 },
  { x: 54, y1: 524, y2: 560, opacity: 0.1, width: 1.0 },
  { x: 138, y1: 586, y2: 622, opacity: 0.11, width: 1.05 },
  { x: 226, y1: 540, y2: 574, opacity: 0.1, width: 1.0 },
  { x: 312, y1: 598, y2: 638, opacity: 0.12, width: 1.1 },
  { x: 362, y1: 504, y2: 538, opacity: 0.11, width: 1.0 },
];

const LIGHT_RAIN_DROPLETS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly opacity: number;
}> = [
  { cx: 42, cy: 156, r: 1.3, opacity: 0.22 },
  { cx: 96, cy: 188, r: 1.15, opacity: 0.2 },
  { cx: 152, cy: 164, r: 1.35, opacity: 0.18 },
  { cx: 218, cy: 176, r: 1.2, opacity: 0.2 },
  { cx: 284, cy: 158, r: 1.4, opacity: 0.22 },
  { cx: 342, cy: 194, r: 1.25, opacity: 0.24 },
  { cx: 64, cy: 274, r: 1.2, opacity: 0.18 },
  { cx: 128, cy: 312, r: 1.35, opacity: 0.2 },
  { cx: 194, cy: 286, r: 1.15, opacity: 0.18 },
  { cx: 262, cy: 326, r: 1.3, opacity: 0.21 },
  { cx: 328, cy: 294, r: 1.4, opacity: 0.22 },
  { cx: 364, cy: 368, r: 1.2, opacity: 0.2 },
  { cx: 48, cy: 448, r: 1.3, opacity: 0.17 },
  { cx: 176, cy: 472, r: 1.15, opacity: 0.17 },
  { cx: 298, cy: 458, r: 1.35, opacity: 0.2 },
  { cx: 112, cy: 592, r: 1.2, opacity: 0.17 },
  { cx: 246, cy: 618, r: 1.3, opacity: 0.18 },
  { cx: 344, cy: 584, r: 1.35, opacity: 0.2 },
];

export function RainyWindowBackground(props: RainyWindowBackgroundProps) {
  const idPrefix = useId().replaceAll(":", "");
  const isDark = props.appearance === "dark";

  const skyGradientId = `${idPrefix}-sky`;
  const topVignetteId = `${idPrefix}-top-vignette`;
  const coolGlowId = `${idPrefix}-cool-glow`;
  const bottomGlowId = `${idPrefix}-bottom-glow`;
  const sideGlowId = `${idPrefix}-side-glow`;
  const dotMatrixId = `${idPrefix}-dot-matrix`;
  const rainPatternId = `${idPrefix}-rain-pattern`;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      <Svg
        pointerEvents="none"
        width="100%"
        height="100%"
        viewBox="0 0 390 844"
        preserveAspectRatio="xMidYMid slice"
      >
        <Defs>
          <LinearGradient id={skyGradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={isDark ? "#13152E" : "#F2ECE2"} />
            <Stop offset="58%" stopColor={isDark ? "#181A35" : "#EFE7DB"} />
            <Stop offset="100%" stopColor={isDark ? "#221A35" : "#EEDFCA"} />
          </LinearGradient>

          <LinearGradient id={topVignetteId} x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0%"
              stopColor={isDark ? "#0D1024" : "#FAF6EE"}
              stopOpacity={isDark ? 0.68 : 0.78}
            />
            <Stop
              offset="13%"
              stopColor={isDark ? "#0D1024" : "#FAF6EE"}
              stopOpacity={isDark ? 0.34 : 0.38}
            />
            <Stop offset="27%" stopColor={isDark ? "#0D1024" : "#FAF6EE"} stopOpacity={0} />
          </LinearGradient>

          <RadialGradient id={coolGlowId} cx="88%" cy="22%" r="54%">
            <Stop
              offset="0%"
              stopColor={isDark ? "#3B4AB8" : "#BCC8EE"}
              stopOpacity={isDark ? 0.28 : 0.36}
            />
            <Stop
              offset="52%"
              stopColor={isDark ? "#3B4AB8" : "#BCC8EE"}
              stopOpacity={isDark ? 0.1 : 0.14}
            />
            <Stop offset="100%" stopColor={isDark ? "#3B4AB8" : "#BCC8EE"} stopOpacity={0} />
          </RadialGradient>

          <RadialGradient id={bottomGlowId} cx="50%" cy="102%" r="60%">
            <Stop
              offset="0%"
              stopColor={isDark ? "#5C4B8A" : "#E9DFD0"}
              stopOpacity={isDark ? 0.2 : 0.26}
            />
            <Stop
              offset="50%"
              stopColor={isDark ? "#5C4B8A" : "#E9DFD0"}
              stopOpacity={isDark ? 0.08 : 0.1}
            />
            <Stop offset="100%" stopColor={isDark ? "#5C4B8A" : "#E9DFD0"} stopOpacity={0} />
          </RadialGradient>

          {isDark ? (
            <RadialGradient id={sideGlowId} cx="14%" cy="74%" r="36%">
              <Stop offset="0%" stopColor="#786098" stopOpacity={0.11} />
              <Stop offset="52%" stopColor="#786098" stopOpacity={0.04} />
              <Stop offset="100%" stopColor="#786098" stopOpacity={0} />
            </RadialGradient>
          ) : null}

          <Pattern id={dotMatrixId} width="12" height="12" patternUnits="userSpaceOnUse">
            <Circle
              cx="6"
              cy="6"
              r={isDark ? 0.8 : 0.85}
              fill={isDark ? "#20234A" : "#DDD1BE"}
              fillOpacity={isDark ? 0.34 : 0.3}
            />
          </Pattern>

          <Pattern id={rainPatternId} width="96" height="144" patternUnits="userSpaceOnUse">
            <Path
              d="M16 14v14m32 34v12m28-24v16M10 92v12m44 16v14m30-26v12"
              stroke={isDark ? "#9AA6E8" : "#5E6BAE"}
              strokeWidth={isDark ? 1.15 : 1.25}
              strokeLinecap="round"
              strokeDasharray="0 5.5"
              strokeOpacity={isDark ? 0.15 : 0.14}
              fill="none"
            />
          </Pattern>
        </Defs>

        <Rect x="0" y="0" width="390" height="844" fill={`url(#${skyGradientId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${coolGlowId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${bottomGlowId})`} />
        {isDark ? <Rect x="0" y="0" width="390" height="844" fill={`url(#${sideGlowId})`} /> : null}
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${dotMatrixId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${rainPatternId})`} />

        {isDark ? (
          <G>
            {DARK_RAIN_STREAKS.map((streak) => (
              <Line
                key={`rain-${streak.x}-${streak.y1}`}
                x1={streak.x}
                y1={streak.y1}
                x2={streak.x - 2}
                y2={streak.y2}
                stroke="#9AA6E8"
                strokeWidth={streak.width}
                strokeLinecap="round"
                strokeDasharray="0 5.5"
                strokeOpacity={streak.opacity}
              />
            ))}

            {STAR_POINTS.map((star) => (
              <Circle
                key={`star-${star.cx}-${star.cy}`}
                cx={star.cx}
                cy={star.cy}
                r={star.r}
                fill={star.fill}
                fillOpacity={star.opacity}
              />
            ))}

            {AMBIENT_EDGE_GLOWS.map((glow) => (
              <G key={`glow-${glow.cx}-${glow.cy}`}>
                <Circle
                  cx={glow.cx}
                  cy={glow.cy}
                  r={glow.haloR}
                  fill={glow.color}
                  fillOpacity={glow.haloOpacity}
                />
                <Circle
                  cx={glow.cx}
                  cy={glow.cy}
                  r={glow.coreR}
                  fill={glow.color}
                  fillOpacity={glow.coreOpacity}
                />
              </G>
            ))}
          </G>
        ) : (
          <G>
            {LIGHT_RAIN_DROPLETS.map((drop) => (
              <Circle
                key={`drop-${drop.cx}-${drop.cy}`}
                cx={drop.cx}
                cy={drop.cy}
                r={drop.r}
                fill="#5E6BAE"
                fillOpacity={drop.opacity}
              />
            ))}
          </G>
        )}

        <Rect x="0" y="0" width="390" height="844" fill={`url(#${topVignetteId})`} />
      </Svg>
    </View>
  );
}
