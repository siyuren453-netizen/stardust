import * as Haptics from "expo-haptics";
import { useState } from "react";
import { I18nManager, Platform, Pressable, View, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText } from "./AppText";
import { segmentedControlColors } from "./segmentedControlColors";
import type { SegmentedControlProps } from "./SegmentedControl.types";
import { useControlTheme } from "./useControlTheme";

export type { SegmentedControlProps } from "./SegmentedControl.types";

const GLASS_SPRING_CONFIG = {
  damping: 24,
  stiffness: 320,
  mass: 0.75,
} as const;

const DARK_THUMB_SHADOW: ViewStyle = {
  shadowColor: "#000000",
  shadowOpacity: 0.18,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
};

const LIGHT_THUMB_SHADOW: ViewStyle = {
  shadowColor: "#000000",
  shadowOpacity: 0.12,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
};

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { colorScheme, colors, themeId } = useControlTheme();
  const isRainyWindow = themeId === "rainy-window";
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const { width } = layout;
  const reduceMotion = useReducedMotion();
  const selectedIndex = props.options.findIndex((option) => option.value === props.selected);
  const {
    trackColor,
    selectedColor,
    selectedTextColor,
    mutedColor,
    trackBorderColor,
    selectedBorderColor,
    selectedTopHighlightColor,
  } = segmentedControlColors(colors, colorScheme, props.variant, Platform.OS, themeId);
  const trackBorderWidth = trackBorderColor ? 1 : 0;
  const horizontalInset = 3 + trackBorderWidth;
  const segmentWidth = props.options.length
    ? Math.max(0, width - horizontalInset * 2) / props.options.length
    : 0;
  const direction = I18nManager.isRTL ? -1 : 1;
  // The index animates, not the offset, so a resize moves the selection without sliding it.
  const selectedPosition = useDerivedValue(() => {
    if (reduceMotion) return selectedIndex;
    if (isRainyWindow) return withSpring(selectedIndex, GLASS_SPRING_CONFIG);
    return withTiming(selectedIndex, { duration: 160 });
  });
  const selectionStyle = useAnimatedStyle(() => ({
    width: segmentWidth,
    transform: [{ translateX: selectedPosition.value * segmentWidth * direction }],
  }));
  const isCompact = props.size === "compact";
  const minHeight = isCompact ? 32 : isRainyWindow ? 36 : Platform.OS === "android" ? 40 : 36;
  const trackRadius = isRainyWindow ? (isCompact ? 16 : 18) : 999;
  const thumbRadius = isRainyWindow ? (isCompact ? 13 : 15) : 999;
  const thumbShadow = isRainyWindow
    ? colorScheme === "dark"
      ? DARK_THUMB_SHADOW
      : LIGHT_THUMB_SHADOW
    : undefined;
  const handleSelect = (value: Value) => {
    if (value !== props.selected && (Platform.OS === "ios" || Platform.OS === "android")) {
      void Haptics.selectionAsync().catch(() => {});
    }
    props.onSelect(value);
  };

  return (
    <View collapsable={false} className={props.className}>
      <View
        onLayout={(event) => setLayout(event.nativeEvent.layout)}
        className="flex-row p-[3px]"
        style={{
          minHeight,
          borderRadius: trackRadius,
          backgroundColor: trackColor,
          ...(trackBorderColor ? { borderWidth: 1, borderColor: trackBorderColor } : {}),
        }}
      >
        {selectedIndex >= 0 && width > 0 ? (
          <Animated.View
            pointerEvents="none"
            className="absolute bottom-[3px] start-[3px] top-[3px]"
            style={[
              {
                borderRadius: thumbRadius,
                backgroundColor: selectedColor,
                ...(selectedBorderColor || selectedTopHighlightColor
                  ? {
                      borderWidth: 1,
                      borderColor: selectedBorderColor ?? "transparent",
                      ...(selectedTopHighlightColor
                        ? { borderTopColor: selectedTopHighlightColor }
                        : {}),
                    }
                  : {}),
              },
              thumbShadow,
              selectionStyle,
            ]}
          />
        ) : null}
        {props.options.map((option) => {
          const selected = option.value === props.selected;
          return (
            <Pressable
              key={`${typeof option.value}:${option.value}`}
              accessibilityRole={props.role ?? "button"}
              accessibilityLabel={option.accessibilityLabel ?? option.label}
              accessibilityState={{ selected }}
              onPress={() => handleSelect(option.value)}
              className="flex-1 items-center justify-center px-2 py-1 active:opacity-70"
              style={{ minHeight: minHeight - horizontalInset * 2, borderRadius: thumbRadius }}
            >
              <AppText
                numberOfLines={1}
                textRole="footnote"
                className={
                  isRainyWindow
                    ? selected
                      ? "font-t3-semibold"
                      : "font-t3-medium"
                    : selected
                      ? "font-t3-bold"
                      : "font-t3-medium"
                }
                style={[
                  { color: selected ? selectedTextColor : mutedColor },
                  isRainyWindow
                    ? {
                        fontSize: isCompact ? 13 : 14,
                        lineHeight: isCompact ? 18 : 20,
                      }
                    : null,
                ]}
              >
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
