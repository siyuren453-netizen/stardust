import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useQuietThreadShell } from "../../state/entities";
import { useAtomValue } from "@effect/atom-react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  remainingPercent,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { PlusIcon, RefreshCwIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { AddProviderInstanceDialog } from "../settings/AddProviderInstanceDialog";
import { SettingsSecondaryNav } from "../shell/secondary/SettingsSecondaryNav";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { WorkspaceThemeCards } from "../settings/WorkspaceThemeCards";
import { PageTopBar } from "../shell/PageTopBar";
import { WorkspaceTag } from "../shell/WorkspaceList";
import { getUsageReturnThreadTarget } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import {
  applyBackupForNextMessage,
  resolveProviderSelectionForEnvironment,
} from "./UsageLimitsCompass";

function AccountMeter({ window }: { readonly window: ServerProviderUsageWindow }) {
  const text = useUiText();
  const value = remainingPercent(window);
  const label =
    window.kind === "session"
      ? text("5 hours")
      : window.kind === "weekly"
        ? text("This week")
        : window.label;
  return (
    <div className="grid min-w-0 flex-1 gap-1 text-xs tabular-nums text-muted-foreground">
      <div className="flex justify-between gap-1">
        <span className="truncate">{label}</span>
        <strong
          className={cn("font-medium text-foreground", value <= 25 && "text-warning-foreground")}
        >
          {value}%
        </strong>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1 overflow-hidden rounded-full bg-foreground/9"
      >
        <div
          className={cn("h-full rounded-full", value <= 25 ? "bg-warning" : "bg-muted-foreground")}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}

export function AccountsAndLimitsPage() {
  const text = useUiText();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const primary = usePrimaryEnvironment();
  const canAdd = useEnvironmentScope(primary?.environmentId ?? null, AuthProvidersManageScope);
  const canSetDefault = useEnvironmentScope(primary?.environmentId ?? null, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(primary?.environmentId ?? null);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders);
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [switchFeedback, setSwitchFeedback] = useState<string | null>(null);
  const accounts = collectLimitAccounts(presentations);
  const groups = new Map<LimitAccount["driver"], LimitAccount[]>();
  for (const account of accounts) {
    const group = groups.get(account.driver);
    if (group) group.push(account);
    else groups.set(account.driver, [account]);
  }
  const target = getUsageReturnThreadTarget();
  const draftTarget =
    target?.kind === "server" ? target.threadRef : target?.kind === "draft" ? target.draftId : null;
  const explicitAccount = useComposerDraftStore((store) =>
    draftTarget ? store.getComposerDraft(draftTarget)?.activeProvider : undefined,
  );
  const threadAccount = useQuietThreadShell(target?.kind === "server" ? target.threadRef : null)
    ?.modelSelection?.instanceId;
  const currentAccount =
    explicitAccount ??
    threadAccount ??
    primary?.serverConfig?.settings.defaultModelSelection?.instanceId;
  const autoSwitchEnabled = [...presentations.values()].some(
    (presentation) => presentation.serverConfig?.settings.codexQuotaPoolEnabled,
  );
  async function refresh() {
    setRefreshing(true);
    await Promise.allSettled(
      [...presentations].flatMap(([environmentId, presentation]) =>
        presentation.connection.phase === "connected"
          ? [
              refreshUsageLimits(environmentId, () =>
                refreshProviders({ environmentId, input: {} }),
              ),
            ]
          : [],
      ),
    );
    setRefreshing(false);
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageTopBar
        title={text("Accounts and limits")}
        tags={
          autoSwitchEnabled ? (
            <WorkspaceTag online>{text("Automatic quota switching is on")}</WorkspaceTag>
          ) : undefined
        }
        actions={
          <>
            <Popover>
              <PopoverTrigger
                render={
                  <Button size="icon-sm" variant="ghost-muted" aria-label={text("Settings")} />
                }
              >
                <SettingsIcon />
              </PopoverTrigger>
              <PopoverPopup align="end" width="sm">
                <SettingsSecondaryNav />
              </PopoverPopup>
            </Popover>
            <Button
              size="compact"
              variant="ghost-muted"
              aria-label={text("Refresh limits")}
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCwIcon />
              <span className="max-sm:sr-only">{text("Refresh limits")}</span>
            </Button>
            <Button
              size="compact"
              variant="ghost-muted"
              disabled={!canAdd || !primary}
              onClick={() => setAdding(true)}
            >
              <PlusIcon />
              {text("Add account")}
            </Button>
          </>
        }
      />
      <div className="@container/accounts flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5.5 py-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-muted-foreground">
            {text("Service accounts")}
          </h2>
          <Link
            to="/usage"
            search={{ details: true }}
            className="text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            {text("Usage details")}
          </Link>
        </div>
        <div className="grid gap-2.5">
          {[...groups].map(([driver, entries]) => {
            const service =
              driver === "claudeAgent"
                ? "Claude Code"
                : driver === "codex"
                  ? "Codex"
                  : driver === "antigravity"
                    ? "Antigravity"
                    : driver;
            const isSelected = (account: LimitAccount) =>
              currentAccount != null &&
              account.instances?.some((instance) => instance.instanceId === currentAccount);
            // A service with one account always runs on it, so it is in use even when the
            // default selection points at another service.
            const currentKey =
              entries.find(isSelected)?.key ?? (entries.length === 1 ? entries[0]!.key : null);
            return (
              <section
                key={driver}
                className="overflow-hidden rounded-rail-item border border-border"
              >
                <h3 className="flex items-center gap-2 border-b border-border bg-foreground/5 px-3.5 py-2.5 text-stardust-body">
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={service}
                    size="compact"
                    showBadge={false}
                  />
                  <strong className="font-semibold">{service}</strong>
                  <span className="text-xs text-muted-foreground">
                    {text("{count} accounts", { count: entries.length })}
                  </span>
                </h3>
                <div className="divide-y divide-border">
                  {entries.map((account) => {
                    const current = account.key === currentKey;
                    const windows = account.limits.windows;
                    const pool = { driver, accounts: [account] };
                    const selection =
                      primary &&
                      canSetDefault &&
                      account.instances?.some(
                        (instance) => instance.environmentId === primary.environmentId,
                      )
                        ? resolveProviderSelectionForEnvironment(
                            pool,
                            primary.environmentId,
                            presentations,
                          )
                        : null;
                    return (
                      <div
                        key={account.key}
                        className={cn(
                          "grid items-center gap-x-3 gap-y-2 px-3.5 py-2.25 @min-[530px]/accounts:grid-cols-[minmax(0,1fr)_minmax(0,260px)_auto]",
                          current && "bg-primary/6",
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-stardust-body font-medium">
                            <span className="truncate">
                              {account.displayName ?? account.email ?? service}
                            </span>
                            {current ? (
                              <WorkspaceTag>{text("Current account")}</WorkspaceTag>
                            ) : null}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {[
                              account.plan,
                              account.email && account.email !== account.displayName
                                ? account.email
                                : undefined,
                              account.sourceLabel,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="flex gap-3">
                          {windows.length ? (
                            windows
                              .slice(0, 2)
                              .map((window) => <AccountMeter key={window.id} window={window} />)
                          ) : (
                            <p className="text-xs text-muted-foreground">{text("No quota data")}</p>
                          )}
                        </div>
                        {current ? (
                          <Button size="compact" variant="secondary" disabled>
                            {text("In use")}
                          </Button>
                        ) : (
                          <Button
                            size="compact"
                            variant="outline"
                            disabled={
                              !account.instances?.length ||
                              (draftTarget === null && selection === null)
                            }
                            onClick={() => {
                              if (draftTarget === null && selection) {
                                updateSettings(
                                  { defaultModelSelection: selection },
                                  {
                                    onSaved: () =>
                                      setSwitchFeedback(
                                        text("Account selected for new conversations"),
                                      ),
                                  },
                                );
                                return;
                              }
                              const result = applyBackupForNextMessage(pool, presentations);
                              setSwitchFeedback(
                                result.applied
                                  ? text("Account selected for the next message")
                                  : text("Account unavailable for the current thread"),
                              );
                            }}
                          >
                            {text("Switch account")}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {accounts.length === 0 ? (
            <p className="rounded-rail-item border border-border px-3.5 py-2.5 text-xs text-muted-foreground">
              {text("No accounts reporting quota yet")}
            </p>
          ) : null}
        </div>
        {switchFeedback ? (
          <p role="status" className="text-xs text-muted-foreground">
            {switchFeedback}
          </p>
        ) : null}
        <WorkspaceThemeCards />
      </div>
      {adding && primary ? (
        <AddProviderInstanceDialog
          open
          environmentId={primary.environmentId}
          environmentLabel={primary.label}
          onOpenChange={setAdding}
        />
      ) : null}
    </div>
  );
}
