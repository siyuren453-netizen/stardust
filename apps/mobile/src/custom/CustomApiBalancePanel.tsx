import { useGT } from "gt-react-native";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { formatTokensCompact } from "@t3tools/shared/usageFormat";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { useNowMinuteMs } from "../lib/clock";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import {
  useCodexQuotaPoolText,
  formatCodexResetDuration,
  quotaRemainingTone,
  type QuotaRemainingTone,
  type CodexQuotaPoolTranslator,
} from "./codexQuotaPool";
import {
  getCustomApiBalanceSnapshotVersion,
  getLatestGroupCachedCustomApiBalance,
  recordCustomApiBalanceResult,
  subscribeCustomApiBalanceStore,
} from "./customApiBalanceStore";
import {
  formatCustomApiBalanceAmount,
  queryCustomApiBalance,
  type CustomApiBalanceData,
  type CustomApiBalanceWindow,
  type QueryCustomApiBalanceInput,
} from "./customApiClient";
import type { CustomServerConnection } from "./customHttp";

function formatBalanceWindowLabel(label: string, gt: ReturnType<typeof useGT>): string {
  const trimmed = label.trim();
  if (!trimmed) return gt("Period");
  if (/^(?:5h|5[- ]?hours?|five[- ]?hours?|session)$/iu.test(trimmed)) return gt("5 hours");
  if (/^(?:daily|day|today|24h|1d)$/iu.test(trimmed)) return gt("Daily");
  if (/^(?:weekly|week|7d|7[- ]?days?)$/iu.test(trimmed)) return gt("Weekly");
  if (/^(?:monthly|month|30d|30[- ]?days?)$/iu.test(trimmed)) return gt("Monthly");
  return trimmed;
}

function formatBalanceExpiryDate(raw: string | undefined, locale: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return trimmed;
  return new Date(parsed).toLocaleDateString(locale, { dateStyle: "medium" });
}

function formatWindowResetText(
  resetAt: string | undefined,
  nowMs: number,
  t: CodexQuotaPoolTranslator,
): string | null {
  if (!resetAt) return null;
  const parsed = Date.parse(resetAt);
  if (!Number.isFinite(parsed)) return null;
  const diffMs = parsed - nowMs;
  if (diffMs <= 0) return t("Resets soon");
  return t("Resets in {duration}", { duration: formatCodexResetDuration(diffMs, t) });
}

export function balanceToneColor(tone: QuotaRemainingTone, tokens: GlimmerDepthTokens): string {
  switch (tone) {
    case "critical":
      return tokens.bad;
    case "warning":
      return tokens.warn;
    case "healthy":
      return tokens.accentText;
    default:
      return tokens.t3;
  }
}

export function computeHeadlineBalance(
  balance: CustomApiBalanceData,
  gt: ReturnType<typeof useGT>,
): {
  readonly primary: string;
  readonly secondary: string | null;
  readonly tone: QuotaRemainingTone;
} {
  if (balance.unlimited) {
    return { primary: gt("Unlimited"), secondary: null, tone: "healthy" };
  }
  const computedRemaining =
    balance.remaining !== undefined
      ? balance.remaining
      : balance.total !== undefined && balance.used !== undefined
        ? Math.max(0, balance.total - balance.used)
        : undefined;
  if (computedRemaining !== undefined) {
    const ratioPct =
      balance.total !== undefined && balance.total > 0
        ? Math.max(0, Math.min(100, Math.round((computedRemaining / balance.total) * 100)))
        : computedRemaining <= 0
          ? 0
          : computedRemaining < 1
            ? 20
            : 100;
    const secondary =
      balance.total !== undefined && balance.total > 0
        ? `/ ${formatCustomApiBalanceAmount(balance.total, balance.currency)}`
        : null;
    return {
      primary: formatCustomApiBalanceAmount(computedRemaining, balance.currency),
      secondary,
      tone: quotaRemainingTone(ratioPct),
    };
  }
  if (balance.used !== undefined) {
    return {
      primary: gt("Used {amount}", {
        amount: formatCustomApiBalanceAmount(balance.used, balance.currency),
      }),
      secondary: null,
      tone: "unavailable",
    };
  }
  return { primary: "–", secondary: gt("Connected"), tone: "unavailable" };
}

