import { useGT } from "gt-react-native";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile in-thread quota pill and sheet intentionally render concise Chinese UI copy */
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ModelSelection,
  ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { use, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { RefreshControl } from "../components/ui/RefreshControl";
import { Sheet } from "../components/ui/Sheet";
import {
  limitsLatestRefreshedAtAtom,
  limitsRefreshFailuresAtom,
  limitsRefreshingAnyAtom,
  refreshEnvironmentLimits,
} from "../features/usage/usageLimitsRefresh";
import { useNowMinuteMs } from "../lib/clock";
import { cn } from "../lib/cn";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  formatCodexResetDuration,
  quotaRemainingTone,
  useCodexQuotaPoolText,
  type QuotaRemainingTone,
  type UnifiedQuotaWindowItem,
} from "./codexQuotaPool";
import { buildThreadQuotaOverview, type ThreadQuotaProviderCard } from "./threadQuota";
import { useFormattingLocale } from "../i18n/I18nProvider";

export interface ThreadQuotaPillProps {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: T3ServerConfig | null;
  readonly activeSelection: ModelSelection | null;
  readonly activeModelLabel?: string | null | undefined;
  readonly connected?: boolean | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly onOpenModelPicker?: (() => void) | undefined;
}

interface QuotaPillPalette {
  readonly bg: string;
  readonly border: string;
  readonly dot: string;
  readonly text: string;
  readonly bar: string;
}

function resolveQuotaPalette(
  tone: QuotaRemainingTone,
  appearance: MobileThemeAppearance,
): QuotaPillPalette {
  const isDark = appearance === "dark";
  switch (tone) {
    case "critical":
      return {
        bg: isDark ? "rgba(249, 112, 102, 0.14)" : "rgba(217, 56, 58, 0.08)",
        border: isDark ? "rgba(249, 112, 102, 0.28)" : "rgba(217, 56, 58, 0.24)",
        dot: isDark ? "#F97066" : "#D9383A",
        text: isDark ? "#FDA29B" : "#B42318",
        bar: isDark ? "#F97066" : "#D9383A",
      };
    case "warning":
      return {
        bg: isDark ? "rgba(251, 191, 36, 0.13)" : "rgba(217, 119, 6, 0.10)",
        border: isDark ? "rgba(251, 191, 36, 0.28)" : "rgba(217, 119, 6, 0.24)",
        dot: isDark ? "#FBBF24" : "#D97706",
        text: isDark ? "#FDE68A" : "#B45309",
        bar: isDark ? "#FBBF24" : "#D97706",
      };
    case "healthy":
      return {
        bg: isDark ? "#191C22" : "rgba(18, 148, 91, 0.085)",
        border: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(18, 148, 91, 0.22)",
        dot: isDark ? "#32D583" : "#12945B",
        text: isDark ? "#F3F5F8" : "#12945B",
        bar: isDark ? "#3B9EFF" : "#0071E3",
      };
    default:
      return {
        bg: isDark ? "#191C22" : "rgba(15, 23, 36, 0.055)",
        border: isDark ? "rgba(255, 255, 255, 0.075)" : "rgba(15, 23, 36, 0.09)",
        dot: isDark ? "#6E7685" : "#838B99",
        text: isDark ? "#A0A7B4" : "#4E5562",
        bar: isDark ? "#6E7685" : "#838B99",
      };
  }
}

function formatCodexAccountDetail(
  account: NonNullable<ThreadQuotaProviderCard["codexPoolSummary"]>["accounts"][number],
  tPool: ReturnType<typeof useCodexQuotaPoolText>,
): string {
  if (account.usable) {
    const parts: string[] = [];
    if (account.sessionWindow) {
      parts.push(`5h ${account.sessionWindow.remainingPercent}%`);
    }
    if (account.weeklyWindow) {
      parts.push(`周 ${account.weeklyWindow.remainingPercent}%`);
    }
    return parts.length > 0 ? parts.join(" · ") : "可用";
  }
  if (account.authIssue) return tPool(account.authIssue);
  if (account.blocked) return tPool(account.blocked);
  return "已用完";
}

