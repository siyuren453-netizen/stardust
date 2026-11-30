import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import {
  type CustomApiProtocol,
  type CustomModelSetting,
  type ManagedPolicySummary,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  type ProviderInstanceMutation,
  type SecretReference,
  type ServerProvider,
  type ServerSettings,
  isManagedSettingPath,
  isSecretReference,
} from "@t3tools/contracts";
import { readCustomModelEntries } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";

import {
  buildCustomApiUrl,
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import { attachMobileDpopRefresher } from "./fileTransfer";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile third-party API module intentionally uses concise Chinese status and validation copy */

export const CUSTOM_API_DRIVER_KIND = ProviderDriverKind.make("customApi");
export const CUSTOM_API_SCAN_MODELS_PATH = "/api/custom/scan-models";
export const CUSTOM_API_BALANCE_PATH = "/api/custom/custom-api-balance";
export const CUSTOM_API_SECRET_REDACTED = "\u2022\u2022\u2022\u2022\u2022\u2022";
export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

export interface CustomApiProtocolOption {
  readonly value: CustomApiProtocol;
  readonly label: string;
  readonly shortLabel: string;
  readonly placeholder: string;
}

export const CUSTOM_API_PROTOCOL_OPTIONS: ReadonlyArray<CustomApiProtocolOption> = [
  {
    value: "openai-compatible",
    label: "OpenAI 兼容",
    shortLabel: "OpenAI 兼容",
    placeholder: "https://api.openai.com/v1",
  },
  {
    value: "anthropic-compatible",
    label: "Anthropic 兼容",
    shortLabel: "Anthropic 兼容",
    placeholder: "https://api.anthropic.com",
  },
  {
    value: "ollama",
    label: "Ollama",
    shortLabel: "Ollama",
    placeholder: DEFAULT_OLLAMA_BASE_URL,
  },
];

export interface ScannedCustomApiModel {
  readonly slug: string;
  readonly name: string;
  readonly ownedBy?: string | undefined;
}

export interface CustomApiModelEntry {
  readonly slug: string;
  readonly name: string;
}

export type CustomApiBaseUrlNormalizationResult =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly wasNormalized: boolean;
      readonly isEmpty: boolean;
    }
  | {
      readonly ok: false;
      readonly normalizedUrl: "";
      readonly wasNormalized: false;
      readonly isEmpty: boolean;
      readonly error: string;
    };

export type CustomApiKeyEditMode = "unchanged" | "replace" | "clear";

export interface CustomApiInstanceDraft {
  readonly displayName: string;
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly savedNormalizedBaseUrl: string;
  readonly apiKeyInput: string;
  readonly apiKeyMode: CustomApiKeyEditMode;
  readonly hasSavedApiKey: boolean;
  readonly existingSecretReference: SecretReference | null;
  readonly models: ReadonlyArray<CustomApiModelEntry>;
  readonly enabled: boolean;
}

export interface CustomApiInstanceSummary {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly protocol: CustomApiProtocol;
  readonly protocolLabel: string;
  readonly baseUrl: string;
  readonly normalizedBaseUrl: string;
  readonly hasSavedApiKey: boolean;
  readonly isSecretReference: boolean;
  readonly enabled: boolean;
  readonly models: ReadonlyArray<CustomApiModelEntry>;
  readonly modelCount: number;
  readonly statusMessage: string | null;
  readonly managedLocked: boolean;
}

export type ScanCustomApiModelsResult =
  | {
      readonly ok: true;
      readonly models: ReadonlyArray<ScannedCustomApiModel>;
      readonly normalizedBaseUrl: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string | undefined;
      readonly statusCode?: number | undefined;
      readonly upstreamStatus?: number | undefined;
    };

