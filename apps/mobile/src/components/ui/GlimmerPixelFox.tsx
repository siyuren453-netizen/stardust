import { memo } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";

import { useReduceMotionEnabled } from "../../lib/appState";
import { useOptionalAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

export type GlimmerFoxPose = "idle" | "work" | "cheer" | "approval" | "sleep";

const FOX_PALETTE: Readonly<Record<string, string>> = {
  d: "#3D1C0E",
  o: "#E86824",
  h: "#FA9B52",
  s: "#B84514",
  w: "#FFFDF7",
  m: "#D4B395",
  p: "#F299A6",
  y: "#F59E0B",
  k: "#2B1707",
};

const FOX_POSES: Readonly<Record<GlimmerFoxPose, readonly string[]>> = {
  idle: [
    ".mm....d....d...",
    "mwwm...do..do...",
    "mwwwm..dpodpo...",
    "mwwwo..oohhooo..",
    ".oohho.oohhoooo.",
    ".ooohs.oodooodo.",
    "..oohsomwwwwwmwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  work: [
    ".mm.....d....d..",
    "mwwm....do..do..",
    "mwwwm...dpodpo..",
    "mwwwo...oohhooo.",
    ".oohho..oohhoooo",
    ".ooohs.oohdooodo",
    "..oohsoomwwwwwmd",
    "...sssooomwwwm..",
    "....ssoooowwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  cheer: [
    "mm.....d....d...",
    "wwwm...do..do...",
    "wwwwm..dpodpo...",
    "mwwwo..oohhooo..",
    ".oohho.oohhoooo.",
    ".ooohs.odddoddd.",
    "..oohsompwwwwpwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  approval: [
    ".mm...d...d..yyy",
    "mwwm..do.do..yky",
    "mwwwm.dpodpo.yyy",
    "mwwwo.oohhooo...",
    ".oohhooohhoooo..",
    ".ooohsoodooodo..",
    "..oohsomwwwwwmwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  sleep: [
    "................",
    "................",
    "................",
    "....d.....d.....",
    "...do....do.....",
    "...dpd..dpd.....",
    "..oohooooohs.mmm",
    ".oohhooooohsmwww",
    ".oodddoodddomwww",
    ".mwwwwwwwwwmmooo",
    "..mwwwwwwwmooos.",
    "...ddmmmmmdddd..",
  ],
};

interface ColorPath {
  readonly color: string;
  readonly d: string;
}

function compileFoxPosePaths(matrix: readonly string[]): readonly ColorPath[] {
  const byColor = new Map<string, string[]>();
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 16;

  for (let r = 0; r < rows; r += 1) {
    const row = matrix[r] ?? "";
    let c = 0;
    while (c < cols) {
      const ch = row[c];
      if (!ch || ch === ".") {
        c += 1;
        continue;
      }
      const color = FOX_PALETTE[ch];
      if (!color) {
        c += 1;
        continue;
      }
      let end = c + 1;
      while (end < cols && row[end] === ch) end += 1;
      const seg = `M${c} ${r}h${end - c}v1h-${end - c}Z`;
      const existing = byColor.get(color);
      if (existing) existing.push(seg);
      else byColor.set(color, [seg]);
      c = end;
    }
  }

  return Array.from(byColor.entries(), ([color, segs]) => ({ color, d: segs.join("") }));
}

const COMPILED_POSES: Readonly<Record<GlimmerFoxPose, readonly ColorPath[]>> = {
  idle: compileFoxPosePaths(FOX_POSES.idle),
  work: compileFoxPosePaths(FOX_POSES.work),
  cheer: compileFoxPosePaths(FOX_POSES.cheer),
  approval: compileFoxPosePaths(FOX_POSES.approval),
  sleep: compileFoxPosePaths(FOX_POSES.sleep),
};

export interface GlimmerPixelFoxProps {
  readonly pose?: GlimmerFoxPose;
  readonly scale?: number;
  readonly flipX?: boolean;
  readonly accessibilityLabel?: string;
}

/**
 * 16x12 integer-scaled Glimmer pixel fox matching shared-pet.js.
 * Plays only a one-shot 260ms settle hop when entering "cheer" (respecting reduced motion).
 */
function GlimmerPixelFoxImpl(props: GlimmerPixelFoxProps) {
  const pose = props.pose ?? "idle";
  const scale = Math.max(1, Math.round(props.scale ?? 2));
  const width = 16 * scale;
  const height = 12 * scale;
  const paths = COMPILED_POSES[pose];
  const systemReduceMotion = useReduceMotionEnabled();
  const appearancePrefs = useOptionalAppearancePreferences();
  const reduceMotion =
    appearancePrefs?.reduceMotionMode === "on"
      ? true
      : appearancePrefs?.reduceMotionMode === "off"
        ? false
        : systemReduceMotion;
  const hopY = useDerivedValue(() => {
    if (pose !== "cheer" || reduceMotion) return 0;
    return withSequence(
      withTiming(-3, { duration: 110, easing: Easing.out(Easing.cubic) }),
      withTiming(0, { duration: 150, easing: Easing.out(Easing.cubic) }),
    );
  });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hopY.get() }],
  }));

  return (
    <Animated.View
      accessible={Boolean(props.accessibilityLabel)}
      accessibilityLabel={props.accessibilityLabel}
      style={[
        {
          width,
          height,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        },
        animatedStyle,
      ]}
    >
      <View style={{ width, height }}>
        <Svg width={width} height={height} viewBox="0 0 16 12" fill="none">
          {props.flipX ? (
            <G transform="translate(16, 0) scale(-1, 1)">
              {paths.map((entry) => (
                <Path key={entry.color} fill={entry.color} d={entry.d} />
              ))}
            </G>
          ) : (
            paths.map((entry) => <Path key={entry.color} fill={entry.color} d={entry.d} />)
          )}
        </Svg>
      </View>
    </Animated.View>
  );
}

export const GlimmerPixelFox = memo(GlimmerPixelFoxImpl);
