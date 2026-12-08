import {
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneLocalProviderProtocol,
} from "@t3tools/contracts";

import {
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
import {
  PHONE_LOCAL_QUICK_PRESETS,
  extractImportablePcProviders,
  filterChatModelCandidates,
  isValidHttpBaseUrl,
  normalizeImportBaseUrl,
  normalizeUniqueModelIds,
  validateAndNormalizeProviderBaseUrl,
  type ImportablePcProvider,
  type PcEnvironmentProviderSource,
  type PhoneLocalQuickPreset,
  type ProviderBaseUrlValidationResult,
} from "./phoneLocalQuickSetupPresets";
import { ensurePhoneLocalInitialized, getPhoneLocalShellSnapshot } from "./phoneLocalState";

export {
  PHONE_LOCAL_QUICK_PRESETS,
  extractImportablePcProviders,
  filterChatModelCandidates,
  isValidHttpBaseUrl,
  normalizeImportBaseUrl,
  validateAndNormalizeProviderBaseUrl,
  type ImportablePcProvider,
  type PcEnvironmentProviderSource,
  type PhoneLocalQuickPreset,
  type ProviderBaseUrlValidationResult,
};

const AUTH_ERROR_PATTERN =
  /\b(?:401|403)\b|unauthorized|invalid[_\s-]*api[_\s-]*key|authentication[_\s-]*(?:failed|error)|forbidden/iu;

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
  readonly scannedModels: ReadonlyArray<string>;
  readonly selectedModels: ReadonlyArray<string>;
  readonly modelSearch: string;
  readonly manualModelDraft: string;
  readonly modelsCustomized: boolean;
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
  scannedModels: Object.freeze([]),
  selectedModels: Object.freeze([]),
  modelSearch: "",
  manualModelDraft: "",
  modelsCustomized: false,
  enabled: true,
  selectedPresetId: null,
  selectedPcSourceId: null,
  compatibilityNote: null,
});

export function createEmptyProviderEditor(): PhoneLocalProviderEditorState {
  return { ...DEFAULT_EMPTY_PROVIDER_EDITOR };
}

