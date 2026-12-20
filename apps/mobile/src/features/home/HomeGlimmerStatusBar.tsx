import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { HomeGlimmerQuotaSummary } from "./HomeGlimmerQuotaCard";
import type { HomeDeviceEnvironment } from "./home-list-machine-labels";

export function HomeGlimmerStatusBar(props: {
  readonly environments: readonly HomeDeviceEnvironment[];
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean;
  readonly onOpenEnvironments?: (() => void) | undefined;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const activeEnvironment =
    (props.selectedEnvironmentId === null
      ? undefined
      : props.environments.find(
          (environment) => environment.environmentId === props.selectedEnvironmentId,
        )) ?? props.environments.find((environment) => environment.connectionState === "connected");
  const host = activeEnvironment?.label.trim() || gt("Offline");
  const isConnected = activeEnvironment?.connectionState === "connected";

  return (
    <View className="mx-4 mt-2 flex-row items-center gap-2 rounded-[16px] bg-card px-3 py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${host}, ${isConnected ? gt("Connected") : gt("Offline")}`}
        onPress={props.onOpenEnvironments}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <View
          className="size-2 rounded-full"
          style={{ backgroundColor: isConnected ? tokens.ok : tokens.bad }}
        />
        <View className="min-w-0 flex-1">
          <AppText numberOfLines={1} className="text-sm font-t3-medium text-foreground">
            {host}
          </AppText>
          <AppText numberOfLines={1} className="text-2xs text-foreground-muted">
            {isConnected ? gt("Connected") : gt("Offline")}
          </AppText>
        </View>
        <SymbolView name="chevron.right" size={13} tintColor={tokens.t3} />
      </Pressable>
      <View className="h-8 w-px" style={{ backgroundColor: tokens.line }} />
      <View className="max-w-[52%] min-w-0 flex-1">
        <HomeGlimmerQuotaSummary
          compactAlert
          visible
          appearance={props.appearance}
          isRainyWindow={props.isRainyWindow}
          selectedEnvironmentId={props.selectedEnvironmentId}
          onOpenUsage={props.onOpenUsage}
        />
      </View>
    </View>
  );
}