export type PlanCustomApiInstanceMutationResult =
  | {
      readonly ok: true;
      readonly instanceId: ProviderInstanceId;
      readonly mutation: ProviderInstanceMutation;
      readonly normalizedBaseUrl: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readConfigRecord(instance: ProviderInstanceConfig | undefined): Record<string, unknown> {
  return isRecord(instance?.config) ? { ...instance.config } : {};
}

export function readCustomApiProtocol(raw: unknown): CustomApiProtocol {
  if (raw === "anthropic-compatible" || raw === "ollama" || raw === "openai-compatible") {
    return raw;
  }
  return "openai-compatible";
}

export function formatCustomApiProtocolLabel(protocol: CustomApiProtocol): string {
  switch (protocol) {
    case "anthropic-compatible":
      return "Anthropic 兼容";
    case "ollama":
      return "Ollama";
    default:
      return "OpenAI 兼容";
  }
}

export function placeholderForCustomApiProtocol(protocol: CustomApiProtocol): string {
  switch (protocol) {
    case "anthropic-compatible":
      return "https://api.anthropic.com";
    case "ollama":
      return DEFAULT_OLLAMA_BASE_URL;
    default:
      return "https://api.openai.com/v1";
  }
}

function normalizeCustomApiPathname(pathname: string, protocol: CustomApiProtocol): string {
  let clean = pathname.replace(/\/{2,}/gu, "/").replace(/\/+$/u, "");
  clean = clean.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/giu, "$1");

  if (protocol === "openai-compatible") {
    const stripped = clean.replace(/\/(?:chat\/completions|completions|responses|models)$/iu, "");
    clean = stripped.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/giu, "$1").replace(/\/+$/u, "");
  } else if (protocol === "anthropic-compatible") {
    const stripped = clean.replace(/\/(?:messages|models)$/iu, "");
    clean = stripped.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/giu, "$1").replace(/\/+$/u, "");
  } else if (protocol === "ollama") {
    clean = clean
      .replace(
        /\/(?:api\/(?:chat|generate|tags|show)|api|v1\/(?:chat\/completions|models)|v1)$/iu,
        "",
      )
      .replace(/\/+$/u, "");
  }

  return clean;
}

export function normalizeCustomApiBaseUrl(
  protocol: CustomApiProtocol,
  rawUrl: string,
): CustomApiBaseUrlNormalizationResult {
  const trimmed = rawUrl.replace(/^[\s\u200B-\u200D\uFEFF]+|[\s\u200B-\u200D\uFEFF]+$/gu, "");
  if (trimmed.length === 0) {
    if (protocol === "ollama") {
      return {
        ok: true,
        normalizedUrl: DEFAULT_OLLAMA_BASE_URL,
        wasNormalized: false,
        isEmpty: true,
      };
    }
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: true,
      error: "请填写接口地址（Base URL）。",
    };
  }
  if (trimmed.length > 2048) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "接口地址过长，不能超过 2048 个字符。",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "接口地址格式无效，请填写以 http:// 或 https:// 开头的完整地址。",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "仅支持 http:// 或 https:// 协议的接口地址。",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "接口地址不能包含内嵌账号或密码，请将密钥填在 API 密钥栏。",
    };
  }
  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "接口地址不能包含查询参数（?）或锚点（#），请填写纯接口根地址。",
    };
  }
  if (!parsed.hostname) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      error: "接口地址缺少有效域名或主机名。",
    };
  }

  const normalizedUrl = `${parsed.origin}${normalizeCustomApiPathname(parsed.pathname, protocol)}`;
  return {
    ok: true,
    normalizedUrl,
    wasNormalized: normalizedUrl !== trimmed,
    isEmpty: false,
  };
}

export function resolveMobileCustomApiConnection(
  prepared:
    | (Pick<PreparedConnection, "httpBaseUrl" | "httpAuthorization"> &
        Partial<Pick<PreparedConnection, "environmentId" | "target">>)
    | null
    | undefined,
): CustomServerConnection | null {
  return attachMobileDpopRefresher(resolveCustomServerConnectionFromPrepared(prepared));
}

export function createEmptyCustomApiDraft(
  protocol: CustomApiProtocol = "openai-compatible",
): CustomApiInstanceDraft {
  return {
    displayName: "",
    protocol,
    baseUrl: protocol === "ollama" ? DEFAULT_OLLAMA_BASE_URL : "",
    savedNormalizedBaseUrl: "",
    apiKeyInput: "",
    apiKeyMode: "replace",
    hasSavedApiKey: false,
    existingSecretReference: null,
    models: [],
    enabled: true,
  };
}