function QuotaWindowProgressRow(props: {
  readonly window: UnifiedQuotaWindowItem;
  readonly appearance: MobileThemeAppearance;
  readonly muted?: boolean | undefined;
}) {
  const tPool = useCodexQuotaPoolText();
  const percent = props.window.percent;
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const palette = resolveQuotaPalette(quotaRemainingTone(percent), props.appearance);

  return (
    <View className={cn("gap-1", props.muted && "opacity-75")}>
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <AppText
            textRole="caption"
            numberOfLines={1}
            className="shrink font-t3-medium text-foreground"
          >
            {props.window.label}
          </AppText>
          {props.window.resetsInMs !== null ? (
            <AppText
              textRole="micro"
              numberOfLines={1}
              className="shrink-0 tabular-nums text-foreground-muted"
            >
              · {formatCodexResetDuration(props.window.resetsInMs, tPool)}后重置
            </AppText>
          ) : null}
        </View>
        <AppText
          textRole="caption"
          className="shrink-0 font-t3-semibold tabular-nums"
          style={{ color: palette.text }}
        >
          {percent === null ? "–" : `${percent}%`}
        </AppText>
      </View>
      <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className="h-full rounded-full"
          style={{ flex: clamped, backgroundColor: palette.bar }}
        />
        <View style={{ flex: 100 - clamped }} />
      </View>
    </View>
  );
}

