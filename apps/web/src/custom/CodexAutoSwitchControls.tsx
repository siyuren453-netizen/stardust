import {
  resolveProviderInstanceEnabled,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { ArrowRightLeftIcon, LockIcon, UnlockIcon } from "lucide-react";

import { FoldedSettingsSection } from "../components/settings/FoldedSettingsSection";
import { SettingsRow } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Separator } from "../components/ui/separator";
import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import {
  CODEX_AUTO_SWITCH_THRESHOLDS,
  evaluateCodexAccountHealth,
  isCodexInstanceInPool,
  setCodexAutoSwitchEnabled,
  setCodexAutoSwitchPoolInstanceIds,
  setCodexAutoSwitchStrategy,
  setCodexAutoSwitchThreshold,
  toggleCodexAutoSwitchLocked,
  toggleCodexAutoSwitchPoolInstance,
  useCodexAutoSwitchConfig,
  useCodexAutoSwitchThreadLocked,
  type CodexAccountQuotaHealth,
  type CodexAutoSwitchStrategy,
  type CodexWindowQuota,
} from "./codexAutoSwitch";
import { useCodexSwitchText, type CodexSwitchCopyKey } from "./i18n/codexSwitchText";

function formatResetDuration(
  ms: number,
  t: (key: CodexSwitchCopyKey, values?: Readonly<Record<string, unknown>>) => string,
): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return t("<1m");
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? t("{days}d {hours}h", { days, hours }) : t("{days}d", { days });
  }
  if (hours > 0) {
    return minutes > 0 ? t("{hours}h {minutes}m", { hours, minutes }) : t("{hours}h", { hours });
  }
  return t("{minutes}m", { minutes });
}

function quotaFillClass(window: CodexWindowQuota, thresholdPercent: number): string {
  if (window.exhausted || window.usedPercent >= 95) return "bg-destructive";
  if (window.usedPercent >= thresholdPercent) return "bg-warning";
  return "bg-primary";
}

export function QuotaWindowMeter({
  label,
  window,
  thresholdPercent,
}: {
  readonly label: string;
  readonly window: CodexWindowQuota | null;
  readonly thresholdPercent: number;
}) {
  const t = useCodexSwitchText();
  if (window === null) return null;
  const resetHint =
    window.resetsInMs !== null
      ? t("Resets in {duration}", { duration: formatResetDuration(window.resetsInMs, t) })
      : null;

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2 text-2xs tabular-nums">
        <span className="text-muted-foreground">
          {label}
          {resetHint ? <span className="ml-1 opacity-75">· {resetHint}</span> : null}
        </span>
        <span
          className={cn(
            "font-medium",
            window.exhausted
              ? "text-destructive-foreground"
              : window.usedPercent >= thresholdPercent
                ? "text-warning-foreground"
                : "text-foreground",
          )}
        >
          {window.remainingPercent}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none",
            quotaFillClass(window, thresholdPercent),
          )}
          style={{ width: `${window.remainingPercent}%` }}
        />
      </div>
    </div>
  );
}

