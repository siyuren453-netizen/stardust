import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, use } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { maskAccountEmail } from "../../custom/guardAccountStatus";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  type UnifiedQuotaAccountItem,
  type UnifiedQuotaCardModel,
  type UnifiedQuotaDetailTarget,
  type UnifiedQuotaWindowItem,
} from "../../custom/codexQuotaPool";

import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";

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

export function usageWindowTitle(
  window: UnifiedQuotaWindowItem,
  gt: ReturnType<typeof useGT>,
): string {
  const label = window.label.trim().replace(/^Gemini\s*·\s*/i, "");
  if (/^(5h|5[- ]hours?|5\s*小时|session)$/i.test(label)) return gt("5 hours");
  if (/^(weekly|7d|每周|本周)$/i.test(label)) return gt("This week");
  return label;
}

export function primaryUsageWindow(windows: readonly UnifiedQuotaWindowItem[]) {
  return windows.find(({ key }) => /^(session|5h)(:|$)/i.test(key)) ?? windows[0];
}

export function isWeeklyUsageWindow(window: UnifiedQuotaWindowItem) {
  return /^(weekly|7d)(:|$)/i.test(window.key);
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
  if (hasError || (metrics.remainingPercent !== null && metrics.remainingPercent <= 5))
    return "critical";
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

function WindowColumns({ windows }: { windows: readonly UnifiedQuotaWindowItem[] }) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  if (!windows.length) return null;
  return (
    <View className="gap-3">
      {windows.map((window) => {
        const { remainingPercent, overPace } = computeUsageWindowMetrics(window);
        const reset = formatDetailedResetCopy(window.resetsInMs, gt);
        const title = usageWindowTitle(window, gt);
        const exhausted = remainingPercent === 0;
        const warningColor = exhausted ? tokens.bad : overPace ? tokens.warn : null;
        return (
          <View key={window.key} className="gap-1.5">
            <View className="flex-row items-center gap-2">
              <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2">
                <Text className="text-[13.5px] font-t3-medium" style={{ color: tokens.t1 }}>
                  {window.balanceLabel ? title : gt("{window} left", { window: title })}
                </Text>
                {reset ? (
                  <Text
                    className="text-xs"
                    style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}
                  >
                    {reset}
                  </Text>
                ) : null}
              </View>
              <Text
                className="text-[17px] font-t3-semibold"
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { color: warningColor ?? tokens.numColor, letterSpacing: -0.3 },
                ]}
              >
                {window.balanceLabel ?? (remainingPercent === null ? "–" : `${remainingPercent}%`)}
              </Text>
            </View>
            <View
              className="overflow-hidden rounded-full"
              style={{ height: 4, backgroundColor: tokens.trackBg }}
            >
              {remainingPercent !== null && remainingPercent > 0 ? (
                <View
                  className="h-full rounded-full"
                  style={{
                    width: `${remainingPercent}%`,
                    backgroundColor: warningColor ?? tokens.quotaFill,
                  }}
                />
              ) : null}
            </View>
            {window.description ? (
              <Text className="text-xs" style={{ color: tokens.t3 }}>
                {window.description}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function accountName(account: UnifiedQuotaAccountItem) {
  const email = account.identityLabel;
  return maskAccountEmail(
    email?.includes("@") && email.split("@")[0] === account.name ? email : account.name,
  );
}

export function UsageV3LimitsCard(props: {
  readonly card: UnifiedQuotaCardModel;
  readonly environmentIds: ReadonlyArray<EnvironmentId> | null;
  readonly onOpenDetail: (target: UnifiedQuotaDetailTarget) => void;
  readonly alerts?: readonly string[];
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const { expanded } = props;
  const openDetail = useOpenUsageAccount(props.environmentIds, props.onOpenDetail);
  const { card } = props;
  const { workBuddy, magpie, accounts } = card;
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const target = card.singleAccountDetailTarget ?? single?.detailTarget;
  const product = card.driver ? resolveAgentProductName({ provider: card.driver }) : card.title;
  const title =
    card.magpie ||
    (card.driver === "codex" && (card.accounts.length > 1 || card.id.startsWith("codex-pool:")))
      ? gt("Codex account pool")
      : product;
  const available = magpie?.available ?? accounts.filter((account) => account.usable).length;
  const total = magpie?.total ?? accounts.length;
  const subtitle = workBuddy
    ? workBuddy.accountCount !== null
      ? gt("{count} accounts", { count: workBuddy.accountCount })
      : null
    : magpie || total > 1
      ? gt("{total} accounts, {available} available", { total, available })
      : single
        ? [accountName(single), single.plan]
            .filter((item) => item && item !== title && item !== product)
            .join(" · ")
        : null;
  const pending = workBuddy?.pendingCount ?? magpie?.pending ?? 0;
  const alerts = [
    ...(props.alerts ?? []),
    pending ? gt("Pending: {count}", { count: pending }) : null,
    card.authIssue ?? (single?.isErrorStatus ? single.statusLabel : null),
  ].filter(Boolean);
  const canExpand = !!workBuddy || accounts.length > 1;
  return (
    <View testID={`usage-v3-card-${card.id}`} className="px-4">
      <Pressable
        accessibilityRole={target || canExpand ? "button" : "text"}
        accessibilityState={canExpand ? { expanded } : undefined}
        disabled={!target && !canExpand}
        onPress={() => (target ? openDetail(target) : props.onToggle())}
        className="gap-2.5 py-3 active:opacity-70"
      >
        <View className="min-h-10 flex-row items-center gap-2.5">
          {workBuddy ? (
            <SymbolView name="bolt.circle" size={28} tintColor={tokens.t1} />
          ) : (
            <ProviderIcon provider={card.driver} size={28} />
          )}
          <View className="min-w-0 flex-1">
            <Text className="text-lg font-t3-medium">{title}</Text>
            {subtitle ? <Text className="text-sm text-foreground-muted">{subtitle}</Text> : null}
            {!workBuddy && !card.windows.length && !alerts.length && !canExpand ? (
              <Text className="text-sm text-foreground-muted">{gt("No limits available")}</Text>
            ) : null}
            {card.environmentLabel ? (
              <Text className="text-xs text-foreground-muted">{card.environmentLabel}</Text>
            ) : null}
          </View>
          {target || canExpand ? (
            <SymbolView
              name={expanded ? "chevron.down" : "chevron.right"}
              size={16}
              tintColorClassName="accent-chevron"
            />
          ) : null}
        </View>
        {workBuddy ? (
          <View className="gap-1">
            <Text className="text-sm font-t3-medium tabular-nums text-foreground-secondary">
              {gt("{amount} credits left", { amount: workBuddy.remaining })}
            </Text>
            <View className="flex-row flex-wrap gap-x-4">
              {workBuddy.balances.map(({ id, label, amount }) => (
                <Text key={id} className="text-sm tabular-nums text-foreground-muted">
                  {id === "credits"
                    ? gt("Monthly {amount}", { amount })
                    : id === "extra-credits"
                      ? gt("Extra {amount}", { amount })
                      : `${label} ${amount}`}
                </Text>
              ))}
            </View>
          </View>
        ) : null}
        {!workBuddy || expanded ? <WindowColumns windows={card.windows} /> : null}
        {alerts.length ? (
          <View className="gap-1">
            {alerts.map((alert) => (
              <Text key={alert} className="text-xs" style={{ color: tokens.warn }}>
                {alert}
              </Text>
            ))}
          </View>
        ) : null}
      </Pressable>
      {expanded &&
        accounts.map((account, index) => {
          const detail = account.detailTarget;
          const name = accountName(account);
          const duplicate = accounts.some(
            (other) => other !== account && accountName(other) === name,
          );
          const qualifier = account.environmentLabel || account.identityLabel;
          return (
            <Pressable
              key={account.key}
              disabled={!detail}
              accessibilityRole={detail ? "button" : "text"}
              className="min-h-[52px] justify-center gap-1.5 py-2.5"
              style={{
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: tokens.insetDividerColor,
              }}
              onPress={() => detail && openDetail(detail)}
            >
              <View className="flex-row items-center gap-2">
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: account.isErrorStatus
                      ? tokens.bad
                      : account.usable
                        ? tokens.ok
                        : tokens.t3,
                  }}
                />
                <View className="min-w-0 flex-1">
                  <Text className="text-[15px] font-t3-medium" style={{ color: tokens.t1 }}>
                    {name}
                  </Text>
                  {duplicate ? (
                    <Text className="text-xs" style={{ color: tokens.t3 }}>
                      {qualifier ? maskAccountEmail(qualifier) : index + 1}
                    </Text>
                  ) : null}
                  {account.isErrorStatus ? (
                    <Text className="text-xs" style={{ color: tokens.bad }}>
                      {account.statusLabel}
                    </Text>
                  ) : null}
                </View>
                {detail ? (
                  <SymbolView name="chevron.right" size={13} tintColor={tokens.t3} />
                ) : null}
              </View>
              <WindowColumns windows={account.windows} />
            </Pressable>
          );
        })}
    </View>
  );
}
