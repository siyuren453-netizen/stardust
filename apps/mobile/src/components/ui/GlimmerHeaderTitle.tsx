import { Platform, View } from "react-native";

import type { MobileThemeAppearance } from "../../lib/mobileTheme";

import { getGlimmerHeaderTitleStyle } from "../../lib/glimmerDepthSurface";
import { brandTitleOffset } from "../CompactBrandTitle";
import { AppText as Text } from "./AppText";

const HEADER_TITLE_MAX_FONT_SCALE = 1.25;

/**
 * Single-row Rainy Window page title rendered inside the native navigation bar on iOS and the
 * Material TopAppBar on Android so the title shares one balanced top row with trailing actions.
 */
export function GlimmerHeaderTitle(props: {
  readonly title: string;
  readonly appearance: MobileThemeAppearance;
  readonly accessibilityLabel?: string;
  readonly fit?: boolean;
}) {
  const titleOffset = brandTitleOffset();
  const heading = (
    <View
      aria-level={1}
      accessibilityLabel={props.accessibilityLabel ?? props.title}
      accessible
      role="heading"
      className="flex-row items-center"
      style={{
        marginLeft: Platform.OS === "ios" ? titleOffset + 4 : 4,
        minWidth: 0,
        flexShrink: 1,
      }}
    >
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={HEADER_TITLE_MAX_FONT_SCALE}
        style={getGlimmerHeaderTitleStyle(props.appearance)}
        adjustsFontSizeToFit
      >
        {props.title}
      </Text>
    </View>
  );

  return props.fit ? (
    <View className="min-w-0 flex-1 flex-row items-center">{heading}</View>
  ) : (
    heading
  );
}
