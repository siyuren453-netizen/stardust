import { useLocale } from "gt-react-native";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import {
  accountTitle,
  guardText,
  guardBrands,
  guardGroups,
  guardIssue,
  guardIssueNeedsAttention,
  guardRemaining,
  guardSummary,
  type GuardAccount,
  type GuardOverview,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useNowMinuteMs } from "../lib/clock";
import { CODEX_PLAN_WEIGHT } from "./codexPlanWeight";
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
type WindowReading = { left: number | null; at: number };
type MeterValue = { left: number | string; reset: string };

function readWindow(w: GuardWindow | undefined, now: number): WindowReading | undefined {
  if (!w) return undefined;
  const at = time(w.resetsAt);
  const valid = guardRemaining(w, at <= now) !== null && w.used != null && w.used >= 0;
  // Round once after weighting the windows, not once per account.
  return { left: valid && w.used != null ? Math.max(0, 100 - w.used) : null, at };
}

function describeAccount(a: GuardAccount, now: number, text: Copy) {
  const five = readWindow(a.five, now),
    week = readWindow(a.week, now);
  const expired = time(a.until) <= now || a.state === "已到期";
  const rawIssue = guardIssue(a);
  let issue = rawIssue;
  if (expired) issue = text("Expired");
  else if (issue === "5h 限流")
    issue = five?.left === null ? text("Refresh due") : text("5-hour quota exhausted");
  else if (issue === "周额度用完" && week?.left === null) issue = text("Refresh due");
  const plan = (a.plan ?? "")
    .trim()
    .replace(/^ChatGPT\s+/i, "")
    .replace(/\s+Subscription$/i, "");
  const capacity =
    a.provider === "codex" ? CODEX_PLAN_WEIGHT[`ChatGPT ${plan} Subscription`] : undefined;
  return { a, five, week, issue, rawIssue, expired, plan, capacity };
}

type Account = ReturnType<typeof describeAccount>;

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
): MeterValue | undefined {
  let total = 0,
    remaining = 0,
    reset = Infinity,
    reported = 0;
  for (const account of accounts) {
    const reading = account[key];
    if (!reading) continue;
    if (reading.left == null) return { left: text("Refresh due"), reset: "" };
    reported++;
    const weight = average ? 1 : (account.capacity ?? 1);
    total += weight;
    remaining += reading.left * weight;
    if (reading.at < reset) reset = reading.at;
  }
  if (!reported) return undefined;
  if (reported !== accounts.length) return { left: text("Incomplete data"), reset: "" };
  return { left: Math.round(remaining / total), reset: resetAt(reset, now, reported > 1, text) };
}

function detailValue(
  reading: WindowReading | undefined,
  expired: boolean,
  now: number,
  text: Copy,
): MeterValue | undefined {
  if (!reading || expired) return undefined;
  if (reading.left === null) return { left: text("Refresh due"), reset: "" };
  return {
    left: Math.round(reading.left),
    reset:
      reading.at > now ? countdown(reading.at - now, text) : resetAt(reading.at, now, false, text),
  };
}

function Meter({
  title,
  value,
  compact = false,
}: {
  title: string;
  value: MeterValue;
  compact?: boolean;
}) {
  const t = useGlimmerDepthTokens();
  const { left, reset } = value;
  const amount = typeof left === "number" ? left : null;
  const color = amount === null ? t.statusWarnColor : amount <= 10 ? t.paceOverText : t.t1;
  return (
    <View style={{ flexGrow: 1, flexBasis: 115, gap: 4 }}>
      <View
        style={{
          ...row,
          alignItems: "baseline",
          flexWrap: "wrap",
          rowGap: 0,
          justifyContent: "space-between",
        }}
      >
        <Text style={{ color: t.t2, fontSize: compact ? 12 : 13 }}>{title}</Text>
        <Text
          className="tabular-nums"
          style={{
            flexShrink: 1,
            fontSize: amount === null ? 13 : compact ? 18 : 22,
            fontWeight: amount === null ? "500" : "700",
            color,
          }}
        >
          {amount === null ? left : `${amount}%`}
        </Text>
      </View>
      {amount !== null ? (
        <View style={{ height: 5, borderRadius: 3, backgroundColor: t.trackBg }}>
          <View
            style={{
              height: 5,
              width: `${amount}%`,
              borderRadius: 3,
              backgroundColor: amount <= 10 ? t.bad : t.ok,
            }}
          />
        </View>
      ) : null}
      {reset ? <Text style={{ fontSize: 12, color: t.t2 }}>{reset}</Text> : null}
    </View>
  );
}

