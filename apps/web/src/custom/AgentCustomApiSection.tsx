import { useState } from "react";
import {
  isSecretReference,
  type EnvironmentId,
  type ProviderInstanceId,
  type SecretReference,
} from "@t3tools/contracts";
import type { CustomModelDefinition } from "@t3tools/shared/model";

import { SecretSourceInput, type SecretSource } from "../components/settings/SecretSourceInput";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  CustomApiBalanceButton,
  CustomApiBalanceResultPanel,
  useCustomApiBalanceQuery,
} from "./CustomApiBalanceCard";
import { MASKED_CUSTOM_API_KEY } from "./customApiBalanceClient";
import {
  filterScannedModelsList,
  normalizeCustomApiBaseUrlDraft,
  scanModelsViaServer,
  type ScannedModelOption,
} from "./CustomApiInstanceEditor";
import { useCustomApiText } from "./i18n/customApiText";

type AgentDriver = "claudeAgent" | "codex";
type ApiMode = "auth-token" | "api-key" | "responses" | "chat";
type ApiKey = string | SecretReference;

/* oxlint-disable t3code/no-untranslated-copy -- customApiText lookup keys resolved via useCustomApiText */
const AGENT_API = {
  claudeAgent: {
    protocol: "anthropic-compatible",
    modeKey: "customApiAuthMode",
    defaultMode: "auth-token",
    alternateMode: "api-key",
    label: "Claude authentication",
  },
  codex: {
    protocol: "openai-compatible",
    modeKey: "customApiWireApi",
    defaultMode: "responses",
    alternateMode: "chat",
    label: "Codex API format",
  },
} as const;
/* oxlint-enable t3code/no-untranslated-copy */

export function agentOfficialApiPatch(driver: AgentDriver) {
  const api = AGENT_API[driver];
  return { customApiBaseUrl: "", customApiKey: "", [api.modeKey]: api.defaultMode };
}

export function scanAgentCustomApi(input: {
  readonly driver: AgentDriver;
  readonly instanceId: ProviderInstanceId;
  readonly environmentId?: EnvironmentId | undefined;
  readonly baseUrl: string;
  readonly hasKey: boolean;
  readonly t: ReturnType<typeof useCustomApiText>;
}) {
  return scanModelsViaServer({
    environmentId: input.environmentId,
    instanceId: input.instanceId,
    protocol: AGENT_API[input.driver].protocol,
    baseUrl: input.baseUrl,
    // The host checks that this instance owns the saved URL before resolving its secret.
    apiKey: input.hasKey ? "\u2022\u2022\u2022\u2022\u2022\u2022" : undefined,
    t: input.t,
  });
}

