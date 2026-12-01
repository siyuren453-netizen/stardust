import { useRef, useState } from "react";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  CUSTOM_API_PROTOCOLS,
  type CustomApiProtocol,
  type CustomModelSetting,
  type EnvironmentId,
  ProviderInstanceId,
  type SecretReference,
  isSecretReference,
} from "@t3tools/contracts";
import { readCustomModelEntries } from "@t3tools/shared/model";
import { PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { DraftInput } from "../components/ui/draft-input";
import { Input } from "../components/ui/input";
import { Spinner } from "../components/ui/spinner";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SecretInput } from "../components/settings/SecretInput";
import { SecretSourceInput, useSecretSources } from "../components/settings/SecretSourceInput";
import { SettingsRow } from "../components/settings/settingsLayout";
import { toastManager } from "../components/ui/toast";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { fetchWebCustomApi, resolveWebCustomApiTarget } from "./customHttpClient";
import {
  CustomApiBalanceButton,
  CustomApiBalanceResultPanel,
  useCustomApiBalanceQuery,
} from "./CustomApiBalanceCard";
import { useCustomApiText, type CustomApiCopyKey } from "./i18n/customApiText";

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const PROTOCOL_PLACEHOLDERS: Record<CustomApiProtocol, string> = {
  "openai-compatible": "https://api.openai.com/v1",
  "anthropic-compatible": "https://api.anthropic.com",
  ollama: DEFAULT_OLLAMA_URL,
};

export interface ScannedModelOption {
  readonly slug: string;
  readonly name: string;
  readonly ownedBy?: string | undefined;
}

export type CustomApiBaseUrlDraftResult =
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
      readonly errorKey: CustomApiCopyKey;
    };

function normalizeCustomApiPathnameDraft(pathname: string, protocol: CustomApiProtocol): string {
  let clean = pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  clean = clean.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/gi, "$1");

  if (protocol === "openai-compatible") {
    const stripped = clean.replace(/\/(?:chat\/completions|completions|responses|models)$/i, "");
    clean = stripped.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/gi, "$1").replace(/\/+$/, "");
  } else if (protocol === "anthropic-compatible") {
    const stripped = clean.replace(/\/(?:messages|models)$/i, "");
    clean = stripped.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/gi, "$1").replace(/\/+$/, "");
  } else if (protocol === "ollama") {
    clean = clean
      .replace(
        /\/(?:api\/(?:chat|generate|tags|show)|api|v1\/(?:chat\/completions|models)|v1)$/i,
        "",
      )
      .replace(/\/+$/, "");
  }

  return clean;
}

export function normalizeCustomApiBaseUrlDraft(
  protocol: CustomApiProtocol,
  rawUrl: string,
): CustomApiBaseUrlDraftResult {
  const trimmed = rawUrl.replace(/^[\s\u200B-\u200D\uFEFF]+|[\s\u200B-\u200D\uFEFF]+$/g, "");
  if (trimmed.length === 0) {
    if (protocol === "ollama") {
      return { ok: true, normalizedUrl: DEFAULT_OLLAMA_URL, wasNormalized: false, isEmpty: true };
    }
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: true,
      errorKey: "Enter a valid http:// or https:// Base URL.",
    };
  }
  if (trimmed.length > 2048) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      errorKey: "Enter a valid http:// or https:// Base URL.",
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
      errorKey: "Enter a valid http:// or https:// Base URL.",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      errorKey: "Enter a valid http:// or https:// Base URL.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      errorKey: "Base URL must not include embedded credentials.",
    };
  }
  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      errorKey: "Base URL must not include query parameters or fragments.",
    };
  }
  if (!parsed.hostname) {
    return {
      ok: false,
      normalizedUrl: "",
      wasNormalized: false,
      isEmpty: false,
      errorKey: "Enter a valid http:// or https:// Base URL.",
    };
  }

  const normalizedUrl = `${parsed.origin}${normalizeCustomApiPathnameDraft(parsed.pathname, protocol)}`;
  return {
    ok: true,
    normalizedUrl,
    wasNormalized: normalizedUrl !== trimmed,
    isEmpty: false,
  };
}

