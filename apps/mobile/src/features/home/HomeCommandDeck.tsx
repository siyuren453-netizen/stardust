import type { EnvironmentId } from "@t3tools/contracts";
import { View } from "react-native";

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
  readonly activity: Omit<HomeGlimmerHeroSectionProps, "visible">;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}

export function HomeCommandDeck(props: HomeCommandDeckProps) {
  return (
    <View className="mx-4 mt-1 overflow-hidden rounded-2xl bg-card">
      <HomeGlimmerHeroSection {...props.activity} visible={props.visible} />
      <HomeGlimmerStatusBar
        {...props.devices}
        appearance={props.appearance}
        selectedEnvironmentId={props.selectedEnvironmentId}
      />
      <HomeCommandDeckQuota
        environments={props.devices.environments}
        visible={props.visible}
        appearance={props.appearance}
        isRainyWindow={props.isRainyWindow}
        selectedEnvironmentId={props.selectedEnvironmentId}
        onOpenUsage={props.onOpenUsage}
      />
    </View>
  );
}
