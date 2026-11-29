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

const STRING_LIGHT_BULBS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly color: string;
}> = [
  { cx: 24, cy: 76, color: "#FFD38A" },
  { cx: 68, cy: 84, color: "#F7A1B5" },
  { cx: 112, cy: 88, color: "#BFD3FF" },
  { cx: 156, cy: 82, color: "#FFD38A" },
  { cx: 200, cy: 85, color: "#F7A1B5" },
  { cx: 244, cy: 90, color: "#BFD3FF" },
  { cx: 288, cy: 83, color: "#FFD38A" },
  { cx: 332, cy: 86, color: "#F7A1B5" },
  { cx: 372, cy: 77, color: "#BFD3FF" },
];

const STAR_POINTS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly fill: string;
  readonly opacity: number;
}> = [
  { cx: 34, cy: 142, r: 1.3, fill: "#E9E1CE", opacity: 0.55 },
  { cx: 88, cy: 124, r: 1.0, fill: "#BFD3FF", opacity: 0.48 },
  { cx: 146, cy: 156, r: 1.4, fill: "#FFD38A", opacity: 0.5 },
  { cx: 212, cy: 132, r: 1.1, fill: "#E9E1CE", opacity: 0.42 },
  { cx: 274, cy: 148, r: 1.5, fill: "#BFD3FF", opacity: 0.52 },
  { cx: 342, cy: 128, r: 1.2, fill: "#E9E1CE", opacity: 0.56 },
  { cx: 52, cy: 236, r: 1.1, fill: "#BFD3FF", opacity: 0.36 },
  { cx: 122, cy: 268, r: 1.0, fill: "#E9E1CE", opacity: 0.34 },
  { cx: 188, cy: 214, r: 1.3, fill: "#FFD38A", opacity: 0.4 },
  { cx: 256, cy: 244, r: 1.0, fill: "#E9E1CE", opacity: 0.35 },
  { cx: 326, cy: 222, r: 1.4, fill: "#BFD3FF", opacity: 0.46 },
  { cx: 368, cy: 286, r: 1.1, fill: "#E9E1CE", opacity: 0.34 },
  { cx: 40, cy: 356, r: 1.0, fill: "#E9E1CE", opacity: 0.28 },
  { cx: 164, cy: 332, r: 1.2, fill: "#BFD3FF", opacity: 0.32 },
  { cx: 298, cy: 348, r: 1.1, fill: "#FFD38A", opacity: 0.3 },
  { cx: 76, cy: 454, r: 1.0, fill: "#BFD3FF", opacity: 0.24 },
  { cx: 232, cy: 438, r: 1.1, fill: "#E9E1CE", opacity: 0.26 },
  { cx: 352, cy: 468, r: 1.0, fill: "#FFD38A", opacity: 0.24 },
];

const DARK_RAIN_STREAKS: ReadonlyArray<{
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
  readonly opacity: number;
  readonly width: number;
}> = [
  { x: 28, y1: 168, y2: 204, opacity: 0.16, width: 1.2 },
  { x: 74, y1: 292, y2: 334, opacity: 0.14, width: 1.0 },
  { x: 118, y1: 184, y2: 216, opacity: 0.15, width: 1.1 },
  { x: 158, y1: 396, y2: 438, opacity: 0.13, width: 1.0 },
  { x: 204, y1: 256, y2: 294, opacity: 0.16, width: 1.2 },
  { x: 248, y1: 176, y2: 212, opacity: 0.14, width: 1.0 },
  { x: 286, y1: 312, y2: 354, opacity: 0.17, width: 1.2 },
  { x: 324, y1: 196, y2: 234, opacity: 0.18, width: 1.3 },
  { x: 358, y1: 344, y2: 386, opacity: 0.15, width: 1.1 },
  { x: 54, y1: 524, y2: 562, opacity: 0.12, width: 1.0 },
  { x: 138, y1: 586, y2: 626, opacity: 0.13, width: 1.1 },
  { x: 226, y1: 540, y2: 578, opacity: 0.12, width: 1.0 },
  { x: 312, y1: 598, y2: 642, opacity: 0.15, width: 1.2 },
  { x: 362, y1: 504, y2: 540, opacity: 0.13, width: 1.0 },
];

const LIGHT_RAIN_DROPLETS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly opacity: number;
}> = [
  { cx: 42, cy: 132, r: 1.4, opacity: 0.26 },
  { cx: 96, cy: 176, r: 1.2, opacity: 0.24 },
  { cx: 152, cy: 148, r: 1.5, opacity: 0.22 },
  { cx: 218, cy: 164, r: 1.3, opacity: 0.25 },
  { cx: 284, cy: 138, r: 1.6, opacity: 0.28 },
  { cx: 342, cy: 186, r: 1.4, opacity: 0.3 },
  { cx: 64, cy: 274, r: 1.3, opacity: 0.22 },
  { cx: 128, cy: 312, r: 1.5, opacity: 0.24 },
  { cx: 194, cy: 286, r: 1.2, opacity: 0.22 },
  { cx: 262, cy: 326, r: 1.4, opacity: 0.26 },
  { cx: 328, cy: 294, r: 1.6, opacity: 0.28 },
  { cx: 364, cy: 368, r: 1.3, opacity: 0.24 },
  { cx: 48, cy: 448, r: 1.4, opacity: 0.2 },
  { cx: 176, cy: 472, r: 1.2, opacity: 0.2 },
  { cx: 298, cy: 458, r: 1.5, opacity: 0.24 },
  { cx: 112, cy: 592, r: 1.3, opacity: 0.2 },
  { cx: 246, cy: 618, r: 1.4, opacity: 0.22 },
  { cx: 344, cy: 584, r: 1.5, opacity: 0.24 },
];

