import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Platform, Pressable, View, type ViewStyle } from "react-native";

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
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

function quickBarSurfaceStyle(
  appearance: MobileThemeAppearance,
  lineColor?: string | undefined,
): ViewStyle {
  const isDark = appearance === "dark";
  return {
    borderWidth: 0.5,
    borderColor: lineColor ?? (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 19, 24, 0.06)"),
    ...(Platform.OS === "ios"
      ? {
          shadowColor: isDark ? "#000000" : "#0F172A",
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: isDark ? 0.24 : 0.05,
          shadowRadius: 10,
        }
      : { elevation: 1 }),
  };
}

export function HomePhoneLocalQuickBar(props: {
  readonly chipStyle?: ViewStyle | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly isRainyWindow?: boolean | undefined;
  readonly compactMargin?: boolean | undefined;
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
      : "bg-primary";

  const appearance = props.appearance ?? "light";
  const tokens = props.isRainyWindow ? getGlimmerDepthTokens(appearance) : null;
  const surfaceStyle = quickBarSurfaceStyle(appearance, tokens?.line);
  const startChat = hasConfiguredModels ? props.onStartLocalChat : undefined;
  const canStartLocalChat = startChat !== undefined;

  if (props.chipStyle) {
    const device = Platform.select({
      ios: "iPhone",
      android: "Android",
      default: gt("Phone Local"),
    });
    const action = startChat ? gt("Chat locally") : gt("Quick setup");
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${device}, ${action}`}
        accessibilityActions={[{ name: "longpress", label: gt("On-Device & Phone Control") }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "longpress") props.onOpenSetup();
        }}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          (startChat ?? props.onOpenSetup)();
        }}
        onLongPress={props.onOpenSetup}
        className="min-h-[56px] justify-center gap-1 rounded-[16px] px-2 py-2 active:opacity-70"
        style={props.chipStyle}
      >
        <View className="flex-row items-center gap-1.5">
          <View
            className={cn(
              "size-[7px] shrink-0 rounded-full",
              localReady || remoteConnected
                ? "bg-adaptive-emerald-600-400"
                : startChat
                  ? "bg-primary"
                  : "bg-foreground-muted",
            )}
          />
          <AppText
            numberOfLines={1}
            className="min-w-0 shrink text-sm font-t3-semibold text-foreground"
          >
            {device}
          </AppText>
        </View>
        <View className="flex-row items-center gap-1 ps-3">
          <AppText numberOfLines={1} className="shrink text-[12px] leading-4 text-primary-text">
            {action}
          </AppText>
          <SymbolView name="chevron.right" size={8} tintColorClassName="accent-primary" />
        </View>
      </Pressable>
    );
  }

  return (
    <View
      className={cn(
        "rounded-[16px] bg-card px-3.5 py-2.5",
        props.compactMargin ? "mt-3" : "mx-4 mt-2.5",
      )}
      style={surfaceStyle}
    >
      <View className="flex-row items-center gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("On-Device & Phone Control")}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            props.onOpenSetup();
          }}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
        >
          <View className="size-8 shrink-0 items-center justify-center rounded-[10px] bg-subtle">
            <SymbolView name="iphone" size={16} tintColorClassName="accent-primary" />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-1.5">
              <View className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
              <AppText
                numberOfLines={1}
                className="min-w-0 shrink text-[13.5px] leading-[18px] font-t3-semibold text-foreground"
              >
                {gt("On-Device & Phone Control")}
              </AppText>
            </View>
            <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
              {subtitle}
            </AppText>
          </View>
        </Pressable>

        {canStartLocalChat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Chat locally")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onStartLocalChat?.();
            }}
            className="min-h-[32px] shrink-0 flex-row items-center gap-1 rounded-[10px] bg-primary px-2.5 py-1.5 active:opacity-80"
          >
            <AppText
              numberOfLines={1}
              className="text-[12px] leading-[15px] font-t3-semibold text-primary-foreground"
            >
              {gt("Chat locally")}
            </AppText>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Quick setup")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onOpenSetup();
            }}
            className="min-h-[32px] shrink-0 flex-row items-center gap-1 rounded-[10px] bg-subtle px-2.5 py-1.5 active:opacity-75"
          >
            <AppText
              numberOfLines={1}
              className="text-[12px] leading-[15px] font-t3-semibold text-primary-text"
            >
              {gt("Quick setup")}
            </AppText>
            <SymbolView name="chevron.right" size={10} tintColorClassName="accent-primary" />
          </Pressable>
        )}
      </View>
    </View>
  );
}
