import {
  isPhoneLocalEnvironmentId,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  computeBalanceRemainingAmount,
  defaultUnlimitedBalanceLabel,
  extractCustomApiProviderMetadata,
  groupCustomApiBalanceProviders,
  isCustomApiBalanceEligibleProvider,
  normalizeBalanceCurrencyKey,
  normalizeCustomApiSiteUrl,
  summarizeCustomApiBalancesBySite,
  type CustomApiBalanceProviderGroup,
  type CustomApiBalanceProviderMetadata,
  type DeduplicatedCustomApiBalanceSite,
} from "@t3tools/shared/customApiBalance";
import * as Option from "effect/Option";
import { msg } from "gt-react-native";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { m } from "../i18n/messages";
import { usePreparedConnection } from "../state/session";
import {
  formatCustomApiBalanceAmount,
  queryCustomApiBalance,
  resolveMobileCustomApiConnection,
  type CustomApiBalanceData,
  type QueryCustomApiBalanceResult,
} from "./customApiClient";
import type { CustomServerConnection } from "./customHttp";

const CUSTOM_API_BALANCE_TTL_MS = 5 * 60_000;

export interface CustomApiBalanceCacheEntry {
  readonly data: CustomApiBalanceData | null;
  readonly error: string | null;
  readonly fetchedAt: number;
  readonly loading: boolean;
}

export type MobileCustomApiBalanceProviderEntry = CustomApiBalanceProviderMetadata & {
  readonly provider?: ServerProvider | undefined;
};

export type MobileCustomApiBalanceSite = DeduplicatedCustomApiBalanceSite<
  MobileCustomApiBalanceProviderEntry,
  CustomApiBalanceData
>;

export interface MobileCustomApiBalanceSummary {
  /** Site-named compact display label: e.g. `BB $25.94`, `BB 不限量`, `BB $25.94 · Sub2 $12.00`. */
  readonly displayLabel: string | null;
  /** Deduplicated amount-only total: e.g. `$25.94` or `$37.94`. */
  readonly formattedAmount: string | null;
  /** Deduplicated site names: e.g. `BB` or `BB · Sub2`. */
  readonly siteNamesLabel: string | null;
  readonly currency: string | null;
  readonly hasUnlimited: boolean;
  readonly configuredCount: number;
  readonly resolvedCount: number;
  readonly sites: ReadonlyArray<MobileCustomApiBalanceSite>;
  readonly resolvedSites: ReadonlyArray<MobileCustomApiBalanceSite>;
}

const cache = new Map<string, CustomApiBalanceCacheEntry>();
const inFlight = new Map<string, Promise<QueryCustomApiBalanceResult>>();
const listeners = new Set<() => void>();
let snapshotVersion = 0;

function balanceCacheKey(environmentId: EnvironmentId, instanceId: ProviderInstanceId): string {
  return `${environmentId}:${instanceId}`;
}

function notify(): void {
  snapshotVersion += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeCustomApiBalanceStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCustomApiBalanceSnapshotVersion(): number {
  return snapshotVersion;
}

export function getCachedCustomApiBalance(
  environmentId: EnvironmentId | null | undefined,
  instanceId: ProviderInstanceId | null | undefined,
): CustomApiBalanceCacheEntry | null {
  if (!environmentId || !instanceId) return null;
  return cache.get(balanceCacheKey(environmentId, instanceId)) ?? null;
}

export function getLatestGroupCachedCustomApiBalance(
  environmentId: EnvironmentId | null | undefined,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
): CustomApiBalanceCacheEntry | null {
  if (!environmentId || instanceIds.length === 0) return null;
  let bestWithData: CustomApiBalanceCacheEntry | null = null;
  let bestFallback: CustomApiBalanceCacheEntry | null = null;
  let anyLoading = false;

  for (const instanceId of instanceIds) {
    const entry = cache.get(balanceCacheKey(environmentId, instanceId));
    if (!entry) continue;
    if (entry.loading) anyLoading = true;
    if (entry.data !== null) {
      if (!bestWithData || entry.fetchedAt >= bestWithData.fetchedAt) {
        bestWithData = entry;
      }
    } else if (!bestFallback || entry.fetchedAt >= bestFallback.fetchedAt) {
      bestFallback = entry;
    }
  }

  const chosen = bestWithData ?? bestFallback;
  if (!chosen) return null;
  return anyLoading && !chosen.loading ? { ...chosen, loading: true } : chosen;
}

export function recordCustomApiBalanceResult(
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId,
  result: QueryCustomApiBalanceResult,
  nowMs = Date.now(),
): void {
  const key = balanceCacheKey(environmentId, instanceId);
  const existing = cache.get(key);
  if (result.ok) {
    cache.set(key, {
      data: result,
      error: null,
      fetchedAt: nowMs,
      loading: false,
    });
  } else {
    cache.set(key, {
      data: existing?.data ?? null,
      error: result.error,
      fetchedAt: nowMs,
      loading: false,
    });
  }
  notify();
}

export function fetchCachedCustomApiBalance(input: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly connection: CustomServerConnection;
  readonly force?: boolean;
}): Promise<QueryCustomApiBalanceResult> {
  if (isPhoneLocalEnvironmentId(input.environmentId)) {
    return Promise.resolve({
      ok: false,
      error: m(msg("Phone-local environment does not support custom API balance queries.")),
    });
  }
  const key = balanceCacheKey(input.environmentId, input.instanceId);
  const existing = cache.get(key);
  const nowMs = Date.now();
  if (
    !input.force &&
    existing &&
    !existing.loading &&
    existing.fetchedAt > 0 &&
    nowMs - existing.fetchedAt < CUSTOM_API_BALANCE_TTL_MS &&
    existing.data !== null
  ) {
    return Promise.resolve(existing.data);
  }

  const running = inFlight.get(key);
  if (running) return running;

  cache.set(key, {
    data: existing?.data ?? null,
    error: existing?.error ?? null,
    fetchedAt: existing?.fetchedAt ?? 0,
    loading: true,
  });
  notify();

  const request = queryCustomApiBalance(input.connection, { instanceId: input.instanceId })
    .then((result) => {
      inFlight.delete(key);
      recordCustomApiBalanceResult(input.environmentId, input.instanceId, result);
      return result;
    })
    .catch((error: unknown) => {
      inFlight.delete(key);
      const failure: QueryCustomApiBalanceResult = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      recordCustomApiBalanceResult(input.environmentId, input.instanceId, failure);
      return failure;
    });

  inFlight.set(key, request);
  return request;
}

