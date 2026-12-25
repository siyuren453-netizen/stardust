import { useGT } from "gt-react-native";
import { LegendList } from "@legendapp/list/react-native";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { use, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { RefreshControl } from "../components/ui/RefreshControl";
import { Sheet } from "../components/ui/Sheet";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import {
  limitsLatestRefreshedAtAtom,
  limitsRefreshFailuresAtom,
  limitsRefreshingAnyAtom,
  refreshEnvironmentLimits,
} from "../features/usage/usageLimitsRefresh";
import { formatMobileModelDisplayName } from "../lib/modelOptions";
import { useNowMinuteMs } from "../lib/clock";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { cn } from "../lib/cn";
import type { MobileThemeAppearance, MobileThemeVariables } from "../lib/mobileTheme";
import {
  formatCodexResetDuration,
  quotaRemainingTone,
  useCodexQuotaPoolText,
  type QuotaRemainingTone,
  type UnifiedQuotaWindowItem,
} from "./codexQuotaPool";
import {
  buildThreadQuotaOverview,
  type ThreadQuotaConfig,
  type ThreadQuotaOverview,
  type ThreadQuotaProviderCard,
} from "./threadQuota";
import { useFormattingLocale } from "../i18n/I18nProvider";

export interface ThreadQuotaPillProps {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: ThreadQuotaConfig | null;
  readonly activeSelection: ModelSelection | null;
  readonly activeModelLabel?: string | null | undefined;
  readonly connected?: boolean | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly compactRail?: boolean | undefined;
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
  themeVariables: MobileThemeVariables,
): QuotaPillPalette {
  const isDark = appearance === "dark";
  switch (tone) {
    case "critical":
      return {
        bg: themeVariables["--color-danger"],
        border: themeVariables["--color-danger-border"],
        dot: themeVariables["--color-danger-foreground"],
        text: themeVariables["--color-danger-foreground"],
        bar: themeVariables["--color-danger-foreground"],
      };
    case "warning":
      return {
        bg: themeVariables["--color-warning"],
        border: themeVariables["--color-warning-border"],
        dot: themeVariables["--color-warning-foreground"],
        text: themeVariables["--color-warning-foreground"],
        bar: themeVariables["--color-warning-foreground"],
      };
    case "healthy":
      return {
        bg: themeVariables["--color-card"],
        border: themeVariables["--color-border-subtle"],
        dot: isDark ? "#32D583" : "#12945B",
        text: themeVariables["--color-foreground"],
        bar: themeVariables["--color-primary"],
      };
    default:
      return {
        bg: isDark ? themeVariables["--color-card"] : themeVariables["--color-subtle"],
        border: themeVariables["--color-border-subtle"],
        dot: themeVariables["--color-foreground-muted"],
        text: themeVariables["--color-foreground-muted"],
        bar: themeVariables["--color-foreground-muted"],
      };
  }
}

function formatCodexAccountDetail(
  account: NonNullable<ThreadQuotaProviderCard["codexPoolSummary"]>["accounts"][number],
  tPool: ReturnType<typeof useCodexQuotaPoolText>,
  gt: ReturnType<typeof useGT>,
): string {
  if (!account.inPool && !account.active) return tPool("Outside pool");
  if (account.usable) {
    const parts: string[] = [];
    if (account.sessionWindow) {
      parts.push(gt("5h {percent}%", { percent: account.sessionWindow.remainingPercent }));
    }
    if (account.weeklyWindow) {
      parts.push(gt("Weekly {percent}%", { percent: account.weeklyWindow.remainingPercent }));
    }
    return parts.length > 0 ? parts.join(" · ") : tPool("No quota data");
  }
  if (account.authIssue) return tPool(account.authIssue);
  if (account.blocked) return tPool(account.blocked);
  return account.available ? gt("Exhausted") : tPool("Unavailable");
}

function QuotaWindowProgressRow(props: {
  readonly window: UnifiedQuotaWindowItem;
  readonly appearance: MobileThemeAppearance;
  readonly muted?: boolean | undefined;
}) {
  const gt = useGT();
  const tPool = useCodexQuotaPoolText();
  const { themeVariables } = useAppearancePreferences();
  const percent = props.window.percent;
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const palette = resolveQuotaPalette(
    quotaRemainingTone(percent),
    props.appearance,
    themeVariables,
  );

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
              {gt("· Resets in {duration}", {
                duration: formatCodexResetDuration(props.window.resetsInMs, tPool),
              })}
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
  const { themeVariables } = useAppearancePreferences();
  const palette = resolveQuotaPalette(props.card.tone, props.appearance, themeVariables);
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
          numberOfLines={1}
          className="min-w-10 shrink-0 text-right font-t3-bold tabular-nums"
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

export function useThreadQuotaOverview(
  props: Pick<ThreadQuotaPillProps, "serverConfig" | "activeSelection" | "connected">,
) {
  const active = useTabScreenActive();
  const now = useNowMinuteMs(active && props.connected !== false);
  const t = useCodexQuotaPoolText();
  return useMemo(
    () =>
      buildThreadQuotaOverview({
        providers: props.serverConfig?.providers ?? [],
        settings: props.serverConfig?.settings,
        usageLimitSources: props.serverConfig?.usageLimitSources,
        activeSelection: props.activeSelection,
        now,
        connected: props.connected,
        t,
      }),
    [
      now,
      props.activeSelection,
      props.connected,
      props.serverConfig?.providers,
      props.serverConfig?.settings,
      props.serverConfig?.usageLimitSources,
      t,
    ],
  );
}

export function ThreadQuotaPill(props: ThreadQuotaPillProps) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const registry = use(RegistryContext);
  const [sheetOpen, setSheetOpen] = useState(false);
  const overview = useThreadQuotaOverview(props);

  if (!overview.hasAnyQuotaData && !sheetOpen) {
    return null;
  }

  const palette = resolveQuotaPalette(overview.pillTone, props.appearance, themeVariables);

  const handleOpenSheet = () => {
    void Haptics.selectionAsync();
    setSheetOpen(true);
    if (props.connected !== false) {
      void refreshEnvironmentLimits(registry, props.environmentId, { automatic: true });
    }
  };

  const activeCard = overview.activeCard;
  const railLabel =
    activeCard && activeCard.headlinePercent !== null
      ? `${activeCard.headlinePercent}%`
      : overview.pillLabel;
  const railTextColor = overview.pillTone === "healthy" ? palette.dot : palette.text;

  return (
    <>
      {props.compactRail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("{label}, tap to view remaining limits across all providers", {
            label: overview.pillLabel,
          })}
          onPress={handleOpenSheet}
          hitSlop={6}
          className="h-7 shrink-0 flex-row items-center justify-center rounded-full px-1.5 active:opacity-65"
        >
          <AppText
            textRole="micro"
            className="font-t3-semibold tabular-nums"
            style={{ color: railTextColor }}
          >
            {railLabel}
          </AppText>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("{label}, tap to view remaining limits across all providers", {
            label: overview.pillLabel,
          })}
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
              width: 3,
              height: 10,
              borderRadius: 1.5,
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
      )}

      {sheetOpen ? (
        <Sheet title={gt("Remaining allowance")} onClose={() => setSheetOpen(false)}>
          <ThreadQuotaDetails
            {...props}
            overview={overview}
            onOpenModelPicker={
              props.onOpenModelPicker
                ? () => {
                    setSheetOpen(false);
                    props.onOpenModelPicker?.();
                  }
                : undefined
            }
          />
        </Sheet>
      ) : null}
    </>
  );
}

