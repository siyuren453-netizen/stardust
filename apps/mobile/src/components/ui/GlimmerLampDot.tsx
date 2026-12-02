import { memo } from "react";
import { View, type ViewStyle } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface GlimmerLampDotProps {
  readonly appearance: MobileThemeAppearance;
  readonly size?: "md" | "sm";
  readonly tone?: "accent" | "ok" | "warn" | "hero" | "hero-warn" | "hero-running";
  readonly style?: ViewStyle;
}

/** Static crisp status dot matching the B-edition Cobalt spec (zero looping animation or glowing halo). */
function GlimmerLampDotImpl(props: GlimmerLampDotProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);
  const isSmall = props.size === "sm";
  const isHeroFramed = props.tone === "hero-warn" || props.tone === "hero-running";
  const coreSize = isHeroFramed ? (isSmall ? 9 : 10) : isSmall ? 7 : 8;
  const dotColor =
    props.tone === "ok"
      ? tokens.ok
      : props.tone === "warn"
        ? tokens.warn
        : props.tone === "hero-warn"
          ? "#FBBF24"
          : props.tone === "hero-running"
            ? tokens.accent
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
          ...(isHeroFramed
            ? {
                borderWidth: 1.5,
                borderColor:
                  props.tone === "hero-warn"
                    ? "rgba(254, 243, 199, 0.92)"
                    : "rgba(255, 255, 255, 0.92)",
              }
            : null),
          flexShrink: 0,
        },
        props.style,
      ]}
    />
  );
}

export const GlimmerLampDot = memo(GlimmerLampDotImpl);
