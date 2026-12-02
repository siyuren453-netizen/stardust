import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text as RNText, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { isChineseLocale, useCodexQuotaPoolText } from "../../custom/codexQuotaPool";
import {
  useMobileCustomApiBalances,
  type MobileCustomApiBalanceSummary,
} from "../../custom/customApiBalanceStore";
import { buildThreadQuotaOverview, type ThreadQuotaProviderCard } from "../../custom/threadQuota";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { environmentPresentations } from "../../state/presentation";
import { shouldCollapseHomeQuotaCard } from "./homeThreadList";

export { shouldCollapseHomeQuotaCard };

const RING_SIZE = 24;
const RING_STROKE = 3;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

type HomeQuotaRingKind = "claude" | "codex" | "gemini" | "other";

export interface HomeQuotaRingItem {
  readonly id: string;
  readonly kind: HomeQuotaRingKind;
  readonly label: string;
  readonly percent: number | null;
}

export function selectHomeQuotaRings(
  cards: ReadonlyArray<ThreadQuotaProviderCard>,
): ReadonlyArray<HomeQuotaRingItem> {
  const byDriver = new Map<string, ThreadQuotaProviderCard>();
  const extras: ThreadQuotaProviderCard[] = [];
  for (const card of cards) {
    if (card.driver && !byDriver.has(card.driver)) {
      byDriver.set(card.driver, card);
    } else {
      extras.push(card);
    }
  }

  const slots: HomeQuotaRingItem[] = [];
  const claude = byDriver.get("claudeAgent");
  if (claude) {
    slots.push({
      id: claude.id,
      kind: "claude",
      label: "Claude",
      percent: claude.headlinePercent,
    });
  }
  const codex = byDriver.get("codex");
  if (codex) {
    slots.push({
      id: codex.id,
      kind: "codex",
      label: "Codex",
      percent: codex.headlinePercent,
    });
  }
  const gemini = byDriver.get("antigravity");
  if (gemini) {
    slots.push({
      id: gemini.id,
      kind: "gemini",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      label: "Gemini",
      percent: gemini.headlinePercent,
    });
  }

  if (slots.length < 3) {
    const remaining = [
      ...[...byDriver.entries()]
        .filter(
          ([driver]) => driver !== "claudeAgent" && driver !== "codex" && driver !== "antigravity",
        )
        .map(([, card]) => card),
      ...extras,
    ];
    for (const card of remaining) {
      if (slots.length >= 3) break;
      slots.push({
        id: card.id,
        kind: "other",
        label: card.shortLabel,
        percent: card.headlinePercent,
      });
    }
  }

  return slots.slice(0, 3);
}

function resolveRingStrokeColor(item: HomeQuotaRingItem, tokens: GlimmerDepthTokens): string {
  if (item.percent === null) {
    return tokens.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 36, 0.14)";
  }
  if (item.percent <= 15) return tokens.bad;
  if (item.percent <= 30) return tokens.warn;
  if (item.kind === "codex") return tokens.ok;
  return tokens.accent;
}

function resolveRingValueColor(item: HomeQuotaRingItem, tokens: GlimmerDepthTokens): string {
  if (item.percent === null) return tokens.t3;
  if (item.percent <= 15) return tokens.bad;
  if (item.percent <= 30) return tokens.warn;
  return tokens.t1;
}

function QuotaHollowRing(props: {
  readonly item: HomeQuotaRingItem;
  readonly tokens: GlimmerDepthTokens;
}) {
  const clamped = props.item.percent === null ? 0 : Math.max(0, Math.min(100, props.item.percent));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - clamped / 100);
  const trackColor = props.tokens.isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 23, 36, 0.1)";
  const progressColor = resolveRingStrokeColor(props.item, props.tokens);

  return (
    <Svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
      <Circle
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RING_RADIUS}
        stroke={trackColor}
        strokeWidth={RING_STROKE}
        fill="none"
      />
      {clamped > 0 ? (
        <Circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          stroke={progressColor}
          strokeWidth={RING_STROKE}
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          rotation={-90}
          originX={RING_SIZE / 2}
          originY={RING_SIZE / 2}
          fill="none"
        />
      ) : null}
    </Svg>
  );
}

export interface HomeGlimmerQuotaCardProps {
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly compact?: boolean | undefined;
  readonly onOpenUsage?: (() => void) | undefined;
}

export function resolveHomeQuotaBalanceTrailingLabel(
  summary: Pick<MobileCustomApiBalanceSummary, "displayLabel">,
  fallbackLabel: string,
): { readonly label: string; readonly hasBalance: boolean } {
  if (summary.displayLabel !== null) {
    return { label: summary.displayLabel, hasBalance: true };
  }
  return { label: fallbackLabel, hasBalance: false };
}

