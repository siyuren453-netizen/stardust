import { useGT, useLocale } from "gt-react-native";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import {
  accountTitle,
  guardText,
  guardBrands,
  guardGroups,
  guardSummary,
  type GuardAccount,
  type GuardOverview,
} from "@t3tools/shared/custom/guard";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { useNowMinuteMs } from "../lib/clock";
import {
  accountSummary,
  compareAccounts,
  describeAccount,
  majorityPlan,
  type Account,
  type WindowReading,
} from "./guardAccountStatus";
import { Card } from "./GuardLayout";
import { GuardAccountIcon } from "./GuardAccountIcon";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { useTabScreenActive } from "../lib/useTabScreenActive";

const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const time = (value?: string) => (value ? Date.parse(value) : NaN);

function useQuotaTime(accounts: GuardAccount[]) {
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
    total += weight;
    remaining += reading.left * weight;
    if (reading.at < reset) reset = reading.at;
  }
  if (pendingReset) return { left: quotaPending(true, gt) };
  if (!reported) return undefined;
  if (reported !== accounts.length) return { left: text("Incomplete data"), reset: "" };
  return { left: remaining / total, reset: resetAt(reset, now, reported > 1, text) };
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
    <Text style={{ fontSize: 13, color: t.t2 }}>
      {label} · {countdown(reading.at - now, text)}
    </Text>
  );
}

function Meter({ title, value, compact }: { title: string; value: MeterValue; compact: boolean }) {
  const gt = useGT();
  const t = useGlimmerDepthTokens();
  const { left, reset } = value;
  const amount = typeof left === "number" ? left : null;
  const color = amount === null ? t.statusWarnColor : amount === 0 ? t.statusErrorColor : t.t1;
  const label =
    amount === null
      ? left
      : amount === 0
        ? gt("Used up")
        : gt("{percent}% left", { percent: amount < 1 ? "<1" : Math.round(amount) });
  const height = compact ? 3 : 5;
  const lineHeight = compact ? 17 : 21;
  return (
    <View style={compact ? { ...row, flex: 1 } : { flex: 1, gap: 4 }}>
      <View
        style={{
          ...row,
          gap: 4,
          justifyContent: "space-between",
          ...(compact && { flexShrink: 1, minWidth: 92 }),
        }}
      >
        <Text numberOfLines={1} style={{ color: t.t2, fontSize: compact ? 12 : 13, lineHeight }}>
          {title}
        </Text>
        {value.exhaustedInTitle ? null : (
          <Text
            className="tabular-nums"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            style={{
              flexShrink: 1,
              lineHeight,
              fontSize: compact ? 12 : amount === null ? 13 : 16,
              fontWeight: amount === null ? "500" : "600",
              color,
            }}
          >
            {label}
          </Text>
        )}
      </View>
      <View
        style={{
          height,
          borderRadius: 3,
          backgroundColor: t.trackBg,
          ...(compact && { flex: 1, minWidth: 20 }),
        }}
      >
        {amount !== null && amount > 0 ? (
          <View
            style={{
              height,
              width: `${amount}%`,
              borderRadius: 3,
              backgroundColor: amount <= 10 ? t.warn : t.ok,
            }}
          />
        ) : null}
      </View>
      {reset ? <Text style={{ fontSize: 12, color: t.t2 }}>{reset}</Text> : null}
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
      <Text numberOfLines={1} style={{ fontSize: 13, color: t.t2 }}>
        {empty}
      </Text>
    ) : null;
  }
  return (
    <View style={{ ...row, columnGap: 14, alignItems: "flex-start" }}>
      {five ? <Meter compact={compact} title={gt("5h")} value={five} /> : null}
      {week ? (
        <Meter
          compact={compact}
          title={gt("7d", { $context: "seven-day quota window" })}
          value={week}
        />
      ) : null}
    </View>
  );
}

type Props = {
  data: GuardOverview;
  stale: boolean;
  refreshing: boolean;
  busy: boolean;
  onRefresh: () => void;
  expandedAccount: string | null;
  onToggleAccount: (id: string) => void;
  onGuards: () => void;
  renderDetails: (
    account: GuardAccount,
    visible: { title: string; plan: boolean; status?: string },
  ) => ReactNode;
  updatedAt?: number | undefined;
};

