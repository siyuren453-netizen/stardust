import { Menu } from "../../components/ui/Menu";
import { buildModelOptions } from "../../lib/modelOptions";
import {
  setStickyComposerModelSelection,
  useStickyComposerModelSelection,
} from "../../state/use-composer-drafts";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useAtomValue } from "@effect/atom-react";
import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { isChineseLocale, useCodexQuotaPoolText } from "../../custom/codexQuotaPool";
import { useMobileCustomApiBalances } from "../../custom/customApiBalanceStore";
import { buildThreadQuotaOverview, type ThreadQuotaProviderCard } from "../../custom/threadQuota";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { environmentPresentations } from "../../state/presentation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useConversationLimits } from "../usage/useConversationLimits";
import {
  resolveHomeQuotaThemeColors,
  selectCompactHomeQuotaRing,
  type HomeQuotaThemeColors,
} from "./glimmerHomeHero";
import {
  resolveAccountRowSubtitle,
  suppressDuplicateSubtitle,
} from "./homeGlimmerQuotaPresentation";

export { resolveHomeQuotaThemeColors, type HomeQuotaThemeColors };

type HomeQuotaRingKind = "claude" | "codex" | "gemini" | "other";

export interface HomeQuotaRingItem {
  readonly id: string;
  readonly kind: HomeQuotaRingKind;
  readonly label: string;
  readonly percent: number | null;
}

export function selectHomeQuotaRings(
  cards: ReadonlyArray<ThreadQuotaProviderCard>,
): ReadonlyArray<HomeQuotaRingItem> {
  const byDriver = new Map<string, ThreadQuotaProviderCard>();
  const extras: ThreadQuotaProviderCard[] = [];
  for (const card of cards) {
    if (card.driver && !byDriver.has(card.driver)) {
      byDriver.set(card.driver, card);
    } else {
      extras.push(card);
    }
  }

  const slots: HomeQuotaRingItem[] = [];
  const claude = byDriver.get("claudeAgent");
  if (claude) {
    slots.push({
      id: claude.id,
      kind: "claude",
      label: "Claude",
      percent: claude.headlinePercent,
    });
  }
  const codex = byDriver.get("codex");
  if (codex) {
    slots.push({
      id: codex.id,
      kind: "codex",
      label: codex.shortLabel,
      percent: codex.headlinePercent,
    });
  }
  const gemini = byDriver.get("antigravity");
  if (gemini) {
    slots.push({
      id: gemini.id,
      kind: "gemini",
      label: "Gemini",
      percent: gemini.headlinePercent,
    });
  }

  if (slots.length < 3) {
    const remaining = [
      ...[...byDriver.entries()]
        .filter(
          ([driver]) => driver !== "claudeAgent" && driver !== "codex" && driver !== "antigravity",
        )
        .map(([, card]) => card),
      ...extras,
    ];
    for (const card of remaining) {
      if (slots.length >= 3) break;
      slots.push({
        id: card.id,
        kind: "other",
        label: card.shortLabel,
        percent: card.headlinePercent,
      });
    }
  }

  return slots.slice(0, 3);
}

function resolveRingStrokeColor(item: HomeQuotaRingItem, colors: HomeQuotaThemeColors): string {
  if (item.percent === null) return colors.mutedDot;
  if (item.percent <= 15) return colors.bad;
  if (item.percent <= 30) return colors.warn;
  return colors.t3;
}

function resolveRingValueColor(item: HomeQuotaRingItem, colors: HomeQuotaThemeColors): string {
  if (item.percent === null) return colors.t3;
  if (item.percent <= 15) return colors.bad;
  if (item.percent <= 30) return colors.warn;
  return colors.t1;
}

export interface HomeGlimmerQuotaSummaryProps {
  readonly expanded?: boolean;
  readonly accounts?: boolean;
  readonly compactAlert?: boolean;
  readonly fallbackLabel?: string | undefined;
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}

type HomeQuotaSourceProps = Pick<
  HomeGlimmerQuotaSummaryProps,
  "visible" | "appearance" | "isRainyWindow" | "selectedEnvironmentId"
>;

export interface DualArcQuotaMetric {
  readonly outerLabel: string;
  readonly outerPercent: number | null;
  readonly innerLabel: string;
  readonly innerPercent: number | null;
  readonly headlinePercent: number | null;
  readonly poolSummary: string | null;
  readonly activeProviderLabel: string | null;
}