export function AgentCustomApiSection({
  driver,
  instanceId,
  environmentId,
  config,
  readOnly,
  managed,
  secretSources,
  customModels,
  onSave,
  onModelsChange,
}: {
  readonly driver: AgentDriver;
  readonly instanceId: ProviderInstanceId;
  readonly environmentId?: EnvironmentId | undefined;
  readonly config: unknown;
  readonly readOnly: boolean;
  readonly managed?: { readonly keys: ReadonlySet<string>; readonly reason: string } | undefined;
  readonly secretSources: ReadonlyArray<SecretSource>;
  readonly customModels: ReadonlyArray<CustomModelDefinition>;
  readonly onSave: (patch: Record<string, unknown>) => Promise<boolean>;
  readonly onModelsChange: (models: ReadonlyArray<CustomModelDefinition>) => Promise<boolean>;
}) {
  const t = useCustomApiText();
  const api = AGENT_API[driver];
  const settings =
    config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};
  const savedUrl = typeof settings.customApiBaseUrl === "string" ? settings.customApiBaseUrl : "";
  const savedKey = settings.customApiKey;
  const savedReference = isSecretReference(savedKey) ? savedKey : undefined;
  const hasSavedKey =
    savedReference !== undefined || (typeof savedKey === "string" && savedKey.length > 0);
  const savedMode =
    settings[api.modeKey] === api.alternateMode ? api.alternateMode : api.defaultMode;
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState<ApiKey | null>(null);
  const [modeDraft, setModeDraft] = useState<ApiMode | null>(null);
  const [keyValid, setKeyValid] = useState(true);
  const [secretInputVersion, setSecretInputVersion] = useState(0);
  const [busy, setBusy] = useState<"save" | "scan" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scannedModels, setScannedModels] = useState<ReadonlyArray<ScannedModelOption> | null>(
    null,
  );
  const [query, setQuery] = useState("");

  const url = urlDraft ?? savedUrl;
  const mode = modeDraft ?? savedMode;
  const parsed = normalizeCustomApiBaseUrlDraft(api.protocol, url);
  const urlError = !parsed.ok && !parsed.isEmpty ? t(parsed.errorKey) : null;
  const changed = url !== savedUrl || mode !== savedMode || keyDraft !== null;
  const locked = (key: string) => (managed?.keys.has(key) ? managed.reason : undefined);
  const urlLocked = Boolean(locked("customApiBaseUrl"));
  const keyLocked = Boolean(locked("customApiKey"));
  const modeLocked = Boolean(locked(api.modeKey));
  const disabled = readOnly || busy !== null;
  const selected = new Set(customModels.map((model) => model.slug));
  const filteredScannedModels = scannedModels
    ? filterScannedModelsList(scannedModels, query, false, selected)
    : [];
  const labelMode = (value: ApiMode) =>
    value === "auth-token"
      ? t("Bearer token")
      : value === "api-key"
        ? t("API key header")
        : value === "responses"
          ? "Responses"
          : "Chat Completions";
  const prefix = `provider-instance-${instanceId}-third-party`;
  const hasThirdPartyEndpoint = (parsed.ok && !parsed.isEmpty) || savedUrl.trim().length > 0;
  const usingSavedEndpoint = url === savedUrl && savedUrl.trim().length > 0;
  const balanceApiKey =
    keyDraft !== null
      ? keyDraft || undefined
      : usingSavedEndpoint && hasSavedKey
        ? MASKED_CUSTOM_API_KEY
        : undefined;
  const balance = useCustomApiBalanceQuery({
    environmentId,
    instanceId: usingSavedEndpoint ? instanceId : undefined,
    protocol: api.protocol,
    baseUrl: parsed.ok && !parsed.isEmpty ? parsed.normalizedUrl : savedUrl,
    apiKey: balanceApiKey,
  });

  const save = async (reset: boolean) => {
    if (
      disabled ||
      (reset ? urlLocked || keyLocked || modeLocked : !changed || !keyValid || urlError)
    )
      return;
    setBusy("save");
    setError(null);
    const normalizedUrl = parsed.ok ? parsed.normalizedUrl : "";
    const patch = reset
      ? agentOfficialApiPatch(driver)
      : {
          ...(!urlLocked && url !== savedUrl ? { customApiBaseUrl: normalizedUrl } : {}),
          ...(!keyLocked && keyDraft !== null ? { customApiKey: keyDraft } : {}),
          ...(!modeLocked && mode !== savedMode ? { [api.modeKey]: mode } : {}),
        };
    const saved = await onSave(patch).catch(() => false);
    if (!saved) {
      setError(t("Could not save API settings. Try again."));
      setBusy(null);
      return;
    }
    setUrlDraft(null);
    setKeyDraft(null);
    setModeDraft(null);
    setKeyValid(true);
    setSecretInputVersion((version) => version + 1);
    setScannedModels(null);
    setQuery("");
    setBusy(null);
  };

  const scan = async () => {
    if (disabled || changed || !keyValid || !parsed.ok) return;
    setBusy("scan");
    setError(null);
    setScannedModels(null);
    setQuery("");
    const result = await scanAgentCustomApi({
      driver,
      instanceId,
      environmentId,
      baseUrl: savedUrl,
      hasKey: hasSavedKey,
      t,
    }).catch(() => ({ ok: false as const, error: t("Scan failed") }));
    if (result.ok) setScannedModels(result.models);
    else setError(result.error);
    setBusy(null);
  };

  return (
    <SettingsSection title={t("Third-party API connection")}>
      <SettingsRow
        title={<label htmlFor={`${prefix}-url`}>{t("Base URL")}</label>}
        description={t("Leave the address empty to use the official service.")}
        managed={locked("customApiBaseUrl")}
        status={
          urlError ? (
            <span role="alert" className="text-destructive">
              {urlError}
            </span>
          ) : undefined
        }
        control={
          <Input
            id={`${prefix}-url`}
            size="sm"
            font="mono"
            className="w-full @min-[32rem]/settings-row:w-80"
            value={url}
            disabled={disabled || urlLocked}
            spellCheck={false}
            onChange={(event) => setUrlDraft(event.target.value)}
          />
        }
      />
      <SettingsRow
        title={<label htmlFor={`${prefix}-key`}>{t("API key")}</label>}
        managed={locked("customApiKey")}
        control={
          <div className="flex min-w-0 w-full items-center gap-2 @min-[32rem]/settings-row:w-80">
            <SecretSourceInput
              key={secretInputVersion}
              id={`${prefix}-key`}
              aria-label={t("API key")}
              size="sm"
              className="min-w-0 flex-1"
              sources={secretSources}
              environmentId={environmentId}
              configured={keyDraft === null && hasSavedKey && !savedReference}
              value={keyDraft ?? savedReference ?? ""}
              disabled={disabled || keyLocked}
              onChange={(event) => setKeyDraft(event.target.value || (savedReference ? "" : null))}
              onSecretChange={(secret) => setKeyDraft(secret ?? "")}
              onValidityChange={setKeyValid}
            />
            {(hasSavedKey && keyDraft !== "") || Boolean(keyDraft) ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled || keyLocked}
                onClick={() => {
                  setKeyDraft(hasSavedKey ? "" : null);
                  setKeyValid(true);
                  setSecretInputVersion((version) => version + 1);
                }}
              >
                {t("Clear API key")}
              </Button>
            ) : null}
          </div>
        }
      />
      <SettingsRow
        title={<label htmlFor={`${prefix}-mode`}>{t(api.label)}</label>}
        managed={locked(api.modeKey)}
        control={
          <Select
            value={mode}
            disabled={disabled || modeLocked}
            onValueChange={(next) => {
              if (next === api.defaultMode || next === api.alternateMode) setModeDraft(next);
            }}
          >
            <SelectTrigger id={`${prefix}-mode`} size="sm">
              <SelectValue>{labelMode(mode)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {[api.defaultMode, api.alternateMode].map((option) => (
                <SelectItem key={option} value={option}>
                  {labelMode(option)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={t("Save API settings")}
        status={
          error ? (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          ) : undefined
        }
        control={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={disabled || !changed || !keyValid || Boolean(urlError)}
              onClick={() => void save(false)}
            >
              {t("Save API settings")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                disabled ||
                urlLocked ||
                keyLocked ||
                modeLocked ||
                !(changed || savedUrl || hasSavedKey || savedMode !== api.defaultMode)
              }
              onClick={() => void save(true)}
            >
              {t("Clear and restore official defaults")}
            </Button>
          </div>
        }
      />
      <SettingsRow
        title={t("Model catalog")}
        description={changed ? t("Save API settings before scanning.") : undefined}
        managed={locked("customModels")}
        control={
          <div className="flex flex-wrap items-center gap-2">
            {hasThirdPartyEndpoint ? (
              <CustomApiBalanceButton
                checking={balance.checking}
                hasResult={balance.result !== null}
                disabled={busy !== null || !keyValid || !parsed.ok || parsed.isEmpty}
                onClick={() => void balance.checkBalance()}
              />
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                disabled || Boolean(locked("customModels")) || changed || !keyValid || !parsed.ok
              }
              onClick={() => void scan()}
            >
              {t(busy === "scan" ? "Scanning..." : "Scan available models")}
            </Button>
          </div>
        }
      >
        {hasThirdPartyEndpoint && (balance.error || balance.result) ? (
          <div className="mt-2 pb-1">
            {balance.error ? (
              <p role="alert" className="text-xs text-destructive">
                {balance.error}
              </p>
            ) : balance.result ? (
              <CustomApiBalanceResultPanel result={balance.result} />
            ) : null}
          </div>
        ) : null}
        {!changed && scannedModels ? (
          <div className="mt-3 space-y-2 pb-2">
            {scannedModels.length > 0 ? (
              <>
                <Input
                  size="sm"
                  value={query}
                  placeholder={t("Filter scanned models...")}
                  aria-label={t("Filter scanned models...")}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <div className="max-h-52 overflow-y-auto">
                  {filteredScannedModels.map((model) => (
                    <label
                      key={model.slug}
                      className="flex items-center gap-2 break-all rounded-md px-2 py-1.5 text-xs hover:bg-muted/60"
                    >
                      <input
                        type="checkbox"
                        className="size-3.5 shrink-0 accent-primary"
                        checked={selected.has(model.slug)}
                        disabled={disabled || Boolean(locked("customModels"))}
                        onChange={() =>
                          void onModelsChange(
                            selected.has(model.slug)
                              ? customModels.filter((entry) => entry.slug !== model.slug)
                              : [
                                  ...customModels,
                                  { slug: model.slug, name: model.name, capabilities: null },
                                ],
                          )
                        }
                      />
                      {model.name === model.slug ? model.slug : `${model.name} (${model.slug})`}
                    </label>
                  ))}
                  {!filteredScannedModels.length ? (
                    <p className="text-xs text-muted-foreground">
                      {t("No models match the current filter.")}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <p role="status" className="text-xs text-muted-foreground">
                {t("No available models were returned.")}
              </p>
            )}
          </div>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}
