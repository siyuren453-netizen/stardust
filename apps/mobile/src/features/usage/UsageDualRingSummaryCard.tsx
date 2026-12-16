import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import type { UnifiedQuotaCardModel, UnifiedQuotaDetailTarget } from "../../custom/codexQuotaPool";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import {
  computeUsageWindowMetrics,
  isWeeklyUsageWindow,
  primaryUsageWindow,
  usageCardTitle,
  usageQuotaTone,
  usageToneColor,
  usageWindowTitle,
  useOpenUsageAccount,
} from "./UsageV3LimitsCard";

const RING_SIZE = 82;
const CENTER = RING_SIZE / 2;

function QuotaRing(props: {
  readonly radius: number;
  readonly percent: number | null;
  readonly color: string;
  readonly track: string;
}) {
  const { radius, percent, color, track } = props;
  if (percent === null) return null;
  const circumference = 2 * Math.PI * radius;
  return (
    <>
      <Circle cx={CENTER} cy={CENTER} r={radius} stroke={track} strokeWidth={5} fill="none" />
      {percent > 0 ? (
        <Circle
          cx={CENTER}
          cy={CENTER}
          r={radius}
          stroke={color}
          strokeWidth={5}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={percent < 100 ? [circumference, circumference] : undefined}
          strokeDashoffset={circumference * (1 - percent / 100)}
          rotation={-90}
          originX={CENTER}
          originY={CENTER}
        />
      ) : null}
    </>
  );
}

export function UsageDualRingSummaryCard(props: {
  readonly cards: readonly UnifiedQuotaCardModel[];
  readonly environmentIds: ReadonlyArray<EnvironmentId> | null;
  readonly onOpenDetail: (target: UnifiedQuotaDetailTarget) => void;
  readonly onRevealCard: (id: string) => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const openDetail = useOpenUsageAccount(props.environmentIds, props.onOpenDetail);
  const entries = props.cards
    .flatMap((card) => {
      if (card.workBuddySummary) return [];
      const primary = primaryUsageWindow(card.windows);
      if (!primary) return [];
      const weekly = card.windows.find(
        (window) =>
          window !== primary && isWeeklyUsageWindow(window) && Number.isFinite(window.percent),
      );
      return [{ card, primary, weekly }];
    })
    .slice(0, 3);
  if (entries.length === 0) return null;

  const single = entries.length === 1;
  const hasWeekly = entries.some(({ weekly }) => weekly !== undefined);
  const allSession = entries.every(({ primary }) => /^(session|5h)(:|$)/i.test(primary.key));
  const legend = allSession
    ? hasWeekly
      ? gt("Outer 5h · Inner weekly")
      : gt("Outer 5h")
    : hasWeekly
      ? gt("Outer quota · Inner weekly")
      : gt("Outer quota");

  return (
    <View
      testID="usage-dual-ring-summary"
      style={{
        backgroundColor: tokens.surfaceCard,
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 12,
        gap: 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: 4,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: "600", color: tokens.t1 }}>
          {gt("Remaining quota overview")}
        </Text>
        <Text style={{ fontSize: 12, color: tokens.t3 }}>{legend}</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 12 }}>
        {entries.map(({ card, primary, weekly }) => {
          const main = computeUsageWindowMetrics(primary);
          const inner = weekly ? computeUsageWindowMetrics(weekly) : null;
          const hasError = Boolean(
            card.authIssue || (card.accounts.length === 1 && card.accounts[0]?.isErrorStatus),
          );
          const tone = usageQuotaTone(main, hasError);
          const provider = usageCardTitle(card, gt);
          const count = card.accounts.length;
          const weeklyPercent = inner?.remainingPercent ?? null;
          const subtitle =
            card.environmentLabel ??
            (tone === "warning" && count > 1
              ? gt("{count} accounts · Going fast", { count })
              : weeklyPercent !== null
                ? count === 2
                  ? gt("{count} accounts · Week {percent}%", { count, percent: weeklyPercent })
                  : gt("Week {percent}% left", { percent: weeklyPercent })
                : count > 1
                  ? gt("{count} accounts", { count })
                  : usageWindowTitle(primary, gt));
          const target =
            count <= 1
              ? (card.singleAccountDetailTarget ?? card.accounts[0]?.detailTarget)
              : undefined;
          const value = main.remainingPercent === null ? "–" : `${main.remainingPercent}%`;

          return (
            <Pressable
              key={card.id}
              accessibilityRole="button"
              accessibilityLabel={gt("{provider} · {window} · {quota}", {
                provider: card.environmentLabel
                  ? `${provider} · ${card.environmentLabel}`
                  : provider,
                window: usageWindowTitle(primary, gt),
                quota:
                  main.remainingPercent === null
                    ? "–"
                    : gt("{percent}% left", { percent: main.remainingPercent }),
              })}
              accessibilityHint={subtitle}
              onPress={() => {
                if (target) {
                  openDetail(target);
                } else {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onRevealCard(card.id);
                }
              }}
              style={({ pressed }) => ({
                flexBasis: 78,
                flexGrow: 1,
                alignItems: "center",
                flexDirection: single ? "row" : "column",
                gap: single ? 14 : 3,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <View
                style={{
                  width: RING_SIZE,
                  height: RING_SIZE,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Svg width={RING_SIZE} height={RING_SIZE} style={StyleSheet.absoluteFill}>
                  <QuotaRing
                    radius={36}
                    percent={main.remainingPercent}
                    color={usageToneColor(tone, tokens, tokens.accentText)}
                    track={tokens.trackBg}
                  />
                  {inner ? (
                    <QuotaRing
                      radius={27}
                      percent={inner.remainingPercent}
                      color={usageToneColor(usageQuotaTone(inner, hasError), tokens, tokens.ok)}
                      track={tokens.trackBg}
                    />
                  ) : null}
                </Svg>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.3}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { maxWidth: 49, fontSize: 17, fontWeight: "700", color: tokens.t1 },
                  ]}
                >
                  {value}
                </Text>
              </View>
              <View style={{ flexShrink: 1, maxWidth: "100%", gap: 3 }}>
                <Text
                  numberOfLines={2}
                  style={{
                    textAlign: single ? "left" : "center",
                    fontSize: single ? 16 : 13,
                    fontWeight: "600",
                    color: tokens.t1,
                  }}
                >
                  {provider}
                </Text>
                <Text
                  numberOfLines={2}
                  style={{
                    textAlign: single ? "left" : "center",
                    fontSize: single ? 14 : 12,
                    color: usageToneColor(tone, tokens, tokens.t2),
                  }}
                >
                  {subtitle}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