export function serializeCustomModelSettings(
  entries: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
): CustomModelSetting[] {
  return entries.map((entry) =>
    entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
  );
}

export function toggleScannedModelInList(
  current: ReadonlyArray<CustomModelSetting>,
  model: ScannedModelOption,
): CustomModelSetting[] {
  const configuredEntries = readCustomModelEntries(current);
  const exists = configuredEntries.some((entry) => entry.slug === model.slug);
  if (exists) {
    return serializeCustomModelSettings(
      configuredEntries.filter((entry) => entry.slug !== model.slug),
    );
  }
  return serializeCustomModelSettings([
    ...configuredEntries,
    { slug: model.slug, name: model.name },
  ]);
}

export function selectScannedModelsInList(
  current: ReadonlyArray<CustomModelSetting>,
  modelsToSelect: ReadonlyArray<ScannedModelOption>,
): CustomModelSetting[] {
  const configuredEntries = readCustomModelEntries(current);
  const existingBySlug = new Map<string, { readonly slug: string; readonly name: string }>(
    configuredEntries.map((entry) => [entry.slug, { slug: entry.slug, name: entry.name }]),
  );
  for (const model of modelsToSelect) {
    if (!existingBySlug.has(model.slug)) {
      existingBySlug.set(model.slug, { slug: model.slug, name: model.name });
    }
  }
  return serializeCustomModelSettings([...existingBySlug.values()]);
}

export function clearScannedModelsFromList(
  current: ReadonlyArray<CustomModelSetting>,
  modelsToClear: ReadonlyArray<ScannedModelOption>,
): CustomModelSetting[] {
  const configuredEntries = readCustomModelEntries(current);
  const clearSet = new Set(modelsToClear.map((model) => model.slug));
  return serializeCustomModelSettings(
    configuredEntries.filter((entry) => !clearSet.has(entry.slug)),
  );
}

export function addManualModelToList(
  current: ReadonlyArray<CustomModelSetting>,
  rawSlug: string,
  rawName?: string,
): CustomModelSetting[] {
  const trimmedSlug = rawSlug.trim();
  if (!trimmedSlug) return serializeCustomModelSettings(readCustomModelEntries(current));
  const trimmedName = (rawName ?? "").trim();
  const configuredEntries = readCustomModelEntries(current).filter(
    (entry) => entry.slug !== trimmedSlug,
  );
  return serializeCustomModelSettings([
    ...configuredEntries,
    {
      slug: trimmedSlug,
      name: trimmedName.length > 0 ? trimmedName : trimmedSlug,
    },
  ]);
}

export function removeModelFromList(
  current: ReadonlyArray<CustomModelSetting>,
  slug: string,
): CustomModelSetting[] {
  return serializeCustomModelSettings(
    readCustomModelEntries(current).filter((entry) => entry.slug !== slug),
  );
}

export function filterScannedModelsList(
  models: ReadonlyArray<ScannedModelOption>,
  query: string,
  selectedOnly: boolean,
  configuredSlugs: ReadonlySet<string>,
): ReadonlyArray<ScannedModelOption> {
  const normalizedFilter = query.trim().toLowerCase();
  return models.filter((model) => {
    if (selectedOnly && !configuredSlugs.has(model.slug)) {
      return false;
    }
    if (!normalizedFilter) return true;
    return (
      model.slug.toLowerCase().includes(normalizedFilter) ||
      model.name.toLowerCase().includes(normalizedFilter) ||
      (model.ownedBy?.toLowerCase().includes(normalizedFilter) ?? false)
    );
  });
}

type ScanModelsOutcome =
  | { readonly ok: true; readonly models: ReadonlyArray<ScannedModelOption> }
  | { readonly ok: false; readonly error: string };

