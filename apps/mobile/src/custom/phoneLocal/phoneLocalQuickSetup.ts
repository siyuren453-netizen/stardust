import {
  PHONE_LOCAL_ENV_ID,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneLocalProviderProtocol,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";

import {
  phoneControlText,
  type PhoneControlCopyKey,
  type PhoneControlTranslator,
} from "../phoneControl/phoneControlCopy";
import {
  getPhoneControlSettings,
  updatePhoneControlSettings,
} from "../phoneControl/phoneControlSettings";
import {
  normalizeProviderOrigin,
  readLocalProviderApiKeyStrict,
  upsertLocalProvider,
  type LocalProviderRecord,
} from "./phoneLocalDb";
import {
  scanLocalProviderModels,
  type LocalProviderEndpointConfig,
} from "./phoneLocalProviderClient";
import { ensurePhoneLocalInitialized, getPhoneLocalShellSnapshot } from "./phoneLocalState";

export interface PhoneLocalQuickPreset {
  readonly id: "openai" | "claude" | "gemini" | "deepseek" | "ollama" | "custom-relay";
  readonly name: string;
  readonly copyKey: PhoneControlCopyKey;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly requiresApiKey: boolean;
}

export const PHONE_LOCAL_QUICK_PRESETS: ReadonlyArray<PhoneLocalQuickPreset> = Object.freeze([
  {
    id: "openai",
    name: "OpenAI",
    copyKey: "OpenAI",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"],
    requiresApiKey: true,
  },
  {
    id: "claude",
    name: "Claude",
    copyKey: "Claude",
    protocol: "anthropic-compatible",
    baseUrl: "https://api.anthropic.com",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    requiresApiKey: true,
  },
  {
    id: "gemini",
    name: "Gemini",
    copyKey: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    models: ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen"],
    requiresApiKey: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    copyKey: "DeepSeek",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-v4-pro", "deepseek-v4.1-flash"],
    requiresApiKey: true,
  },
  {
    id: "ollama",
    name: "Ollama",
    copyKey: "Ollama",
    protocol: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    models: [],
    requiresApiKey: false,
  },
  {
    id: "custom-relay",
    name: "",
    copyKey: "Custom Relay",
    protocol: "openai-compatible",
    baseUrl: "https://",
    models: [],
    requiresApiKey: true,
  },
]);

export interface ImportablePcProvider {
  readonly id: string;
  readonly sourceLabel: string;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly compatibilityNote?: string | undefined;
}

export interface PcEnvironmentProviderSource {
  readonly environmentId: string;
  readonly label: string;
  readonly connected?: boolean | undefined;
  readonly providerInstances?: Readonly<Record<string, unknown>> | null | undefined;
  readonly serverConfig?:
    | {
        readonly settings?:
          | {
              readonly providerInstances?:
                | Readonly<Record<string, ProviderInstanceConfig>>
                | null
                | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
}

export type ProviderBaseUrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string }
  | { readonly ok: false; readonly errorKey: PhoneControlCopyKey };

const CODEX_RESPONSES_NOTE_KEY: PhoneControlCopyKey =
  "This PC provider uses the Responses API. On-device direct mode connects via OpenAI-compatible chat; make sure your endpoint supports /chat/completions.";

const AUTH_ERROR_PATTERN =
  /\b(?:401|403)\b|unauthorized|invalid[_\s-]*api[_\s-]*key|authentication[_\s-]*(?:failed|error)|forbidden/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collapseDuplicateVersionSegments(pathname: string): string {
  return pathname.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/giu, "$1");
}

export function validateAndNormalizeProviderBaseUrl(
  protocol: PhoneLocalProviderProtocol,
  rawUrl: unknown,
): ProviderBaseUrlValidationResult {
  if (typeof rawUrl !== "string") {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }

  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.trim().length === 0
  ) {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, errorKey: "Base URL cannot include embedded username or password." };
  }
  if (parsed.search.length > 0 || trimmed.includes("?")) {
    return { ok: false, errorKey: "Base URL cannot include query parameters (?...)." };
  }
  if (parsed.hash.length > 0 || trimmed.includes("#")) {
    return { ok: false, errorKey: "Base URL cannot include URL fragments (#...)." };
  }

  let pathname = collapseDuplicateVersionSegments(
    parsed.pathname.replace(/\/{2,}/gu, "/").replace(/\/+$/u, ""),
  );
  if (protocol === "openai-compatible") {
    pathname = pathname
      .replace(/\/(?:chat\/completions|completions|responses|models)$/iu, "")
      .replace(/\/+$/u, "");
  } else if (protocol === "anthropic-compatible") {
    pathname = pathname.replace(/\/(?:messages|models)$/iu, "").replace(/\/+$/u, "");
  } else if (protocol === "gemini") {
    pathname = pathname.replace(/\/models$/iu, "").replace(/\/+$/u, "");
  } else if (protocol === "ollama") {
    pathname = pathname
      .replace(
        /\/(?:api\/(?:chat|generate|tags|show)|api|v1\/(?:chat\/completions|models)|v1)$/iu,
        "",
      )
      .replace(/\/+$/u, "");
  }
  pathname = collapseDuplicateVersionSegments(pathname).replace(/\/+$/u, "");

  return {
    ok: true,
    normalizedUrl: `${parsed.origin}${pathname}`.replace(/\/+$/u, ""),
  };
}

