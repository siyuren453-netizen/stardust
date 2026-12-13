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

function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60000);
  const days = Math.floor(minutes / 1440),
    hours = Math.floor((minutes % 1440) / 60),
    mins = minutes % 60;
  const value = days
    ? `${days} 天${hours ? ` ${hours} 小时` : ""}`
    : hours
      ? `${hours} 小时${mins ? ` ${mins} 分` : ""}`
      : `${mins} 分`;
  return `${value}后重置`;
}
function quota(w: GuardWindow | undefined, now: number) {
  if (!w) return undefined;
  const at = time(w.resetsAt);
  const left = guardRemaining(w, at <= now);
  return { left, reset: left !== null && at > now ? countdown(at - now) : "" };
}
function describeAccount(a: GuardAccount, now: number, text: ReturnType<typeof guardText>) {
  const five = quota(a.five, now),
    week = quota(a.week, now);
  const expired = time(a.until) <= now;
  const pending = five?.left === null || week?.left === null || (!five && !week);
  const available =
    !expired &&
    !pending &&
    five?.left !== 0 &&
    week?.left !== 0 &&
    (a.provider === "devin" || a.ready) &&
    ["运行中", "刚点火", "冷号"].includes(a.state);
  let issue = guardIssue(a);
  if (expired) issue = text("Expired");
  else if (issue === "5h 限流")
    issue = five?.left === null ? text("Refresh due") : text("5-hour quota exhausted");
  else if (issue === "周额度用完" && week?.left === null) issue = text("Refresh due");
  return { a, five, week, issue, available, pending: pending && !expired && a.state !== "已到期" };
}
function Meter({ title, value }: { title: string; value: ReturnType<typeof quota> }) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const left = value?.left;
  const fill =
    left == null
      ? t.trackBg
      : left <= 10
        ? t.bad
        : left < 40
          ? t.warn
          : left < 70
            ? t.accent
            : t.ok;
  return (
    <View style={{ flex: 1, gap: 5 }}>
      <View style={{ ...row, alignItems: "baseline", justifyContent: "space-between" }}>
        <Text style={{ color: t.t2, fontSize: 12 }}>{title}</Text>
        <Text
          className="tabular-nums"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{
            flexShrink: 1,
            fontSize: left == null ? 13 : 21,
            fontWeight: "600",
            color: left == null ? t.t3 : left <= 10 ? t.bad : t.t1,
          }}
        >
          {left === undefined ? "–" : left === null ? text("Refresh due") : `${left}%`}
        </Text>
      </View>
      {left != null ? (
        <View style={{ height: 5, borderRadius: 4, backgroundColor: t.trackBg }}>
          <View style={{ height: 5, width: `${left}%`, borderRadius: 4, backgroundColor: fill }} />
        </View>
      ) : null}
      {value?.reset ? (
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 12, color: t.t2 }}>
          {value.reset}
        </Text>
      ) : null}
    </View>
  );
}