export function readCustomApiInstanceDraft(
  instance: ProviderInstanceConfig | undefined,
): CustomApiInstanceDraft {
  if (!instance) return createEmptyCustomApiDraft();
  const config = readConfigRecord(instance);
  const protocol = readCustomApiProtocol(config.protocol);
  const rawBaseUrl = typeof config.baseUrl === "string" ? config.baseUrl : "";
  const effectiveBaseUrl =
    rawBaseUrl.trim().length > 0
      ? rawBaseUrl
      : protocol === "ollama"
        ? DEFAULT_OLLAMA_BASE_URL
        : "";
  const normalizedResult = normalizeCustomApiBaseUrl(protocol, effectiveBaseUrl);
  const rawApiKey = config.apiKey;
  const existingSecretReference = isSecretReference(rawApiKey) ? rawApiKey : null;
  const hasSavedApiKey =
    existingSecretReference !== null ||
    (typeof rawApiKey === "string" && rawApiKey.trim().length > 0);
  const rawCustomModels = Array.isArray(config.customModels)
    ? (config.customModels as ReadonlyArray<CustomModelSetting>)
    : [];
  const models = readCustomModelEntries(rawCustomModels).map((entry) => ({
    slug: entry.slug,
    name: entry.name,
  }));

  return {
    displayName: instance.displayName?.trim() ?? "",
    protocol,
    baseUrl: effectiveBaseUrl,
    savedNormalizedBaseUrl: normalizedResult.ok ? normalizedResult.normalizedUrl : "",
    // Never echo saved secrets into text input fields.
    apiKeyInput: "",
    apiKeyMode: hasSavedApiKey ? "unchanged" : "replace",
    hasSavedApiKey,
    existingSecretReference,
    models,
    enabled: instance.enabled !== false && config.enabled !== false,
  };
}

function inferDefaultDisplayName(protocol: CustomApiProtocol, normalizedBaseUrl: string): string {
  if (protocol === "ollama") return "Ollama";
  try {
    const parsed = new URL(normalizedBaseUrl);
    if (parsed.hostname) return parsed.hostname;
  } catch {
    // Fall back to protocol label.
  }
  return formatCustomApiProtocolLabel(protocol);
}

export function listCustomApiInstanceSummaries(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly policy?: ManagedPolicySummary | undefined;
}): ReadonlyArray<CustomApiInstanceSummary> {
  const liveById = new Map<string, ServerProvider>(
    (input.providers ?? []).map((provider) => [provider.instanceId, provider]),
  );
  const summaries: CustomApiInstanceSummary[] = [];

  for (const [rawId, instance] of Object.entries(input.providerInstances)) {
    if (instance.driver !== CUSTOM_API_DRIVER_KIND) continue;
    const instanceId = ProviderInstanceId.make(rawId);
    const config = readConfigRecord(instance);
    const protocol = readCustomApiProtocol(config.protocol);
    const rawBaseUrl = typeof config.baseUrl === "string" ? config.baseUrl.trim() : "";
    const normalized = normalizeCustomApiBaseUrl(protocol, rawBaseUrl);
    const normalizedBaseUrl = normalized.ok ? normalized.normalizedUrl : rawBaseUrl;
    const rawApiKey = config.apiKey;
    const isRef = isSecretReference(rawApiKey);
    const hasSavedApiKey = isRef || (typeof rawApiKey === "string" && rawApiKey.trim().length > 0);
    const rawModels = Array.isArray(config.customModels)
      ? (config.customModels as ReadonlyArray<CustomModelSetting>)
      : [];
    const models = readCustomModelEntries(rawModels).map((entry) => ({
      slug: entry.slug,
      name: entry.name,
    }));
    const live = liveById.get(instanceId);
    const enabled = instance.enabled !== false && config.enabled !== false;
    const displayName =
      instance.displayName?.trim() ||
      live?.displayName?.trim() ||
      inferDefaultDisplayName(protocol, normalizedBaseUrl);
    const modelCount = Math.max(models.length, live?.models.length ?? 0);
    const statusMessage =
      !normalized.ok && rawBaseUrl.length > 0
        ? normalized.error
        : live?.message?.trim() ||
          (modelCount === 0 ? "尚未配置模型，点击编辑扫描或手动添加" : null);
    const managedLocked = Boolean(
      input.policy && isManagedSettingPath(input.policy, `providerInstances.${instanceId}`),
    );

    summaries.push({
      instanceId,
      displayName,
      protocol,
      protocolLabel: formatCustomApiProtocolLabel(protocol),
      baseUrl: rawBaseUrl,
      normalizedBaseUrl,
      hasSavedApiKey,
      isSecretReference: isRef,
      enabled,
      models,
      modelCount,
      statusMessage,
      managedLocked,
    });
  }

  return [...summaries].sort((left, right) => {
    if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
    return left.displayName.localeCompare(right.displayName);
  });
}

