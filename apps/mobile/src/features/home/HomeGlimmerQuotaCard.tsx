import { Menu } from "../../components/ui/Menu";
import { buildModelOptions } from "../../lib/modelOptions";
import {
  setStickyComposerModelSelection,
  useStickyComposerModelSelection,
} from "../../state/use-composer-drafts";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { isChineseLocale, useCodexQuotaPoolText } from "../../custom/codexQuotaPool";
import { useMobileCustomApiBalances } from "../../custom/customApiBalanceStore";
import { buildThreadQuotaOverview, type ThreadQuotaProviderCard } from "../../custom/threadQuota";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { environmentPresentations } from "../../state/presentation";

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
      label: "Codex",
      percent: codex.headlinePercent,
    });
  }
  const gemini = byDriver.get("antigravity");
  if (gemini) {
    slots.push({
      id: gemini.id,
      kind: "gemini",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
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

function resolveRingStrokeColor(item: HomeQuotaRingItem, tokens: GlimmerDepthTokens): string {
  if (item.percent === null) {
    return tokens.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 36, 0.14)";
  }
  if (item.percent <= 15) return tokens.bad;
  if (item.percent <= 30) return tokens.warn;
  if (item.kind === "codex") return tokens.ok;
  return tokens.accent;
}

function resolveRingValueColor(item: HomeQuotaRingItem, tokens: GlimmerDepthTokens): string {
  if (item.percent === null) return tokens.t3;
  if (item.percent <= 15) return tokens.bad;
  if (item.percent <= 30) return tokens.warn;
  return tokens.t1;
}

export interface HomeGlimmerQuotaSummaryProps {
  readonly expanded?: boolean;
  readonly accounts?: boolean;
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onOpenUsage?: (() => void) | undefined;
}

export function HomeGlimmerQuotaSummary(props: HomeGlimmerQuotaSummaryProps) {
  const gt = useGT();
  const locale = useLocale();
  const balanceLocale = isChineseLocale(locale) ? "zh" : "en";
  const tPool = useCodexQuotaPoolText();
  const appActive = useAppActive();
  const nowMs = useNowMinuteMs(props.visible && appActive);
  const tokens = getGlimmerDepthTokens(props.appearance);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const activeEntry = (() => {
    if (props.selectedEnvironmentId !== null) {
      const selected = presentations.get(props.selectedEnvironmentId);
      if (selected) return { environmentId: props.selectedEnvironmentId, presentation: selected };
    }
    for (const [environmentId, presentation] of presentations) {
      if (presentation.connection.phase === "connected" && presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    for (const [environmentId, presentation] of presentations) {
      if (presentation.serverConfig) {
        return { environmentId, presentation };
      }
    }
    return null;
  })();

  const serverConfig = activeEntry?.presentation.serverConfig ?? null;
  const connected = activeEntry?.presentation.connection.phase === "connected";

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

  const rings = useMemo(() => selectHomeQuotaRings(overview.cards), [overview.cards]);

  const summaryRings = rings.filter((item) => item.percent !== null);
  const { summary: balanceSummary } = useMobileCustomApiBalances(
    activeEntry?.environmentId ?? null,
    serverConfig?.providers ?? [],
    {
      enabled: props.visible && appActive && connected && summaryRings.length === 0,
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
  if (props.accounts) {
    return (
      <View className="overflow-hidden rounded-2xl border border-border bg-card">
        {(["claudeAgent", "codex", "antigravity"] as const).map((driver, index) => {
          const providers = (serverConfig?.providers ?? []).filter((p) => p.driver === driver);
          const selected =
            providers.find((p) => p.instanceId === preferred?.instanceId) ?? providers[0];
          const card =
            overview.cards.find(
              (item) => selected && item.instanceIds?.includes(selected.instanceId),
            ) ?? overview.cards.find((item) => item.driver === driver);
          const pool = card?.codexPoolSummary;
          const account = pool?.accounts.find((a) => a.instanceId === selected?.instanceId);
          const percent = account?.bottleneckRemainingPercent ?? card?.headlinePercent;
          const low = percent != null && percent <= 25;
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
                    remaining:
                      poolAccount?.bottleneckRemainingPercent ??
                      overview.byProviderKey.get(p.instanceId)?.headlinePercent ??
                      null,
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
          const row = (
            <Pressable
              onPress={
                quick
                  ? () => setStickyComposerModelSelection({ ...preferred, ...backup.model })
                  : choices.length < 2
                    ? props.onOpenUsage
                    : undefined
              }
              accessibilityRole="button"
              className={`min-h-[54px] flex-row items-center gap-3 border-b border-border px-3.5 py-2 ${low ? "bg-warning" : ""}`}
            >
              <ProviderIcon provider={driver} size={19} />
              <View className="min-w-0 flex-1">
                <RNText className="font-t3-semibold text-base text-foreground">
                  {["Claude", "Codex", "Gemini"][index]}
                </RNText>
                <RNText numberOfLines={1} className="text-xs text-foreground-muted">
                  {account?.identity.name ??
                    selected?.displayName ??
                    card?.statusText ??
                    gt("Unavailable")}
                </RNText>
              </View>
              <RNText
                className={low ? "text-sm text-warning-foreground" : "text-sm text-foreground"}
              >
                {percent == null ? gt("Unavailable") : `${percent}%`}
              </RNText>
              <RNText className="text-sm text-primary-text">
                {quick ? gt("Switch to backup") : choices.length > 1 ? gt("Switch") : gt("Manage")}
              </RNText>
            </Pressable>
          );
          return quick || choices.length < 2 ? (
            <View key={driver}>{row}</View>
          ) : (
            <Menu
              key={driver}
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
      </View>
    );
  }
  if (props.expanded) {
    return (
      <View className="flex-row gap-2.5 px-3.5 py-3">
        {(["claudeAgent", "codex", "antigravity"] as const).map((driver, index) => {
          const card = overview.cards.find((entry) => entry.driver === driver);
          const amount = card?.headlinePercent;
          const window = card?.primaryWindows.find((entry) => entry.percent === amount);
          const low = amount != null && amount <= 25;
          return (
            <View key={driver} className="min-w-0 flex-1 gap-1.5">
              <View className="flex-row items-center gap-1">
                <ProviderIcon provider={driver} size={12} />
                <RNText className="text-sm text-foreground-secondary">
                  {["Claude", "Codex", "Gemini"][index]}
                </RNText>
              </View>
              <RNText
                className={
                  low
                    ? "font-t3-semibold text-lg text-warning-foreground"
                    : "font-t3-semibold text-lg text-foreground"
                }
              >
                {amount == null ? gt("Unavailable") : `${amount}%`}{" "}
                <RNText className="font-sans text-xs text-foreground-muted">{window?.label}</RNText>
              </RNText>
              <View className="h-1 rounded-full bg-subtle-strong">
                {amount != null ? (
                  <View
                    className={
                      low
                        ? "h-1 rounded-full bg-warning-foreground"
                        : "h-1 rounded-full bg-foreground-muted"
                    }
                    style={{ width: `${Math.min(100, Math.max(0, amount))}%` }}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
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
      disabled={props.onOpenUsage === undefined}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onOpenUsage?.();
      }}
      className="min-h-[44px] min-w-0 flex-1 flex-row items-center justify-end gap-1.5 active:opacity-70"
    >
      {summaryRings.length > 0 ? (
        summaryRings.map((item) => (
          <View key={item.id} className="min-w-0 shrink flex-row items-center gap-1">
            <View
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: resolveRingStrokeColor(item, tokens) }}
            />
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { flexShrink: 1, fontSize: 11, color: resolveRingValueColor(item, tokens) },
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
