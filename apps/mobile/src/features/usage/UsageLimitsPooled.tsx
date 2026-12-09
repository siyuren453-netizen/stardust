import { useFormattingLocale } from "../../i18n/I18nProvider";
import { isLocalUsageAddress } from "./usageSourceLabels";
import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, isCustomApiEndpointProvider } from "@t3tools/contracts";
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
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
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
import { environmentPresentations } from "../../state/presentation";
import { ResetCredits, useRefreshLimits } from "./UsageLimitsSection";
import { UsageV3LimitsCard, UsageV3SummaryLine } from "./UsageV3LimitsCard";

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

const QUOTA_BAR_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/35",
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

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  providerFilter = null,
  onSwitchToTokens,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
  readonly refreshing?: boolean;
  readonly lastRefreshedAt?: number | null;
  readonly onRefresh?: (() => void) | undefined;
  readonly providerFilter?: string | null | undefined;
  readonly onSwitchToTokens?: (() => void) | undefined;
}) {
  const navigation = useNavigation();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const m = useMessages();
  const t = useCodexQuotaPoolText();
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
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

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

  // Order matching 手机-10-用量: Claude -> Gemini -> Codex -> others
  const v3ProviderRank = (driver: string | null): number => {
    if (driver === "claudeAgent") return 0;
    if (driver === "antigravity") return 1;
    if (driver === "codex") return 2;
    return 3 + providerOrderRank(driver);
  };
  const orderedCards = [...cards]
    .filter((card) => {
      if (!providerFilter || providerFilter === "all") return true;
      return (
        card.driver === providerFilter ||
        resolveAgentProductName({ provider: card.driver }).toLowerCase() ===
          providerFilter.toLowerCase()
      );
    })
    .sort((left, right) => v3ProviderRank(left.driver) - v3ProviderRank(right.driver));

  const reportedProducts = new Set(
    cards.map((card) => resolveAgentProductName({ provider: card.driver })),
  );
  const unreportedNames = new Set<string>();
  for (const [, presentation] of selected) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (isCustomApiEndpointProvider(provider)) continue;
      if (provider.usageLimits && provider.usageLimits.windows.length > 0) continue;
      const product = resolveAgentProductName({
        provider: provider.driver,
        displayName: provider.displayName,
      });
      if (product && !reportedProducts.has(product)) {
        unreportedNames.add(product);
      }
    }
  }
  const unreportedList = [...unreportedNames].join(" · ");

  const openDetail = (target: UnifiedQuotaDetailTarget) => {
    navigation.navigate("SettingsUsageAccount", {
      accountKey: target.accountKey,
      windowId: target.windowId,
      windowKind: target.windowKind,
      environmentIds: environmentIdsParam,
    });
  };

  return (
    <View style={{ gap: 12 }}>
      <UsageV3SummaryLine cards={orderedCards} />

      {orderedCards.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 ? (
        <View
          style={{
            backgroundColor: tokens.surfaceCard,
            borderRadius: 18,
            paddingHorizontal: 18,
            paddingVertical: 28,
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 14, color: tokens.t3, textAlign: "center" }}>
            {selected.size === 0
              ? gt("Select an environment to see limits.")
              : gt("No provider on the selected environments reports subscription limits.")}
          </Text>
        </View>
      ) : null}

      {orderedCards.map((card) => (
        <UsageV3LimitsCard
          key={card.id}
          card={card}
          environmentIds={environmentIdsParam}
          onOpenDetail={openDetail}
        />
      ))}

      {externalLinks.map((link) => (
        <View
          key={link.url}
          style={{
            backgroundColor: tokens.surfaceCard,
            borderRadius: 18,
            paddingHorizontal: 15,
            paddingVertical: 13,
            gap: 6,
          }}
        >
          <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>{link.label}</Text>
          <Text style={{ fontSize: 12, color: tokens.t3 }}>{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text style={{ fontSize: 13, color: tokens.t2 }}>{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-10 justify-center self-start active:opacity-65"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text style={{ fontSize: 13.5, fontWeight: "500", color: tokens.accent }}>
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
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 10,
            backgroundColor: tokens.surfaceCard,
            borderRadius: 18,
            paddingHorizontal: 14,
            paddingVertical: 12,
          }}
        >
          <SymbolView name="exclamationmark.triangle" size={15} tintColor={tokens.paceOverText} />
          <View className="min-w-0 flex-1 gap-1">
            {notices.map((notice) => (
              <Text key={notice} style={{ fontSize: 13, lineHeight: 18, color: tokens.t2 }}>
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text style={{ fontSize: 13, lineHeight: 18, color: tokens.paceOverText }}>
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

      {unreportedList.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          disabled={!onSwitchToTokens}
          onPress={onSwitchToTokens}
          style={{ paddingHorizontal: 4 }}
        >
          <Text style={{ fontSize: 12, color: tokens.t3 }}>
            {gt("No limits reported: {providers} · Switch to Text usage to view records", {
              providers: unreportedList,
            })}
          </Text>
        </Pressable>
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