export function serializeCustomApiModels(
  entries: ReadonlyArray<CustomApiModelEntry>,
): CustomModelSetting[] {
  const seen = new Set<string>();
  const result: CustomModelSetting[] = [];
  for (const entry of entries) {
    const slug = entry.slug.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const name = entry.name.trim();
    result.push(name.length > 0 && name !== slug ? { slug, name } : slug);
  }
  return result;
}

export function toggleCustomApiModelEntry(
  current: ReadonlyArray<CustomApiModelEntry>,
  model: { readonly slug: string; readonly name: string },
): ReadonlyArray<CustomApiModelEntry> {
  const slug = model.slug.trim();
  if (!slug) return current;
  if (current.some((entry) => entry.slug === slug)) {
    return current.filter((entry) => entry.slug !== slug);
  }
  return [...current, { slug, name: model.name.trim() || slug }];
}

export function selectCustomApiModels(
  current: ReadonlyArray<CustomApiModelEntry>,
  modelsToSelect: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
): ReadonlyArray<CustomApiModelEntry> {
  const bySlug = new Map<string, CustomApiModelEntry>(current.map((entry) => [entry.slug, entry]));
  for (const model of modelsToSelect) {
    const slug = model.slug.trim();
    if (!slug || bySlug.has(slug)) continue;
    bySlug.set(slug, { slug, name: model.name.trim() || slug });
  }
  return [...bySlug.values()];
}

export function clearCustomApiModels(
  current: ReadonlyArray<CustomApiModelEntry>,
  modelsToClear: ReadonlyArray<{ readonly slug: string }>,
): ReadonlyArray<CustomApiModelEntry> {
  const clearSet = new Set(modelsToClear.map((model) => model.slug));
  return current.filter((entry) => !clearSet.has(entry.slug));
}

export function addManualCustomApiModel(
  current: ReadonlyArray<CustomApiModelEntry>,
  rawSlug: string,
  rawName?: string,
): ReadonlyArray<CustomApiModelEntry> {
  const slug = rawSlug.trim();
  if (!slug) return current;
  const name = (rawName ?? "").trim() || slug;
  const remaining = current.filter((entry) => entry.slug !== slug);
  return [...remaining, { slug, name }];
}

export function removeCustomApiModel(
  current: ReadonlyArray<CustomApiModelEntry>,
  slug: string,
): ReadonlyArray<CustomApiModelEntry> {
  return current.filter((entry) => entry.slug !== slug);
}

export function filterScannedCustomApiModels(
  models: ReadonlyArray<ScannedCustomApiModel>,
  query: string,
  selectedOnly: boolean,
  selectedSlugs: ReadonlySet<string>,
): ReadonlyArray<ScannedCustomApiModel> {
  const normalized = query.trim().toLowerCase();
  return models.filter((model) => {
    if (selectedOnly && !selectedSlugs.has(model.slug)) return false;
    if (!normalized) return true;
    return (
      model.slug.toLowerCase().includes(normalized) ||
      model.name.toLowerCase().includes(normalized) ||
      (model.ownedBy?.toLowerCase().includes(normalized) ?? false)
    );
  });
}

export function hasCustomApiBaseUrlChangedFromSaved(draft: CustomApiInstanceDraft): boolean {
  if (!draft.savedNormalizedBaseUrl) return false;
  const normalized = normalizeCustomApiBaseUrl(draft.protocol, draft.baseUrl);
  if (!normalized.ok) return true;
  return normalized.normalizedUrl !== draft.savedNormalizedBaseUrl;
}

export function buildCustomApiScanPayload(input: {
  readonly draft: CustomApiInstanceDraft;
  readonly instanceId?: ProviderInstanceId | null | undefined;
}):
  | {
      readonly ok: true;
      readonly payload: Record<string, unknown>;
      readonly normalizedBaseUrl: string;
    }
  | { readonly ok: false; readonly error: string } {
  const urlResult = normalizeCustomApiBaseUrl(input.draft.protocol, input.draft.baseUrl);
  if (!urlResult.ok) {
    return { ok: false, error: urlResult.error };
  }

  const payload: Record<string, unknown> = {
    protocol: input.draft.protocol,
    baseUrl: urlResult.normalizedUrl,
  };

  const typedKey = input.draft.apiKeyInput.trim();
  if (typedKey.length > 0) {
    payload.apiKey = typedKey;
  } else if (
    input.draft.apiKeyMode === "unchanged" &&
    input.draft.hasSavedApiKey &&
    input.instanceId
  ) {
    if (
      input.draft.savedNormalizedBaseUrl.length > 0 &&
      input.draft.savedNormalizedBaseUrl !== urlResult.normalizedUrl
    ) {
      if (input.draft.protocol !== "ollama") {
        return {
          ok: false,
          error: "接口地址已变更，请重新输入 API 密钥后再扫描模型。",
        };
      }
    } else {
      payload.instanceId = input.instanceId;
      payload.apiKey = input.draft.existingSecretReference ?? CUSTOM_API_SECRET_REDACTED;
    }
  }

  return { ok: true, payload, normalizedBaseUrl: urlResult.normalizedUrl };
}