function ProviderCard({
  provider,
  accounts,
  now,
  data,
  expandedAccount,
  onToggleAccount,
  renderDetails,
  matches,
}: Pick<Props, "data" | "expandedAccount" | "onToggleAccount" | "renderDetails"> & {
  provider: GuardAccount["provider"];
  accounts: Account[];
  matches: Account[];
  now: number;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const gt = useGT();
  const [showAccounts, setShowAccounts] = useState(true);
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const commonPlan = majorityPlan(accounts);
  const current = accounts.filter((a) => !a.expired);
  const plans = [...new Set(current.map((a) => a.plan))];
  // A mix of unweighted tiers has no known capacity ratio. Label the mean explicitly.
  const average =
    current.length > 1 && (plans.length !== 1 || !plans[0]) && current.some((a) => !a.capacity);
  const planLabel = single ? single.plan : average ? text("Account average") : plans.join(" / ");
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.hairlineStrong };
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showAccounts }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => setShowAccounts((expanded) => !expanded)}
      >
        <View style={{ ...row, minHeight: 46, gap: 8, paddingVertical: 5 }}>
          <GuardAccountIcon provider={provider} size={22} />
          <View
            style={{
              ...row,
              flex: 1,
              flexWrap: "wrap",
              rowGap: 1,
              justifyContent: "space-between",
            }}
          >
            <Text style={{ color: t.t1, fontSize: 17, fontWeight: "600" }}>
              {guardBrands[provider]}
            </Text>
            {planLabel ? (
              <Text style={{ flexShrink: 1, fontSize: 13, color: t.t2 }}>{planLabel}</Text>
            ) : null}
          </View>
          <SymbolView
            name={showAccounts ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <View style={{ paddingBottom: 12, gap: 9 }}>
          <Text style={{ color: t.t1, fontSize: 13, fontWeight: "500" }}>
            {accountSummary(accounts, gt)}
          </Text>
          <Windows
            five={summarize(current, "five", average, now, text, gt)}
            week={summarize(current, "week", average, now, text, gt)}
            empty={current.length ? text("No quota information") : undefined}
          />
        </View>
      </Pressable>
      {showAccounts
        ? matches.map(({ a, five, week, group, label, expired, plan }) => {
            const open = expandedAccount === a.id;
            const showPlan = !!plan && plan.toLowerCase() !== commonPlan;
            const showStatus = !!label && (open || group !== "available");
            const title = data.notes[a.id]?.trim() || accountTitle(a);
            const warning = group === "busy" || group === "pending";
            const dot = group === "available" ? t.ok : warning ? t.warn : t.bad;
            const color =
              group === "available"
                ? t.t2
                : group === "pending"
                  ? t.statusWarnColor
                  : group === "busy"
                    ? t.warn
                    : t.statusErrorColor;
            return (
              <View key={a.id} style={divider}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => onToggleAccount(a.id)}
                  style={({ pressed }) => ({
                    paddingVertical: 7,
                    minHeight: 54,
                    gap: 4,
                    justifyContent: "center",
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <View style={row}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
                    <Text
                      numberOfLines={open ? undefined : 1}
                      ellipsizeMode="middle"
                      style={{
                        flex: 1,
                        color: t.t1,
                        fontSize: 14,
                        lineHeight: 19,
                        fontWeight: "500",
                      }}
                    >
                      {title}
                    </Text>
                    {showPlan ? (
                      <Text
                        numberOfLines={open ? undefined : 1}
                        style={{ color: t.t2, fontSize: 12, maxWidth: "24%" }}
                      >
                        {plan}
                      </Text>
                    ) : null}
                    {showStatus ? (
                      <Text
                        numberOfLines={open ? undefined : 1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.85}
                        style={{ color, fontSize: 12, fontWeight: "600", maxWidth: "42%" }}
                      >
                        {label}
                      </Text>
                    ) : null}
                  </View>
                  {!single && !expired ? (
                    <Windows
                      compact
                      five={balance(five, gt, group === "five")}
                      week={balance(week, gt, group === "week")}
                      empty={text("No quota information")}
                    />
                  ) : null}
                  {open && !expired ? (
                    <View style={{ ...row, flexWrap: "wrap", columnGap: 14 }}>
                      <Reset label={gt("5h")} reading={five} now={now} />
                      <Reset
                        label={gt("7d", { $context: "seven-day quota window" })}
                        reading={week}
                        now={now}
                      />
                    </View>
                  ) : null}
                </Pressable>
                {open
                  ? renderDetails(a, {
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

export function GuardQuotaOverview({
  data,
  stale,
  refreshing,
  busy,
  onRefresh,
  expandedAccount,
  onToggleAccount,
  onGuards,
  renderDetails,
  updatedAt,
}: Props) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const gt = useGT();
  const now = useQuotaTime(data.accounts);
  const summary = guardSummary(data, stale);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matchingAccounts = query
    ? data.accounts.filter((a) =>
        [a.name, data.notes[a.id], guardBrands[a.provider], a.plan].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : data.accounts;
  return (
    <>
      <View style={{ paddingHorizontal: 3 }}>
        <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap", rowGap: 0 }}>
          <Text accessibilityRole="header" style={{ color: t.t1, fontSize: 19, fontWeight: "600" }}>
            {text("Remaining quota")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={text("Refresh quotas")}
            accessibilityState={{ busy: refreshing, disabled: busy || refreshing }}
            disabled={busy || refreshing}
            style={({ pressed }) => ({
              ...row,
              gap: 4,
              minHeight: 44,
              minWidth: 44,
              opacity: pressed || busy || refreshing ? 0.55 : 1,
            })}
            onPress={onRefresh}
          >
            <SymbolView name="arrow.clockwise" tintColor={t.accentText} size={15} />
            <Text style={{ color: t.accentText, fontSize: 14, fontWeight: "600" }}>
              {refreshing ? text("Refreshing…") : text("Refresh")}
            </Text>
          </Pressable>
        </View>
        <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap", rowGap: 0 }}>
          <Pressable
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={onGuards}
            style={{ ...row, flexShrink: 1, minHeight: 36 }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: summary.ok && data.guards.length ? t.ok : t.warn,
              }}
            />
            <Text
              style={{ flexShrink: 1, color: summary.ok ? t.t2 : t.statusWarnColor, fontSize: 13 }}
            >
              {stale || data.guards.length ? summary.text : text("No guards")}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={t.accentText} />
          </Pressable>
          {updatedAt ? (
            <Text style={{ fontSize: 13, color: t.t2 }}>
              {text("Synced {time}", { time: new Date(updatedAt).toTimeString().slice(0, 5) })}
            </Text>
          ) : null}
        </View>
      </View>
      {data.accounts.length > 6 || search ? (
        <View
          style={{
            ...row,
            backgroundColor: t.surfaceCardSolid,
            borderRadius: 12,
            paddingHorizontal: 12,
            minHeight: 44,
          }}
        >
          <SymbolView name="magnifyingglass" size={16} tintColor={t.t2} />
          <AppTextInput
            className="min-h-11 rounded-none border-0 bg-transparent px-0 py-0"
            accessibilityLabel={text("Find an account")}
            placeholder={text("Find an account")}
            style={{ flex: 1, minHeight: 44, color: t.t1, fontSize: 15 }}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="search"
            value={search}
            onChangeText={setSearch}
          />
          {search ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={text("Clear search")}
              hitSlop={8}
              onPress={() => setSearch("")}
              style={{
                minHeight: 44,
                minWidth: 32,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="xmark.circle.fill" size={18} tintColor={t.t2} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {query && !matchingAccounts.length ? (
        <Text style={{ fontSize: 15, color: t.t2, textAlign: "center", paddingVertical: 24 }}>
          {text("No matching accounts")}
        </Text>
      ) : null}
      {guardGroups.map((provider) => {
        const accounts = data.accounts
          .filter((a) => a.provider === provider)
          .map((a) => describeAccount(a, now, gt))
          .sort(compareAccounts);
        const matches = query ? accounts.filter(({ a }) => matchingAccounts.includes(a)) : accounts;
        return matches.length ? (
          <ProviderCard
            key={provider + (query ? "-search" : "")}
            matches={matches}
            provider={provider}
            accounts={accounts}
            now={now}
            data={data}
            expandedAccount={expandedAccount}
            onToggleAccount={onToggleAccount}
            renderDetails={renderDetails}
          />
        ) : null;
      })}
      {!data.accounts.length ? <Text style={{ color: t.t2 }}>{text("No accounts")}</Text> : null}
    </>
  );
}