export function createProviderEditorFromRecord(
  record: LocalProviderRecord,
): PhoneLocalProviderEditorState {
  const models = normalizeUniqueModelIds(record.models);
  return {
    id: record.id,
    name: record.name,
    protocol: record.protocol,
    baseUrl: record.baseUrl,
    originalBaseUrl: record.baseUrl,
    apiKeyOrigin: record.apiKeyOrigin,
    apiKey: "",
    hasExistingKey: record.hasApiKey,
    modelsText: models.join(", "),
    scannedModels: [],
    selectedModels: models,
    modelSearch: "",
    manualModelDraft: "",
    modelsCustomized: models.length > 0,
    enabled: record.enabled,
    selectedPresetId: null,
    selectedPcSourceId: null,
    compatibilityNote: null,
  };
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
  const presetModels = normalizeUniqueModelIds(preset.models);
  return {
    editor: {
      ...current,
      name: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      apiKey: "",
      modelsText: presetModels.join(", "),
      scannedModels: [],
      selectedModels: presetModels,
      modelSearch: "",
      manualModelDraft: "",
      modelsCustomized: false,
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
  const importedModels = normalizeUniqueModelIds(item.models);
  return {
    editor: {
      ...current,
      name: item.name,
      protocol: item.protocol,
      baseUrl: item.baseUrl,
      apiKey: "",
      modelsText: importedModels.join(", "),
      scannedModels: [],
      selectedModels: importedModels,
      modelSearch: "",
      manualModelDraft: "",
      modelsCustomized: importedModels.length > 0,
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
      ...(originChanged
        ? {
            scannedModels: [],
            modelSearch: "",
            selectedPcSourceId: null,
            compatibilityNote: null,
          }
        : {}),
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
  return normalizeUniqueModelIds(
    raw
      .split(/[,\n]+/u)
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );
}

export function resolveEditorSelectedModels(
  draft: PhoneLocalProviderEditorState,
): ReadonlyArray<string> {
  if (draft.selectedModels.length > 0) {
    return normalizeUniqueModelIds(draft.selectedModels);
  }
  return parseProviderModelsText(draft.modelsText);
}

function sameModelSet(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((item) => rightSet.has(item));
}

export function isUsingPresetDefaultModels(draft: PhoneLocalProviderEditorState): boolean {
  if (draft.modelsCustomized) return false;
  const currentModels = resolveEditorSelectedModels(draft);
  if (currentModels.length === 0) return true;
  if (!draft.selectedPresetId) return false;
  const preset = PHONE_LOCAL_QUICK_PRESETS.find((item) => item.id === draft.selectedPresetId);
  if (!preset) return false;
  return sameModelSet(currentModels, preset.models);
}

export function filterEditorScannedModels(
  scannedModels: ReadonlyArray<string>,
  query: string,
): ReadonlyArray<string> {
  const needle = query.trim().toLowerCase();
  if (!needle) return scannedModels;
  return scannedModels.filter((modelId) => modelId.toLowerCase().includes(needle));
}

export function applyScannedModelsToEditor(
  current: PhoneLocalProviderEditorState,
  rawModels: ReadonlyArray<string>,
): PhoneLocalProviderEditorState {
  const scannedModels = filterChatModelCandidates(rawModels);
  const currentSelected = resolveEditorSelectedModels(current);
  const preserveExisting =
    current.modelsCustomized ||
    current.scannedModels.length > 0 ||
    Boolean(current.id) ||
    Boolean(current.selectedPcSourceId);

  let nextSelected: ReadonlyArray<string>;
  if (current.modelsCustomized) {
    nextSelected = currentSelected;
  } else if (preserveExisting) {
    nextSelected = currentSelected.length > 0 ? currentSelected : scannedModels;
  } else if (scannedModels.length > 0 && isUsingPresetDefaultModels(current)) {
    nextSelected = scannedModels;
  } else {
    nextSelected = currentSelected.length > 0 ? currentSelected : scannedModels;
  }

  return {
    ...current,
    scannedModels,
    selectedModels: nextSelected,
    modelsText: nextSelected.join(", "),
  };
}

export function toggleProviderEditorModel(
  current: PhoneLocalProviderEditorState,
  modelId: string,
): PhoneLocalProviderEditorState {
  const cleaned = modelId.trim();
  if (!cleaned) return current;
  const existing = resolveEditorSelectedModels(current);
  const nextSelected = existing.includes(cleaned)
    ? existing.filter((item) => item !== cleaned)
    : [...existing, cleaned];
  return {
    ...current,
    selectedModels: nextSelected,
    modelsText: nextSelected.join(", "),
    modelsCustomized: true,
  };
}

export function addManualModelToEditor(
  current: PhoneLocalProviderEditorState,
  rawModelId?: string,
): { readonly editor: PhoneLocalProviderEditorState; readonly added: boolean } {
  const cleaned = (rawModelId ?? current.manualModelDraft).trim();
  if (!cleaned) {
    return { editor: current, added: false };
  }
  const existing = resolveEditorSelectedModels(current);
  const alreadySelected = existing.includes(cleaned);
  const nextSelected = alreadySelected ? existing : [...existing, cleaned];
  return {
    editor: {
      ...current,
      selectedModels: nextSelected,
      modelsText: nextSelected.join(", "),
      manualModelDraft: "",
      modelsCustomized: true,
    },
    added: !alreadySelected,
  };
}

export function removeProviderEditorModel(
  current: PhoneLocalProviderEditorState,
  modelId: string,
): PhoneLocalProviderEditorState {
  const cleaned = modelId.trim();
  const existing = resolveEditorSelectedModels(current);
  const nextSelected = existing.filter((item) => item !== cleaned);
  return {
    ...current,
    selectedModels: nextSelected,
    modelsText: nextSelected.join(", "),
    modelsCustomized: true,
  };
}

export function selectScannedModelsInEditor(
  current: PhoneLocalProviderEditorState,
  targetModels: ReadonlyArray<string>,
): PhoneLocalProviderEditorState {
  const existing = resolveEditorSelectedModels(current);
  const nextSelected = normalizeUniqueModelIds([...existing, ...targetModels]);
  return {
    ...current,
    selectedModels: nextSelected,
    modelsText: nextSelected.join(", "),
    modelsCustomized: true,
  };
}

export function clearSelectedModelsInEditor(
  current: PhoneLocalProviderEditorState,
  targetModels?: ReadonlyArray<string>,
): PhoneLocalProviderEditorState {
  const existing = resolveEditorSelectedModels(current);
  const removeSet = targetModels ? new Set(targetModels) : null;
  const nextSelected = removeSet ? existing.filter((item) => !removeSet.has(item)) : [];
  return {
    ...current,
    selectedModels: nextSelected,
    modelsText: nextSelected.join(", "),
    modelsCustomized: true,
  };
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
  | {
      readonly ok: true;
      readonly models: ReadonlyArray<string>;
      readonly rawModels: ReadonlyArray<string>;
      readonly filteredOutCount: number;
      readonly text: string;
    }
  | { readonly ok: false; readonly text: string }
> {
  const res = await probeDraftProvider(draft, t, deps?.fetchImpl);
  if (!res.ok) return { ok: false, text: t("Scan failed: {error}", { error: res.error }) };
  if (!res.probe.ok) {
    return { ok: false, text: t("Scan failed: {error}", { error: res.probe.error }) };
  }
  const rawModels = normalizeUniqueModelIds(res.probe.models);
  const models = filterChatModelCandidates(rawModels);
  const filteredOutCount = Math.max(0, rawModels.length - models.length);
  const text =
    models.length === 0
      ? t("No chat models were returned by the endpoint. You can add a model ID manually below.")
      : filteredOutCount > 0
        ? t("Found {count} chat models (filtered {filtered} non-chat)", {
            count: models.length,
            filtered: filteredOutCount,
          })
        : t("Found {count} chat models", { count: models.length });
  return {
    ok: true,
    models,
    rawModels,
    filteredOutCount,
    text,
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

  const pendingManualModel = draft.manualModelDraft.trim();
  const baseDraftModels = resolveEditorSelectedModels(draft);
  const draftModels = pendingManualModel
    ? normalizeUniqueModelIds([...baseDraftModels, pendingManualModel])
    : baseDraftModels;
  const userCustomizedModels = draft.modelsCustomized || pendingManualModel.length > 0;
  const shouldPreferScanned =
    !userCustomizedModels && (draftModels.length === 0 || isUsingPresetDefaultModels(draft));

  let models: ReadonlyArray<string> = draftModels;
  if (probe.ok) {
    const scannedChatModels = filterChatModelCandidates(probe.models);
    if (shouldPreferScanned && scannedChatModels.length > 0) {
      models = scannedChatModels;
    } else if (!userCustomizedModels && models.length === 0) {
      models = scannedChatModels;
    }
  }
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