export function parseCustomApiScanResponse(
  payload: unknown,
  status: number,
  fallbackBaseUrl: string,
): ScanCustomApiModelsResult {
  const record = isRecord(payload) ? payload : null;
  const code = typeof record?.code === "string" ? record.code : undefined;
  const upstreamStatus =
    typeof record?.upstreamStatus === "number" ? record.upstreamStatus : undefined;

  if (status === 401) {
    return {
      ok: false,
      error: "登录状态已失效，请重新连接主机后再试。",
      code: code ?? "unauthorized",
      statusCode: 401,
    };
  }
  if (status === 403 && code === "forbidden") {
    return {
      ok: false,
      error: "当前连接没有扫描模型的权限。",
      code,
      statusCode: 403,
    };
  }
  if (status < 200 || status >= 300) {
    const serverError =
      typeof record?.error === "string" && record.error.trim().length > 0
        ? record.error.trim()
        : status === 504
          ? "连接上游接口超时，请检查网络或代理设置。"
          : `扫描模型失败（HTTP ${status}）。`;
    return {
      ok: false,
      error: serverError,
      code,
      statusCode: status,
      upstreamStatus,
    };
  }

  const rawModels = Array.isArray(record?.models) ? record.models : [];
  const seen = new Set<string>();
  const models: ScannedCustomApiModel[] = [];
  for (const item of rawModels) {
    if (!isRecord(item)) continue;
    const slug = typeof item.slug === "string" ? item.slug.trim() : "";
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const name =
      typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : slug;
    const ownedBy =
      typeof item.ownedBy === "string" && item.ownedBy.trim().length > 0
        ? item.ownedBy.trim()
        : undefined;
    models.push({ slug, name, ...(ownedBy ? { ownedBy } : {}) });
  }

  const normalizedBaseUrl =
    typeof record?.baseUrl === "string" && record.baseUrl.trim().length > 0
      ? record.baseUrl.trim()
      : fallbackBaseUrl;

  return { ok: true, models, normalizedBaseUrl };
}

export async function scanCustomApiModelsOnMobile(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly draft: CustomApiInstanceDraft;
  readonly instanceId?: ProviderInstanceId | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ScanCustomApiModelsResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, CUSTOM_API_SCAN_MODELS_PATH)
  ) {
    return { ok: false, error: "当前未连接到主机，请重连后再试。" };
  }

  const built = buildCustomApiScanPayload({
    draft: input.draft,
    instanceId: input.instanceId,
  });
  if (!built.ok) {
    return { ok: false, error: built.error, code: "invalid_request" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: CUSTOM_API_SCAN_MODELS_PATH,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify(built.payload),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const parsedJson = (await response.json().catch(() => null)) as unknown;
    return parseCustomApiScanResponse(parsedJson, response.status, built.normalizedBaseUrl);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "扫描已取消。", code: "aborted" };
    }
    return {
      ok: false,
      error:
        error instanceof Error && error.message.trim().length > 0
          ? `扫描请求失败：${error.message.trim()}`
          : "无法连接到主机，请检查网络状态后重试。",
      code: "network_error",
    };
  }
}

export type BridgeCustomApiTarget = "claudeAgent" | "codex";

export type BridgeCustomApiResult =
  | {
      readonly ok: true;
      readonly instanceId: ProviderInstanceId;
      readonly driver: BridgeCustomApiTarget;
      readonly displayName: string;
      readonly modelCount: number;
    }
  | { readonly ok: false; readonly error: string };

