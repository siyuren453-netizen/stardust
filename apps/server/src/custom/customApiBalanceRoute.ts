import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  ClaudeSettings,
  CodexSettings,
  CustomApiProtocol,
  CustomApiSettings,
  ProviderInstanceId,
  SettingsSecretValue,
  isSecretReference,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import {
  CustomApiClientError,
  resolveEffectiveCustomApiBaseUrl,
  toClientErrorFromFetch,
  toCustomApiClientError,
  validateCustomApiBaseUrl,
  verifyCustomApiDnsTarget,
  type CustomApiDnsLookup,
} from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";

export const CUSTOM_API_BALANCE_PATH = "/api/custom/custom-api-balance";

const DEFAULT_PROBE_TIMEOUT_MS = 6_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 18_000;
const NEW_API_QUOTA_PER_USD = 500_000;
const NEW_API_QUOTA_THRESHOLD = 10_000;

const CustomApiBalanceBody = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  protocol: Schema.optionalKey(CustomApiProtocol),
  baseUrl: Schema.optionalKey(Schema.String),
  apiKey: Schema.optionalKey(SettingsSecretValue),
});
type CustomApiBalanceBody = typeof CustomApiBalanceBody.Type;

type BalanceProviderType =
  | "sub2api"
  | "new-api"
  | "openai-billing"
  | "openrouter"
  | "deepseek"
  | "moonshot"
  | "siliconflow";

interface BalanceWindow {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt?: string;
}

interface ParsedBalancePayload {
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

interface CustomApiBalanceResponse extends ParsedBalancePayload {
  readonly ok: true;
  readonly checkedAt: string;
  readonly endpoint: string;
}

const decodeBody = Schema.decodeUnknownEffect(CustomApiBalanceBody);
const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

const JSON_HEADERS = { "cache-control": "no-store" } as const;

function jsonError(
  status: number,
  error: string,
  extra?: { readonly code?: string; readonly upstreamStatus?: number },
) {
  return HttpServerResponse.jsonUnsafe(
    {
      error,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    },
    { status, headers: JSON_HEADERS },
  );
}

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

interface SavedCustomApiSource {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: SettingsSecretValue;
}

type SavedInstanceLookup =
  | { readonly status: "ok"; readonly source: SavedCustomApiSource }
  | { readonly status: "settings_unavailable" | "wrong_driver" | "unconfigured" };

const lookupSavedCustomApiSource = Effect.fn("CustomApiBalanceRoute.lookupSavedCustomApiSource")(
  function* (instanceId: ProviderInstanceId): Effect.fn.Return<SavedInstanceLookup> {
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settingsServiceOption)) {
      return { status: "settings_unavailable" };
    }
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const savedInstance = settings?.providerInstances[instanceId];
    if (
      !savedInstance ||
      (savedInstance.driver !== "customApi" &&
        savedInstance.driver !== "claudeAgent" &&
        savedInstance.driver !== "codex")
    ) {
      return { status: "wrong_driver" };
    }

    if (savedInstance.driver === "customApi") {
      const cfg = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
      return cfg
        ? {
            status: "ok",
            source: { protocol: cfg.protocol, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey },
          }
        : { status: "unconfigured" };
    }
    if (savedInstance.driver === "claudeAgent") {
      const cfg = Option.getOrUndefined(decodeClaudeSettings(savedInstance.config));
      return cfg && cfg.customApiBaseUrl.trim() !== ""
        ? {
            status: "ok",
            source: {
              protocol: "anthropic-compatible",
              baseUrl: cfg.customApiBaseUrl,
              apiKey: cfg.customApiKey,
            },
          }
        : { status: "unconfigured" };
    }
    const cfg = Option.getOrUndefined(decodeCodexSettings(savedInstance.config));
    return cfg && cfg.setupMode !== "managed" && cfg.customApiBaseUrl.trim() !== ""
      ? {
          status: "ok",
          source: {
            protocol: "openai-compatible",
            baseUrl: cfg.customApiBaseUrl,
            apiKey: cfg.customApiKey,
          },
        }
      : { status: "unconfigured" };
  },
);

type BalanceTargetResolution =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly origin: string;
      readonly apiKey: string;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly error: string;
    };