export function RainyWindowBackground(props: RainyWindowBackgroundProps) {
  const idPrefix = useId().replaceAll(":", "");
  const isDark = props.appearance === "dark";

  const skyGradientId = `${idPrefix}-sky`;
  const coolGlowId = `${idPrefix}-cool-glow`;
  const warmGlowId = `${idPrefix}-warm-glow`;
  const lampGlowId = `${idPrefix}-lamp-glow`;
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

          <RadialGradient id={coolGlowId} cx="88%" cy="18%" r="58%">
            <Stop
              offset="0%"
              stopColor={isDark ? "#3B4AB8" : "#BCC8EE"}
              stopOpacity={isDark ? 0.36 : 0.44}
            />
            <Stop
              offset="50%"
              stopColor={isDark ? "#3B4AB8" : "#BCC8EE"}
              stopOpacity={isDark ? 0.14 : 0.18}
            />
            <Stop offset="100%" stopColor={isDark ? "#3B4AB8" : "#BCC8EE"} stopOpacity={0} />
          </RadialGradient>

          <RadialGradient id={warmGlowId} cx="50%" cy="104%" r="66%">
            <Stop
              offset="0%"
              stopColor={isDark ? "#C9704A" : "#F3D3B1"}
              stopOpacity={isDark ? 0.34 : 0.38}
            />
            <Stop
              offset="50%"
              stopColor={isDark ? "#C9704A" : "#F3D3B1"}
              stopOpacity={isDark ? 0.13 : 0.16}
            />
            <Stop offset="100%" stopColor={isDark ? "#C9704A" : "#F3D3B1"} stopOpacity={0} />
          </RadialGradient>

          {isDark ? (
            <RadialGradient id={lampGlowId} cx="16%" cy="84%" r="40%">
              <Stop offset="0%" stopColor="#F2A25C" stopOpacity={0.22} />
              <Stop offset="52%" stopColor="#F2A25C" stopOpacity={0.08} />
              <Stop offset="100%" stopColor="#F2A25C" stopOpacity={0} />
            </RadialGradient>
          ) : null}

          <Pattern id={dotMatrixId} width="12" height="12" patternUnits="userSpaceOnUse">
            <Circle
              cx="6"
              cy="6"
              r={isDark ? 0.85 : 0.9}
              fill={isDark ? "#20234A" : "#DDD1BE"}
              fillOpacity={isDark ? 0.72 : 0.52}
            />
          </Pattern>

          <Pattern id={rainPatternId} width="96" height="144" patternUnits="userSpaceOnUse">
            <Path
              d="M16 14v14m32 34v12m28-24v16M10 92v12m44 16v14m30-26v12"
              stroke={isDark ? "#9AA6E8" : "#5E6BAE"}
              strokeWidth={isDark ? 1.25 : 1.35}
              strokeLinecap="round"
              strokeDasharray="0 5"
              strokeOpacity={isDark ? 0.2 : 0.18}
              fill="none"
            />
          </Pattern>
        </Defs>

        <Rect x="0" y="0" width="390" height="844" fill={`url(#${skyGradientId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${coolGlowId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${warmGlowId})`} />
        {isDark ? <Rect x="0" y="0" width="390" height="844" fill={`url(#${lampGlowId})`} /> : null}
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${dotMatrixId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${rainPatternId})`} />

        {isDark ? (
          <G>
            {/* Subtle rain streaks over the night window */}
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

            {/* Fine starlight points across the deep indigo sky */}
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

            {/* Top colorful fairy string lights */}
            <Path
              d="M0 68 Q68 88 134 78 Q198 94 264 80 Q328 92 390 70"
              stroke="#4A4570"
              strokeWidth={1.6}
              strokeDasharray="2 4.5"
              strokeLinecap="round"
              strokeOpacity={0.75}
              fill="none"
            />
            {STRING_LIGHT_BULBS.map((bulb) => (
              <G key={`bulb-${bulb.cx}`}>
                <Circle cx={bulb.cx} cy={bulb.cy} r={10.5} fill={bulb.color} fillOpacity={0.16} />
                <Circle cx={bulb.cx} cy={bulb.cy} r={5.4} fill={bulb.color} fillOpacity={0.28} />
                <Circle cx={bulb.cx} cy={bulb.cy} r={2.4} fill={bulb.color} fillOpacity={0.92} />
              </G>
            ))}
          </G>
        ) : (
          <G>
            {/* Fine daytime raindrop accents */}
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
      </Svg>
    </View>
  );
}
