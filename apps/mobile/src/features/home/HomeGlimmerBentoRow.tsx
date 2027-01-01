import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { isChineseLocale } from "../../custom/codexQuotaPool";
import { useMobileCustomApiBalances } from "../../custom/customApiBalanceStore";
import { useFileTransferManagerSnapshot } from "../../custom/fileTransferManager";
import { useUnreadFileTransferCount } from "../../custom/useFileTransferBadge";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { deriveDualArcQuotaMetrics, useHomeQuotaSource } from "./HomeGlimmerQuotaCard";
import type { HomeDeviceEnvironment } from "./home-list-machine-labels";

function resolveQuotaSemanticColor(
  percent: number | null,
  defaultColor: string,
  tokens: { readonly warn: string; readonly bad: string },
): string {
  if (percent === null) return defaultColor;
  if (percent <= 15) return tokens.bad;
  if (percent <= 30) return tokens.warn;
  return defaultColor;
}

export interface HomeGlimmerBentoRowProps {
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly environments: readonly HomeDeviceEnvironment[];
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly onOpenFileTransfer?: (() => void) | undefined;
  readonly onOpenEnvironments?: (() => void) | undefined;
}

/**
 * Compact dual telemetry strip so recent conversations remain front and center on mobile Home:
 * - Left pill: Model Quota with crisp tabular reading and ultra-thin 3px progress track.
 * - Right pill: File Transfer / Host status with live reading and zero redundant status repetition.
 */