export function deriveDualArcQuotaMetrics(overview: {
  readonly cards: ReadonlyArray<ThreadQuotaProviderCard>;
}): DualArcQuotaMetric {
  const rings = selectHomeQuotaRings(overview.cards);
  const validCards = overview.cards.filter((card) => card.headlinePercent !== null);
  const pooledCard =
    overview.cards.find((card) => card.codexPoolSummary !== undefined) ??
    overview.cards.find((card) => card.accountCount > 1) ??
    validCards[0] ??
    overview.cards[0] ??
    null;

  let weeklyWindow: { label: string; percent: number } | null = null;
  let sessionWindow: { label: string; percent: number } | null = null;
  if (pooledCard) {
    for (const win of [...pooledCard.primaryWindows, ...pooledCard.secondaryWindows]) {
      if (win.percent === null) continue;
      if (!weeklyWindow && (win.key.startsWith("weekly:") || /7d|week|周/iu.test(win.label))) {
        weeklyWindow = { label: win.label, percent: win.percent };
      } else if (
        !sessionWindow &&
        (win.key.startsWith("session:") || /5h|session|小时|会话/iu.test(win.label))
      ) {
        sessionWindow = { label: win.label, percent: win.percent };
      }
    }
  }

  let outerLabel = weeklyWindow?.label ?? rings[0]?.label ?? "7d";
  let outerPercent: number | null = weeklyWindow?.percent ?? rings[0]?.percent ?? null;
  let innerLabel = sessionWindow?.label ?? rings[1]?.label ?? "5h";
  let innerPercent: number | null = sessionWindow?.percent ?? rings[1]?.percent ?? null;

  if (outerPercent === null && innerPercent !== null) {
    outerLabel = innerLabel;
    outerPercent = innerPercent;
    innerPercent = null;
  }

  const validPercents = [outerPercent, innerPercent].filter(
    (value): value is number => value !== null,
  );
  const headlinePercent =
    validPercents.length > 0
      ? Math.min(...validPercents)
      : (selectCompactHomeQuotaRing(rings)?.ring.percent ?? null);

  let poolSummary: string | null = null;
  if (pooledCard?.codexPoolSummary) {
    const usable = pooledCard.codexPoolSummary.accounts.filter((a) => a.usable).length;
    const total = pooledCard.codexPoolSummary.accounts.length;
    poolSummary = `${usable}/${total}`;
  } else if (pooledCard && pooledCard.accountCount > 1) {
    poolSummary = `${pooledCard.usableCount}/${pooledCard.accountCount}`;
  }

  return {
    outerLabel,
    outerPercent,
    innerLabel,
    innerPercent,
    headlinePercent,
    poolSummary,
    activeProviderLabel: pooledCard?.shortLabel ?? rings[0]?.label ?? null,
  };
}