export interface CustomApiInstanceEditorProps {
  readonly value: unknown;
  readonly idPrefix: string;
  readonly onChange: (nextConfig: Record<string, unknown> | undefined) => void;
  readonly managed?: { readonly keys: ReadonlySet<string>; readonly reason: string } | undefined;
  readonly environmentId?: EnvironmentId | undefined;
  readonly instanceId?: ProviderInstanceId | undefined;
}

function asConfigRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function readProtocol(value: unknown): CustomApiProtocol {
  const raw = asConfigRecord(value).protocol;
  if (raw === "anthropic-compatible" || raw === "ollama" || raw === "openai-compatible") {
    return raw;
  }
  return "openai-compatible";
}

function readBaseUrl(value: unknown): string {
  const raw = asConfigRecord(value).baseUrl;
  return typeof raw === "string" ? raw : "";
}

function readCustomModels(value: unknown): ReadonlyArray<CustomModelSetting> {
  const raw = asConfigRecord(value).customModels;
  if (!Array.isArray(raw)) return [];
  return raw as ReadonlyArray<CustomModelSetting>;
}

function inferInstanceIdFromPrefix(
  idPrefix: string,
  explicitInstanceId?: ProviderInstanceId,
): ProviderInstanceId | undefined {
  if (explicitInstanceId) return explicitInstanceId;
  const prefix = "provider-instance-";
  if (idPrefix.startsWith(prefix) && idPrefix.length > prefix.length) {
    return ProviderInstanceId.make(idPrefix.slice(prefix.length));
  }
  return undefined;
}

/* oxlint-disable t3code/no-untranslated-copy -- returns customApiText lookup keys resolved via useCustomApiText */
function protocolCopyKey(protocol: CustomApiProtocol): CustomApiCopyKey {
  switch (protocol) {
    case "anthropic-compatible":
      return "Anthropic-compatible";
    case "ollama":
      return "Ollama (local / self-hosted)";
    default:
      return "OpenAI-compatible";
  }
}
/* oxlint-enable t3code/no-untranslated-copy */

export async function scanModelsViaServer(input: {
  readonly environmentId: EnvironmentId | undefined;
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: unknown;
  readonly instanceId: ProviderInstanceId | undefined;
  readonly t: (key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) => string;
}): Promise<ScanModelsOutcome> {
  const target = resolveWebCustomApiTarget(input.environmentId);
  if (input.environmentId && !target.connection) {
    return { ok: false, error: input.t("Connection unavailable. Reconnect and try again.") };
  }

  const urlDraft = normalizeCustomApiBaseUrlDraft(input.protocol, input.baseUrl);
  if (!urlDraft.ok) {
    return { ok: false, error: input.t(urlDraft.errorKey) };
  }

  const payload: Record<string, unknown> = {
    protocol: input.protocol,
    baseUrl: urlDraft.normalizedUrl,
  };
  if (isSecretReference(input.apiKey)) {
    payload.apiKey = input.apiKey;
  } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
    payload.apiKey = input.apiKey.trim();
  }
  if (input.instanceId) {
    payload.instanceId = input.instanceId;
  }

  let response: Response;
  try {
    response = await fetchWebCustomApi("/api/custom/scan-models", {
      method: "POST",
      target,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: input.t("Connection unavailable. Reconnect and try again.") };
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  if (response.status === 401) {
    return { ok: false, error: input.t("Authorization expired. Reconnect and try again.") };
  }
  if (response.status === 403 && body?.code === "forbidden") {
    return {
      ok: false,
      error: input.t("This connection does not have permission to scan models."),
    };
  }
  if (!response.ok) {
    const serverError = typeof body?.error === "string" ? body.error : input.t("Scan failed");
    return { ok: false, error: serverError };
  }

  const rawModels = Array.isArray(body?.models) ? body.models : [];
  const models: ScannedModelOption[] = [];
  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const slug = typeof record.slug === "string" ? record.slug.trim() : "";
    if (!slug) continue;
    const name =
      typeof record.name === "string" && record.name.trim().length > 0 ? record.name.trim() : slug;
    const ownedBy =
      typeof record.ownedBy === "string" && record.ownedBy.trim().length > 0
        ? record.ownedBy.trim()
        : undefined;
    models.push({ slug, name, ownedBy });
  }
  return { ok: true, models };
}

