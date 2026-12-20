import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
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
import { cn } from "../../lib/cn";

export function HomePhoneLocalQuickBar(props: {
  readonly onOpenSetup: () => void;
  readonly onStartLocalChat?: (() => void) | undefined;
}) {
  const gt = useGT();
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

  const dotClass = settings.emergencyStopped
    ? "bg-danger-foreground"
    : localReady || remoteConnected
      ? "bg-adaptive-emerald-600-400"
      : "bg-foreground-muted";

  const startChat = hasConfiguredModels ? props.onStartLocalChat : undefined;
  const canStartLocalChat = startChat !== undefined;

  return (
    <View className="mt-3 rounded-[16px] bg-card px-4 py-3">
      <View className="flex-row flex-wrap items-center gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("On-Device & Phone Control")}
          accessibilityValue={{ text: subtitle }}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            props.onOpenSetup();
          }}
          className="min-h-[48px] basis-48 grow shrink flex-row items-center gap-2.5 active:opacity-75"
        >
          <View className="size-8 shrink-0 items-center justify-center rounded-[10px] bg-subtle">
            <SymbolView name="iphone" size={18} tintColorClassName="accent-icon-muted" />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-1.5">
              <View className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
              <AppText className="min-w-0 shrink text-sm font-t3-medium text-foreground">
                {gt("On-Device & Phone Control")}
              </AppText>
            </View>
            <AppText textRole="caption" className="text-foreground-muted">
              {subtitle}
            </AppText>
          </View>
          {!canStartLocalChat ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          ) : null}
        </Pressable>

        {canStartLocalChat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Chat locally")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onStartLocalChat?.();
            }}
            className="min-h-[44px] max-w-full items-center justify-center rounded-[12px] bg-primary/10 px-3 py-1.5 active:opacity-80"
          >
            <AppText className="text-center text-sm font-t3-medium text-primary-text">
              {gt("Chat locally")}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
