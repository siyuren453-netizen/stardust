import { useLocale } from "gt-react-native";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import {
  accountTitle,
  guardText,
  guardBrands,
  guardGroups,
  guardIssue,
  guardRemaining,
  guardSummary,
  type GuardAccount,
  type GuardOverview,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useNowMinuteMs } from "../lib/clock";
import { CODEX_PLAN_WEIGHT } from "./codexPlanWeight";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { useTabScreenActive } from "../lib/useTabScreenActive";

const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const previewCount = 3;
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
  let issue = guardIssue(a);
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
  return { a, five, week, issue, expired, plan, capacity };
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
): MeterValue {
  if (!accounts.length) return { left: text("Expired"), reset: "" };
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
  if (!reported) return { left: text("Not provided"), reset: "" };
  if (reported !== accounts.length) return { left: text("Incomplete data"), reset: "" };
  return { left: Math.round(remaining / total), reset: resetAt(reset, now, reported > 1, text) };
}

function detailValue(
  reading: WindowReading | undefined,
  expired: boolean,
  now: number,
  text: Copy,
): MeterValue {
  if (expired) return { left: text("Expired"), reset: "" };
  if (!reading) return { left: text("Not provided"), reset: "" };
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
  const color = amount === null ? t.t2 : amount <= 10 ? t.bad : t.t1;
  return (
    <View style={{ flex: 1, gap: 5 }}>
      <Text style={{ color: t.t2, fontSize: compact ? 12 : 14 }}>{title}</Text>
      <View style={{ ...row, alignItems: "baseline", minHeight: compact ? 21 : 30 }}>
        <Text
          className="tabular-nums"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{
            flexShrink: 1,
            fontSize: amount === null ? 15 : compact ? 17 : 25,
            fontWeight: amount === null ? "500" : "700",
            color,
          }}
        >
          {amount === null ? left : `${amount}%`}
        </Text>
        {!compact && amount !== null ? (
          <Text className="tabular-nums" style={{ fontSize: 14, color: t.t2 }}>
            / 100%
          </Text>
        ) : null}
      </View>
      {amount !== null ? (
        <View style={{ height: 5, borderRadius: 3, backgroundColor: t.trackBg }}>
          <View
            style={{
              height: 5,
              width: `${amount}%`,
              borderRadius: 3,
              backgroundColor: amount <= 10 ? t.bad : t.accent,
            }}
          />
        </View>
      ) : null}
      {reset ? (
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 12.5, color: t.t2 }}>
          {reset}
        </Text>
      ) : null}
    </View>
  );
}

type Props = {
  data: GuardOverview;
  refreshing: boolean;
  busy: boolean;
  onRefresh: () => void;
  expanded: string;
  onExpand: (id: string) => void;
  onGuards: () => void;
  renderDetails: (account: GuardAccount) => ReactNode;
  updatedAt?: number | undefined;
};

