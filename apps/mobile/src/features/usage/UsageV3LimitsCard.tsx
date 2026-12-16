import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, use, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  type UnifiedQuotaAccountItem,
  type UnifiedQuotaCardModel,
  type UnifiedQuotaDetailTarget,
  type UnifiedQuotaWindowItem,
} from "../../custom/codexQuotaPool";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

const FIVE_HOURS_MS = 5 * 3_600_000;
const ONE_DAY_MS = 24 * 3_600_000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;
const ONE_MONTH_MS = 30 * ONE_DAY_MS;

function inferWindowDurationMs(window: UnifiedQuotaWindowItem): number | null {
  const hint = `${window.key} ${window.label}`.toLowerCase();
  if (
    hint.includes("5h") ||
    hint.includes("5 小时") ||
    hint.includes("session") ||
    hint.includes("5-hour")
  ) {
    return FIVE_HOURS_MS;
  }
  if (hint.includes("week") || hint.includes("周") || hint.includes("7d")) {
    return ONE_WEEK_MS;
  }
  if (hint.includes("month") || hint.includes("月") || hint.includes("30d")) {
    return ONE_MONTH_MS;
  }
  if (
    hint.includes("day") ||
    hint.includes("24h") ||
    hint.includes("今日") ||
    hint.includes("天")
  ) {
    return ONE_DAY_MS;
  }
  if (window.resetsInMs !== null && Number.isFinite(window.resetsInMs)) {
    if (window.resetsInMs <= FIVE_HOURS_MS) return FIVE_HOURS_MS;
    if (window.resetsInMs <= ONE_WEEK_MS) return ONE_WEEK_MS;
  }
  return null;
}

export function computeUsageWindowMetrics(window: UnifiedQuotaWindowItem): {
  readonly remainingPercent: number | null;
  readonly expectedRemainingPercent: number | null;
  readonly overPace: boolean;
} {
  const remainingPercent =
    window.percent !== null && Number.isFinite(window.percent)
      ? Math.max(
          0,
          Math.min(100, window.balanceLabel ? window.percent : Math.round(window.percent)),
        )
      : null;
  const durationMs = window.balanceLabel ? null : inferWindowDurationMs(window);
  let expectedRemainingPercent: number | null = null;
  if (
    durationMs !== null &&
    window.resetsInMs !== null &&
    Number.isFinite(window.resetsInMs) &&
    window.resetsInMs >= 0
  ) {
    const elapsedRatio = 1 - Math.min(durationMs, window.resetsInMs) / durationMs;
    expectedRemainingPercent = Math.round(100 - elapsedRatio * 100);
  }
  const overPace =
    remainingPercent !== null &&
    expectedRemainingPercent !== null &&
    remainingPercent < expectedRemainingPercent;
  return { remainingPercent, expectedRemainingPercent, overPace };
}

function formatDetailedResetCopy(
  resetsInMs: number | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (resetsInMs === null || !Number.isFinite(resetsInMs) || resetsInMs <= 0) return null;
  const totalMinutes = Math.max(1, Math.round(resetsInMs / 60_000));
  if (totalMinutes < 60) {
    return gt("Resets in {minutes}m", { minutes: totalMinutes });
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return gt("Resets in {hours}h", { hours: totalHours });
    }
    return gt("Resets in {hours}h {minutes}m", { hours: totalHours, minutes: remMinutes });
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (remHours === 0) {
    return gt("Resets in {days}d", { days });
  }
  return gt("Resets in {days}d {hours}h", { days, hours: remHours });
}

export const UsageAccountNavigationContext = createContext<
  | ((
      target: UnifiedQuotaDetailTarget,
      environmentIds: ReadonlyArray<EnvironmentId> | null,
    ) => void)
  | null
>(null);

export function primaryUsageWindow(windows: readonly UnifiedQuotaWindowItem[]) {
  return windows.find(({ key }) => /^(session|5h)(:|$)/i.test(key)) ?? windows[0];
}