const resolveBalanceTarget = Effect.fn("CustomApiBalanceRoute.resolveBalanceTarget")(function* (
  body: CustomApiBalanceBody,
  options: { readonly hasProvidersManageScope: boolean },
): Effect.fn.Return<BalanceTargetResolution> {
  const rawKey = body.apiKey;
  const isRequestedSecretRef = rawKey !== undefined && isSecretReference(rawKey);
  const isRedacted = rawKey === SECRET_REDACTED;
  const hasExplicitPlaintextKey =
    typeof rawKey === "string" && !isRedacted && rawKey.trim().length > 0;
  const isExplicitBlankKey =
    typeof rawKey === "string" && !isRedacted && rawKey.trim().length === 0;
  const hasExplicitBaseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim().length > 0;

  if (isExplicitBlankKey) {
    return {
      ok: false,
      status: 400,
      code: "missing_api_key",
      error: "请先填写 API 密钥后再查询余额。",
    };
  }

  const wantsSavedKey =
    isRequestedSecretRef || isRedacted || (rawKey === undefined && body.instanceId !== undefined);

  if (!hasExplicitPlaintextKey && !wantsSavedKey) {
    return {
      ok: false,
      status: 400,
      code: "missing_api_key",
      error: "请先填写 API 密钥后再查询余额。",
    };
  }

  if (wantsSavedKey) {
    if (!options.hasProvidersManageScope) {
      return {
        ok: false,
        status: 403,
        code: "forbidden",
        error: "当前连接缺少读取已保存供应商凭据所需的管理权限。",
      };
    }

    const instanceId = body.instanceId;
    if (!instanceId) {
      return {
        ok: false,
        status: 400,
        code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
        error: isRequestedSecretRef
          ? "使用密钥引用查询余额时必须指定已保存的第三方 API 实例 ID。"
          : "请先填写 API 密钥后再查询余额。",
      };
    }

    const lookup = yield* lookupSavedCustomApiSource(instanceId);
    if (lookup.status !== "ok") {
      return {
        ok: false,
        status: isRequestedSecretRef ? 403 : 400,
        code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
        error:
          lookup.status === "settings_unavailable"
            ? isRequestedSecretRef
              ? "当前无法读取已保存的配置来校验该密钥引用。"
              : "请重新输入 API 密钥后再查询余额。"
            : lookup.status === "wrong_driver"
              ? isRequestedSecretRef
                ? "密钥引用仅限用于已保存的支持第三方 API 的供应商实例。"
                : "未找到已保存的供应商实例，请重新输入 API 密钥。"
              : "无法读取已保存的第三方 API 配置，请重新输入 API 密钥。",
      };
    }

    const savedSource = lookup.source;
    const savedEffectiveUrl = resolveEffectiveCustomApiBaseUrl(
      savedSource.protocol,
      savedSource.baseUrl,
    );
    const savedValidation = validateCustomApiBaseUrl(savedEffectiveUrl, savedSource.protocol);
    if (!savedValidation.ok) {
      return {
        ok: false,
        status: 400,
        code: "invalid_url",
        error: savedValidation.error,
      };
    }

    if (hasExplicitBaseUrl) {
      const effectiveProtocol = body.protocol ?? savedSource.protocol;
      const requestedEffectiveUrl = resolveEffectiveCustomApiBaseUrl(
        effectiveProtocol,
        body.baseUrl,
      );
      const requestedValidation = validateCustomApiBaseUrl(
        requestedEffectiveUrl,
        effectiveProtocol,
      );
      if (!requestedValidation.ok) {
        return {
          ok: false,
          status: 400,
          code: "invalid_url",
          error: requestedValidation.error,
        };
      }
      if (requestedValidation.normalizedUrl !== savedValidation.normalizedUrl) {
        return {
          ok: false,
          status: isRequestedSecretRef ? 403 : 400,
          code: "base_url_changed",
          error: isRequestedSecretRef
            ? "接口地址与已保存的供应商实例不一致，无法复用该密钥引用。"
            : "接口地址已变更，请重新输入 API 密钥后再查询余额。",
        };
      }
    }

    const storedKey = savedSource.apiKey;
    if (isRequestedSecretRef) {
      if (
        !isSecretReference(storedKey) ||
        storedKey.provider !== rawKey.provider ||
        storedKey.reference !== rawKey.reference
      ) {
        return {
          ok: false,
          status: 403,
          code: "secret_reference_mismatch",
          error: "密钥引用与该第三方 API 实例已保存的凭据不匹配。",
        };
      }
    }

    let resolvedKey: string;
    if (isSecretReference(storedKey)) {
      const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);
      if (Option.isNone(secretResolverOption)) {
        return {
          ok: false,
          status: 400,
          code: "secret_unavailable",
          error: "当前运行环境暂不支持解析密钥库引用。",
        };
      }
      const secretResult = yield* requireSettingsSecret(secretResolverOption.value, storedKey).pipe(
        Effect.map((apiKey) => ({ ok: true as const, apiKey })),
        Effect.catch((cause) =>
          Effect.succeed({
            ok: false as const,
            error: cause.message,
          }),
        ),
      );
      if (!secretResult.ok) {
        return {
          ok: false,
          status: 400,
          code: "secret_unavailable",
          error: secretResult.error,
        };
      }
      resolvedKey = secretResult.apiKey.trim();
    } else {
      resolvedKey = storedKey.trim();
    }

    if (resolvedKey.length === 0) {
      return {
        ok: false,
        status: 400,
        code: "missing_api_key",
        error: "当前实例未配置 API 密钥，无法查询余额。",
      };
    }

    return {
      ok: true,
      normalizedUrl: savedValidation.normalizedUrl,
      origin: savedValidation.origin,
      apiKey: resolvedKey,
    };
  }

  let effectiveProtocol: CustomApiProtocol = body.protocol ?? "openai-compatible";
  let effectiveRawUrl = body.baseUrl;
  if (!hasExplicitBaseUrl && body.instanceId !== undefined) {
    const lookup = yield* lookupSavedCustomApiSource(body.instanceId);
    if (lookup.status === "ok") {
      effectiveProtocol = body.protocol ?? lookup.source.protocol;
      effectiveRawUrl = lookup.source.baseUrl;
    }
  }

  const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(effectiveProtocol, effectiveRawUrl);
  const validation = validateCustomApiBaseUrl(effectiveBaseUrl, effectiveProtocol);
  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      code: "invalid_url",
      error: validation.error,
    };
  }

  return {
    ok: true,
    normalizedUrl: validation.normalizedUrl,
    origin: validation.origin,
    apiKey: (rawKey as string).trim(),
  };
});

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
}): Promise<ProbeFetchOutcome> {
  const signal = AbortSignal.any([
    input.overallSignal,
    AbortSignal.timeout(input.perProbeTimeoutMs),
  ]);
  let response: Response;
  try {
    response = await input.fetchFn(input.url, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.apiKey}`,
      },
      redirect: "error",
      signal,
    });
  } catch (cause) {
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

  let text: string;
  try {
    text = await response.text();
  } catch {
    return { kind: "skip" };
  }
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

async function probeCustomApiBalance(input: {
  readonly normalizedUrl: string;
  readonly origin: string;
  readonly apiKey: string;
  readonly checkedAt: string;
  readonly usageStartDate: string;
  readonly usageEndDate: string;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<CustomApiBalanceResponse> {
  await verifyCustomApiDnsTarget(input.normalizedUrl, input.dnsLookup);

  const fetchFn = input.fetchImpl ?? fetch;
  const perProbeTimeoutMs = input.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const overallSignal = AbortSignal.timeout(
    Math.max(DEFAULT_TOTAL_TIMEOUT_MS, perProbeTimeoutMs * 3),
  );

  let authErrorStatus: number | undefined;
  let sawTimeout = false;
  let redirectCount = 0;
  let totalAttempts = 0;

  const runFetch = async (path: string): Promise<Record<string, unknown> | null> => {
    totalAttempts += 1;
    const outcome = await fetchProbeJson({
      url: `${input.origin}${path}`,
      apiKey: input.apiKey,
      fetchFn,
      perProbeTimeoutMs,
      overallSignal,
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

  const buildResponse = (parsed: ParsedBalancePayload): CustomApiBalanceResponse => ({
    ok: true,
    checkedAt: input.checkedAt,
    endpoint: input.origin,
    ...parsed,
  });

  // 1. Sub2API: GET {origin}/v1/usage
  const sub2ApiData = await runFetch("/v1/usage");
  if (sub2ApiData) {
    const parsed = parseSub2Api(sub2ApiData);
    if (parsed) return buildResponse(parsed);
  }

  // 2. New API / One API: GET {origin}/api/usage/token
  const newApiData = await runFetch("/api/usage/token");
  if (newApiData) {
    const parsed = parseNewApi(newApiData);
    if (parsed) return buildResponse(parsed);
  }

  // 3. OpenRouter: GET {origin}/api/v1/credits or /api/v1/key
  const openRouterCredits = await runFetch("/api/v1/credits");
  if (openRouterCredits) {
    const parsed = parseOpenRouterCredits(openRouterCredits);
    if (parsed) return buildResponse(parsed);
  }
  const openRouterKey = await runFetch("/api/v1/key");
  if (openRouterKey) {
    const parsed = parseOpenRouterKey(openRouterKey);
    if (parsed) return buildResponse(parsed);
  }

  // 4. DeepSeek: GET {origin}/user/balance
  const deepSeekData = await runFetch("/user/balance");
  if (deepSeekData) {
    const parsed = parseDeepSeek(deepSeekData);
    if (parsed) return buildResponse(parsed);
  }

  // 5. Moonshot: GET {origin}/v1/users/me/balance
  const moonshotData = await runFetch("/v1/users/me/balance");
  if (moonshotData) {
    const parsed = parseMoonshot(moonshotData);
    if (parsed) return buildResponse(parsed);
  }

  // 6. SiliconFlow: GET {origin}/v1/user/info
  const siliconFlowData = await runFetch("/v1/user/info");
  if (siliconFlowData) {
    const parsed = parseSiliconFlow(siliconFlowData);
    if (parsed) return buildResponse(parsed);
  }

  // 7. OpenAI / One API classic billing: subscription + usage, or credit_grants
  const subscriptionData = await runFetch("/v1/dashboard/billing/subscription");
  if (subscriptionData && parseOpenAiSubscription(subscriptionData) !== null) {
    const usageOutcome = await fetchProbeJson({
      url: `${input.origin}/v1/dashboard/billing/usage?start_date=${input.usageStartDate}&end_date=${input.usageEndDate}`,
      apiKey: input.apiKey,
      fetchFn,
      perProbeTimeoutMs,
      overallSignal,
    });
    const parsed = parseOpenAiSubscription(
      subscriptionData,
      usageOutcome.kind === "json" ? usageOutcome.data : undefined,
    );
    if (parsed) return buildResponse(parsed);
  }

  const creditGrantsData = await runFetch("/v1/dashboard/billing/credit_grants");
  if (creditGrantsData) {
    const parsed = parseOpenAiCreditGrants(creditGrantsData);
    if (parsed) return buildResponse(parsed);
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
  if (sawTimeout) {
    throw new CustomApiClientError({
      message: "查询余额超时，请检查网络连接或接口地址是否可达。",
      code: "timeout",
      retryable: true,
    });
  }
  throw new CustomApiClientError({
    message: "该中转站暂不支持通过接口自动查询余额。",
    code: "unsupported",
    retryable: false,
  });
}

export function makeLayerCustomApiBalanceRoute(options?: {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
  readonly timeoutMs?: number | undefined;
}) {
  return HttpRouter.add(
    "POST",
    CUSTOM_API_BALANCE_PATH,
    Effect.gen(function* () {
      const session = yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);

      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "请求体必须是有效的 JSON 格式。", { code: "invalid_json" });
      }

      const decoded = yield* decodeBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({
          ok: false as const,
          error: "查询参数无效，请提供有效的实例 ID 或接口地址与密钥。",
        })),
      );
      if (!decoded.ok) {
        return jsonError(400, decoded.error, { code: "invalid_body" });
      }

      const target = yield* resolveBalanceTarget(decoded.body, {
        hasProvidersManageScope: session.scopes.includes(AuthProvidersManageScope),
      });
      if (!target.ok) {
        return jsonError(target.status, target.error, { code: target.code });
      }

      const now = yield* DateTime.now;
      const checkedAt = DateTime.formatIso(now);
      const usageStartDate = DateTime.formatIso(DateTime.subtract(now, { days: 90 })).slice(0, 10);
      const usageEndDate = DateTime.formatIso(DateTime.add(now, { days: 1 })).slice(0, 10);

      const outcome = yield* Effect.tryPromise({
        try: () =>
          probeCustomApiBalance({
            normalizedUrl: target.normalizedUrl,
            origin: target.origin,
            apiKey: target.apiKey,
            checkedAt,
            usageStartDate,
            usageEndDate,
            fetchImpl: options?.fetchImpl,
            dnsLookup: options?.dnsLookup,
            timeoutMs: options?.timeoutMs,
          }),
        catch: (cause) => toCustomApiClientError(cause, "查询第三方接口余额失败，请稍后重试。"),
      }).pipe(
        Effect.map((balance) => ({ ok: true as const, balance })),
        Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
      );

      if (!outcome.ok) {
        const cause = outcome.cause;
        // Never forward upstream 401 as HTTP 401 so clients do not treat it as T3 session expiry.
        const httpStatus =
          cause.code === "invalid_url" ||
          cause.code === "ssrf_blocked" ||
          cause.code === "redirect_blocked"
            ? 400
            : cause.code === "timeout"
              ? 504
              : 502;
        return jsonError(httpStatus, cause.message, {
          code: cause.code,
          ...(cause.status !== undefined ? { upstreamStatus: cause.status } : {}),
        });
      }

      return HttpServerResponse.jsonUnsafe(outcome.balance, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(
            jsonError(401, "当前登录状态已失效，请重新连接后再试。", { code: "unauthorized" }),
          ),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "当前连接缺少查询余额所需的读取权限。", {
              code: "forbidden",
            }),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "查询余额时发生异常，请稍后重试。", { code: "internal_error" }),
      ),
    ),
  );
}

export const layerCustomApiBalanceRoute = makeLayerCustomApiBalanceRoute();
