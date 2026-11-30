import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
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
import { T, useGT, useMessages, Var } from "gt-react-native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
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
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { ResetCredits, useRefreshLimits } from "./UsageLimitsSection";

function resolveRainyQuotaSurfaces(isRainyWindow: boolean, appearance: MobileThemeAppearance) {
  if (!isRainyWindow) return null;
  const dark = appearance === "dark";
  return {
    card: dark
      ? {
          backgroundColor: "rgba(22, 26, 52, 0.74)",
          borderColor: "rgba(170, 184, 232, 0.16)",
          borderWidth: 1,
        }
      : {
          backgroundColor: "rgba(250, 247, 241, 0.84)",
          borderColor: "rgba(120, 108, 92, 0.14)",
          borderWidth: 1,
        },
    windowsWell: {
      backgroundColor: dark ? "rgba(255, 255, 255, 0.05)" : "rgba(120, 108, 92, 0.06)",
    },
    barTrack: {
      backgroundColor: dark ? "rgba(255, 255, 255, 0.09)" : "rgba(120, 108, 92, 0.14)",
    },
    badge: {
      backgroundColor: dark ? "rgba(170, 184, 232, 0.12)" : "rgba(120, 108, 92, 0.09)",
    },
    accountRow: dark
      ? {
          backgroundColor: "rgba(255, 255, 255, 0.04)",
          borderColor: "rgba(170, 184, 232, 0.14)",
        }
      : {
          backgroundColor: "rgba(120, 108, 92, 0.05)",
          borderColor: "rgba(120, 108, 92, 0.12)",
        },
  } as const;
}