export function isWeeklyUsageWindow(window: UnifiedQuotaWindowItem) {
  return /^(weekly|7d)(:|$)/i.test(window.key);
}

export function usageWindowTitle(
  window: UnifiedQuotaWindowItem,
  gt: ReturnType<typeof useGT>,
): string {
  const label = window.label.trim().replace(/^Gemini\s*·\s*/i, "");
  if (/^(5h|5[- ]hours?|5\s*小时|session)$/i.test(label)) return gt("5 hours");
  if (/^(weekly|7d|每周|本周)$/i.test(label)) return gt("This week");
  return label;
}

export function usageCardTitle(card: UnifiedQuotaCardModel, gt: ReturnType<typeof useGT>) {
  const product = card.driver ? resolveAgentProductName({ provider: card.driver }) : card.title;
  return card.driver === "codex" && (card.accounts.length > 1 || card.id.startsWith("codex-pool:"))
    ? gt("{provider} pool", { provider: product })
    : product;
}

type UsageTone = "neutral" | "warning" | "critical";

export function usageQuotaTone(
  metrics: ReturnType<typeof computeUsageWindowMetrics>,
  hasError = false,
): UsageTone {
  if (hasError || (metrics.remainingPercent !== null && metrics.remainingPercent <= 5)) {
    return "critical";
  }
  return metrics.overPace ? "warning" : "neutral";
}

export function usageToneColor(tone: UsageTone, tokens: GlimmerDepthTokens, neutralColor: string) {
  if (tone === "critical") return tokens.paceOverText;
  if (tone === "warning") return tokens.warn;
  return neutralColor;
}

export function useOpenUsageAccount(
  environmentIds: ReadonlyArray<EnvironmentId> | null,
  fallback: (target: UnifiedQuotaDetailTarget) => void,
) {
  const openUsageAccount = use(UsageAccountNavigationContext);
  return (target: UnifiedQuotaDetailTarget) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (openUsageAccount) openUsageAccount(target, environmentIds);
    else fallback(target);
  };
}

