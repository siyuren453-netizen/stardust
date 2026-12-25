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
  readonly visible: boolean;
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
        )) ??
    props.environments.find((environment) => environment.connectionState === "connected") ??
    props.environments.find(
      (environment) =>
        environment.connectionState === "connecting" ||
        environment.connectionState === "reconnecting",
    ) ??
    props.environments[0];
  const host = activeEnvironment?.label.trim() || gt("Offline");
  const isConnected = activeEnvironment?.connectionState === "connected";
  const isReconnecting =
    activeEnvironment?.connectionState === "connecting" ||
    activeEnvironment?.connectionState === "reconnecting";
  const statusLabel = isConnected
    ? gt("Connected")
    : isReconnecting
      ? gt("Reconnecting…")
      : gt("Offline");
  const dotColor = isConnected ? tokens.ok : isReconnecting ? tokens.warn : tokens.bad;
  const statusTextColor = isConnected ? tokens.ok : isReconnecting ? tokens.warn : tokens.t2;

  return (
    <View className="mx-4 mt-2 overflow-hidden rounded-[16px] bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${host}, ${statusLabel}`}
        onPress={props.onOpenEnvironments}
        className="min-h-11 flex-row items-center gap-2 px-3 active:opacity-70"
      >
        <View className="size-2 rounded-full" style={{ backgroundColor: dotColor }} />
        <AppText
          numberOfLines={1}
          className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
        >
          {host}
        </AppText>
        <AppText className="text-xs font-t3-medium" style={{ color: statusTextColor }}>
          {statusLabel}
        </AppText>
        <SymbolView name="chevron.right" size={13} tintColor={tokens.t3} />
      </Pressable>
      <View className="mx-3 h-[0.5px]" style={{ backgroundColor: tokens.line }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Usage")}
        onPress={() => activeEnvironment && props.onOpenUsage?.(activeEnvironment.environmentId)}
        disabled={!activeEnvironment || !props.onOpenUsage}
        className="min-h-11 flex-row items-center gap-2 px-3 active:opacity-70"
      >
        <AppText className="text-sm text-foreground-secondary">{gt("Remaining quota")}</AppText>
        <View className="min-w-0 flex-1 items-end">
          <HomeGlimmerQuotaSummary
            compactAlert
            fallbackLabel={gt("Details")}
            visible={props.visible}
            appearance={props.appearance}
            isRainyWindow={props.isRainyWindow}
            selectedEnvironmentId={props.selectedEnvironmentId}
            onOpenUsage={undefined}
          />
        </View>
      </Pressable>
    </View>
  );
}
