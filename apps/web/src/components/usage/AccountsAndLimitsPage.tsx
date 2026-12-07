import "./usagePresentation.css";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useQuietThreadShell } from "../../state/entities";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isProviderAvailable,
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectHttpQuotaSources,
  remainingPercent,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { PlusIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { useMessages } from "gt-react";
import { formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { CustomApiBalanceList, useAutoCustomApiBalances } from "../../custom/CustomApiBalanceCard";
import { CodexAutoSwitchSettingsCard } from "../../custom/CodexAutoSwitchControls";
import { useQuotaPanelText } from "../../custom/i18n/quotaPanelText";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  buildSidebarHttpQuotaCards,
  codexQuotaPool,
  collectCustomApiBalanceProviders,
  orderAccountQuotaWindows,
} from "./quotaTopbarModel";
import { resolveAccountUnavailableReason } from "./quotaPanelPresentation";
import { quotaPlanLabel, summaryQuotaWindowLabel } from "./usageQuotaPresentation";
import { HttpQuotaSourceCards } from "./UsageLimitsPooled";
import { useQuotaRefresh } from "./useQuotaRefresh";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { AddProviderInstanceDialog } from "../settings/AddProviderInstanceDialog";
import { PageTopBar } from "../shell/PageTopBar";
import { getUsageReturnThreadTarget } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import {
  applyBackupForNextMessage,
  resolveProviderSelectionForEnvironment,
} from "./UsageLimitsCompass";

type AccountRow = Pick<
  LimitAccount,
  "key" | "driver" | "instances" | "displayName" | "email" | "plan" | "sourceLabel"
> & {
  readonly limits?: ServerProviderUsageLimits | undefined;
  readonly provider?: ServerProvider;
};

function collectAccountRows(
  presentations: Parameters<typeof collectLimitAccounts>[0],
): AccountRow[] {
  const accounts = collectLimitAccounts(presentations);
  const providers = new Map<string, { environmentId: EnvironmentId; provider: ServerProvider }>(
    [...presentations].flatMap(([environmentId, presentation]) =>
      (presentation.serverConfig?.providers ?? []).map(
        (provider) =>
          [`${environmentId}:${provider.instanceId}`, { environmentId, provider }] as const,
      ),
    ),
  );
  const represented = new Set<string>();
  const rows: AccountRow[] = accounts.map((account) => {
    for (const instance of account.instances ?? []) {
      represented.add(`${instance.environmentId}:${instance.instanceId}`);
    }
    const provider = providers.get(account.key)?.provider;
    return provider ? { ...account, provider } : account;
  });
  for (const [key, { environmentId, provider }] of providers) {
    if (represented.has(key) || !provider.enabled || !provider.installed) continue;
    if (
      !provider.usageLimits &&
      !["codex", "claudeAgent", "antigravity", "cursor", "grok"].includes(provider.driver)
    )
      continue;
    rows.push({
      key,
      driver: provider.driver,
      instances: [{ environmentId, instanceId: provider.instanceId }],
      displayName: provider.displayName ?? null,
      email: provider.auth.email,
      plan: provider.auth.label,
      sourceLabel:
        presentations.size > 1
          ? (presentations.get(environmentId)?.entry.target.label ?? null)
          : null,
      limits: provider.usageLimits,
      provider,
    });
  }
  return rows;
}

function AccountMeter({ window }: { readonly window: ServerProviderUsageWindow }) {
  const { t } = useQuotaPanelText();
  const value = remainingPercent(window);
  const label = summaryQuotaWindowLabel(window, t);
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
  const messages = useMessages();
  const { t: quotaText } = useQuotaPanelText();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const primary = usePrimaryEnvironment();
  const canAdd = useEnvironmentScope(primary?.environmentId ?? null, AuthProvidersManageScope);
  const canSetDefault = useEnvironmentScope(primary?.environmentId ?? null, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(primary?.environmentId ?? null);
  const { refresh, refreshing, failed } = useQuotaRefresh();
  const [adding, setAdding] = useState(false);
  const [switchFeedback, setSwitchFeedback] = useState<string | null>(null);
  const accounts = collectAccountRows(presentations);
  const groups = new Map<AccountRow["driver"], AccountRow[]>();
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
  const environmentId =
    target?.kind === "server" ? target.threadRef.environmentId : (primary?.environmentId ?? null);
  const codexPool = codexQuotaPool(presentations, environmentId, currentAccount, now);
  const codexEnvironmentId = codexPool?.account.instances[0]?.environmentId ?? null;
  const canSetCodexPool = useEnvironmentScope(codexEnvironmentId, AuthSettingsWriteScope);
  const updateCodexPool = useUpdateEnvironmentSettings(codexEnvironmentId);
  const httpSources = collectHttpQuotaSources(presentations);
  const balances = collectCustomApiBalanceProviders(presentations, environmentId);
  const balanceSummary = useAutoCustomApiBalances(balances);
  const canRefresh = [...presentations].some(
    ([id, presentation]) =>
      presentation.connection.phase === "connected" &&
      readEnvironmentScope(id, AuthProvidersManageScope),
  );
  const httpFailures = buildSidebarHttpQuotaCards(presentations, now).filter(
    (card) => card.error && !httpSources.some((source) => `custom:${source.key}` === card.id),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageTopBar
        title={text("Accounts and limits")}
        actions={
          <>
            <Button
              size="compact"
              variant="ghost-muted"
              aria-label={text("Refresh limits")}
              disabled={
                (!canRefresh && balances.length === 0) || refreshing || balanceSummary.checking
              }
              onClick={() => {
                void refresh();
                balanceSummary.refresh();
              }}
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
            className="inline-flex min-h-7 items-center rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-accent/50 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {text("Usage details")}
          </Link>
        </div>
        {failed ? (
          <p role="status" className="text-xs text-muted-foreground">
            {text("Quota refresh failed; keeping previous data.")}
          </p>
        ) : null}
        <div className="grid gap-2.5">
          {[...groups].map(([driver, entries]) => {
            const service =
              driver === "antigravity" ? "Gemini" : (PROVIDER_DISPLAY_NAMES[driver] ?? driver);
            const isSelected = (account: AccountRow) =>
              currentAccount != null &&
              account.instances?.some(
                (instance) =>
                  instance.instanceId === currentAccount &&
                  instance.environmentId === environmentId,
              );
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
                    const windows = orderAccountQuotaWindows(driver, account.limits?.windows ?? []);
                    const unavailable = resolveAccountUnavailableReason({
                      limits: account.limits,
                      authStatus: account.provider?.auth.status,
                      available: account.provider
                        ? isProviderAvailable(account.provider)
                        : undefined,
                      message: account.provider?.message,
                      unavailableReason: account.provider?.unavailableReason,
                    });
                    const quotaFailed = account.limits?.unavailable?.reason === "probeFailed";
                    const reason = unavailable ? quotaText(unavailable.key) : text("No quota data");
                    const rawReason =
                      unavailable?.rawDetail ?? account.limits?.unavailable?.message;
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
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {[
                              account.plan ? quotaPlanLabel(account.plan, text) : undefined,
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
                          {windows.length && !unavailable && !quotaFailed ? (
                            windows
                              .slice(0, 2)
                              .map((window) => <AccountMeter key={window.id} window={window} />)
                          ) : (
                            <div className="min-w-0 text-xs text-muted-foreground">
                              <p>{quotaFailed ? text("Quota read failed") : reason}</p>
                              {rawReason ? (
                                <p className="mt-1 break-words">
                                  {formatUsageErrorForClient(rawReason, messages)}
                                </p>
                              ) : quotaFailed && unavailable ? (
                                <p className="mt-1">{reason}</p>
                              ) : null}
                            </div>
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
        {codexPool ? (
          <CodexAutoSwitchSettingsCard
            settings={codexPool.settings}
            providers={codexPool.accounts.map(({ provider }) => provider)}
            canWriteSettings={canSetCodexPool && codexPool.account.connected}
            onUpdate={updateCodexPool}
          />
        ) : null}
        <HttpQuotaSourceCards sources={httpSources} now={now} />
        {httpFailures.map((source) => (
          <section key={source.id} className="rounded-rail-item border border-border px-4 py-3">
            <h2 className="text-sm font-semibold">{source.label}</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {text("Quota read failed")} ·{" "}
              {formatUsageErrorForClient(source.error ?? "", messages)}
            </p>
          </section>
        ))}
        {balances.length ? <CustomApiBalanceList providers={balances} /> : null}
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