export function collectMobileCustomApiBalanceProviders(
  environmentId: EnvironmentId,
  providers: ReadonlyArray<ServerProvider>,
  providerInstances?: ServerSettings["providerInstances"] | undefined,
): ReadonlyArray<MobileCustomApiBalanceProviderEntry> {
  if (isPhoneLocalEnvironmentId(environmentId)) {
    return [];
  }
  return providers
    .filter((provider) => isCustomApiBalanceEligibleProvider(provider, providerInstances))
    .map((provider) => ({
      ...extractCustomApiProviderMetadata(provider, environmentId, providerInstances),
      provider,
    }));
}

export function summarizeMobileCustomApiBalanceEntries(
  items: ReadonlyArray<{
    readonly provider: MobileCustomApiBalanceProviderEntry;
    readonly entry: CustomApiBalanceCacheEntry | null;
  }>,
  options?: { readonly locale?: "zh" | "en" | undefined },
): MobileCustomApiBalanceSummary {
  const locale = options?.locale ?? "zh";
  const summarized = summarizeCustomApiBalancesBySite(
    items.map(({ provider, entry }) => ({
      provider,
      result: entry?.data ?? null,
      error: entry?.error ?? null,
      checking: entry?.loading === true,
      updatedAt: entry?.fetchedAt ?? 0,
    })),
    {
      locale,
      formatAmount: (amount, currency) => formatCustomApiBalanceAmount(amount, currency),
    },
  );

  return {
    displayLabel: summarized.displayLabel,
    formattedAmount: summarized.totalAmountLabel,
    siteNamesLabel: summarized.siteNamesLabel,
    currency: summarized.currency,
    hasUnlimited: summarized.hasUnlimited,
    configuredCount: summarized.configuredSiteCount,
    resolvedCount: summarized.resolvedSiteCount,
    sites: summarized.sites,
    resolvedSites: summarized.resolvedSites,
  };
}

export function summarizeCustomApiBalances(
  entries: ReadonlyArray<CustomApiBalanceCacheEntry | null>,
  configuredCount: number,
): MobileCustomApiBalanceSummary {
  const dedupedBySite = new Map<string, CustomApiBalanceData>();
  entries.forEach((entry, index) => {
    const balance = entry?.data ?? null;
    if (!balance) return;
    const normalized = normalizeCustomApiSiteUrl(balance.endpoint);
    const currencyKey = normalizeBalanceCurrencyKey(balance.currency);
    const key = normalized ? `${normalized.host}::${currencyKey}` : `idx:${index}`;
    const existing = dedupedBySite.get(key);
    if (!existing || Date.parse(balance.checkedAt) >= Date.parse(existing.checkedAt)) {
      dedupedBySite.set(key, balance);
    }
  });

  const balances = [...dedupedBySite.values()];
  if (balances.length === 0) {
    return {
      displayLabel: null,
      formattedAmount: null,
      siteNamesLabel: null,
      currency: null,
      hasUnlimited: false,
      configuredCount,
      resolvedCount: 0,
      sites: [],
      resolvedSites: [],
    };
  }

  const amountsByCurrency = new Map<string, number>();
  let hasUnlimited = false;
  for (const balance of balances) {
    if (balance.unlimited) {
      hasUnlimited = true;
      continue;
    }
    const remaining = computeBalanceRemainingAmount(balance);
    if (remaining === null) continue;
    const currency = normalizeBalanceCurrencyKey(balance.currency);
    amountsByCurrency.set(currency, (amountsByCurrency.get(currency) ?? 0) + remaining);
  }

  if (amountsByCurrency.size > 0) {
    const preferredCurrency = amountsByCurrency.has("USD")
      ? "USD"
      : [...amountsByCurrency.keys()][0]!;
    const amount = amountsByCurrency.get(preferredCurrency)!;
    const formattedAmount = formatCustomApiBalanceAmount(amount, preferredCurrency);
    return {
      displayLabel: formattedAmount,
      formattedAmount,
      siteNamesLabel: null,
      currency: preferredCurrency,
      hasUnlimited,
      configuredCount,
      resolvedCount: balances.length,
      sites: [],
      resolvedSites: [],
    };
  }

  return {
    displayLabel: hasUnlimited ? defaultUnlimitedBalanceLabel("zh") : null,
    formattedAmount: null,
    siteNamesLabel: null,
    currency: null,
    hasUnlimited,
    configuredCount,
    resolvedCount: balances.length,
    sites: [],
    resolvedSites: [],
  };
}

