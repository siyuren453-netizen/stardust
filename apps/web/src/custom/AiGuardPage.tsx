import { useGT, useLocale, useMessages } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ChevronDownIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldAlertIcon,
  CheckIcon,
  ArrowUpRightIcon,
  PlusIcon,
  CalendarClockIcon,
  DownloadIcon,
  UploadIcon,
  KeyRoundIcon,
} from "lucide-react";
import { EnvironmentId } from "@t3tools/contracts";
import {
  accountDetails,
  accountTitle,
  guardText,
  guardWarmModel,
  createGuardView,
  formDescription,
  guardFormTitle,
  guardImportConnectionAllowed,
  guardImportFileLimit,
  guardLogins,
  loginActions,
  guardBrands,
  guardDate,
  guardDefaults,
  guardFields,
  guardGroups,
  guardIssue,
  guardRemaining,
  guardSummary,
  guardTabs,
  warmAvailable,
  warmLabel,
  warmResult,
  type GuardLogin,
  type GuardForm,
  type GuardAccount,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import { PageTopBar } from "../components/shell/PageTopBar";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { WorkspacePageContainer } from "../components/WorkspacePageContainer";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { SidebarInset } from "../components/ui/sidebar";
import { ScrollArea } from "../components/ui/scroll-area";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { isElectron } from "../env";
import { useStableCallback } from "../hooks/useStableCallback";
import { paceRemainingPercent } from "@t3tools/shared/usageLimits";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNowMinute } from "../hooks/useNowMinute";
import { useCustomText } from "./i18n/customText";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { fetchWebCustomApi, resolveWebCustomApiTarget } from "./customHttpClient";
import { type Controls, line, title, Card, Pairs, Provider } from "./GuardLayout";
import { GuardStatus } from "./GuardStatus";

function subscribeGuardNetwork(networkChanged: (online: boolean, changed?: boolean) => void) {
  const connection = (navigator as Navigator & { connection?: EventTarget & { type?: string } })
    .connection;
  let previous = connection?.type;
  const online = () => networkChanged(true);
  const offline = () => networkChanged(false);
  const changed = () => {
    const type = connection?.type;
    if (type === undefined || previous === type) return;
    if (previous !== undefined) networkChanged(navigator.onLine, true);
    previous = type;
  };
  if (!navigator.onLine) offline();
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  connection?.addEventListener("change", changed);
  return () => {
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
    connection?.removeEventListener("change", changed);
  };
}

export function isGuardHost() {
  return isElectron;
}
const fieldClass =
  "h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-sm font-normal text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-inset focus:ring-ring/20";
function DisclosureIcon({ open }: { open: boolean }) {
  return (
    <ChevronDownIcon
      aria-hidden
      className={"size-4 shrink-0 text-muted-foreground" + (open ? "" : " -rotate-90")}
    />
  );
}

function useRemaining(w: GuardWindow | undefined) {
  const passed = useDeadlinePassed(w?.resetsAt ? Date.parse(w.resetsAt) : null);
  return w ? guardRemaining(w, passed) : null;
}

function guardWindowPaceLeft(
  w: GuardWindow | undefined,
  windowDurationMins: number,
  remaining: number | null,
  now: number,
): number | null {
  if (!w?.resetsAt || remaining === null) return null;
  const resetAt = Date.parse(w.resetsAt);
  if (!Number.isFinite(resetAt) || resetAt <= now) return null;
  return paceRemainingPercent(
    {
      id: windowDurationMins === 300 ? "five_hour" : "seven_day",
      kind: windowDurationMins === 300 ? "session" : "weekly",
      label: windowDurationMins === 300 ? "5h" : "7d",
      usedPercent: 100 - remaining,
      windowDurationMins,
      resetsAt: w.resetsAt,
    },
    now,
  );
}

