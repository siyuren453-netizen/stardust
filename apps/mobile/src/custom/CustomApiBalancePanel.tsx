import { useGT } from "gt-react-native";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { formatTokensCompact } from "@t3tools/shared/usageFormat";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { useNowMinuteMs } from "../lib/clock";
import { cn } from "../lib/cn";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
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

const STANDARD_BAR_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-primary",
  warning: "bg-warning-foreground",
  critical: "bg-danger-foreground",
  unavailable: "bg-foreground-muted/35",
};

const STANDARD_TEXT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "text-primary-text",
  warning: "text-warning-foreground",
  critical: "text-danger-foreground",
  unavailable: "text-foreground-muted",
};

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

function resolveRainyToneColor(tone: QuotaRemainingTone, tokens: GlimmerDepthTokens): string {
  switch (tone) {
    case "critical":
      return tokens.bad;
    case "warning":
      return tokens.statusWarnColor;
    case "healthy":
      return tokens.lampText;
    default:
      return tokens.t3;
  }
}

function computeHeadlineBalance(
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
  return { primary: gt("Connected"), secondary: null, tone: "healthy" };
}

function BalanceWindowBarRow(props: {
  readonly window: CustomApiBalanceWindow;
  readonly currency: string;
  readonly nowMs: number;
  readonly rainyTokens: GlimmerDepthTokens | null;
}) {
  const { window, currency, nowMs, rainyTokens } = props;
  const gt = useGT();
  const t = useCodexQuotaPoolText();
  const label = formatBalanceWindowLabel(window.label, gt);
  const safeLimit = Number.isFinite(window.limit) && window.limit > 0 ? window.limit : 0;
  const remainingPct =
    safeLimit > 0
      ? Math.max(0, Math.min(100, Math.round((window.remaining / safeLimit) * 100)))
      : window.remaining > 0
        ? 100
        : 0;
  const tone = quotaRemainingTone(remainingPct);
  const resetText = formatWindowResetText(window.resetAt, nowMs, t);
  const valueText =
    safeLimit > 0
      ? gt("{remaining} of {limit} left", {
          remaining: formatCustomApiBalanceAmount(window.remaining, currency),
          limit: formatCustomApiBalanceAmount(window.limit, currency),
        })
      : gt("Used {amount}", { amount: formatCustomApiBalanceAmount(window.used, currency) });

  if (rainyTokens) {
    const barColor =
      tone === "critical"
        ? rainyTokens.bad
        : tone === "warning"
          ? rainyTokens.statusWarnColor
          : rainyTokens.lampText;
    return (
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <AppText
            textRole="micro"
            numberOfLines={1}
            style={{ fontWeight: "600", color: rainyTokens.t2 }}
          >
            {label}
          </AppText>
          {resetText ? (
            <AppText
              textRole="micro"
              numberOfLines={1}
              style={{ flexShrink: 1, color: rainyTokens.t3 }}
            >
              · {resetText}
            </AppText>
          ) : null}
          <View style={{ flex: 1 }} />
          <AppText
            textRole="micro"
            numberOfLines={1}
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontWeight: "600",
                color: tone === "critical" ? rainyTokens.bad : rainyTokens.t1,
              },
            ]}
          >
            {valueText}
          </AppText>
        </View>
        <View
          style={{
            height: 5,
            borderRadius: 2.5,
            backgroundColor: rainyTokens.line,
            overflow: "hidden",
            flexDirection: "row",
          }}
        >
          <View
            style={{
              flex: remainingPct,
              height: 5,
              borderRadius: 2.5,
              backgroundColor: barColor,
              opacity: tone === "healthy" ? 0.9 : 1,
            }}
          />
          <View style={{ flex: 100 - remainingPct }} />
        </View>
      </View>
    );
  }

  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-1.5">
        <AppText textRole="micro" numberOfLines={1} className="font-t3-semibold text-foreground">
          {label}
        </AppText>
        {resetText ? (
          <AppText textRole="micro" numberOfLines={1} className="shrink text-foreground-muted">
            · {resetText}
          </AppText>
        ) : null}
        <View className="flex-1" />
        <AppText
          textRole="micro"
          numberOfLines={1}
          className={cn(
            "shrink-0 font-t3-semibold tabular-nums",
            tone === "critical" ? "text-danger-foreground" : "text-foreground",
          )}
        >
          {valueText}
        </AppText>
      </View>
      <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className={cn("h-full rounded-full", STANDARD_BAR_TONE_CLASS[tone])}
          style={{ flex: remainingPct }}
        />
        <View style={{ flex: 100 - remainingPct }} />
      </View>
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
  /** Enables flat rainy-window Cobalt styling when rendered inside rainy-window screens. */
  readonly flatRainySurface?: boolean | undefined;
}

