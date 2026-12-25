import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CustomApiProtocol, EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { RefreshCwIcon, WalletIcon } from "lucide-react";

import { readUiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";
import { useStableCallback } from "../hooks/useStableCallback";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import type { CustomApiBalanceProviderEntry } from "../components/usage/quotaTopbarModel";
import { cn } from "../lib/utils";
import {
  CUSTOM_API_BALANCE_TTL_MS,
  customApiBalanceCacheKey,
  fetchCachedCustomApiBalance,
  formatBalanceMoney,
  getCustomApiBalanceCacheSnapshot,
  groupCustomApiBalanceProviders,
  queryCustomApiBalance,
  subscribeCustomApiBalanceCache,
  summarizeAutoCustomApiBalances,
  type CachedCustomApiBalanceEntry,
  type CustomApiBalanceResult,
  type CustomApiBalanceWindow,
  type DeduplicatedCustomApiBalanceSite,
} from "./customApiBalanceClient";
import { useCustomApiText, type CustomApiCopyKey } from "./i18n/customApiText";

type BalanceTranslator = (
  key: CustomApiCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

function formatWindowLabel(rawLabel: string, t: BalanceTranslator): string {
  const normalized = rawLabel.trim().toLowerCase();
  if (normalized === "5h" || normalized === "5-hour" || normalized === "5 hours") {
    return t("5H");
  }
  if (
    normalized === "daily" ||
    normalized === "day" ||
    normalized === "today" ||
    normalized === "1d" ||
    normalized === "24h"
  ) {
    return t("Daily");
  }
  if (normalized === "weekly" || normalized === "week" || normalized === "7d") {
    return t("Weekly");
  }
  if (normalized === "monthly" || normalized === "month" || normalized === "30d") {
    return t("Monthly");
  }
  return rawLabel;
}

function formatWindowReset(resetAt: string | undefined, t: BalanceTranslator): string | null {
  if (!resetAt) return null;
  const parsed = Date.parse(resetAt);
  if (!Number.isFinite(parsed)) return null;
  const locale = readUiLocale();
  const date = new Date(parsed);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const formatted = sameDay
    ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })
    : date.toLocaleString(locale, {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
  return t("Resets {time}", { time: formatted });
}

function resolveExpiryNotice(
  result: Pick<CustomApiBalanceResult, "expiresAt" | "daysUntilExpiry">,
  t: BalanceTranslator,
): { readonly label: string; readonly tone: "muted" | "warning" | "critical" } | null {
  if (result.daysUntilExpiry !== undefined) {
    if (result.daysUntilExpiry < 0) {
      return { label: t("Expired"), tone: "critical" };
    }
    if (result.daysUntilExpiry === 0) {
      return { label: t("Expires today"), tone: "warning" };
    }
    const days = Math.ceil(result.daysUntilExpiry);
    return {
      label: t("Expires in {days}d", { days }),
      tone: days <= 7 ? "warning" : "muted",
    };
  }
  if (result.expiresAt) {
    const parsed = Date.parse(result.expiresAt);
    if (Number.isFinite(parsed)) {
      const expired = parsed <= Date.now();
      const dateText = new Date(parsed).toLocaleDateString(readUiLocale());
      return {
        label: expired ? t("Expired") : `${t("Expires")} ${dateText}`,
        tone: expired ? "critical" : "muted",
      };
    }
    return { label: `${t("Expires")} ${result.expiresAt}`, tone: "muted" };
  }
  return null;
}

function BalanceWindowBar({
  window: entry,
  currency,
  t,
}: {
  readonly window: CustomApiBalanceWindow;
  readonly currency: string;
  readonly t: BalanceTranslator;
}) {
  const remainingPercent =
    entry.limit > 0
      ? Math.max(0, Math.min(100, Math.round((entry.remaining / entry.limit) * 100)))
      : 0;
  const barTone =
    remainingPercent <= 15
      ? "bg-destructive"
      : remainingPercent <= 30
        ? "bg-warning"
        : "bg-(--glimmer-accent)";
  const resetText = formatWindowReset(entry.resetAt, t);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-2xs tabular-nums">
        <span className="min-w-0 truncate text-muted-foreground">
          {formatWindowLabel(entry.label, t)}
          {resetText ? <span className="ml-1 opacity-75">· {resetText}</span> : null}
        </span>
        <span className="shrink-0 text-foreground">
          {formatBalanceMoney(entry.used, currency)} / {formatBalanceMoney(entry.limit, currency)}
        </span>
      </div>
      <div
        className="h-[3px] w-full overflow-hidden rounded-full bg-foreground/10"
        role="progressbar"
        aria-label={t("{percent}% remaining", { percent: remainingPercent })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={remainingPercent}
      >
        <div
          className={cn("h-full rounded-full", barTone)}
          style={{ width: remainingPercent > 0 ? `max(3px, ${remainingPercent}%)` : "0%" }}
        />
      </div>
    </div>
  );
}

export function CustomApiBalanceResultPanel({
  result,
  compact = false,
}: {
  readonly result: CustomApiBalanceResult;
  readonly compact?: boolean | undefined;
}) {
  const t = useCustomApiText();
  const primaryValue = result.unlimited
    ? t("Unlimited")
    : result.remaining !== undefined
      ? formatBalanceMoney(result.remaining, result.currency)
      : result.used !== undefined && result.total !== undefined
        ? formatBalanceMoney(Math.max(0, result.total - result.used), result.currency)
        : result.totalCost !== undefined
          ? formatBalanceMoney(result.totalCost, result.currency)
          : "–";
  const primaryIsTotalCost =
    !result.unlimited &&
    result.remaining === undefined &&
    !(result.used !== undefined && result.total !== undefined) &&
    result.totalCost !== undefined;
  const expiry = resolveExpiryNotice(result, t);
  const metaItems: string[] = [];
  if (result.todayCost !== undefined) {
    const reqSuffix =
      result.todayRequests !== undefined
        ? ` · ${t("{count} reqs", { count: result.todayRequests })}`
        : "";
    metaItems.push(
      `${t("Today")} ${formatBalanceMoney(result.todayCost, result.currency)}${reqSuffix}`,
    );
  }
  if (result.used !== undefined && result.total !== undefined) {
    metaItems.push(
      `${t("Used")} ${formatBalanceMoney(result.used, result.currency)} / ${formatBalanceMoney(result.total, result.currency)}`,
    );
  } else {
    if (result.used !== undefined) {
      metaItems.push(`${t("Used")} ${formatBalanceMoney(result.used, result.currency)}`);
    }
    if (result.total !== undefined) {
      metaItems.push(`${t("Total")} ${formatBalanceMoney(result.total, result.currency)}`);
    }
  }
  if (result.totalCost !== undefined && !primaryIsTotalCost && result.used !== result.totalCost) {
    metaItems.push(`${t("Total spent")} ${formatBalanceMoney(result.totalCost, result.currency)}`);
  }

  return (
    <div
      data-custom-api-balance-result=""
      className={cn(
        "flex flex-col gap-2 text-xs tabular-nums",
        compact ? "gap-1.5" : "rounded-lg border border-border bg-(--glimmer-raise) px-3.5 py-2.5",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">
            {primaryIsTotalCost ? t("Total spent") : t("Remaining balance")}
          </span>
          <strong className="text-sm font-semibold text-foreground tabular-nums">
            {primaryValue}
          </strong>
          {formatProviderPlanName(result.planName) ? (
            <Badge size="sm" variant="secondary">
              {formatProviderPlanName(result.planName)}
            </Badge>
          ) : null}
        </div>
        {expiry ? (
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums",
              expiry.tone === "critical"
                ? "font-medium text-destructive-foreground"
                : expiry.tone === "warning"
                  ? "font-medium text-warning-foreground"
                  : "text-muted-foreground",
            )}
          >
            {expiry.label}
          </span>
        ) : null}
      </div>

      {metaItems.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground tabular-nums">
          {metaItems.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      ) : null}

      {result.windows && result.windows.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border pt-2">
          {result.windows.map((entry) => (
            <BalanceWindowBar
              key={`${entry.label}:${entry.limit}`}
              window={entry}
              currency={result.currency}
              t={t}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export interface CustomApiBalanceQueryParams {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly protocol?: CustomApiProtocol | undefined;
  readonly baseUrl?: string | undefined;
  readonly apiKey?: unknown;
}

interface StoredBalanceState {
  readonly scopeKey: string;
  readonly result?: CustomApiBalanceResult | undefined;
  readonly error?: string | undefined;
}

function serializeBalanceScopeKey(params: CustomApiBalanceQueryParams): string {
  const keyPart =
    typeof params.apiKey === "string"
      ? `str:${params.apiKey.length}`
      : params.apiKey && typeof params.apiKey === "object"
        ? JSON.stringify(params.apiKey)
        : "none";
  return [
    params.environmentId ?? "",
    params.instanceId ?? "",
    params.protocol ?? "",
    params.baseUrl?.trim() ?? "",
    keyPart,
  ].join("|");
}

export function useCustomApiBalanceQuery(params: CustomApiBalanceQueryParams) {
  const t = useCustomApiText();
  const scopeKey = serializeBalanceScopeKey(params);
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [stored, setStored] = useState<StoredBalanceState | null>(null);
  const requestSeqRef = useRef(0);

  const checking = checkingKey === scopeKey;
  const activeState = stored?.scopeKey === scopeKey ? stored : null;
  const result = activeState?.result ?? null;
  const error = activeState?.error ?? null;

  const checkBalance = async () => {
    if (checking) return;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setCheckingKey(scopeKey);
    const outcome = await queryCustomApiBalance({
      environmentId: params.environmentId,
      instanceId: params.instanceId,
      protocol: params.protocol,
      baseUrl: params.baseUrl,
      apiKey: params.apiKey,
      t,
    });
    if (requestSeqRef.current !== seq) return;
    setCheckingKey((current) => (current === scopeKey ? null : current));
    if (outcome.ok) {
      setStored({ scopeKey, result: outcome });
    } else {
      setStored({ scopeKey, error: outcome.error });
    }
  };

  return {
    checking,
    result,
    error,
    checkBalance,
  };
}

export function CustomApiBalanceButton({
  checking,
  hasResult,
  disabled = false,
  size = "sm",
  onClick,
}: {
  readonly checking: boolean;
  readonly hasResult: boolean;
  readonly disabled?: boolean | undefined;
  readonly size?: "xs" | "sm" | undefined;
  readonly onClick: () => void;
}) {
  const t = useCustomApiText();
  return (
    <Button
      type="button"
      size={size}
      variant="outline"
      disabled={disabled || checking}
      onClick={onClick}
    >
      {checking ? (
        <Spinner aria-hidden="true" />
      ) : hasResult ? (
        <RefreshCwIcon aria-hidden="true" />
      ) : (
        <WalletIcon aria-hidden="true" />
      )}
      {checking ? t("Checking...") : hasResult ? t("Refresh balance") : t("Check balance")}
    </Button>
  );
}

export type DeduplicatedWebCustomApiBalanceSite = DeduplicatedCustomApiBalanceSite<
  CustomApiBalanceProviderEntry,
  CustomApiBalanceResult
>;

export interface AutoCustomApiBalancesState {
  readonly entries: ReadonlyMap<string, CachedCustomApiBalanceEntry>;
  readonly sites: ReadonlyArray<DeduplicatedWebCustomApiBalanceSite>;
  readonly resolvedSites: ReadonlyArray<DeduplicatedWebCustomApiBalanceSite>;
  readonly results: readonly CustomApiBalanceResult[];
  readonly checking: boolean;
  /** Compact site-named summary: e.g. `BB $25.94` or `BB $25.94 · Sub2 $12.00`. */
  readonly summary: string | null;
  /** Deduplicated amount-only total: e.g. `$25.94` or `$37.94`. */
  readonly totalAmount: string | null;
  /** Deduplicated site names: e.g. `BB` or `BB · Sub2`. */
  readonly siteNames: string | null;
  readonly refresh: () => void;
}

function buildSummarizedWebCustomApiBalances(
  providers: readonly CustomApiBalanceProviderEntry[],
  cacheSnapshot: ReadonlyMap<string, CachedCustomApiBalanceEntry>,
  locale: "zh" | "en",
  unlimitedLabel: string,
) {
  const entries = new Map<string, CachedCustomApiBalanceEntry>();
  const siteInputs = providers.map((provider) => {
    const key = customApiBalanceCacheKey(provider.environmentId, provider.instanceId);
    const entry = cacheSnapshot.get(key);
    if (entry) {
      entries.set(key, entry);
    }
    return {
      provider,
      result: entry?.result ?? null,
      error: entry?.error ?? null,
      checking: entry?.checking === true,
      updatedAt: entry?.updatedAt ?? 0,
    };
  });
  const summarized = summarizeAutoCustomApiBalances(siteInputs, {
    locale,
    unlimitedLabel,
  });
  return { entries, summarized };
}

export function useAutoCustomApiBalances(
  providers: readonly CustomApiBalanceProviderEntry[],
  options?: { readonly enabled?: boolean | undefined },
): AutoCustomApiBalancesState {
  const t = useCustomApiText();
  const locale = isChineseLocale(useLocale()) ? "zh" : "en";
  const enabled = options?.enabled !== false;
  const cacheSnapshot = useSyncExternalStore(
    subscribeCustomApiBalanceCache,
    getCustomApiBalanceCacheSnapshot,
    getCustomApiBalanceCacheSnapshot,
  );
  const configuredGroups = groupCustomApiBalanceProviders(providers);
  const providerListKey = enabled
    ? configuredGroups
        .map((group) =>
          customApiBalanceCacheKey(
            group.primaryProvider.environmentId,
            group.primaryProvider.instanceId,
          ),
        )
        .join("|")
    : "";

  const fetchAll = useStableCallback((force: boolean) => {
    const latestSnapshot = getCustomApiBalanceCacheSnapshot();
    const nowMs = Date.now();
    const targets = force
      ? buildSummarizedWebCustomApiBalances(
          providers,
          latestSnapshot,
          locale,
          t("Unlimited"),
        ).summarized.sites.map((site) => ({
          primaryProvider: site.primaryProvider,
          providers: site.providers,
        }))
      : configuredGroups;

    for (const group of targets) {
      if (!force) {
        const hasFreshOrCheckingMember = group.providers.some((member) => {
          const entry = latestSnapshot.get(
            customApiBalanceCacheKey(member.environmentId, member.instanceId),
          );
          if (!entry) return false;
          if (entry.checking) return true;
          return nowMs - entry.updatedAt < CUSTOM_API_BALANCE_TTL_MS;
        });
        if (hasFreshOrCheckingMember) continue;
      }
      void fetchCachedCustomApiBalance({
        environmentId: group.primaryProvider.environmentId,
        instanceId: group.primaryProvider.instanceId,
        force,
        t,
      });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queries configured custom-API balances on mount and TTL interval while visible
  useEffect(() => {
    if (providerListKey.length === 0) return;
    const run = () => {
      if (document.hidden) return;
      fetchAll(false);
    };
    run();
    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const startTimer = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(run, CUSTOM_API_BALANCE_TTL_MS);
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        run();
        startTimer();
      }
    };
    startTimer();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [providerListKey, fetchAll]);

  const { entries, summarized } = buildSummarizedWebCustomApiBalances(
    providers,
    cacheSnapshot,
    locale,
    t("Unlimited"),
  );
  const results = summarized.sites
    .map((site) => site.result)
    .filter((result): result is CustomApiBalanceResult => result !== null);
  const checking = summarized.sites.some((site) => site.checking);

  const refresh = () => {
    fetchAll(true);
  };

  return {
    entries,
    sites: summarized.sites,
    resolvedSites: summarized.resolvedSites,
    results,
    checking,
    summary: summarized.displayLabel,
    totalAmount: summarized.totalAmountLabel,
    siteNames: summarized.siteNamesLabel,
    refresh,
  };
}

export function CustomApiBalanceList({
  providers,
  bordered = true,
}: {
  readonly providers: readonly CustomApiBalanceProviderEntry[];
  readonly bordered?: boolean | undefined;
}) {
  const t = useCustomApiText();
  const locale = isChineseLocale(useLocale()) ? "zh" : "en";
  const cacheSnapshot = useSyncExternalStore(
    subscribeCustomApiBalanceCache,
    getCustomApiBalanceCacheSnapshot,
    getCustomApiBalanceCacheSnapshot,
  );

  if (providers.length === 0) return null;

  const { summarized } = buildSummarizedWebCustomApiBalances(
    providers,
    cacheSnapshot,
    locale,
    t("Unlimited"),
  );

  const handleCheck = (site: DeduplicatedWebCustomApiBalanceSite) => {
    if (site.checking) return;
    void fetchCachedCustomApiBalance({
      environmentId: site.primaryProvider.environmentId,
      instanceId: site.primaryProvider.instanceId,
      force: true,
      t,
    });
  };

  return (
    <section
      data-custom-api-balance-section=""
      aria-label={t("Third-party API balances")}
      className={cn("flex flex-col gap-1.5", bordered && "border-t border-border pt-2.5")}
    >
      <div className="px-0.5 text-2xs font-medium text-muted-foreground">
        {t("Third-party API balances")}
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-(--glimmer-raise)">
        {summarized.sites.map((site) => {
          const entry = site.primaryProvider;
          return (
            <li
              key={site.key}
              data-custom-api-balance-item={entry.instanceId}
              data-custom-api-balance-site={site.siteName}
              className="flex flex-col gap-1.5 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <ProviderInstanceIcon
                    driverKind={entry.driver}
                    displayName={site.siteName}
                    accentColor={entry.accentColor}
                    className="size-4 shrink-0"
                    iconClassName="size-3"
                  />
                  <span className="min-w-0 truncate text-xs font-medium text-foreground">
                    {site.siteName}
                  </span>
                </div>
                <CustomApiBalanceButton
                  checking={site.checking}
                  hasResult={site.result !== null}
                  size="xs"
                  onClick={() => handleCheck(site)}
                />
              </div>
              {site.error ? (
                <p role="alert" className="text-2xs text-destructive-foreground">
                  {site.error}
                </p>
              ) : site.result ? (
                <CustomApiBalanceResultPanel result={site.result} compact />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
