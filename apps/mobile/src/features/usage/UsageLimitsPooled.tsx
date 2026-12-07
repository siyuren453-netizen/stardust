import { useFormattingLocale } from "../../i18n/I18nProvider";
import { isLocalUsageAddress } from "./usageSourceLabels";
import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, isCustomApiEndpointProvider } from "@t3tools/contracts";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  paceRemainingPercent,
  remainingPercent,
  type LimitAccount,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ProviderIcon } from "../../components/ProviderIcon";
import {
  buildCodexQuotaPoolSummary,
  buildCodexUnifiedQuotaCard,
  buildHttpQuotaSourceUnifiedCard,
  buildLimitPoolUnifiedQuotaCard,
  filterRedundantCodexNotices,
  formatCodexResetDuration,
  formatUnifiedQuotaWindowLabel,
  isChineseLocale,
  orderProviderLimitWindows,
  quotaRemainingTone,
  useCodexQuotaPoolText,
  type CodexQuotaPoolSummary,
  type CodexQuotaPoolTranslator,
  type QuotaRemainingTone,
  type UnifiedQuotaBadge,
  type UnifiedQuotaCardModel,
  type UnifiedQuotaDetailTarget,
} from "../../custom/codexQuotaPool";
import { normalizeEffectiveQuotaWindows } from "../../custom/threadQuota";
import { cn } from "../../lib/cn";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { resolveThreadListV2ProviderDrivers } from "../threads/threadListV2";
import { environmentPresentations } from "../../state/presentation";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { ResetCredits, useRefreshLimits } from "./UsageLimitsSection";

/* oxlint-disable t3code/no-untranslated-copy -- Fable 5.2 Teal Glimmer Chinese quota copy mirrors the mobile design spec */
function formatRainyQuotaLabel(label: string, driver: string | null, zh: boolean): string {
  let next = label.trim();
  if (driver === "antigravity") {
    next = next.replace(/^Gemini\s*·\s*/i, "");
  }
  if (zh && next === "每周") {
    return "本周";
  }
  return next;
}

function formatRainyUsingLabel(zh: boolean): string {
  return zh ? "正在用" : "In use";
}

function clampRemainingPercent(remainingPercentValue: number | null): number | null {
  if (remainingPercentValue === null || !Number.isFinite(remainingPercentValue)) return null;
  return Math.max(0, Math.min(100, Math.round(remainingPercentValue)));
}

function resolveRainyQuotaToneColor(tone: QuotaRemainingTone, tokens: GlimmerDepthTokens): string {
  switch (tone) {
    case "healthy":
      return tokens.ok;
    case "warning":
      return tokens.warn;
    case "critical":
      return tokens.bad;
    case "unavailable":
      return tokens.t4;
  }
}

function formatRainyMeterResetCopy(input: {
  readonly remainingPercent: number | null;
  readonly resetsInMs: number | null;
  readonly description?: string | undefined;
  readonly tone: QuotaRemainingTone;
  readonly zh: boolean;
  readonly t: CodexQuotaPoolTranslator;
}): string | null {
  const { remainingPercent: remaining, resetsInMs, description, tone, zh, t } = input;
  let resetCopy: string | null = null;
  if (resetsInMs !== null) {
    const base = t("Resets in {duration}", {
      duration: formatCodexResetDuration(resetsInMs, t),
    });
    if (tone === "critical" && remaining !== null) {
      if (remaining <= 0) {
        resetCopy = zh ? `已用尽，${base}` : `Exhausted · ${base}`;
      } else {
        resetCopy = zh ? `余量不足，${base}` : `Low remaining · ${base}`;
      }
    } else {
      resetCopy = base;
    }
  } else if (remaining === 100) {
    resetCopy = zh ? "满额可用" : "Full";
  } else if (tone === "critical" && remaining !== null) {
    resetCopy = remaining <= 0 ? (zh ? "已用尽" : "Exhausted") : zh ? "余量不足" : "Low remaining";
  }
  if (resetCopy && description) {
    return `${resetCopy} · ${description}`;
  }
  return resetCopy ?? description ?? null;
}
/* oxlint-enable t3code/no-untranslated-copy */

function rainyGlimmerCardSurface(tokens: GlimmerDepthTokens) {
  return {
    marginHorizontal: 16,
    borderRadius: 16,
    backgroundColor: tokens.sheet,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.line,
    ...(!tokens.isDark
      ? {
          shadowColor: "#0F1724",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.04,
          shadowRadius: 6,
          elevation: 1,
        }
      : null),
  } as const;
}

function formatQuotaRefreshStatus(
  refreshing: boolean,
  lastRefreshedAt: number | null,
  now: number,
  t: CodexQuotaPoolTranslator,
  locale: string,
): string {
  if (refreshing) return t("Refreshing…");
  if (lastRefreshedAt !== null) {
    if (now - lastRefreshedAt < 60_000) return t("Updated just now");
    return t("Updated at {time}", {
      time: new Date(lastRefreshedAt).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
  }
  return t("Pull or tap to refresh live limits");
}

const QUOTA_BAR_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/35",
};

const QUOTA_DOT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/40",
};

const QUOTA_BADGE_TEXT_CLASS: Record<NonNullable<UnifiedQuotaBadge["tone"]>, string> = {
  primary: "text-foreground-muted",
  healthy: "text-emerald-500",
  warning: "text-amber-500",
  critical: "text-danger-foreground",
  muted: "text-foreground-muted",
};

const PROVIDER_DISPLAY_ORDER = ["codex", "claudeAgent", "antigravity", "cursor", "grok"] as const;

