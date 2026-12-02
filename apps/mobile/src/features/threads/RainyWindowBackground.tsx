import { memo, useEffect, useId, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useGlimmerSkyIntensity } from "../../state/glimmerSkyIntensity";

export interface RainyWindowBackgroundProps {
  readonly appearance: MobileThemeAppearance;
  /** Optional explicit glow opacity (0..1); defaults to live running/online state. */
  readonly intensity?: number;
}

const CONTAINER_STYLE = StyleSheet.absoluteFill;
const GLOW_TRANSITION_MS = 600;

function RainyWindowGlowSvg(props: {
  readonly appearance: MobileThemeAppearance;
  readonly opacity: number;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const tokens = getGlimmerDepthTokens(props.appearance);
  const isDark = tokens.isDark;
  const [animatedOpacity] = useState(() => new Animated.Value(props.opacity));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a single one-shot 600ms opacity transition when task/online state changes
  useEffect(() => {
    const animation = Animated.timing(animatedOpacity, {
      toValue: props.opacity,
      duration: GLOW_TRANSITION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [animatedOpacity, props.opacity]);

  const skyGradientId = `${idPrefix}-glimmer-sky`;
  const [stop0, stop1, stop2, stop3] = tokens.skyStops;

  return (
    <Animated.View pointerEvents="none" style={[CONTAINER_STYLE, { opacity: animatedOpacity }]}>
      {isDark ? (
        <Svg pointerEvents="none" width="100%" height="100%">
          <Defs>
            <RadialGradient id={skyGradientId} cx="20%" cy="0%" rx="112%" ry="46%" fx="20%" fy="0%">
              <Stop offset="0%" stopColor={stop0} stopOpacity={0.72} />
              <Stop offset="36%" stopColor={stop1} stopOpacity={0.56} />
              <Stop offset="68%" stopColor={stop2} stopOpacity={0.32} />
              <Stop offset="100%" stopColor={stop3} stopOpacity={0} />
            </RadialGradient>
          </Defs>

          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${skyGradientId})`} />
        </Svg>
      ) : (
        <Svg
          pointerEvents="none"
          width="100%"
          height="100%"
          viewBox="0 0 390 844"
          preserveAspectRatio="xMidYMin slice"
        >
          <Defs>
            <RadialGradient id={skyGradientId} cx="20%" cy="0%" rx="138%" ry="56%" fx="20%" fy="0%">
              <Stop offset="0%" stopColor={stop0} stopOpacity={0.96} />
              <Stop offset="38%" stopColor={stop1} stopOpacity={0.86} />
              <Stop offset="72%" stopColor={stop2} stopOpacity={0.54} />
              <Stop offset="100%" stopColor={stop3} stopOpacity={0} />
            </RadialGradient>
          </Defs>

          <Rect x="0" y="0" width="390" height="844" fill={`url(#${skyGradientId})`} />
        </Svg>
      )}
    </Animated.View>
  );
}

function LiveGlimmerGlowLayer(props: { readonly appearance: MobileThemeAppearance }) {
  const liveIntensity = useGlimmerSkyIntensity();
  return <RainyWindowGlowSvg appearance={props.appearance} opacity={liveIntensity} />;
}

function RainyWindowBackgroundImpl(props: RainyWindowBackgroundProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[CONTAINER_STYLE, { backgroundColor: tokens.bg }]}
    >
      {props.intensity !== undefined ? (
        <RainyWindowGlowSvg appearance={props.appearance} opacity={props.intensity} />
      ) : (
        <LiveGlimmerGlowLayer appearance={props.appearance} />
      )}
    </View>
  );
}

export const RainyWindowBackground = memo(RainyWindowBackgroundImpl);
export default RainyWindowBackground;
