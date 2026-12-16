import { deadlineStore } from "@t3tools/client-runtime/clock";
import {
  accountTitle,
  guardBrands,
  guardText,
  type GuardAccount,
} from "@t3tools/shared/custom/guard";
import { useGT, useLocale } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useNowMinuteMs } from "../lib/clock";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { GuardAccountIcon } from "./GuardAccountIcon";
import {
  accountSummary,
  compareAccounts,
  describeAccount,
  majorityPlan,
  maskAccountEmail,
  type Account,
  type WindowReading,
} from "./guardAccountStatus";
import { Card } from "./GuardLayout";

const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const time = (value?: string) => (value ? Date.parse(value) : NaN);

export function useGuardQuotaTime(accounts: readonly GuardAccount[]) {
  const active = useTabScreenActive();
  const minute = useNowMinuteMs(active);
  // Only resets before the next minute tick need their own wake-up, including hidden accounts.
  const clock = useMemo(() => {
    const dates = new Set(
      accounts.flatMap((a) => [time(a.five?.resetsAt), time(a.week?.resetsAt), time(a.until)]),
    );
    const deadlines = [...dates]
      .filter((at) => at > minute && at < minute + 60000)
      .map((at) => ({ at, store: deadlineStore(at) }));
    return {
      subscribe(listener: () => void) {
        const stops = active ? deadlines.map(({ store }) => store.subscribe(listener)) : [];
        return () => stops.forEach((stop) => stop());
      },
      getSnapshot: () =>
        deadlines.reduce(
          (now, { at, store }) => (store.getSnapshot() ? Math.max(now, at) : now),
          minute,
        ),
    };
  }, [accounts, active, minute]);
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
}

