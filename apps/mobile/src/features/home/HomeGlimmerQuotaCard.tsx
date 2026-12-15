import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";
import { Menu } from "../../components/ui/Menu";
import { buildModelOptions } from "../../lib/modelOptions";
import {
  setStickyComposerModelSelection,
  useStickyComposerModelSelection,
} from "../../state/use-composer-drafts";
import { ProviderIcon } from "../../components/ProviderIcon";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { isChineseLocale, useCodexQuotaPoolText } from "../../custom/codexQuotaPool";
import { inferWindowPacePercent } from "../../custom/quotaPaceModel";
import { useMobileCustomApiBalances } from "../../custom/customApiBalanceStore";
import { buildThreadQuotaOverview, type ThreadQuotaProviderCard } from "../../custom/threadQuota";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { environmentPresentations } from "../../state/presentation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { connectionTone } from "../connection/connectionTone";
import { refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";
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
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
}

function QuotaRetry({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Refresh limits")}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={() => {
        if (busy) return;
        setBusy(true);
        void refreshEnvironmentLimits(registry, environmentId).finally(() => setBusy(false));
      }}
      className="min-h-11 min-w-11 flex-row items-center justify-end gap-1 active:opacity-60"
    >
      <SymbolView name="arrow.clockwise" size={14} tintColorClassName="accent-primary-text" />
      <RNText className="text-sm font-t3-medium text-primary-text">
        {busy ? gt("Refreshing…") : gt("Retry")}
      </RNText>
    </Pressable>
  );
}