function CustomApiEnvironmentSecretInput({
  inputId,
  descriptionId,
  apiKey,
  environmentId,
  onCommit,
  onSecretChange,
}: {
  readonly inputId: string;
  readonly descriptionId: string;
  readonly apiKey: unknown;
  readonly environmentId: EnvironmentId;
  readonly onCommit: (next: string) => void;
  readonly onSecretChange: (secret: SecretReference | undefined) => void;
}) {
  const t = useCustomApiText();
  const sources = useSecretSources(environmentId);
  const reference = isSecretReference(apiKey) ? apiKey : undefined;
  const configured = reference !== undefined || (typeof apiKey === "string" && apiKey.length > 0);
  return (
    <SecretSourceInput
      id={inputId}
      aria-describedby={descriptionId}
      aria-label={t("API key")}
      size="sm"
      className="min-w-0 flex-1"
      value={reference ?? ""}
      configured={reference === undefined && configured}
      placeholder={t("Optional for local Ollama")}
      sources={sources}
      environmentId={environmentId}
      onCommit={onCommit}
      onSecretChange={onSecretChange}
    />
  );
}

function CustomApiSecretControl({
  inputId,
  descriptionId,
  apiKey,
  environmentId,
  onCommit,
  onSecretChange,
  onClear,
}: {
  readonly inputId: string;
  readonly descriptionId: string;
  readonly apiKey: unknown;
  readonly environmentId: EnvironmentId | undefined;
  readonly onCommit: (next: string) => void;
  readonly onSecretChange: (secret: SecretReference | undefined) => void;
  readonly onClear: () => void;
}) {
  const t = useCustomApiText();
  const reference = isSecretReference(apiKey) ? apiKey : undefined;
  const configured = reference !== undefined || (typeof apiKey === "string" && apiKey.length > 0);

  return (
    <div className="flex w-full min-w-0 items-start gap-2 @min-[32rem]/settings-row:w-80">
      {environmentId !== undefined ? (
        <CustomApiEnvironmentSecretInput
          inputId={inputId}
          descriptionId={descriptionId}
          apiKey={apiKey}
          environmentId={environmentId}
          onCommit={onCommit}
          onSecretChange={onSecretChange}
        />
      ) : (
        <SecretInput
          id={inputId}
          aria-describedby={descriptionId}
          size="sm"
          className="min-w-0 flex-1"
          configured={configured}
          placeholder={t("Optional for local Ollama")}
          value=""
          onCommit={onCommit}
        />
      )}
      {configured ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-destructive"
          onClick={onClear}
          aria-label={t("Clear API key")}
        >
          <XIcon className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

type BridgeDriver = "claudeAgent" | "codex";

export type BridgeAgentOutcome =
  | {
      readonly ok: true;
      readonly instanceId: ProviderInstanceId;
      readonly driver: BridgeDriver;
      readonly displayName: string;
      readonly modelCount: number;
    }
  | { readonly ok: false; readonly error: string };

export async function createBridgedAgentViaServer(input: {
  readonly environmentId: EnvironmentId;
  readonly sourceInstanceId: ProviderInstanceId;
  readonly targetDriver: BridgeDriver;
  readonly t: (key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) => string;
}): Promise<BridgeAgentOutcome> {
  const target = resolveWebCustomApiTarget(input.environmentId);
  if (!target.connection) {
    return { ok: false, error: input.t("Connection unavailable. Reconnect and try again.") };
  }

  let response: Response;
  try {
    response = await fetchWebCustomApi("/api/custom/custom-api-bridge/create-agent", {
      target,
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sourceInstanceId: input.sourceInstanceId,
        targetDriver: input.targetDriver,
      }),
    });
  } catch {
    return { ok: false, error: input.t("Connection unavailable. Reconnect and try again.") };
  }

  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    response.ok &&
    body?.ok === true &&
    body.driver === input.targetDriver &&
    typeof body.instanceId === "string" &&
    body.instanceId.trim().length > 0 &&
    typeof body.displayName === "string" &&
    typeof body.modelCount === "number"
  ) {
    return {
      ok: true,
      instanceId: ProviderInstanceId.make(body.instanceId),
      driver: input.targetDriver,
      displayName: body.displayName,
      modelCount: body.modelCount,
    };
  }

  if (response.status === 401) {
    return { ok: false, error: input.t("Authorization expired. Reconnect and try again.") };
  }
  if (response.status === 403) {
    return {
      ok: false,
      error: input.t("This connection does not have permission to create providers."),
    };
  }
  if (!response.ok && typeof body?.error === "string" && body.error.trim().length > 0) {
    return { ok: false, error: body.error };
  }
  return {
    ok: false,
    error: input.t("Could not connect this API. Check its settings and try again."),
  };
}

