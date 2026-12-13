import { Platform, View } from "react-native";

import { IPAD_HOME_TITLE_OFFSET } from "../lib/layoutMetrics";
import { NATIVE_WORKSPACE_COLUMNS_SUPPORTED } from "../native/NativeWorkspaceColumns";
import { AppText as Text } from "./ui/AppText";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const BRAND_MAX_FONT_SCALE = 1.4;
const BRAND_NAME = "微光";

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

  const title = (
    <View
      aria-level={1}
      accessibilityLabel={props.accessibilityLabel ?? BRAND_NAME}
      accessible
      role="heading"
      className="flex-row items-center"
      style={[{ marginLeft: titleOffset }, props.fit && { flexShrink: 0 }]}
    >
      <Text
        allowFontScaling={props.allowFontScaling}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
        className="font-t3-bold text-foreground"
        style={{
          fontSize: (props.fit ? 25 : 18.5) * scale,
          lineHeight: Math.round((props.fit ? 31 : 23) * scale),
          letterSpacing: (props.fit ? -0.45 : 0.4) * scale,
          includeFontPadding: false,
        }}
      >
        {BRAND_NAME}
      </Text>
    </View>
  );

  return props.fit ? <View className="min-w-0 flex-1 flex-row items-center">{title}</View> : title;
}