function BalanceWindowBarRow(props: {
  readonly window: CustomApiBalanceWindow;
  readonly currency: string;
  readonly nowMs: number;
  readonly tokens: GlimmerDepthTokens;
}) {
  const { window, currency, nowMs, tokens } = props;
  const gt = useGT();
  const t = useCodexQuotaPoolText();
  const label = formatBalanceWindowLabel(window.label, gt);
  const remainingPct =
    window.limit > 0 && Number.isFinite(window.limit) && Number.isFinite(window.remaining)
      ? Math.max(0, Math.min(100, Math.round((window.remaining / window.limit) * 100)))
      : null;
  const tone = quotaRemainingTone(remainingPct);
  const resetText = formatWindowResetText(window.resetAt, nowMs, t);
  const valueText =
    remainingPct !== null
      ? gt("{remaining} of {limit} left", {
          remaining: formatCustomApiBalanceAmount(window.remaining, currency),
          limit: formatCustomApiBalanceAmount(window.limit, currency),
        })
      : gt("Used {amount}", { amount: formatCustomApiBalanceAmount(window.used, currency) });

  return (
    <View className="gap-1.5">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <View className="max-w-full flex-row flex-wrap items-baseline gap-x-1.5">
          <AppText className="shrink text-[13px] font-t3-medium text-foreground">{label}</AppText>
          {resetText ? (
            <AppText className="shrink text-xs tabular-nums text-foreground-muted">
              {resetText}
            </AppText>
          ) : null}
        </View>
        <AppText
          className="ml-auto max-w-full text-right text-sm font-t3-semibold tabular-nums"
          style={{
            color:
              tone === "critical" || tone === "warning"
                ? balanceToneColor(tone, tokens)
                : tokens.t1,
          }}
        >
          {valueText}
        </AppText>
      </View>
      {remainingPct !== null ? (
        <View
          className="h-1.5 overflow-hidden rounded-full"
          style={{ backgroundColor: tokens.trackBg }}
        >
          <View
            className="h-full rounded-full"
            style={{ width: `${remainingPct}%`, backgroundColor: balanceToneColor(tone, tokens) }}
          />
        </View>
      ) : null}
    </View>
  );
}

export interface CustomApiBalancePanelProps {
  readonly environmentId?: EnvironmentId | undefined;
  readonly connection: CustomServerConnection | null;
  readonly queryInput: QueryCustomApiBalanceInput;
  /** Optional sibling instance IDs belonging to the same deduplicated relay site. */
  readonly memberInstanceIds?: ReadonlyArray<ProviderInstanceId> | undefined;
  readonly providerLabel?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Optional left-side header content (e.g. provider title row on Usage screen). */
  readonly header?: ReactNode;
}

