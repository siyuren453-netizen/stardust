import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import {
  getPhoneControlBridgeStatus,
  subscribePhoneControlBridgeStatus,
} from "../../custom/phoneControl/phoneControlBridge";
import {
  getPhoneControlSettings,
  subscribePhoneControlSettings,
} from "../../custom/phoneControl/phoneControlSettings";
import {
  getLocalProvidersSnapshot,
  subscribeLocalProviders,
} from "../../custom/phoneLocal/phoneLocalDb";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

export function HomePhoneLocalQuickBar(props: {
  readonly onOpenSetup: () => void;
  readonly onStartLocalChat?: (() => void) | undefined;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const fallback = getGlimmerDepthTokens(tokens.isDark ? "dark" : "light");
  const settings = useSyncExternalStore(
    subscribePhoneControlSettings,
    getPhoneControlSettings,
    getPhoneControlSettings,
  );
  const providers = useSyncExternalStore(
    subscribeLocalProviders,
    getLocalProvidersSnapshot,
    getLocalProvidersSnapshot,
  );
  const bridgeStatus = useSyncExternalStore(
    subscribePhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
  );

  const readyProviderCount = providers.filter(
    (item) => item.enabled && item.models.length > 0,
  ).length;
  const localReady = settings.localRuntimeEnabled && readyProviderCount > 0;
  const hasConfiguredModels = readyProviderCount > 0;
  const remoteConnected =
    !settings.emergencyStopped && settings.remoteControlEnabled && bridgeStatus.activeHostCount > 0;

  const subtitle = settings.emergencyStopped
    ? gt("Emergency Stop active · Tap to resume")
    : !hasConfiguredModels
      ? gt("Not configured · Tap for 1-step setup")
      : !settings.localRuntimeEnabled
        ? gt("{count} local provider(s) · Tap Chat to enable", { count: readyProviderCount })
        : remoteConnected
          ? gt("{count} local provider(s) · PC remote active", { count: readyProviderCount })
          : settings.remoteControlEnabled
            ? gt("{count} local provider(s) · Waiting for PC", { count: readyProviderCount })
            : gt("{count} local provider(s) · No PC needed", { count: readyProviderCount });

  const iconTint = settings.emergencyStopped
    ? (tokens.bad ?? fallback.bad)
    : localReady || remoteConnected
      ? (tokens.ok ?? fallback.ok)
      : (tokens.t2 ?? fallback.t2);

  const startChat = hasConfiguredModels ? props.onStartLocalChat : undefined;
  const canStartLocalChat = startChat !== undefined;

  return (
    <View
      className="mt-3 rounded-[20px] px-4 py-3"
      style={{
        backgroundColor: tokens.silkCardBg ?? fallback.silkCardBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.silkCardBorder ?? fallback.silkCardBorder,
        borderCurve: "continuous",
      }}
    >
      <View className="flex-row flex-wrap items-center gap-2.5">
        <GlimmerPressable
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={gt("On-Device & Phone Control")}
          accessibilityValue={{ text: subtitle }}
          onPress={props.onOpenSetup}
          containerStyle={{ flexGrow: 1, flexShrink: 1, flexBasis: 192 }}
          className="min-h-[48px] flex-row items-center gap-2.5"
        >
          <SymbolView name="iphone" size={20} tintColor={iconTint} />
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText className="min-w-0 shrink text-sm font-t3-medium text-foreground">
              {gt("On-Device & Phone Control")}
            </AppText>
            <AppText textRole="caption" className="text-foreground-muted">
              {subtitle}
            </AppText>
          </View>
          {!canStartLocalChat ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          ) : null}
        </GlimmerPressable>

        {canStartLocalChat ? (
          <GlimmerPressable
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel={gt("Chat locally")}
            onPress={() => props.onStartLocalChat?.()}
            className="min-h-[44px] max-w-full items-center justify-center rounded-full bg-primary/12 px-3.5 py-1.5"
          >
            <AppText className="text-center text-sm font-t3-medium text-primary-text">
              {gt("Chat locally")}
            </AppText>
          </GlimmerPressable>
        ) : null}
      </View>
    </View>
  );
}
