// @effect-diagnostics nodeBuiltinImport:off -- Balance probes use a pinned Node connection and hash cache credentials.
import * as NodeCrypto from "node:crypto";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import type * as Undici from "undici";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import {
  CustomApiClientError,
  toClientErrorFromFetch,
  verifyCustomApiDnsTarget,
  type CustomApiDnsLookup,
} from "../provider/Drivers/CustomApiClient.ts";

import { classifyEndpointHost, isProxyFakeIpV4, lookupEgressAddresses } from "../egress.ts";

const requireUndici = NodeModule.createRequire(import.meta.url);
const MAX_PROBE_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_PROBE_TIMEOUT_MS = 4_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 12_000;
export const MAX_TOTAL_TIMEOUT_MS = 15_000;
export const DEFAULT_BALANCE_CACHE_TTL_MS = 45_000;

const ORIGIN_STRATEGY_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_ORIGIN_MEMORY_ENTRIES = 256;
const MAX_BALANCE_CACHE_ENTRIES = 256;
const NEW_API_QUOTA_PER_USD = 500_000;
const NEW_API_QUOTA_THRESHOLD = 10_000;

export type BalanceProviderType =
  | "sub2api"
  | "new-api"
  | "openai-billing"
  | "openrouter"
  | "deepseek"
  | "moonshot"
  | "siliconflow";

export interface BalanceWindow {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt?: string;
}

export interface ParsedBalancePayload {
  readonly providerType: BalanceProviderType;
  readonly currency: string;
  readonly unlimited: boolean;
  readonly planName?: string;
  readonly remaining?: number;
  readonly used?: number;
  readonly total?: number;
  readonly todayCost?: number;
  readonly todayRequests?: number;
  readonly todayTokens?: number;
  readonly totalCost?: number;
  readonly expiresAt?: string;
  readonly daysUntilExpiry?: number;
  readonly windows?: ReadonlyArray<BalanceWindow>;
}

export interface CustomApiBalanceResponse extends ParsedBalancePayload {
  readonly ok: true;
  readonly checkedAt: string;
  readonly endpoint: string;
}

type ProbeStrategyId =
  | "sub2api"
  | "new-api"
  | "openrouter-credits"
  | "openrouter-key"
  | "deepseek"
  | "moonshot"
  | "siliconflow"
  | "openai-subscription"
  | "openai-credit-grants";

const DEFAULT_PROBE_STRATEGIES: ReadonlyArray<ProbeStrategyId> = [
  "sub2api",
  "new-api",
  "openrouter-credits",
  "openrouter-key",
  "deepseek",
  "moonshot",
  "siliconflow",
  "openai-subscription",
  "openai-credit-grants",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function roundCurrency(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeIsoDate(value: unknown): string | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    const millis = value < 1_000_000_000_000 ? Math.round(value * 1_000) : Math.round(value);
    return Option.match(DateTime.make(millis), {
      onNone: () => undefined,
      onSome: (dt) => DateTime.formatIso(dt),
    });
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      return normalizeIsoDate(numeric);
    }
    return Option.match(DateTime.make(trimmed), {
      onNone: () => undefined,
      onSome: (dt) => DateTime.formatIso(dt),
    });
  }
  return undefined;
}

function mapRateLimitWindowLabel(rawWindow: string | undefined): string {
  const normalized = (rawWindow ?? "").trim().toLowerCase();
  if (normalized === "5h") return "5H";
  if (normalized === "1d" || normalized === "24h" || normalized === "daily") return "日";
  if (normalized === "7d" || normalized === "1w" || normalized === "weekly") return "7日";
  if (normalized === "30d" || normalized === "1m" || normalized === "monthly") return "月";
  return rawWindow?.trim() || "限额";
}

