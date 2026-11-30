import { memo } from "react";
import { Platform, View, type ViewStyle } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface GlimmerLampDotProps {
  readonly appearance: MobileThemeAppearance;
  readonly size?: "md" | "sm";
  readonly style?: ViewStyle;
}

/** Static living-status indicator matching the Teal Glimmer spec (no looping animation). */
function GlimmerLampDotImpl(props: GlimmerLampDotProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);
  const isSmall = props.size === "sm";
  const coreSize = isSmall ? 7 : 8;
  const ringPadding = isSmall ? 3 : 4;
  const outerSize = coreSize + ringPadding * 2;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width: outerSize,
          height: outerSize,
          borderRadius: outerSize / 2,
          backgroundColor: tokens.lampRing,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        },
        Platform.OS === "ios"
          ? {
              shadowColor: tokens.lampGlow,
              shadowOpacity: 0.9,
              shadowRadius: isSmall ? 5 : 7,
              shadowOffset: { width: 0, height: 0 },
            }
          : null,
        props.style,
      ]}
    >
      <View
        style={{
          width: coreSize,
          height: coreSize,
          borderRadius: coreSize / 2,
          backgroundColor: tokens.lamp,
        }}
      />
    </View>
  );
}

export const GlimmerLampDot = memo(GlimmerLampDotImpl);
