import {
  isSecretReference,
  type CustomApiProtocol,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import {
  computeBalanceRemainingAmount,
  groupCustomApiBalanceProviders,
  normalizeBalanceCurrencyKey,
  normalizeCustomApiSiteUrl,
  summarizeCustomApiBalancesBySite,
  type CustomApiBalanceProviderMetadata,
  type CustomApiBalanceSiteInput,
  type CustomApiBalanceSummaryOptions,
  type DeduplicatedCustomApiBalanceSite,
  type SummarizedCustomApiBalances,
} from "@t3tools/shared/customApiBalance";

import { fetchWebCustomApi, resolveWebCustomApiTarget } from "./customHttpClient";
import { customApiText, type CustomApiCopyKey } from "./i18n/customApiText";

export {
  groupCustomApiBalanceProviders,
  type CustomApiBalanceProviderMetadata,
  type CustomApiBalanceSiteInput,
  type CustomApiBalanceSummaryOptions,
  type DeduplicatedCustomApiBalanceSite,
  type SummarizedCustomApiBalances,
};

export const MASKED_CUSTOM_API_KEY = "\u2022\u2022\u2022\u2022\u2022\u2022";
export const CUSTOM_API_BALANCE_TTL_MS = 5 * 60_000;

const BALANCE_PROVIDER_TYPES = new Set<CustomApiBalanceProviderType>([
  "sub2api",
  "new-api",
  "openai-billing",
  "openrouter",
  "deepseek",
  "moonshot",
  "siliconflow",
]);

export type CustomApiBalanceProviderType =
  | "sub2api"
  | "new-api"
  | "openai-billing"
  | "openrouter"
  | "deepseek"
  | "moonshot"
  | "siliconflow";

export interface CustomApiBalanceWindow {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt?: string | undefined;
}

export interface CustomApiBalanceResult {
  readonly ok: true;
  readonly checkedAt: string;
  readonly providerType: CustomApiBalanceProviderType;
  readonly endpoint: string;
  readonly currency: string;
  readonly unlimited: boolean;
  readonly planName?: string | undefined;
  readonly remaining?: number | undefined;
  readonly used?: number | undefined;
  readonly total?: number | undefined;
  readonly todayCost?: number | undefined;
  readonly todayRequests?: number | undefined;
  readonly todayTokens?: number | undefined;
  readonly totalCost?: number | undefined;
  readonly expiresAt?: string | undefined;
  readonly daysUntilExpiry?: number | undefined;
  readonly windows?: ReadonlyArray<CustomApiBalanceWindow> | undefined;
}

export type QueryCustomApiBalanceOutcome =
  | CustomApiBalanceResult
  | { readonly ok: false; readonly error: string };

const CUSTOM_API_BALANCE_TIMEOUT_MS = 30_000;

function isBalanceRequestTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  if ("timedOut" in error && (error as { timedOut?: unknown }).timedOut === true) {
    return true;
  }
  return error instanceof Error && error.name === "TimeoutError";
}

export interface QueryCustomApiBalanceInput {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly protocol?: CustomApiProtocol | undefined;
  readonly baseUrl?: string | undefined;
  readonly apiKey?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly t?:
    | ((key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) => string)
    | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readOptionalFiniteNumber(
  record: Record<string, unknown>,
  key: string,
): { readonly valid: true; readonly value: number | undefined } | { readonly valid: false } {
  const raw = record[key];
  if (raw === undefined) return { valid: true, value: undefined };
  if (typeof raw !== "number" || !Number.isFinite(raw)) return { valid: false };
  return { valid: true, value: raw };
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): { readonly valid: true; readonly value: string | undefined } | { readonly valid: false } {
  const raw = record[key];
  if (raw === undefined) return { valid: true, value: undefined };
  if (typeof raw !== "string") return { valid: false };
  const trimmed = raw.trim();
  return { valid: true, value: trimmed.length > 0 ? trimmed : undefined };
}

function parseBalanceWindows(
  raw: unknown,
):
  | { readonly valid: true; readonly value: ReadonlyArray<CustomApiBalanceWindow> | undefined }
  | { readonly valid: false } {
  if (raw === undefined) return { valid: true, value: undefined };
  if (!Array.isArray(raw)) return { valid: false };
  const windows: CustomApiBalanceWindow[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) return { valid: false };
    const label = typeof item.label === "string" ? item.label.trim() : "";
    if (
      label.length === 0 ||
      typeof item.used !== "number" ||
      !Number.isFinite(item.used) ||
      typeof item.limit !== "number" ||
      !Number.isFinite(item.limit) ||
      typeof item.remaining !== "number" ||
      !Number.isFinite(item.remaining)
    ) {
      return { valid: false };
    }
    const resetAt = readOptionalString(item, "resetAt");
    if (!resetAt.valid) return { valid: false };
    windows.push({
      label,
      used: item.used,
      limit: item.limit,
      remaining: item.remaining,
      ...(resetAt.value !== undefined ? { resetAt: resetAt.value } : {}),
    });
  }
  return { valid: true, value: windows };
}

