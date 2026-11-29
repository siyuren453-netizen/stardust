import { uiText } from "../../i18n";
import { isChineseLocale } from "../../i18n/customLocale";
import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  resolveProviderInstanceEnabled,
  type ModelFallbackChains,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { CodexAutoSwitchSettingsCard } from "../../custom/CodexAutoSwitchControls";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Separator } from "../ui/separator";
import { Switch } from "../ui/switch";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsRow } from "./settingsLayout";

/* oxlint-disable t3code/no-hardcoded-ui-han -- localized zh-CN copy for model fallback settings kept self-contained inside this component */
const MODEL_FALLBACK_ZH_CN = {
  "Switch providers or models when quota or capacity runs out": "额度用完或模型满载时自动切换",
  "Retries the current message on quota limits or model capacity errors. Capacity errors try backup models on the same account first, then backup providers.":
    "遇到额度耗尽、限流或单模型满载时自动重试当前消息并保留上下文。单模型满载优先同账号切备用模型，耗尽后再切备用通道。",
  "Model fallback chains": "模型满载回退链",
  "When a model is at capacity or rate-limited, automatically try these backup models on the same account in order.":
    "单模型满载或限流时，优先在当前账号按顺序切换备用模型；模型链耗尽后再切备用通道。",
  "Active model fallback rules": "当前生效的模型回退链",
  "No model fallback chains active": "当前未启用任何模型回退链",
  "Built-in default": "默认",
  "Source model": "源模型",
  "Choose which model to configure a backup order for.":
    "选择要配置备用顺序的源模型，常用满载回退已内置默认项。",
  "Select source model": "选择源模型",
  "Restore default": "恢复默认",
  "No backup models configured": "尚未设置备用模型",
  "Add backup model": "添加备用模型",
  "Tries each backup model once per turn in order, keeping compatible reasoning options.":
    "每轮按顺序尝试一次，尽量保留原思考强度等兼容选项。",
  "Select backup model": "选择备用模型",
  "Custom model slug": "或手动输入模型标识，如 gpt-6.1-terra",
  Add: "添加",
} as const satisfies Record<string, string>;
/* oxlint-enable t3code/no-hardcoded-ui-han */

type ModelFallbackCopyKey = keyof typeof MODEL_FALLBACK_ZH_CN;

function useModelFallbackCopy() {
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  return (key: ModelFallbackCopyKey): string => (zh ? MODEL_FALLBACK_ZH_CN[key] : key);
}

interface ModelCatalogOption {
  readonly slug: string;
  readonly label: string;
}

function effectiveModelChain(
  configured: ModelFallbackChains,
  sourceModel: string,
): { readonly chain: ReadonlyArray<string>; readonly isDefault: boolean } {
  if (Object.hasOwn(configured, sourceModel)) {
    return { chain: configured[sourceModel] ?? [], isDefault: false };
  }
  const builtIn = DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel];
  return builtIn ? { chain: builtIn, isDefault: true } : { chain: [], isDefault: false };
}

function collectModelOptions(
  providers: ReadonlyArray<ServerProvider>,
  configured: ModelFallbackChains,
): ReadonlyArray<ModelCatalogOption> {
  const bySlug = new Map<string, string>();
  const register = (slug: string, name?: string) => {
    const trimmed = slug.trim();
    if (!trimmed) return;
    const existing = bySlug.get(trimmed);
    const displayName = name?.trim();
    if (
      existing === undefined ||
      (existing === trimmed && displayName && displayName !== trimmed)
    ) {
      bySlug.set(
        trimmed,
        displayName && displayName !== trimmed ? `${displayName} (${trimmed})` : trimmed,
      );
    }
  };
  for (const [source, targets] of Object.entries(DEFAULT_MODEL_FALLBACK_CHAINS)) {
    register(source);
    for (const target of targets) register(target);
  }
  for (const [source, targets] of Object.entries(configured)) {
    register(source);
    for (const target of targets) register(target);
  }
  for (const provider of providers) {
    if (!provider.enabled) continue;
    for (const model of provider.models) {
      register(model.slug, model.name);
    }
  }
  return [...bySlug.entries()].map(([slug, label]) => ({ slug, label }));
}

function collectEffectiveModelChainSummaries(configured: ModelFallbackChains): ReadonlyArray<{
  readonly source: string;
  readonly targets: ReadonlyArray<string>;
  readonly isDefault: boolean;
}> {
  const keys = new Set<string>([
    ...Object.keys(DEFAULT_MODEL_FALLBACK_CHAINS),
    ...Object.keys(configured),
  ]);
  const summaries: Array<{
    readonly source: string;
    readonly targets: ReadonlyArray<string>;
    readonly isDefault: boolean;
  }> = [];
  for (const source of keys) {
    const { chain, isDefault } = effectiveModelChain(configured, source);
    if (chain.length > 0) {
      summaries.push({ source, targets: chain, isDefault });
    }
  }
  return summaries;
}