function CodexAccountPoolList({
  accounts,
  activeInstanceId,
  poolInstanceIds,
  thresholdPercent,
  allEnabledCodexIds,
}: {
  readonly accounts: ReadonlyArray<CodexAccountQuotaHealth>;
  readonly activeInstanceId?: ProviderInstanceId | null;
  readonly poolInstanceIds: readonly string[];
  readonly thresholdPercent: number;
  readonly allEnabledCodexIds: readonly string[];
}) {
  const t = useCodexSwitchText();
  if (accounts.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("No enabled Codex accounts found.")}</p>;
  }

  return (
    <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
      {accounts.map((account) => {
        const checked = isCodexInstanceInPool(account.instanceId, poolInstanceIds);
        const isActive = activeInstanceId === account.instanceId;
        return (
          <li
            key={account.instanceId}
            className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-muted/25 px-2 py-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <Checkbox
                  checked={checked}
                  onCheckedChange={() =>
                    toggleCodexAutoSwitchPoolInstance(account.instanceId, allEnabledCodexIds)
                  }
                />
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {account.label}
                </span>
              </label>
              <div className="flex shrink-0 items-center gap-1">
                {isActive ? (
                  <Badge size="sm" variant="secondary">
                    {t("Active")}
                  </Badge>
                ) : null}
                {account.exhausted ? (
                  <Badge size="sm" variant="error">
                    {t("Exhausted")}
                  </Badge>
                ) : !account.available ? (
                  <Badge size="sm" variant="warning">
                    {t("Unavailable")}
                  </Badge>
                ) : null}
              </div>
            </div>
            {account.session !== null || account.weekly !== null ? (
              <div className="grid grid-cols-1 gap-1.5 pl-6">
                <QuotaWindowMeter
                  label={t("5h")}
                  window={account.session}
                  thresholdPercent={thresholdPercent}
                />
                <QuotaWindowMeter
                  label={t("Weekly")}
                  window={account.weekly}
                  thresholdPercent={thresholdPercent}
                />
              </div>
            ) : (
              <p className="pl-6 text-2xs text-muted-foreground">{t("No quota data")}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function CodexAutoSwitchCapsule({
  providers,
  activeInstanceId,
  threadKey,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly activeInstanceId: ProviderInstanceId | null;
  readonly threadKey: string;
}) {
  const t = useCodexSwitchText();
  const config = useCodexAutoSwitchConfig();
  const locked = useCodexAutoSwitchThreadLocked(threadKey);

  const codexProviders = providers.filter(
    (provider) => provider.driver === "codex" && provider.enabled,
  );
  // Stay invisible on single-account setups to keep the composer distraction-free.
  if (codexProviders.length < 2) {
    return null;
  }

  const accounts = codexProviders.map((provider) =>
    evaluateCodexAccountHealth(provider, config.switchThresholdPercent),
  );
  const allEnabledCodexIds = codexProviders.map((provider) => provider.instanceId);
  const activeAccount =
    activeInstanceId === null
      ? null
      : (accounts.find((entry) => entry.instanceId === activeInstanceId) ?? null);
  const selectedPoolCount =
    config.poolInstanceIds.length === 0
      ? allEnabledCodexIds.length
      : allEnabledCodexIds.filter((id) => config.poolInstanceIds.includes(id)).length;

  const statusText = locked
    ? t("Locked")
    : !config.enabled
      ? t("Off")
      : activeAccount?.bottleneckRemainingPercent !== null &&
          activeAccount?.bottleneckRemainingPercent !== undefined
        ? `${activeAccount.bottleneckRemainingPercent}%`
        : t("Auto");

  const remainingTrigger = 100 - config.switchThresholdPercent;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="micro"
            variant={locked ? "warning-outline" : config.enabled ? "outline" : "ghost-muted"}
            aria-label={t("Codex auto-switch")}
            title={t("Codex auto-switch")}
          >
            {locked ? <LockIcon /> : <ArrowRightLeftIcon />}
            <span className="hidden sm:inline">{t("Smart switch")}</span>
            <span className="tabular-nums opacity-80">{statusText}</span>
          </Button>
        }
      />
      <PopoverPopup side="top" align="start" width="md" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <PopoverTitle>{t("Codex auto-switch")}</PopoverTitle>
            <Badge size="sm" variant={config.enabled ? "secondary" : "outline"}>
              {config.enabled ? t("On") : t("Off")}
            </Badge>
          </div>
          <Switch
            aria-label={t("Enable Codex smart switching")}
            checked={config.enabled}
            onCheckedChange={setCodexAutoSwitchEnabled}
          />
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1.5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground">
              {locked ? t("Unlock current thread") : t("Lock current thread")}
            </div>
            <p className="text-2xs text-muted-foreground">
              {locked
                ? t("Auto-switch is paused for this conversation.")
                : t("Skip automatic switching for this conversation until unlocked.")}
            </p>
          </div>
          <Button
            size="xs"
            variant={locked ? "warning-outline" : "outline"}
            onClick={() => toggleCodexAutoSwitchLocked(threadKey)}
          >
            {locked ? <UnlockIcon /> : <LockIcon />}
            <span>{locked ? t("Unlock") : t("Lock")}</span>
          </Button>
        </div>

        <Separator className="my-2" />

        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("Switch strategy")}</span>
              <ToggleGroup
                value={[config.strategy]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "threshold" || next === "healthiest") {
                    setCodexAutoSwitchStrategy(next);
                  }
                }}
              >
                <Toggle value="threshold">{t("Threshold")}</Toggle>
                <Toggle value="healthiest">{t("Healthiest")}</Toggle>
              </ToggleGroup>
            </div>
            <p className="text-2xs text-muted-foreground">
              {config.strategy === "threshold"
                ? t(
                    "Keep the current Codex account while both 5h and weekly windows stay below the threshold.",
                  )
                : t(
                    "Pick the Codex account with the most remaining quota headroom before every message.",
                  )}
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("Switch threshold")}</span>
              <ToggleGroup
                value={[String(config.switchThresholdPercent)]}
                onValueChange={(values) => {
                  const parsed = Number(values[0]);
                  if (Number.isFinite(parsed)) {
                    setCodexAutoSwitchThreshold(parsed);
                  }
                }}
              >
                {CODEX_AUTO_SWITCH_THRESHOLDS.map((value) => (
                  <Toggle key={value} value={String(value)}>
                    {value}%
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <p className="text-2xs text-muted-foreground">
              {t(
                "Switch when 5h or weekly usage reaches {threshold}% ({remaining}% or less left).",
                {
                  threshold: config.switchThresholdPercent,
                  remaining: remainingTrigger,
                },
              )}
            </p>
          </div>

          <Separator />

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("Account pool")}</span>
              <div className="flex items-center gap-1.5">
                <span className="text-2xs text-muted-foreground">
                  {config.poolInstanceIds.length === 0
                    ? t("All enabled Codex accounts")
                    : t("{selected} of {total} selected", {
                        selected: selectedPoolCount,
                        total: allEnabledCodexIds.length,
                      })}
                </span>
                {config.poolInstanceIds.length > 0 ? (
                  <Button
                    size="micro"
                    variant="ghost"
                    onClick={() => setCodexAutoSwitchPoolInstanceIds([])}
                  >
                    {t("Select all")}
                  </Button>
                ) : null}
              </div>
            </div>
            <CodexAccountPoolList
              accounts={accounts}
              activeInstanceId={activeInstanceId}
              poolInstanceIds={config.poolInstanceIds}
              thresholdPercent={config.switchThresholdPercent}
              allEnabledCodexIds={allEnabledCodexIds}
            />
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function CodexAutoSwitchSettingsCard({
  providers,
  configuredInstances,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly configuredInstances: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly label: string;
    readonly instance: ProviderInstanceConfig;
  }>;
}) {
  const t = useCodexSwitchText();
  const config = useCodexAutoSwitchConfig();

  const liveById = new Map(providers.map((provider) => [provider.instanceId, provider]));
  const codexConfigured = configuredInstances.filter(
    ({ instance }) => instance.driver === "codex" && resolveProviderInstanceEnabled(instance),
  );

  const accounts: CodexAccountQuotaHealth[] = [];
  const seenIds = new Set<string>();
  for (const entry of codexConfigured) {
    seenIds.add(entry.instanceId);
    const live = liveById.get(entry.instanceId);
    if (live) {
      accounts.push(evaluateCodexAccountHealth(live, config.switchThresholdPercent));
    } else {
      accounts.push({
        instanceId: entry.instanceId,
        label: entry.label,
        available: true,
        quotaKnown: false,
        quotaUnavailableReason: null,
        exhausted: false,
        session: null,
        weekly: null,
        bottleneckRemainingPercent: null,
        soonestResetMs: null,
        healthyForThreshold: false,
      });
    }
  }
  for (const live of providers) {
    if (live.driver !== "codex" || !live.enabled || seenIds.has(live.instanceId)) continue;
    seenIds.add(live.instanceId);
    accounts.push(evaluateCodexAccountHealth(live, config.switchThresholdPercent));
  }

  const allEnabledCodexIds = accounts.map((account) => account.instanceId);
  const selectedPoolCount =
    config.poolInstanceIds.length === 0
      ? allEnabledCodexIds.length
      : allEnabledCodexIds.filter((id) => config.poolInstanceIds.includes(id)).length;
  const remainingTrigger = 100 - config.switchThresholdPercent;

  const summaryText = config.enabled
    ? config.strategy === "threshold"
      ? `${t("On")} · ${t("Threshold")} ${config.switchThresholdPercent}%`
      : `${t("On")} · ${t("Healthiest")}`
    : t("Off");

  return (
    <FoldedSettingsSection
      id="codex-smart-switch"
      title={t("Codex smart quota switching")}
      summary={summaryText}
      control={
        <Switch
          aria-label={t("Enable Codex smart switching")}
          checked={config.enabled}
          onCheckedChange={setCodexAutoSwitchEnabled}
        />
      }
    >
      <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        {t(
          "Automatically select a healthier Codex account before sending or when a usage limit is reached.",
        )}
      </p>

      <SettingsRow
        title={t("Switch strategy")}
        description={
          config.strategy === "threshold"
            ? t(
                "Keep the current Codex account while both 5h and weekly windows stay below the threshold.",
              )
            : t(
                "Pick the Codex account with the most remaining quota headroom before every message.",
              )
        }
      >
        <ToggleGroup
          value={[config.strategy]}
          onValueChange={(values) => {
            const next = values[0] as CodexAutoSwitchStrategy | undefined;
            if (next === "threshold" || next === "healthiest") {
              setCodexAutoSwitchStrategy(next);
            }
          }}
        >
          <Toggle value="threshold">{t("Threshold")}</Toggle>
          <Toggle value="healthiest">{t("Healthiest")}</Toggle>
        </ToggleGroup>
      </SettingsRow>

      <SettingsRow
        title={t("Switch threshold")}
        description={t(
          "Switch when 5h or weekly usage reaches {threshold}% ({remaining}% or less left).",
          {
            threshold: config.switchThresholdPercent,
            remaining: remainingTrigger,
          },
        )}
      >
        <ToggleGroup
          value={[String(config.switchThresholdPercent)]}
          onValueChange={(values) => {
            const parsed = Number(values[0]);
            if (Number.isFinite(parsed)) {
              setCodexAutoSwitchThreshold(parsed);
            }
          }}
        >
          {CODEX_AUTO_SWITCH_THRESHOLDS.map((value) => (
            <Toggle key={value} value={String(value)}>
              {value}%
            </Toggle>
          ))}
        </ToggleGroup>
      </SettingsRow>

      <div className="flex flex-col gap-2 px-3 py-3 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-medium text-foreground">{t("Account pool")}</div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {config.poolInstanceIds.length === 0
                ? t("All enabled Codex accounts")
                : t("{selected} of {total} selected", {
                    selected: selectedPoolCount,
                    total: allEnabledCodexIds.length,
                  })}
            </span>
            {config.poolInstanceIds.length > 0 ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setCodexAutoSwitchPoolInstanceIds([])}
              >
                {t("Select all")}
              </Button>
            ) : null}
          </div>
        </div>
        {accounts.length < 2 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "Add another Codex account above to enable automatic quota rotation across accounts.",
            )}
          </p>
        ) : null}
        <CodexAccountPoolList
          accounts={accounts}
          poolInstanceIds={config.poolInstanceIds}
          thresholdPercent={config.switchThresholdPercent}
          allEnabledCodexIds={allEnabledCodexIds}
        />
      </div>
    </FoldedSettingsSection>
  );
}
