import { createContext, use, type ComponentProps } from "react";
import { Platform, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { NativeScrollView as ScrollView } from "../../native/NativeScrollViewMarker";

const DEFAULT_MAX_CONTENT_WIDTH = 720;

export const ScreenScrollViewBottomInset = createContext(0);
/**
 * The screen's surface class. UIKit's scroll-edge material under the header takes the scroll
 * view's own color; a clear scroll view gets the system's near-white bar over the screen's surface.
 */
export const ScreenScrollViewSurface = createContext<string | undefined>(undefined);

export interface ScreenScrollViewProps extends ComponentProps<typeof ScrollView> {
  /** Caps and centers vertical scroll content on wide screens (iPad / tablet); pass `null` to fill full width. */
  readonly maxContentWidth?: number | null;
}

export function ScreenScrollView({
  maxContentWidth = DEFAULT_MAX_CONTENT_WIDTH,
  ...props
}: ScreenScrollViewProps) {
  const bottomInset = use(ScreenScrollViewBottomInset);
  const surface = use(ScreenScrollViewSurface);
  const insets = useSafeAreaInsets();
  const isVertical = !props.horizontal;

  const iosHorizontalSafeInset =
    Platform.OS === "ios" &&
    isVertical &&
    props.contentInsetAdjustmentBehavior === "never" &&
    (insets.left > 0 || insets.right > 0);
  const nextContentInset =
    Platform.OS === "ios" && (bottomInset > 0 || iosHorizontalSafeInset)
      ? {
          ...props.contentInset,
          ...(bottomInset > 0 ? { bottom: (props.contentInset?.bottom ?? 0) + bottomInset } : null),
          ...(iosHorizontalSafeInset && insets.left > 0
            ? { left: (props.contentInset?.left ?? 0) + insets.left }
            : null),
          ...(iosHorizontalSafeInset && insets.right > 0
            ? { right: (props.contentInset?.right ?? 0) + insets.right }
            : null),
        }
      : props.contentInset;

  const androidHorizontalSafePadding =
    Platform.OS !== "ios" && isVertical && (insets.left > 0 || insets.right > 0);
  const flatContentStyle = androidHorizontalSafePadding
    ? StyleSheet.flatten(props.contentContainerStyle)
    : undefined;
  const horizontalSafePaddingStyle = androidHorizontalSafePadding
    ? {
        ...(insets.left > 0
          ? {
              paddingLeft:
                (typeof flatContentStyle?.paddingLeft === "number"
                  ? flatContentStyle.paddingLeft
                  : typeof flatContentStyle?.paddingHorizontal === "number"
                    ? flatContentStyle.paddingHorizontal
                    : 0) + insets.left,
            }
          : null),
        ...(insets.right > 0
          ? {
              paddingRight:
                (typeof flatContentStyle?.paddingRight === "number"
                  ? flatContentStyle.paddingRight
                  : typeof flatContentStyle?.paddingHorizontal === "number"
                    ? flatContentStyle.paddingHorizontal
                    : 0) + insets.right,
            }
          : null),
      }
    : null;

  const centeredWidthStyle =
    isVertical && maxContentWidth !== null
      ? {
          width: "100%" as const,
          maxWidth: maxContentWidth,
          alignSelf: "center" as const,
        }
      : null;

  return (
    <ScrollView
      {...props}
      className={Platform.OS === "ios" && surface ? cn(surface, props.className) : props.className}
      contentInset={nextContentInset}
      contentContainerStyle={[
        props.contentContainerStyle,
        centeredWidthStyle,
        horizontalSafePaddingStyle,
      ]}
    />
  );
}