function CustomApiBridgeActions({
  environmentId,
  instanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}) {
  const t = useCustomApiText();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);

  const bridge = async (targetDriver: BridgeDriver) => {
    if (!canManage || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    const outcome = await createBridgedAgentViaServer({
      environmentId,
      sourceInstanceId: instanceId,
      targetDriver,
      t,
    }).catch(() => ({
      ok: false as const,
      error: t("Could not connect this API. Check its settings and try again."),
    }));
    pendingRef.current = false;
    setPending(false);
    if (outcome.ok) {
      toastManager.add({
        type: "success",
        title: t("Created provider: {name}", { name: outcome.displayName }),
        ...(outcome.modelCount > 0
          ? { description: t("Synced {count} models", { count: outcome.modelCount }) }
          : {}),
      });
      if (readEnvironmentScope(environmentId, AuthOrchestrationReadScope)) {
        void refreshProviders({
          environmentId,
          input: { instanceId: outcome.instanceId },
        }).catch(() => undefined);
      }
      return;
    }
    toastManager.add({ type: "error", title: outcome.error });
  };

  return (
    <SettingsRow
      title={t("Third-party API connection")}
      control={
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending || !canManage}
            onClick={() => void bridge("claudeAgent")}
          >
            {t("Connect to Claude Code")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending || !canManage}
            onClick={() => void bridge("codex")}
          >
            {t("Connect to Codex")}
          </Button>
        </div>
      }
    />
  );
}