function countdown(ms: number, text: Copy) {
  const minutes = Math.ceil(ms / 60000);
  const days = Math.floor(minutes / 1440),
    hours = Math.floor((minutes % 1440) / 60),
    mins = minutes % 60;
  const duration = [
    days ? text("{days}d", { days }) : "",
    hours ? text("{hours}h", { hours }) : "",
    !days && mins ? text("{mins}m", { mins }) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return text("Resets in {duration}", { duration });
}
type Copy = ReturnType<typeof guardText>;
type MeterValue = { left: number | string; reset?: string; exhaustedInTitle?: boolean };
type Translate = ReturnType<typeof useGT>;

function quotaPending(reset: boolean, gt: Translate) {
  return reset ? gt("Reset, no data") : gt("Awaiting data");
}

function resetAt(at: number, now: number, first: boolean, text: Copy) {
  if (!Number.isFinite(at)) return text("Reset unknown");
  const date = new Date(at);
  const day =
    date.toDateString() === new Date(now).toDateString()
      ? ""
      : `${date.getMonth() + 1}/${date.getDate()} `;
  const time = day + date.toTimeString().slice(0, 5);
  return text(first ? "First reset {time}" : "Resets {time}", { time });
}

function summarize(
  accounts: Account[],
  key: "five" | "week",
  average: boolean,
  now: number,
  text: Copy,
  gt: Translate,
  exhaustedResetsOnly: boolean,
): MeterValue | undefined {
  let total = 0,
    remaining = 0,
    reset = Infinity,
    reported = 0;
  let pendingReset = false;
  for (const account of accounts) {
    const reading = account[key];
    if (!reading) continue;
    if (reading.left == null) {
      if (!reading.reset) return { left: quotaPending(false, gt) };
      pendingReset = true;
      continue;
    }
    reported++;
    const weight = average ? 1 : (account.capacity ?? 1);
    const week = key === "five" ? account.week : undefined;
    // A used-up week that outlasts this 5h window leaves the 5h quota unusable until the week resets.
    const blockedUntil = week?.left === 0 && !(week.at < reading.at) ? week.at : null;
    total += weight;
    remaining += (blockedUntil === null ? reading.left : 0) * weight;
    const at = blockedUntil ?? reading.at;
    if (at < reset) reset = at;
  }
  if (pendingReset) return { left: quotaPending(true, gt) };
  if (!reported) return undefined;
  if (reported !== accounts.length) return { left: text("Incomplete data"), reset: "" };
  const left = remaining / total;
  return {
    left,
    ...(!exhaustedResetsOnly || left === 0
      ? { reset: resetAt(reset, now, reported > 1, text) }
      : {}),
  };
}

function balance(reading: WindowReading | undefined, gt: Translate, exhaustedInTitle: boolean) {
  return reading
    ? { left: reading.left ?? quotaPending(reading.reset, gt), exhaustedInTitle }
    : undefined;
}

function Reset({
  label,
  reading,
  now,
}: {
  label: string;
  reading: WindowReading | undefined;
  now: number;
}) {
  const t = useGlimmerDepthTokens();
  const text = guardText(useLocale());
  if (!reading || reading.left === null || !(reading.at > now)) return null;
  return (
    <Text className="text-xs" style={{ color: t.t2 }}>
      {label} · {countdown(reading.at - now, text)}
    </Text>
  );
}

function Meter({ title, value, compact }: { title: string; value: MeterValue; compact: boolean }) {
  const gt = useGT();
  const t = useGlimmerDepthTokens();
  const { left, reset } = value;
  const amount = typeof left === "number" ? left : null;
  const color = amount === null ? t.warn : amount === 0 ? t.bad : t.t1;
  const label =
    amount === null
      ? left
      : amount === 0
        ? gt("Used up")
        : gt("{percent}% left", { percent: amount < 1 ? "<1" : Math.round(amount) });
  return (
    <View className="min-w-0 flex-1 gap-1">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-1">
        <Text className="text-xs text-foreground-muted">{title}</Text>
        {value.exhaustedInTitle ? null : (
          <Text
            className={
              compact
                ? "text-xs font-t3-medium tabular-nums"
                : "text-base font-t3-medium tabular-nums"
            }
            style={{ color }}
          >
            {label}
          </Text>
        )}
      </View>
      <View className="h-1 overflow-hidden rounded-full" style={{ backgroundColor: t.trackBg }}>
        {amount !== null && amount > 0 ? (
          <View
            className="h-full rounded-full"
            style={{ width: `${amount}%`, backgroundColor: t.accent }}
          />
        ) : null}
      </View>
      {reset ? <Text className="text-xs text-foreground-muted">{reset}</Text> : null}
    </View>
  );
}

function Windows({
  five,
  week,
  empty,
  compact = false,
}: {
  compact?: boolean;
  five: MeterValue | undefined;
  week: MeterValue | undefined;
  empty?: string | undefined;
}) {
  const gt = useGT();
  const t = useGlimmerDepthTokens();
  if (!five && !week) {
    return empty ? (
      <Text className="text-xs" style={{ color: t.t2 }}>
        {empty}
      </Text>
    ) : null;
  }
  return (
    <View style={{ ...row, columnGap: 16, alignItems: "flex-start" }}>
      {five ? <Meter compact={compact} title={gt("5h")} value={five} /> : null}
      {week ? <Meter compact={compact} title={gt("This week")} value={week} /> : null}
    </View>
  );
}

export function GuardQuotaCard({
  provider,
  accounts,
  now,
  notes,
  expandedAccount,
  onToggleAccount,
  renderDetails,
  matches = accounts,
  exhaustedResetsOnly = false,
}: {
  provider: GuardAccount["provider"];
  accounts: readonly GuardAccount[];
  matches?: readonly GuardAccount[];
  now: number;
  notes?: Readonly<Record<string, string>>;
  expandedAccount: string | null;
  onToggleAccount: (id: string) => void;
  renderDetails?: (
    account: GuardAccount,
    visible: { title: string; plan: boolean; status?: string },
  ) => ReactNode;
  exhaustedResetsOnly?: boolean;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const gt = useGT();
  const [showAccounts, setShowAccounts] = useState(true);
  const sorted = accounts.map((a) => describeAccount(a, now, gt)).sort(compareAccounts);
  const visible = matches === accounts ? sorted : sorted.filter(({ a }) => matches.includes(a));
  const single = sorted.length === 1 ? sorted[0] : undefined;
  const commonPlan = majorityPlan(sorted);
  const current = sorted.filter((a) => !a.expired);
  const plans = [...new Set(current.map((a) => a.plan))];
  const average =
    current.length > 1 && (plans.length !== 1 || !plans[0]) && current.some((a) => !a.capacity);
  const planLabel = single ? single.plan : average ? null : plans.join(" / ");
  const divider = { borderTopWidth: 0.5, borderTopColor: t.line };
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showAccounts }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => setShowAccounts((expanded) => !expanded)}
      >
        <View style={{ ...row, minHeight: 48, gap: 8, paddingVertical: 8 }}>
          <GuardAccountIcon provider={provider} size={22} />
          <View
            style={{
              ...row,
              flex: 1,
              flexWrap: "wrap",
              rowGap: 4,
              justifyContent: "space-between",
            }}
          >
            <Text className="text-base font-t3-medium">{guardBrands[provider]}</Text>
            {planLabel ? (
              <Text className="shrink text-xs text-foreground-muted">{planLabel}</Text>
            ) : null}
          </View>
          <SymbolView
            name={showAccounts ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <View style={{ paddingBottom: 12, gap: 8 }}>
          <Text className="text-sm text-foreground-muted">{accountSummary(sorted, gt)}</Text>
          <Windows
            five={summarize(current, "five", average, now, text, gt, exhaustedResetsOnly)}
            week={summarize(current, "week", average, now, text, gt, exhaustedResetsOnly)}
            empty={current.length ? text("No quota information") : undefined}
          />
        </View>
      </Pressable>
      {showAccounts
        ? visible.map(({ a, five, week, group, label, expired, plan }) => {
            const open = expandedAccount === a.id;
            const showPlan = !!plan && plan.toLowerCase() !== commonPlan;
            const showStatus = !!label && (open || group !== "available");
            const fullTitle = accountTitle(a);
            const note = notes?.[a.id]?.trim();
            const title = note || (open ? fullTitle : maskAccountEmail(fullTitle));
            const allResets = open || !exhaustedResetsOnly;
            const fiveReset = allResets || five?.left === 0 ? five : undefined;
            const weekReset = allResets || week?.left === 0 ? week : undefined;
            const showResets = exhaustedResetsOnly
              ? [fiveReset, weekReset].some((r) => r && r.left !== null && r.at > now)
              : open;
            const warning = group === "busy" || group === "pending" || a.state === "守卫未就绪";
            const color = group === "available" ? t.t2 : warning ? t.warn : t.bad;
            return (
              <View key={a.id} style={divider}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => onToggleAccount(a.id)}
                  style={({ pressed }) => ({
                    paddingVertical: 12,
                    minHeight: 60,
                    gap: 4,
                    justifyContent: "center",
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                    <Text
                      numberOfLines={open ? undefined : 1}
                      ellipsizeMode="middle"
                      className="grow shrink basis-36 text-base font-t3-medium"
                    >
                      {title}
                    </Text>
                    {showPlan ? (
                      <Text className="text-xs text-foreground-muted">{plan}</Text>
                    ) : null}
                    {showStatus ? (
                      <Text className="shrink text-xs font-t3-medium" style={{ color }}>
                        {label}
                      </Text>
                    ) : null}
                    <SymbolView
                      name={open ? "chevron.down" : "chevron.right"}
                      size={13}
                      tintColor={t.t2}
                    />
                  </View>
                  {open && note && !renderDetails && note !== fullTitle ? (
                    <Text selectable className="text-sm text-foreground-muted">
                      {fullTitle}
                    </Text>
                  ) : null}
                  {!single && !expired ? (
                    <Windows
                      compact
                      five={balance(five, gt, group === "five")}
                      week={balance(week, gt, group === "week")}
                      empty={text("No quota information")}
                    />
                  ) : null}
                  {showResets && !expired ? (
                    <View style={{ ...row, flexWrap: "wrap", columnGap: 16 }}>
                      <Reset label={gt("5h")} reading={fiveReset} now={now} />
                      <Reset label={gt("This week")} reading={weekReset} now={now} />
                    </View>
                  ) : null}
                </Pressable>
                {open
                  ? renderDetails?.(a, {
                      title,
                      plan: showPlan || plan === planLabel,
                      status: a.state,
                    })
                  : null}
              </View>
            );
          })
        : null}
    </Card>
  );
}