export const HomeGlimmerQuotaCard = memo(function HomeGlimmerQuotaCard(
  props: HomeGlimmerQuotaCardProps,
) {
  const gt = useGT();
  const locale = useLocale();
  const balanceLocale = isChineseLocale(locale) ? "zh" : "en";
  const tPool = useCodexQuotaPoolText();
  const appActive = useAppActive();
  const nowMs = useNowMinuteMs();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const activeEntry = (() => {
    if (props.selectedEnvironmentId !== null) {
      const selected = presentations.get(props.selectedEnvironmentId);
      if (selected) return { environmentId: props.selectedEnvironmentId, presentation: selected };
    }
    for (const [environmentId, presentation] of presentations) {
      if (presentation.connection.phase === "connected" && presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    for (const [environmentId, presentation] of presentations) {
      if (presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    return null;
  })();

  const serverConfig = activeEntry?.presentation.serverConfig ?? null;
  const connected = activeEntry?.presentation.connection.phase === "connected";

  const overview = useMemo(
    () =>
      buildThreadQuotaOverview({
        providers: serverConfig?.providers ?? [],
        settings: serverConfig?.settings,
        usageLimitSources: serverConfig?.usageLimitSources,
        now: nowMs,
        connected,
        t: tPool,
      }),
    [connected, nowMs, serverConfig, tPool],
  );

  const rings = useMemo(() => selectHomeQuotaRings(overview.cards), [overview.cards]);

  const { summary: balanceSummary } = useMobileCustomApiBalances(
    activeEntry?.environmentId ?? null,
    serverConfig?.providers ?? [],
    {
      enabled: props.visible && appActive && connected,
      providerInstances: serverConfig?.settings?.providerInstances,
      locale: balanceLocale,
    },
  );

  if (rings.length === 0 && balanceSummary.configuredCount === 0) {
    return null;
  }

  const { label: trailingLabel, hasBalance: hasBalanceAmount } =
    resolveHomeQuotaBalanceTrailingLabel(
      balanceSummary,
      gt("Details", { $context: "link to open usage details" }),
    );

  if (props.compact) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${gt("Remaining quota")}, ${trailingLabel}`}
        disabled={props.onOpenUsage === undefined}
        onPress={() => {
          if (!props.onOpenUsage) return;
          void Haptics.selectionAsync();
          props.onOpenUsage();
        }}
        style={({ pressed }) => ({
          marginHorizontal: 16,
          marginTop: 10,
          minHeight: 40,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 9,
          backgroundColor: tokens.sheet,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.line,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          ...(tokens.isDark
            ? null
            : {
                shadowColor: "#0F1724",
                shadowOpacity: 0.035,
                shadowRadius: 6,
                shadowOffset: { width: 0, height: 1 },
                elevation: 1,
              }),
          opacity: pressed ? 0.78 : 1,
        })}
      >
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          {rings.length > 0 ? (
            rings.map((item) => (
              <View
                key={item.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  flexShrink: 1,
                  minWidth: 0,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: resolveRingStrokeColor(item, tokens),
                    flexShrink: 0,
                  }}
                />
                <RNText
                  numberOfLines={1}
                  style={{
                    fontSize: 11.5,
                    lineHeight: 15,
                    fontWeight: "500",
                    color: tokens.t2,
                    includeFontPadding: false,
                    flexShrink: 1,
                  }}
                >
                  {item.label}
                </RNText>
                <RNText
                  numberOfLines={1}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 12,
                      lineHeight: 15,
                      fontWeight: "700",
                      color: resolveRingValueColor(item, tokens),
                      flexShrink: 0,
                    },
                  ]}
                >
                  {item.percent !== null ? `${item.percent}%` : "–"}
                </RNText>
              </View>
            ))
          ) : (
            <RNText
              numberOfLines={1}
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: tokens.t2,
                includeFontPadding: false,
              }}
            >
              {gt("Remaining quota")}
            </RNText>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
          {hasBalanceAmount || rings.length === 0 ? (
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: hasBalanceAmount ? "600" : "500",
                  color: hasBalanceAmount ? tokens.t1 : tokens.t3,
                },
              ]}
            >
              {trailingLabel}
            </RNText>
          ) : null}
          <SymbolView
            name="chevron.right"
            size={10}
            tintColor={tokens.t3}
            type="monochrome"
            weight="semibold"
          />
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${gt("Remaining quota")}, ${trailingLabel}`}
      disabled={props.onOpenUsage === undefined}
      onPress={() => {
        if (!props.onOpenUsage) return;
        void Haptics.selectionAsync();
        props.onOpenUsage();
      }}
      style={({ pressed }) => ({
        marginHorizontal: 16,
        marginTop: 12,
        borderRadius: 16,
        paddingHorizontal: 14,
        paddingVertical: 13,
        backgroundColor: tokens.sheet,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.line,
        ...(tokens.isDark
          ? null
          : {
              shadowColor: "#0F1724",
              shadowOpacity: 0.04,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
              elevation: 1,
            }),
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <RNText
          numberOfLines={1}
          style={{
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "500",
            color: tokens.t2,
            includeFontPadding: false,
          }}
        >
          {gt("Remaining quota")}
        </RNText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 1 }}>
          <RNText
            numberOfLines={1}
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 12,
                lineHeight: 16,
                fontWeight: hasBalanceAmount ? "600" : "500",
                color: hasBalanceAmount ? tokens.t1 : tokens.t3,
                flexShrink: 1,
              },
            ]}
          >
            {trailingLabel}
          </RNText>
          <SymbolView
            name="chevron.right"
            size={10}
            tintColor={tokens.t3}
            type="monochrome"
            weight="semibold"
          />
        </View>
      </View>

      {rings.length > 0 ? (
        <View
          style={{
            marginTop: 11,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          {rings.map((item) => (
            <View
              key={item.id}
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <QuotaHollowRing item={item} tokens={tokens} />
              <View style={{ minWidth: 0, flexShrink: 1 }}>
                <RNText
                  numberOfLines={1}
                  style={{
                    fontSize: 11,
                    lineHeight: 14,
                    fontWeight: "500",
                    color: tokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {item.label}
                </RNText>
                <RNText
                  numberOfLines={1}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      marginTop: 1,
                      fontSize: 13.5,
                      lineHeight: 17,
                      fontWeight: "700",
                      color: resolveRingValueColor(item, tokens),
                    },
                  ]}
                >
                  {item.percent !== null ? `${item.percent}%` : "–"}
                </RNText>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
});