function HomeQuotaDeckBar(props: {
  readonly environmentId: EnvironmentId;
  readonly cards: ReadonlyArray<ThreadQuotaProviderCard>;
  readonly host: string | null;
  readonly connectionLabel: string | null;
  readonly colors: HomeQuotaThemeColors;
  readonly onOpenUsage: (() => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const t = useCodexQuotaPoolText();
  const measured = props.cards.filter((card) => card.headlinePercent !== null);
  const staleCards = measured.filter((card) => card.staleCheckedAt !== undefined);
  const saved = staleCards.length > 0;
  const rings = selectHomeQuotaRings(measured);
  const expandable = rings.length > 0;
  const expanded = expandable && open;
  const label = gt("Remaining quota");
  const status = props.connectionLabel ?? (!expandable ? gt("No limits available") : null);
  const summary = !expanded && !status ? selectCompactHomeQuotaRing(rings)?.ring : null;
  const cached = saved && summary && staleCards.some((card) => card.id === summary.id);
  const summaryText = summary && (cached ? `${summary.label} · ${gt("Cached")}` : summary.label);
  const actionable = expandable || !!props.onOpenUsage;
  return (
    <View className="mx-3.5 border-t-border" style={{ borderTopWidth: StyleSheet.hairlineWidth }}>
      <Pressable
        accessibilityRole={actionable ? "button" : "text"}
        accessibilityLabel={[
          label,
          props.host,
          status,
          summary && `${summaryText} ${summary.percent}%`,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={expandable ? { expanded } : undefined}
        disabled={!actionable}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          if (expandable) setOpen(!expanded);
          else props.onOpenUsage?.();
        }}
        className="min-h-[44px] flex-row items-center gap-2 py-2 active:opacity-75"
      >
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <View className="min-w-0 max-w-full flex-row flex-wrap items-center gap-x-1.5">
            <RNText className="max-w-full text-sm text-foreground-secondary">{label}</RNText>
            {props.host ? (
              <RNText numberOfLines={1} className="min-w-0 shrink text-2xs text-foreground-muted">
                {props.host}
              </RNText>
            ) : null}
          </View>
          {status ? (
            <RNText className="max-w-full text-2xs text-foreground-muted">{status}</RNText>
          ) : summary ? (
            <View className="max-w-full flex-row items-center gap-1.5">
              <RNText
                numberOfLines={1}
                className="min-w-0 shrink text-sm text-foreground-secondary"
              >
                {summaryText}
              </RNText>
              <RNText
                className="text-sm font-t3-semibold"
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { color: resolveRingValueColor(summary, props.colors) },
                ]}
              >
                {`${summary.percent}%`}
              </RNText>
            </View>
          ) : null}
        </View>
        {actionable ? (
          <SymbolView
            name={!expandable ? "chevron.right" : expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColor={props.colors.t3}
          />
        ) : null}
      </Pressable>
      {expanded ? (
        <View className="gap-2 pb-2.5">
          {rings.map((ring) => {
            const percent = Math.max(0, Math.min(100, Math.round(ring.percent ?? 0)));
            const card = measured.find((item) => item.id === ring.id);
            if (card?.magpieSummary && card.primaryWindows.length > 0) {
              return (
                <View
                  key={ring.id}
                  className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1"
                >
                  <RNText className="text-sm font-t3-medium text-foreground">{ring.label}</RNText>
                  <View className="flex-row flex-wrap items-center gap-x-3">
                    {card.primaryWindows.slice(0, 2).map((window) => (
                      <View key={window.key} className="flex-row items-center gap-1">
                        <RNText className="text-2xs text-foreground-secondary">
                          {window.label}
                        </RNText>
                        <RNText
                          className="text-sm font-t3-semibold"
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              color: resolveRingValueColor(
                                { ...ring, percent: window.percent },
                                props.colors,
                              ),
                            },
                          ]}
                        >
                          {window.percent == null ? "–" : `${window.percent}%`}
                        </RNText>
                      </View>
                    ))}
                  </View>
                </View>
              );
            }
            const limitingWindow = card?.primaryWindows.find(
              (window) => window.percent === ring.percent,
            );
            const pace = inferWindowPacePercent(
              limitingWindow?.resetsInMs ?? null,
              limitingWindow?.key,
            );
            const color =
              percent <= 15
                ? props.colors.bad
                : percent <= 30 || (pace !== null && 100 - percent > pace)
                  ? props.colors.warn
                  : props.colors.t3;
            return (
              <View key={ring.id} className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                <RNText
                  numberOfLines={1}
                  className="min-w-0 basis-20 grow shrink text-sm text-foreground"
                >
                  {ring.label}
                </RNText>
                <View className="min-w-0 basis-32 grow-[2] shrink flex-row items-center gap-3">
                  <View
                    className="h-1 min-w-0 flex-1 overflow-hidden rounded-full"
                    style={{ backgroundColor: props.colors.mutedDot }}
                  >
                    <View
                      className="h-full rounded-full"
                      style={{ width: `${percent}%`, backgroundColor: color }}
                    />
                  </View>
                  <RNText
                    className="min-w-11 text-right text-sm font-t3-medium"
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      { color: resolveRingValueColor(ring, props.colors) },
                    ]}
                  >
                    {`${percent}%`}
                  </RNText>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {expanded && saved ? (
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            {staleCards.map((card) => {
              const checked = Date.parse(card.staleCheckedAt ?? "");
              return (
                <RNText key={card.id} className="text-2xs text-foreground-secondary">
                  {card.shortLabel} ·{" "}
                  {Number.isFinite(checked)
                    ? t("Updated at {time}", {
                        time: new Date(checked).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        }),
                      })
                    : gt("Cached")}
                </RNText>
              );
            })}
          </View>
          {props.connectionLabel === null ? (
            <QuotaRetry environmentId={props.environmentId} />
          ) : null}
        </View>
      ) : null}
      {expanded && props.onOpenUsage ? (
        <Pressable
          accessibilityRole="button"
          onPress={props.onOpenUsage}
          className="min-h-[44px] flex-row items-center justify-between gap-2 border-t-border active:opacity-70"
          style={{ borderTopWidth: StyleSheet.hairlineWidth }}
        >
          <RNText className="shrink text-sm font-t3-medium text-foreground">
            {gt("Usage limits")}
          </RNText>
          <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
    </View>
  );
}

type HomeQuotaSourceProps = Pick<
  HomeGlimmerQuotaSummaryProps,
  "visible" | "appearance" | "isRainyWindow" | "selectedEnvironmentId"
>;

function useHomeQuotaSource(props: HomeQuotaSourceProps) {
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

export function HomeCommandDeckQuota(
  props: HomeQuotaSourceProps & {
    readonly environments: readonly HomeListFilterMenuEnvironment[];
    readonly onOpenUsage?: ((environmentId: EnvironmentId) => void) | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { overview, tokens, activeEntry, connected } = useHomeQuotaSource(props);
  if (!activeEntry) return null;
  const { phase, awaitingApproval } = activeEntry.presentation.connection;
  const hosts = props.environments.filter((env) => !isPhoneLocalEnvironmentId(env.environmentId));
  const host =
    props.selectedEnvironmentId === null && hosts.length > 1
      ? hosts.find((env) => env.environmentId === activeEntry.environmentId)?.label.trim()
      : null;
  return (
    <HomeQuotaDeckBar
      key={activeEntry.environmentId}
      environmentId={activeEntry.environmentId}
      host={host || null}
      cards={overview.cards}
      colors={tokens}
      connectionLabel={
        connected
          ? null
          : phase === "available"
            ? gt("Offline", { $context: "compact host status" })
            : connectionTone(phase, awaitingApproval, m).label
      }
      onOpenUsage={props.onOpenUsage && (() => props.onOpenUsage?.(activeEntry.environmentId))}
    />
  );
}

function AccountRow(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly subtitle: string | null;
  readonly value: string;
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
      className="flex-row items-center gap-3 px-3.5 active:opacity-70"
    >
      <View className="size-5 items-center justify-center">{props.icon}</View>
      <View
        className="min-h-[52px] min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1 border-b-border py-2.5"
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
          <RNText
            className="max-w-full text-sm font-t3-medium"
            style={[GLIMMER_TABULAR_NUM_STYLE, { color: props.valueColor }]}
          >
            {props.value}
          </RNText>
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
          const unavailableLabel = gt("Unavailable");
          const subtitle =
            card?.magpieSummary ??
            resolveAccountRowSubtitle({
              title: rowTitle,
              accountName: account?.identity.name,
              displayName: selected?.displayName,
              plan: selected?.auth.label ?? account?.identity.plan,
              email: selected?.auth.email,
              statusText: card?.statusText,
              redundantLabels: percent == null ? [unavailableLabel] : undefined,
            });
          const value = percent == null ? unavailableLabel : `${percent}%`;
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
        className="min-h-[44px] shrink-0 flex-row items-center justify-end gap-1.5 active:opacity-70"
      >
        {compactChoice ? (
          <View className="shrink-0 flex-row items-center gap-1">
            <View
              className="size-1.5 shrink-0 rounded-full"
              style={{
                backgroundColor: resolveRingStrokeColor(compactChoice.ring, tokens),
              }}
            />
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 12,
                  fontWeight: compactChoice.isAlert ? "600" : "500",
                  color: compactChoice.isAlert
                    ? resolveRingValueColor(compactChoice.ring, tokens)
                    : tokens.t2,
                },
              ]}
            >
              {compactChoice.ring.label} {compactChoice.ring.percent}%
            </RNText>
          </View>
        ) : (
          <RNText numberOfLines={1} style={{ fontSize: 12, color: tokens.t2 }}>
            {balanceSummary.displayLabel ?? label}
          </RNText>
        )}
        <SymbolView name="chevron.right" size={9} tintColorClassName="accent-icon-muted" />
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
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: resolveRingStrokeColor(item, tokens) }}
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
