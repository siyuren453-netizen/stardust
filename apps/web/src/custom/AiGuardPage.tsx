import { useLocale } from "gt-react";
import { useRef, useState, useSyncExternalStore } from "react";
import {
  ChevronDownIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldAlertIcon,
  CopyIcon,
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
  type GuardController,
  type GuardForm,
  type GuardView,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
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
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm font-normal text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-inset focus:ring-ring/20";
function Meter({ w, label }: { w?: GuardWindow | undefined; label: string }) {
  const text = guardText(useLocale());
  const passed = useDeadlinePassed(w?.resetsAt ? Date.parse(w.resetsAt) : null);
  const n = w ? guardRemaining(w, passed) : null;
  return (
    <div className="min-w-0" aria-label={w ? guardDate(w.resetsAt) : text("No quota information")}>
      <div className={line + " mb-1.5 text-xs"}>
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold tabular-nums">
          {!w ? "–" : n === null ? text("Refresh due") : `${n}%`}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
        {n !== null ? (
          <div
            className={"h-full rounded-full " + (n <= 10 ? "bg-destructive" : "bg-(--glimmer-ok)")}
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
  const summary = guardSummary(data, state.statusStale);
  return (
    <div className="flex flex-col gap-6">
      <div className={line}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold tracking-tight">{text("Remaining quota")}</h2>
          {state.updatedAt ? (
            <span className="text-xs text-muted-foreground">
              {text("Synced {time}", {
                time: new Date(state.updatedAt).toTimeString().slice(0, 5),
              })}
            </span>
          ) : null}
        </div>
        <Button variant="ghost-muted" size="sm" onClick={() => c.tab("guards")}>
          {summary.ok ? (
            <ShieldCheckIcon className="text-(--glimmer-ok-text)" />
          ) : (
            <ShieldAlertIcon className="text-destructive" />
          )}
          {summary.text}
        </Button>
      </div>
      {guardGroups.map((id) => {
        const accounts = data.accounts.filter((a) => a.provider === id);
        if (!accounts.length) return null;
        return (
          <section key={id} className="space-y-2.5">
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
                  disabled={state.busy || data.busy || state.statusStale}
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
                    <div className="flex items-center gap-2 px-4 py-4 hover:bg-muted/30">
                      <button
                        type="button"
                        className="grid min-w-0 flex-1 cursor-pointer items-center grid-cols-2 gap-x-6 gap-y-3 text-left @xl/guard:grid-cols-[minmax(0,2fr)_1fr_1fr]"
                        aria-expanded={open}
                        onClick={() => c.toggleAccount(a.id)}
                      >
                        <div className="col-span-2 min-w-0 @xl/guard:col-span-1">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Provider id={a.provider} />
                            <span className="min-w-0 wrap-anywhere">{name}</span>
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
                      <div className="space-y-4 px-4 pb-4">
                        <Pairs
                          rows={accountDetails(a, {
                            title: name,
                            plan: true,
                            resets: false,
                            status: issue,
                          })}
                        />
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                          {entry ? (
                            <LoginActions entry={entry} c={c} copied={state.copied} />
                          ) : null}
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
                              disabled={!a.ready || state.busy || state.statusStale}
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
                              disabled={
                                !warmAvailable(a) || state.busy || data.busy || state.statusStale
                              }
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
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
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
            " w-full cursor-pointer flex-wrap bg-muted/20 px-4 py-3 text-left text-sm hover:bg-muted/40 @lg/guard:px-5"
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
  return (
    <>
      <div className={line + " flex-wrap"}>
        <h2 className="flex items-baseline gap-2 text-lg font-semibold tracking-tight">
          {text("Saved logins")}
          <span className="text-sm font-normal text-muted-foreground tabular-nums">
            {saved.length}
          </span>
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => c.form({ kind: "saveLogin" })}>
            <PlusIcon />
            {text("Add login")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => c.form({ kind: "importLogins", computer })}
          >
            <UploadIcon />
            {text("Import passwords")}
          </Button>
        </div>
      </div>
      {saved.length ? (
        <Card>
          {saved.map(({ entry, provider, title, hint }) => (
            <div key={entry.id} className={line + " flex-wrap px-4 py-3"}>
              <div className="flex min-w-0 basis-full items-center gap-3 @3xl/guard:flex-1">
                {provider ? (
                  <Provider id={provider} />
                ) : (
                  <KeyRoundIcon className="size-5 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{title}</div>
                  {hint ? (
                    <div className="mt-1 truncate text-xs text-muted-foreground">{hint}</div>
                  ) : null}
                </div>
                {!entry.hasPassword ? (
                  <span className="text-xs text-(--glimmer-warn)">{text("No password saved")}</span>
                ) : null}
              </div>
              <LoginActions entry={entry} c={c} copied={state.copied} />
              <div className="flex items-center gap-1">
                <Button variant="ghost-muted" size="sm" onClick={() => void c.editLogin(entry)}>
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
            </div>
          ))}
        </Card>
      ) : null}
      {available.length ? (
        <section className="space-y-2.5">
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
      <div className={line + " mt-2 flex-wrap border-t pt-4"}>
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
                <label className="grid gap-2 rounded-lg border border-dashed bg-muted/20 p-4 text-sm">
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
    createGuardView(
      async (op, body, signal) => {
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
          throw Error(
            text("Update and restart Glimmer on the selected computer to refresh quotas."),
          );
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
      },
      text,
      subscribeGuardNetwork,
    ),
  );
  const state = useSyncExternalStore(c.subscribe, c.snapshot);
  const { data } = state;
  const props = data ? { data, state, c } : null;
  return (
    <ScrollArea className="min-h-0 flex-1" observeContent>
      <WorkspacePageContainer width="wide" className="@container/guard gap-5 px-4 pt-4 @lg:pt-5">
        <div className={line + " min-w-0 flex-wrap border-b border-border/70 pb-4"}>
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
