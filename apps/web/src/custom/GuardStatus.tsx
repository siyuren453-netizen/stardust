import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, RefreshCwIcon } from "lucide-react";
import {
  guardText,
  guardLogKinds,
  guardLogResult,
  guardLogTime,
  guardMetrics,
  guardSlotDisplay,
  type GuardSlot,
  guardSummary,
  slotDetails,
} from "@t3tools/shared/custom/guard";
import { Button } from "../components/ui/button";
import { type Controls, line, title, Card, Pairs, Provider } from "./GuardLayout";

export function GuardStatus({ c, data, state }: Controls) {
  const text = guardText(useLocale());
  const gt = useGT();
  const resolve = useMessages();
  const summary = guardSummary(data, state.statusStale, state.displayTime, resolve);
  const guard = data.guards.find((item) => item.id === state.selected);
  const multi = state.selected === "codex";
  const stale = state.statusStale || !guard?.online;
  const online = data.guards.filter((g) => g.online).length;
  const standby = guard?.slots.filter((s) => s.standby) ?? [];
  const slots = guard?.slots.filter((s) => !s.standby) ?? [];
  function renderSlot(s: GuardSlot) {
    const open = state.expanded === String(s.id);
    const display = guardSlotDisplay(s, stale || !data.gateway, state.displayTime, text, resolve);
    const tone = {
      muted: "text-muted-foreground",
      ok: "text-(--glimmer-ok-text)",
      warn: "text-(--glimmer-warn)",
      bad: "text-destructive",
    }[display.tone];
    return (
      <div key={s.id}>
        <button
          type="button"
          aria-expanded={open}
          className={
            "grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 px-4 text-left transition-colors hover:bg-foreground/4 @lg/guard:px-5 @xl/guard:grid-cols-[minmax(0,1fr)_auto_auto] " +
            (multi ? "py-3" : "py-5")
          }
          onClick={() => c.expand(String(s.id))}
        >
          <span className="grid min-w-0 gap-1 text-xs wrap-anywhere">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
              {multi && <span>{text("Slot {id}", { id: s.id })}</span>}
              <span className={"inline-flex items-center gap-1.5 font-semibold " + tone}>
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
                {display.label}
              </span>
              {display.time && (
                <span className="tabular-nums text-muted-foreground">{display.time}</span>
              )}
              {display.expiry && (
                <span className="tabular-nums text-(--glimmer-warn)">{display.expiry}</span>
              )}
              {!stale && !!s.browserGrants?.length && (
                <span className="text-(--glimmer-warn)">{text("Check permissions")}</span>
              )}
            </span>
            {display.exit && (
              <span className="text-sm font-semibold tabular-nums">{display.exit}</span>
            )}
            {display.risk && (
              <span className="text-muted-foreground tabular-nums">{display.risk}</span>
            )}
            {display.reason && <span className={tone}>{display.reason}</span>}
            <span className={tone}>{display.action}</span>
          </span>
          <span
            className={
              "col-span-2 row-start-2 grid-cols-3 gap-3 @xl/guard:col-span-1 @xl/guard:row-start-auto @xl/guard:text-right " +
              (multi
                ? open
                  ? "grid @xl/guard:w-60"
                  : "hidden @xl/guard:grid @xl/guard:w-60"
                : "grid @xl/guard:gap-6")
            }
          >
            {guardMetrics(s, text).map(([name, value]) => (
              <span key={name} className="min-w-0">
                <span
                  className={
                    "block text-xs text-muted-foreground " + (multi ? "@xl/guard:sr-only" : "")
                  }
                >
                  {name}
                </span>
                <span
                  className={
                    "mt-1 block font-semibold tracking-tight tabular-nums " +
                    (multi ? "text-sm" : "text-lg")
                  }
                >
                  {stale ? "–" : value}
                </span>
              </span>
            ))}
          </span>
          <ChevronDownIcon
            className={
              "size-4 text-muted-foreground transition-transform " + (open ? "rotate-180" : "")
            }
          />
        </button>
        {open ? (
          <div className="space-y-4 border-t border-border bg-foreground/[0.025] p-4 @lg/guard:p-5">
            <Pairs rows={slotDetails(s, stale)} />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={stale || !s.ready || s.standby || state.busy}
                onClick={() => c.browser(s)}
              >
                {text("Isolated browser")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={stale || !s.ip || state.busy}
                onClick={() => c.form({ kind: "adopt", slot: s })}
              >
                {text("Use this exit")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => c.form({ kind: "edit", slot: s })}>
                {text("Edit policy")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 @lg/guard:px-5">
          <div className="flex gap-4 @lg/guard:gap-6">
            {data.guards.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === state.selected}
                className="flex h-12 cursor-pointer items-center gap-2 border-b-2 border-transparent text-stardust-body font-medium text-muted-foreground hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
                onClick={() => c.guard(item.id)}
              >
                <span className="hidden @lg/guard:block">
                  <Provider id={item.id === "codex" ? "codex" : "claude"} />
                </span>
                {item.name}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            className="my-1"
            variant="ghost-muted"
            disabled={state.busy || !guard}
            onClick={c.probe}
          >
            <RefreshCwIcon className={state.busy ? "opacity-60" : ""} />
            {text("Refresh checks")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm @lg/guard:px-5">
          <strong
            role="status"
            className={
              "inline-flex items-center gap-2 font-semibold " +
              (summary.ok ? "text-(--glimmer-ok-text)" : "text-(--glimmer-warn)")
            }
          >
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
            {summary.text}
          </strong>
          {!state.statusStale ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {[
                data.gateway ? text("Gateway online") : text("Gateway offline"),
                online === 1
                  ? text("1 guard online")
                  : text("{count} guards online", { count: online }),
              ].join(" · ")}
            </span>
          ) : null}
        </div>
        {!state.statusStale && (!guard?.online || !guard.slots.length) ? (
          <p className="px-5 py-3 text-sm text-(--glimmer-warn)">
            {!guard?.online
              ? text("Guard offline") + " · " + text("Wait for reconnection")
              : text("No slots")}
          </p>
        ) : null}
        {multi && guard?.slots[0] && !stale && (
          <div className="flex items-center justify-between bg-foreground/[0.025] px-4 py-2 text-xs tabular-nums text-muted-foreground @lg/guard:px-5">
            <span>
              {guard.blocked == null
                ? text("Blocked count unknown")
                : text("Blocked {count}", { count: guard.blocked })}
            </span>
            <span className="mr-8 hidden w-60 grid-cols-3 gap-3 text-right @xl/guard:grid">
              {guardMetrics(guard.slots[0], text).map(([name]) => (
                <span key={name}>{name}</span>
              ))}
            </span>
          </div>
        )}
        {slots.map(renderSlot)}
        {standby.length ? (
          <button
            type="button"
            aria-expanded={state.showStandby}
            onClick={c.toggleStandby}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between px-4 text-sm text-muted-foreground transition-colors hover:bg-foreground/4 hover:text-foreground @lg/guard:px-5"
          >
            {gt("Standby slots ({count})", { count: standby.length })}
            <ChevronDownIcon className={state.showStandby ? "size-4 rotate-180" : "size-4"} />
          </button>
        ) : null}
        {state.showStandby && standby.map(renderSlot)}
      </Card>
      <GuardLogs state={state} c={c} />
    </div>
  );
}

function GuardLogs({ state, c }: Pick<Controls, "state" | "c">) {
  const text = guardText(useLocale());
  const multi = state.selected === "codex";
  const channels = multi
    ? (["connections", "blocked", "events"] as const)
    : (["connections", "blocked", "checks", "incidents"] as const);
  const showTime = state.logs.some((log) => log.ms != null || log.connectMs != null);
  const showSlot = multi && state.logs.some((log) => log.slot != null);
  return (
    <section className="space-y-3">
      <div className={line + " flex-wrap"}>
        <div className="flex items-baseline gap-3">
          <h2 className={title}>{text("Live logs")}</h2>
          {state.logsUpdatedAt && (
            <span className="hidden text-xs text-muted-foreground tabular-nums @lg/guard:inline">
              {text("Updated {time}", {
                time: new Date(state.logsUpdatedAt).toTimeString().slice(0, 8),
              })}
            </span>
          )}
        </div>
        <div className="flex gap-0.5 rounded-md border border-border p-0.5">
          {channels.map((channel) => (
            <Button
              key={channel}
              size="xs"
              aria-pressed={state.channel === channel}
              variant={state.channel === channel ? "secondary" : "ghost-muted"}
              onClick={() => c.guard(state.selected, channel)}
            >
              {guardLogKinds[channel]}
            </Button>
          ))}
        </div>
      </div>
      {state.logError && (
        <p role="alert" className="text-xs text-destructive">
          {text("Log update failed")}
        </p>
      )}
      {state.logs.length ? (
        <table className="w-full table-fixed text-left text-xs tabular-nums">
          <thead className="border-b border-border text-muted-foreground">
            <tr className="[&>th]:pb-2 [&>th]:font-normal">
              <th className="w-16 @lg/guard:w-28">{text("Time")}</th>
              {showSlot && <th className="w-10">{text("Slot")}</th>}
              <th>
                {state.channel === "connections" || state.channel === "blocked"
                  ? text("Destination")
                  : text("Details")}
              </th>
              <th className="w-14 @lg/guard:w-24">{text("Result")}</th>
              {showTime && <th className="w-16 text-right @lg/guard:w-24">{text("Duration")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {state.logs.map((log, index) => {
              const blocked =
                state.channel === "blocked" || log.result === "block" || log.result === "blocked";
              const connected = ["tunnel", "connected", "success", "allow", "recovered"].includes(
                log.result,
              );
              const target = log.target?.replace(/:443$/, "");
              const duration = log.connectMs ?? log.ms;
              return (
                <tr
                  key={[log.at, log.slot, log.target, log.result, index].join(":")}
                  className="hover:bg-foreground/[0.03] [&>td]:py-2.5"
                >
                  <td className="pr-1 text-muted-foreground">{guardLogTime(log.at)}</td>
                  {showSlot && <td>{log.slot ?? "–"}</td>}
                  <td className="pr-2 wrap-anywhere select-text">
                    <span>{target || log.reason || "–"}</span>
                    {target && log.reason && (
                      <span className="mt-0.5 block text-muted-foreground">{log.reason}</span>
                    )}
                  </td>
                  <td
                    className={
                      "wrap-anywhere " +
                      (blocked ? "text-destructive" : connected ? "text-(--glimmer-ok-text)" : "")
                    }
                  >
                    {guardLogResult(log.result)}
                  </td>
                  {showTime && (
                    <td
                      className="text-right"
                      aria-label={
                        duration == null
                          ? undefined
                          : (log.connectMs != null
                              ? text("Connecting time")
                              : text("Connection duration")) +
                            " " +
                            duration +
                            " ms"
                      }
                    >
                      {duration == null ? "–" : duration + " ms"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : !state.logError ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {state.logsUpdatedAt ? text("No records") : text("Loading logs…")}
        </p>
      ) : null}
    </section>
  );
}
