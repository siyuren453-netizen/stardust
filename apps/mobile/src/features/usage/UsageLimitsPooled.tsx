import { useFormattingLocale } from "../../i18n/I18nProvider";
import { isLocalUsageAddress } from "./usageSourceLabels";
import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  collectHttpQuotaSources,
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  collectLimitAccounts,
  collectLimitPools,
  paceRemainingPercent,
  remainingPercent,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { useRef, useState, type ComponentProps } from "react";
import { Pressable, StyleSheet, View, type ViewInstance } from "react-native";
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
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { ResetCredits, useRefreshLimits } from "./UsageLimitsSection";
import { UsageV3LimitsCard } from "./UsageV3LimitsCard";
import { UsageDualRingSummaryCard } from "./UsageDualRingSummaryCard";
import { UsageStatusCard } from "./UsageStatusCard";
import { describeAccount, maskAccountEmail } from "../../custom/guardAccountStatus";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { useEnvironmentQuery } from "../../state/query";
import { magpieAccountsAtom, MagpieQuotaDetailScreen } from "./MagpieQuotaDetailScreen";

function formatQuotaLabel(label: string, driver: string | null, zh: boolean): string {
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

function resolveQuotaToneColor(tone: QuotaRemainingTone, tokens: GlimmerDepthTokens): string {
  switch (tone) {
    case "healthy":
      return tokens.quotaFill;
    case "warning":
      return tokens.warn;
    case "critical":
      return tokens.bad;
    case "unavailable":
      return tokens.t4;
  }
}

function formatMeterResetCopy(input: {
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

const PROVIDER_DISPLAY_ORDER = [
  "codex",
  "claudeAgent",
  "workBuddy",
  "antigravity",
  "cursor",
  "grok",
] as const;

function providerOrderRank(driver: string | null): number {
  if (!driver) return PROVIDER_DISPLAY_ORDER.length + 1;
  const index = PROVIDER_DISPLAY_ORDER.indexOf(driver as (typeof PROVIDER_DISPLAY_ORDER)[number]);
  return index < 0 ? PROVIDER_DISPLAY_ORDER.length : index;
}

function QuotaMeterRow(props: {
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
  const barColor = resolveQuotaToneColor(tone, props.tokens);
  const valueColor =
    tone === "critical"
      ? props.tokens.bad
      : tone === "warning"
        ? props.tokens.warn
        : tone === "unavailable"
          ? props.tokens.t3
          : props.tokens.t1;
  const displayLabel = formatQuotaLabel(props.label, props.driver, zh);
  const resetCopy = formatMeterResetCopy({
    remainingPercent: remaining,
    resetsInMs: props.resetsInMs,
    description: props.description,
    tone,
    zh,
    t,
  });

  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-2">
          <Text className="shrink text-sm font-t3-medium text-foreground">{displayLabel}</Text>
          {resetCopy ? (
            <Text
              className="shrink text-xs tabular-nums"
              style={{ color: tone === "critical" ? props.tokens.bad : props.tokens.t3 }}
            >
              {resetCopy}
            </Text>
          ) : null}
        </View>
        <Text
          className="text-[17px] font-t3-semibold"
          style={[GLIMMER_TABULAR_NUM_STYLE, { color: valueColor, letterSpacing: -0.3 }]}
        >
          {remaining === null ? "–" : `${remaining}%`}
        </Text>
      </View>
      {remaining !== null ? (
        <View
          className="overflow-hidden rounded-full"
          style={{ height: 4, backgroundColor: props.tokens.trackBg }}
        >
          <View
            className="h-full rounded-full"
            style={{ width: `${remaining}%`, backgroundColor: barColor }}
          />
        </View>
      ) : null}
    </View>
  );
}

export function UsageLimitsSection({
  onReveal,
  now,
  failedLabels,
  selectedEnvironmentIds,
  providerFilter = null,
  refreshing,
  onClearProvider,
  onRetry,
}: {
  readonly now: number;
  readonly onReveal: (card: ViewInstance) => void;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly providerFilter?: string | null | undefined;
  readonly refreshing: boolean;
  readonly onClearProvider: () => void;
  readonly onRetry: (() => void) | undefined;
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
  const locale = useFormattingLocale();
  const showEnvironmentNames =
    [...presentations.values()].filter(
      (presentation) => presentation.connection.phase === "connected",
    ).length > 1;
  const quotaSources = collectHttpQuotaSources(selected, showEnvironmentNames);
  const magpieHosts = new Map(
    quotaSources
      .filter((source) => magpieQuotaSummary(source))
      .map((source) => ["http-source:" + source.key, source.environmentId]),
  );
  const aggregatedHosts = new Set(magpieHosts.values());
  const limitAccounts = collectLimitAccounts(selected, showEnvironmentNames).filter(
    (account) =>
      account.driver !== "codex" ||
      !account.environments.length ||
      account.environments.some((env) => !aggregatedHosts.has(env.environmentId)),
  );
  const pools = collectLimitPools(limitAccounts, now);
  const sourceName = (label: string) =>
    isLocalUsageAddress(label) ? gt("External limits source") : label;
  const rawNotices = collectLimitNotices(selected, m, showEnvironmentNames, sourceName);
  const externalLinks = collectExternalUsageLinks(selected, m, showEnvironmentNames);
  const tokens = useGlimmerDepthTokens();
  const cardViews = useRef(new Map<string, ViewInstance>());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const codexPoolEntries: Array<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly summary: CodexQuotaPoolSummary;
  }> = [];
  for (const [environmentId, presentation] of selected) {
    const serverConfig = presentation.serverConfig;
    if (!serverConfig || aggregatedHosts.has(environmentId)) continue;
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
      .map((source) => ({
        ...buildHttpQuotaSourceUnifiedCard({
          key: source.key,
          label: workBuddyQuotaAccount(source) ? "WorkBuddy" : sourceName(source.label),
          quotaAccounts: source.quotaAccounts ?? [],
          now,
          t,
          locale,
          messages: m,
        }),
        environmentLabel: showEnvironmentNames
          ? selected.get(source.environmentId)?.entry.target.label
          : undefined,
      })),
  ];

  const rank = (card: UnifiedQuotaCardModel) =>
    card.magpie ? -1 : providerOrderRank(card.workBuddy ? "workBuddy" : card.driver);
  const orderedCards = [...cards]
    .filter((card) => {
      if (!providerFilter || providerFilter === "all") return true;
      return (
        card.driver === providerFilter ||
        resolveAgentProductName({ provider: card.driver }).toLowerCase() ===
          providerFilter.toLowerCase()
      );
    })
    .sort((left, right) => rank(left) - rank(right));

  const openDetail = (target: UnifiedQuotaDetailTarget) => {
    navigation.navigate("SettingsUsageAccount", {
      ...target,
      environmentIds: environmentIdsParam,
    });
  };
  const revealCard = (id: string) => {
    setExpanded((current) => new Set(current).add(id));
    const view = cardViews.current.get(id);
    if (view) onReveal(view);
  };

  return (
    <View style={{ gap: 12 }}>
      {failedLabels.length > 0 ? (
        <UsageStatusCard
          tokens={tokens}
          busy={refreshing}
          messages={[
            orderedCards.length === 0
              ? gt("Could not refresh limits for {computers}.", {
                  computers: failedLabels.join(", "),
                })
              : showEnvironmentNames
                ? gt("{computers} could not refresh limits. Showing saved limits.", {
                    computers: failedLabels.join(", "),
                  })
                : gt("Could not refresh. Showing the last saved limits."),
          ]}
          action={onRetry ? { label: gt("Retry"), onPress: onRetry } : undefined}
        />
      ) : null}
      {orderedCards.length === 0 ? (
        refreshing && failedLabels.length === 0 ? (
          <UsageStatusCard tokens={tokens} busy messages={[gt("Refreshing limits…")]} />
        ) : cards.length > 0 ? (
          <UsageStatusCard
            tokens={tokens}
            messages={[gt("No limits match this provider.")]}
            action={{ label: gt("All providers"), onPress: onClearProvider }}
          />
        ) : notices.length === 0 && failedLabels.length === 0 && externalLinks.length === 0 ? (
          <UsageStatusCard
            tokens={tokens}
            messages={[
              onRetry
                ? gt("No provider on the selected environments reports subscription limits.")
                : gt("No environments connected"),
            ]}
          />
        ) : null
      ) : null}

      {orderedCards.length > 0 ? (
        <View style={{ gap: 12 }}>
          <UsageDualRingSummaryCard
            cards={orderedCards}
            environmentIds={environmentIdsParam}
            onOpenDetail={openDetail}
            onRevealCard={revealCard}
          />
          <View
            className="overflow-hidden"
            style={{
              borderRadius: 16,
              borderCurve: "continuous",
              backgroundColor: tokens.surfaceCard,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tokens.hairline,
            }}
          >
            {orderedCards.map((card, index) => {
              const host = magpieHosts.get(card.id);
              const props = {
                card,
                environmentIds: environmentIdsParam,
                onOpenDetail: openDetail,
                expanded: expanded.has(card.id),
                onToggle: () =>
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (!next.delete(card.id)) next.add(card.id);
                    return next;
                  }),
              };
              return (
                <View
                  key={card.id}
                  collapsable={false}
                  ref={(view) => {
                    if (view) cardViews.current.set(card.id, view);
                    else cardViews.current.delete(card.id);
                  }}
                >
                  {index ? (
                    <View
                      style={{
                        marginHorizontal: 16,
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: tokens.insetDividerColor,
                      }}
                    />
                  ) : null}
                  {host ? (
                    <MagpieSection {...props} host={host} now={now} />
                  ) : (
                    <UsageV3LimitsCard {...props} />
                  )}
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {externalLinks.map((link) => (
        <View
          key={link.url}
          style={{
            backgroundColor: tokens.surfaceCard,
            borderRadius: 16,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            paddingHorizontal: 16,
            paddingVertical: 12,
            gap: 6,
          }}
        >
          <Text className="text-base font-t3-medium" style={{ color: tokens.t1 }}>
            {link.label}
          </Text>
          <Text className="text-sm" style={{ color: tokens.t2 }}>
            {link.accounts.map(maskAccountEmail).join(", ")}
          </Text>
          {link.message ? (
            <Text className="text-xs" style={{ color: tokens.t3 }}>
              {link.message}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center self-start active:opacity-65"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-semibold" style={{ color: tokens.t1 }}>
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}

      {notices.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 10,
            backgroundColor: tokens.surfaceCard,
            borderRadius: 16,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <SymbolView name="exclamationmark.triangle" size={15} tintColor={tokens.paceOverText} />
          <View className="min-w-0 flex-1 gap-1">
            {notices.map((notice) => (
              <Text key={notice} className="text-xs text-foreground-muted">
                {maskAccountEmail(notice)}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function MagpieSection({
  host,
  now,
  ...props
}: ComponentProps<typeof UsageV3LimitsCard> & { host: EnvironmentId; now: number }) {
  const gt = useGT();
  const active = useTabScreenActive();
  const query = useEnvironmentQuery(active ? magpieAccountsAtom(host) : null);
  const accounts = query.data?.accounts.map((account) => describeAccount(account, now, gt)) ?? [];
  const weekly = accounts.filter((account) => account.group === "week").length;
  const disconnected = accounts.filter(({ a }) => a.state === "守卫未就绪").length;
  return (
    <UsageV3LimitsCard
      {...props}
      alerts={[
        ...(weekly ? [gt("Weekly quota used up: {count}", { count: weekly })] : []),
        ...(disconnected ? [gt("Guard disconnected: {count}", { count: disconnected })] : []),
      ]}
    />
  );
}

type AccountScreenProps = StaticScreenProps<
  UnifiedQuotaDetailTarget & { readonly environmentIds: readonly string[] | null }
>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  if ("quotaSourceKey" in route.params) {
    return <MagpieQuotaDetailScreen sourceKey={route.params.quotaSourceKey} />;
  }
  return <UsageLimitAccountDetail params={route.params} />;
}

function UsageLimitAccountDetail({
  params,
}: {
  readonly params: Extract<AccountScreenProps["route"]["params"], { accountKey: string }>;
}) {
  const locale = useFormattingLocale();
  const insets = useSafeAreaInsets();
  const tokens = useGlimmerDepthTokens();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = params;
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
        contentContainerClassName="gap-3 px-4 pt-3"
        contentContainerStyle={{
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
          <Text textRole="body" className="py-8 text-center text-foreground-muted">
            {gt("No limits available")}
          </Text>
        ) : (
          <>
            <View className="gap-1 px-1">
              <View className="flex-row items-center gap-2.5">
                <ProviderIcon provider={account.driver} size={22} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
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
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {formatProviderPlanName(account.plan)}
                </Text>
              ) : null}
            </View>
            <View
              className="gap-3 p-4"
              style={{
                borderRadius: 16,
                borderCurve: "continuous",
                backgroundColor: tokens.surfaceCard,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: tokens.hairline,
              }}
            >
              {orderedWindows.length > 0 ? (
                <View className="gap-3">
                  {orderedWindows.map((reading) => (
                    <QuotaMeterRow
                      key={`${reading.kind}:${reading.id}`}
                      label={formatUnifiedQuotaWindowLabel(reading, account.driver, t)}
                      driver={account.driver}
                      remainingPercent={reading.remainingPercent}
                      resetsInMs={reading.resetsInMs}
                      tokens={tokens}
                    />
                  ))}
                </View>
              ) : (
                <>
                  <Text className="text-sm font-t3-medium text-foreground">
                    {formatUnifiedQuotaWindowLabel(window, account.driver, t)}
                  </Text>
                  <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                    <T>
                      <Var>{remainingPercent(window)}</Var>% left
                    </T>
                  </Text>
                </>
              )}
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {gt("Resets at {time}", {
                    time: new Date(window.resetsAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("At a steady pace, {percent}% would be left now", { percent: evenPace })}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("At reset, {percent}% of the total allowance becomes available again", {
                    percent: reset.restoresPercent,
                  })}
                </Text>
              ) : null}
            </View>
            {showSignedInComputers || account.sourceLabel ? (
              <View
                className="gap-2 p-4"
                style={{
                  borderRadius: 16,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceCard,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                }}
              >
                <Text className="text-sm font-t3-medium text-foreground">
                  {showSignedInComputers
                    ? gt("Signed in", {
                        $context: "heading for environments signed in to the account",
                      })
                    : gt("Source", { $context: "heading for where account limits come from" })}
                </Text>
                {showSignedInComputers ? (
                  account.environments.map((environment) => (
                    <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                      {environment.label}
                    </Text>
                  ))
                ) : (
                  <Text className="text-sm text-foreground-muted">
                    {isLocalUsageAddress(account.sourceLabel)
                      ? gt("External limits source")
                      : account.sourceLabel}
                  </Text>
                )}
              </View>
            ) : null}
            {account.redeem && account.limits.resetCredits ? (
              <View
                className="gap-2 p-4"
                style={{
                  borderRadius: 16,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceCard,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                }}
              >
                <Text className="text-sm font-t3-medium text-foreground">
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
