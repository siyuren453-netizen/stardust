import * as Haptics from "expo-haptics";
import { useState } from "react";
import { I18nManager, Platform, Pressable, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";

import { AppText } from "./AppText";
import { segmentedControlColors } from "./segmentedControlColors";
import type { SegmentedControlProps } from "./SegmentedControl.types";
import { useControlTheme } from "./useControlTheme";

export type { SegmentedControlProps } from "./SegmentedControl.types";

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { colorScheme, colors, themeId } = useControlTheme();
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
  const horizontalInset = 4 + trackBorderWidth;
  const segmentWidth = props.options.length
    ? Math.max(0, width - horizontalInset * 2) / props.options.length
    : 0;
  const direction = I18nManager.isRTL ? -1 : 1;
  // The index animates, not the offset, so a resize moves the selection without sliding it.
  const selectedPosition = useDerivedValue(() => {
    if (reduceMotion) return selectedIndex;
    return withTiming(selectedIndex, { duration: 160 });
  });
  const selectionStyle = useAnimatedStyle(() => ({
    width: segmentWidth,
    transform: [{ translateX: selectedPosition.value * segmentWidth * direction }],
  }));
  const minHeight = Platform.OS === "android" ? 48 : 44;
  const trackRadius = 999;
  const thumbRadius = 999;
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
        className="flex-row p-1"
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
            className="absolute bottom-[3px] start-[3px] top-1"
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
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => handleSelect(option.value)}
              className="flex-1 items-center justify-center px-2 py-1 active:opacity-70"
              style={{ minHeight: minHeight - horizontalInset * 2, borderRadius: thumbRadius }}
            >
              <AppText
                textRole={props.size === "compact" ? "label" : "footnote"}
                className="text-center font-t3-medium"
                style={{ color: selected ? selectedTextColor : mutedColor }}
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