export function useRefreshCustomApiBalanceGroups(
  groups: ReadonlyArray<CustomApiBalanceProviderGroup<CustomApiBalanceProviderMetadata>>,
  connection: CustomServerConnection | null,
  enabled: boolean,
): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes stale custom API balances in the shared cache while Home or Usage is visible
  useEffect(() => {
    if (!enabled || !connection) return;
    const nowMs = Date.now();
    for (const { primaryProvider, providers } of groups) {
      const { environmentId, instanceId } = primaryProvider;
      const hasFreshOrLoadingMember = providers.some((member) => {
        if (member.environmentId !== environmentId) return false;
        const existing = getCachedCustomApiBalance(environmentId, member.instanceId);
        return (
          existing !== null &&
          (existing.loading ||
            (existing.fetchedAt > 0 && nowMs - existing.fetchedAt < CUSTOM_API_BALANCE_TTL_MS))
        );
      });
      if (!hasFreshOrLoadingMember) {
        void fetchCachedCustomApiBalance({ environmentId, instanceId, connection });
      }
    }
  }, [connection, enabled, groups]);
}

export function useMobileCustomApiBalances(
  environmentId: EnvironmentId | null,
  providers: ReadonlyArray<ServerProvider>,
  options?: {
    readonly enabled?: boolean;
    readonly providerInstances?: ServerSettings["providerInstances"] | undefined;
    readonly locale?: "zh" | "en" | undefined;
  },
): {
  readonly summary: MobileCustomApiBalanceSummary;
  readonly loading: boolean;
  readonly refresh: () => void;
} {
  const isPhoneLocal = isPhoneLocalEnvironmentId(environmentId);
  const enabled = options?.enabled !== false && !isPhoneLocal;
  const locale = options?.locale ?? "zh";
  const preparedOption = usePreparedConnection(isPhoneLocal ? null : environmentId);
  const connection = useMemo(
    () =>
      isPhoneLocal ? null : resolveMobileCustomApiConnection(Option.getOrNull(preparedOption)),
    [isPhoneLocal, preparedOption],
  );
  const customApiProviders = useMemo(
    () =>
      environmentId && !isPhoneLocal
        ? collectMobileCustomApiBalanceProviders(
            environmentId,
            providers,
            options?.providerInstances,
          )
        : [],
    [environmentId, isPhoneLocal, options?.providerInstances, providers],
  );
  const configuredGroups = useMemo(
    () => groupCustomApiBalanceProviders(customApiProviders),
    [customApiProviders],
  );

  // Subscribe to cache revisions so updates from Settings / Usage / Home stay in sync.
  useSyncExternalStore(
    subscribeCustomApiBalanceStore,
    getCustomApiBalanceSnapshotVersion,
    getCustomApiBalanceSnapshotVersion,
  );

  useRefreshCustomApiBalanceGroups(configuredGroups, connection, enabled);

  const items =
    environmentId && !isPhoneLocal
      ? customApiProviders.map((provider) => ({
          provider,
          entry: cache.get(balanceCacheKey(environmentId, provider.instanceId)) ?? null,
        }))
      : [];

  const summary = summarizeMobileCustomApiBalanceEntries(items, { locale });
  const loading = summary.sites.some((site) => site.checking);

  const refresh = () => {
    if (!environmentId || isPhoneLocal || !connection) return;
    for (const site of summary.sites) {
      void fetchCachedCustomApiBalance({
        environmentId,
        instanceId: site.primaryProvider.instanceId,
        connection,
        force: true,
      });
    }
  };

  return { summary, loading, refresh };
}

export function __resetCustomApiBalanceStoreForTests(): void {
  cache.clear();
  inFlight.clear();
  listeners.clear();
  snapshotVersion = 0;
}
