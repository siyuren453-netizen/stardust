import type { EnvironmentId } from "@t3tools/contracts";
import { StyleSheet, View } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { HomeGlimmerHeroSection, type HomeGlimmerHeroSectionProps } from "./HomeGlimmerHeroSection";
import { HomeCommandDeckQuota } from "./HomeGlimmerQuotaCard";
import { HomeGlimmerStatusBar, type HomeGlimmerStatusBarProps } from "./HomeGlimmerStatusBar";

interface HomeCommandDeckProps {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly visible: boolean;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly devices: Omit<HomeGlimmerStatusBarProps, "selectedEnvironmentId" | "appearance">;
  readonly activity: Omit<HomeGlimmerHeroSectionProps, "appearance" | "visible">;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}

export function HomeCommandDeck(props: HomeCommandDeckProps) {
  const line = props.isRainyWindow ? getGlimmerDepthTokens(props.appearance).line : undefined;

  return (
    <View
      className="mx-4 mt-3 overflow-hidden rounded-[24px] border-border bg-card"
      style={{ borderWidth: StyleSheet.hairlineWidth, ...(line ? { borderColor: line } : {}) }}
    >
      <HomeGlimmerStatusBar
        {...props.devices}
        appearance={props.appearance}
        selectedEnvironmentId={props.selectedEnvironmentId}
      />
      <HomeCommandDeckQuota
        visible={props.visible}
        appearance={props.appearance}
        isRainyWindow={props.isRainyWindow}
        selectedEnvironmentId={props.selectedEnvironmentId}
        onOpenUsage={props.onOpenUsage}
      />
      <HomeGlimmerHeroSection
        {...props.activity}
        appearance={props.appearance}
        visible={props.visible}
      />
    </View>
  );
}
