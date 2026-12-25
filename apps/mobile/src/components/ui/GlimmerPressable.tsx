import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

const SPRING_CONFIG = {
  damping: 20,
  stiffness: 420,
  mass: 0.55,
  reduceMotion: ReduceMotion.System,
} as const;

export interface GlimmerPressableProps extends Omit<PressableProps, "style" | "children"> {
  readonly children: ReactNode;
  readonly className?: string;
  readonly containerClassName?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly pressScale?: number;
  readonly haptic?: "selection" | "light" | "none";
}

/**
 * UI-thread physical spring press wrapper (`scale: 0.97` default, respects ReduceMotion.System).
 * Never runs looping animations and keeps JS thread free during gesture interaction.
 */
export function GlimmerPressable({
  children,
  className,
  containerClassName,
  style,
  containerStyle,
  pressScale = 0.97,
  haptic = "none",
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: GlimmerPressableProps) {
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!disabled) {
      scale.set(withSpring(pressScale, SPRING_CONFIG));
    }
    onPressIn?.(event);
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    scale.set(withSpring(1, SPRING_CONFIG));
    onPressOut?.(event);
  };

  const handlePress = (event: GestureResponderEvent) => {
    if (!disabled && haptic !== "none") {
      if (haptic === "light") {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      } else {
        void Haptics.selectionAsync().catch(() => undefined);
      }
    }
    onPress?.(event);
  };

  return (
    <Animated.View className={containerClassName} style={[animatedStyle, containerStyle]}>
      <Pressable
        {...rest}
        disabled={disabled}
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        className={className}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