function providerOrderRank(driver: string | null): number {
  if (!driver) return PROVIDER_DISPLAY_ORDER.length + 1;
  const index = PROVIDER_DISPLAY_ORDER.indexOf(driver as (typeof PROVIDER_DISPLAY_ORDER)[number]);
  return index < 0 ? PROVIDER_DISPLAY_ORDER.length : index;
}

function RainyQuotaMeterRow(props: {
  readonly label: string;
  readonly driver: string | null;
  readonly remainingPercent: number | null;
  readonly resetsInMs: number | null;
  readonly description?: string | undefined;
  readonly tokens: GlimmerDepthTokens;
}) {
  const t = useCodexQuotaPoolText();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const remaining = clampRemainingPercent(props.remainingPercent);
  const tone = quotaRemainingTone(remaining);
  const barColor = resolveRainyQuotaToneColor(tone, props.tokens);
  const valueColor =
    tone === "critical"
      ? props.tokens.bad
      : tone === "warning"
        ? props.tokens.warn
        : tone === "unavailable"
          ? props.tokens.t3
          : props.tokens.t1;
  const displayLabel = formatRainyQuotaLabel(props.label, props.driver, zh);
  const resetCopy = formatRainyMeterResetCopy({
    remainingPercent: remaining,
    resetsInMs: props.resetsInMs,
    description: props.description,
    tone,
    zh,
    t,
  });

  return (
    <View style={{ marginTop: 11 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text
          numberOfLines={1}
          style={{
            minWidth: 52,
            maxWidth: 116,
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "500",
            color: props.tokens.t2,
          }}
        >
          {displayLabel}
        </Text>
        <View
          style={{
            flex: 1,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: props.tokens.line,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${remaining ?? 0}%`,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: barColor,
            }}
          />
        </View>
        <Text
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              width: 46,
              textAlign: "right",
              fontSize: 15,
              lineHeight: 18,
              fontWeight: "600",
              color: valueColor,
            },
          ]}
        >
          {remaining === null ? "–" : `${remaining}%`}
        </Text>
      </View>
      {resetCopy ? (
        <Text
          style={{
            marginLeft: 62,
            marginTop: 4,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "400",
            color: tone === "critical" ? props.tokens.bad : props.tokens.t3,
          }}
        >
          {resetCopy}
        </Text>
      ) : null}
    </View>
  );
}

function RainyQuotaMiniRow(props: {
  readonly label: string;
  readonly driver: string | null;
  readonly remainingPercent: number;
  readonly resetsInMs: number | null;
  readonly tokens: GlimmerDepthTokens;
}) {
  const t = useCodexQuotaPoolText();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const remaining = clampRemainingPercent(props.remainingPercent) ?? 0;
  const tone = quotaRemainingTone(remaining);
  const barColor = resolveRainyQuotaToneColor(tone, props.tokens);
  const valueColor =
    tone === "critical"
      ? props.tokens.bad
      : tone === "warning"
        ? props.tokens.warn
        : props.tokens.t2;
  const displayLabel = formatRainyQuotaLabel(props.label, props.driver, zh);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Text
        numberOfLines={1}
        style={{
          minWidth: 52,
          maxWidth: 104,
          fontSize: 12,
          lineHeight: 16,
          color: props.tokens.t3,
        }}
      >
        {displayLabel}
      </Text>
      <View
        style={{
          flex: 1,
          height: 5,
          borderRadius: 2.5,
          backgroundColor: props.tokens.line,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${remaining}%`,
            height: 5,
            borderRadius: 2.5,
            backgroundColor: barColor,
          }}
        />
      </View>
      <Text
        style={[
          GLIMMER_TABULAR_NUM_STYLE,
          {
            width: 38,
            textAlign: "right",
            fontSize: 13,
            lineHeight: 16,
            fontWeight: "600",
            color: valueColor,
          },
        ]}
      >
        {remaining}%
      </Text>
      {props.resetsInMs !== null ? (
        <Text
          numberOfLines={1}
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              width: 58,
              textAlign: "right",
              fontSize: 11,
              lineHeight: 16,
              color: tone === "critical" ? props.tokens.bad : props.tokens.t3,
            },
          ]}
        >
          {formatCodexResetDuration(props.resetsInMs, t)}
        </Text>
      ) : null}
    </View>
  );
}

function QuotaSummaryWindowBar(props: {
  readonly label: string;
  readonly percent: number | null;
  readonly resetsInMs: number | null;
  readonly description?: string | undefined;
}) {
  const t = useCodexQuotaPoolText();
  const tone = quotaRemainingTone(props.percent);
  const clamped = props.percent === null ? 0 : Math.max(0, Math.min(100, props.percent));
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground">
            {props.label}
          </Text>
          {props.resetsInMs !== null ? (
            <Text numberOfLines={1} className="shrink-0 text-xs tabular-nums text-foreground-muted">
              ·{" "}
              {t("Resets in {duration}", {
                duration: formatCodexResetDuration(props.resetsInMs, t),
              })}
            </Text>
          ) : null}
        </View>
        <Text className="shrink-0 text-sm font-t3-bold tabular-nums text-foreground">
          {props.percent === null ? "–" : `${props.percent}%`}
        </Text>
      </View>
      <View className="h-2 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className={cn("h-full rounded-full", QUOTA_BAR_TONE_CLASS[tone])}
          style={{ flex: clamped }}
        />
        <View style={{ flex: 100 - clamped }} />
      </View>
      {props.description ? (
        <Text className="text-2xs text-foreground-muted">{props.description}</Text>
      ) : null}
    </View>
  );
}