export function useHomeQuotaSource(props: HomeQuotaSourceProps) {
  const tPool = useCodexQuotaPoolText();
  const appActive = useAppActive();
  const nowMs = useNowMinuteMs(props.visible && appActive);
  const { themeId, themeVariables } = useAppearancePreferences();
  const isRainyWindow = props.isRainyWindow ?? themeId === "rainy-window";
  const tokens = resolveHomeQuotaThemeColors({
    appearance: props.appearance,
    isRainyWindow,
    themeVariables,
  });
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const activeEntry = (() => {
    if (props.selectedEnvironmentId !== null) {
      if (isPhoneLocalEnvironmentId(props.selectedEnvironmentId)) return null;
      const selected = presentations.get(props.selectedEnvironmentId);
      return selected
        ? { environmentId: props.selectedEnvironmentId, presentation: selected }
        : null;
    }
    for (const [environmentId, presentation] of presentations) {
      if (isPhoneLocalEnvironmentId(environmentId)) continue;
      if (presentation.connection.phase === "connected" && presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    for (const [environmentId, presentation] of presentations) {
      if (isPhoneLocalEnvironmentId(environmentId)) continue;
      if (presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    return null;
  })();

  const serverConfig = activeEntry?.presentation.serverConfig ?? null;
  const connected = activeEntry?.presentation.connection.phase === "connected";
  useConversationLimits(activeEntry?.environmentId, props.visible && connected);

  const overview = useMemo(
    () =>
      buildThreadQuotaOverview({
        providers: serverConfig?.providers ?? [],
        settings: serverConfig?.settings,
        usageLimitSources: serverConfig?.usageLimitSources,
        now: nowMs,
        connected,
        t: tPool,
      }),
    [connected, nowMs, serverConfig, tPool],
  );

  return { overview, tokens, connected, appActive, activeEntry, serverConfig };
}

function AccountRow(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly subtitle: string | null;
  readonly value: string | null;
  readonly valueColor: string;
  readonly action: string;
  readonly kind?: "switch" | "backup" | "details";
  readonly divider: boolean;
  readonly onPress: (() => void) | undefined;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.subtitle, props.value, props.action]
        .filter(Boolean)
        .join(", ")}
      onPress={props.onPress}
      className="flex-row items-center gap-3 px-4 active:opacity-70"
    >
      <View className="size-5 items-center justify-center">{props.icon}</View>
      <View
        className="min-h-[44px] min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1 border-b-border py-2"
        style={props.divider ? { borderBottomWidth: StyleSheet.hairlineWidth } : undefined}
      >
        <View className="min-w-0 grow shrink basis-28 gap-0.5">
          <RNText numberOfLines={2} className="font-t3-medium text-base text-foreground">
            {props.title}
          </RNText>
          {props.subtitle ? (
            <RNText numberOfLines={2} className="text-2xs text-foreground-muted">
              {props.subtitle}
            </RNText>
          ) : null}
        </View>
        <View className="max-w-full flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
          {props.value ? (
            <RNText
              className="max-w-full text-sm"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: props.valueColor }]}
            >
              {props.value}
            </RNText>
          ) : null}
          {props.kind === "backup" ? (
            <RNText className="max-w-full text-sm font-t3-medium text-primary-text">
              {props.action}
            </RNText>
          ) : props.kind === "switch" ? (
            <SymbolView
              name="arrow.left.arrow.right"
              size={14}
              tintColorClassName="accent-icon-muted"
            />
          ) : props.onPress ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

export function HomeGlimmerQuotaSummary(props: HomeGlimmerQuotaSummaryProps) {
  const gt = useGT();
  const locale = useLocale();
  const balanceLocale = isChineseLocale(locale) ? "zh" : "en";
  const { overview, tokens, connected, appActive, activeEntry, serverConfig } =
    useHomeQuotaSource(props);
  const rings = useMemo(() => selectHomeQuotaRings(overview.cards), [overview.cards]);

  const summaryRings = rings.filter((item) => item.percent !== null);
  const { summary: balanceSummary } = useMobileCustomApiBalances(
    activeEntry?.environmentId ?? null,
    serverConfig?.providers ?? [],
    {
      enabled:
        props.visible &&
        appActive &&
        connected &&
        Boolean(props.accounts || props.expanded || summaryRings.length === 0),
      providerInstances: serverConfig?.settings?.providerInstances,
      locale: balanceLocale,
    },
  );

  const preferred = useStickyComposerModelSelection();
  const models = useMemo(
    () =>
      props.accounts && connected
        ? buildModelOptions(serverConfig, preferred, undefined, null).filter(
            (option) => !option.isUnavailable && !option.isHidden,
          )
        : [],
    [props.accounts, connected, serverConfig, preferred],
  );
  const label = gt("Remaining quota");
  const primaryDrivers = ["claudeAgent", "codex", "antigravity"] as const;
  const primaryDisplayNames = ["Claude", "Codex", "Gemini"] as const;
  const primaryCardByDriver = primaryDrivers.map((driver) => {
    const providers = (serverConfig?.providers ?? []).filter((p) => p.driver === driver);
    const selected = providers.find((p) => p.instanceId === preferred?.instanceId) ?? providers[0];
    const card =
      overview.cards.find((item) => selected && item.instanceIds?.includes(selected.instanceId)) ??
      overview.cards.find((item) => !item.id.startsWith("http:") && item.driver === driver) ??
      overview.cards.find((item) => item.driver === driver);
    return { driver, providers, selected, card };
  });
  const shownCardIds = new Set(primaryCardByDriver.flatMap(({ card }) => (card ? [card.id] : [])));
  const extraHttpCards = overview.cards.filter(
    (card) => card.id.startsWith("http:") && !shownCardIds.has(card.id),
  );
  const openLimits =
    props.onOpenUsage && activeEntry
      ? () => props.onOpenUsage?.(activeEntry.environmentId)
      : undefined;
  const customApiSites = balanceSummary.sites;

  if (props.accounts) {
    const extraCount = extraHttpCards.length + customApiSites.length;
    return (
      <View className="overflow-hidden rounded-2xl bg-card">
        {primaryCardByDriver.map(({ driver, providers, selected, card }, index) => {
          const pool = card?.codexPoolSummary;
          const account = pool?.accounts.find((a) => a.instanceId === selected?.instanceId);
          const percent = account ? account.bottleneckRemainingPercent : card?.headlinePercent;
          const low = percent != null && percent <= 25;
          const lowColor = percent != null && percent <= 15 ? tokens.bad : tokens.warn;
          const choices = providers.flatMap((p) => {
            const poolAccount = pool?.accounts.find((a) => a.instanceId === p.instanceId);
            if (poolAccount && !poolAccount.usable) return [];
            const available = models.filter((o) => o.selection.instanceId === p.instanceId);
            const model =
              available.find((o) => o.selection.model === preferred?.model) ??
              available.find((o) => o.isDefault) ??
              available[0];
            return model
              ? [
                  {
                    id: p.instanceId,
                    title: [
                      poolAccount?.identity.name ?? p.displayName ?? p.instanceId,
                      model.label,
                    ].join(" · "),
                    model: model.selection,
                    remaining: poolAccount
                      ? poolAccount.bottleneckRemainingPercent
                      : (overview.byProviderKey.get(p.instanceId)?.headlinePercent ?? null),
                  },
                ]
              : [];
          });
          const currentChoice = choices.find((c) => c.id === selected?.instanceId);
          const backup = choices
            .filter(
              (c) =>
                c.id !== selected?.instanceId &&
                c.remaining != null &&
                c.remaining > 25 &&
                currentChoice?.model.model === c.model.model,
            )
            .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0];
          const quick = low && backup;
          const hasNextRow = index < primaryCardByDriver.length - 1 || extraCount > 0;
          const rowTitle = card?.magpieSummary ? card.shortLabel : primaryDisplayNames[index]!;
          const value =
            percent != null
              ? `${percent}%`
              : (card?.statusText ?? (card ? gt("Unavailable") : null));
          const subtitle =
            card?.magpieSummary ??
            resolveAccountRowSubtitle({
              title: rowTitle,
              accountName: account?.identity.name,
              displayName: selected?.displayName,
              plan: selected?.auth.label ?? account?.identity.plan,
              email: selected?.auth.email,
              statusText: card?.statusText,
              redundantLabels: [value],
            });
          const action = quick
            ? gt("Switch to backup")
            : choices.length > 1
              ? gt("Switch")
              : gt("Manage");
          const row = (
            <AccountRow
              icon={<ProviderIcon provider={driver} size={20} />}
              title={rowTitle}
              subtitle={subtitle}
              value={value}
              valueColor={low ? lowColor : percent == null ? tokens.t3 : tokens.t1}
              action={action}
              kind={quick ? "backup" : choices.length > 1 ? "switch" : "details"}
              divider={hasNextRow}
              onPress={
                quick
                  ? () => setStickyComposerModelSelection({ ...preferred, ...backup.model })
                  : choices.length < 2
                    ? openLimits
                    : undefined
              }
            />
          );
          return quick || choices.length < 2 ? (
            <View key={driver}>{row}</View>
          ) : (
            <Menu
              key={driver}
              accessibilityLabel={[rowTitle, subtitle, value, action].filter(Boolean).join(", ")}
              title={gt("Account for new conversations")}
              actions={choices.map((c) => ({
                id: c.id,
                title: c.title,
                state: c.id === selected?.instanceId ? "on" : "off",
              }))}
              onPressAction={({ nativeEvent }) => {
                const choice = choices.find((c) => c.id === nativeEvent.event);
                if (choice) setStickyComposerModelSelection(choice.model);
              }}
            >
              {row}
            </Menu>
          );
        })}
        {extraHttpCards.map((card, index) => {
          const percent = card.headlinePercent;
          const low = percent != null && percent <= 25;
          const lowColor = percent != null && percent <= 15 ? tokens.bad : tokens.warn;
          const hasNextRow = index < extraHttpCards.length - 1 || customApiSites.length > 0;
          const rightValueLabel =
            percent == null ? (card.statusText ?? gt("Unavailable")) : `${percent}%`;
          const subtitle = suppressDuplicateSubtitle(
            card.title,
            card.accountCount > 1
              ? gt("{count} accounts", { count: card.accountCount })
              : (card.primaryWindows[0]?.label ?? card.statusText ?? gt("Pool")),
            percent == null ? [rightValueLabel] : undefined,
          );
          return (
            <AccountRow
              key={card.id}
              icon={
                card.driver ? (
                  <ProviderIcon provider={card.driver} size={20} />
                ) : (
                  <SymbolView name="server.rack" size={17} tintColorClassName="accent-icon-muted" />
                )
              }
              title={card.title}
              subtitle={subtitle}
              value={rightValueLabel}
              valueColor={low ? lowColor : percent == null ? tokens.t3 : tokens.t1}
              action={gt("Details")}
              divider={hasNextRow}
              onPress={openLimits}
            />
          );
        })}
        {customApiSites.map((site, index) => {
          const hasNextRow = index < customApiSites.length - 1;
          const valueLabel =
            site.formattedAmount ??
            (site.unlimited
              ? gt("Unlimited")
              : site.error
                ? gt("Error")
                : site.checking
                  ? gt("Checking…")
                  : gt("Unavailable"));
          const siteSubtitle = suppressDuplicateSubtitle(
            site.siteName,
            site.planName ?? (site.unlimited ? gt("Unlimited") : (site.host ?? gt("Custom API"))),
            [valueLabel],
          );
          return (
            <AccountRow
              key={site.key}
              icon={<SymbolView name="cloud" size={18} tintColorClassName="accent-icon-muted" />}
              title={site.siteName}
              subtitle={siteSubtitle}
              value={valueLabel}
              valueColor={
                site.error
                  ? tokens.bad
                  : site.formattedAmount || site.unlimited
                    ? tokens.t1
                    : tokens.t3
              }
              action={gt("Manage")}
              divider={hasNextRow}
              onPress={openLimits}
            />
          );
        })}
      </View>
    );
  }
  if (props.expanded) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={openLimits === undefined}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          openLimits?.();
        }}
        className="active:opacity-80"
      >
        <View className="flex-row gap-2.5 px-3.5 py-3">
          {primaryCardByDriver.map(({ driver, card }, index) => {
            const amount = card?.headlinePercent;
            const window = card?.primaryWindows.find((entry) => entry.percent === amount);
            const low = amount != null && amount <= 25;
            const lowColor = amount != null && amount <= 15 ? tokens.bad : tokens.warn;
            return (
              <View key={driver} className="min-w-0 flex-1 gap-1.5">
                <View className="flex-row items-center gap-1">
                  <ProviderIcon provider={driver} size={12} />
                  <RNText
                    numberOfLines={1}
                    className="min-w-0 shrink text-sm text-foreground-secondary"
                  >
                    {primaryDisplayNames[index]}
                  </RNText>
                </View>
                <RNText
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                  style={low ? { color: lowColor } : undefined}
                  className={
                    amount == null
                      ? "font-t3-semibold text-sm leading-[23px] text-foreground-muted"
                      : low
                        ? "font-t3-semibold text-lg"
                        : "font-t3-semibold text-lg text-foreground"
                  }
                >
                  {amount == null ? gt("Unavailable") : `${amount}%`}
                  {amount != null && window?.label ? (
                    <RNText className="font-sans text-xs text-foreground-muted">
                      {` ${window.label}`}
                    </RNText>
                  ) : null}
                </RNText>
                <View className="h-1 rounded-full bg-subtle-strong">
                  {amount != null ? (
                    <View
                      style={{
                        width: `${Math.min(100, Math.max(0, amount))}%`,
                        ...(low ? { backgroundColor: lowColor } : null),
                      }}
                      className={low ? "h-1 rounded-full" : "h-1 rounded-full bg-foreground-muted"}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
        {extraHttpCards.length > 0 || customApiSites.length > 0 ? (
          <View className="gap-2 border-t border-border px-3.5 py-2.5">
            {extraHttpCards.map((card) => {
              const percent = card.headlinePercent;
              const low = percent != null && percent <= 25;
              const lowColor = percent != null && percent <= 15 ? tokens.bad : tokens.warn;
              return (
                <View key={card.id} className="flex-row items-center gap-2">
                  <SymbolView name="server.rack" size={13} tintColorClassName="accent-icon-muted" />
                  <RNText
                    numberOfLines={1}
                    className="min-w-0 shrink font-t3-medium text-xs text-foreground"
                  >
                    {card.title}
                  </RNText>
                  <RNText
                    numberOfLines={1}
                    className="min-w-0 flex-1 text-xs text-foreground-muted"
                  >
                    {card.accountCount > 1
                      ? gt("{count} accounts", { count: card.accountCount })
                      : (card.primaryWindows[0]?.label ?? "")}
                  </RNText>
                  <RNText
                    style={[GLIMMER_TABULAR_NUM_STYLE, ...(low ? [{ color: lowColor }] : [])]}
                    className={
                      low ? "font-t3-semibold text-xs" : "font-t3-medium text-xs text-foreground"
                    }
                  >
                    {percent == null ? (card.statusText ?? gt("Unavailable")) : `${percent}%`}
                  </RNText>
                </View>
              );
            })}
            {customApiSites.map((site) => {
              const valueLabel =
                site.formattedAmount ??
                (site.unlimited
                  ? gt("Unlimited")
                  : site.error
                    ? gt("Error")
                    : site.checking
                      ? gt("Checking…")
                      : gt("Unavailable"));
              return (
                <View key={site.key} className="flex-row items-center gap-2">
                  <SymbolView name="cloud" size={13} tintColorClassName="accent-icon-muted" />
                  <RNText
                    numberOfLines={1}
                    className="min-w-0 shrink font-t3-medium text-xs text-foreground"
                  >
                    {site.siteName}
                  </RNText>
                  <RNText
                    numberOfLines={1}
                    className="min-w-0 flex-1 text-xs text-foreground-muted"
                  >
                    {site.planName ?? site.host ?? gt("Custom API")}
                  </RNText>
                  <RNText
                    style={GLIMMER_TABULAR_NUM_STYLE}
                    className="font-t3-medium text-xs text-foreground"
                  >
                    {valueLabel}
                  </RNText>
                </View>
              );
            })}
          </View>
        ) : null}
      </Pressable>
    );
  }
  if (props.compactAlert) {
    const compactChoice = selectCompactHomeQuotaRing(summaryRings);
    const alertContent = (
      <>
        {compactChoice ? (
          <View className="shrink-0 flex-row items-center gap-1.5">
            <View
              style={{
                width: 3,
                height: 10,
                borderRadius: 1.5,
                backgroundColor: resolveRingStrokeColor(compactChoice.ring, tokens),
              }}
            />
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 13,
                  fontWeight: "600",
                  color: compactChoice.isAlert
                    ? resolveRingValueColor(compactChoice.ring, tokens)
                    : tokens.accent,
                },
              ]}
            >
              {compactChoice.ring.label} {compactChoice.ring.percent}%
            </RNText>
          </View>
        ) : (
          <RNText numberOfLines={1} style={{ fontSize: 12, color: tokens.t2 }}>
            {balanceSummary.displayLabel ?? props.fallbackLabel ?? label}
          </RNText>
        )}
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
      </>
    );
    if (openLimits === undefined) {
      return (
        <View className="min-h-[44px] shrink-0 flex-row items-center justify-end gap-1.5">
          {alertContent}
        </View>
      );
    }
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          label,
          ...summaryRings.map((item) => `${item.label} ${item.percent}%`),
        ].join(", ")}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          openLimits();
        }}
        className="min-h-[44px] shrink-0 flex-row items-center justify-end gap-1.5 active:opacity-70"
      >
        {alertContent}
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        label,
        ...summaryRings.map((item) => `${item.label} ${item.percent}%`),
      ].join(", ")}
      disabled={openLimits === undefined}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        openLimits?.();
      }}
      className="min-h-[44px] max-w-full flex-row flex-wrap items-center justify-end gap-x-2 gap-y-1 active:opacity-70"
      style={{ flexGrow: 1 }}
    >
      {summaryRings.length > 0 ? (
        summaryRings.map((item) => (
          <View key={item.id} className="shrink-0 flex-row items-center gap-1">
            <View
              style={{
                width: 2.5,
                height: 9,
                borderRadius: 1.25,
                backgroundColor: resolveRingStrokeColor(item, tokens),
              }}
            />
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 11, color: resolveRingValueColor(item, tokens) },
              ]}
            >
              {item.label} {item.percent}%
            </RNText>
          </View>
        ))
      ) : (
        <RNText numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: tokens.t2 }}>
          {balanceSummary.displayLabel ?? label}
        </RNText>
      )}
      <SymbolView name="chevron.right" size={9} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}
