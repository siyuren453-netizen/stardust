import { useGT, useLocale, useMessages } from "gt-react-native";
import {
  guardText,
  guardSummary,
  guardDate,
  guardLogKinds,
  guardLogResult,
  guardLogTime,
  guardMetrics,
  guardSlotDisplay,
  type GuardSlot,
  slotDetails,
} from "@t3tools/shared/custom/guard";
import { Pressable, View, StyleSheet } from "react-native";
import { ProviderIcon } from "../components/ProviderIcon";
import { AppText as Text } from "../components/ui/AppText";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { SymbolView } from "../components/ui/AppSymbol";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { type Controls, row, space, Card, Link, DetailRows } from "./GuardLayout";

export function GuardStatus({ c, state, data }: Controls) {
  const text = guardText(useLocale());
  const gt = useGT();
  const resolve = useMessages();
  const summary = guardSummary(data, state.statusStale, state.displayTime, resolve);
  const t = useGlimmerDepthTokens();
  const g = data.guards.find((x) => x.id === state.selected);
  const channels =
    state.selected === "codex"
      ? (["connections", "blocked", "events"] as const)
      : (["connections", "blocked", "checks", "incidents"] as const);
  const standby = g?.slots.filter((s) => s.standby) ?? [];
  const slots = g?.slots.filter((s) => !s.standby) ?? [];
  const stale = state.statusStale || !g?.online;
  const online = data.guards.filter((guard) => guard.online).length;
  const subtitle = [
    data.gateway ? text("Gateway online") : text("Gateway offline"),
    online === 1 ? text("1 guard online") : text("{count} guards online", { count: online }),
  ].join(" · ");
  const heading = { color: t.t1, fontSize: 20, fontWeight: "700" } as const;
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.hairlineStrong };
  function renderSlot(s: GuardSlot, index: number) {
    const open = state.expanded === String(s.id);
    const multi = state.selected === "codex";
    const display = guardSlotDisplay(s, stale || !data.gateway, state.displayTime, text, resolve);
    const statusColor = { muted: t.t2, ok: t.ok, warn: t.statusWarnColor, bad: t.bad }[
      display.tone
    ];
    return (
      <View key={s.id} style={index ? divider : undefined}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={{ gap: 5, paddingVertical: 14 }}
          onPress={() => c.expand(String(s.id))}
        >
          <View style={{ ...row, flexWrap: "wrap", gap: 7 }}>
            {multi && (
              <Text style={{ color: t.t2, fontSize: 13 }}>{text("Slot {id}", { id: s.id })}</Text>
            )}
            <View
              style={{ width: 3, height: 11, borderRadius: 1.5, backgroundColor: statusColor }}
            />
            <Text style={{ color: statusColor, flexShrink: 1, fontSize: 13, fontWeight: "500" }}>
              {display.label}
            </Text>
            <View style={{ flex: 1 }} />
            {!stale && !!s.browserGrants?.length && (
              <Text style={{ fontSize: 12, color: t.warn, flexShrink: 1 }}>
                {text("Check permissions")}
              </Text>
            )}
            <SymbolView
              name={open ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </View>
          {display.time ? <Text style={{ color: t.t2, fontSize: 12 }}>{display.time}</Text> : null}
          {display.expiry ? (
            <Text style={{ color: t.statusWarnColor, fontSize: 12 }}>{display.expiry}</Text>
          ) : null}
          {display.exit ? (
            <Text style={{ fontSize: 15, fontWeight: "600", color: t.t1 }}>{display.exit}</Text>
          ) : null}
          {display.risk ? <Text style={{ color: t.t2, fontSize: 13 }}>{display.risk}</Text> : null}
          {display.reason ? (
            <Text style={{ color: statusColor, fontSize: 15 }}>{display.reason}</Text>
          ) : null}
          <Text style={{ color: statusColor, fontSize: 13 }}>{display.action}</Text>
          {(!multi || open) && (
            <View style={{ ...row, gap: 8, paddingTop: 3 }}>
              {guardMetrics(
                { ...s, blocked: s.blocked ?? (!multi ? g?.blocked : null) ?? NaN },
                text,
              ).map(([name, value]) => (
                <View key={name} style={{ flex: 1, gap: 3 }}>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{ fontSize: 12, color: t.t2 }}
                  >
                    {name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    className="tabular-nums"
                    style={{ fontSize: 20, fontWeight: "600", color: t.t1 }}
                  >
                    {stale ? "–" : value}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </Pressable>
        {open ? (
          <>
            <DetailRows rows={slotDetails(s, stale)} />
            <View style={{ ...space, flexWrap: "wrap", rowGap: 0 }}>
              <Link
                label={text("Isolated browser")}
                disabled={stale || !s.ready || s.standby || state.busy}
                onPress={() => c.browser(s)}
              />
              <Link
                label={text("Use this exit")}
                disabled={stale || !s.ip || state.busy}
                onPress={() => c.form({ kind: "adopt", slot: s })}
              />
              <Link label={text("Edit policy")} onPress={() => c.form({ kind: "edit", slot: s })} />
            </View>
          </>
        ) : null}
      </View>
    );
  }
  return (
    <>
      <View style={{ ...space, minHeight: 44 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text
            accessibilityRole="header"
            style={{ ...heading, color: summary.ok ? t.ok : t.statusWarnColor }}
          >
            {summary.text}
          </Text>
          {!state.statusStale && <Text style={{ color: t.t2, fontSize: 12 }}>{subtitle}</Text>}
        </View>
        <Link label={text("Refresh checks")} disabled={state.busy || !g} onPress={c.probe} />
      </View>
      <Card>
        <View
          style={{
            ...row,
            marginTop: 12,
            marginBottom: 4,
            gap: 4,
            padding: 4,
            borderRadius: 12,
            backgroundColor: t.seg,
          }}
        >
          {data.guards.map((item) => {
            const selected = item.id === state.selected;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => c.guard(item.id)}
                style={{
                  ...row,
                  flex: 1,
                  justifyContent: "center",
                  gap: 5,
                  minHeight: 36,
                  paddingHorizontal: 8,
                  borderRadius: 9,
                  backgroundColor: selected ? t.segOn : "transparent",
                }}
              >
                <ProviderIcon provider={item.id === "codex" ? "codex" : "claudeAgent"} size={16} />
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{
                    color: selected ? t.accentText : t.t2,
                    fontSize: 15,
                    fontWeight: selected ? "600" : "400",
                    flexShrink: 1,
                  }}
                >
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {!state.statusStale && !g?.online ? (
          <Text style={{ color: t.bad, paddingVertical: 12 }}>
            {text("Guard offline")} · {text("Wait for reconnection")}
          </Text>
        ) : null}
        {g?.online && state.selected === "codex" && !stale ? (
          <Text style={{ color: t.t2, fontSize: 12, paddingTop: 10 }}>
            {g.blocked == null
              ? text("Blocked count unknown")
              : text("Blocked {count}", { count: g.blocked })}
          </Text>
        ) : null}
        {slots.map(renderSlot)}
        {standby.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: state.showStandby }}
            onPress={c.toggleStandby}
            style={{ ...space, ...divider, minHeight: 44 }}
          >
            <Text style={{ color: t.t2, fontSize: 13 }}>
              {gt("Standby slots ({count})", { count: standby.length })}
            </Text>
            <SymbolView
              name={state.showStandby ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
        {state.showStandby && standby.map(renderSlot)}
        {g?.online && !g.slots.length && !state.statusStale && (
          <Text style={{ color: t.t2, paddingVertical: 16 }}>{text("No slots")}</Text>
        )}
      </Card>
      <View style={{ ...space, paddingHorizontal: 3, paddingTop: 6 }}>
        <Text accessibilityRole="header" style={heading}>
          {text("Live logs")}
        </Text>
        {state.logsUpdatedAt ? (
          <Text style={{ fontSize: 13, color: t.t2 }}>
            {text("Updated {time}", {
              time: new Date(state.logsUpdatedAt).toTimeString().slice(0, 5),
            })}
          </Text>
        ) : null}
      </View>
      <SegmentedControl
        size="compact"
        options={channels.map((k) => ({ value: k, label: guardLogKinds[k] }))}
        selected={state.channel}
        onSelect={(v) => c.guard(state.selected, v)}
      />
      {state.logError && <Text style={{ color: t.bad }}>{text("Log update failed")}</Text>}
      <Card>
        {state.logs.length ? (
          state.logs.map((log, index) => {
            const id = JSON.stringify([
              log.at,
              log.slot,
              log.target,
              log.result,
              log.ms,
              log.reason,
              index,
            ]);
            const open = state.expanded === id;
            const blocked =
              state.channel === "blocked" || log.result === "block" || log.result === "blocked";
            const ok = ["success", "tunnel", "allow", "connected", "recovered"].includes(
              log.result,
            );
            const duration = log.connectMs ?? log.ms;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                style={[index ? divider : undefined, { gap: 4, paddingVertical: 11 }]}
                onPress={() => c.expand(id)}
              >
                <View style={space}>
                  <Text
                    style={{ flex: 1, fontSize: 15, color: t.t1, fontWeight: "500" }}
                    numberOfLines={open ? undefined : 1}
                    ellipsizeMode="middle"
                  >
                    {log.target?.replace(/:443$/, "") || log.reason || guardLogResult(log.result)}
                  </Text>
                  {duration != null && (
                    <Text className="tabular-nums" style={{ fontSize: 13, color: t.t2 }}>
                      {duration} ms
                    </Text>
                  )}
                </View>
                <View style={row}>
                  <Text className="tabular-nums" style={{ color: t.t2, fontSize: 12 }}>
                    {guardLogTime(log.at)}
                  </Text>
                  {state.selected === "codex" && log.slot != null && (
                    <Text style={{ color: t.t2, fontSize: 12 }}>
                      {text("Slot {id}", { id: log.slot })}
                    </Text>
                  )}
                  {!!(log.target || log.reason) && (
                    <Text
                      style={{
                        color: blocked ? t.bad : ok ? t.ok : t.t2,
                        fontSize: 12,
                        flexShrink: 1,
                      }}
                    >
                      {guardLogResult(log.result)}
                    </Text>
                  )}
                </View>
                {open && (
                  <Text selectable style={{ fontSize: 12, color: t.t2 }}>
                    {[
                      guardDate(log.at),
                      log.target,
                      log.reason,
                      log.connectMs != null && log.ms != null
                        ? text("Connection duration") + " " + log.ms + " ms"
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                )}
              </Pressable>
            );
          })
        ) : !state.logError ? (
          <Text className="py-4 text-foreground-muted">
            {state.logsUpdatedAt ? text("No records") : text("Loading logs…")}
          </Text>
        ) : null}
      </Card>
    </>
  );
}
