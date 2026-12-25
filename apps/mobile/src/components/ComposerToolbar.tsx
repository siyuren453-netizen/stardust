import type { ComponentProps, ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";

import { cn } from "../lib/cn";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { AppText as Text } from "./ui/AppText";
import { SymbolView } from "./ui/AppSymbol";
import { GlimmerPressable } from "./ui/GlimmerPressable";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const COMPOSER_TOOLBAR_GAP = 8;
const COMPOSER_TOOLBAR_FADE_WIDTH = 18;
const COMPOSER_TOOLBAR_SCROLL_EPSILON = 4;
const INLINE_CONTROL_LABEL_ENTERING = FadeIn.duration(160);
export function ComposerInlineControl(props: {
  readonly size?: "regular" | "large";
  readonly compact?: boolean | undefined;
  readonly accessibilityHint?: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly emphasized?: boolean;
  readonly expanded?: boolean;
  /** The control asks for a decision; it stays usable. */
  readonly tone?: "warning";
  readonly icon?: ComponentProps<typeof SymbolView>["name"];
  readonly renderIcon?: (size: number) => ReactNode;
  readonly label: string;
  readonly labelEllipsizeMode?: ComponentProps<typeof Text>["ellipsizeMode"];
  readonly suffix?: ReactNode;
  readonly suffixWidth?: number;
  readonly preserveSuffix?: boolean;
  /** Show only the icon and chevron; the label still names the control for accessibility. */
  readonly iconOnly?: boolean;
  readonly maxWidth?: ViewStyle["maxWidth"];
  readonly onPress?: () => void;
  readonly selected?: boolean;
  readonly static?: boolean;
  readonly chevronDirection?: "down" | "right";
  readonly showChevron?: boolean;
}) {
  const { scale, smallIconSize } = useAndroidControlSizing();
  const reducedMotion = useReducedMotion();
  // Keep the picker anchored to its parent while the editor changes height.
  const animatesLabel = props.iconOnly !== undefined;
  const iconSize = props.size === "large" ? 20 : smallIconSize;
  return (
    <Animated.View
      style={{
        maxWidth: props.maxWidth ?? 190,
        overflow: animatesLabel ? "hidden" : undefined,
      }}
    >
      <Pressable
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityHint={props.accessibilityHint}
        accessibilityRole={props.static ? undefined : "button"}
        accessibilityState={
          props.static
            ? undefined
            : { disabled: props.disabled, selected: props.selected, expanded: props.expanded }
        }
        className={cn(
          "min-h-[44px] flex-row items-center rounded-full active:bg-subtle android:min-h-[48px]",
          props.compact
            ? "min-w-[44px] justify-center gap-1 px-1 android:min-w-[48px]"
            : "gap-2 px-2",
        )}
        disabled={props.disabled || props.static}
        onPress={props.onPress}
        style={{ opacity: props.disabled ? 0.45 : 1 }}
      >
        {props.renderIcon ? (
          <View
            className="size-4 shrink-0 items-center justify-center"
            style={{ width: iconSize, height: iconSize }}
          >
            {props.renderIcon(iconSize)}
          </View>
        ) : props.icon ? (
          <SymbolView
            name={props.icon}
            size={iconSize}
            tintColorClassName={
              props.tone === "warning"
                ? "accent-warning-foreground"
                : props.emphasized || props.selected
                  ? "accent-icon"
                  : "accent-icon-muted"
            }
            type="monochrome"
          />
        ) : null}
        {props.iconOnly ? null : (
          <Animated.View
            className="shrink"
            entering={animatesLabel && !reducedMotion ? INLINE_CONTROL_LABEL_ENTERING : undefined}
          >
            <Text
              className={cn(
                "font-t3-medium",
                props.size === "large" ? "text-base" : "text-sm",
                props.tone === "warning"
                  ? "text-warning-foreground"
                  : props.emphasized || props.selected
                    ? "text-foreground"
                    : "text-foreground-muted",
              )}
              numberOfLines={1}
              adjustsFontSizeToFit={props.compact}
              minimumFontScale={0.86}
              ellipsizeMode={props.labelEllipsizeMode}
            >
              {props.label}
            </Text>
          </Animated.View>
        )}
        {!props.iconOnly && props.suffix ? (
          <View
            className={cn(
              "min-w-0",
              props.preserveSuffix || props.suffixWidth !== undefined ? "shrink-0" : "shrink",
            )}
            style={{ width: props.suffixWidth }}
          >
            {props.suffix}
          </View>
        ) : null}
        {props.showChevron === false ? null : (
          <SymbolView
            name={props.chevronDirection === "right" ? "chevron.right" : "chevron.down"}
            size={Math.round(13 * scale)}
            tintColorClassName="accent-foreground-secondary"
            type="monochrome"
          />
        )}
      </Pressable>
    </Animated.View>
  );
}

export function ComposerToolbarRow(props: {
  readonly children: ReactNode;
  readonly paddingBottom?: number;
  readonly paddingHorizontal?: number;
  readonly paddingTop?: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      className="flex-row items-center gap-1.5"
      style={[
        {
          paddingBottom: props.paddingBottom ?? 8,
          paddingHorizontal: props.paddingHorizontal ?? 6,
          paddingTop: props.paddingTop ?? 8,
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function ComposerToolbarScroller(props: {
  readonly children: ReactNode;
  readonly align?: "start" | "end";
  readonly fadeOpaque?: string;
  readonly fadeTransparent?: string;
  readonly fadeSurface?: "card" | "sheet";
  readonly contentPaddingRight?: number;
}) {
  const metricsRef = useRef({
    contentWidth: 0,
    offsetX: 0,
    viewportWidth: 0,
    showLeftFade: false,
    showRightFade: false,
  });
  const [scrollEdges, setScrollEdges] = useState({
    showLeftFade: false,
    showRightFade: false,
  });

  const updateScrollEdges = useCallback(() => {
    const metrics = metricsRef.current;
    const maxOffset = Math.max(0, metrics.contentWidth - metrics.viewportWidth);
    const showLeftFade = metrics.offsetX > COMPOSER_TOOLBAR_SCROLL_EPSILON;
    const showRightFade = metrics.offsetX < maxOffset - COMPOSER_TOOLBAR_SCROLL_EPSILON;
    if (metrics.showLeftFade === showLeftFade && metrics.showRightFade === showRightFade) {
      return;
    }
    metrics.showLeftFade = showLeftFade;
    metrics.showRightFade = showRightFade;
    setScrollEdges({ showLeftFade, showRightFade });
  }, []);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const viewportWidth = event.nativeEvent.layout.width;
      if (metricsRef.current.viewportWidth === viewportWidth) return;
      metricsRef.current.viewportWidth = viewportWidth;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  const handleContentSizeChange = useCallback(
    (contentWidth: number) => {
      if (metricsRef.current.contentWidth === contentWidth) return;
      metricsRef.current.contentWidth = contentWidth;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetX = event.nativeEvent.contentOffset.x;
      if (Math.abs(metricsRef.current.offsetX - offsetX) < 1) return;
      metricsRef.current.offsetX = offsetX;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  return (
    <View className="relative min-w-0 flex-1">
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        onContentSizeChange={handleContentSizeChange}
        onLayout={handleLayout}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          alignItems: "center",
          flexGrow: props.align === "end" ? 1 : undefined,
          justifyContent: props.align === "end" ? "flex-end" : undefined,
          gap: COMPOSER_TOOLBAR_GAP,
          paddingLeft: 0,
          paddingRight: props.contentPaddingRight ?? 1,
        }}
      >
        {props.children}
      </ScrollView>
      {scrollEdges.showLeftFade ? (
        <View
          className={cn(
            "absolute inset-y-0 left-0",
            props.fadeOpaque === undefined && "bg-linear-to-r to-transparent",
            props.fadeOpaque === undefined &&
              (props.fadeSurface === "sheet" ? "from-sheet" : "from-card"),
          )}
          pointerEvents="none"
          style={{
            width: COMPOSER_TOOLBAR_FADE_WIDTH,
            experimental_backgroundImage:
              props.fadeOpaque === undefined
                ? undefined
                : `linear-gradient(to right, ${props.fadeOpaque} 0%, ${props.fadeTransparent ?? "transparent"} 100%)`,
          }}
        />
      ) : null}
      {scrollEdges.showRightFade ? (
        <View
          className={cn(
            "absolute inset-y-0 right-0",
            props.fadeOpaque === undefined && "bg-linear-to-r from-transparent",
            props.fadeOpaque === undefined &&
              (props.fadeSurface === "sheet" ? "to-sheet" : "to-card"),
          )}
          pointerEvents="none"
          style={{
            width: COMPOSER_TOOLBAR_FADE_WIDTH,
            experimental_backgroundImage:
              props.fadeOpaque === undefined
                ? undefined
                : `linear-gradient(to right, ${props.fadeTransparent ?? "transparent"} 0%, ${props.fadeOpaque} 100%)`,
          }}
        />
      ) : null}
    </View>
  );
}

export function ComposerActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly onPress: () => void;
  readonly variant?: "primary" | "danger";
  // Menu injects onLongPress on Android and onTouchStart/onPress on iOS.
  readonly onLongPress?: PressableProps["onLongPress"];
  readonly onTouchStart?: PressableProps["onTouchStart"];
}) {
  const { scale, smallIconSize } = useAndroidControlSizing();
  const tokens = useGlimmerDepthTokens();
  const circleSize = Math.round((props.size === "large" ? 44 : 36) * scale);
  const fadeIcon = props.disabled === true && props.variant !== "danger";
  const isActivePrimary = props.variant !== "danger" && !props.disabled;
  return (
    <GlimmerPressable
      pressScale={0.93}
      haptic={isActivePrimary ? "light" : "selection"}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center android:size-[48px]"
      style={props.size === "large" ? { width: 62 } : undefined}
      disabled={props.disabled}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      onTouchStart={props.onTouchStart}
    >
      <View
        style={{
          width: circleSize,
          height: circleSize,
          ...(isActivePrimary
            ? {
                backgroundColor: tokens.inv,
                ...(Platform.OS === "ios" && !tokens.isDark
                  ? {
                      shadowColor: tokens.cardShadow.shadowColor,
                      shadowOpacity: 0.16,
                      shadowRadius: 5,
                      shadowOffset: { width: 0, height: 2 },
                    }
                  : null),
              }
            : props.disabled && props.variant !== "danger"
              ? { backgroundColor: tokens.surfaceSubtle }
              : null),
        }}
        className={cn(
          "items-center justify-center overflow-hidden rounded-full",
          props.variant === "danger" && "bg-danger",
        )}
      >
        {/* Fade the icon as one layer: a translucent tint, or opacity on a Tabler icon (which
            copies it onto every path), stacks where the SVG strokes overlap. */}
        <View
          className={fadeIcon ? "opacity-38" : undefined}
          needsOffscreenAlphaCompositing={fadeIcon}
        >
          {isActivePrimary ? (
            <SymbolView
              name={props.icon}
              size={Math.max(20, smallIconSize)}
              weight="semibold"
              tintColor={tokens.invInk}
              type="monochrome"
            />
          ) : (
            <SymbolView
              name={props.icon}
              size={Math.max(20, smallIconSize)}
              weight="semibold"
              tintColorClassName={
                props.variant === "danger" ? "accent-danger-foreground" : "accent-foreground"
              }
              type="monochrome"
            />
          )}
        </View>
      </View>
    </GlimmerPressable>
  );
}

export function ComposerToolbarButton(props: {
  readonly icon?: ComponentProps<typeof SymbolView>["name"];
  readonly iconNode?: ReactNode;
  readonly label?: string;
  readonly accessibilityLabel?: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly maxWidth?: number;
  readonly minWidth?: number;
  readonly onPress?: () => void;
  readonly showChevron?: boolean;
  readonly textTransform?: "none" | "uppercase";
  readonly variant?: "default" | "primary" | "danger";
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const tokens = useGlimmerDepthTokens();
  const variant = props.variant ?? "default";
  const isCircle = !props.label && props.showChevron === false;
  const inked =
    (variant === "primary" && !props.disabled) || (variant === "default" && props.active);
  const iconTintClassName =
    variant === "primary" && props.disabled
      ? "accent-icon-subtle"
      : variant === "danger"
        ? "accent-danger-foreground"
        : "accent-icon";
  const iconTint = inked ? { tintColor: tokens.invInk } : { tintColorClassName: iconTintClassName };

  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityRole="button"
      accessibilityState={props.active === undefined ? undefined : { selected: props.active }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "h-[44px] max-w-[172px] flex-row items-center justify-center rounded-full active:opacity-70 android:h-[48px]",
        isCircle ? "w-[44px] android:w-[48px]" : "gap-2 px-3.5 android:min-w-[48px]",
        !inked &&
          (variant === "primary"
            ? "bg-subtle-strong"
            : variant === "danger"
              ? "bg-danger"
              : "bg-subtle"),
        props.className,
      )}
      style={({ pressed }) => [
        {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: inked
            ? tokens.inv
            : variant === "danger"
              ? tokens.statusErrorBg
              : tokens.hairline,
          ...(inked ? { backgroundColor: tokens.inv } : null),
          maxWidth: props.maxWidth,
          minWidth:
            Platform.OS === "android" && props.minWidth !== undefined
              ? Math.max(48, props.minWidth)
              : props.minWidth,
          opacity: props.disabled ? 0.55 : pressed ? 0.72 : 1,
        },
        props.style,
      ]}
    >
      {props.iconNode ? (
        <View className="h-4 w-4 items-center justify-center">{props.iconNode}</View>
      ) : props.icon ? (
        <SymbolView name={props.icon} size={16} {...iconTint} type="monochrome" />
      ) : null}
      {props.label ? (
        <Text
          className={cn(
            "shrink text-center text-sm font-t3-semibold",
            !inked &&
              (variant === "primary" && props.disabled
                ? "text-foreground-muted"
                : "text-foreground"),
          )}
          ellipsizeMode="tail"
          numberOfLines={1}
          style={{
            textTransform: props.textTransform ?? "none",
            ...(inked ? { color: tokens.invInk } : null),
          }}
        >
          {props.label}
        </Text>
      ) : null}
      {props.showChevron === false ? null : (
        <SymbolView name="chevron.down" size={11} {...iconTint} type="monochrome" />
      )}
    </Pressable>
  );
}