export function CustomApiInstanceEditor({
  value,
  idPrefix,
  onChange,
  managed,
  environmentId,
  instanceId,
}: CustomApiInstanceEditorProps) {
  const t = useCustomApiText();
  const config = asConfigRecord(value);
  const protocol = readProtocol(config);
  const baseUrl = readBaseUrl(config);
  const apiKey = config.apiKey;
  const customModels = readCustomModels(config);
  const configuredEntries = readCustomModelEntries(customModels);
  const configuredSlugs = new Set(configuredEntries.map((entry) => entry.slug));
  const resolvedInstanceId = inferInstanceIdFromPrefix(idPrefix, instanceId);

  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scannedModels, setScannedModels] = useState<ReadonlyArray<ScannedModelOption>>([]);
  const [scanFilter, setScanFilter] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [manualSlug, setManualSlug] = useState("");
  const [manualName, setManualName] = useState("");

  const patchConfig = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...config };
    for (const [key, entryValue] of Object.entries(patch)) {
      if (entryValue === undefined) {
        delete next[key];
      } else {
        next[key] = entryValue;
      }
    }
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };

  const updateCustomModels = (nextEntries: ReadonlyArray<CustomModelSetting>) => {
    patchConfig({ customModels: nextEntries.length > 0 ? [...nextEntries] : undefined });
  };

  const toggleScannedModel = (model: ScannedModelOption) => {
    updateCustomModels(toggleScannedModelInList(customModels, model));
  };

  const selectVisibleScanned = () => {
    const targetModels = scanFilter.trim().length > 0 ? visibleScannedModels : scannedModels;
    updateCustomModels(selectScannedModelsInList(customModels, targetModels));
  };

  const clearVisibleScanned = () => {
    const targetModels = scanFilter.trim().length > 0 ? visibleScannedModels : scannedModels;
    updateCustomModels(clearScannedModelsFromList(customModels, targetModels));
  };

  const addManualModel = () => {
    const trimmedSlug = manualSlug.trim();
    if (!trimmedSlug) return;
    updateCustomModels(addManualModelToList(customModels, trimmedSlug, manualName));
    setManualSlug("");
    setManualName("");
  };

  const removeConfiguredModel = (slug: string) => {
    updateCustomModels(removeModelFromList(customModels, slug));
  };

  const handleScanModels = async () => {
    if (isScanning) return;
    setIsScanning(true);
    setScanError(null);
    setScanNotice(null);

    const outcome = await scanModelsViaServer({
      environmentId,
      protocol,
      baseUrl,
      apiKey,
      instanceId: resolvedInstanceId,
      t,
    });

    setIsScanning(false);
    if (!outcome.ok) {
      setScanError(outcome.error);
      return;
    }

    setScannedModels(outcome.models);
    setSelectedOnly(false);
    if (outcome.models.length === 0) {
      setScanNotice(t("Endpoint returned no models. You can still add model IDs manually below."));
      return;
    }

    setScanNotice(t("Scanned {count} models", { count: outcome.models.length }));

    // Auto-select scanned models on first scan when nothing is configured yet (capped to keep huge catalogs sane).
    if (configuredEntries.length === 0) {
      updateCustomModels(serializeCustomModelSettings(outcome.models.slice(0, 20)));
    }
  };

  const protocolInputId = `${idPrefix}-protocol`;
  const baseUrlInputId = `${idPrefix}-baseUrl`;
  const baseUrlDescId = `${baseUrlInputId}-description`;
  const apiKeyInputId = `${idPrefix}-apiKey`;
  const apiKeyDescId = `${apiKeyInputId}-description`;
  const baseUrlPreview = normalizeCustomApiBaseUrlDraft(protocol, baseUrl);
  const balance = useCustomApiBalanceQuery({
    environmentId,
    instanceId: resolvedInstanceId,
    protocol,
    baseUrl: baseUrlPreview.ok ? baseUrlPreview.normalizedUrl : baseUrl,
    apiKey,
  });
  const canCheckBalance =
    (baseUrlPreview.ok && !baseUrlPreview.isEmpty) || resolvedInstanceId !== undefined;
  const hasFilterQuery = scanFilter.trim().length > 0;
  const visibleScannedModels = filterScannedModelsList(
    scannedModels,
    scanFilter,
    selectedOnly,
    configuredSlugs,
  );
  const selectedScannedCount = scannedModels.filter((model) =>
    configuredSlugs.has(model.slug),
  ).length;
  const modelsLocked = managed?.keys.has("customModels") === true;

  return (
    <>
      {instanceId !== undefined && environmentId !== undefined ? (
        <CustomApiBridgeActions
          key={`${environmentId}:${instanceId}`}
          environmentId={environmentId}
          instanceId={instanceId}
        />
      ) : null}
      <SettingsRow
        title={<label htmlFor={protocolInputId}>{t("Protocol")}</label>}
        description={t("Wire protocol spoken by this API endpoint.")}
        managed={managed?.keys.has("protocol") ? managed.reason : undefined}
        control={
          <Select
            value={protocol}
            onValueChange={(next) => {
              if (
                next !== "openai-compatible" &&
                next !== "anthropic-compatible" &&
                next !== "ollama"
              ) {
                return;
              }
              patchConfig({
                protocol: next === "openai-compatible" ? undefined : next,
                ...(next === "ollama" && baseUrl.trim().length === 0
                  ? { baseUrl: DEFAULT_OLLAMA_URL }
                  : {}),
              });
              setScanError(null);
              setScanNotice(null);
            }}
          >
            <SelectTrigger
              id={protocolInputId}
              size="sm"
              className="w-full max-w-full @min-[32rem]/settings-row:w-64"
              aria-label={t("Protocol")}
            >
              <SelectValue>{t(protocolCopyKey(protocol))}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              {CUSTOM_API_PROTOCOLS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {t(protocolCopyKey(option.value))}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        title={<label htmlFor={baseUrlInputId}>{t("Base URL")}</label>}
        description={
          <span id={baseUrlDescId}>
            {t(
              "API root URL, such as https://api.openai.com/v1 or http://127.0.0.1:11434 for local Ollama.",
            )}
          </span>
        }
        status={
          baseUrl.trim().length > 0 && !baseUrlPreview.ok ? (
            <span role="alert" className="text-destructive">
              {t(baseUrlPreview.errorKey)}
            </span>
          ) : baseUrlPreview.ok && baseUrlPreview.wasNormalized ? (
            <span className="font-mono text-muted-foreground">
              {t("Will normalize to {url}", { url: baseUrlPreview.normalizedUrl })}
            </span>
          ) : undefined
        }
        managed={managed?.keys.has("baseUrl") ? managed.reason : undefined}
        control={
          <DraftInput
            id={baseUrlInputId}
            aria-describedby={baseUrlDescId}
            size="sm"
            font="mono"
            className="w-full max-w-full @min-[32rem]/settings-row:w-80"
            value={baseUrl}
            placeholder={PROTOCOL_PLACEHOLDERS[protocol]}
            onCommit={(next) => {
              const trimmed = next.trim();
              if (trimmed === baseUrl) return;
              if (trimmed.length === 0) {
                patchConfig({ baseUrl: undefined });
                return;
              }
              const parsed = normalizeCustomApiBaseUrlDraft(protocol, trimmed);
              patchConfig({ baseUrl: parsed.ok ? parsed.normalizedUrl : trimmed });
            }}
            spellCheck={false}
          />
        }
      />

      <SettingsRow
        title={<label htmlFor={apiKeyInputId}>{t("API key")}</label>}
        description={
          <span id={apiKeyDescId}>
            {t("Stored separately on the host. Optional for local Ollama endpoints.")}
          </span>
        }
        managed={managed?.keys.has("apiKey") ? managed.reason : undefined}
        control={
          <CustomApiSecretControl
            inputId={apiKeyInputId}
            descriptionId={apiKeyDescId}
            apiKey={apiKey}
            environmentId={environmentId}
            onCommit={(next) => {
              const trimmed = next.trim();
              patchConfig({ apiKey: trimmed.length > 0 ? trimmed : undefined });
            }}
            onSecretChange={(secret) => {
              patchConfig({ apiKey: secret ?? undefined });
            }}
            onClear={() => {
              patchConfig({ apiKey: undefined });
            }}
          />
        }
      />

      <SettingsRow
        title={t("Balance")}
        status={
          balance.error ? (
            <span role="alert" className="text-destructive">
              {balance.error}
            </span>
          ) : undefined
        }
        control={
          <CustomApiBalanceButton
            checking={balance.checking}
            hasResult={balance.result !== null}
            disabled={!canCheckBalance}
            onClick={() => void balance.checkBalance()}
          />
        }
      >
        {balance.result ? (
          <div className="mt-2 pb-1">
            <CustomApiBalanceResultPanel result={balance.result} />
          </div>
        ) : null}
      </SettingsRow>

      <SettingsRow
        title={t("Model catalog")}
        description={t("Scan available models from the endpoint or add model IDs manually.")}
        managed={modelsLocked ? managed?.reason : undefined}
        status={
          scanError ? (
            <span role="alert" className="text-destructive">
              {scanError}
            </span>
          ) : scanNotice ? (
            <span className="text-muted-foreground">{scanNotice}</span>
          ) : undefined
        }
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isScanning || modelsLocked}
            onClick={() => void handleScanModels()}
          >
            {isScanning ? (
              <Spinner size="sm" aria-hidden="true" />
            ) : (
              <RefreshCwIcon className="size-3.5" aria-hidden="true" />
            )}
            {isScanning ? t("Scanning...") : t("Scan models")}
          </Button>
        }
      >
        <div className="mt-3 space-y-3 pb-2">
          {scannedModels.length > 0 ? (
            <div className="rounded-lg border border-border bg-card/60 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("{selected} of {total} enabled", {
                    selected: selectedScannedCount,
                    total: scannedModels.length,
                  })}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={selectedOnly ? "secondary" : "ghost"}
                    onClick={() => setSelectedOnly((current) => !current)}
                  >
                    {t("Selected only")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={modelsLocked}
                    onClick={selectVisibleScanned}
                  >
                    {hasFilterQuery ? t("Select matching") : t("Select all")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={modelsLocked}
                    onClick={clearVisibleScanned}
                  >
                    {t("Clear selection")}
                  </Button>
                </div>
              </div>

              {scannedModels.length > 8 ? (
                <div className="mb-2 flex items-center gap-1.5">
                  <SearchIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <Input
                    size="sm"
                    className="min-w-0 flex-1"
                    value={scanFilter}
                    onChange={(event) => setScanFilter(event.target.value)}
                    placeholder={t("Filter scanned models...")}
                    aria-label={t("Filter scanned models...")}
                  />
                </div>
              ) : null}

              <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                {visibleScannedModels.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    {t("No models match the current filter.")}
                  </p>
                ) : (
                  visibleScannedModels.map((model) => {
                    const checked = configuredSlugs.has(model.slug);
                    return (
                      <label
                        key={model.slug}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={modelsLocked}
                          onChange={() => toggleScannedModel(model)}
                          className="size-3.5 shrink-0 rounded border-border accent-primary"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                          {model.slug}
                        </span>
                        {model.name !== model.slug ? (
                          <span className="max-w-40 truncate text-muted-foreground">
                            {model.name}
                          </span>
                        ) : null}
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          ) : null}

          <div className="space-y-2 rounded-lg border border-border/80 bg-muted/20 p-2.5">
            <div className="text-xs font-medium text-foreground">{t("Configured models")}</div>
            {configuredEntries.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("No models configured yet. Click Scan models or add a model ID manually.")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {configuredEntries.map((entry) => (
                  <span
                    key={entry.slug}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground"
                  >
                    <span className="truncate font-mono">{entry.slug}</span>
                    {entry.name !== entry.slug ? (
                      <span className="truncate text-muted-foreground">({entry.name})</span>
                    ) : null}
                    {!modelsLocked ? (
                      <button
                        type="button"
                        onClick={() => removeConfiguredModel(entry.slug)}
                        aria-label={t("Remove {model}", { model: entry.slug })}
                        className="ml-0.5 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                      >
                        <XIcon className="size-3" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            )}

            {!modelsLocked ? (
              <div className="flex flex-col gap-1.5 pt-1 sm:flex-row sm:items-center">
                <Input
                  size="sm"
                  className="min-w-0 flex-1"
                  value={manualSlug}
                  onChange={(event) => setManualSlug(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addManualModel();
                    }
                  }}
                  placeholder={t("Model ID (e.g. deepseek-reasoner)")}
                  aria-label={t("Model ID (e.g. deepseek-reasoner)")}
                  spellCheck={false}
                />
                <Input
                  size="sm"
                  className="min-w-0 sm:w-44"
                  value={manualName}
                  onChange={(event) => setManualName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addManualModel();
                    }
                  }}
                  placeholder={t("Display name (optional)")}
                  aria-label={t("Display name (optional)")}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={manualSlug.trim().length === 0}
                  onClick={addManualModel}
                >
                  <PlusIcon className="size-3.5" aria-hidden="true" />
                  {t("Add")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </SettingsRow>
    </>
  );
}
