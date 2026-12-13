import { useLocale } from "gt-react";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ChevronDownIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldAlertIcon,
  CopyIcon,
  ArrowUpRightIcon,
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
  guardLogKinds,
  guardRemaining,
  guardSlotLabel,
  guardSummary,
  guardTabs,
  slotDetails,
  warmAvailable,
  warmLabel,
  warmResult,
  type GuardBrand,
  type GuardLogin,
  type GuardController,
  type GuardForm,
  type GuardOverview,
  type GuardView,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import antigravityLogo from "../../../mobile/assets/antigravity.png";
import { ClaudeAI, OpenAI } from "../components/Icons";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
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
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useCustomText } from "./i18n/customText";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { fetchWebCustomApi, resolveWebCustomApiTarget } from "./customHttpClient";

export function isGuardHost() {
  return isElectron;
}
type Controls = { c: GuardController; state: GuardView; data: GuardOverview };
const line = "flex items-center justify-between gap-3";
const title = "text-sm font-medium";
const fieldClass = "h-8 min-w-0 rounded-lg border bg-background px-2 text-sm";
function Card({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border bg-card text-card-foreground">
      {children}
    </div>
  );
}
function Pairs({ rows }: { rows: string[][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
      {rows.map(([key, value]) => (
        <div key={key} className={line}>
          <dt className="shrink-0 text-muted-foreground">{key}</dt>
          <dd className="text-right wrap-anywhere select-text">{value || "–"}</dd>
        </div>
      ))}
    </dl>
  );
}
function Provider({ id }: { id: GuardBrand }) {
  if (id === "codex") return <OpenAI className="size-5 shrink-0" />;
  if (id === "claude") return <ClaudeAI className="size-5 shrink-0" />;
  if (id === "antigravity") return <img src={antigravityLogo} alt="" className="size-5 shrink-0" />;
  return (
    <svg viewBox="0 0 263 300" fill="currentColor" className="size-5 shrink-0" aria-hidden>
      <path d="M1.84577e-10 100.797V38.6224C1.88813e-05 35.8899 1.45777 33.365 3.82414 31.9988L57.6539 0.920185C60.0203 -0.446051 62.9358 -0.446051 65.3022 0.920185L119.132 31.9988C121.498 33.3651 122.956 35.8899 122.956 38.6224V70.375C123.192 80.9262 128.769 91.103 138.577 96.7655C148.384 102.428 159.986 102.169 169.242 97.0979L196.74 81.2217C199.107 79.8554 202.022 79.8554 204.388 81.2217L258.218 112.3C260.585 113.667 262.042 116.191 262.042 118.924V181.081C262.042 183.814 260.585 186.339 258.218 187.705L204.388 218.783C202.022 220.15 199.107 220.15 196.74 218.783L169.464 203.036C160.173 197.847 148.465 197.536 138.579 203.244C128.772 208.906 123.195 219.083 122.959 229.634V261.378C122.959 264.111 121.501 266.635 119.135 268.002L65.3048 299.08C62.9384 300.447 60.0229 300.447 57.6566 299.08L3.82673 268.002C1.46036 266.635 0.00260562 264.111 0.00260562 261.378V199.221C0.0026245 196.488 1.46038 193.963 3.82675 192.597L57.6565 161.519C60.0229 160.152 62.9384 160.152 65.3048 161.519L92.8656 177.431C102.11 182.467 113.679 182.711 123.463 177.062C133.349 171.355 138.934 161.06 139.086 150.419C138.85 139.868 133.274 128.601 123.466 122.938C113.658 117.276 102.056 117.534 92.8007 122.606L65.1758 138.645C62.7991 140.025 59.8649 140.024 57.4894 138.642L3.80216 107.407C1.44816 106.038 -1.88809e-05 103.52 1.84577e-10 100.797Z" />
    </svg>
  );
}
function Meter({ w, label }: { w?: GuardWindow | undefined; label: string }) {
  const text = guardText(useLocale());
  const passed = useDeadlinePassed(w?.resetsAt ? Date.parse(w.resetsAt) : null);
  if (!w) return <span className="text-xs text-muted-foreground">–</span>;
  const n = guardRemaining(w, passed);
  return (
    <div className="min-w-0" aria-label={n === null ? text("Refresh due") : guardDate(w.resetsAt)}>
      <div className={line + " mb-1.5 text-xs"}>
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{n === null ? text("Refresh due") : `${n}%`}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        {n !== null ? (
          <div
            className={"h-full rounded-full " + (n <= 10 ? "bg-destructive" : "bg-foreground/60")}
            style={{ width: n + "%" }}
          />
        ) : null}
      </div>
    </div>
  );
}
function LoginActions({
  entry,
  c,
  copied,
}: {
  entry: GuardLogin;
  c: GuardController;
  copied: GuardView["copied"];
}) {
  const text = guardText(useLocale());
  return (
    <div className="flex flex-wrap items-center gap-1">
      {loginActions(entry, copied).map(({ field, label }) => (
        <Button
          key={field}
          size="sm"
          variant="ghost-muted"
          onClick={() =>
            void c.copyLogin(entry, field, (value) => navigator.clipboard.writeText(value))
          }
        >
          <CopyIcon />
          {label}
        </Button>
      ))}
      {!entry.hasPassword ? (
        <Button variant="outline" size="sm" onClick={() => void c.editLogin(entry, "addPassword")}>
          {text("Add password")}
        </Button>
      ) : null}
    </div>
  );
}
function Accounts({ c, data, state }: Controls) {
  const text = guardText(useLocale());
  const summary = guardSummary(data);
  return (
    <div className="flex flex-col gap-5">
      <div className={line}>
        <Button variant="ghost-muted" size="sm" onClick={() => c.tab("guards")}>
          {summary.ok ? (
            <ShieldCheckIcon className="text-(--glimmer-ok)" />
          ) : (
            <ShieldAlertIcon className="text-destructive" />
          )}
          {summary.text}
        </Button>
        <span className="text-xs text-muted-foreground">{text("Remaining quota")}</span>
      </div>
      {guardGroups.map((id) => {
        const accounts = data.accounts.filter((a) => a.provider === id);
        if (!accounts.length) return null;
        return (
          <section key={id} className="space-y-2">
            <div className={line + " min-h-8"}>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Provider id={id} />
                {guardBrands[id]}
                <span className="font-normal text-muted-foreground">{accounts.length}</span>
              </h2>
              {id === "codex" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={state.busy || data.busy}
                  onClick={() => c.warm("all")}
                >
                  {data.busy ? text("Warming up…") : text("Warm up all")}
                </Button>
              ) : null}
            </div>
            <Card>
              {accounts.map((a) => {
                const open = !state.collapsedAccounts.has(a.id),
                  entry = data.codes.find((x) => x.account === a.ref),
                  issue = guardIssue(a),
                  name = data.notes[a.id]?.trim() || accountTitle(a);
                return (
                  <div key={a.id}>
                    <div className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
                      <button
                        type="button"
                        className="grid min-w-0 flex-1 cursor-pointer items-center gap-x-5 gap-y-2 text-left @xl/guard:grid-cols-[minmax(0,2fr)_1fr_1fr]"
                        aria-expanded={open}
                        onClick={() => c.toggleAccount(a.id)}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Provider id={a.provider} />
                            <span className="min-w-0 truncate">{name}</span>
                          </div>
                          <div className="mt-1 truncate text-xs text-muted-foreground">
                            {[
                              a.plan,
                              a.slot?.country?.split(" · ")[0],
                              a.tickets != null
                                ? text("{count} reset tickets", { count: a.tickets })
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            {issue ? (
                              <span className="ml-2 text-(--glimmer-warn)">{issue}</span>
                            ) : null}
                          </div>
                        </div>
                        <Meter label={text("5 hours")} w={a.five} />
                        <Meter label={text("7 days")} w={a.week} />
                      </button>
                      <Button
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label={open ? text("Collapse details") : text("Expand details")}
                        aria-expanded={open}
                        onClick={() => c.toggleAccount(a.id)}
                      >
                        <ChevronDownIcon className={open ? "rotate-180" : ""} />
                      </Button>
                    </div>
                    {open ? (
                      <div className="space-y-3 border-t bg-muted/30 p-4">
                        {entry ? <LoginActions entry={entry} c={c} copied={state.copied} /> : null}
                        <Pairs
                          rows={accountDetails(a, {
                            title: name,
                            plan: true,
                            resets: false,
                            status: issue,
                          })}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => c.form({ kind: "note", account: a })}
                          >
                            {text("Edit note")}
                          </Button>
                          {entry ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void c.editLogin(entry)}
                            >
                              {text("Edit login")}
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => c.form({ kind: "saveLogin", account: a })}
                            >
                              {text("Save login")}
                            </Button>
                          )}
                          {a.slot ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!a.ready || state.busy}
                              onClick={() => {
                                if (a.slot) c.browser(a.slot);
                              }}
                            >
                              {text("Isolated browser")}
                              <ArrowUpRightIcon />
                            </Button>
                          ) : null}
                          {id === "codex" ? (
                            <Button
                              size="sm"
                              disabled={!warmAvailable(a) || state.busy}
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
              })}
            </Card>
          </section>
        );
      })}
      {!data.accounts.length ? (
        <p className="text-muted-foreground">{text("No accounts")}</p>
      ) : null}
    </div>
  );
}
function Guards({ c, data, state }: Controls) {
  const text = guardText(useLocale());
  const g = data.guards.find((x) => x.id === state.selected);
  const channels =
    state.selected === "codex"
      ? (["connections", "blocked", "events"] as const)
      : (["connections", "blocked", "checks", "incidents"] as const);
  return (
    <>
      <div className={line + " flex-wrap"}>
        <div className="flex gap-1">
          {data.guards.map((x) => (
            <Button
              key={x.id}
              size="sm"
              variant={x.id === state.selected ? "secondary" : "ghost-muted"}
              onClick={() => c.guard(x.id)}
            >
              {x.name}
            </Button>
          ))}
        </div>
        <Button size="sm" variant="outline" disabled={state.busy} onClick={c.probe}>
          {text("Refresh checks")}
        </Button>
      </div>
      <div className="space-y-2">
        <div className="text-xs text-muted-foreground">
          {data.gateway ? text("Gateway online") : text("Gateway offline")} ·{" "}
          {g?.online ? text("Blocked {count}", { count: g.blocked ?? 0 }) : text("Guard offline")}
        </div>
        <Card>
          {g?.slots.map((s) => (
            <div key={s.id}>
              <button
                type="button"
                className={line + " w-full cursor-pointer p-4 text-sm hover:bg-muted/40"}
                onClick={() => c.expand(String(s.id))}
              >
                <span className="shrink-0">{text("Slot {id}", { id: s.id })}</span>
                <span className="min-w-0 flex-1 truncate text-left">
                  {s.ip || text("Not verified")} · {s.country} · {s.node}
                </span>
                <span className="shrink-0 text-xs">{guardSlotLabel(s)}</span>
                <ChevronDownIcon className="size-4" />
              </button>
              {state.expanded === String(s.id) ? (
                <div className="space-y-4 bg-muted/30 p-4">
                  <Pairs rows={slotDetails(s)} />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!s.ready || state.busy}
                      onClick={() => c.browser(s)}
                    >
                      {text("Isolated browser")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!s.ip}
                      onClick={() => c.form({ kind: "adopt", slot: s })}
                    >
                      {text("Use this exit")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => c.form({ kind: "edit", slot: s })}
                    >
                      {text("Edit policy")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </Card>
      </div>
      <div className="space-y-3">
        <div className={line}>
          <h2 className={title}>{text("Live logs")}</h2>
          <div className="flex gap-1">
            {channels.map((k) => (
              <Button
                key={k}
                size="xs"
                variant={state.channel === k ? "secondary" : "ghost-muted"}
                onClick={() => c.guard(state.selected, k)}
              >
                {guardLogKinds[k]}
              </Button>
            ))}
          </div>
        </div>
        <Card>
          {state.logs.length ? (
            state.logs.map((l) => (
              <div
                key={[l.at, l.slot, l.target, l.result, l.ms, l.reason].join(":")}
                className={line + " px-4 py-2 text-xs"}
              >
                <span className="text-muted-foreground">
                  {guardDate(l.at)} ·{" "}
                  {text("Slot {id}", { id: l.slot ?? state.selected.slice(-1) })}
                </span>
                <span className="flex-1 wrap-anywhere">
                  {l.target} {l.result} {l.reason}
                </span>
                <span>{l.ms != null ? l.ms + " ms" : ""}</span>
              </div>
            ))
          ) : (
            <p className="p-4 text-sm text-muted-foreground">{text("No records")}</p>
          )}
        </Card>
      </div>
    </>
  );
}
function Warm({ c, state, data }: Controls) {
  const text = guardText(useLocale());
  const busy = state.busy || data.busy;
  return (
    <>
      <div className={line + " flex-wrap"}>
        <h2 className={title}>{guardWarmModel}</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost-muted"
            size="sm"
            onClick={() => c.form({ kind: "config", settings: data.config })}
          >
            {text("Schedule and reminders")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => c.warm("all", undefined, true)}
          >
            {text("Dry run")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => c.warm("cold")}>
            {text("Warm up cold accounts only")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => c.warm("all")}>
            {text("Warm up all")}
          </Button>
        </div>
      </div>
      <Card>
        {data.accounts
          .filter((a) => a.provider === "codex")
          .map((a) => (
            <div key={a.id} className={line + " px-4 py-3 text-sm"}>
              <Provider id={a.provider} />
              <span className="min-w-0 flex-1 truncate">{accountTitle(a)}</span>
              <span className="text-xs text-muted-foreground">{a.state}</span>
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
          data.history.map((x) => (
            <div
              key={[x.at, x.account, x.mode, x.status].join(":")}
              className={line + " px-4 py-2 text-xs"}
            >
              <span className="shrink-0 text-muted-foreground">
                {guardDate(x.at)} · {warmLabel(x)}
              </span>
              <span className="flex-1 truncate">{x.account}</span>
              <span>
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
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => c.form({ kind: "saveLogin" })}>
          {text("Add login")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => c.form({ kind: "importLogins", computer })}
        >
          {text("Import passwords")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => c.form({ kind: "export" })}>
          {text("Encrypted backup")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => c.form({ kind: "import" })}>
          {text("Restore backup")}
        </Button>
      </div>
      {saved.length ? (
        <Card>
          {saved.map(({ entry, provider, title, hint }) => (
            <div key={entry.id} className={line + " flex-wrap px-4 py-3"}>
              {provider ? <Provider id={provider} /> : null}
              <div className="min-w-32 flex-1">
                <div className="truncate text-sm font-medium">{title}</div>
                {hint ? (
                  <div className="mt-1 truncate text-xs text-muted-foreground">{hint}</div>
                ) : null}
              </div>
              {!entry.hasPassword ? (
                <span className="text-xs text-(--glimmer-warn)">{text("No password saved")}</span>
              ) : null}
              <LoginActions entry={entry} c={c} copied={state.copied} />
              <Button variant="outline" size="sm" onClick={() => void c.editLogin(entry)}>
                {text("Edit")}
              </Button>
              <Button
                variant="ghost-destructive"
                size="sm"
                onClick={() => c.form({ kind: "remove", entry })}
              >
                {text("Delete")}
              </Button>
            </div>
          ))}
        </Card>
      ) : null}
      {available.length ? (
        <section className="space-y-2">
          <h2 className={title}>{text("Accounts without saved logins")}</h2>
          <Card>
            {available.map(({ account, title }) => (
              <div className={line + " px-4 py-3"} key={account.id}>
                <Provider id={account.provider} />
                <span className="min-w-0 flex-1 truncate text-sm">{title}</span>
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
        </section>
      ) : null}
      {!saved.length && !available.length ? (
        <p className="text-sm text-muted-foreground">
          {text("Save your username, password and two-step verification key here.")}
        </p>
      ) : null}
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
      <DialogPopup {...(passwordOnly ? { initialFocus: passwordRef } : {})}>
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
                <label className={line + " text-sm"}>
                  {text("Choose CSV file")}
                  <input
                    type="file"
                    className="max-w-56"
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
                className={form.kind === "saveLogin" ? "grid gap-1.5 text-sm" : line + " text-sm"}
              >
                {f.label}
                {f.type === "file" ? (
                  <input
                    type="file"
                    className="max-w-56"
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
                  <select
                    className={fieldClass}
                    value={fields[f.key] ?? f.options[0]}
                    onChange={(e) => update(f.key, e.target.value)}
                  >
                    {f.options.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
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
  const [c] = useState(() =>
    createGuardView(async (op, body, signal) => {
      const target = op === "importLogins" ? resolveWebCustomApiTarget(id) : undefined;
      if (
        target &&
        !(target.isPrimaryTarget && !target.httpBaseUrl) &&
        !guardImportConnectionAllowed(target.httpBaseUrl ?? "")
      )
        throw Error(text("Import on the host computer or use an encrypted connection."));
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
        throw Error(text("Update and restart Glimmer on this computer to import passwords."));
      if (op === "importLogins" && response.status === 400)
        throw Error(
          text("Could not import passwords. Check the accounts and select the file again."),
        );
      if (op === "refreshQuotas" && response.status === 404)
        throw Error(text("Update and restart Glimmer on the selected computer to refresh quotas."));
      if (!response.ok)
        throw Error(
          response.status === 403
            ? text("This connection does not have administrator access.")
            : response.status === 400
              ? op === "saveLogin"
                ? text("Check the login, two-step verification key and interval.")
                : text("Check the input, exit status or backup passphrase.")
              : text("Check Glimmer and the guard service on the selected computer."),
        );
      return response.json();
    }, text),
  );
  const state = useSyncExternalStore(c.subscribe, c.snapshot);
  const { data } = state;
  const props = data ? { data, state, c } : null;
  return (
    <ScrollArea className="min-h-0 flex-1" observeContent>
      <WorkspacePageContainer width="wide" className="@container/guard gap-4">
        <div className={line}>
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
            <RefreshCwIcon className={state.refreshingQuotas ? "animate-spin" : undefined} />
          </Button>
        </div>
        {state.error && !state.form ? (
          <div role="alert" className="text-sm text-destructive">
            {state.error}
          </div>
        ) : null}
        {state.message ? (
          <p role="status" className="text-sm text-muted-foreground select-text">
            {state.message}
          </p>
        ) : null}
        {props ? (
          state.tab === "accounts" ? (
            <Accounts {...props} />
          ) : state.tab === "guards" ? (
            <Guards {...props} />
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
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="text-sm font-medium">{t("AI Guard")}</h1>
        {allTargets.length > 1 ? (
          <select
            className="max-w-48 rounded-md bg-transparent text-xs text-muted-foreground [-webkit-app-region:no-drag]"
            aria-label={text("Computer")}
            value={id ?? ""}
            onChange={(e) => select(EnvironmentId.make(e.target.value))}
          >
            {allTargets.map((x) => (
              <option value={x.environmentId} key={x.environmentId}>
                {x.label}
              </option>
            ))}
          </select>
        ) : null}
      </WorkspacePageHeader>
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
