import { NavigationContext } from "@react-navigation/native";
import { memo, use, useEffect, useSyncExternalStore } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";

import { useAppActive } from "../../lib/appState";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import {
  resolveRunningStatusRingColor,
  shouldAnimateRunningStatusRing,
} from "./runningStatusRingState";

export { resolveRunningStatusRingColor, shouldAnimateRunningStatusRing };

export interface RunningStatusRingProps {
  readonly appearance: MobileThemeAppearance;
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly active?: boolean;
  readonly color?: string;
  readonly accessibilityLabel?: string;
}

function useOptionalScreenFocused(): boolean {
  const navigation = use(NavigationContext);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!navigation?.addListener) return () => undefined;
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => (navigation?.isFocused ? navigation.isFocused() : true),
    () => true,
  );
}

function RunningStatusRingImpl(props: RunningStatusRingProps) {
  const size = props.size ?? 14;
  const strokeWidth = props.strokeWidth ?? 2;
  const active = props.active ?? true;
  const ringColor = props.color ?? resolveRunningStatusRingColor(props.appearance);
  const reducedMotion = useReducedMotion();
  const appActive = useAppActive();
  const focused = useOptionalScreenFocused();
  const animate = shouldAnimateRunningStatusRing({
    active,
    reducedMotion,
    appActive,
    focused,
  });

  const rotation = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated UI-thread rotation only while actively running and visible
  useEffect(() => {
    if (animate) {
      rotation.set(0);
      rotation.set(
        withRepeat(withTiming(360, { duration: 1000, easing: Easing.linear }), -1, false),
      );
      return () => {
        cancelAnimation(rotation);
      };
    }
    cancelAnimation(rotation);
    rotation.set(0);
    return undefined;
  }, [animate, rotation]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const center = size / 2;
  const radius = Math.max(1, (size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;

  return (
    <View
      accessible={Boolean(props.accessibilityLabel)}
      accessibilityRole={props.accessibilityLabel ? "progressbar" : undefined}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityLabel ? { busy: active } : undefined}
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Animated.View style={[{ width: size, height: size }, animatedStyle]}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={ringColor}
            strokeOpacity={0.22}
            strokeWidth={strokeWidth}
            fill="none"
          />
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={ringColor}
            strokeWidth={strokeWidth}
            strokeDasharray={[circumference * 0.72, circumference * 0.28]}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

export const RunningStatusRing = memo(RunningStatusRingImpl);