export function isValidHttpBaseUrl(
  raw: string,
  protocol: PhoneLocalProviderProtocol = "openai-compatible",
): boolean {
  return validateAndNormalizeProviderBaseUrl(protocol, raw).ok;
}

export function normalizeImportBaseUrl(
  protocol: PhoneLocalProviderProtocol,
  raw: unknown,
): string | null {
  const validated = validateAndNormalizeProviderBaseUrl(protocol, raw);
  return validated.ok ? validated.normalizedUrl : null;
}

function readCustomApiProtocol(raw: unknown): PhoneLocalProviderProtocol {
  if (
    raw === "openai-compatible" ||
    raw === "anthropic-compatible" ||
    raw === "gemini" ||
    raw === "ollama"
  ) {
    return raw;
  }
  return "openai-compatible";
}

function readModelIds(...sources: ReadonlyArray<unknown>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const models: string[] = [];
  for (const value of sources) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      let candidate = "";
      if (typeof item === "string") {
        candidate = item.trim();
      } else if (isRecord(item)) {
        if (typeof item.slug === "string" && item.slug.trim()) candidate = item.slug.trim();
        else if (typeof item.id === "string" && item.id.trim()) candidate = item.id.trim();
        else if (typeof item.name === "string" && item.name.trim()) candidate = item.name.trim();
      }
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        models.push(candidate);
      }
    }
  }
  return models;
}

function resolveInstanceDisplayName(
  instanceId: string,
  rawDisplayName: unknown,
  fallbackDriver: string,
): string {
  if (typeof rawDisplayName === "string" && rawDisplayName.trim().length > 0) {
    return rawDisplayName.trim();
  }
  const trimmedId = instanceId.trim();
  return trimmedId.length > 0 ? trimmedId : fallbackDriver;
}