function ProviderCard({
  provider,
  accounts,
  now,
  data,
  expanded,
  onExpand,
  renderDetails,
}: Pick<Props, "data" | "expanded" | "onExpand" | "renderDetails"> & {
  provider: GuardAccount["provider"];
  accounts: Account[];
  now: number;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const [showAccounts, setShowAccounts] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const current = accounts.filter((a) => !a.expired);
  const plans = [...new Set(current.map((a) => a.plan))];
  // A mix of unweighted tiers has no known capacity ratio. Label the mean explicitly.
  const average =
    current.length > 1 && (plans.length !== 1 || !plans[0]) && current.some((a) => !a.capacity);
  const planLabel = average ? text("Account average") : plans.join(" / ");
  const extra = accounts.length - previewCount;
  const count =
    accounts.length === 1
      ? text("1 account")
      : text("{count} accounts", { count: accounts.length });
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.hairlineStrong };
  return (
    <View
      style={{
        borderRadius: 22,
        borderCurve: "continuous",
        paddingHorizontal: 16,
        backgroundColor: t.surfaceCardSolid,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showAccounts }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => {
          if (showAccounts) {
            if (accounts.some(({ a }) => a.id === expanded)) onExpand("");
            setShowAll(false);
          }
          setShowAccounts(!showAccounts);
        }}
      >
        <View style={{ ...row, minHeight: 53, gap: 10 }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor:
                provider === "claude"
                  ? "rgba(217,119,87,0.12)"
                  : provider === "devin"
                    ? t.accentSoft
                    : t.surfaceSubtle,
            }}
          >
            <ProviderIcon provider={provider === "claude" ? "claudeAgent" : provider} size={23} />
          </View>
          <Text style={{ color: t.t1, fontSize: 18, fontWeight: "700" }}>
            {guardBrands[provider]}
          </Text>
          <Text
            numberOfLines={1}
            style={{ flex: 1, textAlign: "right", fontSize: 13, color: t.t2 }}
          >
            {[count, planLabel].filter(Boolean).join(" · ")}
          </Text>
          <SymbolView
            name={showAccounts ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <View
          style={{
            ...row,
            ...divider,
            alignItems: "flex-start",
            gap: 22,
            paddingTop: 8,
            paddingBottom: 15,
          }}
        >
          <Meter title={text("5 hours")} value={summarize(current, "five", average, now, text)} />
          <Meter title={text("7 days")} value={summarize(current, "week", average, now, text)} />
        </View>
      </Pressable>
      {showAccounts ? (
        <>
          {(showAll ? accounts : accounts.slice(0, previewCount)).map(
            ({ a, five, week, issue, expired }) => {
              const open = expanded === a.id;
              return (
                <View key={a.id} style={divider}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    onPress={() => onExpand(a.id)}
                    style={{ paddingVertical: 14, gap: 9 }}
                  >
                    <View style={{ ...row, gap: 9 }}>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="middle"
                        style={{ flex: 1, color: t.t1, fontSize: 15, fontWeight: "600" }}
                      >
                        {data.notes[a.id]?.trim() || accountTitle(a)}
                      </Text>
                      {issue || a.plan ? (
                        <Text
                          numberOfLines={1}
                          style={{
                            maxWidth: "45%",
                            color:
                              issue && issue !== "冷号" && issue !== text("Refresh due")
                                ? t.paceOverText
                                : t.t2,
                            fontSize: 12,
                          }}
                        >
                          {issue || a.plan}
                        </Text>
                      ) : null}
                      <SymbolView
                        name={open ? "chevron.up" : "chevron.down"}
                        size={12}
                        tintColorClassName="accent-icon-muted"
                      />
                    </View>
                    <View style={{ ...row, gap: 22, alignItems: "flex-start" }}>
                      <Meter
                        compact
                        title={text("5 hours")}
                        value={detailValue(five, expired, now, text)}
                      />
                      <Meter
                        compact
                        title={text("7 days")}
                        value={detailValue(week, expired, now, text)}
                      />
                    </View>
                  </Pressable>
                  {open ? renderDetails(a) : null}
                </View>
              );
            },
          )}
          {extra > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showAll }}
              style={{ ...divider, minHeight: 46, alignItems: "center", justifyContent: "center" }}
              onPress={() => {
                if (showAll && accounts.slice(previewCount).some(({ a }) => a.id === expanded))
                  onExpand("");
                setShowAll(!showAll);
              }}
            >
              <Text style={{ fontSize: 14, fontWeight: "500", color: t.accentText }}>
                {showAll ? text("Collapse") : text("Show {count} more accounts", { count: extra })}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

export function GuardQuotaOverview({
  data,
  refreshing,
  busy,
  onRefresh,
  expanded,
  onExpand,
  onGuards,
  renderDetails,
  updatedAt,
}: Props) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const now = useQuotaTime(data.accounts);
  const summary = guardSummary(data);
  return (
    <>
      <View
        style={{ ...row, justifyContent: "space-between", paddingHorizontal: 3, paddingTop: 3 }}
      >
        <Text accessibilityRole="header" style={{ color: t.t1, fontSize: 20, fontWeight: "700" }}>
          {text("All AI")}
        </Text>
        <View style={{ ...row, flexShrink: 1, gap: 12 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: t.t2, fontSize: 14 }}>
            {text("Remaining / Total quota")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={text("Refresh quotas")}
            accessibilityState={{ busy: refreshing, disabled: busy || refreshing }}
            disabled={busy || refreshing}
            hitSlop={{ top: 8, bottom: 8, left: 5, right: 5 }}
            style={({ pressed }) => ({
              ...row,
              gap: 4,
              minHeight: 30,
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
            expanded={expanded}
            onExpand={onExpand}
            renderDetails={renderDetails}
          />
        ) : null;
      })}
      {!data.accounts.length ? <Text style={{ color: t.t2 }}>{text("No accounts")}</Text> : null}
      <View style={{ ...row, justifyContent: "space-between", paddingHorizontal: 3 }}>
        <Pressable
          accessibilityRole="button"
          onPress={onGuards}
          style={{ ...row, flexShrink: 1, minHeight: 44 }}
        >
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: summary.ok && data.guards.length ? t.ok : t.warn,
            }}
          />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: t.accentText, fontSize: 14 }}>
            {data.guards.length ? summary.text : text("No guards")}
          </Text>
          <SymbolView name="chevron.right" size={11} tintColor={t.accentText} />
        </Pressable>
        {updatedAt ? (
          <Text style={{ fontSize: 12.5, color: t.t2 }}>
            {text("Synced {time}", { time: new Date(updatedAt).toTimeString().slice(0, 5) })}
          </Text>
        ) : null}
      </View>
    </>
  );
}
