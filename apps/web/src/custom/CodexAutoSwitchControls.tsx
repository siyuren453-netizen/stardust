import {
  AuthSettingsWriteScope,
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { ArrowRightLeftIcon } from "lucide-react";
import { useState } from "react";

import { FoldedSettingsSection } from "../components/settings/FoldedSettingsSection";
import { SettingsRow } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Switch } from "../components/ui/switch";
import { useNowMinute } from "../hooks/useNowMinute";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { useEnvironmentScope } from "../state/session";
import {
  codexAccountAuthIssueCopy,
  codexAutoSwitchCapsuleStatus,
  codexQuotaBlockCopy,
  useCodexSwitchText,
  type CodexSwitchCopyKey,
} from "./i18n/codexSwitchText";

const QUOTA_THRESHOLDS = [80, 85, 90, 95, 100];

type CodexQuotaPoolSettings = Pick<
  ServerSettings,
  "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold"
>;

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

function quotaWindow(window: ServerProviderUsageWindow, now: number) {
  const resetAt = window.resetsAt === undefined ? NaN : Date.parse(window.resetsAt);
  return {
    id: window.id,
    kind: window.kind,
    label: window.label,
    percent: resetAt <= now ? 100 : remainingPercent(window),
    exhausted: !(resetAt <= now) && window.usedPercent === 100,
    resetsInMs: resetAt > now ? resetAt - now : null,
  };
}

function accountQuota(provider: ServerProvider, now: number) {
  const available =
    provider.installed && provider.auth.status === "authenticated" && isProviderAvailable(provider);
  const limits = provider.usageLimits;
  const reportedWindows = limits?.unavailable === undefined ? (limits?.windows ?? []) : [];
  const planWindows = reportedWindows.filter(({ kind }) => kind === "session" || kind === "weekly");
  const windows =
    planWindows.length > 0 ? planWindows : reportedWindows.filter(({ id }) => id !== "individual");
  const readings = windows.map((window) => quotaWindow(window, now));
  const planExhausted = readings.some((window) => window.exhausted);
  const usingCredits = planExhausted && limits?.canUseCredits === true;
  const exhausted = limits?.zeroSpendCap === true || (planExhausted && !usingCredits);
  const percent =
    limits?.zeroSpendCap === true
      ? 0
      : readings.length === 0
        ? null
        : Math.min(...readings.map((window) => window.percent));
  return { available, windows, percent, exhausted, usingCredits };
}

function QuotaWindowMeter({
  window: usageWindow,
  threshold,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly threshold: number;
  readonly now: number;
}) {
  const t = useCodexSwitchText();
  const window = quotaWindow(usageWindow, now);
  const used = 100 - window.percent;
  const label =
    window.kind === "session" ? t("5h") : window.kind === "weekly" ? t("Weekly") : window.label;

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2 text-2xs tabular-nums">
        <span className="text-muted-foreground">
          {label}
          {window.resetsInMs !== null ? (
            <span className="ml-1 opacity-75">
              · {t("Resets in {duration}", { duration: formatResetDuration(window.resetsInMs, t) })}
            </span>
          ) : null}
        </span>
        <span className="font-medium text-foreground">{window.percent}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            used >= 95
              ? "bg-destructive"
              : used >= threshold
                ? "bg-warning"
                : "bg-muted-foreground",
          )}
          style={{ width: `${window.percent}%` }}
        />
      </div>
    </div>
  );
}