export async function bridgeCustomApiToAgent(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly sourceInstanceId: ProviderInstanceId;
  readonly targetDriver: BridgeCustomApiTarget;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<BridgeCustomApiResult> {
  const pathname = "/api/custom/custom-api-bridge/create-agent";
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "当前未连接到主机，请重连后再试。" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({
        sourceInstanceId: input.sourceInstanceId,
        targetDriver: input.targetDriver,
      }),
      fetchImpl: input.fetchImpl,
    });
    if (response.status === 401)
      return { ok: false, error: "登录状态已失效，请重新连接主机后再试。" };
    if (response.status === 403) return { ok: false, error: "当前连接没有创建提供商的权限。" };
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        error:
          isRecord(body) && typeof body.error === "string" && body.error.trim()
            ? body.error
            : `接入失败（HTTP ${response.status}），请检查主机和接口设置。`,
      };
    }
    if (
      !isRecord(body) ||
      body.ok !== true ||
      body.driver !== input.targetDriver ||
      typeof body.instanceId !== "string" ||
      !body.instanceId.trim() ||
      typeof body.displayName !== "string" ||
      typeof body.modelCount !== "number"
    ) {
      return { ok: false, error: "主机返回了无法识别的接入结果。" };
    }
    return {
      ok: true,
      instanceId: ProviderInstanceId.make(body.instanceId),
      driver: input.targetDriver,
      displayName: body.displayName,
      modelCount: body.modelCount,
    };
  } catch {
    return { ok: false, error: "无法连接到主机，请检查网络状态后重试。" };
  }
}

export const CustomApiBalanceProviderTypeSchema = Schema.Literals([
  "sub2api",
  "new-api",
  "openai-billing",
  "openrouter",
  "deepseek",
  "moonshot",
  "siliconflow",
]);
export type CustomApiBalanceProviderType = typeof CustomApiBalanceProviderTypeSchema.Type;

export const CustomApiBalanceWindowSchema = Schema.Struct({
  label: Schema.String,
  used: Schema.Number,
  limit: Schema.Number,
  remaining: Schema.Number,
  resetAt: Schema.optional(Schema.String),
});
export type CustomApiBalanceWindow = typeof CustomApiBalanceWindowSchema.Type;

export const CustomApiBalanceResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  checkedAt: Schema.String,
  providerType: CustomApiBalanceProviderTypeSchema,
  endpoint: Schema.String,
  currency: Schema.String,
  unlimited: Schema.Boolean,
  planName: Schema.optional(Schema.String),
  remaining: Schema.optional(Schema.Number),
  used: Schema.optional(Schema.Number),
  total: Schema.optional(Schema.Number),
  todayCost: Schema.optional(Schema.Number),
  todayRequests: Schema.optional(Schema.Number),
  todayTokens: Schema.optional(Schema.Number),
  totalCost: Schema.optional(Schema.Number),
  expiresAt: Schema.optional(Schema.String),
  daysUntilExpiry: Schema.optional(Schema.Number),
  windows: Schema.optional(Schema.Array(CustomApiBalanceWindowSchema)),
});
export type CustomApiBalanceData = typeof CustomApiBalanceResponseSchema.Type;

const decodeCustomApiBalanceResponse = Schema.decodeUnknownSync(CustomApiBalanceResponseSchema);

export interface QueryCustomApiBalanceInput {
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly protocol?: CustomApiProtocol | undefined;
  readonly baseUrl?: string | undefined;
  readonly apiKey?: string | SecretReference | undefined;
}

export interface QueryCustomApiBalanceOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}

export type QueryCustomApiBalanceResult =
  | CustomApiBalanceData
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string | undefined;
      readonly statusCode?: number | undefined;
      readonly upstreamStatus?: number | undefined;
    };

export function formatCustomApiBalanceAmount(
  amount: number | null | undefined,
  currency?: string | null | undefined,
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "–";
  }
  const normalizedCurrency = (currency ?? "").trim().toUpperCase();
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const currencyPrefix =
    normalizedCurrency === "USD"
      ? "$"
      : normalizedCurrency === "CNY" || normalizedCurrency === "RMB"
        ? "¥"
        : normalizedCurrency === "EUR"
          ? "€"
          : normalizedCurrency.length > 0
            ? `${normalizedCurrency} `
            : "";

  if (abs > 0 && abs < 0.0001) {
    return `${sign}<${currencyPrefix}0.0001`;
  }
  const formattedNumber =
    abs > 0 && abs < 0.01 ? abs.toFixed(4).replace(/0+$/u, "") : abs.toFixed(2);
  return `${sign}${currencyPrefix}${formattedNumber}`;
}