export function extractImportablePcProviders(
  environments: ReadonlyArray<PcEnvironmentProviderSource>,
  locale = "zh-CN",
): ReadonlyArray<ImportablePcProvider> {
  const seenKeys = new Set<string>();
  const results: ImportablePcProvider[] = [];

  for (const env of environments) {
    if (!env.environmentId || env.environmentId === PHONE_LOCAL_ENV_ID) continue;
    if (env.connected === false) continue;

    const instances = env.providerInstances ?? env.serverConfig?.settings?.providerInstances;
    if (!isRecord(instances)) continue;

    const sourceLabel = env.label.trim() || env.environmentId;

    for (const [instanceId, rawInstance] of Object.entries(instances)) {
      if (!isRecord(rawInstance)) continue;
      const driver = typeof rawInstance.driver === "string" ? rawInstance.driver : "";
      const config = isRecord(rawInstance.config) ? rawInstance.config : null;
      if (!config) continue;

      let protocol: PhoneLocalProviderProtocol | null = null;
      let rawBaseUrl: unknown = null;
      let models: ReadonlyArray<string> = [];
      let compatibilityNote: string | undefined;

      if (driver === "customApi") {
        protocol = readCustomApiProtocol(config.protocol);
        rawBaseUrl = config.baseUrl;
        models = readModelIds(config.models, config.customModels);
      } else if (driver === "claudeAgent") {
        protocol = "anthropic-compatible";
        rawBaseUrl = config.customApiBaseUrl;
        models = readModelIds(config.customModels, config.models);
      } else if (driver === "codex") {
        protocol = "openai-compatible";
        rawBaseUrl = config.customApiBaseUrl;
        models = readModelIds(config.customModels, config.models);
        const wireApi = typeof config.customApiWireApi === "string" ? config.customApiWireApi : "";
        const urlUsesResponses =
          typeof rawBaseUrl === "string" && /\/responses\/?$/iu.test(rawBaseUrl.trim());
        if (wireApi !== "chat" || urlUsesResponses) {
          compatibilityNote = phoneControlText(CODEX_RESPONSES_NOTE_KEY, undefined, locale);
        }
      } else {
        continue;
      }

      const normalizedBaseUrl = normalizeImportBaseUrl(protocol, rawBaseUrl);
      if (!normalizedBaseUrl) continue;

      const name = resolveInstanceDisplayName(instanceId, rawInstance.displayName, driver);
      const dedupeKey = `${protocol}|${normalizedBaseUrl.toLowerCase()}|${name.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      results.push({
        id: `${env.environmentId}:${instanceId}`,
        sourceLabel,
        name,
        protocol,
        baseUrl: normalizedBaseUrl,
        models,
        ...(compatibilityNote ? { compatibilityNote } : {}),
      });
    }
  }

  return results;
}

export interface LocalModelReadinessSummary {
  readonly ready: boolean;
  readonly enabledProviderCount: number;
  readonly readyProviderCount: number;
  readonly modelCount: number;
}

export function summarizeLocalModelReadiness(
  providers: ReadonlyArray<Pick<LocalProviderRecord, "enabled" | "models">>,
): LocalModelReadinessSummary {
  let enabledProviderCount = 0;
  let readyProviderCount = 0;
  let modelCount = 0;

  for (const provider of providers) {
    if (!provider.enabled) continue;
    enabledProviderCount += 1;
    if (provider.models.length > 0) {
      readyProviderCount += 1;
      modelCount += provider.models.length;
    }
  }

  return {
    ready: readyProviderCount > 0 && modelCount > 0,
    enabledProviderCount,
    readyProviderCount,
    modelCount,
  };
}

export interface PhoneControlDiagnosticsSnapshot {
  readonly diagnostics: PhoneControlDiagnostics | null;
  readonly checking: boolean;
}

export interface PhoneControlDiagnosticsSettingsSlice {
  readonly iosWdaUrl: string;
  readonly guardMode: PhoneControlGuardMode;
  readonly emergencyStopped: boolean;
}

export interface PhoneControlDiagnosticsStore {
  readonly getSnapshot: () => PhoneControlDiagnosticsSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly refresh: (overrideIosWdaUrl?: string) => Promise<PhoneControlDiagnostics | null>;
}

export function createPhoneControlDiagnosticsStore(deps: {
  readonly runDiagnostics: (options: {
    readonly iosWdaUrl: string;
    readonly guardMode: PhoneControlGuardMode;
    readonly emergencyStopped: boolean;
  }) => Promise<PhoneControlDiagnostics>;
  readonly getSettings: () => PhoneControlDiagnosticsSettingsSlice;
  readonly subscribeSettings: (listener: () => void) => () => void;
  readonly subscribeAppActive: (listener: () => void) => () => void;
}): PhoneControlDiagnosticsStore {
  let snapshot: PhoneControlDiagnosticsSnapshot = Object.freeze({
    diagnostics: null,
    checking: false,
  });
  let generation = 0;
  let lastSettingsKey = "";
  let unsubscribeAppActive: (() => void) | null = null;
  let unsubscribeSettings: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const emit = (next: PhoneControlDiagnosticsSnapshot) => {
    snapshot = Object.freeze(next);
    for (const listener of listeners) {
      listener();
    }
  };

  const settingsKeyOf = (settings: PhoneControlDiagnosticsSettingsSlice) =>
    `${settings.iosWdaUrl}|${settings.guardMode}|${settings.emergencyStopped ? "1" : "0"}`;

  const refresh = async (overrideIosWdaUrl?: string): Promise<PhoneControlDiagnostics | null> => {
    const token = ++generation;
    const settings = deps.getSettings();
    const iosWdaUrl = (overrideIosWdaUrl ?? settings.iosWdaUrl).trim() || settings.iosWdaUrl;
    lastSettingsKey = settingsKeyOf({ ...settings, iosWdaUrl });
    emit({ diagnostics: snapshot.diagnostics, checking: true });

    let result: PhoneControlDiagnostics | null = null;
    try {
      result = await deps.runDiagnostics({
        iosWdaUrl,
        guardMode: settings.guardMode,
        emergencyStopped: settings.emergencyStopped,
      });
    } catch {
      result = null;
    }

    if (token !== generation) {
      return null;
    }

    emit({
      diagnostics: result ?? snapshot.diagnostics,
      checking: false,
    });
    return result;
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      lastSettingsKey = settingsKeyOf(deps.getSettings());
      unsubscribeAppActive = deps.subscribeAppActive(() => {
        void refresh();
      });
      unsubscribeSettings = deps.subscribeSettings(() => {
        const nextKey = settingsKeyOf(deps.getSettings());
        if (nextKey !== lastSettingsKey) {
          void refresh();
        }
      });
      void refresh();
    }

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        generation += 1;
        unsubscribeAppActive?.();
        unsubscribeAppActive = null;
        unsubscribeSettings?.();
        unsubscribeSettings = null;
        if (snapshot.checking) {
          snapshot = Object.freeze({ diagnostics: snapshot.diagnostics, checking: false });
        }
      }
    };
  };

  return {
    getSnapshot: () => snapshot,
    subscribe,
    refresh,
  };
}

export const PHONE_LOCAL_PROTOCOL_LABELS: Readonly<
  Record<PhoneLocalProviderProtocol, PhoneControlCopyKey>
> = {
  "openai-compatible": "OpenAI Compatible",
  "anthropic-compatible": "Anthropic Compatible",
  gemini: "Gemini",
  ollama: "Ollama",
};

export const PHONE_LOCAL_PROTOCOL_PLACEHOLDERS: Readonly<
  Record<PhoneLocalProviderProtocol, string>
> = {
  "openai-compatible": "https://api.openai.com/v1",
  "anthropic-compatible": "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com",
  ollama: "http://127.0.0.1:11434",
};

export interface PhoneLocalProviderEditorState {
  readonly id?: string | undefined;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly originalBaseUrl: string;
  readonly apiKeyOrigin: string | null;
  readonly apiKey: string;
  readonly hasExistingKey: boolean;
  readonly modelsText: string;
  readonly enabled: boolean;
  readonly selectedPresetId: PhoneLocalQuickPreset["id"] | null;
  readonly selectedPcSourceId: string | null;
  readonly compatibilityNote: string | null;
}

export const DEFAULT_EMPTY_PROVIDER_EDITOR: PhoneLocalProviderEditorState = Object.freeze({
  name: "",
  protocol: "openai-compatible",
  baseUrl: PHONE_LOCAL_PROTOCOL_PLACEHOLDERS["openai-compatible"],
  originalBaseUrl: PHONE_LOCAL_PROTOCOL_PLACEHOLDERS["openai-compatible"],
  apiKeyOrigin: null,
  apiKey: "",
  hasExistingKey: false,
  modelsText: "",
  enabled: true,
  selectedPresetId: null,
  selectedPcSourceId: null,
  compatibilityNote: null,
});

export function createEmptyProviderEditor(): PhoneLocalProviderEditorState {
  return { ...DEFAULT_EMPTY_PROVIDER_EDITOR };
}

export function isProviderEditorOriginChanged(draft: PhoneLocalProviderEditorState): boolean {
  if (!draft.id || !draft.hasExistingKey || draft.apiKey.trim().length > 0) {
    return false;
  }
  const savedOrigin = draft.apiKeyOrigin ?? normalizeProviderOrigin(draft.originalBaseUrl);
  const currentOrigin = normalizeProviderOrigin(draft.baseUrl);
  return savedOrigin !== currentOrigin;
}

export function applyQuickPresetToEditor(
  current: PhoneLocalProviderEditorState,
  preset: PhoneLocalQuickPreset,
): { readonly editor: PhoneLocalProviderEditorState; readonly clearedApiKey: boolean } {
  const clearedApiKey = current.apiKey.trim().length > 0;
  return {
    editor: {
      ...current,
      name: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      apiKey: "",
      modelsText: preset.models.join(", "),
      selectedPresetId: preset.id,
      selectedPcSourceId: null,
      compatibilityNote: null,
    },
    clearedApiKey,
  };
}

export function applyPcProviderToEditor(
  current: PhoneLocalProviderEditorState,
  item: ImportablePcProvider,
): { readonly editor: PhoneLocalProviderEditorState; readonly clearedApiKey: boolean } {
  const clearedApiKey = current.apiKey.trim().length > 0;
  return {
    editor: {
      ...current,
      name: item.name,
      protocol: item.protocol,
      baseUrl: item.baseUrl,
      apiKey: "",
      modelsText: item.models.join(", "),
      selectedPresetId: null,
      selectedPcSourceId: item.id,
      compatibilityNote: item.compatibilityNote ?? null,
    },
    clearedApiKey,
  };
}

export function updateProviderEditorBaseUrl(
  current: PhoneLocalProviderEditorState,
  nextBaseUrl: string,
): { readonly editor: PhoneLocalProviderEditorState; readonly clearedApiKey: boolean } {
  const originChanged =
    normalizeProviderOrigin(current.baseUrl) !== normalizeProviderOrigin(nextBaseUrl);
  const clearedApiKey = originChanged && current.apiKey.length > 0;
  return {
    editor: {
      ...current,
      baseUrl: nextBaseUrl,
      ...(clearedApiKey ? { apiKey: "" } : {}),
      ...(originChanged ? { selectedPcSourceId: null, compatibilityNote: null } : {}),
    },
    clearedApiKey,
  };
}

export function updateProviderEditorProtocol(
  current: PhoneLocalProviderEditorState,
  nextProtocol: PhoneLocalProviderProtocol,
): { readonly editor: PhoneLocalProviderEditorState; readonly clearedApiKey: boolean } {
  const prevPlaceholder = PHONE_LOCAL_PROTOCOL_PLACEHOLDERS[current.protocol];
  const nextBaseUrl =
    current.baseUrl.trim() === "" || current.baseUrl.trim() === prevPlaceholder
      ? PHONE_LOCAL_PROTOCOL_PLACEHOLDERS[nextProtocol]
      : current.baseUrl;
  const updated = updateProviderEditorBaseUrl(current, nextBaseUrl);
  return {
    editor: {
      ...updated.editor,
      protocol: nextProtocol,
    },
    clearedApiKey: updated.clearedApiKey,
  };
}

export function parseProviderModelsText(raw: string): ReadonlyArray<string> {
  return raw
    .split(/[,\n]+/u)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function resolveProviderEditorApiKeyStrict(
  draft: PhoneLocalProviderEditorState,
  t: PhoneControlTranslator,
): Promise<string | null> {
  const typed = draft.apiKey.trim();
  if (typed.length > 0) return typed;
  if (draft.id && draft.hasExistingKey) {
    if (isProviderEditorOriginChanged(draft)) {
      throw new Error(t("Please re-enter the API Key because the Base URL domain changed."));
    }
    let stored: string | null;
    try {
      stored = await readLocalProviderApiKeyStrict(draft.id);
    } catch (error) {
      throw new Error(
        t("Could not read the saved API Key from device keychain: {error}", {
          error: error instanceof Error ? error.message : String(error),
        }),
        { cause: error },
      );
    }
    if (!stored || !stored.trim()) {
      throw new Error(t("Saved API Key is unavailable. Please re-enter the API Key."));
    }
    return stored.trim();
  }
  return null;
}

async function resolveDefaultFetch(): Promise<typeof globalThis.fetch> {
  try {
    const mod = await import("expo/fetch");
    if (typeof mod.fetch === "function") return mod.fetch as unknown as typeof globalThis.fetch;
  } catch {
    // Fallback to globalThis.fetch outside Expo runtime.
  }
  return globalThis.fetch;
}

type ModelsEndpointProbeResult =
  | {
      readonly ok: true;
      readonly httpStatus: number;
      readonly latencyMs: number;
      readonly models: ReadonlyArray<string>;
    }
  | {
      readonly ok: false;
      readonly httpStatus: number | null;
      readonly authError: boolean;
      readonly latencyMs: number;
      readonly error: string;
    };

async function probeLocalProviderModelsEndpoint(
  config: LocalProviderEndpointConfig,
  fetchImpl?: typeof globalThis.fetch,
): Promise<ModelsEndpointProbeResult> {
  const startedAt = Date.now();
  let lastStatus: number | null = null;
  const baseFetch = fetchImpl ?? (await resolveDefaultFetch());
  const trackingFetch: typeof globalThis.fetch = async (input, init) => {
    const response = await baseFetch(input, init);
    lastStatus = response.status;
    return response;
  };
  try {
    const models = await scanLocalProviderModels(config, { fetchImpl: trackingFetch });
    return {
      ok: true,
      httpStatus: lastStatus ?? 200,
      latencyMs: Math.max(0, Date.now() - startedAt),
      models,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      httpStatus: lastStatus,
      authError: lastStatus === 401 || lastStatus === 403 || AUTH_ERROR_PATTERN.test(detail),
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: detail,
    };
  }
}

async function probeDraftProvider(
  draft: PhoneLocalProviderEditorState,
  t: PhoneControlTranslator,
  fetchImpl?: typeof globalThis.fetch,
): Promise<
  | { readonly ok: false; readonly error: string }
  | { readonly ok: true; readonly probe: ModelsEndpointProbeResult }
> {
  const validated = validateAndNormalizeProviderBaseUrl(draft.protocol, draft.baseUrl);
  if (!validated.ok) return { ok: false, error: t(validated.errorKey) };
  try {
    const apiKey = await resolveProviderEditorApiKeyStrict(draft, t);
    const probe = await probeLocalProviderModelsEndpoint(
      { protocol: draft.protocol, baseUrl: validated.normalizedUrl, apiKey },
      fetchImpl,
    );
    return { ok: true, probe };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function runProviderConnectionTest(
  draft: PhoneLocalProviderEditorState,
  t: PhoneControlTranslator,
  deps?: { readonly fetchImpl?: typeof globalThis.fetch | undefined },
): Promise<{ readonly tone: "ok" | "error"; readonly text: string }> {
  const res = await probeDraftProvider(draft, t, deps?.fetchImpl);
  if (!res.ok)
    return { tone: "error", text: t("Connection failed: {error}", { error: res.error }) };
  if (res.probe.ok) {
    return {
      tone: "ok",
      text: t("Connection succeeded ({latencyMs}ms)", { latencyMs: res.probe.latencyMs }),
    };
  }
  return { tone: "error", text: t("Connection failed: {error}", { error: res.probe.error }) };
}

export async function runProviderModelScan(
  draft: PhoneLocalProviderEditorState,
  t: PhoneControlTranslator,
  deps?: { readonly fetchImpl?: typeof globalThis.fetch | undefined },
): Promise<
  | { readonly ok: true; readonly models: ReadonlyArray<string>; readonly text: string }
  | { readonly ok: false; readonly text: string }
> {
  const res = await probeDraftProvider(draft, t, deps?.fetchImpl);
  if (!res.ok) return { ok: false, text: t("Scan failed: {error}", { error: res.error }) };
  if (!res.probe.ok) {
    return { ok: false, text: t("Scan failed: {error}", { error: res.probe.error }) };
  }
  return {
    ok: true,
    models: res.probe.models,
    text: t("Found {count} models", { count: res.probe.models.length }),
  };
}

export interface SaveProviderBannerSummary {
  readonly tone: "ok" | "warning";
  readonly text: string;
  readonly canChat: boolean;
}

export type VerifyAndSaveProviderOutcome =
  | { readonly ok: false; readonly error: string }
  | {
      readonly ok: true;
      readonly verified: boolean;
      readonly canChatImmediately: boolean;
      readonly record: LocalProviderRecord;
      readonly banner: SaveProviderBannerSummary;
    };

function buildSaveBanner(
  record: LocalProviderRecord,
  probe: ModelsEndpointProbeResult,
  t: PhoneControlTranslator,
): SaveProviderBannerSummary {
  if (probe.ok && record.models.length > 0) {
    return {
      tone: "ok",
      text: t('Saved "{name}" · Connected ({latencyMs}ms) · {count} models', {
        name: record.name,
        latencyMs: probe.latencyMs,
        count: record.models.length,
      }),
      canChat: true,
    };
  }
  if (!probe.ok && record.models.length > 0) {
    return {
      tone: "warning",
      text: t(
        'Saved "{name}", but connection check did not pass ({warning}). Check network or settings before chatting.',
        { name: record.name, warning: probe.error },
      ),
      canChat: false,
    };
  }
  return {
    tone: "warning",
    text: t('Saved "{name}", but no models were detected ({warning}). Edit to add model IDs.', {
      name: record.name,
      warning: probe.ok ? t("Unknown error") : probe.error,
    }),
    canChat: false,
  };
}

export async function verifyAndSaveLocalProvider(
  draft: PhoneLocalProviderEditorState,
  t: PhoneControlTranslator,
  deps?: { readonly fetchImpl?: typeof globalThis.fetch | undefined },
): Promise<VerifyAndSaveProviderOutcome> {
  const validated = validateAndNormalizeProviderBaseUrl(draft.protocol, draft.baseUrl);
  if (!validated.ok) return { ok: false, error: t(validated.errorKey) };
  if (isProviderEditorOriginChanged(draft)) {
    return {
      ok: false,
      error: t("Please re-enter the API Key because the Base URL domain changed."),
    };
  }
  let resolvedKey: string | null = null;
  try {
    resolvedKey = await resolveProviderEditorApiKeyStrict(draft, t);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (draft.protocol !== "ollama" && !resolvedKey) {
    return { ok: false, error: t("Please enter an API Key before verifying and saving.") };
  }

  const probe = await probeLocalProviderModelsEndpoint(
    { protocol: draft.protocol, baseUrl: validated.normalizedUrl, apiKey: resolvedKey },
    deps?.fetchImpl,
  );
  if (!probe.ok && probe.authError) {
    return {
      ok: false,
      error: t(
        "Authentication failed ({error}). Provider was not saved; please check your API Key.",
        {
          error: probe.error,
        },
      ),
    };
  }

  let models = parseProviderModelsText(draft.modelsText);
  if (probe.ok && models.length === 0) models = probe.models;
  const nextApiKey =
    draft.apiKey.trim().length > 0
      ? draft.apiKey.trim()
      : draft.id && draft.hasExistingKey
        ? undefined
        : null;

  try {
    const record = await upsertLocalProvider({
      id: draft.id,
      name: draft.name.trim() || t(PHONE_LOCAL_PROTOCOL_LABELS[draft.protocol]),
      protocol: draft.protocol,
      baseUrl: validated.normalizedUrl,
      models,
      enabled: draft.enabled,
      ...(nextApiKey !== undefined ? { apiKey: nextApiKey } : {}),
    });
    updatePhoneControlSettings({ localRuntimeEnabled: true });
    const verified = probe.ok;
    const canChatImmediately = verified && record.models.length > 0;
    return {
      ok: true,
      verified,
      canChatImmediately,
      record,
      banner: buildSaveBanner(record, probe, t),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function preparePhoneLocalChatReady(options?: {
  readonly timeoutMs?: number | undefined;
  readonly isReady?: (() => boolean) | undefined;
  readonly subscribeReady?: ((listener: () => void) => () => void) | undefined;
}): Promise<boolean> {
  const wasEnabled = getPhoneControlSettings().localRuntimeEnabled;
  if (!wasEnabled) updatePhoneControlSettings({ localRuntimeEnabled: true });
  await ensurePhoneLocalInitialized();
  await getPhoneLocalShellSnapshot();

  const maxWaitMs = Math.max(0, Math.min(400, options?.timeoutMs ?? 400));
  if (options?.isReady && options.subscribeReady) {
    const { isReady, subscribeReady } = options;
    if (isReady()) {
      await Promise.resolve();
      return true;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: (() => void) | null = null;
      const finish = (ready: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        unsubscribe?.();
        resolve(ready);
      };
      unsubscribe = subscribeReady(() => {
        if (isReady()) finish(true);
      });
      if (isReady()) {
        finish(true);
        return;
      }
      timer = setTimeout(() => finish(isReady()), maxWaitMs);
    });
  }

  await Promise.resolve();
  if (!wasEnabled && maxWaitMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(80, maxWaitMs)));
  }
  return true;
}