function CodexAccountPoolList({
  providers,
  activeInstanceId,
  threshold,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly activeInstanceId?: ProviderInstanceId | null;
  readonly threshold: number;
}) {
  const t = useCodexSwitchText();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  if (providers.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("No enabled Codex accounts found.")}</p>;
  }

  return (
    <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
      {providers.map((provider) => {
        const { available, windows, percent, exhausted, usingCredits } = accountQuota(
          provider,
          now,
        );
        const authIssue = codexAccountAuthIssueCopy(provider);
        const blocked = authIssue ? undefined : codexQuotaBlockCopy(provider.usageLimits);
        return (
          <li
            key={provider.instanceId}
            className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-muted/25 px-2 py-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-xs font-medium text-foreground">
                {provider.displayName ?? provider.instanceId}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {activeInstanceId === provider.instanceId ? (
                  <Badge size="sm" variant="secondary">
                    {t("Active")}
                  </Badge>
                ) : null}
                {authIssue ? (
                  <Badge size="sm" variant="error">
                    {t(authIssue)}
                  </Badge>
                ) : !available ? (
                  <Badge size="sm" variant="warning">
                    {t("Unavailable")}
                  </Badge>
                ) : blocked || exhausted ? (
                  <Badge size="sm" variant="error">
                    {t(blocked ?? "Exhausted")}
                  </Badge>
                ) : usingCredits ? (
                  <Badge size="sm" variant="secondary">
                    {t("Using workspace credits")}
                  </Badge>
                ) : null}
              </div>
            </div>
            {available &&
              !authIssue &&
              !blocked &&
              windows.map((window) => (
                <QuotaWindowMeter key={window.id} window={window} threshold={threshold} now={now} />
              ))}
            {available && !authIssue && !blocked && percent === null ? (
              <p className="text-2xs text-muted-foreground">{t("No quota data")}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type QuotaPoolControls = {
  readonly settings: CodexQuotaPoolSettings;
  readonly canWriteSettings: boolean;
  readonly onUpdate: (patch: ServerSettingsPatch) => void;
};

function QuotaPoolSwitch({ settings, canWriteSettings, onUpdate }: QuotaPoolControls) {
  const t = useCodexSwitchText();
  return (
    <Switch
      aria-label={t("Enable Codex smart switching")}
      checked={settings.codexQuotaPoolEnabled}
      disabled={!canWriteSettings}
      onCheckedChange={(codexQuotaPoolEnabled) => onUpdate({ codexQuotaPoolEnabled })}
    />
  );
}

function QuotaThresholdSelect({ settings, canWriteSettings, onUpdate }: QuotaPoolControls) {
  const t = useCodexSwitchText();
  const threshold = settings.codexQuotaPoolThreshold;
  const thresholds = QUOTA_THRESHOLDS.includes(threshold)
    ? QUOTA_THRESHOLDS
    : [...QUOTA_THRESHOLDS, threshold].sort((left, right) => left - right);
  const items = thresholds.map((value) => ({
    value: String(value),
    label: value === 100 ? t("When quota runs out") : `${value}%`,
  }));
  return (
    <Select
      value={String(threshold)}
      items={items}
      disabled={!canWriteSettings || !settings.codexQuotaPoolEnabled}
      onValueChange={(value) => {
        if (value !== null) onUpdate({ codexQuotaPoolThreshold: Number(value) });
      }}
    >
      <SelectTrigger size="sm" aria-label={t("Switch threshold")}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function CodexAutoSwitchCapsule({
  environmentId,
  providers,
  activeInstanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly activeInstanceId: ProviderInstanceId | null;
}) {
  const t = useCodexSwitchText();
  const settings = useEnvironmentSettings(environmentId);
  const onUpdate = useUpdateEnvironmentSettings(environmentId);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [open, setOpen] = useState(false);
  const codexProviders = providers.filter(isCodexQuotaPoolEligibleProvider);
  if (codexProviders.length < 2) return null;

  const active = codexProviders.find(({ instanceId }) => instanceId === activeInstanceId);
  if (active === undefined) return null;
  const authIssue = codexAccountAuthIssueCopy(active);
  const activeQuota = accountQuota(active, now);
  const capsule = codexAutoSwitchCapsuleStatus({
    enabled: settings.codexQuotaPoolEnabled,
    limits: active.usageLimits,
    available: activeQuota.available,
    percent: activeQuota.percent,
    authIssue,
    t,
  });
  const controls = { settings, canWriteSettings, onUpdate };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={<span className="inline-flex shrink-0" />}
        label={capsule.tooltip}
        side="top"
        disabled={open}
      >
        <PopoverTrigger
          render={
            <Button
              size="xs-pill"
              variant={settings.codexQuotaPoolEnabled ? "outline" : "ghost-muted"}
              data-codex-auto-switch-capsule=""
              aria-label={capsule.tooltip}
            >
              <ArrowRightLeftIcon />
              <span className="hidden sm:inline">{t("Smart switch")}</span>
              <span className="tabular-nums opacity-85">{capsule.status}</span>
            </Button>
          }
        />
      </SharedTooltipTrigger>
      <PopoverPopup side="top" align="start" width="md" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{t("Codex auto-switch")}</PopoverTitle>
          <QuotaPoolSwitch {...controls} />
        </div>
        <Separator className="my-2" />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-foreground">{t("Switch threshold")}</span>
          <QuotaThresholdSelect {...controls} />
        </div>
        <Separator className="my-2" />
        <CodexAccountPoolList
          providers={codexProviders}
          activeInstanceId={activeInstanceId}
          threshold={settings.codexQuotaPoolThreshold}
        />
      </PopoverPopup>
    </Popover>
  );
}

export function CodexAutoSwitchSettingsCard({
  providers,
  ...controls
}: QuotaPoolControls & { readonly providers: ReadonlyArray<ServerProvider> }) {
  const t = useCodexSwitchText();
  const { settings } = controls;
  const codexProviders = providers.filter(isCodexQuotaPoolEligibleProvider);
  return (
    <FoldedSettingsSection
      id="codex-smart-switch"
      title={t("Codex auto-switch")}
      summary={settings.codexQuotaPoolEnabled ? t("On") : t("Off")}
      control={<QuotaPoolSwitch {...controls} />}
    >
      <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        {t(
          "When a Codex account runs out of quota, another account with more quota can continue the same conversation, including background tasks.",
        )}
      </p>
      <SettingsRow
        title={t("Switch threshold")}
        description={t(
          "Before starting new work, switch if the current account's usage reaches this limit.",
        )}
      >
        <QuotaThresholdSelect {...controls} />
      </SettingsRow>
      {codexProviders.length === 1 ? (
        <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          {t("Only 1 Codex account connected. Add another account to switch automatically.")}
        </p>
      ) : (
        <div className="flex flex-col gap-2 px-3 py-3 sm:px-4">
          <div className="text-sm font-medium text-foreground">{t("Codex accounts")}</div>
          <CodexAccountPoolList
            providers={codexProviders}
            threshold={settings.codexQuotaPoolThreshold}
          />
        </div>
      )}
    </FoldedSettingsSection>
  );
}
