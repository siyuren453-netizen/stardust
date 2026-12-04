import { memo } from "react";
import { StyleSheet, View } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface RainyWindowBackgroundProps {
  readonly appearance: MobileThemeAppearance;
  /** Retained for caller compatibility; graphite theme renders a clean solid surface. */
  readonly intensity?: number;
}

const CONTAINER_STYLE = StyleSheet.absoluteFill;

function RainyWindowBackgroundImpl(props: RainyWindowBackgroundProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[CONTAINER_STYLE, { backgroundColor: tokens.bg }]}
    />
  );
}

export const RainyWindowBackground = memo(RainyWindowBackgroundImpl);
export default RainyWindowBackground;
