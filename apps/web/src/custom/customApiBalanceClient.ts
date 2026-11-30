import {
  isSecretReference,
  type CustomApiProtocol,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";

import { fetchWebCustomApi, resolveWebCustomApiTarget } from "./customHttpClient";
import { customApiText, type CustomApiCopyKey } from "./i18n/customApiText";

export const MASKED_CUSTOM_API_KEY = "\u2022\u2022\u2022\u2022\u2022\u2022";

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
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    return { ok: false, error: translate("Connection unavailable. Reconnect and try again.") };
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