export function ThreadQuotaDetails(
  props: ThreadQuotaPillProps & {
    readonly overview: ThreadQuotaOverview;
    readonly contextDetails?: ReactNode;
  },
) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const { themeVariables } = useAppearancePreferences();
  const registry = use(RegistryContext);
  const nowMs = useNowMinuteMs(useTabScreenActive());
  const tPool = useCodexQuotaPoolText();
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const offline = props.connected === false;
  const sharedRefreshing = useAtomValue(limitsRefreshingAnyAtom(props.environmentId));
  const lastRefreshedAt = useAtomValue(limitsLatestRefreshedAtAtom(props.environmentId));
  const failures = useAtomValue(limitsRefreshFailuresAtom(props.environmentId));
  const refreshing = !offline && sharedRefreshing;
  const refreshFailed = !offline && !refreshing && failures.length > 0;
  const { activeCard, cards, pillTone } = props.overview;
  const otherCards = cards.filter((card) => card.id !== activeCard?.id);
  const activePalette = resolveQuotaPalette(pillTone, props.appearance, themeVariables);
  const modelLabel =
    props.activeModelLabel ?? formatMobileModelDisplayName(props.activeSelection?.model);
  const handleManualRefresh = async () => {
    if (refreshing || offline) return;
    void Haptics.selectionAsync();
    const ok = await refreshEnvironmentLimits(registry, props.environmentId);
    void Haptics.notificationAsync(
      ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    );
  };

  const updatedAt = activeCard?.staleCheckedAt
    ? Date.parse(activeCard.staleCheckedAt)
    : lastRefreshedAt;
  const refreshStatusText = offline
    ? gt("Offline")
    : refreshing
      ? gt("Refreshing limits…")
      : refreshFailed
        ? gt("Could not refresh. Showing the last saved limits.")
        : updatedAt !== null && Number.isFinite(updatedAt)
          ? nowMs - updatedAt < 60_000
            ? gt("Updated just now")
            : gt("Updated at {time}", {
                time: new Date(updatedAt).toLocaleTimeString(formattingLocale, {
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              })
          : null;
  const unsupported =
    props.serverConfig?.providers.find(
      (provider) => provider.instanceId === props.activeSelection?.instanceId,
    )?.usageLimits?.unavailable?.reason === "unsupported";
  const noLimitsText = offline
    ? gt("Not connected")
    : unsupported
      ? gt("This service doesn’t report subscription limits.")
      : refreshing
        ? gt("Syncing limits…")
        : gt("No limits yet. Tap Refresh to try again.");

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      testID="quota-detail-sheet"
      data={otherCards}
      keyExtractor={(card) => card.id}
      estimatedItemSize={96}
      extraData={{
        appearance: props.appearance,
        activeCard,
        codexAccountsExpanded,
        refreshing,
        refreshStatusText,
      }}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        offline ? undefined : (
          <RefreshControl refreshing={refreshing} onRefresh={() => void handleManualRefresh()} />
        )
      }
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 32,
      }}
      ListHeaderComponent={
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <AppText textRole="caption" numberOfLines={1} className="text-foreground-muted">
                {modelLabel
                  ? gt("Current model: {model}", { model: modelLabel })
                  : offline
                    ? gt("Subscription quota")
                    : gt("Synced live from your host")}
              </AppText>
              {refreshStatusText ? (
                <AppText
                  textRole="micro"
                  className={cn(
                    "tabular-nums",
                    refreshFailed ? "text-warning-foreground" : "text-foreground-tertiary",
                  )}
                >
                  {refreshStatusText}
                </AppText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Refresh limits")}
              disabled={refreshing || offline}
              onPress={() => void handleManualRefresh()}
              hitSlop={6}
              className={cn(
                "flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70",
                (refreshing || offline) && "opacity-60",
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
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <AppText
                        textRole="body"
                        numberOfLines={1}
                        className="shrink font-t3-semibold text-base text-foreground"
                      >
                        {activeCard.title}
                      </AppText>
                      <View className="rounded-md bg-subtle px-1.5 py-0.5">
                        <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                          {gt("This conversation")}
                        </AppText>
                      </View>
                    </View>
                    {activeCard.magpieSummary ? (
                      <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                        {activeCard.magpieSummary}
                      </AppText>
                    ) : activeCard.isPooled && activeCard.accountCount >= 2 ? (
                      <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                        {gt("Smart quota pool · {usable}/{total} accounts ready", {
                          usable: activeCard.usableCount,
                          total: activeCard.accountCount,
                        })}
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
                <View className="shrink-0 items-end">
                  <AppText textRole="micro" className="text-foreground-muted">
                    {gt("Remaining quota")}
                  </AppText>
                  <AppText
                    textRole="body"
                    className="font-t3-bold text-2xl tabular-nums"
                    style={{ color: activePalette.text }}
                  >
                    {activeCard.headlinePercent !== null ? `${activeCard.headlinePercent}%` : "–"}
                  </AppText>
                </View>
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
                  {noLimitsText}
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
                        ? gt("Hide account details")
                        : gt(
                            "{count, plural, one {View {count} Codex account} other {View all {count} Codex accounts}}",
                            { count: activeCard.codexPoolSummary.accounts.length },
                          )}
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
                          themeVariables,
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
                                  width: 3,
                                  height: 11,
                                  borderRadius: 1.5,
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
                                    {gt("Current", { $context: "active account badge" })}
                                  </AppText>
                                </View>
                              ) : null}
                            </View>
                            <AppText
                              textRole="micro"
                              className="shrink-0 tabular-nums text-foreground-muted"
                            >
                              {formatCodexAccountDetail(account, tPool, gt)}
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
                {noLimitsText}
              </AppText>
              {otherCards.length > 0 ? (
                <AppText textRole="micro" className="text-foreground-muted">
                  {gt("See remaining limits for your other services below.")}
                </AppText>
              ) : null}
            </View>
          )}

          {props.onOpenModelPicker ? (
            <Pressable
              testID="quota-detail-switch-model"
              accessibilityRole="button"
              accessibilityLabel={gt("Switch model or change reasoning effort")}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onOpenModelPicker?.();
              }}
              className="min-h-11 flex-row items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 active:opacity-80"
            >
              <SymbolView
                name="slider.horizontal.3"
                size={15}
                tintColorClassName="accent-primary-foreground"
              />
              <AppText textRole="body" className="font-t3-semibold text-sm text-primary-foreground">
                {gt("Model and reasoning effort")}
              </AppText>
            </Pressable>
          ) : null}
          {props.contextDetails}
          {otherCards.length > 0 ? (
            <AppText
              textRole="caption"
              className="mb-2 px-0.5 font-t3-semibold text-foreground-muted"
            >
              {activeCard ? gt("Other service limits") : gt("All service limits")}
            </AppText>
          ) : null}
        </View>
      }
      renderItem={({ item: card }) => (
        <View className="mb-2">
          <QuotaProviderOverviewRow card={card} appearance={props.appearance} />
        </View>
      )}
    />
  );
}
