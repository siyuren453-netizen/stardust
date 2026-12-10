import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { createContext, use, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import {
  isChineseLocale,
  type UnifiedQuotaAccountItem,
  type UnifiedQuotaCardModel,
  type UnifiedQuotaDetailTarget,
  type UnifiedQuotaWindowItem,
} from "../../custom/codexQuotaPool";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const FIVE_HOURS_MS = 5 * 3_600_000;
const ONE_DAY_MS = 24 * 3_600_000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;
const ONE_MONTH_MS = 30 * ONE_DAY_MS;

function inferWindowDurationMs(window: UnifiedQuotaWindowItem): number | null {
  const hint = `${window.key} ${window.label}`.toLowerCase();
  if (
    hint.includes("5h") ||
    hint.includes("5 小时") ||
    hint.includes("session") ||
    hint.includes("5-hour")
  ) {
    return FIVE_HOURS_MS;
  }
  if (hint.includes("week") || hint.includes("周") || hint.includes("7d")) {
    return ONE_WEEK_MS;
  }
  if (hint.includes("month") || hint.includes("月") || hint.includes("30d")) {
    return ONE_MONTH_MS;
  }
  if (
    hint.includes("day") ||
    hint.includes("24h") ||
    hint.includes("今日") ||
    hint.includes("天")
  ) {
    return ONE_DAY_MS;
  }
  if (window.resetsInMs !== null && Number.isFinite(window.resetsInMs)) {
    if (window.resetsInMs <= FIVE_HOURS_MS) return FIVE_HOURS_MS;
    if (window.resetsInMs <= ONE_WEEK_MS) return ONE_WEEK_MS;
  }
  return null;
}

export function computeUsageWindowMetrics(window: UnifiedQuotaWindowItem): {
  readonly usedPercent: number | null;
  readonly pacePercent: number | null;
  readonly overPace: boolean;
} {
  const usedPercent =
    window.percent !== null && Number.isFinite(window.percent)
      ? Math.max(0, Math.min(100, Math.round(100 - window.percent)))
      : null;
  const durationMs = inferWindowDurationMs(window);
  let pacePercent: number | null = null;
  if (
    durationMs !== null &&
    window.resetsInMs !== null &&
    Number.isFinite(window.resetsInMs) &&
    window.resetsInMs >= 0
  ) {
    const elapsedRatio = 1 - Math.min(durationMs, window.resetsInMs) / durationMs;
    pacePercent = Math.max(0, Math.min(100, Math.round(elapsedRatio * 100)));
  }
  const overPace = usedPercent !== null && pacePercent !== null && usedPercent > pacePercent;
  return { usedPercent, pacePercent, overPace };
}

function formatDetailedResetCopy(
  resetsInMs: number | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (resetsInMs === null || !Number.isFinite(resetsInMs) || resetsInMs <= 0) return null;
  const totalMinutes = Math.max(1, Math.round(resetsInMs / 60_000));
  if (totalMinutes < 60) {
    return gt("Resets in {minutes}m", { minutes: totalMinutes });
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return gt("Resets in {hours}h", { hours: totalHours });
    }
    return gt("Resets in {hours}h {minutes}m", { hours: totalHours, minutes: remMinutes });
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (remHours === 0) {
    return gt("Resets in {days}d", { days });
  }
  return gt("Resets in {days}d {hours}h", { days, hours: remHours });
}

function normalizeWindowTitle(
  window: UnifiedQuotaWindowItem,
  driver: string | null,
  zh: boolean,
): string {
  let label = window.label.trim();
  if (driver === "antigravity") {
    label = label.replace(/^Gemini\s*·\s*/i, "");
  }
  const lower = label.toLowerCase();
  if (zh) {
    if (lower === "5h" || lower === "5小时" || lower === "session") return "5 小时";
    if (lower === "weekly" || lower === "每周" || lower === "7d") return "本周";
    if (lower === "monthly" || lower === "每月") return "本月";
  }
  return label;
}

export const UsageAccountNavigationContext = createContext<
  | ((
      target: UnifiedQuotaDetailTarget,
      environmentIds: ReadonlyArray<EnvironmentId> | null,
    ) => void)
  | null
>(null);

export function UsageV3LimitsCard(props: {
  readonly card: UnifiedQuotaCardModel;
  readonly environmentIds: ReadonlyArray<EnvironmentId> | null;
  readonly onOpenDetail: (target: UnifiedQuotaDetailTarget) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const [expanded, setExpanded] = useState(false);

  const openUsageAccount = use(UsageAccountNavigationContext);
  const openDetail = (target: UnifiedQuotaDetailTarget) => {
    if (openUsageAccount) {
      openUsageAccount(target, props.environmentIds);
    } else {
      props.onOpenDetail(target);
    }
  };
  const isPool = props.card.accounts.length > 1;
  const singleAccount = isPool ? undefined : props.card.accounts[0];
  const singleAccountTarget = props.card.singleAccountDetailTarget ?? singleAccount?.detailTarget;
  const productName = resolveAgentProductName({ provider: props.card.driver });
  const headingTitle = isPool
    ? gt("{provider} pool", { provider: productName })
    : productName || props.card.title;
  const kindLabel = isPool
    ? gt("{count} accounts", { count: props.card.accounts.length })
    : singleAccount?.plan;

  const windowMetrics = props.card.windows.map((win) => ({
    win,
    title: normalizeWindowTitle(win, props.card.driver, zh),
    resetCopy: formatDetailedResetCopy(win.resetsInMs, gt),
    ...computeUsageWindowMetrics(win),
  }));

  const overPaceWindow = windowMetrics.find((entry) => entry.overPace);
  const stateLabel = props.card.authIssue
    ? gt("Needs attention")
    : singleAccount && (!singleAccount.usable || singleAccount.isErrorStatus)
      ? singleAccount.statusLabel
      : overPaceWindow
        ? gt("{window} ahead", { window: overPaceWindow.title })
        : (singleAccount?.statusLabel ?? props.card.badges[0]?.text ?? gt("Unavailable"));
  const isOverState = Boolean(
    overPaceWindow ||
    props.card.authIssue ||
    singleAccount?.isErrorStatus ||
    singleAccount?.usable === false,
  );

  const card = (
    <View
      testID={`usage-v3-card-${props.card.id}`}
      style={{
        backgroundColor: tokens.surfaceCard,
        borderRadius: 18,
        paddingHorizontal: 15,
        paddingVertical: 13,
        gap: 11,
      }}
    >
      {/* Head: real icon + product name + plan kind | state */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
          <ProviderIcon provider={props.card.driver} size={16} />
          <Text
            numberOfLines={1}
            style={{ fontSize: 15, fontWeight: "500", color: tokens.t1, flexShrink: 1 }}
          >
            {headingTitle}
          </Text>
          {kindLabel ? (
            <Text
              numberOfLines={1}
              style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t3 }]}
            >
              {kindLabel}
            </Text>
          ) : null}
        </View>
        <Text
          numberOfLines={1}
          style={{
            fontSize: 12.5,
            fontWeight: isOverState ? "500" : "400",
            color: isOverState ? tokens.paceOverText : tokens.t2,
          }}
        >
          {stateLabel}
        </Text>
      </View>

      {/* Auth issue fallback */}
      {props.card.authIssue ? (
        <Text style={{ fontSize: 13, color: tokens.t2 }}>{props.card.authIssue}</Text>
      ) : null}

      {/* Quota windows with pace marker & red over-pace segment */}
      {windowMetrics.map(({ win, title, resetCopy, usedPercent, pacePercent, overPace }) => {
        const clampedUsed = usedPercent ?? 0;
        const clampedPace = pacePercent ?? null;
        const baseFillWidth = overPace && clampedPace !== null ? clampedPace : clampedUsed;
        const overWidth =
          overPace && clampedPace !== null ? Math.max(0, clampedUsed - clampedPace) : 0;
        const valueLabel =
          usedPercent === null
            ? "--"
            : clampedPace !== null
              ? gt("{used}% · pace {pace}%", { used: usedPercent, pace: clampedPace })
              : `${usedPercent}%`;

        return (
          <View key={win.key} style={{ gap: 6 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "baseline",
                  gap: 6,
                  flex: 1,
                  minWidth: 0,
                }}
              >
                <Text style={{ fontSize: 13, color: tokens.t1 }}>{title}</Text>
                {resetCopy ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      { fontSize: 12, color: tokens.t3, flexShrink: 1 },
                    ]}
                  >
                    {resetCopy}
                  </Text>
                ) : null}
              </View>
              <Text
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 13,
                    fontWeight: overPace ? "500" : "400",
                    color: overPace ? tokens.paceOverText : tokens.t2,
                  },
                ]}
              >
                {valueLabel}
              </Text>
            </View>

            {/* 6px track with 2px x 12px pace tick */}
            <View style={{ height: 12, justifyContent: "center" }}>
              <View
                style={{
                  height: 6,
                  borderRadius: 9999,
                  backgroundColor: tokens.trackBg,
                  overflow: "hidden",
                  flexDirection: "row",
                }}
              >
                {baseFillWidth > 0 ? (
                  <View
                    style={{
                      width: `${baseFillWidth}%`,
                      height: "100%",
                      backgroundColor: tokens.quotaFill,
                      borderTopLeftRadius: 9999,
                      borderBottomLeftRadius: 9999,
                      borderTopRightRadius: overWidth > 0 ? 0 : 9999,
                      borderBottomRightRadius: overWidth > 0 ? 0 : 9999,
                    }}
                  />
                ) : null}
                {overWidth > 0 ? (
                  <View
                    style={{
                      width: `${overWidth}%`,
                      height: "100%",
                      backgroundColor: tokens.paceOver,
                      borderTopRightRadius: 9999,
                      borderBottomRightRadius: 9999,
                    }}
                  />
                ) : null}
              </View>
              {clampedPace !== null ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: `${clampedPace}%`,
                    marginLeft: -1,
                    width: 2,
                    height: 12,
                    borderRadius: 1,
                    backgroundColor: tokens.quotaPace,
                  }}
                />
              ) : null}
            </View>
          </View>
        );
      })}

      {/* Expandable pool accounts row matching 手机-10-用量.html (m-expand-row) */}
      {isPool ? (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
          <Pressable
            testID={`usage-v3-expand-${props.card.id}`}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded((current) => !current);
            }}
            style={({ pressed }) => ({
              minHeight: 38,
              paddingTop: 8,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t2 }]}>
              {expanded
                ? gt("Hide {count} accounts", { count: props.card.accounts.length })
                : gt("Expand {count} accounts", { count: props.card.accounts.length })}
            </Text>
            <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
              <Path
                d={expanded ? "m4 10 4-4 4 4" : "m6 4 4 4-4 4"}
                stroke={tokens.t3}
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Pressable>

          {expanded ? (
            <View style={{ gap: 6, paddingTop: 6 }}>
              {props.card.accounts.map((account: UnifiedQuotaAccountItem) => {
                const primaryWin = account.windows[0];
                const used =
                  primaryWin?.percent !== null && primaryWin?.percent !== undefined
                    ? Math.max(0, Math.min(100, Math.round(100 - primaryWin.percent)))
                    : null;
                return (
                  <Pressable
                    key={account.key}
                    accessibilityRole="button"
                    disabled={!account.detailTarget}
                    onPress={() => {
                      if (account.detailTarget) openDetail(account.detailTarget);
                    }}
                    style={({ pressed }) => ({
                      minHeight: 36,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 10,
                      backgroundColor: tokens.surfaceSubtle,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      opacity: pressed ? 0.72 : 1,
                    })}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}
                      >
                        {account.name}
                      </Text>
                      <Text numberOfLines={1} style={{ fontSize: 11.5, color: tokens.t3 }}>
                        {account.active ? gt("In use") : account.statusLabel}
                      </Text>
                    </View>
                    <Text
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 12.5,
                          fontWeight: "500",
                          color: account.isErrorStatus ? tokens.paceOverText : tokens.t2,
                        },
                      ]}
                    >
                      {used !== null ? `${used}%` : account.statusLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return singleAccountTarget ? (
    <Pressable
      accessibilityRole="button"
      onPress={() => openDetail(singleAccountTarget)}
      style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
    >
      {card}
    </Pressable>
  ) : (
    card
  );
}

export function UsageV3SummaryLine(props: { readonly cards: readonly UnifiedQuotaCardModel[] }) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

  const personalCount = props.cards.filter((card) => card.accounts.length <= 1).length;
  const poolCards = props.cards.filter((card) => card.accounts.length > 1);
  const poolCount = poolCards.length;
  const poolAccountCount = poolCards.reduce((sum, card) => sum + card.accounts.length, 0);

  if (props.cards.length === 0) return null;

  const text =
    poolCount > 0 && personalCount > 0
      ? gt("{personal} personal plans · {pools} pools ({accounts} accounts total)", {
          personal: personalCount,
          pools: poolCount,
          accounts: poolAccountCount,
        })
      : poolCount > 0
        ? gt("{pools} pools ({accounts} accounts total)", {
            pools: poolCount,
            accounts: poolAccountCount,
          })
        : gt("{personal} personal plans", { personal: personalCount });

  return (
    <Text
      testID="usage-v3-summary-line"
      style={[GLIMMER_TABULAR_NUM_STYLE, { paddingHorizontal: 2, fontSize: 13, color: tokens.t2 }]}
    >
      {text}
    </Text>
  );
}