export function CustomApiBalancePanel(props: CustomApiBalancePanelProps) {
  const formattingLocale = useFormattingLocale();
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  const tokens = useGlimmerDepthTokens();

  useSyncExternalStore(
    subscribeCustomApiBalanceStore,
    getCustomApiBalanceSnapshotVersion,
    getCustomApiBalanceSnapshotVersion,
  );

  const hasStoredTarget = Boolean(props.environmentId && props.queryInput.instanceId);
  const effectiveMemberIds: ReadonlyArray<ProviderInstanceId> = props.queryInput.instanceId
    ? props.memberInstanceIds && props.memberInstanceIds.length > 0
      ? props.memberInstanceIds.includes(props.queryInput.instanceId)
        ? props.memberInstanceIds
        : [props.queryInput.instanceId, ...props.memberInstanceIds]
      : [props.queryInput.instanceId]
    : [];
  const cachedEntry = hasStoredTarget
    ? getLatestGroupCachedCustomApiBalance(props.environmentId, effectiveMemberIds)
    : null;

  const [localLoading, setLocalLoading] = useState(false);
  const [localBalance, setLocalBalance] = useState<CustomApiBalanceData | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const loading = localLoading || (hasStoredTarget && cachedEntry?.loading === true);
  const balance = hasStoredTarget ? (cachedEntry?.data ?? null) : localBalance;
  const error = hasStoredTarget ? (cachedEntry?.error ?? null) : localError;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight balance query HTTP request when the panel unmounts
  useEffect(
    () => () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    [],
  );

  const canQuery = props.connection !== null && !props.disabled;

  const handleQuery = async () => {
    if (!canQuery || loading) return;
    void Haptics.selectionAsync();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLocalLoading(true);
    if (!hasStoredTarget) {
      setLocalError(null);
    }

    const result = await queryCustomApiBalance(props.connection, props.queryInput, {
      signal: controller.signal,
    });

    if (controllerRef.current === controller) {
      controllerRef.current = null;
    }
    if (controller.signal.aborted) {
      setLocalLoading(false);
      return;
    }

    setLocalLoading(false);
    if (props.environmentId && props.queryInput.instanceId) {
      recordCustomApiBalanceResult(props.environmentId, props.queryInput.instanceId, result);
    }
    if (!result.ok) {
      if (!hasStoredTarget) {
        setLocalError(result.error);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    if (!hasStoredTarget) {
      setLocalBalance(result);
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const buttonLabel = loading
    ? gt("Checking balance…")
    : balance !== null
      ? gt("Refresh")
      : error
        ? gt("Retry")
        : gt("Check balance");
  const actionButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.providerLabel ? `${buttonLabel} ${props.providerLabel}` : buttonLabel
      }
      accessibilityState={{ disabled: !canQuery || loading, busy: loading }}
      disabled={!canQuery || loading}
      onPress={() => void handleQuery()}
      hitSlop={4}
      className={cn(
        "min-h-10 max-w-full flex-row items-center gap-1.5 active:opacity-70",
        (!canQuery || loading) && "opacity-55",
      )}
    >
      {loading ? (
        <AppActivityIndicator size="small" color={tokens.accentText} />
      ) : (
        <SymbolView
          name="arrow.clockwise"
          size={14}
          tintColor={tokens.accentText}
          type="monochrome"
        />
      )}
      <AppText className="shrink text-sm font-t3-medium text-primary-text">{buttonLabel}</AppText>
    </Pressable>
  );

  const headline = balance ? computeHeadlineBalance(balance, gt) : null;
  const costParts: string[] = [];
  if (balance) {
    if (balance.todayCost !== undefined) {
      costParts.push(
        gt("Spent {amount} today", {
          amount: formatCustomApiBalanceAmount(balance.todayCost, balance.currency),
        }),
      );
    }
    if (balance.totalCost !== undefined) {
      costParts.push(
        gt("Spent {amount} in total", {
          amount: formatCustomApiBalanceAmount(balance.totalCost, balance.currency),
        }),
      );
    } else if (
      balance.used !== undefined &&
      !balance.unlimited &&
      balance.remaining !== undefined
    ) {
      costParts.push(
        gt("Used {amount}", {
          amount: formatCustomApiBalanceAmount(balance.used, balance.currency),
        }),
      );
    }
    if (balance.todayRequests !== undefined && balance.todayRequests > 0) {
      costParts.push(
        gt("{count, plural, one {{count} request today} other {{count} requests today}}", {
          count: balance.todayRequests,
        }),
      );
    }
    if (balance.todayTokens !== undefined && balance.todayTokens > 0) {
      costParts.push(
        gt("Used {amount} today", {
          amount: formatTokensCompact(balance.todayTokens, formattingLocale),
        }),
      );
    }
  }

  const expiryDate = formatBalanceExpiryDate(balance?.expiresAt, formattingLocale);
  const daysUntilExpiry = balance?.daysUntilExpiry;
  const expiryExpired = daysUntilExpiry !== undefined && daysUntilExpiry <= 0;
  const expirySoon = daysUntilExpiry !== undefined && daysUntilExpiry > 0 && daysUntilExpiry <= 7;
  const expiryText = expiryExpired
    ? expiryDate
      ? gt("Expired on {date}", { date: expiryDate })
      : gt("Plan expired")
    : expiryDate && daysUntilExpiry !== undefined
      ? gt("Expires on {date} ({days} days left)", {
          date: expiryDate,
          days: Math.ceil(daysUntilExpiry),
        })
      : expiryDate
        ? gt("Expires on {date}", { date: expiryDate })
        : daysUntilExpiry !== undefined
          ? gt("Expires in {days} days", { days: Math.ceil(daysUntilExpiry) })
          : null;

  const expiryColor = expiryExpired ? tokens.bad : expirySoon ? tokens.warn : tokens.t3;
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-x-2">
        {props.header ? (
          <View className="min-w-0 flex-1">{props.header}</View>
        ) : (
          <AppText className="shrink text-sm font-t3-medium text-foreground-muted">
            {props.connection === null ? gt("Computer is disconnected") : gt("Service balance")}
          </AppText>
        )}
        <View className="ml-auto max-w-full">{actionButton}</View>
      </View>
      {error ? (
        <View className="flex-row items-start gap-2" accessibilityRole="alert">
          <SymbolView
            name="exclamationmark.triangle"
            size={15}
            tintColor={tokens.bad}
            type="monochrome"
          />
          <AppText className="min-w-0 flex-1 text-sm text-danger-foreground">{error}</AppText>
        </View>
      ) : null}
      {balance && headline ? (
        <>
          <View className="flex-row flex-wrap items-baseline gap-x-1.5 gap-y-1">
            <AppText
              numberOfLines={1}
              adjustsFontSizeToFit
              className="max-w-full text-[22px] leading-7 font-t3-semibold tabular-nums"
              style={{ color: balanceToneColor(headline.tone, tokens) }}
            >
              {headline.primary}
            </AppText>
            {headline.secondary ? (
              <AppText className="max-w-full text-sm tabular-nums text-foreground-muted">
                {headline.secondary}
              </AppText>
            ) : null}
            {balance.planName ? (
              <AppText className="ml-auto max-w-full text-[13px] font-t3-medium text-foreground-muted">
                {balance.planName}
              </AppText>
            ) : null}
          </View>
          {costParts.length > 0 ? (
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              {costParts.map((part) => (
                <AppText
                  key={part}
                  className="max-w-full text-[13px] tabular-nums text-foreground-muted"
                >
                  {part}
                </AppText>
              ))}
            </View>
          ) : null}
          {balance.windows?.length ? (
            <View
              className="gap-3 border-border-subtle pt-2"
              style={{ borderTopWidth: StyleSheet.hairlineWidth }}
            >
              {balance.windows.map((window) => (
                <BalanceWindowBarRow
                  key={`${window.label}:${window.limit}:${window.resetAt ?? ""}`}
                  window={window}
                  currency={balance.currency}
                  nowMs={nowMs}
                  tokens={tokens}
                />
              ))}
            </View>
          ) : null}
          {expiryText ? (
            <View className="flex-row items-center gap-1.5">
              <SymbolView name="clock" size={13} tintColor={expiryColor} type="monochrome" />
              <AppText
                className="shrink text-[13px]"
                style={[GLIMMER_TABULAR_NUM_STYLE, { color: expiryColor }]}
              >
                {expiryText}
              </AppText>
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