export function parseCustomApiBalanceResponse(
  payload: unknown,
  status: number,
): QueryCustomApiBalanceResult {
  const record = isRecord(payload) ? payload : null;
  const code = typeof record?.code === "string" ? record.code : undefined;
  const upstreamStatus =
    typeof record?.upstreamStatus === "number" ? record.upstreamStatus : undefined;
  const serverError =
    typeof record?.error === "string" && record.error.trim().length > 0
      ? record.error.trim()
      : undefined;

  if (status === 401) {
    return {
      ok: false,
      error: "登录状态已失效，请重新连接主机后再试。",
      code: code ?? "unauthorized",
      statusCode: 401,
    };
  }
  if (status === 403) {
    return {
      ok: false,
      error: "当前连接没有查询第三方接口余额的权限。",
      code: code ?? "forbidden",
      statusCode: 403,
    };
  }
  if (status === 404) {
    const isGenericNotFound = serverError === undefined || /^not found$/iu.test(serverError);
    return {
      ok: false,
      error: isGenericNotFound ? "这台主机暂不支持查余额，请更新主机端。" : serverError,
      code: code ?? "not_found",
      statusCode: 404,
      ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
    };
  }
  if (status === 502) {
    return {
      ok: false,
      error:
        serverError ?? "上游中转站查询余额失败（HTTP 502），请稍后再试或确认该站点支持余额接口。",
      code: code ?? "upstream_error",
      statusCode: 502,
      ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
    };
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      error:
        serverError ??
        (status === 504
          ? "查询余额超时，请检查主机网络或中转站状态。"
          : `查询余额失败（HTTP ${status}）。`),
      ...(code ? { code } : {}),
      statusCode: status,
      ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
    };
  }

  try {
    return decodeCustomApiBalanceResponse(payload);
  } catch {
    return {
      ok: false,
      error: "主机返回的余额数据格式无法识别，请更新客户端或主机端后再试。",
      code: "invalid_response",
      statusCode: status,
    };
  }
}

export async function queryCustomApiBalance(
  connection: CustomServerConnection | null | undefined,
  input: QueryCustomApiBalanceInput,
  options?: QueryCustomApiBalanceOptions,
): Promise<QueryCustomApiBalanceResult> {
  if (!connection || !buildCustomApiUrl(connection.httpBaseUrl, CUSTOM_API_BALANCE_PATH)) {
    return {
      ok: false,
      error: "当前未连接到主机，请重连后再试。",
      code: "disconnected",
    };
  }

  const payload: Record<string, unknown> = {};
  if (input.instanceId !== undefined) {
    payload.instanceId = input.instanceId;
  }
  if (input.protocol !== undefined) {
    payload.protocol = input.protocol;
  }
  if (input.baseUrl !== undefined) {
    const trimmedUrl = input.baseUrl.trim();
    if (trimmedUrl.length > 0) {
      if (input.protocol !== undefined) {
        const normalized = normalizeCustomApiBaseUrl(input.protocol, trimmedUrl);
        if (!normalized.ok) {
          return { ok: false, error: normalized.error, code: "invalid_request" };
        }
        payload.baseUrl = normalized.normalizedUrl;
      } else {
        payload.baseUrl = trimmedUrl;
      }
    }
  }
  if (input.apiKey !== undefined) {
    if (isSecretReference(input.apiKey)) {
      payload.apiKey = input.apiKey;
    } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
      payload.apiKey = input.apiKey.trim();
    }
  }

  if (payload.instanceId === undefined && payload.baseUrl === undefined) {
    return {
      ok: false,
      error: "缺少接口实例或接口地址，无法查询余额。",
      code: "invalid_request",
    };
  }

  try {
    const response = await fetchCustomApi({
      connection,
      pathname: CUSTOM_API_BALANCE_PATH,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify(payload),
      fetchImpl: options?.fetchImpl,
      signal: options?.signal,
    });
    const parsedJson = (await response.json().catch(() => null)) as unknown;
    return parseCustomApiBalanceResponse(parsedJson, response.status);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "查余额已取消。", code: "aborted" };
    }
    return {
      ok: false,
      error:
        error instanceof Error && error.message.trim().length > 0
          ? `查余额请求失败：${error.message.trim()}`
          : "无法连接到主机，请检查网络状态后重试。",
      code: "network_error",
    };
  }
}