function formatQuotaRefreshStatus(
  refreshing: boolean,
  lastRefreshedAt: number | null,
  now: number,
  t: CodexQuotaPoolTranslator,
): string {
  if (refreshing) return t("Refreshing…");
  if (lastRefreshedAt !== null) {
    if (now - lastRefreshedAt < 60_000) return t("Updated just now");
    return t("Updated at {time}", {
      time: new Date(lastRefreshedAt).toLocaleTimeString(undefined, {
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

function QuotaSummaryWindowBar(props: {
  readonly label: string;
  readonly percent: number | null;
  readonly resetsInMs: number | null;
  readonly description?: string | undefined;
  readonly trackStyle?: { readonly backgroundColor: string } | undefined;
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
      <View
        className={cn(
          "h-2 flex-row overflow-hidden rounded-full",
          !props.trackStyle && "bg-subtle",
        )}
        style={props.trackStyle}
      >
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
  readonly trackStyle?: { readonly backgroundColor: string } | undefined;
}) {
  const t = useCodexQuotaPoolText();
  const tone = quotaRemainingTone(props.percent);
  const clamped = Math.max(0, Math.min(100, props.percent));
  return (
    <View className="flex-row items-center gap-2">
      <Text numberOfLines={1} className="w-16 shrink-0 text-2xs text-foreground-muted">
        {props.label}
      </Text>
      <View
        className={cn(
          "h-1.5 min-w-0 flex-1 flex-row overflow-hidden rounded-full",
          !props.trackStyle && "bg-subtle",
        )}
        style={props.trackStyle}
      >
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
  readonly environmentIds: readonly string[] | null;
  readonly wide: boolean;
}) {
  const t = useCodexQuotaPoolText();
  const navigation = useNavigation();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const rainy = resolveRainyQuotaSurfaces(themeId === "rainy-window", themeAppearance);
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
    <View className="min-w-0 flex-1 gap-1.5">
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
            className={cn(
              "flex-row items-center gap-1 rounded-full px-2 py-0.5",
              !rainy && "bg-subtle",
            )}
            style={rainy?.badge}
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
          <View className="rounded-full bg-subtle-strong px-2 py-0.5">
            <Text className="text-2xs font-t3-medium tabular-nums text-foreground">
              {t("Reset ×{count}", { count: card.singleAccountResetCredits })}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <View
      className={cn("gap-3 rounded-[20px] border-continuous p-4", !rainy && "bg-grouped-card")}
      style={rainy?.card}
    >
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
        <View className="rounded-xl border border-danger-border bg-danger/10 px-3 py-2.5">
          <Text className="text-sm font-t3-medium text-danger-foreground">{card.authIssue}</Text>
        </View>
      ) : card.windows.length > 0 ? (
        <View
          className={cn(
            props.wide && card.windows.length === 2
              ? "flex-row gap-4 rounded-2xl p-3"
              : "gap-2.5 rounded-2xl p-3",
            !rainy && "bg-subtle/50",
          )}
          style={rainy?.windowsWell}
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
                trackStyle={rainy?.barTrack}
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
                  "gap-1.5 rounded-2xl border px-3 py-2.5",
                  !rainy && "border-border-subtle bg-subtle/35",
                  canOpenDetail && "active:opacity-75",
                  unusable && "opacity-65",
                )}
                style={rainy?.accountRow}
              >
                <View className="flex-row items-center gap-1.5">
                  <View
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      QUOTA_DOT_TONE_CLASS[account.dotTone],
                    )}
                  />
                  <Text
                    numberOfLines={1}
                    className="min-w-0 shrink text-xs font-t3-semibold text-foreground"
                  >
                    {account.name}
                  </Text>
                  {account.plan ? (
                    <View
                      className={cn("rounded px-1.5 py-0.5", !rainy && "bg-subtle")}
                      style={rainy?.badge}
                    >
                      <Text className="text-3xs font-t3-medium text-foreground-muted">
                        {account.plan}
                      </Text>
                    </View>
                  ) : null}
                  {account.resetCredits && !unusable ? (
                    <View className="rounded bg-subtle-strong px-1.5 py-0.5">
                      <Text className="text-3xs font-t3-medium tabular-nums text-foreground">
                        {t("Reset ×{count}", { count: account.resetCredits })}
                      </Text>
                    </View>
                  ) : null}
                  <View className="flex-1" />
                  {account.active ? (
                    <View className="rounded bg-subtle-strong px-1.5 py-0.5">
                      <Text className="text-3xs font-t3-semibold text-foreground">
                        {t("Primary account")}
                      </Text>
                    </View>
                  ) : null}
                  {account.inPool === false ? (
                    <View className="rounded border border-border-subtle px-1.5 py-0.5">
                      <Text className="text-3xs text-foreground-muted">{t("Outside pool")}</Text>
                    </View>
                  ) : null}
                  <Text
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
                {!unusable && account.windows.length > 0 ? (
                  <View className="gap-1 pl-3.5">
                    {account.windows.map((window) =>
                      window.percent !== null ? (
                        <QuotaMiniWindowBar
                          key={window.key}
                          label={window.label}
                          percent={window.percent}
                          resetsInMs={window.resetsInMs}
                          trackStyle={rainy?.barTrack}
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
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const limitAccounts = collectLimitAccounts(selected);
  const pools = collectLimitPools(limitAccounts, now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const t = useCodexQuotaPoolText();
  const rawNotices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const rainy = resolveRainyQuotaSurfaces(themeId === "rainy-window", themeAppearance);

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
        environmentLabel: codexPoolEntries.length > 1 ? entry.environmentLabel : null,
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
          label: source.label,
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
    <View className="gap-3.5">
      {onRefresh ? (
        <View className="flex-row items-center justify-between gap-2 px-1">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 text-xs tabular-nums text-foreground-muted"
          >
            {formatQuotaRefreshStatus(refreshing, lastRefreshedAt, now, t)}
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
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt("Select an environment to see limits.")
            : gt("No provider on the selected environments reports subscription limits.")}
        </Text>
      ) : null}
      {orderedCards.map((card) => (
        <UnifiedQuotaCard
          key={card.id}
          card={card}
          environmentIds={environmentIdsParam}
          wide={wide}
        />
      ))}
      {externalLinks.map((link) => (
        <View
          key={link.url}
          className={cn(
            "gap-2.5 rounded-[20px] border-continuous p-4",
            !rainy && "bg-grouped-card",
          )}
          style={rainy?.card}
        >
          <Text className="text-base font-t3-semibold text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-10 justify-center self-start"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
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
          className="flex-row items-start gap-2 rounded-2xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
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
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const rainy = resolveRainyQuotaSurfaces(themeId === "rainy-window", themeAppearance);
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
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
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
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 32 }}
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
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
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
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View
              className={cn(
                "gap-3 rounded-[20px] border-continuous p-4",
                !rainy && "bg-grouped-card",
              )}
              style={rainy?.card}
            >
              {orderedWindows.length > 0 ? (
                <View
                  className={cn("gap-3 rounded-2xl p-3", !rainy && "bg-subtle/50")}
                  style={rainy?.windowsWell}
                >
                  {orderedWindows.map((reading) => (
                    <QuotaSummaryWindowBar
                      key={`${reading.kind}:${reading.id}`}
                      label={formatUnifiedQuotaWindowLabel(reading, account.driver, t)}
                      percent={reading.remainingPercent}
                      resetsInMs={reading.resetsInMs}
                      trackStyle={rainy?.barTrack}
                    />
                  ))}
                </View>
              ) : (
                <>
                  <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
                  <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                    <T>
                      <Var>{remainingPercent(window)}</Var>% left
                    </T>
                  </Text>
                </>
              )}
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Even pace: <Var>{evenPace}</Var>% left by now
                  </T>
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
            </View>
            <View
              className={cn(
                "gap-2 rounded-[20px] border-continuous p-4",
                !rainy && "bg-grouped-card",
              )}
              style={rainy?.card}
            >
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt("Signed in", {
                      $context: "heading for environments signed in to the account",
                    })
                  : gt("Source", { $context: "heading for where account limits come from" })}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View
                className={cn(
                  "gap-3 rounded-[20px] border-continuous p-4",
                  !rainy && "bg-grouped-card",
                )}
                style={rainy?.card}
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
