import { useId } from "react";
import { Platform, View } from "react-native";
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { IPAD_HOME_TITLE_OFFSET } from "../lib/layoutMetrics";
import { NATIVE_WORKSPACE_COLUMNS_SUPPORTED } from "../native/NativeWorkspaceColumns";
import { AppText as Text } from "./ui/AppText";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const BRAND_MAX_FONT_SCALE = 1.4;
const BRAND_NAME = "微光";

function GlimmerBadge(props: {
  readonly size: number;
  readonly borderRadius: number;
  readonly isDark: boolean;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const bgGradientId = `${idPrefix}-bg`;
  const sheenGradientId = `${idPrefix}-sheen`;

  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        borderRadius: props.borderRadius,
        backgroundColor: props.isDark ? "#567DF8" : "#4C7BF4",
        shadowColor: "#4F46E5",
        shadowOpacity: props.isDark ? 0.36 : 0.22,
        shadowRadius: props.isDark ? 8 : 6,
        shadowOffset: { width: 0, height: props.isDark ? 3 : 2 },
        elevation: props.isDark ? 3 : 2,
      }}
    >
      <View
        className="overflow-hidden border-continuous"
        style={{
          width: props.size,
          height: props.size,
          borderRadius: props.borderRadius,
        }}
      >
        <Svg width={props.size} height={props.size} viewBox="0 0 28 28" accessibilityElementsHidden>
          <Defs>
            <LinearGradient id={bgGradientId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor={props.isDark ? "#6366F1" : "#5B5CE6"} />
              <Stop offset="56%" stopColor={props.isDark ? "#567DF8" : "#4C7BF4"} />
              <Stop offset="100%" stopColor={props.isDark ? "#38BDF8" : "#2CB5EC"} />
            </LinearGradient>
            <LinearGradient id={sheenGradientId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={props.isDark ? 0.26 : 0.3} />
              <Stop offset="55%" stopColor="#FFFFFF" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="28" height="28" fill={`url(#${bgGradientId})`} />
          <Rect x="0" y="0" width="28" height="28" fill={`url(#${sheenGradientId})`} />
          <G transform="translate(3.1, 3.7) scale(0.86)">
            <Path
              d="M10.5 3.5L12.1 8.4L17 10L12.1 11.6L10.5 16.5L8.9 11.6L4 10L8.9 8.4L10.5 3.5Z"
              fill="#FFFFFF"
            />
            <Path
              d="M18 13.5L18.9 16.1L21.5 17L18.9 17.9L18 20.5L17.1 17.9L14.5 17L17.1 16.1L18 13.5Z"
              fill="#FFFFFF"
              fillOpacity={0.9}
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}

export function brandTitleOffset(): number {
  if (Platform.OS !== "ios") return 0;
  return Platform.isPad && !NATIVE_WORKSPACE_COLUMNS_SUPPORTED ? IPAD_HOME_TITLE_OFFSET : 0;
}

export function CompactBrandTitle(
  props: {
    readonly allowFontScaling?: boolean;
    readonly accessibilityLabel?: string;
    readonly fit?: boolean;
  } = {},
) {
  const titleOffset = brandTitleOffset();
  const { scale } = useAndroidControlSizing();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const badgeSize = Math.round(27 * scale);
  const badgeRadius = Math.round(9 * scale);

  const title = (
    <View
      aria-level={1}
      accessibilityLabel={props.accessibilityLabel ?? BRAND_NAME}
      accessible
      role="heading"
      className="flex-row items-center"
      style={[
        {
          marginLeft: titleOffset,
          gap: Math.round((Platform.OS === "android" ? 8 : 8.5) * scale),
        },
        props.fit && { flexShrink: 0 },
      ]}
    >
      <GlimmerBadge size={badgeSize} borderRadius={badgeRadius} isDark={isDark} />
      <Text
        allowFontScaling={props.allowFontScaling}
        maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
        className="font-t3-bold text-foreground"
        style={{
          fontSize: 18.5 * scale,
          lineHeight: Math.round(23 * scale),
          letterSpacing: 0.4 * scale,
          includeFontPadding: false,
        }}
      >
        {BRAND_NAME}
      </Text>
    </View>
  );

  return props.fit ? <View className="min-w-0 flex-1 flex-row items-center">{title}</View> : title;
}
