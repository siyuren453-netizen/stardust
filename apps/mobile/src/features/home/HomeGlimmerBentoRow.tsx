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

function QuotaTrackRow(props: {
  readonly label: string;
  readonly percent: number;
  readonly fillColor: string;
  readonly trackColor: string;
  readonly labelColor: string;
  readonly valueColor: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(props.percent)));
  const fillWidth = clamped === 0 ? 0 : Math.max(4, clamped);
  return (
    <View className="flex-row items-center gap-2">
      <AppText
        numberOfLines={1}
        className="min-w-6 max-w-12 shrink-0 text-[11px] font-t3-medium"
        style={{ color: props.labelColor }}
      >
        {props.label}
      </AppText>
      <View
        className="h-1 flex-1 overflow-hidden rounded-full"
        style={{ backgroundColor: props.trackColor }}
      >
        {fillWidth > 0 ? (
          <View
            style={{
              width: `${fillWidth}%`,
              height: "100%",
              backgroundColor: props.fillColor,
              borderRadius: 999,
            }}
          />
        ) : null}
      </View>
      <AppText
        numberOfLines={1}
        className="w-8 shrink-0 text-right text-[11px] font-t3-semibold"
        style={[GLIMMER_TABULAR_NUM_STYLE, { color: props.valueColor }]}
      >
        {`${clamped}%`}
      </AppText>
    </View>
  );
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
 * Equal-height precision dual instrument row:
 * - Left tile: Model Quota with large 26px tabular KPI + real 4px 5h / weekly progress tracks.
 * - Right tile: File Transfer & Host Hub with live telemetry KPI + real transfer track.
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

  const { activeTask, queuedCount } = useFileTransferManagerSnapshot();
  const unreadFiles = useUnreadFileTransferCount(props.visible);
  const totalHostCount = props.environments.length;
  const connectedHostCount = props.environments.filter(
    (env) => env.connectionState === "connected",
  ).length;

  const cardBg = depthTokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = depthTokens.silkCardBorder ?? fallback.silkCardBorder;
  const topHighlight = depthTokens.silkCardTopHighlight ?? fallback.silkCardTopHighlight;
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

  const quotaTracks = useMemo(() => {
    const rows: Array<{
      readonly key: string;
      readonly label: string;
      readonly percent: number;
      readonly baseColor: string;
    }> = [];
    if (quotaMetrics.innerPercent !== null) {
      rows.push({
        key: "session",
        label: quotaMetrics.innerLabel,
        percent: quotaMetrics.innerPercent,
        baseColor: accent,
      });
    }
    if (quotaMetrics.outerPercent !== null) {
      rows.push({
        key: "weekly",
        label: quotaMetrics.outerLabel,
        percent: quotaMetrics.outerPercent,
        baseColor: quotaMetrics.innerPercent !== null ? okColor : accent,
      });
    }
    return rows;
  }, [
    accent,
    okColor,
    quotaMetrics.innerLabel,
    quotaMetrics.innerPercent,
    quotaMetrics.outerLabel,
    quotaMetrics.outerPercent,
  ]);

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

  const quotaFallbackCaption = balanceSummary.displayLabel
    ? gt("Custom API")
    : connected
      ? gt("View limits")
      : gt("Offline");

  const quotaA11yReading =
    quotaMetrics.headlinePercent !== null
      ? `${quotaMetrics.headlinePercent}%`
      : (balanceSummary.displayLabel ?? gt("View limits"));

  const transferMetric =
    activeTask !== null
      ? activeTask.percent !== null
        ? `${activeTask.percent}%`
        : gt("Sync")
      : unreadFiles > 0
        ? String(unreadFiles)
        : String(connectedHostCount);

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

  const transferCaption =
    activeTask !== null
      ? queuedCount > 0
        ? gt("Transferring · +{count} queued", { count: queuedCount })
        : gt("Transferring now")
      : props.onOpenFileTransfer
        ? gt("Files & relay")
        : gt("Host devices");

  const hostCountLabel =
    totalHostCount > 1 ? `${connectedHostCount}/${totalHostCount}` : String(connectedHostCount);

  const cardSurfaceStyle = {
    borderRadius: 18,
    borderCurve: "continuous" as const,
    backgroundColor: cardBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    overflow: "hidden" as const,
    ...(Platform.OS === "ios"
      ? {
          shadowColor: "#141413",
          shadowOpacity: props.appearance === "dark" ? 0.22 : 0.04,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        }
      : {
          elevation: 1,
        }),
  };

  return (
    <View className="mt-3 flex-row items-stretch gap-2.5">
      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${gt("Quota")}, ${quotaA11yReading}`}
        disabled={openUsage === undefined}
        onPress={openUsage}
        containerStyle={{ flex: 1, minWidth: 0 }}
        style={[
          cardSurfaceStyle,
          { flex: 1, minHeight: 126, padding: 14, justifyContent: "space-between" },
        ]}
      >
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 14,
            right: 14,
            height: 0.5,
            backgroundColor: topHighlight,
          }}
        />
        <View className="flex-row items-center justify-between gap-1.5">
          <AppText
            numberOfLines={1}
            className="min-w-0 shrink text-xs font-t3-semibold"
            style={{ color: t2 }}
          >
            {gt("Quota")}
          </AppText>
          <View className="shrink-0 flex-row items-center gap-1.5">
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: quotaHealthColor,
              }}
            />
            {quotaMetrics.activeProviderLabel ? (
              <AppText
                numberOfLines={1}
                className="max-w-[74px] text-[11px] font-t3-medium"
                style={{ color: t3 }}
              >
                {quotaMetrics.activeProviderLabel}
              </AppText>
            ) : null}
            {openUsage ? <SymbolView name="chevron.right" size={10} tintColor={t3} /> : null}
          </View>
        </View>

        <View className="mt-2 flex-row items-baseline gap-1.5">
          {quotaMetrics.headlinePercent !== null ? (
            <>
              <AppText
                numberOfLines={1}
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 26,
                    lineHeight: 30,
                    fontWeight: "700",
                    letterSpacing: -0.6,
                    color: quotaValueColor,
                  },
                ]}
              >
                {`${quotaMetrics.headlinePercent}%`}
              </AppText>
              {quotaMetrics.poolSummary ? (
                <AppText
                  numberOfLines={1}
                  className="shrink text-[11px] font-t3-medium"
                  style={[GLIMMER_TABULAR_NUM_STYLE, { color: t3 }]}
                >
                  {quotaMetrics.poolSummary}
                </AppText>
              ) : null}
            </>
          ) : balanceSummary.displayLabel ? (
            <AppText
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 20,
                  lineHeight: 26,
                  fontWeight: "700",
                  letterSpacing: -0.3,
                  color: t1,
                },
              ]}
            >
              {balanceSummary.displayLabel}
            </AppText>
          ) : (
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 26,
                  lineHeight: 30,
                  fontWeight: "700",
                  color: t3,
                },
              ]}
            >
              –
            </AppText>
          )}
        </View>

        <View className="mt-2.5 gap-1.5">
          {quotaTracks.length > 0 ? (
            quotaTracks.map((track) => (
              <QuotaTrackRow
                key={track.key}
                label={track.label}
                percent={track.percent}
                fillColor={resolveQuotaSemanticColor(track.percent, track.baseColor, {
                  warn: warnColor,
                  bad: badColor,
                })}
                trackColor={trackBg}
                labelColor={t3}
                valueColor={t2}
              />
            ))
          ) : (
            <AppText numberOfLines={1} className="text-[11px]" style={{ color: t3 }}>
              {quotaFallbackCaption}
            </AppText>
          )}
        </View>
      </GlimmerPressable>

      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${props.onOpenFileTransfer ? gt("File Transfer") : gt("Host devices")}, ${transferStatusLine}`}
        disabled={openTransferOrHost === undefined}
        onPress={openTransferOrHost}
        containerStyle={{ flex: 1, minWidth: 0 }}
        style={[
          cardSurfaceStyle,
          { flex: 1, minHeight: 126, padding: 14, justifyContent: "space-between" },
        ]}
      >
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 14,
            right: 14,
            height: 0.5,
            backgroundColor: topHighlight,
          }}
        />
        <View className="flex-row items-center justify-between gap-1.5">
          <AppText
            numberOfLines={1}
            className="min-w-0 shrink text-xs font-t3-semibold"
            style={{ color: t2 }}
          >
            {props.onOpenFileTransfer ? gt("File Transfer") : gt("Host devices")}
          </AppText>
          <View className="shrink-0 flex-row items-center gap-1.5">
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: connectedHostCount > 0 ? okColor : t3,
              }}
            />
            <AppText
              numberOfLines={1}
              className="text-[11px] font-t3-medium"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: t3 }]}
            >
              {hostCountLabel}
            </AppText>
            {openTransferOrHost ? (
              <SymbolView name="chevron.right" size={10} tintColor={t3} />
            ) : null}
          </View>
        </View>

        <View className="mt-2 flex-row items-baseline gap-1.5">
          <AppText
            numberOfLines={1}
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 26,
                lineHeight: 30,
                fontWeight: "700",
                letterSpacing: -0.6,
                color:
                  activeTask !== null || unreadFiles > 0
                    ? accentText
                    : connectedHostCount > 0
                      ? t1
                      : t3,
              },
            ]}
          >
            {transferMetric}
          </AppText>
          {activeTask === null && unreadFiles === 0 && connectedHostCount > 0 ? (
            <AppText
              numberOfLines={1}
              className="min-w-0 shrink text-xs font-t3-medium"
              style={{ color: t2 }}
            >
              {transferStatusLine}
            </AppText>
          ) : null}
        </View>

        <View className="mt-2.5 gap-1">
          {activeTask !== null || unreadFiles > 0 || connectedHostCount === 0 ? (
            <AppText numberOfLines={1} className="text-xs font-t3-medium" style={{ color: t1 }}>
              {transferStatusLine}
            </AppText>
          ) : null}
          {activeTask !== null && activeTask.percent !== null ? (
            <View
              className="mt-0.5 h-1 overflow-hidden rounded-full"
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
          ) : (
            <AppText numberOfLines={1} className="text-[11px]" style={{ color: t3 }}>
              {activeTask === null && unreadFiles === 0 && connectedHostCount > 0
                ? `${gt("Ready")} · ${transferCaption}`
                : transferCaption}
            </AppText>
          )}
        </View>
      </GlimmerPressable>
    </View>
  );
}