function Windows({
  five,
  week,
  compact = false,
  empty,
}: {
  five: MeterValue | undefined;
  week: MeterValue | undefined;
  compact?: boolean;
  empty?: string;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  if (!five && !week) {
    return empty ? <Text style={{ fontSize: 13, color: t.t2 }}>{empty}</Text> : null;
  }
  return (
    <View style={{ ...row, flexWrap: "wrap", columnGap: 14, alignItems: "flex-start" }}>
      {five ? <Meter compact={compact} title={text("5 hours")} value={five} /> : null}
      {week ? <Meter compact={compact} title={text("7 days")} value={week} /> : null}
    </View>
  );
}

type Props = {
  data: GuardOverview;
  stale: boolean;
  refreshing: boolean;
  busy: boolean;
  onRefresh: () => void;
  collapsedAccounts: ReadonlySet<string>;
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
  collapsedAccounts,
  onToggleAccount,
  renderDetails,
}: Pick<Props, "data" | "collapsedAccounts" | "onToggleAccount" | "renderDetails"> & {
  provider: GuardAccount["provider"];
  accounts: Account[];
  now: number;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const [showAccounts, setShowAccounts] = useState(true);
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const current = accounts.filter((a) => !a.expired);
  const plans = [...new Set(current.map((a) => a.plan))];
  // A mix of unweighted tiers has no known capacity ratio. Label the mean explicitly.
  const average =
    current.length > 1 && (plans.length !== 1 || !plans[0]) && current.some((a) => !a.capacity);
  const planLabel = single ? single.plan : average ? text("Account average") : plans.join(" / ");
  const count = single ? "" : text("{count} accounts", { count: accounts.length });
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
            {count || planLabel ? (
              <Text style={{ flexShrink: 1, fontSize: 13, color: t.t2 }}>
                {[count, planLabel].filter(Boolean).join(" · ")}
              </Text>
            ) : null}
          </View>
          <SymbolView
            name={showAccounts ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <View style={{ paddingBottom: 10 }}>
          <Windows
            five={summarize(current, "five", average, now, text)}
            week={summarize(current, "week", average, now, text)}
            empty={text(current.length ? "No quota information" : "Expired")}
          />
        </View>
      </Pressable>
      {showAccounts
        ? accounts.map(({ a, five, week, issue, rawIssue, expired, plan }) => {
            const open = !collapsedAccounts.has(a.id);
            const title = data.notes[a.id]?.trim() || accountTitle(a);
            const attention = guardIssueNeedsAttention(issue);
            const status = issue || a.state;
            return (
              <View key={a.id} style={divider}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => onToggleAccount(a.id)}
                  style={({ pressed }) => ({
                    paddingVertical: 9,
                    gap: 7,
                    minHeight: 44,
                    justifyContent: "center",
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <View style={{ ...row, gap: 8 }}>
                    <GuardAccountIcon provider={a.provider} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        numberOfLines={open ? undefined : 1}
                        ellipsizeMode="middle"
                        style={{ color: t.t1, fontSize: 15, fontWeight: "600" }}
                      >
                        {title}
                      </Text>
                      <View style={{ ...row, flexWrap: "wrap", rowGap: 1 }}>
                        {!single && plan ? (
                          <Text style={{ color: t.t2, fontSize: 12 }}>{plan}</Text>
                        ) : null}
                        {status ? (
                          <Text
                            style={{
                              flexShrink: 1,
                              fontSize: 12,
                              fontWeight: attention ? "600" : "400",
                              color: attention ? t.paceOverText : t.t2,
                            }}
                          >
                            {status}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    <SymbolView
                      name={open ? "chevron.down" : "chevron.right"}
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                  </View>
                  {!single ? (
                    <Windows
                      compact
                      five={detailValue(five, expired, now, text)}
                      week={detailValue(week, expired, now, text)}
                      {...(!expired ? { empty: text("No quota information") } : {})}
                    />
                  ) : null}
                </Pressable>
                {open ? renderDetails(a, { title, plan: true, status: rawIssue || a.state }) : null}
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
  collapsedAccounts,
  onToggleAccount,
  onGuards,
  renderDetails,
  updatedAt,
}: Props) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const now = useQuotaTime(data.accounts);
  const summary = guardSummary(data, stale);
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
            <Text style={{ fontSize: 12.5, color: t.t2 }}>
              {text("Synced {time}", { time: new Date(updatedAt).toTimeString().slice(0, 5) })}
            </Text>
          ) : null}
        </View>
      </View>
      {guardGroups.map((provider) => {
        const accounts = data.accounts
          .filter((a) => a.provider === provider)
          .map((a) => describeAccount(a, now, text));
        return accounts.length ? (
          <ProviderCard
            key={provider}
            provider={provider}
            accounts={accounts}
            now={now}
            data={data}
            collapsedAccounts={collapsedAccounts}
            onToggleAccount={onToggleAccount}
            renderDetails={renderDetails}
          />
        ) : null;
      })}
      {!data.accounts.length ? <Text style={{ color: t.t2 }}>{text("No accounts")}</Text> : null}
    </>
  );
}
