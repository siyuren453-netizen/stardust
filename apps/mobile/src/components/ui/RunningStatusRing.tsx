import { memo, useEffect, useState } from "react";
import { Animated, Easing, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { useReduceMotionEnabled } from "../../lib/appState";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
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

function RunningStatusRingImpl(props: RunningStatusRingProps) {
  const size = props.size ?? 14;
  const strokeWidth = props.strokeWidth ?? 2;
  const active = props.active ?? true;
  const ringColor = props.color ?? resolveRunningStatusRingColor(props.appearance);
  const reducedMotion = useReduceMotionEnabled();
  const screenActive = useTabScreenActive();
  const animate = shouldAnimateRunningStatusRing({
    active,
    reducedMotion,
    appActive: screenActive,
    focused: screenActive,
  });

  const [rotation] = useState(() => new Animated.Value(0));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives native-driver rotation only while actively running and visible
  useEffect(() => {
    if (!animate) {
      rotation.stopAnimation();
      rotation.setValue(0);
      return undefined;
    }
    rotation.setValue(0);
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      rotation.setValue(0);
    };
  }, [animate, rotation]);

  const spin = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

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
      <Animated.View style={{ width: size, height: size, transform: [{ rotate: spin }] }}>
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