function Meter({
  remaining: n,
  label,
  paceLeft,
}: {
  remaining: number | null;
  label: string;
  paceLeft?: number | null;
}) {
  const text = guardText(useLocale());
  return (
    <span className="grid min-w-0 gap-0.5">
      <span className="flex min-h-5 flex-wrap items-center justify-between gap-x-1 text-xs">
        <span className="text-muted-foreground">{label}</span>
        {n === null ? (
          <span className="font-medium text-(--glimmer-warn)">{text("Refresh due")}</span>
        ) : (
          <strong
            className={"text-sm font-semibold tabular-nums" + (n <= 10 ? " text-destructive" : "")}
          >
            {n}%
          </strong>
        )}
      </span>
      {n !== null ? (
        <span className="relative h-[3px] rounded-full bg-foreground/10">
          <span
            className={
              "block h-full rounded-full " +
              (n <= 10
                ? "bg-destructive"
                : n <= 25
                  ? "bg-(--glimmer-warn)"
                  : "bg-(--glimmer-accent)")
            }
            style={{ width: n + "%" }}
          />
          {paceLeft !== null && paceLeft !== undefined ? (
            <span
              aria-hidden
              data-usage-pace={paceLeft}
              className="pointer-events-none absolute top-1/2 h-2.5 w-[1.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-1 ring-card"
              style={{ left: `${paceLeft}%` }}
            />
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
function LoginActions({ entry, c, state }: { entry: GuardLogin } & Pick<Controls, "c" | "state">) {
  const text = guardText(useLocale());
  const copied = state.error ? null : state.copied;
  const actions = loginActions(entry, copied);
  const password = actions.find(({ field }) => field === "password");
  return (
    <div
      role="group"
      aria-label={entry.label}
      className="flex flex-wrap items-center gap-1.5 pointer-coarse:gap-y-3"
    >
      {[
        password ?? { field: "password" as const, label: text("Add password") },
        ...actions.filter(({ field }) => field !== "password"),
      ].map(({ field, label }) => {
        const primary = field === "password";
        const missing = primary && !entry.hasPassword;
        const done = copied?.id === entry.id && copied.field === field;
        return (
          <Button
            key={field}
            size={primary ? "sm" : "xs"}
            variant={primary ? "default" : "secondary"}
            disabled={state.busy}
            onClick={() => {
              if (missing) void c.editLogin(entry, "addPassword");
              else void c.copyLogin(entry, field, (value) => navigator.clipboard.writeText(value));
            }}
          >
            {done ? <CheckIcon /> : null}
            <span aria-live="polite">{label}</span>
          </Button>
        );
      })}
    </div>
  );
}
function AccountRow({ account: a, c, data, state }: Controls & { account: GuardAccount }) {
  const gt = useGT();
  const text = guardText(useLocale());
  const open = state.expandedAccount === a.id;
  const entry = data.codes.find((x) => x.account === a.ref);
  const name = data.notes[a.id]?.trim() || accountTitle(a);
  const issue = guardIssue(a);
  const status =
    issue?.kind === "busy"
      ? gt("Service busy ({percent}%)", { percent: issue.percent })
      : (issue?.label ?? "");
  const five = useRemaining(a.five);
  const week = useRemaining(a.week);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const fivePace = guardWindowPaceLeft(a.five, 300, five, now);
  const weekPace = guardWindowPaceLeft(a.week, 10080, week, now);
  const { five: shortWindow, week: longWindow, ...details } = a;
  const rows = open
    ? accountDetails(
        {
          ...details,
          ...(shortWindow?.resetsAt && five !== null ? { five: shortWindow } : {}),
          ...(longWindow?.resetsAt && week !== null ? { week: longWindow } : {}),
        },
        { title: name, plan: false, resets: false, status },
      )
    : [];
  return (
    <div>
      <button
        type="button"
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-foreground/4 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-expanded:bg-foreground/[0.03] @lg/guard:px-4"
        aria-expanded={open}
        onClick={() => c.toggleAccount(a.id)}
      >
        <span className="grid min-w-0 flex-1 items-center gap-x-6 gap-y-1.5 @xl/guard:grid-cols-2">
          <span className="flex min-w-0 items-center gap-2">
            <Provider id={a.provider} />
            <span
              className={"min-w-0 text-sm font-medium " + (open ? "wrap-anywhere" : "truncate")}
              aria-label={name}
            >
              {name}
            </span>
            {status ? (
              <span
                className={
                  "max-w-1/2 shrink-0 wrap-anywhere text-xs " +
                  (issue?.kind === "unused"
                    ? "text-muted-foreground"
                    : "rounded-md bg-(--glimmer-warn-soft) px-1.5 py-0.5 font-medium text-(--glimmer-warn)")
                }
              >
                {status}
              </span>
            ) : null}
          </span>
          {a.five || a.week ? (
            <span className="grid grid-cols-2 items-center gap-4 @xl/guard:gap-6">
              {a.five ? (
                <Meter label={text("5 hours")} remaining={five} paceLeft={fivePace} />
              ) : null}
              {a.week ? (
                <span className="col-start-2">
                  <Meter label={text("7 days")} remaining={week} paceLeft={weekPace} />
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{text("No quota information")}</span>
          )}
        </span>
        <DisclosureIcon open={open} />
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border bg-foreground/[0.025] px-3 pt-3 pb-3 @lg/guard:px-4">
          {rows.length ? <Pairs rows={rows} /> : null}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 pointer-coarse:gap-y-4">
            {entry ? <LoginActions entry={entry} c={c} state={state} /> : null}
            <Button
              variant="ghost-muted"
              size="xs"
              onClick={() => c.form({ kind: "note", account: a })}
            >
              {text("Edit note")}
            </Button>
            {entry ? (
              <Button
                variant="ghost-muted"
                size="sm"
                disabled={state.busy}
                onClick={() => void c.editLogin(entry)}
              >
                {text("Edit login")}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={() => c.form({ kind: "saveLogin", account: a })}
              >
                {text("Save login")}
              </Button>
            )}
            {a.slot ? (
              <Button
                variant="ghost-muted"
                size="sm"
                disabled={!a.ready || state.busy || state.statusStale}
                onClick={() => {
                  if (a.slot) c.browser(a.slot);
                }}
              >
                {text("Isolated browser")}
                <ArrowUpRightIcon />
              </Button>
            ) : null}
            {a.provider === "codex" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!warmAvailable(a) || state.busy || data.busy || state.statusStale}
                onClick={() => c.warm("one", a.id)}
              >
                {text("Warm up")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
function ProviderSection({ id, c, data, state }: Controls & { id: GuardAccount["provider"] }) {
  const text = guardText(useLocale());
  const [open, setOpen] = useState(true);
  const accounts = data.accounts.filter((a) => a.provider === id);
  if (!accounts.length) return null;
  return (
    <section className="space-y-1">
      <div className={line}>
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md text-sm font-semibold transition-colors hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() => setOpen(!open)}
          >
            <Provider id={id} />
            {guardBrands[id]}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {accounts.length}
            </span>
            <DisclosureIcon open={open} />
          </button>
        </h2>
        {id === "codex" ? (
          <Button
            variant="outline"
            size="sm"
            disabled={state.busy || data.busy || state.statusStale}
            onClick={() => c.warm("all")}
          >
            {data.busy ? text("Warming up…") : text("Warm up all")}
          </Button>
        ) : null}
      </div>
      {open ? (
        <Card>
          {accounts.map((a) => (
            <AccountRow key={a.id} account={a} c={c} data={data} state={state} />
          ))}
        </Card>
      ) : null}
    </section>
  );
}
function Accounts({ c, data, state }: Controls) {
  const text = guardText(useLocale());
  const summary = guardSummary(data, state.statusStale, state.displayTime, useMessages());
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className={line + " flex-wrap gap-y-1"}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold tracking-tight">{text("Remaining quota")}</h2>
          {state.updatedAt ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {text("Synced {time}", {
                time: new Date(state.updatedAt).toTimeString().slice(0, 5),
              })}
            </span>
          ) : null}
        </div>
        <Button variant="ghost-muted" size="sm-multiline" onClick={() => c.tab("guards")}>
          {summary.ok ? (
            <ShieldCheckIcon className="text-(--glimmer-ok-text)" />
          ) : (
            <ShieldAlertIcon className="text-destructive" />
          )}
          {summary.text}
        </Button>
      </div>
      {guardGroups.map((id) => (
        <ProviderSection key={id} id={id} c={c} state={state} data={data} />
      ))}
      {!data.accounts.length ? (
        <p className="text-muted-foreground">{text("No accounts")}</p>
      ) : null}
    </div>
  );
}
function Warm({ c, state, data }: Controls) {
  const text = guardText(useLocale());
  const busy = state.busy || data.busy || state.statusStale;
  const accounts = data.accounts.filter((a) => a.provider === "codex");
  const schedule = [
    data.config.daily && data.config.time,
    data.config.reset && text("After reset"),
    data.config.notify && text("Reminders"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <Card>
        <div className="space-y-4 p-4 @lg/guard:p-5">
          <div className={line + " flex-wrap"}>
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Provider id="codex" />
              {guardWarmModel}
            </h2>
            <span className="text-xs text-muted-foreground">
              {text("Ready to warm up")}{" "}
              <strong className="ml-1 text-sm text-foreground tabular-nums">
                {state.statusStale ? "–" : accounts.filter(warmAvailable).length} /{" "}
                {accounts.length}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => c.warm("all", undefined, true)}
            >
              {text("Dry run")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !accounts.length}
              onClick={() => c.warm("cold")}
            >
              {text("Warm up cold accounts only")}
            </Button>
            <Button size="sm" disabled={busy || !accounts.length} onClick={() => c.warm("all")}>
              {text("Warm up all")}
            </Button>
          </div>
        </div>
        <button
          type="button"
          className={
            line +
            " w-full cursor-pointer flex-wrap px-4 py-3 text-left text-sm transition-colors hover:bg-foreground/4 @lg/guard:px-5"
          }
          onClick={() => c.form({ kind: "config", settings: data.config })}
        >
          <span className="flex items-center gap-2">
            <CalendarClockIcon className="size-4 text-muted-foreground" />
            {text("Schedule and reminders")}
          </span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {schedule || text("Off")}
            <ChevronDownIcon className="size-3.5 -rotate-90" />
          </span>
        </button>
      </Card>
      <Card>
        {!accounts.length && (
          <p className="p-4 text-sm text-muted-foreground">{text("No accounts")}</p>
        )}
        {accounts.map((a) => (
          <div key={a.id} className={line + " px-4 py-3 text-sm"}>
            <Provider id={a.provider} />
            <div className="min-w-0 flex-1">
              <p className="wrap-anywhere font-medium">
                {data.notes[a.id]?.trim() || accountTitle(a)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[a.plan, a.state].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button
              variant="outline"
              size="xs"
              disabled={busy || !warmAvailable(a)}
              onClick={() => c.warm("one", a.id)}
            >
              {text("Warm up")}
            </Button>
          </div>
        ))}
      </Card>
      <h2 className={title}>{text("Warm-up history")}</h2>
      {data.error ? <p className="text-destructive">{data.error}</p> : null}
      <Card>
        {data.history.length ? (
          data.history.map((x, index) => (
            <div
              key={[x.at, x.account, x.mode, x.status, index].join(":")}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-xs @xl/guard:grid-cols-[7rem_minmax(0,1fr)_8rem_auto]"
            >
              <span className="text-muted-foreground tabular-nums">{guardDate(x.at)}</span>
              <span className="col-start-1 row-start-1 wrap-anywhere text-sm @xl/guard:col-start-auto @xl/guard:row-start-auto">
                {x.account}
              </span>
              <span className="text-right text-muted-foreground @xl/guard:text-left">
                {warmLabel(x)}
              </span>
              <span
                className={
                  "col-start-2 row-start-1 text-right @xl/guard:col-start-auto @xl/guard:row-start-auto " +
                  (x.skip || x.dry
                    ? "text-muted-foreground"
                    : x.ok
                      ? "text-(--glimmer-ok-text)"
                      : "text-destructive")
                }
              >
                {warmResult(x)} {x.status || ""}
              </span>
            </div>
          ))
        ) : (
          <p className="p-4 text-muted-foreground">{text("No records")}</p>
        )}
      </Card>
    </>
  );
}
function LoginVault({ c, data, state, computer }: Controls & { computer: string }) {
  const text = guardText(useLocale());
  const { saved, available } = guardLogins(data);
  const [showAvailable, setShowAvailable] = useState(true);
  const [hiddenActions, setHiddenActions] = useState<string[]>([]);
  return (
    <>
      <div className={line + " flex-wrap"}>
        <h2 className="flex items-baseline gap-2 text-base font-semibold tracking-tight">
          {text("Saved logins")}
          <span className="text-sm font-normal text-muted-foreground tabular-nums">
            {saved.length}
          </span>
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => c.form({ kind: "saveLogin" })}>
            <PlusIcon />
            {text("Add login")}
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => c.form({ kind: "importLogins", computer })}
          >
            <UploadIcon />
            {text("Import passwords")}
          </Button>
        </div>
      </div>
      {saved.length ? (
        <Card>
          {saved.map(({ entry, provider, title, hint }) => {
            const open = !hiddenActions.includes(entry.id);
            return (
              <div
                key={entry.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 @lg/guard:px-4"
              >
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @3xl/guard:min-w-40"
                  onClick={() =>
                    setHiddenActions(
                      open
                        ? [...hiddenActions, entry.id]
                        : hiddenActions.filter((id) => id !== entry.id),
                    )
                  }
                >
                  {provider ? (
                    <Provider id={provider} />
                  ) : (
                    <KeyRoundIcon className="size-5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block text-sm font-semibold">{title}</span>
                    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      {hint ? <span>{hint}</span> : null}
                      {!entry.hasPassword ? (
                        <span className="text-(--glimmer-warn)">{text("No password saved")}</span>
                      ) : null}
                    </span>
                  </span>
                  <DisclosureIcon open={open} />
                </button>
                {open ? (
                  <div className="order-last basis-full @3xl/guard:order-none @3xl/guard:basis-auto">
                    <LoginActions entry={entry} c={c} state={state} />
                  </div>
                ) : null}
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    disabled={state.busy}
                    onClick={() => void c.editLogin(entry)}
                  >
                    {text("Edit")}
                  </Button>
                  <Button
                    variant="ghost-destructive"
                    size="sm"
                    disabled={state.busy}
                    onClick={() => c.form({ kind: "remove", entry })}
                  >
                    {text("Delete")}
                  </Button>
                </div>
              </div>
            );
          })}
        </Card>
      ) : null}
      {available.length ? (
        <section className="space-y-1">
          <h2 className={title}>
            <button
              type="button"
              className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md text-left transition-colors hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-expanded={showAvailable}
              onClick={() => setShowAvailable(!showAvailable)}
            >
              {text("Accounts without saved logins")}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {available.length}
              </span>
              <DisclosureIcon open={showAvailable} />
            </button>
          </h2>
          {showAvailable ? (
            <Card>
              {available.map(({ account, title }) => (
                <div className={line + " px-3 py-2 @lg/guard:px-4"} key={account.id}>
                  <Provider id={account.provider} />
                  <span className="min-w-0 flex-1 wrap-anywhere text-sm">{title}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => c.form({ kind: "saveLogin", account })}
                  >
                    {text("Add")}
                  </Button>
                </div>
              ))}
            </Card>
          ) : null}
        </section>
      ) : null}
      {!saved.length && !available.length ? (
        <p className="text-sm text-muted-foreground">
          {text("Save your username, password and two-step verification key here.")}
        </p>
      ) : null}
      <div className={line + " mt-2 flex-wrap border-t border-border pt-4"}>
        <h2 className={title}>{text("Backup and restore")}</h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => c.form({ kind: "export" })}>
            <DownloadIcon />
            {text("Encrypted backup")}
          </Button>
          <Button size="sm" variant="ghost-muted" onClick={() => c.form({ kind: "import" })}>
            {text("Restore backup")}
          </Button>
        </div>
      </div>
    </>
  );
}
function Form({ form, state, c, data }: { form: GuardForm } & Controls) {
  const passwordRef = useRef<HTMLInputElement>(null);
  const passwordOnly = form.kind === "saveLogin" && form.passwordOnly;
  const text = guardText(useLocale());
  const [fields, set] = useState(() => guardDefaults(form, data.notes));
  const [backup, saveBackup] = useState<unknown>();
  const update = (key: string, value: string) => set((prev) => ({ ...prev, [key]: value }));
  async function read(file?: File) {
    if (!file || file.size > 2000000) throw Error(text("Check the backup file."));
    saveBackup(JSON.parse(await file.text()));
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !state.busy) c.form(null);
      }}
    >
      <DialogPopup className="max-w-md" {...(passwordOnly ? { initialFocus: passwordRef } : {})}>
        <form
          className="flex min-h-0 flex-col"
          autoComplete={form.kind === "saveLogin" ? "on" : "off"}
          onSubmit={(e) => {
            e.preventDefault();
            c.submit(fields, backup);
          }}
        >
          <DialogHeader>
            <DialogTitle>{guardFormTitle(form, text)}</DialogTitle>
            {formDescription(form, text) ? (
              <DialogDescription>{formDescription(form, text)}</DialogDescription>
            ) : null}
          </DialogHeader>
          <DialogPanel scrollFade={false}>
            {form.kind === "importLogins" ? (
              <>
                <label className="grid gap-2 rounded-md border border-dashed border-border bg-foreground/[0.02] p-4 text-sm">
                  {text("Choose CSV file")}
                  <input
                    type="file"
                    className="w-full min-w-0 text-xs file:mr-3 file:cursor-pointer file:rounded-md file:bg-muted file:px-3 file:py-2"
                    accept=".csv,text/csv"
                    disabled={state.busy || form.reading}
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      void c.pickLogins(async () => {
                        if (!file) return null;
                        if (file.size > guardImportFileLimit) throw Error();
                        return file.text();
                      });
                    }}
                  />
                </label>
                {form.count ? (
                  <div role="status" className="text-sm">
                    {text(
                      "Matched {count} accounts. Skipped {skipped} rows. Matches will be checked again on import.",
                      {
                        count: form.count,
                        skipped: form.skipped ?? 0,
                      },
                    )}
                  </div>
                ) : null}
              </>
            ) : null}
            {guardFields(form, fields).map((f) => (
              <label
                key={f.key}
                className={
                  f.type === "toggle"
                    ? line + " min-h-10 border-b text-sm"
                    : "grid min-w-0 gap-1.5 text-stardust-body font-medium"
                }
              >
                {f.label}
                {f.type === "file" ? (
                  <input
                    type="file"
                    className="w-full min-w-0 text-xs file:mr-3 file:cursor-pointer file:rounded-md file:bg-muted file:px-3 file:py-2"
                    accept=".json"
                    onChange={(e) => {
                      saveBackup(undefined);
                      void read(e.target.files?.[0]).catch(() =>
                        c.fail(Error(text("Could not read the backup."))),
                      );
                    }}
                  />
                ) : f.type === "toggle" ? (
                  <input
                    type="checkbox"
                    checked={fields[f.key] === "true"}
                    onChange={(e) => update(f.key, String(e.target.checked))}
                  />
                ) : f.options ? (
                  <Select
                    value={fields[f.key] ?? f.options[0]}
                    onValueChange={(value) => {
                      if (value !== null) update(f.key, value);
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={f.label}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {f.options.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : (
                  <input
                    ref={f.autoComplete === "current-password" ? passwordRef : undefined}
                    name={f.key}
                    className={fieldClass}
                    type={f.type === "secret" ? "password" : "text"}
                    autoComplete={f.autoComplete ?? "off"}
                    placeholder={f.placeholder}
                    value={fields[f.key] ?? ""}
                    onChange={(e) => update(f.key, e.target.value)}
                  />
                )}
              </label>
            ))}
            {state.error ? (
              <div role="alert" className="wrap-anywhere text-sm text-destructive">
                {state.error}
              </div>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={state.busy}
              onClick={() => c.form(null)}
            >
              {text("Cancel")}
            </Button>
            <Button
              type="submit"
              variant={form.kind === "remove" ? "destructive" : "default"}
              disabled={state.busy || (form.kind === "importLogins" && !form.count)}
            >
              {form.kind === "importLogins"
                ? text("Confirm import")
                : form.kind === "remove"
                  ? text("Confirm deletion")
                  : form.kind === "saveLogin"
                    ? text("Save")
                    : text("Confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
function GuardContent({ id, computer }: { id: EnvironmentId | null; computer: string }) {
  const text = guardText(useLocale());
  const requestText = useStableCallback(text);
  const [c] = useState(() =>
    createGuardView(
      async (op, body, signal) => {
        const target = op === "importLogins" ? resolveWebCustomApiTarget(id) : undefined;
        if (
          target &&
          !(target.isPrimaryTarget && !target.httpBaseUrl) &&
          !guardImportConnectionAllowed(target.httpBaseUrl ?? "")
        )
          throw Error(requestText("Import on the host computer or use an encrypted connection."));
        const response = await fetchWebCustomApi("/api/custom/ai-guard/" + op, {
          environmentId: id,
          target,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
          timeoutMs:
            op === "warm" ? 300000 : op === "guard" || op === "refreshQuotas" ? 95000 : 18000,
          throwOnHttpError: false,
        });
        if (op === "importLogins" && response.status === 404)
          throw Error(
            requestText("Update and restart Glimmer on this computer to import passwords."),
          );
        if (op === "importLogins" && response.status === 400)
          throw Error(
            requestText(
              "Could not import passwords. Check the accounts and select the file again.",
            ),
          );
        if (op === "refreshQuotas" && response.status === 404)
          throw Error(
            requestText("Update and restart Glimmer on the selected computer to refresh quotas."),
          );
        if (!response.ok)
          throw Error(
            response.status === 403
              ? requestText("This connection does not have administrator access.")
              : response.status === 400
                ? op === "saveLogin"
                  ? requestText("Check the login, two-step verification key and interval.")
                  : requestText("Check the input, exit status or backup passphrase.")
                : requestText("Check Glimmer and the guard service on the selected computer."),
          );
        return response.json();
      },
      text,
      subscribeGuardNetwork,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suspend the guard controller's timers while the document is hidden
  useEffect(() => {
    const syncVisibility = () => c.setPollingPaused(document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, [c]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- update the existing controller without losing its form or polling session
  useEffect(() => {
    c.setText(text);
  }, [c, text]);
  const state = useSyncExternalStore(c.subscribe, c.snapshot);
  const { data } = state;
  const props = data ? { data, state, c } : null;
  const feedback = !state.form && (state.error || state.message);
  return (
    <>
      <ScrollArea className="min-h-0 flex-1" observeContent>
        <WorkspacePageContainer width="wide" className="@container/guard gap-4 px-4 pt-4 @lg:pt-5">
          <div className={line + " min-w-0 flex-wrap border-b border-border pb-3"}>
            <ToggleGroup
              aria-label={text("Guard tools")}
              variant="segmented"
              value={[state.tab]}
              onValueChange={(v) => {
                const tab = guardTabs.find((x) => x.value === v[0]);
                if (tab) c.tab(tab.value);
              }}
            >
              {guardTabs.map((x) => (
                <Toggle value={x.value} key={x.value}>
                  {x.label}
                </Toggle>
              ))}
            </ToggleGroup>
            <Button
              aria-label={state.tab === "accounts" ? text("Refresh quotas") : text("Refresh")}
              title={state.tab === "accounts" ? text("Refresh quotas") : text("Refresh")}
              aria-busy={state.refreshingQuotas}
              disabled={state.busy || state.refreshingQuotas}
              size="icon-sm"
              variant="ghost-muted"
              onClick={() => void c.manualRefresh()}
            >
              <RefreshCwIcon className={state.refreshingQuotas ? "opacity-60" : undefined} />
            </Button>
          </div>
          {props ? (
            state.tab === "accounts" ? (
              <Accounts {...props} />
            ) : state.tab === "guards" ? (
              <GuardStatus {...props} />
            ) : state.tab === "warm" ? (
              <Warm {...props} />
            ) : (
              <LoginVault {...props} computer={computer} />
            )
          ) : !state.error ? (
            <p className="text-sm text-muted-foreground">{text("Loading accounts…")}</p>
          ) : null}
          {props && state.form ? <Form form={state.form} {...props} /> : null}
        </WorkspacePageContainer>
      </ScrollArea>
      {feedback ? (
        <div
          role={state.error ? "alert" : "status"}
          className="flex shrink-0 items-center justify-center gap-3 border-t border-border bg-(--glimmer-raise) px-4 py-2.5 text-sm select-text"
        >
          <span className={state.error ? "wrap-anywhere text-destructive" : "wrap-anywhere"}>
            {feedback}
          </span>
          {state.error ? (
            <Button size="sm" variant="outline" onClick={() => void c.manualRefresh()}>
              {data ? text("Refresh") : text("Retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
export function AiGuardPage() {
  const text = guardText(useLocale());
  const t = useCustomText();
  const { allTargets, primaryEnvironmentId } = useMultiHostEnvironments();
  const [selection, select] = useState<EnvironmentId | null>(null);
  const id = selection ?? primaryEnvironmentId ?? allTargets[0]?.environmentId ?? null;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <PageTopBar
        className="border-border bg-(--glimmer-raise)"
        title={t("AI Guard")}
        actions={
          allTargets.length > 1 ? (
            <Select value={id} onValueChange={(value) => select(value)}>
              <SelectTrigger size="xs" variant="ghost" aria-label={text("Computer")}>
                <SelectValue>
                  {allTargets.find((target) => target.environmentId === id)?.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {allTargets.map((target) => (
                  <SelectItem key={target.environmentId} value={target.environmentId}>
                    {target.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null
        }
      />
      {isGuardHost() ? (
        <GuardContent
          key={id}
          id={id}
          computer={allTargets.find((x) => x.environmentId === id)?.label ?? text("Computer")}
        />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">
          {text("Open Guard in the Glimmer desktop or mobile app.")}
        </p>
      )}
    </SidebarInset>
  );
}