function parseCustomApiBalanceResult(body: unknown): CustomApiBalanceResult | null {
  if (!isPlainRecord(body) || body.ok !== true) return null;
  if (typeof body.checkedAt !== "string" || body.checkedAt.trim().length === 0) return null;
  if (
    typeof body.providerType !== "string" ||
    !BALANCE_PROVIDER_TYPES.has(body.providerType as CustomApiBalanceProviderType)
  ) {
    return null;
  }
  if (typeof body.endpoint !== "string") return null;
  if (typeof body.currency !== "string") return null;
  if (typeof body.unlimited !== "boolean") return null;

  const planName = readOptionalString(body, "planName");
  const expiresAt = readOptionalString(body, "expiresAt");
  const remaining = readOptionalFiniteNumber(body, "remaining");
  const used = readOptionalFiniteNumber(body, "used");
  const total = readOptionalFiniteNumber(body, "total");
  const todayCost = readOptionalFiniteNumber(body, "todayCost");
  const todayRequests = readOptionalFiniteNumber(body, "todayRequests");
  const todayTokens = readOptionalFiniteNumber(body, "todayTokens");
  const totalCost = readOptionalFiniteNumber(body, "totalCost");
  const daysUntilExpiry = readOptionalFiniteNumber(body, "daysUntilExpiry");
  const windows = parseBalanceWindows(body.windows);

  if (
    !planName.valid ||
    !expiresAt.valid ||
    !remaining.valid ||
    !used.valid ||
    !total.valid ||
    !todayCost.valid ||
    !todayRequests.valid ||
    !todayTokens.valid ||
    !totalCost.valid ||
    !daysUntilExpiry.valid ||
    !windows.valid
  ) {
    return null;
  }

  return {
    ok: true,
    checkedAt: body.checkedAt.trim(),
    providerType: body.providerType as CustomApiBalanceProviderType,
    endpoint: body.endpoint.trim(),
    currency: body.currency.trim(),
    unlimited: body.unlimited,
    ...(planName.value !== undefined ? { planName: planName.value } : {}),
    ...(remaining.value !== undefined ? { remaining: remaining.value } : {}),
    ...(used.value !== undefined ? { used: used.value } : {}),
    ...(total.value !== undefined ? { total: total.value } : {}),
    ...(todayCost.value !== undefined ? { todayCost: todayCost.value } : {}),
    ...(todayRequests.value !== undefined ? { todayRequests: todayRequests.value } : {}),
    ...(todayTokens.value !== undefined ? { todayTokens: todayTokens.value } : {}),
    ...(totalCost.value !== undefined ? { totalCost: totalCost.value } : {}),
    ...(expiresAt.value !== undefined ? { expiresAt: expiresAt.value } : {}),
    ...(daysUntilExpiry.value !== undefined ? { daysUntilExpiry: daysUntilExpiry.value } : {}),
    ...(windows.value !== undefined ? { windows: windows.value } : {}),
  };
}

function validateBaseUrlInput(
  rawUrl: string,
  translate: (key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) => string,
): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return translate("Enter a valid http:// or https:// Base URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return translate("Enter a valid http:// or https:// Base URL.");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    return translate("Enter a valid http:// or https:// Base URL.");
  }
  if (parsed.username || parsed.password) {
    return translate("Base URL must not include embedded credentials.");
  }
  if (parsed.search || parsed.hash) {
    return translate("Base URL must not include query parameters or fragments.");
  }
  return null;
}

