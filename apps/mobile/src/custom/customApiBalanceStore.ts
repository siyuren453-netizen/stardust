import {
  isCustomApiEndpointProvider,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { usePreparedConnection } from "../state/session";
import {
  formatCustomApiBalanceAmount,
  queryCustomApiBalance,
  resolveMobileCustomApiConnection,
  type CustomApiBalanceData,
  type QueryCustomApiBalanceResult,
} from "./customApiClient";
import type { CustomServerConnection } from "./customHttp";

export const CUSTOM_API_BALANCE_TTL_MS = 5 * 60_000;

export interface CustomApiBalanceCacheEntry {
  readonly data: CustomApiBalanceData | null;
  readonly error: string | null;
  readonly fetchedAt: number;
  readonly loading: boolean;
}

export interface MobileCustomApiBalanceSummary {
  readonly formattedAmount: string | null;
  readonly currency: string | null;
  readonly hasUnlimited: boolean;
  readonly configuredCount: number;
  readonly resolvedCount: number;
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshotVersion(): number {
  return snapshotVersion;
}

export function getCachedCustomApiBalance(
  environmentId: EnvironmentId | null | undefined,
  instanceId: ProviderInstanceId | null | undefined,
): CustomApiBalanceCacheEntry | null {
  if (!environmentId || !instanceId) return null;
  return cache.get(balanceCacheKey(environmentId, instanceId)) ?? null;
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

function remainingAmountOf(balance: CustomApiBalanceData): number | null {
  if (balance.remaining !== undefined && Number.isFinite(balance.remaining)) {
    return balance.remaining;
  }
  if (
    balance.total !== undefined &&
    balance.used !== undefined &&
    Number.isFinite(balance.total) &&
    Number.isFinite(balance.used)
  ) {
    return Math.max(0, balance.total - balance.used);
  }
  return null;
}

export function summarizeCustomApiBalances(
  entries: ReadonlyArray<CustomApiBalanceCacheEntry | null>,
  configuredCount: number,
): MobileCustomApiBalanceSummary {
  const balances = entries
    .map((entry) => entry?.data ?? null)
    .filter((data): data is CustomApiBalanceData => data !== null);

  if (balances.length === 0) {
    return {
      formattedAmount: null,
      currency: null,
      hasUnlimited: false,
      configuredCount,
      resolvedCount: 0,
    };
  }

  const amountsByCurrency = new Map<string, number>();
  let hasUnlimited = false;
  for (const balance of balances) {
    if (balance.unlimited) {
      hasUnlimited = true;
      continue;
    }
    const remaining = remainingAmountOf(balance);
    if (remaining === null) continue;
    const currency = (balance.currency ?? "USD").trim().toUpperCase() || "USD";
    amountsByCurrency.set(currency, (amountsByCurrency.get(currency) ?? 0) + remaining);
  }

  if (amountsByCurrency.size > 0) {
    const preferredCurrency = amountsByCurrency.has("USD")
      ? "USD"
      : [...amountsByCurrency.keys()][0]!;
    const amount = amountsByCurrency.get(preferredCurrency)!;
    return {
      formattedAmount: formatCustomApiBalanceAmount(amount, preferredCurrency),
      currency: preferredCurrency,
      hasUnlimited,
      configuredCount,
      resolvedCount: balances.length,
    };
  }

  return {
    formattedAmount: null,
    currency: null,
    hasUnlimited,
    configuredCount,
    resolvedCount: balances.length,
  };
}

export function useMobileCustomApiBalances(
  environmentId: EnvironmentId | null,
  providers: ReadonlyArray<ServerProvider>,
  options?: { readonly enabled?: boolean },
): {
  readonly summary: MobileCustomApiBalanceSummary;
  readonly loading: boolean;
  readonly refresh: () => void;
} {
  const enabled = options?.enabled !== false;
  const preparedOption = usePreparedConnection(environmentId);
  const connection = useMemo(
    () => resolveMobileCustomApiConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const customApiInstanceIds = useMemo(
    () =>
      providers
        .filter((provider) => provider.enabled && isCustomApiEndpointProvider(provider))
        .map((provider) => provider.instanceId),
    [providers],
  );

  // Subscribe to cache revisions so updates from Settings / Usage / Home stay in sync.
  useSyncExternalStore(subscribe, getSnapshotVersion, getSnapshotVersion);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes stale custom API balances under the 5-minute TTL cache when Home or Usage views are visible
  useEffect(() => {
    if (!enabled || !environmentId || !connection || customApiInstanceIds.length === 0) return;
    const nowMs = Date.now();
    for (const instanceId of customApiInstanceIds) {
      const existing = cache.get(balanceCacheKey(environmentId, instanceId));
      const stale =
        !existing ||
        existing.fetchedAt === 0 ||
        nowMs - existing.fetchedAt >= CUSTOM_API_BALANCE_TTL_MS;
      if (stale && !existing?.loading) {
        void fetchCachedCustomApiBalance({ environmentId, instanceId, connection });
      }
    }
  }, [connection, customApiInstanceIds, enabled, environmentId]);

  const entries = environmentId
    ? customApiInstanceIds.map(
        (instanceId) => cache.get(balanceCacheKey(environmentId, instanceId)) ?? null,
      )
    : [];

  const summary = summarizeCustomApiBalances(entries, customApiInstanceIds.length);
  const loading = entries.some((entry) => entry?.loading === true);

  const refresh = () => {
    if (!environmentId || !connection) return;
    for (const instanceId of customApiInstanceIds) {
      void fetchCachedCustomApiBalance({ environmentId, instanceId, connection, force: true });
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