export function CustomApiBalancePanel(props: CustomApiBalancePanelProps) {
  const formattingLocale = useFormattingLocale();
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const rainyTokens =
    props.flatRainySurface && themeId === "rainy-window"
      ? getGlimmerDepthTokens(themeAppearance, themeVariables)
      : null;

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
        "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70",
        !rainyTokens && "border border-border-subtle bg-subtle",
        (!canQuery || loading) && "opacity-55",
      )}
      style={
        rainyTokens
          ? {
              backgroundColor: rainyTokens.seg,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: rainyTokens.line,
            }
          : { borderWidth: StyleSheet.hairlineWidth }
      }
    >
      {loading ? (
        <AppActivityIndicator
          size="small"
          color={rainyTokens?.lampText}
          colorClassName={rainyTokens ? undefined : "accent-primary"}
        />
      ) : (
        <SymbolView
          name="arrow.clockwise"
          size={11}
          tintColor={rainyTokens?.lampText}
          tintColorClassName={rainyTokens ? undefined : "accent-primary"}
          type="monochrome"
        />
      )}
      <AppText
        textRole="micro"
        className={cn("font-t3-medium", !rainyTokens && "text-primary-text")}
        style={rainyTokens ? { color: rainyTokens.lampText } : undefined}
      >
        {buttonLabel}
      </AppText>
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

  const hasResult = balance !== null || error !== null;

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-2">
        {props.header ? (
          <View className="min-w-0 flex-1">{props.header}</View>
        ) : (
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <AppText
              textRole="micro"
              className={cn("font-t3-medium", !rainyTokens && "text-foreground-muted")}
              style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
            >
              {props.connection === null ? gt("Computer is disconnected") : gt("Service balance")}
            </AppText>
            {balance?.planName ? (
              <View
                className={cn("rounded-md px-1.5 py-0.5", !rainyTokens && "bg-subtle")}
                style={rainyTokens ? { backgroundColor: rainyTokens.seg } : undefined}
              >
                <AppText
                  textRole="micro"
                  numberOfLines={1}
                  className={cn("font-t3-medium", !rainyTokens && "text-foreground-muted")}
                  style={rainyTokens ? { color: rainyTokens.t2 } : undefined}
                >
                  {balance.planName}
                </AppText>
              </View>
            ) : null}
          </View>
        )}
        <View className="shrink-0">{actionButton}</View>
      </View>

      {hasResult ? (
        <View
          className={cn(
            "gap-2 rounded-xl px-3 py-2.5",
            !rainyTokens && "border border-border-subtle bg-subtle/45",
          )}
          style={
            rainyTokens
              ? {
                  backgroundColor: rainyTokens.raise,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: rainyTokens.line,
                }
              : { borderWidth: StyleSheet.hairlineWidth }
          }
        >
          {error ? (
            <View className="flex-row items-start gap-2">
              <View className="pt-0.5">
                <SymbolView
                  name="exclamationmark.triangle"
                  size={13}
                  tintColor={rainyTokens?.bad}
                  tintColorClassName={rainyTokens ? undefined : "accent-danger-foreground"}
                  type="monochrome"
                />
              </View>
              <AppText
                textRole="micro"
                className={cn("min-w-0 flex-1", !rainyTokens && "text-danger-foreground")}
                style={rainyTokens ? { color: rainyTokens.bad } : undefined}
              >
                {error}
              </AppText>
            </View>
          ) : null}

          {balance && headline ? (
            <>
              <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                <View className="flex-row flex-wrap items-baseline gap-1.5">
                  <AppText
                    textRole="body"
                    className={cn(
                      "font-t3-bold tabular-nums",
                      !rainyTokens && STANDARD_TEXT_TONE_CLASS[headline.tone],
                    )}
                    style={
                      rainyTokens
                        ? [
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 17,
                              lineHeight: 22,
                              fontWeight: "700",
                              color: resolveRainyToneColor(headline.tone, rainyTokens),
                            },
                          ]
                        : undefined
                    }
                  >
                    {headline.primary}
                  </AppText>
                  {headline.secondary ? (
                    <AppText
                      textRole="micro"
                      className={cn("tabular-nums", !rainyTokens && "text-foreground-muted")}
                      style={
                        rainyTokens
                          ? [GLIMMER_TABULAR_NUM_STYLE, { color: rainyTokens.t3 }]
                          : undefined
                      }
                    >
                      {headline.secondary}
                    </AppText>
                  ) : null}
                </View>

                {props.header && balance.planName ? (
                  <View
                    className={cn("rounded-md px-1.5 py-0.5", !rainyTokens && "bg-subtle")}
                    style={rainyTokens ? { backgroundColor: rainyTokens.seg } : undefined}
                  >
                    <AppText
                      textRole="micro"
                      numberOfLines={1}
                      className={cn("font-t3-medium", !rainyTokens && "text-foreground-muted")}
                      style={rainyTokens ? { color: rainyTokens.t2 } : undefined}
                    >
                      {balance.planName}
                    </AppText>
                  </View>
                ) : null}
              </View>

              {costParts.length > 0 ? (
                <AppText
                  textRole="micro"
                  className={cn("tabular-nums", !rainyTokens && "text-foreground-muted")}
                  style={
                    rainyTokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: rainyTokens.t2 }] : undefined
                  }
                >
                  {costParts.join(" · ")}
                </AppText>
              ) : null}

              {balance.windows && balance.windows.length > 0 ? (
                <View
                  className={cn("gap-2 pt-1.5", !rainyTokens && "border-t border-border-subtle")}
                  style={
                    rainyTokens
                      ? {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: rainyTokens.line,
                        }
                      : undefined
                  }
                >
                  {balance.windows.map((window) => (
                    <BalanceWindowBarRow
                      key={`${window.label}:${window.limit}:${window.resetAt ?? ""}`}
                      window={window}
                      currency={balance.currency}
                      nowMs={nowMs}
                      rainyTokens={rainyTokens}
                    />
                  ))}
                </View>
              ) : null}

              {expiryText ? (
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name="clock"
                    size={11}
                    tintColor={
                      rainyTokens
                        ? expiryExpired
                          ? rainyTokens.bad
                          : expirySoon
                            ? rainyTokens.statusWarnColor
                            : rainyTokens.t3
                        : undefined
                    }
                    tintColorClassName={
                      rainyTokens
                        ? undefined
                        : expiryExpired
                          ? "accent-danger-foreground"
                          : expirySoon
                            ? "accent-warning-foreground"
                            : "accent-icon-muted"
                    }
                    type="monochrome"
                  />
                  <AppText
                    textRole="micro"
                    className={cn(
                      "tabular-nums",
                      !rainyTokens &&
                        (expiryExpired
                          ? "font-t3-medium text-danger-foreground"
                          : expirySoon
                            ? "font-t3-medium text-warning-foreground"
                            : "text-foreground-muted"),
                    )}
                    style={
                      rainyTokens
                        ? [
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              color: expiryExpired
                                ? rainyTokens.bad
                                : expirySoon
                                  ? rainyTokens.statusWarnColor
                                  : rainyTokens.t3,
                            },
                          ]
                        : undefined
                    }
                  >
                    {expiryText}
                  </AppText>
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