export function formatBalanceMoney(amount: number, currency: string): string {
  if (!Number.isFinite(amount)) return "–";
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  const formatted = abs.toFixed(digits);
  const normalizedCurrency = currency.trim().toUpperCase();
  if (normalizedCurrency === "USD" || normalizedCurrency === "$") {
    return `${sign}$${formatted}`;
  }
  if (normalizedCurrency === "CNY" || normalizedCurrency === "RMB" || normalizedCurrency === "¥") {
    return `${sign}¥${formatted}`;
  }
  if (normalizedCurrency === "EUR" || normalizedCurrency === "€") {
    return `${sign}€${formatted}`;
  }
  if (normalizedCurrency.length === 0) {
    return `${sign}${formatted}`;
  }
  return `${sign}${formatted} ${normalizedCurrency}`;
}

export async function queryCustomApiBalance(
  input: QueryCustomApiBalanceInput,
): Promise<QueryCustomApiBalanceOutcome> {
  const translate =
    input.t ??
    ((key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) =>
      customApiText(key, values));

  const target = resolveWebCustomApiTarget(input.environmentId);
  if (input.environmentId && !target.connection) {
    return { ok: false, error: translate("Connection unavailable. Reconnect and try again.") };
  }

  const trimmedBaseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
  if (trimmedBaseUrl.length > 0) {
    const urlError = validateBaseUrlInput(trimmedBaseUrl, translate);
    if (urlError !== null) {
      return { ok: false, error: urlError };
    }
  } else if (!input.instanceId) {
    return { ok: false, error: translate("Enter a valid http:// or https:// Base URL.") };
  }

  const payload: Record<string, unknown> = {};
  if (input.instanceId) {
    payload.instanceId = input.instanceId;
  }
  if (input.protocol) {
    payload.protocol = input.protocol;
  }
  if (trimmedBaseUrl.length > 0) {
    payload.baseUrl = trimmedBaseUrl;
  }
  if (isSecretReference(input.apiKey)) {
    payload.apiKey = input.apiKey;
  } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
    payload.apiKey = input.apiKey.trim();
  }

  let response: Response;
  try {
    response = await fetchWebCustomApi("/api/custom/custom-api-balance", {
      method: "POST",
      target,
      timeoutMs: CUSTOM_API_BALANCE_TIMEOUT_MS,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch (error) {
    return {
      ok: false,
      error: isBalanceRequestTimeoutError(error)
        ? translate("Balance query timed out. Try again later.")
        : translate("Connection unavailable. Reconnect and try again."),
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 401) {
    return { ok: false, error: translate("Authorization expired. Reconnect and try again.") };
  }
  if (response.status === 403 && isPlainRecord(body) && body.code === "forbidden") {
    return {
      ok: false,
      error: translate("This connection does not have permission to check balance."),
    };
  }
  if (!response.ok) {
    const serverError =
      isPlainRecord(body) && typeof body.error === "string" && body.error.trim().length > 0
        ? body.error.trim()
        : response.status === 403
          ? translate("This connection does not have permission to check balance.")
          : translate("Could not query balance.");
    return { ok: false, error: serverError };
  }

  const parsed = parseCustomApiBalanceResult(body);
  if (parsed === null) {
    return { ok: false, error: translate("Unexpected balance response from server.") };
  }
  return parsed;
}

export interface CachedCustomApiBalanceEntry {
  readonly checking: boolean;
  readonly result?: CustomApiBalanceResult | undefined;
  readonly error?: string | undefined;
  readonly updatedAt: number;
}

let balanceCacheSnapshot: ReadonlyMap<string, CachedCustomApiBalanceEntry> = new Map();
const balanceInFlight = new Map<string, Promise<QueryCustomApiBalanceOutcome>>();
const balanceCacheListeners = new Set<() => void>();

function emitBalanceCacheChange() {
  for (const listener of balanceCacheListeners) {
    listener();
  }
}

function setBalanceCacheEntry(key: string, entry: CachedCustomApiBalanceEntry) {
  const next = new Map(balanceCacheSnapshot);
  next.set(key, entry);
  balanceCacheSnapshot = next;
  emitBalanceCacheChange();
}

export function customApiBalanceCacheKey(
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId,
): string {
  return `${environmentId}:${instanceId}`;
}

export function subscribeCustomApiBalanceCache(listener: () => void): () => void {
  balanceCacheListeners.add(listener);
  return () => {
    balanceCacheListeners.delete(listener);
  };
}

export function getCustomApiBalanceCacheSnapshot(): ReadonlyMap<
  string,
  CachedCustomApiBalanceEntry
> {
  return balanceCacheSnapshot;
}

export function clearCustomApiBalanceCache(): void {
  balanceCacheSnapshot = new Map();
  balanceInFlight.clear();
  emitBalanceCacheChange();
}

export function fetchCachedCustomApiBalance(input: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly force?: boolean | undefined;
  readonly t?: QueryCustomApiBalanceInput["t"];
}): Promise<QueryCustomApiBalanceOutcome> {
  const key = customApiBalanceCacheKey(input.environmentId, input.instanceId);
  const existing = balanceCacheSnapshot.get(key);
  if (
    !input.force &&
    existing &&
    !existing.checking &&
    Date.now() - existing.updatedAt < CUSTOM_API_BALANCE_TTL_MS
  ) {
    if (existing.result) {
      return Promise.resolve(existing.result);
    }
    if (existing.error) {
      return Promise.resolve({ ok: false, error: existing.error });
    }
  }

  const active = balanceInFlight.get(key);
  if (active) {
    return active;
  }

  setBalanceCacheEntry(key, {
    checking: true,
    ...(existing?.result ? { result: existing.result } : {}),
    updatedAt: existing?.updatedAt ?? 0,
  });

  const promise = queryCustomApiBalance({
    environmentId: input.environmentId,
    instanceId: input.instanceId,
    t: input.t,
  }).then((outcome) => {
    balanceInFlight.delete(key);
    setBalanceCacheEntry(
      key,
      outcome.ok
        ? { checking: false, result: outcome, updatedAt: Date.now() }
        : { checking: false, error: outcome.error, updatedAt: Date.now() },
    );
    return outcome;
  });

  balanceInFlight.set(key, promise);
  return promise;
}

export function summarizeAutoCustomApiBalances<TProvider extends CustomApiBalanceProviderMetadata>(
  items: ReadonlyArray<CustomApiBalanceSiteInput<TProvider, CustomApiBalanceResult>>,
  options?: Omit<CustomApiBalanceSummaryOptions, "formatAmount">,
): SummarizedCustomApiBalances<TProvider, CustomApiBalanceResult> {
  return summarizeCustomApiBalancesBySite(items, {
    ...options,
    formatAmount: formatBalanceMoney,
  });
}

export function formatAutoCustomApiBalanceSummary(
  results: readonly CustomApiBalanceResult[],
  unlimitedLabel?: string,
): string | null {
  const dedupedBySite = new Map<string, CustomApiBalanceResult>();
  results.forEach((result, index) => {
    const normalized = normalizeCustomApiSiteUrl(result.endpoint);
    const currencyKey = normalizeBalanceCurrencyKey(result.currency);
    const key = normalized ? `${normalized.host}::${currencyKey}` : `idx:${index}`;
    const existing = dedupedBySite.get(key);
    if (!existing || Date.parse(result.checkedAt) >= Date.parse(existing.checkedAt)) {
      dedupedBySite.set(key, result);
    }
  });

  const totalsByCurrency = new Map<string, number>();
  let hasUnlimited = false;

  for (const result of dedupedBySite.values()) {
    if (result.unlimited) {
      hasUnlimited = true;
      continue;
    }
    const remaining = computeBalanceRemainingAmount(result);
    if (remaining === null) {
      continue;
    }
    const currencyKey = normalizeBalanceCurrencyKey(result.currency);
    totalsByCurrency.set(currencyKey, (totalsByCurrency.get(currencyKey) ?? 0) + remaining);
  }

  if (totalsByCurrency.size > 0) {
    return [...totalsByCurrency.entries()]
      .sort(([left], [right]) => {
        if (left === "USD" && right !== "USD") return -1;
        if (right === "USD" && left !== "USD") return 1;
        return 0;
      })
      .slice(0, 2)
      .map(([currency, amount]) => formatBalanceMoney(amount, currency))
      .join(" · ");
  }

  return hasUnlimited ? (unlimitedLabel ?? customApiText("Unlimited")) : null;
}