export function ProviderFallbackSettings({
  settings,
  providers,
  instances,
  selectedInstanceId,
  canWriteSettings,
  canManageProviders,
  onUpdate,
  onUpdateInstance,
}: {
  readonly settings: Pick<
    ServerSettings,
    | "providerFallbackEnabled"
    | "providerFallbackChains"
    | "codexQuotaPoolEnabled"
    | "codexQuotaPoolThreshold"
  > & {
    readonly modelFallbackChains?: ModelFallbackChains | undefined;
  };
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly instances: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly label: string;
    readonly instance: ProviderInstanceConfig;
  }>;
  readonly selectedInstanceId?: ProviderInstanceId | undefined;
  readonly canWriteSettings: boolean;
  readonly canManageProviders: boolean;
  readonly onUpdate: (patch: ServerSettingsPatch) => void;
  readonly onUpdateInstance: (id: ProviderInstanceId, instance: ProviderInstanceConfig) => void;
}) {
  const t = useModelFallbackCopy();
  const [selected, setSelected] = useState<ProviderInstanceId | null>(null);
  const [selectedSourceModel, setSelectedSourceModel] = useState<string | null>(null);
  const [customBackupModel, setCustomBackupModel] = useState("");

  const source =
    instances.find((instance) => instance.instanceId === selected) ??
    instances.find((instance) => instance.instanceId === selectedInstanceId) ??
    instances[0];
  const chain =
    source === undefined ? [] : (settings.providerFallbackChains[source.instanceId] ?? []);
  const label = (id: ProviderInstanceId) =>
    instances.find((instance) => instance.instanceId === id)?.label ?? id;
  const updateChain = (next: ReadonlyArray<ProviderInstanceId>) => {
    if (source === undefined) return;
    onUpdate({
      providerFallbackChains: { ...settings.providerFallbackChains, [source.instanceId]: next },
    });
  };
  const available = instances.filter(
    ({ instanceId, instance }) =>
      instanceId !== source?.instanceId &&
      !chain.includes(instanceId) &&
      resolveProviderInstanceEnabled(instance),
  );
  const move = (index: number, offset: number) => {
    const next = [...chain];
    [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
    updateChain(next);
  };

  const configuredModelChains = settings.modelFallbackChains ?? {};
  const modelOptions = collectModelOptions(providers, configuredModelChains);
  const modelLabelBySlug = new Map(modelOptions.map((option) => [option.slug, option.label]));
  const activeModelSummaries = collectEffectiveModelChainSummaries(configuredModelChains);
  const activeSourceModel =
    (selectedSourceModel && modelLabelBySlug.has(selectedSourceModel)
      ? selectedSourceModel
      : null) ??
    activeModelSummaries[0]?.source ??
    modelOptions[0]?.slug ??
    null;
  const currentModelChainState =
    activeSourceModel === null
      ? { chain: [] as ReadonlyArray<string>, isDefault: false }
      : effectiveModelChain(configuredModelChains, activeSourceModel);
  const currentModelChain = currentModelChainState.chain;
  const builtInDefaultForSource =
    activeSourceModel === null ? undefined : DEFAULT_MODEL_FALLBACK_CHAINS[activeSourceModel];
  const canRestoreModelDefault =
    builtInDefaultForSource !== undefined &&
    (currentModelChain.length !== builtInDefaultForSource.length ||
      currentModelChain.some((slug, idx) => slug !== builtInDefaultForSource[idx]));

  const updateModelChain = (next: ReadonlyArray<string>) => {
    if (activeSourceModel === null) return;
    onUpdate({
      modelFallbackChains: {
        ...configuredModelChains,
        [activeSourceModel]: [...next],
      },
    });
  };

  const availableBackupModels = modelOptions.filter(
    (option) => option.slug !== activeSourceModel && !currentModelChain.includes(option.slug),
  );

  const moveModel = (index: number, offset: number) => {
    const next = [...currentModelChain];
    [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
    updateModelChain(next);
  };

  const addBackupModelSlug = (rawSlug: string) => {
    const slug = rawSlug.trim();
    if (!slug || slug === activeSourceModel || currentModelChain.includes(slug)) return;
    updateModelChain([...currentModelChain, slug]);
    setCustomBackupModel("");
  };

  const formatModelLabel = (slug: string) => modelLabelBySlug.get(slug) ?? slug;

  return (
    <>
      <FoldedSettingsSection
        id="provider-fallback"
        title={t("Switch providers or models when quota or capacity runs out")}
        summary={settings.providerFallbackEnabled ? uiText("Turn on") : uiText("Switch off")}
        control={
          <Switch
            aria-label={t("Switch providers or models when quota or capacity runs out")}
            checked={settings.providerFallbackEnabled}
            disabled={!canWriteSettings}
            onCheckedChange={(providerFallbackEnabled) => onUpdate({ providerFallbackEnabled })}
          />
        }
      >
        <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          {t(
            "Retries the current message on quota limits or model capacity errors. Capacity errors try backup models on the same account first, then backup providers.",
          )}
        </p>
        {source ? (
          <>
            <SettingsRow
              title={uiText("Current provider")}
              description={uiText(
                "Set a fallback order for each provider. If the same model is unavailable, use the fallback provider’s default.",
              )}
            >
              <Select
                value={source.instanceId}
                items={instances.map(({ instanceId, label }) => ({ value: instanceId, label }))}
                onValueChange={setSelected}
              >
                <SelectTrigger aria-label={uiText("Source for fallback providers")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {instances.map(({ instanceId, label, instance }) => (
                    <SelectItem key={instanceId} value={instanceId}>
                      {label}
                      {instance.billingMode === "metered" ? uiText(" · Usage-based billing") : ""}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </SettingsRow>
            <SettingsRow
              title={uiText("Usage-based billing")}
              description={uiText(
                "Mark {label} as a paid API to show billing information when choosing a fallback.",
                { label: source.label },
              )}
            >
              <Switch
                aria-label={uiText("{label} usage-based billing", { label: source.label })}
                checked={source.instance.billingMode === "metered"}
                disabled={!canManageProviders}
                onCheckedChange={(metered) =>
                  onUpdateInstance(source.instanceId, {
                    ...source.instance,
                    billingMode: metered ? "metered" : "subscription",
                  })
                }
              />
            </SettingsRow>
            {chain.map((id, index) => (
              <SettingsRow
                key={id}
                title={
                  <span className="inline-flex items-center gap-2">
                    <span className="text-muted-foreground">{index + 1}.</span> {label(id)}
                    {instances.find((instance) => instance.instanceId === id)?.instance
                      .billingMode === "metered" ? (
                      <Badge variant="warning" size="sm">
                        {uiText("Usage-based billing")}
                      </Badge>
                    ) : null}
                  </span>
                }
              >
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Move {count} up", { count: label(id) })}
                    disabled={!canWriteSettings || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Move {count} down", { count: label(id) })}
                    disabled={!canWriteSettings || index === chain.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Remove {count}", { count: label(id) })}
                    disabled={!canWriteSettings}
                    onClick={() => updateChain(chain.filter((_, i) => i !== index))}
                  >
                    <XIcon />
                  </Button>
                </div>
              </SettingsRow>
            ))}
            <SettingsRow
              title={
                chain.length === 0
                  ? uiText("No fallback providers configured")
                  : uiText("Add fallback provider")
              }
              description={uiText(
                "Tries each provider once per turn in order. If all fail, the original error is kept.",
              )}
            >
              <Select<ProviderInstanceId>
                value={null}
                items={available.map(({ instanceId, label, instance }) => ({
                  value: instanceId,
                  label: `${label}${instance.billingMode === "metered" ? uiText(" · Usage-based billing") : ""}`,
                }))}
                disabled={!canWriteSettings || available.length === 0}
                onValueChange={(id) => {
                  if (id !== null) updateChain([...chain, id]);
                }}
              >
                <SelectTrigger aria-label={uiText("Add fallback provider")}>
                  <SelectValue placeholder={uiText("Select fallback provider")} />
                </SelectTrigger>
                <SelectPopup>
                  {available.map(({ instanceId, label, instance }) => (
                    <SelectItem key={instanceId} value={instanceId}>
                      {label}
                      {instance.billingMode === "metered" ? uiText(" · Usage-based billing") : ""}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </SettingsRow>
          </>
        ) : null}

        <Separator />

        <div className="flex flex-col gap-2 px-3 py-3 sm:px-4">
          <div className="flex flex-col gap-0.5">
            <div className="text-sm font-medium text-foreground">{t("Model fallback chains")}</div>
            <p className="text-xs text-muted-foreground">
              {t(
                "When a model is at capacity or rate-limited, automatically try these backup models on the same account in order.",
              )}
            </p>
          </div>

          <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-muted/20 p-2.5">
            <div className="text-2xs font-medium text-muted-foreground">
              {t("Active model fallback rules")}
            </div>
            {activeModelSummaries.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("No model fallback chains active")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {activeModelSummaries.map((entry) => {
                  const isCurrent = entry.source === activeSourceModel;
                  return (
                    <Button
                      key={entry.source}
                      size="xs"
                      variant={isCurrent ? "secondary" : "outline"}
                      onClick={() => setSelectedSourceModel(entry.source)}
                    >
                      <span className="font-mono">
                        {entry.source} → {entry.targets.join(" → ")}
                      </span>
                      {entry.isDefault ? (
                        <Badge size="sm" variant="info">
                          {t("Built-in default")}
                        </Badge>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {activeSourceModel !== null ? (
          <>
            <SettingsRow
              title={t("Source model")}
              description={t("Choose which model to configure a backup order for.")}
            >
              <div className="flex items-center gap-1.5">
                <Select
                  value={activeSourceModel}
                  items={modelOptions.map((option) => ({
                    value: option.slug,
                    label: option.label,
                  }))}
                  onValueChange={(value) => {
                    if (value !== null) setSelectedSourceModel(value);
                  }}
                >
                  <SelectTrigger aria-label={t("Select source model")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {modelOptions.map((option) => (
                      <SelectItem key={option.slug} value={option.slug}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {canRestoreModelDefault ? (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    disabled={!canWriteSettings}
                    onClick={() => updateModelChain(builtInDefaultForSource)}
                  >
                    <RotateCcwIcon />
                    <span>{t("Restore default")}</span>
                  </Button>
                ) : null}
              </div>
            </SettingsRow>

            {currentModelChain.map((modelSlug, index) => (
              <SettingsRow
                key={modelSlug}
                title={
                  <span className="inline-flex items-center gap-2">
                    <span className="text-muted-foreground">{index + 1}.</span>
                    <span className="font-mono text-xs">{formatModelLabel(modelSlug)}</span>
                    {currentModelChainState.isDefault ? (
                      <Badge variant="info" size="sm">
                        {t("Built-in default")}
                      </Badge>
                    ) : null}
                  </span>
                }
              >
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Move {count} up", { count: modelSlug })}
                    disabled={!canWriteSettings || index === 0}
                    onClick={() => moveModel(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Move {count} down", { count: modelSlug })}
                    disabled={!canWriteSettings || index === currentModelChain.length - 1}
                    onClick={() => moveModel(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={uiText("Remove {count}", { count: modelSlug })}
                    disabled={!canWriteSettings}
                    onClick={() =>
                      updateModelChain(currentModelChain.filter((_, i) => i !== index))
                    }
                  >
                    <XIcon />
                  </Button>
                </div>
              </SettingsRow>
            ))}

            <SettingsRow
              title={
                currentModelChain.length === 0
                  ? t("No backup models configured")
                  : t("Add backup model")
              }
              description={t(
                "Tries each backup model once per turn in order, keeping compatible reasoning options.",
              )}
            >
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                <Select<string>
                  value={null}
                  items={availableBackupModels.map((option) => ({
                    value: option.slug,
                    label: option.label,
                  }))}
                  disabled={!canWriteSettings || availableBackupModels.length === 0}
                  onValueChange={(value) => {
                    if (value !== null) addBackupModelSlug(value);
                  }}
                >
                  <SelectTrigger aria-label={t("Add backup model")}>
                    <SelectValue placeholder={t("Select backup model")} />
                  </SelectTrigger>
                  <SelectPopup>
                    {availableBackupModels.map((option) => (
                      <SelectItem key={option.slug} value={option.slug}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <div className="flex items-center gap-1">
                  <Input
                    size="sm"
                    font="mono"
                    value={customBackupModel}
                    disabled={!canWriteSettings}
                    placeholder={t("Custom model slug")}
                    aria-label={t("Custom model slug")}
                    onChange={(event) => setCustomBackupModel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addBackupModelSlug(customBackupModel);
                      }
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      !canWriteSettings ||
                      customBackupModel.trim().length === 0 ||
                      customBackupModel.trim() === activeSourceModel ||
                      currentModelChain.includes(customBackupModel.trim())
                    }
                    onClick={() => addBackupModelSlug(customBackupModel)}
                  >
                    <PlusIcon />
                    <span>{t("Add")}</span>
                  </Button>
                </div>
              </div>
            </SettingsRow>
          </>
        ) : null}
      </FoldedSettingsSection>
      <CodexAutoSwitchSettingsCard
        settings={settings}
        providers={providers}
        canWriteSettings={canWriteSettings}
        onUpdate={onUpdate}
      />
    </>
  );
}
