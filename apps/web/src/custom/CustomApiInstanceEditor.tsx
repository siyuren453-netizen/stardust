import { useState } from "react";
import {
  CUSTOM_API_PROTOCOLS,
  type CustomApiProtocol,
  type CustomModelSetting,
  type EnvironmentId,
  ProviderInstanceId,
  type SecretReference,
  isSecretReference,
} from "@t3tools/contracts";
import { readCustomModelEntries } from "@t3tools/shared/model";
import { Loader2Icon, PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";

import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { readPreparedConnection } from "../state/session";
import { Button } from "../components/ui/button";
import { DraftInput } from "../components/ui/draft-input";
import { Input } from "../components/ui/input";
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
import { useCustomApiText, type CustomApiCopyKey } from "./i18n/customApiText";

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const PROTOCOL_PLACEHOLDERS: Record<CustomApiProtocol, string> = {
  "openai-compatible": "https://api.openai.com/v1",
  "anthropic-compatible": "https://api.anthropic.com",
  ollama: DEFAULT_OLLAMA_URL,
};

interface ScannedModelOption {
  readonly slug: string;
  readonly name: string;
  readonly ownedBy?: string | undefined;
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

async function scanModelsViaServer(input: {
  readonly environmentId: EnvironmentId | undefined;
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: unknown;
  readonly instanceId: ProviderInstanceId | undefined;
  readonly t: (key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) => string;
}): Promise<ScanModelsOutcome> {
  let targetUrl = "/api/custom/scan-models";
  let credentials: RequestCredentials = "include";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };

  if (input.environmentId) {
    const connection = readPreparedConnection(input.environmentId);
    if (!connection) {
      return { ok: false, error: input.t("Connection unavailable. Reconnect and try again.") };
    }
    targetUrl = new URL("/api/custom/scan-models", connection.httpBaseUrl).href;
    let token =
      connection.httpAuthorization?._tag === "Bearer" ? connection.httpAuthorization.token : null;
    if (!token && connection.target._tag === "PrimaryConnectionTarget" && window.desktopBridge) {
      try {
        token = await readDesktopPrimaryBearerToken();
      } catch {
        return { ok: false, error: input.t("Authorization expired. Reconnect and try again.") };
      }
    }
    if (token) {
      credentials = "omit";
      headers.authorization = `Bearer ${token}`;
    }
  }

  const effectiveBaseUrl =
    input.baseUrl.trim() || (input.protocol === "ollama" ? DEFAULT_OLLAMA_URL : "");
  if (!effectiveBaseUrl) {
    return { ok: false, error: input.t("Enter a valid Base URL before scanning.") };
  }

  const payload: Record<string, unknown> = {
    protocol: input.protocol,
    baseUrl: effectiveBaseUrl,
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
    response = await fetch(targetUrl, {
      method: "POST",
      credentials,
      headers,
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
    if (configuredSlugs.has(model.slug)) {
      const remaining = configuredEntries
        .filter((entry) => entry.slug !== model.slug)
        .map((entry) =>
          entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
        );
      updateCustomModels(remaining);
      return;
    }
    const nextEntry: CustomModelSetting =
      model.name !== model.slug ? { slug: model.slug, name: model.name } : model.slug;
    const existing = configuredEntries.map((entry) =>
      entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
    );
    updateCustomModels([...existing, nextEntry]);
  };

  const selectAllScanned = () => {
    const existingBySlug = new Map<string, { readonly slug: string; readonly name: string }>(
      configuredEntries.map((entry) => [entry.slug, { slug: entry.slug, name: entry.name }]),
    );
    for (const model of scannedModels) {
      if (!existingBySlug.has(model.slug)) {
        existingBySlug.set(model.slug, { slug: model.slug, name: model.name });
      }
    }
    const next = [...existingBySlug.values()].map((entry) =>
      entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
    );
    updateCustomModels(next);
  };

  const clearScannedSelection = () => {
    const scannedSlugSet = new Set(scannedModels.map((model) => model.slug));
    const remaining = configuredEntries
      .filter((entry) => !scannedSlugSet.has(entry.slug))
      .map((entry) =>
        entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
      );
    updateCustomModels(remaining);
  };

  const addManualModel = () => {
    const trimmedSlug = manualSlug.trim();
    if (!trimmedSlug) return;
    const trimmedName = manualName.trim();
    const existing = configuredEntries
      .filter((entry) => entry.slug !== trimmedSlug)
      .map((entry) =>
        entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
      );
    const nextEntry: CustomModelSetting =
      trimmedName.length > 0 && trimmedName !== trimmedSlug
        ? { slug: trimmedSlug, name: trimmedName }
        : trimmedSlug;
    updateCustomModels([...existing, nextEntry]);
    setManualSlug("");
    setManualName("");
  };

  const removeConfiguredModel = (slug: string) => {
    const remaining = configuredEntries
      .filter((entry) => entry.slug !== slug)
      .map((entry) =>
        entry.name !== entry.slug ? { slug: entry.slug, name: entry.name } : entry.slug,
      );
    updateCustomModels(remaining);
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
    if (outcome.models.length === 0) {
      setScanNotice(t("Endpoint returned no models. You can still add model IDs manually below."));
      return;
    }

    setScanNotice(t("Scanned {count} models", { count: outcome.models.length }));

    // Auto-select scanned models on first scan when nothing is configured yet (capped to keep huge catalogs sane).
    if (configuredEntries.length === 0) {
      const initialPick = outcome.models
        .slice(0, 20)
        .map((model) =>
          model.name !== model.slug ? { slug: model.slug, name: model.name } : model.slug,
        );
      updateCustomModels(initialPick);
    }
  };

  const protocolInputId = `${idPrefix}-protocol`;
  const baseUrlInputId = `${idPrefix}-baseUrl`;
  const baseUrlDescId = `${baseUrlInputId}-description`;
  const apiKeyInputId = `${idPrefix}-apiKey`;
  const apiKeyDescId = `${apiKeyInputId}-description`;
  const normalizedFilter = scanFilter.trim().toLowerCase();
  const visibleScannedModels = normalizedFilter
    ? scannedModels.filter(
        (model) =>
          model.slug.toLowerCase().includes(normalizedFilter) ||
          model.name.toLowerCase().includes(normalizedFilter),
      )
    : scannedModels;
  const selectedScannedCount = scannedModels.filter((model) =>
    configuredSlugs.has(model.slug),
  ).length;
  const modelsLocked = managed?.keys.has("customModels") === true;

  return (
    <>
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
              patchConfig({ baseUrl: trimmed.length > 0 ? trimmed : undefined });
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
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden="true" />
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
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={modelsLocked}
                    onClick={selectAllScanned}
                  >
                    {t("Select all")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={modelsLocked}
                    onClick={clearScannedSelection}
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
                {visibleScannedModels.map((model) => {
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
                })}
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
