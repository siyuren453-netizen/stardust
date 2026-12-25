import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Platform, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import type { HomeDeviceEnvironment } from "./home-list-machine-labels";

export function HomeGlimmerStatusBar(props: {
  readonly visible: boolean;
  readonly environments: readonly HomeDeviceEnvironment[];
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean;
  readonly runningCount?: number | undefined;
  readonly attentionCount?: number | undefined;
  readonly onOpenEnvironments?: (() => void) | undefined;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const fallback = getGlimmerDepthTokens(props.appearance);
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
  const indicatorColor = isConnected
    ? (tokens.ok ?? fallback.ok)
    : isReconnecting
      ? (tokens.warn ?? fallback.warn)
      : (tokens.bad ?? fallback.bad);
  const statusTextColor = isConnected
    ? (tokens.ok ?? fallback.ok)
    : isReconnecting
      ? (tokens.warn ?? fallback.warn)
      : (tokens.t2 ?? fallback.t2);

  const runningCount = props.runningCount ?? 0;
  const attentionCount = props.attentionCount ?? 0;
  const subtitle =
    attentionCount > 0 && runningCount > 0
      ? gt("{running} active · {attention} waiting", {
          running: runningCount,
          attention: attentionCount,
        })
      : attentionCount > 0
        ? gt(
            "{count, plural, one {{count} item needs attention} other {{count} items need attention}}",
            {
              count: attentionCount,
            },
          )
        : runningCount > 0
          ? gt("{count, plural, one {{count} agent running} other {{count} agents running}}", {
              count: runningCount,
            })
          : isConnected
            ? gt("Command center · Ready")
            : statusLabel;

  const pillBg = tokens.silkPillBg ?? fallback.silkPillBg;
  const pillBorder = tokens.silkPillBorder ?? fallback.silkPillBorder;
  const t1 = tokens.t1 ?? fallback.t1;
  const t2 = tokens.t2 ?? fallback.t2;
  const t3 = tokens.t3 ?? fallback.t3;

  return (
    <View className="mx-4 mt-2 flex-row items-center justify-between gap-3">
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={{
            fontSize: 28,
            lineHeight: 33,
            fontWeight: "700",
            letterSpacing: -0.4,
            color: t1,
            includeFontPadding: false,
          }}
        >
          {gt("Overview", { $context: "home command center heading" })}
        </AppText>
        <AppText
          numberOfLines={1}
          className="text-xs font-t3-medium"
          style={[GLIMMER_TABULAR_NUM_STYLE, { color: t2 }]}
        >
          {subtitle}
        </AppText>
      </View>

      <GlimmerPressable
        haptic="selection"
        pressScale={0.96}
        accessibilityRole="button"
        accessibilityLabel={`${host}, ${statusLabel}`}
        onPress={props.onOpenEnvironments}
        hitSlop={6}
        style={{
          minHeight: 44,
          maxWidth: 206,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 999,
          borderCurve: "continuous",
          backgroundColor: pillBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: pillBorder,
          ...(Platform.OS === "ios"
            ? {
                shadowColor: "#0F172A",
                shadowOpacity: props.appearance === "dark" ? 0.24 : 0.06,
                shadowRadius: 10,
                shadowOffset: { width: 0, height: 3 },
              }
            : {
                elevation: 1,
              }),
        }}
      >
        <View
          style={{
            width: 4,
            height: 11,
            borderRadius: 2,
            backgroundColor: indicatorColor,
          }}
        />
        <AppText
          numberOfLines={1}
          className="min-w-0 shrink text-xs font-t3-semibold"
          style={{ color: t1 }}
        >
          {host}
        </AppText>
        <AppText
          numberOfLines={1}
          className="shrink-0 text-xs font-t3-medium"
          style={{ color: statusTextColor }}
        >
          {statusLabel}
        </AppText>
        <SymbolView name="chevron.right" size={11} tintColor={t3} />
      </GlimmerPressable>
    </View>
  );
}
