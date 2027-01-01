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

  const okColor = tokens.ok ?? fallback.ok;
  const warnColor = tokens.warn ?? fallback.warn;
  const badColor = tokens.bad ?? fallback.bad;
  const accentColor = tokens.accent ?? fallback.accent;
  const indicatorColor = isConnected ? okColor : isReconnecting ? warnColor : badColor;
  const statusTextColor = isConnected
    ? okColor
    : isReconnecting
      ? warnColor
      : (tokens.t2 ?? fallback.t2);

  const runningCount = props.runningCount ?? 0;
  const attentionCount = props.attentionCount ?? 0;
  const pulseDotColor = !isConnected
    ? indicatorColor
    : attentionCount > 0
      ? warnColor
      : runningCount > 0
        ? accentColor
        : okColor;

  const summary =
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
            ? gt("Ready")
            : statusLabel;

  const pillBg = tokens.silkPillBg ?? fallback.silkPillBg;
  const pillBorder = tokens.silkPillBorder ?? fallback.silkPillBorder;
  const t1 = tokens.t1 ?? fallback.t1;
  const t2 = tokens.t2 ?? fallback.t2;
  const t3 = tokens.t3 ?? fallback.t3;

  return (
    <View className="mx-4 mt-2 min-h-[38px] flex-row items-center justify-between gap-2.5">
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: pulseDotColor,
          }}
        />
        <AppText
          numberOfLines={1}
          className="min-w-0 flex-1 text-[13px] font-t3-medium"
          style={[GLIMMER_TABULAR_NUM_STYLE, { color: t2 }]}
        >
          {summary}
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
          minHeight: 36,
          maxWidth: 224,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 11,
          paddingVertical: 6,
          borderRadius: 999,
          borderCurve: "continuous",
          backgroundColor: pillBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: pillBorder,
          ...(Platform.OS === "ios"
            ? {
                shadowColor: "#141413",
                shadowOpacity: props.appearance === "dark" ? 0.2 : 0.04,
                shadowRadius: 6,
                shadowOffset: { width: 0, height: 2 },
              }
            : {
                elevation: 1,
              }),
        }}
      >
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 3.5,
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
        {!isConnected ? (
          <AppText
            numberOfLines={1}
            className="shrink-0 text-xs font-t3-medium"
            style={{ color: statusTextColor }}
          >
            {statusLabel}
          </AppText>
        ) : null}
        <SymbolView name="chevron.right" size={10} tintColor={t3} />
      </GlimmerPressable>
    </View>
  );
}