function QuotaProviderOverviewRow(props: {
  readonly card: ThreadQuotaProviderCard;
  readonly appearance: MobileThemeAppearance;
}) {
  const tPool = useCodexQuotaPoolText();
  const palette = resolveQuotaPalette(props.card.tone, props.appearance);
  const clamped =
    props.card.headlinePercent === null
      ? 0
      : Math.max(0, Math.min(100, props.card.headlinePercent));

  return (
    <View
      className="gap-1.5 rounded-2xl border border-border-subtle bg-card px-3.5 py-2.5"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-center gap-2">
        {props.card.driver ? (
          <ProviderIcon provider={props.card.driver} size={15} />
        ) : (
          <SymbolView name="globe" size={14} tintColorClassName="accent-icon-muted" />
        )}
        <AppText
          textRole="caption"
          numberOfLines={1}
          className="shrink font-t3-semibold text-foreground"
        >
          {props.card.shortLabel}
        </AppText>
        {props.card.accountCount >= 2 ? (
          <View className="rounded-md bg-subtle px-1.5 py-0.5">
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {props.card.usableCount}/{props.card.accountCount}
            </AppText>
          </View>
        ) : null}
        <View className="min-w-0 flex-1 flex-row items-center pl-1">
          <View className="h-1.5 flex-1 flex-row overflow-hidden rounded-full bg-subtle">
            <View
              className="h-full rounded-full"
              style={{ flex: clamped, backgroundColor: palette.bar }}
            />
            <View style={{ flex: 100 - clamped }} />
          </View>
        </View>
        <AppText
          textRole="caption"
          className="w-10 shrink-0 text-right font-t3-bold tabular-nums"
          style={{ color: palette.text }}
        >
          {props.card.headlinePercent !== null
            ? `${props.card.headlinePercent}%`
            : (props.card.statusText ?? "–")}
        </AppText>
      </View>
      {props.card.primaryWindows.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-0.5 pl-6">
          {props.card.primaryWindows.slice(0, 2).map((window) => (
            <AppText
              key={window.key}
              textRole="micro"
              className="tabular-nums text-foreground-muted"
            >
              {window.label} {window.percent === null ? "–" : `${window.percent}%`}
              {window.resetsInMs !== null
                ? ` · ${formatCodexResetDuration(window.resetsInMs, tPool)}`
                : ""}
            </AppText>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function ThreadQuotaPill(props: ThreadQuotaPillProps) {
  const formattingLocale = useFormattingLocale();
  const gt = useGT();
  const registry = use(RegistryContext);
  const nowMs = useNowMinuteMs();
  const tPool = useCodexQuotaPoolText();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [localRefreshing, setLocalRefreshing] = useState(false);
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const sharedRefreshing = useAtomValue(limitsRefreshingAnyAtom(props.environmentId));
  const lastRefreshedAt = useAtomValue(limitsLatestRefreshedAtAtom(props.environmentId));
  const refreshFailed = useAtomValue(limitsRefreshFailuresAtom(props.environmentId)).length > 0;
  const refreshing = localRefreshing || sharedRefreshing;

  const overview = buildThreadQuotaOverview({
    providers: props.serverConfig?.providers ?? [],
    settings: props.serverConfig?.settings,
    usageLimitSources: props.serverConfig?.usageLimitSources,
    activeSelection: props.activeSelection,
    now: nowMs,
    connected: props.connected ?? true,
    t: tPool,
  });

  if (!overview.hasAnyQuotaData && !sheetOpen) {
    return null;
  }

  const palette = resolveQuotaPalette(overview.pillTone, props.appearance);

  const handleOpenSheet = () => {
    void Haptics.selectionAsync();
    setSheetOpen(true);
    void refreshEnvironmentLimits(registry, props.environmentId, { automatic: true });
  };

  const handleManualRefresh = async () => {
    if (refreshing) return;
    void Haptics.selectionAsync();
    setLocalRefreshing(true);
    const ok = await refreshEnvironmentLimits(registry, props.environmentId, { automatic: false });
    setLocalRefreshing(false);
    void Haptics.notificationAsync(
      ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    );
  };

  const refreshStatusText = refreshing
    ? gt("Refreshing limits…")
    : refreshFailed
      ? gt("Could not refresh. Showing the last saved limits.")
      : lastRefreshedAt !== null
        ? nowMs - lastRefreshedAt < 60_000
          ? gt("Updated just now")
          : gt("Updated at {time}", {
              time: new Date(lastRefreshedAt).toLocaleTimeString(formattingLocale, {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })
        : null;

  const activeCard = overview.activeCard;
  const otherCards = overview.cards.filter((card) => card.id !== activeCard?.id);
  const activePalette = activeCard
    ? resolveQuotaPalette(activeCard.tone, props.appearance)
    : palette;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${overview.pillLabel}，点击查看全部通道剩余额度`}
        onPress={handleOpenSheet}
        hitSlop={4}
        className="h-[30px] shrink-0 flex-row items-center gap-1.5 rounded-full px-3 active:opacity-75"
        style={{
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: StyleSheet.hairlineWidth,
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            backgroundColor: palette.dot,
          }}
        />
        <AppText
          textRole="micro"
          className="font-t3-semibold tabular-nums"
          style={{ color: palette.text }}
        >
          {overview.pillLabel}
        </AppText>
      </Pressable>

      {sheetOpen ? (
        <Sheet
          title={gt("Remaining allowance")}
          onClose={() => {
            setSheetOpen(false);
            setCodexAccountsExpanded(false);
          }}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void handleManualRefresh()}
              />
            }
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 32,
              gap: 12,
            }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText textRole="caption" numberOfLines={1} className="text-foreground-muted">
                  {props.activeModelLabel
                    ? `当前模型：${props.activeModelLabel}`
                    : "实时同步主机各通道额度"}
                </AppText>
                {refreshStatusText ? (
                  <AppText
                    textRole="micro"
                    numberOfLines={1}
                    className={cn(
                      "tabular-nums",
                      refreshFailed ? "text-amber-500" : "text-foreground-tertiary",
                    )}
                  >
                    {refreshStatusText}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Refresh limits")}
                disabled={refreshing}
                onPress={() => void handleManualRefresh()}
                hitSlop={6}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70",
                  refreshing && "opacity-60",
                )}
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                {refreshing ? (
                  <AppActivityIndicator size="small" colorClassName="accent-primary" />
                ) : (
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
                <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                  {refreshing ? gt("Refreshing…") : gt("Refresh")}
                </AppText>
              </Pressable>
            </View>

            {activeCard ? (
              <View
                className="gap-3 rounded-2xl border bg-card p-4"
                style={{
                  borderColor: activePalette.border,
                  borderWidth: StyleSheet.hairlineWidth,
                }}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    {activeCard.driver ? (
                      <ProviderIcon provider={activeCard.driver} size={18} />
                    ) : (
                      <SymbolView name="globe" size={16} tintColorClassName="accent-icon-muted" />
                    )}
                    <View className="min-w-0 flex-1">
                      <View className="flex-row items-center gap-1.5">
                        <AppText
                          textRole="body"
                          numberOfLines={1}
                          className="shrink font-t3-semibold text-base text-foreground"
                        >
                          {activeCard.title}
                        </AppText>
                        <View className="rounded-md bg-subtle px-1.5 py-0.5">
                          <AppText
                            textRole="micro"
                            className="font-t3-medium text-foreground-muted"
                          >
                            {gt("This conversation")}
                          </AppText>
                        </View>
                      </View>
                      {activeCard.isPooled && activeCard.accountCount >= 2 ? (
                        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                          智能额度池 · {activeCard.usableCount}/{activeCard.accountCount} 个账号可用
                        </AppText>
                      ) : activeCard.statusText ? (
                        <AppText
                          textRole="micro"
                          className="font-t3-medium"
                          style={{ color: activePalette.text }}
                        >
                          {activeCard.statusText}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                  <AppText
                    textRole="body"
                    className="shrink-0 font-t3-bold text-2xl tabular-nums"
                    style={{ color: activePalette.text }}
                  >
                    {activeCard.headlinePercent !== null ? `${activeCard.headlinePercent}%` : "–"}
                  </AppText>
                </View>

                {activeCard.primaryWindows.length > 0 ? (
                  <View className="gap-2.5 rounded-xl bg-subtle/50 p-3">
                    {activeCard.primaryWindows.map((window) => (
                      <QuotaWindowProgressRow
                        key={window.key}
                        window={window}
                        appearance={props.appearance}
                      />
                    ))}
                  </View>
                ) : (
                  <AppText textRole="caption" className="text-foreground-muted">
                    {gt("No limits yet. Tap Refresh to try again.")}
                  </AppText>
                )}

                {activeCard.secondaryWindows.length > 0 ? (
                  <View className="gap-2 border-t border-border-subtle pt-2.5">
                    <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                      {gt("Other model limits on this account")}
                    </AppText>
                    {activeCard.secondaryWindows.map((window) => (
                      <QuotaWindowProgressRow
                        key={window.key}
                        window={window}
                        appearance={props.appearance}
                        muted
                      />
                    ))}
                  </View>
                ) : null}

                {activeCard.codexPoolSummary && activeCard.codexPoolSummary.accounts.length >= 2 ? (
                  <View className="border-t border-border-subtle pt-2">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: codexAccountsExpanded }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setCodexAccountsExpanded((expanded) => !expanded);
                      }}
                      className="flex-row items-center justify-between py-1 active:opacity-70"
                    >
                      <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                        {codexAccountsExpanded
                          ? "收起单号明细"
                          : `查看全部 ${activeCard.codexPoolSummary.accounts.length} 个 Codex 账号`}
                      </AppText>
                      <SymbolView
                        name={codexAccountsExpanded ? "chevron.up" : "chevron.down"}
                        size={11}
                        tintColorClassName="accent-icon-muted"
                      />
                    </Pressable>
                    {codexAccountsExpanded ? (
                      <View className="mt-1.5 gap-1.5">
                        {activeCard.codexPoolSummary.accounts.map((account) => {
                          const dotPalette = resolveQuotaPalette(
                            account.usable
                              ? quotaRemainingTone(account.bottleneckRemainingPercent)
                              : "unavailable",
                            props.appearance,
                          );
                          return (
                            <View
                              key={account.instanceId}
                              className={cn(
                                "flex-row items-center justify-between gap-2 rounded-xl bg-subtle/40 px-3 py-2",
                                !account.usable && "opacity-60",
                              )}
                            >
                              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                                <View
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: 999,
                                    backgroundColor: dotPalette.dot,
                                  }}
                                />
                                <AppText
                                  textRole="micro"
                                  numberOfLines={1}
                                  className="shrink font-t3-medium text-foreground"
                                >
                                  {account.identity.name}
                                </AppText>
                                {account.active ? (
                                  <View className="rounded bg-subtle-strong px-1.5 py-0.5">
                                    <AppText
                                      textRole="micro"
                                      className="font-t3-semibold text-foreground"
                                    >
                                      当前
                                    </AppText>
                                  </View>
                                ) : null}
                              </View>
                              <AppText
                                textRole="micro"
                                className="shrink-0 tabular-nums text-foreground-muted"
                              >
                                {formatCodexAccountDetail(account, tPool)}
                              </AppText>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                className="gap-1 rounded-2xl border border-border-subtle bg-card px-4 py-3"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <AppText textRole="caption" className="font-t3-semibold text-foreground">
                  {gt("This service doesn’t report subscription limits.")}
                </AppText>
                <AppText textRole="micro" className="text-foreground-muted">
                  {gt("See remaining limits for your other services below.")}
                </AppText>
              </View>
            )}

            {otherCards.length > 0 ? (
              <View className="gap-2">
                <AppText
                  textRole="caption"
                  className="px-0.5 font-t3-semibold text-foreground-muted"
                >
                  {activeCard ? gt("Other service limits") : gt("All service limits")}
                </AppText>
                {otherCards.map((card) => (
                  <QuotaProviderOverviewRow
                    key={card.id}
                    card={card}
                    appearance={props.appearance}
                  />
                ))}
              </View>
            ) : null}

            {props.onOpenModelPicker ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Switch model or change reasoning effort")}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSheetOpen(false);
                  setCodexAccountsExpanded(false);
                  props.onOpenModelPicker?.();
                }}
                className="flex-row items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 active:opacity-80"
              >
                <SymbolView
                  name="slider.horizontal.3"
                  size={15}
                  tintColorClassName="accent-primary-foreground"
                />
                <AppText
                  textRole="body"
                  className="font-t3-semibold text-sm text-primary-foreground"
                >
                  {gt("Model and reasoning effort")}
                </AppText>
              </Pressable>
            ) : null}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