export function planCustomApiInstanceSave(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy?: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId | null;
  readonly draft: CustomApiInstanceDraft;
}): PlanCustomApiInstanceMutationResult {
  const urlResult = normalizeCustomApiBaseUrl(input.draft.protocol, input.draft.baseUrl);
  if (!urlResult.ok) {
    return { ok: false, error: urlResult.error };
  }

  const adding = input.instanceId === null;
  const displayName =
    input.draft.displayName.trim() ||
    inferDefaultDisplayName(input.draft.protocol, urlResult.normalizedUrl);

  const existingIds = new Set<string>([
    "codex",
    "claudeAgent",
    ...Object.keys(input.providerInstances),
  ]);
  const instanceId =
    input.instanceId ??
    ProviderInstanceId.make(
      deriveAvailableInstanceId(
        (candidate) =>
          deriveInstanceId(CUSTOM_API_DRIVER_KIND, candidate) || CUSTOM_API_DRIVER_KIND,
        displayName,
        existingIds,
      ),
    );

  if (input.policy && isManagedSettingPath(input.policy, `providerInstances.${instanceId}`)) {
    return {
      ok: false,
      error: `该实例由组织策略（${input.policy.organization}）托管，无法修改。`,
    };
  }

  const existing: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, instanceId)
    ? input.providerInstances[instanceId]!
    : { driver: CUSTOM_API_DRIVER_KIND };
  const { displayName: _omitDisplayName, config: _omitConfig, ...restInstance } = existing;
  const nextConfig = readConfigRecord(existing);

  nextConfig.enabled = input.draft.enabled;
  nextConfig.protocol = input.draft.protocol;
  nextConfig.baseUrl = urlResult.normalizedUrl;

  const typedKey = input.draft.apiKeyInput.trim();
  if (input.draft.apiKeyMode === "clear") {
    delete nextConfig.apiKey;
  } else if (typedKey.length > 0) {
    nextConfig.apiKey = typedKey;
  } else if (input.draft.apiKeyMode === "unchanged" && input.draft.hasSavedApiKey) {
    nextConfig.apiKey = input.draft.existingSecretReference ?? CUSTOM_API_SECRET_REDACTED;
  } else {
    delete nextConfig.apiKey;
  }

  const serializedModels = serializeCustomApiModels(input.draft.models);
  if (serializedModels.length > 0) {
    nextConfig.customModels = serializedModels;
  } else {
    delete nextConfig.customModels;
  }

  const instance: ProviderInstanceConfig = {
    ...restInstance,
    driver: CUSTOM_API_DRIVER_KIND,
    enabled: input.draft.enabled,
    displayName,
    config: nextConfig,
  };

  return {
    ok: true,
    instanceId,
    normalizedBaseUrl: urlResult.normalizedUrl,
    mutation: {
      operation: adding ? "create" : "upsert",
      instanceId,
      instance,
    },
  };
}

export function planCustomApiInstanceToggleEnabled(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy?: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
}): PlanCustomApiInstanceMutationResult {
  if (input.policy && isManagedSettingPath(input.policy, `providerInstances.${input.instanceId}`)) {
    return {
      ok: false,
      error: `该实例由组织策略（${input.policy.organization}）托管，无法修改。`,
    };
  }
  const existing = input.providerInstances[input.instanceId];
  if (!existing || existing.driver !== CUSTOM_API_DRIVER_KIND) {
    return { ok: false, error: "未找到对应的第三方 API 实例。" };
  }
  const nextConfig = readConfigRecord(existing);
  nextConfig.enabled = input.enabled;
  const protocol = readCustomApiProtocol(nextConfig.protocol);
  const rawBaseUrl = typeof nextConfig.baseUrl === "string" ? nextConfig.baseUrl : "";
  const normalized = normalizeCustomApiBaseUrl(protocol, rawBaseUrl);

  return {
    ok: true,
    instanceId: input.instanceId,
    normalizedBaseUrl: normalized.ok ? normalized.normalizedUrl : rawBaseUrl,
    mutation: {
      operation: "upsert",
      instanceId: input.instanceId,
      instance: {
        ...existing,
        enabled: input.enabled,
        config: nextConfig,
      },
    },
  };
}

export function planCustomApiInstanceRemove(input: {
  readonly policy?: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId;
}):
  | { readonly ok: true; readonly mutation: ProviderInstanceMutation }
  | { readonly ok: false; readonly error: string } {
  if (input.policy && isManagedSettingPath(input.policy, `providerInstances.${input.instanceId}`)) {
    return {
      ok: false,
      error: `该实例由组织策略（${input.policy.organization}）托管，无法删除。`,
    };
  }
  return {
    ok: true,
    mutation: {
      operation: "remove",
      instanceId: input.instanceId,
    },
  };
}
/* oxlint-enable t3code/no-untranslated-copy */
