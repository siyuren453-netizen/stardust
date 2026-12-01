import { memo } from "react";
import { View, type ViewStyle } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface GlimmerLampDotProps {
  readonly appearance: MobileThemeAppearance;
  readonly size?: "md" | "sm";
  readonly tone?: "accent" | "ok" | "hero";
  readonly style?: ViewStyle;
}

/** Static crisp status dot matching the B-edition Cobalt spec (zero looping animation or glowing halo). */
function GlimmerLampDotImpl(props: GlimmerLampDotProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);
  const isSmall = props.size === "sm";
  const coreSize = isSmall ? 7 : 8;
  const dotColor =
    props.tone === "ok"
      ? tokens.ok
      : props.tone === "hero"
        ? "rgba(255, 255, 255, 0.92)"
        : tokens.accent;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width: coreSize,
          height: coreSize,
          borderRadius: coreSize / 2,
          backgroundColor: dotColor,
          flexShrink: 0,
        },
        props.style,
      ]}
    />
  );
}

export const GlimmerLampDot = memo(GlimmerLampDotImpl);