type Props = {
  data: GuardOverview;
  expanded: string;
  onExpand: (id: string) => void;
  onGuards: () => void;
  renderDetails: (account: GuardAccount) => ReactNode;
};
export function GuardQuotaOverview({ data, expanded, onExpand, onGuards, renderDetails }: Props) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const [provider, setProvider] = useState<GuardAccount["provider"]>("codex");
  const [showAll, setShowAll] = useState(false);
  const now = useQuotaTime(data.accounts);
  const summary = guardSummary(data);
  const groups = guardGroups
    .map((id) => {
      const accounts = data.accounts
        .filter((a) => a.provider === id)
        .map((a) => describeAccount(a, now, text));
      return {
        id,
        accounts,
        pending: accounts.some((a) => a.pending),
        available: accounts.filter((a) => a.available).length,
      };
    })
    .filter((group) => group.accounts.length > 0);
  const selected = groups.find((group) => group.id === provider) ?? groups[0];
  const card = {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.hairline,
    borderRadius: 18,
    backgroundColor: t.surfaceCard,
  };
  const accounts = selected?.accounts ?? [];
  const extra = accounts.length - previewCount;
  return (
    <>
      <View style={{ ...row, justifyContent: "space-between", paddingHorizontal: 2 }}>
        <Text style={{ color: t.t1, fontSize: 17, fontWeight: "600" }}>
          {text("Remaining quota")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onGuards}
          style={{ ...row, flexShrink: 1, minHeight: 32 }}
        >
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: summary.ok ? t.ok : t.warn,
            }}
          />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: t.t2, fontSize: 12 }}>
            {summary.text}
          </Text>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </View>
      {selected ? (
        <>
          <View style={{ ...card, flexDirection: "row", paddingHorizontal: 4 }}>
            {groups.map(({ id, accounts: all, available, pending }, index) => {
              const current = id === selected.id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: current }}
                  style={{ flex: 1, alignItems: "center", paddingVertical: 15, gap: 8 }}
                  onPress={() => {
                    if (current) return;
                    onExpand("");
                    setProvider(id);
                    setShowAll(false);
                  }}
                >
                  {index > 0 ? (
                    <View
                      style={{
                        position: "absolute",
                        left: 0,
                        top: 15,
                        bottom: 15,
                        width: StyleSheet.hairlineWidth,
                        backgroundColor: t.hairline,
                      }}
                    />
                  ) : null}
                  <View style={{ ...row, paddingHorizontal: 4 }}>
                    <ProviderIcon provider={id === "claude" ? "claudeAgent" : id} size={20} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{
                        flexShrink: 1,
                        fontSize: 14,
                        fontWeight: "600",
                        color: current ? t.accentText : t.t1,
                      }}
                    >
                      {guardBrands[id]}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{ fontSize: 12, color: t.t2, lineHeight: 21 }}
                  >
                    {pending ? (
                      text("Refresh due")
                    ) : (
                      <>
                        <Text
                          className="tabular-nums"
                          style={{ fontSize: 17, fontWeight: "600", color: t.t1 }}
                        >
                          {available}
                        </Text>
                        {text(" / {count} available", { count: all.length })}
                      </>
                    )}
                  </Text>
                  {current ? (
                    <View
                      style={{
                        position: "absolute",
                        bottom: 0,
                        width: "52%",
                        height: 3,
                        borderRadius: 2,
                        backgroundColor: t.accent,
                      }}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <View style={{ ...card, paddingHorizontal: 16 }}>
            {(showAll ? accounts : accounts.slice(0, previewCount)).map(
              ({ a, five, week, issue }, index) => {
                const open = expanded === a.id;
                return (
                  <View
                    key={a.id}
                    style={{
                      borderTopColor: t.hairline,
                      borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      onPress={() => onExpand(a.id)}
                      style={{ paddingVertical: 15, gap: 10 }}
                    >
                      <View style={{ ...row, gap: 9 }}>
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          style={{ flexShrink: 1, color: t.t1, fontSize: 15, fontWeight: "600" }}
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
                        <View style={{ marginLeft: "auto" }}>
                          <SymbolView
                            name={open ? "chevron.up" : "chevron.down"}
                            size={12}
                            tintColorClassName="accent-icon-muted"
                          />
                        </View>
                      </View>
                      <View style={{ ...row, gap: 20, alignItems: "flex-start" }}>
                        <Meter title={text("5 hours")} value={five} />
                        <Meter title={text("7 days")} value={week} />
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
                style={{
                  minHeight: 46,
                  alignItems: "center",
                  justifyContent: "center",
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: t.hairline,
                }}
                onPress={() => {
                  if (showAll && accounts.slice(previewCount).some(({ a }) => a.id === expanded))
                    onExpand("");
                  setShowAll(!showAll);
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: "500", color: t.accentText }}>
                  {showAll
                    ? text("Collapse")
                    : text("Show {count} more accounts", { count: extra })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </>
      ) : (
        <Text style={{ color: t.t2 }}>{text("No accounts")}</Text>
      )}
    </>
  );
}