export function HomeGlimmerBentoRow(props: HomeGlimmerBentoRowProps) {
  const gt = useGT();
  const locale = useLocale();
  const balanceLocale = isChineseLocale(locale) ? "zh" : "en";
  const depthTokens = useGlimmerDepthTokens(props.appearance);
  const fallback = getGlimmerDepthTokens(props.appearance);

  const { overview, connected, appActive, activeEntry, serverConfig } = useHomeQuotaSource({
    visible: props.visible,
    appearance: props.appearance,
    isRainyWindow: props.isRainyWindow,
    selectedEnvironmentId: props.selectedEnvironmentId,
  });

  const quotaMetrics = useMemo(() => deriveDualArcQuotaMetrics(overview), [overview]);
  const { summary: balanceSummary } = useMobileCustomApiBalances(
    activeEntry?.environmentId ?? null,
    serverConfig?.providers ?? [],
    {
      enabled: props.visible && appActive && connected && quotaMetrics.headlinePercent === null,
      providerInstances: serverConfig?.settings?.providerInstances,
      locale: balanceLocale,
    },
  );

  const { activeTask } = useFileTransferManagerSnapshot();
  const unreadFiles = useUnreadFileTransferCount(props.visible);
  const totalHostCount = props.environments.length;
  const connectedHostCount = props.environments.filter(
    (env) => env.connectionState === "connected",
  ).length;

  const cardBg = depthTokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = depthTokens.silkCardBorder ?? fallback.silkCardBorder;
  const accent = depthTokens.accent ?? fallback.accent;
  const accentText = depthTokens.accentText ?? fallback.accentText;
  const okColor = depthTokens.ok ?? fallback.ok;
  const warnColor = depthTokens.warn ?? fallback.warn;
  const badColor = depthTokens.bad ?? fallback.bad;
  const t1 = depthTokens.t1 ?? fallback.t1;
  const t2 = depthTokens.t2 ?? fallback.t2;
  const t3 = depthTokens.t3 ?? fallback.t3;
  const trackBg = depthTokens.trackBg ?? fallback.trackBg;

  const openUsage =
    activeEntry && props.onOpenUsage
      ? () => props.onOpenUsage?.(activeEntry.environmentId)
      : undefined;
  const openTransferOrHost = props.onOpenFileTransfer ?? props.onOpenEnvironments;

  const primaryTrackPercent = quotaMetrics.innerPercent ?? quotaMetrics.outerPercent;
  const primaryTrackColor =
    primaryTrackPercent !== null
      ? resolveQuotaSemanticColor(primaryTrackPercent, accent, {
          warn: warnColor,
          bad: badColor,
        })
      : accent;

  const quotaHealthColor =
    quotaMetrics.headlinePercent === null
      ? connected
        ? t3
        : badColor
      : resolveQuotaSemanticColor(quotaMetrics.headlinePercent, okColor, {
          warn: warnColor,
          bad: badColor,
        });

  const quotaValueColor = resolveQuotaSemanticColor(quotaMetrics.headlinePercent, t1, {
    warn: warnColor,
    bad: badColor,
  });

  const quotaDisplayValue =
    quotaMetrics.headlinePercent !== null
      ? `${quotaMetrics.headlinePercent}%`
      : (balanceSummary.displayLabel ?? "–");

  const quotaA11yReading =
    quotaMetrics.headlinePercent !== null
      ? `${quotaMetrics.headlinePercent}%`
      : (balanceSummary.displayLabel ?? gt("View limits"));

  const hostCountLabel =
    totalHostCount > 1 ? `${connectedHostCount}/${totalHostCount}` : String(connectedHostCount);

  const transferDisplayValue =
    activeTask !== null
      ? activeTask.percent !== null
        ? `${activeTask.percent}%`
        : gt("Sync")
      : unreadFiles > 0
        ? String(unreadFiles)
        : hostCountLabel;

  const transferStatusLine =
    activeTask !== null
      ? activeTask.fileName
      : unreadFiles > 0
        ? gt("{count, plural, one {{count} new file} other {{count} new files}}", {
            count: unreadFiles,
          })
        : connectedHostCount > 0
          ? gt("{count, plural, one {host online} other {hosts online}}", {
              count: connectedHostCount,
            })
          : gt("No host online");

  const pillSurfaceStyle = {
    borderRadius: 14,
    borderCurve: "continuous" as const,
    backgroundColor: cardBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    overflow: "hidden" as const,
    ...(Platform.OS === "ios"
      ? {
          shadowColor: "#141413",
          shadowOpacity: props.appearance === "dark" ? 0.16 : 0.03,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
        }
      : {
          elevation: 1,
        }),
  };

  return (
    <View className="mt-2 flex-row items-stretch gap-2">
      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${gt("Quota")}, ${quotaA11yReading}`}
        disabled={openUsage === undefined}
        onPress={openUsage}
        containerStyle={{ flex: 1, minWidth: 0 }}
        style={[
          pillSurfaceStyle,
          {
            flex: 1,
            minHeight: 50,
            paddingHorizontal: 12,
            paddingVertical: 10,
            justifyContent: "center",
          },
        ]}
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: quotaHealthColor,
              }}
            />
            <AppText
              numberOfLines={1}
              className="min-w-0 shrink text-xs font-t3-medium"
              style={{ color: t2 }}
            >
              {gt("Quota")}
            </AppText>
          </View>
          <View className="shrink-0 flex-row items-center gap-1">
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 15,
                  lineHeight: 18,
                  fontWeight: "600",
                  letterSpacing: -0.2,
                  color: quotaMetrics.headlinePercent !== null ? quotaValueColor : t3,
                },
              ]}
            >
              {quotaDisplayValue}
            </AppText>
            {openUsage ? <SymbolView name="chevron.right" size={10} tintColor={t3} /> : null}
          </View>
        </View>

        {primaryTrackPercent !== null ? (
          <View
            className="mt-2 h-[3px] overflow-hidden rounded-full"
            style={{ backgroundColor: trackBg }}
          >
            {primaryTrackPercent > 0 ? (
              <View
                style={{
                  width: `${Math.min(100, Math.max(4, Math.round(primaryTrackPercent)))}%`,
                  height: "100%",
                  backgroundColor: primaryTrackColor,
                  borderRadius: 999,
                }}
              />
            ) : null}
          </View>
        ) : null}
      </GlimmerPressable>

      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${props.onOpenFileTransfer ? gt("File Transfer") : gt("Host devices")}, ${transferStatusLine}`}
        disabled={openTransferOrHost === undefined}
        onPress={openTransferOrHost}
        containerStyle={{ flex: 1, minWidth: 0 }}
        style={[
          pillSurfaceStyle,
          {
            flex: 1,
            minHeight: 50,
            paddingHorizontal: 12,
            paddingVertical: 10,
            justifyContent: "center",
          },
        ]}
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor:
                  activeTask !== null || unreadFiles > 0
                    ? accent
                    : connectedHostCount > 0
                      ? okColor
                      : t3,
              }}
            />
            <AppText
              numberOfLines={1}
              className="min-w-0 shrink text-xs font-t3-medium"
              style={{ color: t2 }}
            >
              {props.onOpenFileTransfer ? gt("File Transfer") : gt("Host devices")}
            </AppText>
          </View>
          <View className="shrink-0 flex-row items-center gap-1">
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 15,
                  lineHeight: 18,
                  fontWeight: "600",
                  letterSpacing: -0.2,
                  color:
                    activeTask !== null || unreadFiles > 0
                      ? accentText
                      : connectedHostCount > 0
                        ? t1
                        : t3,
                },
              ]}
            >
              {transferDisplayValue}
            </AppText>
            {openTransferOrHost ? (
              <SymbolView name="chevron.right" size={10} tintColor={t3} />
            ) : null}
          </View>
        </View>

        {activeTask !== null && activeTask.percent !== null ? (
          <View
            className="mt-2 h-[3px] overflow-hidden rounded-full"
            style={{ backgroundColor: trackBg }}
          >
            <View
              style={{
                width: `${Math.min(100, Math.max(4, activeTask.percent))}%`,
                height: "100%",
                backgroundColor: accent,
                borderRadius: 999,
              }}
            />
          </View>
        ) : null}
      </GlimmerPressable>
    </View>
  );
}
