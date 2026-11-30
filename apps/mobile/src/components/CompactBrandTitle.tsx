import { Platform, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { NATIVE_WORKSPACE_COLUMNS_SUPPORTED } from "../native/NativeWorkspaceColumns";
import { IPAD_HOME_TITLE_OFFSET } from "../lib/layoutMetrics";
import { AppText as Text } from "./ui/AppText";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const BRAND_MAX_FONT_SCALE = 1.4;
const BRAND_NAME = "微光";
const ThemedPath = withUniwind(Path);

function GlimmerGlyph(props: { readonly size: number }) {
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 24 24" accessibilityElementsHidden>
      <ThemedPath
        d="M10.5 3.5L12.1 8.4L17 10L12.1 11.6L10.5 16.5L8.9 11.6L4 10L8.9 8.4L10.5 3.5ZM18 13.5L18.9 16.1L21.5 17L18.9 17.9L18 20.5L17.1 17.9L14.5 17L17.1 16.1L18 13.5Z"
        colorClassName="accent-primary"
        fill="currentColor"
      />
    </Svg>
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
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isRainyWindow = themeId === "rainy-window";
  const badgeSize = Math.round(26 * scale);
  const badgeSurface = isDark
    ? isRainyWindow
      ? {
          backgroundColor: "rgba(99, 114, 214, 0.2)",
          borderColor: "rgba(170, 184, 232, 0.26)",
        }
      : {
          backgroundColor: "rgba(129, 140, 248, 0.15)",
          borderColor: "rgba(165, 180, 252, 0.22)",
        }
    : isRainyWindow
      ? {
          backgroundColor: "rgba(99, 102, 241, 0.11)",
          borderColor: "rgba(99, 102, 241, 0.2)",
        }
      : {
          backgroundColor: "rgba(99, 102, 241, 0.1)",
          borderColor: "rgba(99, 102, 241, 0.18)",
        };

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
          gap: Math.round((Platform.OS === "android" ? 6 : 7) * scale),
        },
        props.fit && { flexShrink: 0 },
      ]}
    >
      <View
        className="items-center justify-center"
        style={{
          width: badgeSize,
          height: badgeSize,
          borderRadius: Math.round(9 * scale),
          borderWidth: 1,
          ...badgeSurface,
        }}
      >
        <GlimmerGlyph size={Math.round(15 * scale)} />
      </View>
      <Text
        allowFontScaling={props.allowFontScaling}
        maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
        className="font-t3-bold text-foreground"
        style={{
          fontSize: 19 * scale,
          lineHeight: Math.round(24 * scale),
          letterSpacing: 0.3 * scale,
          includeFontPadding: false,
        }}
      >
        {BRAND_NAME}
      </Text>
    </View>
  );

  return props.fit ? <View className="min-w-0 flex-1 flex-row items-center">{title}</View> : title;
}