function QuotaMiniWindowBar(props: {
  readonly label: string;
  readonly percent: number;
  readonly resetsInMs: number | null;
}) {
  const t = useCodexQuotaPoolText();
  const tone = quotaRemainingTone(props.percent);
  const clamped = Math.max(0, Math.min(100, props.percent));
  return (
    <View className="flex-row items-center gap-2">
      <Text numberOfLines={1} className="w-16 shrink-0 text-2xs text-foreground-muted">
        {props.label}
      </Text>
      <View className="h-1.5 min-w-0 flex-1 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className={cn("h-full rounded-full", QUOTA_BAR_TONE_CLASS[tone])}
          style={{ flex: clamped }}
        />
        <View style={{ flex: 100 - clamped }} />
      </View>
      <Text className="w-9 shrink-0 text-right text-2xs font-t3-semibold tabular-nums text-foreground">
        {clamped}%
      </Text>
      {props.resetsInMs !== null ? (
        <Text
          numberOfLines={1}
          className="w-16 shrink-0 text-right text-2xs tabular-nums text-foreground-muted"
        >
          {formatCodexResetDuration(props.resetsInMs, t)}
        </Text>
      ) : null}
    </View>
  );
}

function UnifiedQuotaCard(props: {
  readonly card: UnifiedQuotaCardModel;
  readonly index: number;
  readonly isDriverWorking: boolean;
  readonly environmentIds: readonly string[] | null;
  readonly wide: boolean;
}) {
  const t = useCodexQuotaPoolText();
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const navigation = useNavigation();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const { card } = props;
  const collapsible = card.accounts.length >= 2;
  const [expanded, setExpanded] = useState(false);

  const openDetail = (target: UnifiedQuotaDetailTarget | undefined) => {
    if (!target) return;
    navigation.navigate("SettingsUsageAccount", {
      accountKey: target.accountKey,
      windowId: target.windowId,
      windowKind: target.windowKind,
      environmentIds: props.environmentIds,
    });
  };

  const singleTarget = !collapsible ? card.singleAccountDetailTarget : undefined;

  if (isRainyWindow) {
    const tokens = getGlimmerDepthTokens(themeAppearance);
    const isActiveUsing =
      !card.authIssue && (props.isDriverWorking || card.accounts.some((account) => account.active));
    const badgeSummary = card.badges.map((badge) => badge.text).join(" · ");
    const hasCriticalBadge = card.badges.some((badge) => badge.tone === "critical");
    const resetCreditCopy =
      !collapsible && card.singleAccountResetCredits
        ? gt(
            "{count, plural, one {{count} reset credit left} other {{count} reset credits left}}",
            { count: card.singleAccountResetCredits },
          )
        : null;
    const trailingCaption = [badgeSummary, resetCreditCopy].filter(Boolean).join(" · ");

    const headerRow = (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
        {card.driver ? (
          <ProviderIcon provider={card.driver} size={18} />
        ) : (
          <SymbolView name="globe" size={16} tintColor={tokens.t2} type="monochrome" />
        )}
        <View
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 6 }}
        >
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              fontSize: 16,
              lineHeight: 22,
              fontWeight: "600",
              color: tokens.t1,
            }}
          >
            {card.title}
          </Text>
          {card.environmentLabel ? (
            <Text numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 17, color: tokens.t3 }}>
              · {card.environmentLabel}
            </Text>
          ) : null}
        </View>
        {isActiveUsing ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              marginLeft: "auto",
              flexShrink: 0,
              backgroundColor: tokens.statusLiveBg,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 999,
            }}
          >
            <RunningStatusRing appearance={themeAppearance} size={11} strokeWidth={1.6} />
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: tokens.statusLiveColor,
              }}
            >
              {formatRainyUsingLabel(zh)}
            </Text>
          </View>
        ) : trailingCaption ? (
          <Text
            numberOfLines={1}
            style={{
              marginLeft: "auto",
              flexShrink: 1,
              maxWidth: "52%",
              textAlign: "right",
              fontSize: 12.5,
              lineHeight: 17,
              color: card.authIssue || hasCriticalBadge ? tokens.bad : tokens.t3,
            }}
          >
            {trailingCaption}
          </Text>
        ) : null}
        {singleTarget ? (
          <SymbolView
            name="chevron.right"
            size={11}
            tintColor={tokens.t4}
            type="monochrome"
            weight="semibold"
          />
        ) : null}
      </View>
    );

    return (
      <View
        style={{
          ...rainyGlimmerCardSurface(tokens),
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}
      >
        {singleTarget ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => openDetail(singleTarget)}
            className="active:opacity-65"
          >
            {headerRow}
          </Pressable>
        ) : (
          headerRow
        )}

        {isActiveUsing && (collapsible || resetCreditCopy) && trailingCaption ? (
          <Text
            numberOfLines={1}
            style={{
              marginTop: 4,
              fontSize: 12,
              lineHeight: 16,
              color: hasCriticalBadge ? tokens.bad : tokens.t3,
            }}
          >
            {trailingCaption}
          </Text>
        ) : null}

        {card.authIssue ? (
          <Text
            style={{
              marginTop: 10,
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "500",
              color: tokens.bad,
            }}
          >
            {card.authIssue}
          </Text>
        ) : card.windows.length > 0 ? (
          <View
            style={
              props.wide && card.windows.length === 2
                ? { flexDirection: "row", gap: 20 }
                : undefined
            }
          >
            {card.windows.map((window) => (
              <View
                key={window.key}
                style={
                  props.wide && card.windows.length === 2 ? { flex: 1, minWidth: 0 } : undefined
                }
              >
                <RainyQuotaMeterRow
                  label={window.label}
                  driver={card.driver}
                  remainingPercent={window.percent}
                  resetsInMs={window.resetsInMs}
                  description={window.description}
                  tokens={tokens}
                />
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ marginTop: 10, fontSize: 13, lineHeight: 18, color: tokens.t3 }}>
            {t("No quota data")}
          </Text>
        )}

        {collapsible ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded((value) => !value);
            }}
            className="flex-row items-center gap-1.5 self-start active:opacity-65"
            style={{ marginTop: 12, paddingVertical: 4 }}
          >
            <SymbolView
              name={expanded ? "chevron.down" : "chevron.right"}
              size={11}
              tintColor={tokens.t3}
              type="monochrome"
              weight="semibold"
            />
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "500", color: tokens.t2 }}>
              {expanded
                ? t("Hide accounts")
                : t("Inspect accounts ({count})", { count: card.accounts.length })}
            </Text>
          </Pressable>
        ) : null}

        {collapsible && expanded ? (
          <View style={{ marginTop: 10, gap: 8 }}>
            {card.accounts.map((account) => {
              const unusable = !account.usable;
              const canOpenDetail = account.detailTarget !== undefined;
              const metaParts = [
                formatProviderPlanName(account.plan),
                account.resetCredits && !unusable
                  ? gt(
                      "{count, plural, one {{count} reset credit left} other {{count} reset credits left}}",
                      { count: account.resetCredits },
                    )
                  : null,
                account.inPool === false ? t("Outside pool") : null,
              ].filter((part): part is string => Boolean(part));
              return (
                <Pressable
                  key={account.key}
                  accessibilityRole={canOpenDetail ? "button" : undefined}
                  disabled={!canOpenDetail}
                  onPress={() => openDetail(account.detailTarget)}
                  className={cn(canOpenDetail && "active:opacity-65")}
                  style={{
                    borderRadius: 12,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: tokens.line,
                    backgroundColor: tokens.sheet2,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    gap: 8,
                    opacity: unusable ? 0.62 : 1,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {account.active ? (
                      <GlimmerLampDot appearance={themeAppearance} size="sm" />
                    ) : null}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 14,
                          lineHeight: 19,
                          fontWeight: "500",
                          color: tokens.t1,
                        }}
                      >
                        {account.name}
                      </Text>
                      {metaParts.length > 0 ? (
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}
                        >
                          {metaParts.join(" · ")}
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: account.active ? "500" : "400",
                        color: account.isErrorStatus
                          ? tokens.bad
                          : account.active
                            ? tokens.lampText
                            : tokens.t3,
                      }}
                    >
                      {account.active ? t("Primary account") : account.statusLabel}
                    </Text>
                    {canOpenDetail ? (
                      <SymbolView
                        name="chevron.right"
                        size={11}
                        tintColor={tokens.t4}
                        type="monochrome"
                        weight="semibold"
                      />
                    ) : null}
                  </View>
                  {!unusable && account.windows.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      {account.windows.map((window) =>
                        window.percent !== null ? (
                          <RainyQuotaMiniRow
                            key={window.key}
                            label={window.label}
                            driver={card.driver}
                            remainingPercent={window.percent}
                            resetsInMs={window.resetsInMs}
                            tokens={tokens}
                          />
                        ) : null,
                      )}
                    </View>
                  ) : !unusable && account.needsRefresh ? (
                    <Text style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}>
                      {t("Refresh due")}
                    </Text>
                  ) : !unusable ? (
                    <Text style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}>
                      {t("No quota data")}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  }

  const finitePercents = card.windows
    .map((window) => window.percent)
    .filter((value): value is number => value !== null);
  const headlinePercent = finitePercents.length > 0 ? Math.min(...finitePercents) : null;
  const headlineTone = quotaRemainingTone(headlinePercent);
  const headlineToneClass =
    headlineTone === "critical"
      ? "text-danger-foreground"
      : headlineTone === "warning"
        ? "text-amber-500"
        : headlineTone === "healthy"
          ? "text-emerald-500"
          : "text-foreground-muted";
  const headerContent = (
    <View className="min-w-0 flex-1 gap-2">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
          {card.driver ? (
            <ProviderIcon provider={card.driver} size={18} />
          ) : (
            <SymbolView
              name="globe"
              size={16}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          )}
          <Text numberOfLines={1} className="shrink text-base font-t3-semibold text-foreground">
            {card.title}
          </Text>
          {card.environmentLabel ? (
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              · {card.environmentLabel}
            </Text>
          ) : null}
        </View>
        <View className="shrink-0 flex-row items-center gap-1.5">
          {headlinePercent !== null && !card.authIssue ? (
            <Text className={cn("text-lg font-t3-bold tabular-nums", headlineToneClass)}>
              {headlinePercent}%
            </Text>
          ) : null}
          {singleTarget ? (
            <SymbolView
              name="chevron.right"
              size={11}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          ) : null}
        </View>
      </View>
      <View className="flex-row flex-wrap items-center gap-1.5">
        {card.badges.map((badge) => (
          <View
            key={`${badge.icon ?? "plain"}:${badge.text}`}
            className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5"
          >
            {badge.icon === "pool" ? (
              <SymbolView
                name="arrow.left.arrow.right"
                size={10}
                tintColorClassName={
                  badge.tone === "primary" ? "accent-primary" : "accent-icon-muted"
                }
                type="monochrome"
              />
            ) : null}
            <Text
              className={cn(
                "text-2xs font-t3-medium tabular-nums",
                QUOTA_BADGE_TEXT_CLASS[badge.tone ?? "muted"],
              )}
            >
              {badge.text}
            </Text>
          </View>
        ))}
        {!collapsible && card.singleAccountResetCredits ? (
          <View className="rounded-full bg-subtle-strong px-2.5 py-0.5">
            <Text className="text-2xs font-t3-medium tabular-nums text-foreground">
              {gt(
                "{count, plural, one {{count} reset credit left} other {{count} reset credits left}}",
                { count: card.singleAccountResetCredits },
              )}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <View className="gap-3.5 rounded-[20px] border-continuous bg-grouped-card p-4">
      {singleTarget ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => openDetail(singleTarget)}
          className="flex-row items-start justify-between gap-2 active:opacity-75"
        >
          {headerContent}
        </Pressable>
      ) : (
        <View className="flex-row items-start justify-between gap-2">{headerContent}</View>
      )}

      {card.authIssue ? (
        <View className="rounded-xl border border-danger-border bg-danger/10 px-3.5 py-2.5">
          <Text className="text-sm font-t3-medium text-danger-foreground">{card.authIssue}</Text>
        </View>
      ) : card.windows.length > 0 ? (
        <View
          className={cn(
            props.wide && card.windows.length === 2
              ? "flex-row gap-4 rounded-2xl bg-subtle/50 p-3.5"
              : "gap-3 rounded-2xl bg-subtle/50 p-3.5",
          )}
        >
          {card.windows.map((window) => (
            <View
              key={window.key}
              className={props.wide && card.windows.length === 2 ? "min-w-0 flex-1" : undefined}
            >
              <QuotaSummaryWindowBar
                label={window.label}
                percent={window.percent}
                resetsInMs={window.resetsInMs}
                description={window.description}
              />
            </View>
          ))}
        </View>
      ) : (
        <Text className="text-xs text-foreground-muted">{t("No quota data")}</Text>
      )}

      {collapsible ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            void Haptics.selectionAsync();
            setExpanded((value) => !value);
          }}
          className="min-h-8 flex-row items-center gap-1.5 self-start rounded-lg px-1 py-1 active:opacity-70"
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={11}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {expanded
              ? t("Hide accounts")
              : t("Inspect accounts ({count})", { count: card.accounts.length })}
          </Text>
        </Pressable>
      ) : null}

      {collapsible && expanded ? (
        <View className="gap-2">
          {card.accounts.map((account) => {
            const unusable = !account.usable;
            const canOpenDetail = account.detailTarget !== undefined;
            return (
              <Pressable
                key={account.key}
                accessibilityRole={canOpenDetail ? "button" : undefined}
                disabled={!canOpenDetail}
                onPress={() => openDetail(account.detailTarget)}
                className={cn(
                  "gap-2 rounded-2xl border border-border-subtle bg-subtle/35 px-3.5 py-3",
                  canOpenDetail && "active:opacity-75",
                  unusable && "opacity-65",
                )}
              >
                <View className="gap-1.5">
                  <View className="flex-row items-center gap-1.5">
                    <View
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        QUOTA_DOT_TONE_CLASS[account.dotTone],
                      )}
                    />
                    <Text
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground"
                    >
                      {account.name}
                    </Text>
                    <View className="shrink-0 rounded-full bg-subtle px-2 py-0.5">
                      <Text
                        numberOfLines={1}
                        className={cn(
                          "text-2xs font-t3-medium",
                          account.isErrorStatus
                            ? "text-danger-foreground"
                            : account.usable
                              ? "text-emerald-500"
                              : "text-foreground-muted",
                        )}
                      >
                        {account.statusLabel}
                      </Text>
                    </View>
                  </View>
                  {account.plan ||
                  (account.resetCredits && !unusable) ||
                  account.active ||
                  account.inPool === false ? (
                    <View className="flex-row flex-wrap items-center gap-1.5 pl-3.5">
                      {account.plan ? (
                        <View className="rounded-full bg-subtle px-2 py-0.5">
                          <Text className="text-3xs font-t3-medium text-foreground-muted">
                            {formatProviderPlanName(account.plan)}
                          </Text>
                        </View>
                      ) : null}
                      {account.resetCredits && !unusable ? (
                        <View className="rounded-full bg-subtle-strong px-2 py-0.5">
                          <Text className="text-3xs font-t3-medium tabular-nums text-foreground">
                            {gt(
                              "{count, plural, one {{count} reset credit left} other {{count} reset credits left}}",
                              { count: account.resetCredits },
                            )}
                          </Text>
                        </View>
                      ) : null}
                      {account.active ? (
                        <View className="rounded-full bg-subtle-strong px-2 py-0.5">
                          <Text className="text-3xs font-t3-semibold text-foreground">
                            {t("Primary account")}
                          </Text>
                        </View>
                      ) : null}
                      {account.inPool === false ? (
                        <View className="rounded-full bg-subtle px-2 py-0.5">
                          <Text className="text-3xs text-foreground-muted">
                            {t("Outside pool")}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
                {!unusable && account.windows.length > 0 ? (
                  <View className="gap-1 pl-3.5">
                    {account.windows.map((window) =>
                      window.percent !== null ? (
                        <QuotaMiniWindowBar
                          key={window.key}
                          label={window.label}
                          percent={window.percent}
                          resetsInMs={window.resetsInMs}
                        />
                      ) : null,
                    )}
                  </View>
                ) : !unusable && account.needsRefresh ? (
                  <Text className="pl-3.5 text-2xs text-foreground-muted">{t("Refresh due")}</Text>
                ) : !unusable ? (
                  <Text className="pl-3.5 text-2xs text-foreground-muted">
                    {t("No quota data")}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
  refreshing = false,
  lastRefreshedAt = null,
  onRefresh,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
  readonly refreshing?: boolean;
  readonly lastRefreshedAt?: number | null;
  readonly onRefresh?: (() => void) | undefined;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const activeDrivers = new Set<string>();
  for (const thread of threads) {
    if (!isThreadWorking(thread)) continue;
    const providers = selected.get(thread.environmentId)?.serverConfig?.providers;
    if (!providers) continue;
    const subscriptionProviders = providers.filter(
      (provider) => !isCustomApiEndpointProvider(provider),
    );
    for (const driver of resolveThreadListV2ProviderDrivers(thread, subscriptionProviders)) {
      activeDrivers.add(driver);
    }
  }
  const m = useMessages();
  const t = useCodexQuotaPoolText();
  const locale = useFormattingLocale();
  const gt = useGT();
  const showEnvironmentNames =
    [...presentations.values()].filter(
      (presentation) => presentation.connection.phase === "connected",
    ).length > 1;
  const limitAccounts = collectLimitAccounts(selected, showEnvironmentNames);
  const pools = collectLimitPools(limitAccounts, now);
  const quotaSources = collectHttpQuotaSources(selected, showEnvironmentNames);
  const sourceName = (label: string) =>
    isLocalUsageAddress(label) ? gt("External limits source") : label;
  const rawNotices = collectLimitNotices(selected, m, showEnvironmentNames, sourceName);
  const externalLinks = collectExternalUsageLinks(selected, m, showEnvironmentNames);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;

  const codexPoolEntries: Array<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly summary: CodexQuotaPoolSummary;
  }> = [];
  for (const [environmentId, presentation] of selected) {
    const serverConfig = presentation.serverConfig;
    if (!serverConfig) continue;
    const summary = buildCodexQuotaPoolSummary({
      providers: serverConfig.providers,
      settings: serverConfig.settings,
      now,
      connected: presentation.connection.phase === "connected",
    });
    if (summary && summary.totalCount >= 1) {
      codexPoolEntries.push({
        environmentId,
        environmentLabel: presentation.entry.target.label,
        summary,
      });
    }
  }

  const limitAccountByInstanceId = new Map<string, LimitAccount>();
  for (const account of limitAccounts) {
    for (const instance of account.instances ?? []) {
      limitAccountByInstanceId.set(`${instance.environmentId}:${instance.instanceId}`, account);
    }
  }
  const codexLimitWindows = pools.find((pool) => pool.driver === "codex")?.windows ?? [];
  const allCodexPoolAccounts = codexPoolEntries.flatMap((entry) => entry.summary.accounts);
  const notices = filterRedundantCodexNotices(rawNotices, allCodexPoolAccounts);
  const environmentIdsParam = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];

  // Never render a second Codex card when the Codex smart pool card already covers Codex.
  const remainingPools =
    codexPoolEntries.length > 0 ? pools.filter((pool) => pool.driver !== "codex") : pools;

  const cards: UnifiedQuotaCardModel[] = [
    ...codexPoolEntries.map((entry) =>
      buildCodexUnifiedQuotaCard({
        environmentId: entry.environmentId,
        environmentLabel:
          showEnvironmentNames && codexPoolEntries.length > 1 ? entry.environmentLabel : null,
        summary: entry.summary,
        limitAccountByInstanceId,
        codexPoolWindows: codexLimitWindows,
        t,
      }),
    ),
    ...remainingPools.map((pool) =>
      buildLimitPoolUnifiedQuotaCard({
        pool,
        driverLabel: providerClients.get(pool.driver)?.label ?? pool.driver,
        now,
        t,
        windowDetail:
          pool.driver === "cursor"
            ? (window) => cursorUsageWindowDetails(window.id, pool, m)
            : undefined,
      }),
    ),
    ...quotaSources
      .filter((source) => (source.quotaAccounts?.length ?? 0) > 0)
      .map((source) =>
        buildHttpQuotaSourceUnifiedCard({
          key: source.key,
          label: sourceName(source.label),
          quotaAccounts: source.quotaAccounts ?? [],
          now,
          t,
        }),
      ),
  ];

  // Hermes lacks Array#toSorted; copy before sorting.
  const orderedCards = [...cards].sort(
    (left, right) => providerOrderRank(left.driver) - providerOrderRank(right.driver),
  );

  return (
    <View
      className={cn(!isRainyWindow && "gap-3.5")}
      style={isRainyWindow ? { marginTop: 12, gap: 12 } : undefined}
    >
      {!isRainyWindow && onRefresh ? (
        <View className="flex-row items-center justify-between gap-2 px-1">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 text-xs tabular-nums text-foreground-muted"
          >
            {formatQuotaRefreshStatus(refreshing, lastRefreshedAt, now, t, locale)}
          </Text>
          {refreshing ? (
            <AppActivityIndicator size="small" colorClassName="accent-primary" />
          ) : null}
        </View>
      ) : null}
      {orderedCards.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 ? (
        <Text
          className="px-5 py-12 text-center text-base text-foreground-muted"
          style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
        >
          {selected.size === 0
            ? gt("Select an environment to see limits.")
            : gt("No provider on the selected environments reports subscription limits.")}
        </Text>
      ) : null}
      {orderedCards.map((card, index) => (
        <UnifiedQuotaCard
          key={card.id}
          card={card}
          index={index}
          isDriverWorking={card.driver !== null && activeDrivers.has(card.driver)}
          environmentIds={environmentIdsParam}
          wide={wide}
        />
      ))}
      {externalLinks.map((link) => (
        <View
          key={link.url}
          className={cn(
            !isRainyWindow && "gap-2.5 rounded-[20px] border-continuous bg-grouped-card p-4",
          )}
          style={
            rainyTokens
              ? {
                  ...rainyGlimmerCardSurface(rainyTokens),
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  gap: 6,
                }
              : undefined
          }
        >
          <Text
            className="text-base font-t3-semibold text-foreground"
            style={
              rainyTokens
                ? { fontSize: 17, lineHeight: 22, fontWeight: "600", color: rainyTokens.t1 }
                : undefined
            }
          >
            {link.label}
          </Text>
          <Text
            className="text-xs text-foreground-muted"
            style={
              rainyTokens ? { fontSize: 12, lineHeight: 16, color: rainyTokens.t3 } : undefined
            }
          >
            {link.accounts.join(", ")}
          </Text>
          {link.message ? (
            <Text
              className="text-sm text-foreground-muted"
              style={
                rainyTokens ? { fontSize: 13, lineHeight: 18, color: rainyTokens.t2 } : undefined
              }
            >
              {link.message}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-10 justify-center self-start active:opacity-65"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text
              className="text-sm font-t3-medium text-primary"
              style={
                rainyTokens
                  ? { fontSize: 14, lineHeight: 20, fontWeight: "500", color: rainyTokens.lampText }
                  : undefined
              }
            >
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className={cn(
            "flex-row items-start gap-2.5",
            !isRainyWindow && "rounded-2xl border border-warning-border bg-warning px-3.5 py-3",
          )}
          style={
            rainyTokens
              ? {
                  ...rainyGlimmerCardSurface(rainyTokens),
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                }
              : undefined
          }
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={15}
            tintColor={rainyTokens?.bad}
            tintColorClassName={rainyTokens ? undefined : "accent-warning-foreground"}
          />
          <View className="min-w-0 flex-1 gap-1">
            {notices.map((notice) => (
              <Text
                key={notice}
                className={cn("text-sm font-t3-medium", !rainyTokens && "text-warning-foreground")}
                style={
                  rainyTokens ? { fontSize: 13, lineHeight: 18, color: rainyTokens.t2 } : undefined
                }
              >
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text
                className={cn("text-sm font-t3-medium", !rainyTokens && "text-warning-foreground")}
                style={
                  rainyTokens ? { fontSize: 13, lineHeight: 18, color: rainyTokens.bad } : undefined
                }
              >
                {showEnvironmentNames
                  ? gt("{computers} could not refresh limits. Showing saved limits.", {
                      computers: failedLabels.join(", "),
                    })
                  : gt("Could not refresh. Showing the last saved limits.")}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {rainyTokens && onRefresh ? (
        <View
          style={{
            marginHorizontal: 16,
            marginTop: 18,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text
            numberOfLines={1}
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { flex: 1, fontSize: 12, lineHeight: 17, color: rainyTokens.t3 },
            ]}
          >
            {formatQuotaRefreshStatus(refreshing, lastRefreshedAt, now, t, locale)}
          </Text>
          {refreshing ? <AppActivityIndicator size="small" color={rainyTokens.lampText} /> : null}
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const locale = useFormattingLocale();
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const t = useCodexQuotaPoolText();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const limits = useRefreshLimits(selectedIds, false);
  const now = limits.now;
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const showEnvironmentNames =
    [...presentations.values()].filter(
      (presentation) => presentation.connection.phase === "connected",
    ).length > 1;
  const accounts = collectLimitAccounts(selected, showEnvironmentNames);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const showSignedInComputers = showEnvironmentNames && Boolean(account?.environments.length);
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window =
    pool?.members.find((member) => member.account.key === accountKey)?.window ??
    account?.limits.windows.find(
      (candidate) => candidate.id === windowId && candidate.kind === windowKind,
    ) ??
    account?.limits.windows[0];
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  const orderedWindows = account
    ? orderProviderLimitWindows(
        account.driver,
        normalizeEffectiveQuotaWindows(account.driver, account.limits.windows, now),
      )
    : [];
  const headerActions = limits.hasConnectedEnvironments
    ? [
        {
          accessibilityLabel: t("Refresh limits"),
          icon: "arrow.clockwise" as const,
          loading: limits.refreshing,
          disabled: limits.refreshing,
          onPress: () => void limits.refresh(),
        },
      ]
    : undefined;

  return (
    <SettingsScreen title={gt("Account", { $context: "screen title" })} actions={headerActions}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName={isRainyWindow ? undefined : "gap-5 px-4 pt-4"}
        contentContainerStyle={{
          ...(isRainyWindow ? { paddingTop: 12 } : null),
          paddingBottom: Math.max(insets.bottom, 20) + 32,
        }}
        refreshControl={
          limits.hasConnectedEnvironments ? (
            <RefreshControl
              refreshing={limits.refreshing}
              onRefresh={() => void limits.refresh()}
            />
          ) : undefined
        }
      >
        {!account || !window ? (
          <Text
            className="px-5 text-base text-foreground-muted"
            style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
          >
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View
              className="gap-1.5"
              style={rainyTokens ? { paddingHorizontal: 16, paddingBottom: 14 } : undefined}
            >
              <View className="flex-row items-center gap-2.5">
                <ProviderIcon provider={account.driver} size={22} />
                <Text
                  className="flex-1 text-xl font-t3-bold text-foreground"
                  style={rainyTokens ? { color: rainyTokens.t1 } : undefined}
                >
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    revealed ? gt("Hide account email") : gt("Reveal account email")
                  }
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[36px] justify-center"
                >
                  <Text
                    className="text-sm text-foreground-muted"
                    style={rainyTokens ? { color: rainyTokens.t2 } : undefined}
                  >
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text
                  selectable
                  className="text-sm text-foreground-muted"
                  style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
                >
                  {formatProviderPlanName(account.plan)}
                </Text>
              ) : null}
            </View>
            <View
              className={cn(
                !isRainyWindow && "gap-3 rounded-[20px] border-continuous bg-grouped-card p-4",
              )}
              style={
                rainyTokens
                  ? {
                      ...rainyGlimmerCardSurface(rainyTokens),
                      paddingHorizontal: 16,
                      paddingTop: 12,
                      paddingBottom: 16,
                      gap: 8,
                    }
                  : undefined
              }
            >
              {orderedWindows.length > 0 ? (
                rainyTokens ? (
                  <View>
                    {orderedWindows.map((reading) => (
                      <RainyQuotaMeterRow
                        key={`${reading.kind}:${reading.id}`}
                        label={formatUnifiedQuotaWindowLabel(reading, account.driver, t)}
                        driver={account.driver}
                        remainingPercent={reading.remainingPercent}
                        resetsInMs={reading.resetsInMs}
                        tokens={rainyTokens}
                      />
                    ))}
                  </View>
                ) : (
                  <View className="gap-3 rounded-2xl bg-subtle/50 p-3.5">
                    {orderedWindows.map((reading) => (
                      <QuotaSummaryWindowBar
                        key={`${reading.kind}:${reading.id}`}
                        label={formatUnifiedQuotaWindowLabel(reading, account.driver, t)}
                        percent={reading.remainingPercent}
                        resetsInMs={reading.resetsInMs}
                      />
                    ))}
                  </View>
                )
              ) : (
                <>
                  <Text
                    className="text-sm font-t3-medium text-foreground"
                    style={rainyTokens ? { color: rainyTokens.t2 } : undefined}
                  >
                    {formatUnifiedQuotaWindowLabel(window, account.driver, t)}
                  </Text>
                  <Text
                    className="text-3xl font-t3-bold tabular-nums text-foreground"
                    style={
                      rainyTokens
                        ? [GLIMMER_TABULAR_NUM_STYLE, { color: rainyTokens.t1 }]
                        : undefined
                    }
                  >
                    <T>
                      <Var>{remainingPercent(window)}</Var>% left
                    </T>
                  </Text>
                </>
              )}
              {window.resetsAt ? (
                <Text
                  selectable
                  className="text-sm text-foreground-muted"
                  style={
                    rainyTokens ? { marginTop: 6, fontSize: 13, color: rainyTokens.t3 } : undefined
                  }
                >
                  {gt("Resets at {time}", {
                    time: new Date(window.resetsAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text
                  className="text-sm text-foreground-muted"
                  style={rainyTokens ? { fontSize: 13, color: rainyTokens.t3 } : undefined}
                >
                  {gt("At a steady pace, {percent}% would be left now", { percent: evenPace })}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text
                  className="text-sm text-foreground-muted"
                  style={rainyTokens ? { fontSize: 13, color: rainyTokens.t3 } : undefined}
                >
                  {gt("At reset, {percent}% of the total allowance becomes available again", {
                    percent: reset.restoresPercent,
                  })}
                </Text>
              ) : null}
            </View>
            {showSignedInComputers || account.sourceLabel ? (
              <View
                className={cn(
                  !isRainyWindow && "gap-2 rounded-[20px] border-continuous bg-grouped-card p-4",
                )}
                style={
                  rainyTokens
                    ? {
                        ...rainyGlimmerCardSurface(rainyTokens),
                        marginTop: 12,
                        paddingHorizontal: 16,
                        paddingVertical: 14,
                        gap: 6,
                      }
                    : undefined
                }
              >
                <Text
                  className="text-sm font-t3-medium text-foreground"
                  style={
                    rainyTokens
                      ? { fontSize: 13, fontWeight: "600", color: rainyTokens.t2 }
                      : undefined
                  }
                >
                  {showSignedInComputers
                    ? gt("Signed in", {
                        $context: "heading for environments signed in to the account",
                      })
                    : gt("Source", { $context: "heading for where account limits come from" })}
                </Text>
                {showSignedInComputers ? (
                  account.environments.map((environment) => (
                    <Text
                      key={environment.environmentId}
                      className="text-sm text-foreground-muted"
                      style={rainyTokens ? { fontSize: 15, color: rainyTokens.t1 } : undefined}
                    >
                      {environment.label}
                    </Text>
                  ))
                ) : (
                  <Text
                    className="text-sm text-foreground-muted"
                    style={rainyTokens ? { fontSize: 15, color: rainyTokens.t1 } : undefined}
                  >
                    {isLocalUsageAddress(account.sourceLabel)
                      ? gt("External limits source")
                      : account.sourceLabel}
                  </Text>
                )}
              </View>
            ) : null}
            {account.redeem && account.limits.resetCredits ? (
              <View
                className={cn(
                  !isRainyWindow && "gap-3 rounded-[20px] border-continuous bg-grouped-card p-4",
                )}
                style={
                  rainyTokens
                    ? {
                        ...rainyGlimmerCardSurface(rainyTokens),
                        marginTop: 12,
                        paddingHorizontal: 16,
                        paddingVertical: 16,
                        gap: 10,
                      }
                    : undefined
                }
              >
                <Text
                  className="text-sm font-t3-medium text-foreground"
                  style={
                    rainyTokens
                      ? { fontSize: 13, fontWeight: "600", color: rainyTokens.t2 }
                      : undefined
                  }
                >
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