function parseSub2Api(data: Record<string, unknown>): ParsedBalancePayload | null {
  if (data.success === false || data.code === false) return null;
  const mode = asNonEmptyString(data.mode)?.toLowerCase();
  const quota = isRecord(data.quota) ? data.quota : undefined;
  const subscription = isRecord(data.subscription) ? data.subscription : undefined;
  const usage = isRecord(data.usage) ? data.usage : undefined;
  const today = usage && isRecord(usage.today) ? usage.today : undefined;
  const totalUsage = usage && isRecord(usage.total) ? usage.total : undefined;
  const rateLimits = Array.isArray(data.rate_limits) ? data.rate_limits : undefined;

  const windows: BalanceWindow[] = [];
  if (rateLimits) {
    for (const entry of rateLimits) {
      if (!isRecord(entry)) continue;
      const limitNum = asFiniteNumber(entry.limit);
      if (limitNum === undefined || limitNum <= 0) continue;
      const usedNum = asFiniteNumber(entry.used) ?? 0;
      const remainingNum = asFiniteNumber(entry.remaining) ?? Math.max(0, limitNum - usedNum);
      const resetAt = normalizeIsoDate(entry.reset_at ?? entry.resetAt);
      windows.push({
        label: mapRateLimitWindowLabel(asNonEmptyString(entry.window)),
        used: roundCurrency(usedNum),
        limit: roundCurrency(limitNum),
        remaining: roundCurrency(Math.max(0, remainingNum)),
        ...(resetAt ? { resetAt } : {}),
      });
    }
  }

  if (subscription) {
    const subscriptionWindows: ReadonlyArray<{
      readonly label: string;
      readonly usedKey: string;
      readonly limitKey: string;
      readonly resetKey: string;
    }> = [
      {
        label: "日",
        usedKey: "daily_usage_usd",
        limitKey: "daily_limit_usd",
        resetKey: "daily_reset_at",
      },
      {
        label: "周",
        usedKey: "weekly_usage_usd",
        limitKey: "weekly_limit_usd",
        resetKey: "weekly_reset_at",
      },
      {
        label: "月",
        usedKey: "monthly_usage_usd",
        limitKey: "monthly_limit_usd",
        resetKey: "monthly_reset_at",
      },
    ];
    for (const spec of subscriptionWindows) {
      const limitNum = asFiniteNumber(subscription[spec.limitKey]);
      if (limitNum === undefined || limitNum <= 0) continue;
      const usedNum = asFiniteNumber(subscription[spec.usedKey]) ?? 0;
      const resetAt = normalizeIsoDate(subscription[spec.resetKey]);
      windows.push({
        label: spec.label,
        used: roundCurrency(usedNum),
        limit: roundCurrency(limitNum),
        remaining: roundCurrency(Math.max(0, limitNum - usedNum)),
        ...(resetAt ? { resetAt } : {}),
      });
    }
  }

  let total: number | undefined;
  let used: number | undefined;
  let remaining: number | undefined;

  if (mode === "quota_limited" || quota !== undefined) {
    total = asFiniteNumber(quota?.limit);
    used = asFiniteNumber(quota?.used);
    remaining =
      asFiniteNumber(quota?.remaining) ??
      (total !== undefined && used !== undefined ? Math.max(0, total - used) : undefined);
  }

  if (remaining === undefined) {
    remaining = asFiniteNumber(data.remaining) ?? asFiniteNumber(data.balance);
  }
  if (total === undefined) {
    total = asFiniteNumber(data.total) ?? asFiniteNumber(data.limit);
  }
  if (used === undefined) {
    used = asFiniteNumber(data.used);
  }

  const todayCost = asFiniteNumber(today?.actual_cost) ?? asFiniteNumber(today?.cost);
  const todayRequests = asFiniteNumber(today?.requests);
  const todayTokens = asFiniteNumber(today?.total_tokens) ?? asFiniteNumber(today?.tokens);
  const totalCost = asFiniteNumber(totalUsage?.actual_cost) ?? asFiniteNumber(totalUsage?.cost);
  const planName =
    asNonEmptyString(data.planName) ??
    asNonEmptyString(data.plan_name) ??
    asNonEmptyString(subscription?.planName) ??
    asNonEmptyString(subscription?.plan_name) ??
    asNonEmptyString(subscription?.group_name);
  const expiresAt = normalizeIsoDate(
    data.expires_at ?? data.expiresAt ?? subscription?.expires_at ?? subscription?.expiresAt,
  );
  const daysUntilExpiry = asFiniteNumber(
    data.days_until_expiry ??
      data.daysUntilExpiry ??
      subscription?.days_until_expiry ??
      subscription?.daysUntilExpiry,
  );
  const unlimited = data.unlimited === true || mode === "unlimited" || quota?.unlimited === true;

  const hasSignal =
    remaining !== undefined ||
    total !== undefined ||
    used !== undefined ||
    todayCost !== undefined ||
    totalCost !== undefined ||
    windows.length > 0 ||
    unlimited;
  if (!hasSignal) return null;

  const currency = asNonEmptyString(data.currency ?? data.unit)?.toUpperCase() ?? "USD";

  return {
    providerType: "sub2api",
    currency,
    unlimited,
    ...(planName ? { planName } : {}),
    ...(remaining !== undefined ? { remaining: roundCurrency(remaining) } : {}),
    ...(used !== undefined ? { used: roundCurrency(used) } : {}),
    ...(total !== undefined ? { total: roundCurrency(total) } : {}),
    ...(todayCost !== undefined ? { todayCost: roundCurrency(todayCost) } : {}),
    ...(todayRequests !== undefined ? { todayRequests: Math.round(todayRequests) } : {}),
    ...(todayTokens !== undefined ? { todayTokens: Math.round(todayTokens) } : {}),
    ...(totalCost !== undefined ? { totalCost: roundCurrency(totalCost) } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(daysUntilExpiry !== undefined ? { daysUntilExpiry } : {}),
    ...(windows.length > 0 ? { windows } : {}),
  };
}

function parseNewApi(data: Record<string, unknown>): ParsedBalancePayload | null {
  if (data.code === false || data.success === false) return null;
  const payload = isRecord(data.data) ? data.data : undefined;
  if (!payload) return null;

  const rawGranted = asFiniteNumber(payload.total_granted);
  const rawUsed = asFiniteNumber(payload.total_used);
  const rawAvailable = asFiniteNumber(payload.total_available);
  const hasUnlimitedFlag = typeof payload.unlimited_quota === "boolean";
  if (
    rawGranted === undefined &&
    rawUsed === undefined &&
    rawAvailable === undefined &&
    !hasUnlimitedFlag
  ) {
    return null;
  }

  const unlimited = payload.unlimited_quota === true;
  const usesQuotaUnits =
    payload.object === "token_usage" ||
    [rawGranted, rawUsed, rawAvailable].some(
      (value) => value !== undefined && Math.abs(value) > NEW_API_QUOTA_THRESHOLD,
    );
  const scale = usesQuotaUnits ? NEW_API_QUOTA_PER_USD : 1;

  const used = rawUsed !== undefined ? roundCurrency(rawUsed / scale) : undefined;
  const total =
    !unlimited && rawGranted !== undefined ? roundCurrency(rawGranted / scale) : undefined;
  const remaining = unlimited
    ? undefined
    : rawAvailable !== undefined
      ? roundCurrency(rawAvailable / scale)
      : total !== undefined && used !== undefined
        ? roundCurrency(Math.max(0, total - used))
        : undefined;
  const planName = asNonEmptyString(payload.name);
  const expiresAt = normalizeIsoDate(payload.expires_at);

  return {
    providerType: "new-api",
    currency: "USD",
    unlimited,
    ...(planName ? { planName } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    ...(used !== undefined ? { used } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
}

function parseOpenRouterCredits(data: Record<string, unknown>): ParsedBalancePayload | null {
  const payload = isRecord(data.data) ? data.data : undefined;
  if (!payload) return null;
  const totalCredits = asFiniteNumber(payload.total_credits);
  const totalUsage = asFiniteNumber(payload.total_usage);
  if (totalCredits === undefined && totalUsage === undefined) return null;

  const total = totalCredits !== undefined ? roundCurrency(totalCredits) : undefined;
  const used = totalUsage !== undefined ? roundCurrency(totalUsage) : undefined;
  const remaining =
    total !== undefined && used !== undefined
      ? roundCurrency(Math.max(0, total - used))
      : undefined;

  return {
    providerType: "openrouter",
    currency: "USD",
    unlimited: false,
    ...(remaining !== undefined ? { remaining } : {}),
    ...(used !== undefined ? { used, totalCost: used } : {}),
    ...(total !== undefined ? { total } : {}),
  };
}

function parseOpenRouterKey(data: Record<string, unknown>): ParsedBalancePayload | null {
  const payload = isRecord(data.data) ? data.data : undefined;
  if (!payload) return null;
  const limit = asFiniteNumber(payload.limit);
  const limitRemaining = asFiniteNumber(payload.limit_remaining);
  const usage = asFiniteNumber(payload.usage);
  if (limit === undefined && limitRemaining === undefined && usage === undefined) return null;

  const unlimited = payload.limit === null && limitRemaining === undefined;
  const total = limit !== undefined ? roundCurrency(limit) : undefined;
  const used = usage !== undefined ? roundCurrency(usage) : undefined;
  const remaining =
    limitRemaining !== undefined
      ? roundCurrency(limitRemaining)
      : total !== undefined && used !== undefined
        ? roundCurrency(Math.max(0, total - used))
        : undefined;
  const todayCost = asFiniteNumber(payload.usage_daily);
  const planName = asNonEmptyString(payload.label);

  return {
    providerType: "openrouter",
    currency: "USD",
    unlimited,
    ...(planName ? { planName } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    ...(used !== undefined ? { used, totalCost: used } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(todayCost !== undefined ? { todayCost: roundCurrency(todayCost) } : {}),
  };
}

function parseDeepSeek(data: Record<string, unknown>): ParsedBalancePayload | null {
  if (!Array.isArray(data.balance_infos) || data.balance_infos.length === 0) return null;
  for (const entry of data.balance_infos) {
    if (!isRecord(entry)) continue;
    const totalBalance = asFiniteNumber(entry.total_balance);
    if (totalBalance === undefined) continue;
    const currency = asNonEmptyString(entry.currency)?.toUpperCase() ?? "CNY";
    return {
      providerType: "deepseek",
      currency,
      unlimited: false,
      remaining: roundCurrency(totalBalance),
    };
  }
  return null;
}

function parseMoonshot(data: Record<string, unknown>): ParsedBalancePayload | null {
  if (data.status === false) return null;
  const payload = isRecord(data.data) ? data.data : undefined;
  if (!payload) return null;
  const available = asFiniteNumber(payload.available_balance);
  if (available === undefined) return null;
  return {
    providerType: "moonshot",
    currency: "CNY",
    unlimited: false,
    remaining: roundCurrency(available),
  };
}

function parseSiliconFlow(data: Record<string, unknown>): ParsedBalancePayload | null {
  if (data.status === false) return null;
  const payload = isRecord(data.data) ? data.data : undefined;
  if (!payload) return null;
  const balance = asFiniteNumber(payload.totalBalance) ?? asFiniteNumber(payload.balance);
  if (balance === undefined) return null;
  return {
    providerType: "siliconflow",
    currency: "CNY",
    unlimited: false,
    remaining: roundCurrency(balance),
  };
}

function parseOpenAiSubscription(
  subData: Record<string, unknown>,
  usageData?: Record<string, unknown>,
): ParsedBalancePayload | null {
  const hardLimit =
    asFiniteNumber(subData.hard_limit_usd) ?? asFiniteNumber(subData.system_hard_limit_usd);
  if (hardLimit === undefined) return null;

  const unlimited = subData.unlimited_quota === true;
  const total = roundCurrency(hardLimit);
  const totalUsageCents = usageData ? asFiniteNumber(usageData.total_usage) : undefined;
  const used = totalUsageCents !== undefined ? roundCurrency(totalUsageCents / 100) : undefined;
  const remaining =
    !unlimited && used !== undefined ? roundCurrency(Math.max(0, total - used)) : undefined;
  const expiresAt = normalizeIsoDate(subData.access_until);
  const planName = isRecord(subData.plan) ? asNonEmptyString(subData.plan.title) : undefined;

  return {
    providerType: "openai-billing",
    currency: "USD",
    unlimited,
    ...(planName ? { planName } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    ...(used !== undefined ? { used, totalCost: used } : {}),
    ...(!unlimited ? { total } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
}

function parseOpenAiCreditGrants(data: Record<string, unknown>): ParsedBalancePayload | null {
  const granted = asFiniteNumber(data.total_granted);
  const used = asFiniteNumber(data.total_used);
  const available = asFiniteNumber(data.total_available);
  if (granted === undefined && used === undefined && available === undefined) return null;

  const total = granted !== undefined ? roundCurrency(granted) : undefined;
  const usedRounded = used !== undefined ? roundCurrency(used) : undefined;
  const remaining =
    available !== undefined
      ? roundCurrency(available)
      : total !== undefined && usedRounded !== undefined
        ? roundCurrency(Math.max(0, total - usedRounded))
        : undefined;

  return {
    providerType: "openai-billing",
    currency: "USD",
    unlimited: false,
    ...(remaining !== undefined ? { remaining } : {}),
    ...(usedRounded !== undefined ? { used: usedRounded, totalCost: usedRounded } : {}),
    ...(total !== undefined ? { total } : {}),
  };
}

async function resolveProbeAddresses(normalizedUrl: string, lookup: CustomApiDnsLookup) {
  const url = new URL(normalizedUrl);
  const { kind, host } = classifyEndpointHost(url);
  if (kind === "public_ip" || (kind === "loopback" && NodeNet.isIP(host))) return undefined;
  if (kind === "loopback") {
    return {
      hostname: url.hostname,
      addresses: [
        { address: "::1", family: 6 },
        { address: "127.0.0.1", family: 4 },
      ],
    };
  }

  if (kind !== "dns") {
    throw new CustomApiClientError({
      message: "目标域名或 IP 未通过公网地址校验，已拦截请求。",
      code: "ssrf_blocked",
      status: 400,
      retryable: false,
    });
  }

  let addresses: { address: string; family: number }[] = [];
  await verifyCustomApiDnsTarget(normalizedUrl, async (hostname) => {
    addresses = (await lookup(hostname)).map(({ address }) => ({
      address,
      family: NodeNet.isIP(address),
    }));
    return addresses;
  });
  if (addresses.some(({ address }) => isProxyFakeIpV4(address))) {
    throw new CustomApiClientError({
      message: "余额查询要求目标域名解析到公网 IP。",
      code: "ssrf_blocked",
      status: 400,
      retryable: false,
    });
  }
  return { hostname: url.hostname, addresses };
}

function makeProbeDispatcher(target: Awaited<ReturnType<typeof resolveProbeAddresses>>) {
  const { Agent } = requireUndici("undici") as typeof Undici;
  if (!target) return new Agent({ allowH2: false });
  const lookup: NodeNet.LookupFunction = (hostname, options, callback) => {
    const addresses = target.addresses.filter(
      ({ family }) => !options.family || options.family === family,
    );
    const first = addresses[0];
    if (hostname !== target.hostname || first === undefined) {
      callback(new Error("Balance probe has no validated address for this connection."), "");
    } else if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, first.address, first.family);
    }
  };
  return new Agent({ allowH2: false, connect: { lookup } });
}

async function readProbeBody(body: ReadableStream<Uint8Array> | null) {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_PROBE_RESPONSE_BYTES) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type ProbeFetchOutcome =
  | { readonly kind: "json"; readonly data: Record<string, unknown> }
  | { readonly kind: "skip" }
  | { readonly kind: "auth_error"; readonly status: number }
  | { readonly kind: "redirect_blocked" }
  | { readonly kind: "timeout" }
  | { readonly kind: "hard_network_error"; readonly error: CustomApiClientError };

async function fetchProbeJson(input: {
  readonly url: string;
  readonly apiKey: string;
  readonly fetchFn: typeof fetch;
  readonly perProbeTimeoutMs: number;
  readonly overallSignal: AbortSignal;
  readonly dispatcher?: Undici.Agent | undefined;
}): Promise<ProbeFetchOutcome> {
  if (input.overallSignal.aborted) {
    return { kind: "timeout" };
  }
  const signal = AbortSignal.any([
    input.overallSignal,
    AbortSignal.timeout(input.perProbeTimeoutMs),
  ]);
  let response: Response;
  try {
    const init: RequestInit = {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.apiKey}`,
      },
      redirect: "error",
      signal,
      // Node's fetch accepts the external dispatcher, whose types come from a newer undici.
      ...(input.dispatcher === undefined
        ? {}
        : { dispatcher: input.dispatcher as unknown as NonNullable<RequestInit["dispatcher"]> }),
    };
    response = await input.fetchFn(input.url, init);
  } catch (cause) {
    if (input.overallSignal.aborted) {
      return { kind: "timeout" };
    }
    const clientError = toClientErrorFromFetch(cause, undefined, input.apiKey);
    if (clientError.code === "redirect_blocked") {
      return { kind: "redirect_blocked" };
    }
    if (clientError.code === "timeout") {
      return { kind: "timeout" };
    }
    return { kind: "hard_network_error", error: clientError };
  }

  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel().catch(() => {});
    return { kind: "redirect_blocked" };
  }
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => {});
    return { kind: "auth_error", status: response.status };
  }
  if (response.status < 200 || response.status >= 300) {
    void response.body?.cancel().catch(() => {});
    return { kind: "skip" };
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (/text\/html|application\/xhtml/i.test(contentType)) {
    void response.body?.cancel().catch(() => {});
    return { kind: "skip" };
  }

  let text: string | null;
  try {
    text = await readProbeBody(response.body);
  } catch {
    return signal.aborted ? { kind: "timeout" } : { kind: "skip" };
  }
  if (text === null) return { kind: "skip" };
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.startsWith("<")) {
    return { kind: "skip" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { kind: "skip" };
  }
  if (!isRecord(parsed)) {
    return { kind: "skip" };
  }
  return { kind: "json", data: parsed };
}

function buildBalanceCacheKey(origin: string, apiKey: string): string {
  const keyHash = NodeCrypto.createHash("sha256").update(apiKey).digest("hex");
  return `${origin}\0${keyHash}`;
}

function setBoundedCache<V extends { readonly expiresAtMs: number }>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries: number,
  nowMs: number,
): void {
  cache.delete(key);
  if (cache.size >= maxEntries) {
    for (const [entryKey, entry] of cache) {
      if (nowMs >= entry.expiresAtMs) cache.delete(entryKey);
    }
    if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

export interface CustomApiBalanceProberOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
  readonly timeoutMs?: number | undefined;
  readonly totalTimeoutMs?: number | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly nowMs?: (() => number) | undefined;
}

export interface ProbeBalanceRequest {
  readonly normalizedUrl: string;
  readonly origin: string;
  readonly apiKey: string;
  readonly nowMs: number;
  readonly checkedAt: string;
  readonly usageStartDate: string;
  readonly usageEndDate: string;
}

export function createCustomApiBalanceProber(options?: CustomApiBalanceProberOptions) {
  const cacheTtlMs = Math.max(0, Math.trunc(options?.cacheTtlMs ?? DEFAULT_BALANCE_CACHE_TTL_MS));
  const resolveNowMs = (fallbackMs: number): number =>
    options?.nowMs !== undefined ? options.nowMs() : fallbackMs;
  const originStrategyMemory = new Map<
    string,
    { readonly strategy: ProbeStrategyId; readonly expiresAtMs: number }
  >();
  const balanceCache = new Map<
    string,
    { readonly response: CustomApiBalanceResponse; readonly expiresAtMs: number }
  >();
  const inFlightProbes = new Map<string, Promise<CustomApiBalanceResponse>>();

  const readRememberedStrategy = (origin: string, nowMs: number): ProbeStrategyId | undefined => {
    const entry = originStrategyMemory.get(origin);
    if (entry === undefined) return undefined;
    if (nowMs >= entry.expiresAtMs) {
      originStrategyMemory.delete(origin);
      return undefined;
    }
    return entry.strategy;
  };

  const runProbeSequence = async (
    input: ProbeBalanceRequest,
    nowMs: number,
    dispatcher?: Undici.Agent,
  ): Promise<CustomApiBalanceResponse> => {
    const fetchFn = options?.fetchImpl ?? fetch;
    const perProbeTimeoutMs = Math.max(
      1,
      Math.min(MAX_TOTAL_TIMEOUT_MS, Math.trunc(options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)),
    );
    const rawTotalBudget =
      options?.totalTimeoutMs ??
      (options?.timeoutMs !== undefined ? perProbeTimeoutMs * 3 : DEFAULT_TOTAL_TIMEOUT_MS);
    const totalTimeoutMs = Math.max(1, Math.min(MAX_TOTAL_TIMEOUT_MS, Math.trunc(rawTotalBudget)));
    const effectivePerProbeTimeoutMs = Math.min(perProbeTimeoutMs, totalTimeoutMs);
    const overallSignal = AbortSignal.timeout(totalTimeoutMs);

    let authErrorStatus: number | undefined;
    let sawTimeout = false;
    let redirectCount = 0;
    let totalAttempts = 0;

    const runFetch = async (path: string): Promise<Record<string, unknown> | null> => {
      if (overallSignal.aborted) {
        sawTimeout = true;
        return null;
      }
      totalAttempts += 1;
      const outcome = await fetchProbeJson({
        url: `${input.origin}${path}`,
        apiKey: input.apiKey,
        fetchFn,
        perProbeTimeoutMs: effectivePerProbeTimeoutMs,
        overallSignal,
        dispatcher,
      });
      if (outcome.kind === "json") return outcome.data;
      if (outcome.kind === "hard_network_error") {
        throw outcome.error;
      }
      if (outcome.kind === "auth_error") {
        authErrorStatus ??= outcome.status;
      } else if (outcome.kind === "timeout") {
        sawTimeout = true;
      } else if (outcome.kind === "redirect_blocked") {
        redirectCount += 1;
      }
      return null;
    };

    const runStrategy = async (strategy: ProbeStrategyId): Promise<ParsedBalancePayload | null> => {
      switch (strategy) {
        case "sub2api": {
          const data = await runFetch("/v1/usage");
          return data ? parseSub2Api(data) : null;
        }
        case "new-api": {
          const data = await runFetch("/api/usage/token");
          return data ? parseNewApi(data) : null;
        }
        case "openrouter-credits": {
          const data = await runFetch("/api/v1/credits");
          return data ? parseOpenRouterCredits(data) : null;
        }
        case "openrouter-key": {
          const data = await runFetch("/api/v1/key");
          return data ? parseOpenRouterKey(data) : null;
        }
        case "deepseek": {
          const data = await runFetch("/user/balance");
          return data ? parseDeepSeek(data) : null;
        }
        case "moonshot": {
          const data = await runFetch("/v1/users/me/balance");
          return data ? parseMoonshot(data) : null;
        }
        case "siliconflow": {
          const data = await runFetch("/v1/user/info");
          return data ? parseSiliconFlow(data) : null;
        }
        case "openai-subscription": {
          const subscriptionData = await runFetch("/v1/dashboard/billing/subscription");
          if (!subscriptionData || parseOpenAiSubscription(subscriptionData) === null) {
            return null;
          }
          const usageOutcome = await fetchProbeJson({
            url: `${input.origin}/v1/dashboard/billing/usage?start_date=${input.usageStartDate}&end_date=${input.usageEndDate}`,
            apiKey: input.apiKey,
            fetchFn,
            perProbeTimeoutMs: effectivePerProbeTimeoutMs,
            overallSignal,
            dispatcher,
          });
          return parseOpenAiSubscription(
            subscriptionData,
            usageOutcome.kind === "json" ? usageOutcome.data : undefined,
          );
        }
        case "openai-credit-grants": {
          const data = await runFetch("/v1/dashboard/billing/credit_grants");
          return data ? parseOpenAiCreditGrants(data) : null;
        }
      }
    };

    const remembered = readRememberedStrategy(input.origin, nowMs);
    const orderedStrategies: ReadonlyArray<ProbeStrategyId> =
      remembered !== undefined
        ? [remembered, ...DEFAULT_PROBE_STRATEGIES.filter((strategy) => strategy !== remembered)]
        : DEFAULT_PROBE_STRATEGIES;

    for (const strategy of orderedStrategies) {
      if (overallSignal.aborted) {
        sawTimeout = true;
        break;
      }
      const parsed = await runStrategy(strategy);
      if (parsed !== null) {
        const updatedAtMs = resolveNowMs(nowMs);
        setBoundedCache(
          originStrategyMemory,
          input.origin,
          { strategy, expiresAtMs: updatedAtMs + ORIGIN_STRATEGY_TTL_MS },
          MAX_ORIGIN_MEMORY_ENTRIES,
          updatedAtMs,
        );
        return {
          ok: true,
          checkedAt: input.checkedAt,
          endpoint: input.origin,
          ...parsed,
        };
      }
    }

    if (authErrorStatus !== undefined) {
      throw new CustomApiClientError({
        message: "API 密钥无效或该中转站不支持通过接口查询余额。",
        code: "auth_error",
        status: authErrorStatus,
        retryable: false,
      });
    }
    if (totalAttempts > 0 && redirectCount === totalAttempts) {
      throw new CustomApiClientError({
        message: "目标地址尝试重定向，出于安全已拦截。",
        code: "redirect_blocked",
        retryable: false,
      });
    }
    if (sawTimeout || overallSignal.aborted) {
      throw new CustomApiClientError({
        message: "查询余额超时，请检查网络连接或接口地址是否可达。",
        code: "timeout",
        retryable: true,
      });
    }
    if (remembered !== undefined) {
      originStrategyMemory.delete(input.origin);
    }
    throw new CustomApiClientError({
      message: "该中转站暂不支持通过接口自动查询余额。",
      code: "unsupported",
      retryable: false,
    });
  };

  const probeBalance = async (input: ProbeBalanceRequest): Promise<CustomApiBalanceResponse> => {
    const target = await resolveProbeAddresses(
      input.normalizedUrl,
      options?.dnsLookup ?? lookupEgressAddresses,
    );

    const nowMs = resolveNowMs(input.nowMs);
    const cacheKey = buildBalanceCacheKey(input.origin, input.apiKey);
    if (cacheTtlMs > 0) {
      const cached = balanceCache.get(cacheKey);
      if (cached !== undefined) {
        if (nowMs < cached.expiresAtMs) {
          return cached.response;
        }
        balanceCache.delete(cacheKey);
      }
    }

    const existingFlight = inFlightProbes.get(cacheKey);
    if (existingFlight !== undefined) {
      return existingFlight;
    }

    const dispatcher = options?.fetchImpl ? undefined : makeProbeDispatcher(target);
    const flight = runProbeSequence(input, nowMs, dispatcher)
      .then((response) => {
        if (cacheTtlMs > 0) {
          const completedAtMs = resolveNowMs(nowMs);
          setBoundedCache(
            balanceCache,
            cacheKey,
            { response, expiresAtMs: completedAtMs + cacheTtlMs },
            MAX_BALANCE_CACHE_ENTRIES,
            completedAtMs,
          );
        }
        return response;
      })
      .finally(() => {
        inFlightProbes.delete(cacheKey);
        void dispatcher?.destroy().catch(() => {});
      });

    inFlightProbes.set(cacheKey, flight);
    return flight;
  };

  return { probeBalance };
}