function usageAccountNames(accounts: readonly UnifiedQuotaAccountItem[]) {
  const nameCounts = new Map<string, number>();
  for (const { name } of accounts) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const usedNames = new Set(nameCounts.keys());
  return accounts.map(({ name, environmentLabel, identityLabel }, index) => {
    if (nameCounts.get(name) === 1) return name;
    const labels = [environmentLabel, identityLabel].filter(Boolean);
    const preferredName = labels.length > 0 ? `${name} · ${labels[0]}` : name;
    const qualifiedName =
      usedNames.has(preferredName) && labels.length > 1
        ? `${preferredName} · ${labels[1]}`
        : preferredName;
    let uniqueName = qualifiedName;
    let suffix = index + 1;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${qualifiedName} · ${suffix}`;
      suffix += 1;
    }
    usedNames.add(uniqueName);
    return uniqueName;
  });
}

function QuotaWindowBar(props: {
  readonly title: string;
  readonly window: UnifiedQuotaWindowItem;
  readonly metrics: ReturnType<typeof computeUsageWindowMetrics>;
  readonly tokens: GlimmerDepthTokens;
}) {
  const gt = useGT();
  const { title, window, metrics, tokens } = props;
  const { remainingPercent, expectedRemainingPercent } = metrics;
  const resetCopy = formatDetailedResetCopy(window.resetsInMs, gt);
  const tone = usageQuotaTone(metrics);

  return (
    <View style={{ gap: 4 }}>
      <View style={styles.line}>
        <View style={[styles.inline, { flex: 1, minWidth: 0, flexWrap: "wrap", rowGap: 2 }]}>
          <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
            {title}
          </Text>
          {resetCopy ? (
            <Text
              style={[GLIMMER_TABULAR_NUM_STYLE, { flexShrink: 1, fontSize: 12, color: tokens.t2 }]}
            >
              {resetCopy}
            </Text>
          ) : null}
        </View>
        <Text
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            { fontSize: 14, fontWeight: "600", color: usageToneColor(tone, tokens, tokens.t1) },
          ]}
        >
          {window.balanceLabel ??
            (remainingPercent === null
              ? "–"
              : gt("{percent}% left", { percent: remainingPercent }))}
        </Text>
      </View>
      {remainingPercent !== null ? (
        <View style={{ height: 10, justifyContent: "center" }}>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: tokens.trackBg }}>
            {remainingPercent > 0 ? (
              <View
                style={{
                  width: `${remainingPercent}%`,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: usageToneColor(
                    tone,
                    tokens,
                    tokens.isDark ? tokens.accentText : tokens.accent,
                  ),
                }}
              />
            ) : null}
          </View>
          {expectedRemainingPercent !== null ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: `${expectedRemainingPercent}%`,
                marginLeft: -1,
                width: 2,
                height: 12,
                borderRadius: 1,
                backgroundColor: tokens.quotaPace,
              }}
            />
          ) : null}
        </View>
      ) : null}
      {window.description ? (
        <Text style={{ fontSize: 12, color: tokens.t3 }}>{window.description}</Text>
      ) : null}
    </View>
  );
}

function QuotaAccountRow(props: {
  readonly account: UnifiedQuotaAccountItem;
  readonly name: string;
  readonly grid: boolean;
  readonly tokens: GlimmerDepthTokens;
  readonly openDetail: (target: UnifiedQuotaDetailTarget) => void;
}) {
  const gt = useGT();
  const { account, name, grid, tokens } = props;
  const target = account.detailTarget;
  const primary = primaryUsageWindow(account.windows);
  const remainingPercent = primary ? computeUsageWindowMetrics(primary).remainingPercent : null;
  const tone = account.windows.reduce<UsageTone>(
    (current, window) => {
      const next = usageQuotaTone(computeUsageWindowMetrics(window));
      return current === "critical" || next === "neutral" ? current : next;
    },
    account.isErrorStatus ? "critical" : "neutral",
  );
  const dot = usageToneColor(tone, tokens, account.usable ? tokens.ok : tokens.t4);
  const value =
    remainingPercent === null
      ? "–"
      : grid
        ? `${remainingPercent}%`
        : gt("{percent}% left", { percent: remainingPercent });

  return (
    <Pressable
      testID={grid ? "usage-account-grid-cell" : undefined}
      accessibilityRole={target ? "button" : undefined}
      accessibilityLabel={gt("{account} · {quota} · {status}", {
        account: name,
        quota:
          remainingPercent === null ? "–" : gt("{percent}% left", { percent: remainingPercent }),
        status: account.statusLabel,
      })}
      disabled={!target}
      onPress={() => {
        if (target) props.openDetail(target);
      }}
      style={({ pressed }) => [
        styles.accountRow,
        grid
          ? [styles.gridCell, { backgroundColor: tokens.surfaceSubtle }]
          : { borderTopColor: tokens.line, borderTopWidth: StyleSheet.hairlineWidth },
        { opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} />
      <Text
        numberOfLines={grid ? 2 : 0}
        ellipsizeMode="middle"
        style={{ flex: 1, fontSize: grid ? 13 : 14, color: tokens.t1 }}
      >
        {name}
      </Text>
      <Text
        style={[
          GLIMMER_TABULAR_NUM_STYLE,
          { fontSize: 13, fontWeight: "600", color: usageToneColor(tone, tokens, tokens.t1) },
        ]}
      >
        {value}
      </Text>
      {!grid && target ? <QuotaChevron color={tokens.t3} /> : null}
    </Pressable>
  );
}

export function QuotaChevron({ color }: { readonly color: string }) {
  return (
    <Svg width={12} height={12} viewBox="0 0 12 12" fill="none" accessible={false}>
      <Path
        d="m4.5 2.5 3.5 3.5-3.5 3.5"
        stroke={color}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function UsageV3LimitsCard(props: {
  readonly card: UnifiedQuotaCardModel;
  readonly environmentIds: ReadonlyArray<EnvironmentId> | null;
  readonly onOpenDetail: (target: UnifiedQuotaDetailTarget) => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const [expanded, setExpanded] = useState(false);
  const openDetail = useOpenUsageAccount(props.environmentIds, props.onOpenDetail);
  const { card } = props;
  if (card.workBuddySummary) {
    return (
      <View
        testID={`usage-v3-card-${card.id}`}
        style={[styles.card, { backgroundColor: tokens.surfaceCard }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 flex-row items-center gap-2 active:opacity-65"
          onPress={() => setExpanded((value) => !value)}
        >
          <SymbolView name="bolt.circle" size={18} tintColor={tokens.t2} />
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2">
            <Text className="shrink text-base font-t3-semibold text-foreground">{card.title}</Text>
            <Text className="shrink text-xs tabular-nums text-foreground-muted">
              {card.workBuddySummary}
            </Text>
          </View>
          <View style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}>
            <QuotaChevron color={tokens.t3} />
          </View>
        </Pressable>
        {expanded
          ? card.windows.map((window) => (
              <QuotaWindowBar
                key={window.key}
                title={window.label}
                window={window}
                metrics={computeUsageWindowMetrics(window)}
                tokens={tokens}
              />
            ))
          : null}
      </View>
    );
  }
  const count = card.accounts.length;
  const singleAccount = count === 1 ? card.accounts[0] : undefined;
  const singleTarget = card.singleAccountDetailTarget ?? singleAccount?.detailTarget;
  const headingTitle = usageCardTitle(card, gt);
  const kindLabel = count > 1 ? gt("{count} accounts", { count }) : singleAccount?.plan;
  const windowMetrics = card.windows.map((window) => ({
    window,
    title: usageWindowTitle(window, gt),
    metrics: computeUsageWindowMetrics(window),
  }));
  const lowWindow = windowMetrics.find(({ metrics }) => usageQuotaTone(metrics) === "critical");
  const overPaceWindow = windowMetrics.find(({ metrics }) => metrics.overPace);
  const hasError = Boolean(card.authIssue || singleAccount?.isErrorStatus);
  const tone = hasError || lowWindow ? "critical" : overPaceWindow ? "warning" : "neutral";
  const stateLabel = hasError
    ? card.authIssue
      ? gt("Needs attention")
      : singleAccount?.statusLabel
    : lowWindow
      ? gt("Almost out")
      : overPaceWindow
        ? gt("{window} quota going fast", {
            window: /^(session|5h)(:|$)/i.test(overPaceWindow.window.key)
              ? gt("5h")
              : overPaceWindow.title,
          })
        : (singleAccount?.statusLabel ?? card.badges.find(({ tone }) => tone !== "muted")?.text);
  const accountNames = usageAccountNames(card.accounts);
  const largePool = count > 6;
  const grid = count > 2 && !expanded;
  const visibleAccounts = largePool && !expanded ? card.accounts.slice(0, 5) : card.accounts;
  const toggleAccounts = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setExpanded((current) => !current);
  };
  const renderAccount = (account: UnifiedQuotaAccountItem, index: number) => {
    const row = (
      <QuotaAccountRow
        key={account.key}
        account={account}
        name={accountNames[index] ?? account.name}
        grid={grid}
        tokens={tokens}
        openDetail={openDetail}
      />
    );
    if (grid || account.detailTarget || account.windows.length === 0) return row;
    return (
      <View
        key={account.key}
        className="gap-1.5 border-border-subtle py-2.5"
        style={{ borderTopWidth: StyleSheet.hairlineWidth }}
      >
        <View className="flex-row flex-wrap justify-between gap-x-2">
          <Text className="shrink text-sm font-t3-medium text-foreground">
            {accountNames[index] ?? account.name}
          </Text>
          <Text
            className="shrink text-xs"
            style={{ color: account.isErrorStatus ? tokens.bad : tokens.t3 }}
          >
            {account.statusLabel}
          </Text>
        </View>
        {account.windows.map((window) => (
          <QuotaWindowBar
            key={window.key}
            window={window}
            title={usageWindowTitle(window, gt)}
            metrics={computeUsageWindowMetrics(window)}
            tokens={tokens}
          />
        ))}
      </View>
    );
  };
  const rows = count > 1 ? visibleAccounts.map(renderAccount) : [];
  const showToggle = count > 2;
  const toggleLabel = expanded
    ? largePool
      ? gt("Show fewer accounts")
      : gt("Show account grid")
    : largePool
      ? gt("All {count} accounts", { count })
      : gt("Account details");
  const toggle = (cell: boolean) => (
    <Pressable
      key="toggle"
      testID={cell ? "usage-account-grid-cell" : undefined}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={toggleAccounts}
      style={({ pressed }) => [
        styles.accountRow,
        cell
          ? [styles.gridCell, { backgroundColor: tokens.accentSoft }]
          : { borderTopColor: tokens.line, borderTopWidth: StyleSheet.hairlineWidth },
        { justifyContent: "center", opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Text
        style={{
          flexShrink: 1,
          textAlign: "center",
          fontSize: 13,
          fontWeight: "500",
          color: tokens.accentText,
        }}
      >
        {toggleLabel}
      </Text>
      {!expanded ? <QuotaChevron color={tokens.accentText} /> : null}
    </Pressable>
  );
  const toggleInGrid = grid && rows.length % 2 === 1;
  const gridCells = toggleInGrid ? [...rows, toggle(true)] : rows;

  return (
    <View
      testID={`usage-v3-card-${card.id}`}
      style={[styles.card, { backgroundColor: tokens.surfaceCard }]}
    >
      <View style={styles.line}>
        <View style={[styles.inline, { flex: 1, flexWrap: "wrap" }]}>
          <ProviderIcon provider={card.driver} size={18} />
          <Text style={{ flexShrink: 1, fontSize: 16, fontWeight: "600", color: tokens.t1 }}>
            {headingTitle}
          </Text>
          {kindLabel ? (
            <Text style={{ flexShrink: 1, fontSize: 12, color: tokens.t3 }}>{kindLabel}</Text>
          ) : null}
          {card.environmentLabel ? (
            <Text style={{ flexShrink: 1, fontSize: 12, color: tokens.t3 }}>
              {card.environmentLabel}
            </Text>
          ) : null}
        </View>
        {stateLabel ? (
          <View
            style={{
              maxWidth: "45%",
            }}
          >
            <Text
              style={{
                textAlign: "right",
                fontSize: 13,
                fontWeight: "500",
                color: usageToneColor(tone, tokens, tokens.t2),
              }}
            >
              {stateLabel}
            </Text>
          </View>
        ) : null}
      </View>

      {card.authIssue ? (
        <Text style={{ fontSize: 13, color: tokens.t2 }}>{card.authIssue}</Text>
      ) : null}
      {windowMetrics.map(({ window, title, metrics }) => (
        <QuotaWindowBar
          key={window.key}
          window={window}
          title={title}
          metrics={metrics}
          tokens={tokens}
        />
      ))}

      {grid ? (
        <View style={{ gap: 6 }}>
          {gridCells.map((cell, index) =>
            index % 2 === 0 ? (
              <View
                key={cell.key}
                testID="usage-account-grid-row"
                style={[styles.inline, { flexWrap: "wrap" }]}
              >
                {cell}
                {gridCells[index + 1]}
              </View>
            ) : null,
          )}
        </View>
      ) : count > 1 ? (
        <View>{rows}</View>
      ) : singleAccount ? (
        <QuotaAccountRow
          account={{ ...singleAccount, detailTarget: singleTarget }}
          name={singleAccount.name}
          grid={false}
          tokens={tokens}
          openDetail={openDetail}
        />
      ) : null}
      {showToggle && !toggleInGrid ? toggle(false) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingVertical: 6,
  },
  gridCell: {
    flexGrow: 1,
    flexBasis: 112,
    alignSelf: "stretch",
    minWidth: 0,
    paddingHorizontal: 8,
    borderRadius: 9,
  },
});
