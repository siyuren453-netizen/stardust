import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useId, useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";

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

function resolveArcColors(
  percent: number | null,
  defaultStart: string,
  defaultEnd: string,
  tokens: { readonly warn: string; readonly bad: string },
): readonly [string, string] {
  if (percent === null) return [defaultStart, defaultEnd];
  if (percent <= 15) return [tokens.bad, "#F43F5E"];
  if (percent <= 30) return [tokens.warn, "#FBBF24"];
  return [defaultStart, defaultEnd];
}

function DualArcQuotaRing(props: {
  readonly outerPercent: number | null;
  readonly innerPercent: number | null;
  readonly headlinePercent: number | null;
  readonly appearance: MobileThemeAppearance;
}) {
  const tokens = useGlimmerDepthTokens(props.appearance);
  const fallback = getGlimmerDepthTokens(props.appearance);
  const rawId = useId().replaceAll(":", "");
  const outerGradId = `quota-outer-${rawId}`;
  const innerGradId = `quota-inner-${rawId}`;

  const size = 60;
  const center = size / 2;
  const outerRadius = 24.5;
  const innerRadius = 17.5;
  const outerStroke = 4.5;
  const innerStroke = 3.8;
  const outerCircumference = 2 * Math.PI * outerRadius;
  const innerCircumference = 2 * Math.PI * innerRadius;
  const clampedOuter =
    props.outerPercent === null ? 0 : Math.min(100, Math.max(0, props.outerPercent));
  const clampedInner =
    props.innerPercent === null ? 0 : Math.min(100, Math.max(0, props.innerPercent));
  const outerDashOffset = outerCircumference * (1 - clampedOuter / 100);
  const innerDashOffset = innerCircumference * (1 - clampedInner / 100);

  const [outerStart, outerEnd] = resolveArcColors(
    props.outerPercent,
    "#38BDF8",
    tokens.accent ?? fallback.accent,
    { warn: tokens.warn ?? fallback.warn, bad: tokens.bad ?? fallback.bad },
  );
  const [innerStart, innerEnd] = resolveArcColors(
    props.innerPercent,
    tokens.ok ?? fallback.ok,
    "#2DD4BF",
    { warn: tokens.warn ?? fallback.warn, bad: tokens.bad ?? fallback.bad },
  );
  const trackColor = tokens.trackBg ?? fallback.trackBg;
  const textColor = tokens.t1 ?? fallback.t1;

  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Defs>
          <LinearGradient id={outerGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={outerStart} />
            <Stop offset="100%" stopColor={outerEnd} />
          </LinearGradient>
          <LinearGradient id={innerGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={innerStart} />
            <Stop offset="100%" stopColor={innerEnd} />
          </LinearGradient>
        </Defs>
        <Circle
          cx={center}
          cy={center}
          r={outerRadius}
          stroke={trackColor}
          strokeWidth={outerStroke}
          fill="none"
        />
        {props.outerPercent !== null ? (
          <Circle
            cx={center}
            cy={center}
            r={outerRadius}
            stroke={`url(#${outerGradId})`}
            strokeWidth={outerStroke}
            strokeLinecap="round"
            strokeDasharray={`${outerCircumference} ${outerCircumference}`}
            strokeDashoffset={outerDashOffset}
            fill="none"
            rotation={-90}
            origin={`${center}, ${center}`}
          />
        ) : null}
        <Circle
          cx={center}
          cy={center}
          r={innerRadius}
          stroke={trackColor}
          strokeWidth={innerStroke}
          fill="none"
          opacity={props.innerPercent === null ? 0.5 : 0.85}
        />
        {props.innerPercent !== null ? (
          <Circle
            cx={center}
            cy={center}
            r={innerRadius}
            stroke={`url(#${innerGradId})`}
            strokeWidth={innerStroke}
            strokeLinecap="round"
            strokeDasharray={`${innerCircumference} ${innerCircumference}`}
            strokeDashoffset={innerDashOffset}
            fill="none"
            rotation={-90}
            origin={`${center}, ${center}`}
          />
        ) : null}
      </Svg>
      <View
        style={{
          position: "absolute",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <AppText
          numberOfLines={1}
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              fontSize: 12,
              fontWeight: "700",
              color: textColor,
            },
          ]}
        >
          {props.headlinePercent === null ? "–" : `${props.headlinePercent}%`}
        </AppText>
      </View>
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
 * Asymmetric precision instrument Bento row:
 * - Left tile (wider): Model Quota Pool with dual-arc SVG optical ring (weekly + 5h/session + pool summary).
 * - Right tile (compact): Device Hub & File Transfer live telemetry and one-tap jump.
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
  const connectedHostCount = props.environments.filter(
    (env) => env.connectionState === "connected",
  ).length;

  const cardBg = depthTokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = depthTokens.silkCardBorder ?? fallback.silkCardBorder;
  const topHighlight = depthTokens.silkCardTopHighlight ?? fallback.silkCardTopHighlight;
  const accentColor = depthTokens.accentText ?? fallback.accentText;
  const okColor = depthTokens.ok ?? fallback.ok;
  const t1 = depthTokens.t1 ?? fallback.t1;
  const t2 = depthTokens.t2 ?? fallback.t2;
  const t3 = depthTokens.t3 ?? fallback.t3;
  const trackBg = depthTokens.trackBg ?? fallback.trackBg;

  const openUsage =
    activeEntry && props.onOpenUsage
      ? () => props.onOpenUsage?.(activeEntry.environmentId)
      : undefined;
  const openTransferOrHost = props.onOpenFileTransfer ?? props.onOpenEnvironments;

  const quotaReadingLine =
    quotaMetrics.outerPercent !== null && quotaMetrics.innerPercent !== null
      ? `${quotaMetrics.outerLabel} ${quotaMetrics.outerPercent}% · ${quotaMetrics.innerLabel} ${quotaMetrics.innerPercent}%`
      : quotaMetrics.outerPercent !== null
        ? `${quotaMetrics.outerLabel} ${quotaMetrics.outerPercent}%`
        : (balanceSummary.displayLabel ?? gt("View limits"));

  const quotaSubLine = quotaMetrics.poolSummary
    ? gt("{provider} · {pool} ready", {
        provider: quotaMetrics.activeProviderLabel ?? gt("Pool"),
        pool: quotaMetrics.poolSummary,
      })
    : quotaMetrics.activeProviderLabel
      ? gt("{provider} active", { provider: quotaMetrics.activeProviderLabel })
      : connected
        ? gt("Live quota sync")
        : gt("Offline");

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

  const cardSurfaceStyle = {
    borderRadius: 20,
    borderCurve: "continuous" as const,
    backgroundColor: cardBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    overflow: "hidden" as const,
    ...(Platform.OS === "ios"
      ? {
          shadowColor: "#0F172A",
          shadowOpacity: props.appearance === "dark" ? 0.22 : 0.05,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        }
      : {
          elevation: 1,
        }),
  };

  return (
    <View className="mt-3 flex-row items-stretch gap-3">
      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${gt("Quota pool")}, ${quotaReadingLine}`}
        disabled={openUsage === undefined}
        onPress={openUsage}
        containerStyle={{ flex: 1.28, minWidth: 0 }}
        style={[cardSurfaceStyle, { flex: 1, minHeight: 112, padding: 14 }]}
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
            {gt("Quota pool")}
          </AppText>
          {openUsage ? <SymbolView name="chevron.right" size={11} tintColor={t3} /> : null}
        </View>
        <View className="mt-2.5 flex-row items-center gap-3">
          <DualArcQuotaRing
            outerPercent={quotaMetrics.outerPercent}
            innerPercent={quotaMetrics.innerPercent}
            headlinePercent={quotaMetrics.headlinePercent}
            appearance={props.appearance}
          />
          <View className="min-w-0 flex-1 gap-1">
            <AppText
              numberOfLines={2}
              className="text-xs font-t3-semibold"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: t1, lineHeight: 17 }]}
            >
              {quotaReadingLine}
            </AppText>
            <AppText numberOfLines={1} className="text-[11px]" style={{ color: t3 }}>
              {quotaSubLine}
            </AppText>
          </View>
        </View>
      </GlimmerPressable>

      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`${gt("Transfer & Hub")}, ${transferStatusLine}`}
        disabled={openTransferOrHost === undefined}
        onPress={openTransferOrHost}
        containerStyle={{ flex: 0.92, minWidth: 0 }}
        style={[
          cardSurfaceStyle,
          { flex: 1, minHeight: 112, padding: 14, justifyContent: "space-between" },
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
          <SymbolView
            name={props.onOpenFileTransfer ? "arrow.left.arrow.right" : "desktopcomputer"}
            size={15}
            tintColor={activeTask !== null || unreadFiles > 0 ? accentColor : t2}
          />
          {openTransferOrHost ? <SymbolView name="chevron.right" size={11} tintColor={t3} /> : null}
        </View>
        <View className="mt-2 gap-0.5">
          <View className="flex-row items-baseline gap-1.5">
            <AppText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 22,
                  lineHeight: 26,
                  fontWeight: "700",
                  color:
                    activeTask !== null || unreadFiles > 0
                      ? accentColor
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
                className="shrink text-[11px] font-t3-medium"
                style={{ color: okColor }}
              >
                {gt("Ready")}
              </AppText>
            ) : null}
          </View>
          <AppText numberOfLines={1} className="text-xs font-t3-medium" style={{ color: t1 }}>
            {transferStatusLine}
          </AppText>
          {activeTask !== null && activeTask.percent !== null ? (
            <View
              className="mt-1 h-1 overflow-hidden rounded-full"
              style={{ backgroundColor: trackBg }}
            >
              <View
                style={{
                  width: `${Math.min(100, Math.max(4, activeTask.percent))}%`,
                  height: "100%",
                  backgroundColor: accentColor,
                  borderRadius: 999,
                }}
              />
            </View>
          ) : (
            <AppText numberOfLines={1} className="text-[11px]" style={{ color: t3 }}>
              {transferCaption}
            </AppText>
          )}
        </View>
      </GlimmerPressable>
    </View>
  );
}
