import { memo, useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface RainyWindowBackgroundProps {
  readonly appearance: MobileThemeAppearance;
}

const CONTAINER_STYLE = StyleSheet.absoluteFill;

function RainyWindowBackgroundImpl(props: RainyWindowBackgroundProps) {
  const idPrefix = useId().replaceAll(":", "");
  const isDark = props.appearance === "dark";

  const baseGradientId = `${idPrefix}-base`;
  const indigoGlowId = `${idPrefix}-indigo-glow`;
  const skyGlowId = `${idPrefix}-sky-glow`;
  const topVignetteId = `${idPrefix}-top-vignette`;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={CONTAINER_STYLE}
    >
      <Svg
        pointerEvents="none"
        width="100%"
        height="100%"
        viewBox="0 0 390 844"
        preserveAspectRatio="xMidYMid slice"
      >
        <Defs>
          <LinearGradient id={baseGradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={isDark ? "#121528" : "#F6F3EC"} />
            <Stop offset="55%" stopColor={isDark ? "#0D1020" : "#F1ECE3"} />
            <Stop offset="100%" stopColor={isDark ? "#0A0C18" : "#EBE5D9"} />
          </LinearGradient>

          <RadialGradient id={indigoGlowId} cx="16%" cy="8%" r="54%">
            <Stop offset="0%" stopColor="#6366F1" stopOpacity={isDark ? 0.24 : 0.08} />
            <Stop offset="48%" stopColor="#6366F1" stopOpacity={isDark ? 0.08 : 0.025} />
            <Stop offset="100%" stopColor="#6366F1" stopOpacity={0} />
          </RadialGradient>

          <RadialGradient id={skyGlowId} cx="88%" cy="12%" r="48%">
            <Stop offset="0%" stopColor="#38BDF8" stopOpacity={isDark ? 0.11 : 0.08} />
            <Stop offset="50%" stopColor="#38BDF8" stopOpacity={isDark ? 0.035 : 0.02} />
            <Stop offset="100%" stopColor="#38BDF8" stopOpacity={0} />
          </RadialGradient>

          <LinearGradient id={topVignetteId} x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0%"
              stopColor={isDark ? "#090B16" : "#FAF7F1"}
              stopOpacity={isDark ? 0.56 : 0.62}
            />
            <Stop
              offset="12%"
              stopColor={isDark ? "#090B16" : "#FAF7F1"}
              stopOpacity={isDark ? 0.22 : 0.24}
            />
            <Stop offset="24%" stopColor={isDark ? "#090B16" : "#FAF7F1"} stopOpacity={0} />
          </LinearGradient>
        </Defs>

        <Rect x="0" y="0" width="390" height="844" fill={`url(#${baseGradientId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${indigoGlowId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${skyGlowId})`} />
        <Rect x="0" y="0" width="390" height="844" fill={`url(#${topVignetteId})`} />
      </Svg>
    </View>
  );
}

export const RainyWindowBackground = memo(RainyWindowBackgroundImpl);
export default RainyWindowBackground;
