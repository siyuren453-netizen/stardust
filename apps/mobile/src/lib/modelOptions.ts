import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";

import type {
  ModelCapabilities,
  ModelSelection,
  ProjectId,
  RuntimeMode,
  ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import {
  isCodexQuotaPoolEligibleProvider,
  isCustomApiEndpointProvider,
  isManagedDriverAllowed,
  isProviderDriverKind,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  findModelForOptions,
  formatModelChoiceLabel,
  formatModelSlugName,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";

/** The contracts `disallowedProviderMessage` English, as translatable sentences. */
function disallowedProviderText(organization: string | undefined, label: string): string {
  return organization === undefined
    ? m(msg("Your organization policy does not allow the {label} provider.", { label }))
    : m(
        msg("{organization}''s policy does not allow the {label} provider.", {
          organization,
          label,
        }),
      );
}
export type ModelOption = {
  /** The catalog id if an existing conversation still sends a different spelling. */
  readonly catalogSlug?: string;
  readonly key: string;
  readonly label: string;
  readonly subtitle: string;
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly providerDriver: string;
  readonly supportedRuntimeModes?: ReadonlyArray<RuntimeMode>;
  readonly providerIconUrl?: string | undefined;
  readonly providerBadge?: {
    readonly displayName: string;
    readonly accentColor?: string;
    readonly showBadge: boolean;
  };
  readonly isDefault: boolean;
  readonly isLegacy: boolean;
  readonly isUnavailable?: boolean;
  readonly isHidden?: boolean;
  readonly canHide?: boolean;
  readonly capabilities: ModelCapabilities | null;
  readonly selection: ModelSelection;
  readonly providerUpdateRequired?: ProviderUpdateRequired;
  readonly providerSubProviders?: T3ServerConfig["providers"][number]["subProviders"];
};

export function normalizeModelDisplayName(name: string): string {
  return name
    .replace(/\b(GPT-\d+(?:\.\d+)?)-([A-Za-z][A-Za-z0-9]*)\b/gu, "$1 $2")
    .replace(/\b(Claude\s+(?:Opus|Sonnet|Haiku|Fable)\s+\d+)-(\d{1,2})\b/giu, "$1.$2");
}

export function compactModelLabel(
  fullLabel: string,
  driver: ModelOption["providerDriver"] | undefined,
) {
  const name = formatModelChoiceLabel(fullLabel);
  return (
    resolveModelShortName({ name }, driver && isProviderDriverKind(driver) ? driver : undefined) ??
    name
  );
}

const UPPERCASE_MODEL_SLUG_TOKENS = new Set(["ai", "gpt", "oss", "swe"]);

function capitalizeModelSlugToken(token: string): string {
  const lower = token.toLowerCase();
  if (UPPERCASE_MODEL_SLUG_TOKENS.has(lower)) return lower.toUpperCase();
  if (/^\d/u.test(token)) return token;
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/** Resolves a full human-readable model display name from catalog metadata or a raw slug. */
export function formatMobileModelDisplayName(
  modelSlug: string | null | undefined,
  model?: { readonly name?: string | null; readonly label?: string | null } | null,
): string | null {
  const rawSlug = modelSlug?.trim() ?? "";
  const leaf = rawSlug ? (rawSlug.split("/").at(-1)?.trim() ?? rawSlug) : "";
  const catalogName = model?.name?.trim() || model?.label?.trim();
  if (catalogName && catalogName !== rawSlug && catalogName !== leaf) {
    return normalizeModelDisplayName(catalogName);
  }
  const source = leaf || catalogName;
  if (!source) return null;
  if (/\s/u.test(source)) return normalizeModelDisplayName(source);

  const gptMatch = /^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$/iu.exec(source);
  if (gptMatch) {
    const version = gptMatch[1];
    const suffix = gptMatch[2];
    if (!suffix) return `GPT-${version}`;
    const suffixWords = suffix
      .split(/[-_]+/u)
      .filter(Boolean)
      .map(capitalizeModelSlugToken)
      .join(" ");
    return suffixWords ? `GPT-${version} ${suffixWords}` : `GPT-${version}`;
  }

  const claudeMatch =
    /^(?:claude-)?(opus|sonnet|haiku|fable)-(\d+)[.-](\d{1,2})(?:$|([-_[].*))$/iu.exec(source);
  if (claudeMatch) {
    const family = capitalizeModelSlugToken(claudeMatch[1] ?? "");
    const version = `${claudeMatch[2]}.${claudeMatch[3]}`;
    const rest = claudeMatch[4] ?? "";
    if (!rest) return `Claude ${family} ${version}`;
    if (rest.startsWith("[")) return `Claude ${family} ${version}${rest}`;
    const suffixWords = rest
      .split(/[-_]+/u)
      .filter(Boolean)
      .map(capitalizeModelSlugToken)
      .join(" ");
    return suffixWords
      ? `Claude ${family} ${version} ${suffixWords}`
      : `Claude ${family} ${version}`;
  }

  const shared = formatModelSlugName(source);
  if (shared !== source) return normalizeModelDisplayName(shared);

  return source
    .replace(/^(claude-[a-z]+-\d+)-(\d{1,2})(?=-|\[|$)/iu, "$1.$2")
    .split(/[-_]+/u)
    .filter(Boolean)
    .map(capitalizeModelSlugToken)
    .join(" ");
}

type ProviderUpdateRequired = Pick<
  T3ServerConfig["providers"][number],
  "driver" | "updateRequiredModels" | "versionAdvisory"
>;

export type ProviderGroup = {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly models: ReadonlyArray<ModelOption>;
  readonly updateRequired?: ProviderUpdateRequired;
  readonly subProviders?: ModelOption["providerSubProviders"];
  readonly providerSnapshot?: T3ServerConfig["providers"][number];
};

function providerDisplayLabel(provider: {
  readonly displayName?: string | undefined;
  readonly driver: string;
  readonly instanceId: string;
}): string {
  if (provider.displayName) return provider.displayName;
  if (provider.driver === "codex") return "Codex";
  if (provider.driver === "claudeAgent") return "Claude";
  if (provider.driver === "pi") return "Pi";
  return provider.instanceId;
}

function isProviderEnabledForProject(
  config: T3ServerConfig | null | undefined,
  provider:
    | { readonly instanceId: ModelSelection["instanceId"]; readonly enabled: boolean }
    | undefined,
  projectId: ProjectId | null,
): boolean {
  if (!provider) {
    return false;
  }
  return config?.settings
    ? resolveProjectProviderInstanceEnabled(config.settings, projectId, provider.instanceId)
    : provider.enabled;
}

function isProjectDisabledOverride(
  config: T3ServerConfig | null | undefined,
  instanceId: ModelSelection["instanceId"],
  projectId: ProjectId | null,
): boolean {
  if (!projectId || !config?.settings) {
    return false;
  }
  return (
    config.settings.projectSettingsOverrides[projectId]?.providerInstances?.[instanceId]
      ?.enabled === false
  );
}

function isDisabledForProject(
  config: T3ServerConfig | null | undefined,
  provider:
    | { readonly instanceId: ModelSelection["instanceId"]; readonly enabled: boolean }
    | undefined,
  instanceId: ModelSelection["instanceId"],
  projectId: ProjectId | null,
): boolean {
  if (isProjectDisabledOverride(config, instanceId, projectId)) {
    return true;
  }
  return provider !== undefined && !isProviderEnabledForProject(config, provider, projectId);
}

function selectionDriver(
  config: T3ServerConfig | null | undefined,
  instanceId: ModelSelection["instanceId"],
): string | undefined {
  return (
    config?.providers.find((candidate) => candidate.instanceId === instanceId)?.driver ??
    config?.settings?.providerInstances[instanceId]?.driver
  );
}

/** Whether the environment's managed policy leaves this driver out; the server refuses its turns. */
function isDriverDisallowed(config: T3ServerConfig | null | undefined, driver: string | undefined) {
  return (
    driver !== undefined &&
    isProviderDriverKind(driver) &&
    !isManagedDriverAllowed(config?.managedPolicy, driver)
  );
}

function normalizeSelectionOptions(
  selection: ModelSelection,
  capabilities: ModelCapabilities | null,
): ModelSelection {
  if (!capabilities?.optionDescriptors?.length) {
    return selection;
  }
  if (!selection.options?.length) {
    return { instanceId: selection.instanceId, model: selection.model };
  }
  const options = buildExplicitProviderOptionSelectionsFromDescriptors(
    getProviderOptionDescriptors({
      caps: capabilities,
      selections: selection.options,
    }),
    selection.options,
  );
  return options
    ? { ...selection, options }
    : {
        instanceId: selection.instanceId,
        model: selection.model,
      };
}

/** The config as a project at `cwd` sees it, with that project's own provider models. */
export function serverConfigForCwd<C extends T3ServerConfig | null | undefined>(
  config: C,
  cwd: string | null,
): C {
  if (!config) return config;
  const providers = resolveProvidersForCwd(config.providers, cwd);
  return providers === config.providers ? config : { ...config, providers };
}

/** Require explicit projectId or null so omissions cannot bypass project provider disablement. */
export function isModelSelectionUnavailable(
  config: T3ServerConfig | null | undefined,
  selection: ModelSelection | null | undefined,
  projectId: ProjectId | null,
): boolean {
  if (!config || !selection) {
    return false;
  }
  const provider = config.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  if (isDisabledForProject(config, provider, selection.instanceId, projectId)) {
    return true;
  }
  const driver =
    provider?.driver ?? config.settings?.providerInstances[selection.instanceId]?.driver;
  if (isDriverDisallowed(config, driver)) {
    return true;
  }
  return (
    driver === "antigravity" &&
    (!provider ||
      !provider.installed ||
      provider.auth.status === "unauthenticated" ||
      provider.availability === "unavailable" ||
      !provider.models.some((model) => model.slug === selection.model))
  );
}

export function describeUnavailableModelSelection(
  config: T3ServerConfig | null | undefined,
  selection: ModelSelection,
  projectId: ProjectId | null,
): { readonly title: string; readonly detail: string } {
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const driver = selectionDriver(config, selection.instanceId);
  if (isDriverDisallowed(config, driver)) {
    const label = providerDisplayLabel({
      driver: driver ?? selection.instanceId,
      displayName:
        provider?.displayName ??
        config?.settings?.providerInstances[selection.instanceId]?.displayName,
      instanceId: selection.instanceId,
    });
    return {
      title: m(msg("Provider not allowed")),
      detail: m(
        msg("{message} Choose another model.", {
          message: disallowedProviderText(config?.managedPolicy?.organization, label),
        }),
      ),
    };
  }
  return isDisabledForProject(config, provider, selection.instanceId, projectId)
    ? {
        title: m(msg("Model turned off for this project")),
        detail: m(msg("Turn it back on from web or desktop, or choose another model.")),
      }
    : {
        title: m(msg("{provider} model unavailable", { provider: "Antigravity" })),
        detail: m(
          msg("Set up {provider} on web or desktop, or choose another model.", {
            provider: "Antigravity",
          }),
        ),
      };
}

export function resolveSelectableModelSelection(
  config: T3ServerConfig | null | undefined,
  selection: ModelSelection | null,
  projectId: ProjectId | null,
): ModelSelection | null {
  if (!selection || !config) {
    return selection;
  }
  const provider = config.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const driver =
    provider?.driver ?? config.settings?.providerInstances[selection.instanceId]?.driver;
  if (driver === "antigravity") {
    return isProjectDisabledOverride(config, selection.instanceId, projectId) ? null : selection;
  }
  return provider &&
    isProviderEnabledForProject(config, provider, projectId) &&
    provider.installed &&
    provider.auth.status !== "unauthenticated"
    ? selection
    : null;
}

export function resolveDefaultableModelSelection(
  config: T3ServerConfig | null | undefined,
  selection: ModelSelection | null,
  projectId: ProjectId | null,
): ModelSelection | null {
  const usable = resolveSelectableModelSelection(config, selection, projectId);
  if (!usable || !config) {
    return usable;
  }
  const provider = config.providers.find((candidate) => candidate.instanceId === usable.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === usable.model);
  return provider?.driver !== "antigravity" && model?.isLegacy === true ? null : usable;
}

export function resolveNewTaskModelSelection(input: {
  readonly draftSelection: ModelSelection | null;
  readonly projectDefaultSelection: ModelSelection | null;
  readonly stickySelection: ModelSelection | null;
  readonly modelOptions: ReadonlyArray<ModelOption>;
}): ModelSelection | null {
  return (
    input.draftSelection ??
    input.projectDefaultSelection ??
    input.stickySelection ??
    input.modelOptions.find((option) => option.isDefault && !option.isUnavailable)?.selection ??
    input.modelOptions.find((option) => !option.isUnavailable)?.selection ??
    null
  );
}

// Rows built after a pick on another instance carry no options for the thread's own model.
export function withStoredThreadModelOptions(
  selection: ModelSelection,
  stored: ModelSelection,
  config?: T3ServerConfig | null,
): ModelSelection {
  if (
    (selection.options?.length ?? 0) > 0 ||
    !stored.options?.length ||
    selection.instanceId !== stored.instanceId
  ) {
    return selection;
  }
  if (selection.model !== stored.model) {
    const provider = config?.providers.find((item) => item.instanceId === selection.instanceId);
    if (
      !provider ||
      findModelForOptions(provider.models, stored.model, provider.driver)?.slug !== selection.model
    ) {
      return selection;
    }
  }
  return { ...selection, options: stored.options };
}

export function buildModelOptions(
  config: T3ServerConfig | null | undefined,
  fallbackModelSelection: ModelSelection | null,
  providerInstanceId: ModelSelection["instanceId"] | undefined,
  projectId: ProjectId | null,
  includeHidden = false,
): ReadonlyArray<ModelOption> {
  const options = new Map<string, ModelOption>();
  const lockedProvider = config?.providers.find(
    (provider) => provider.instanceId === providerInstanceId,
  );
  const matchesLockedProvider = (provider: T3ServerConfig["providers"][number]) => {
    if (providerInstanceId === undefined || provider.instanceId === providerInstanceId) return true;
    if (!lockedProvider || provider.driver !== lockedProvider.driver) return false;
    if (isCustomApiEndpointProvider(lockedProvider) || isCustomApiEndpointProvider(provider)) {
      return false;
    }
    const groupKey = lockedProvider.continuation?.groupKey;
    if (groupKey) return provider.continuation?.groupKey === groupKey;
    return provider.driver !== "antigravity";
  };
  const registryAgentId = (instanceId: ModelSelection["instanceId"]) => {
    const configValue = config?.settings?.providerInstances[instanceId]?.config;
    if (configValue === null || typeof configValue !== "object") return undefined;
    const agentId = "agentId" in configValue ? configValue.agentId : undefined;
    return "source" in configValue && configValue.source === "local"
      ? undefined
      : typeof agentId === "string"
        ? agentId.trim() || undefined
        : undefined;
  };
  const badgeEntries = (config?.providers ?? []).map((provider) => ({
    driverKind: provider.driver,
    enabled: provider.enabled,
    acpRegistryAgentId: registryAgentId(provider.instanceId),
  }));
  const providerBadgeFor = (instanceId: ModelSelection["instanceId"]) => {
    const snapshot = config?.providers.find((provider) => provider.instanceId === instanceId);
    const instance = config?.settings?.providerInstances[instanceId];
    const driver = snapshot?.driver ?? instance?.driver;
    if (!driver) return undefined;
    const accentColor = normalizeProviderAccentColor(
      snapshot?.accentColor ?? instance?.accentColor,
    );
    return {
      displayName: resolveProviderInstanceDisplayName({
        instanceId,
        driver,
        displayName: snapshot?.displayName ?? instance?.displayName,
      }),
      ...(accentColor ? { accentColor } : {}),
      showBadge: shouldShowInstanceBadge(
        {
          driverKind: driver,
          accentColor,
          acpRegistryAgentId: registryAgentId(instanceId),
          enabled: snapshot?.enabled ?? instance?.enabled ?? false,
        },
        badgeEntries,
      ),
    };
  };

  const fallbackProvider = config?.providers.find(
    (p) => p.instanceId === fallbackModelSelection?.instanceId,
  );
  const fallbackModel =
    fallbackProvider &&
    findModelForOptions(
      fallbackProvider.models,
      fallbackModelSelection?.model,
      fallbackProvider.driver,
    );
  for (const provider of config?.providers ?? []) {
    if (
      !matchesLockedProvider(provider) ||
      isDriverDisallowed(config, provider.driver) ||
      !isProviderEnabledForProject(config, provider, projectId) ||
      !provider.installed ||
      provider.auth.status === "unauthenticated" ||
      (provider.driver === "antigravity" && provider.availability === "unavailable")
    ) {
      continue;
    }

    const providerLabel = providerDisplayLabel(provider);
    const providerBadge = providerBadgeFor(provider.instanceId);
    const updateRequired = provider.updateRequiredModels?.length
      ? {
          driver: provider.driver,
          updateRequiredModels: provider.updateRequiredModels,
          ...(provider.versionAdvisory ? { versionAdvisory: provider.versionAdvisory } : {}),
        }
      : undefined;
    const preferences = config?.settings?.providerModelPreferences?.[provider.instanceId];
    const hiddenModels = new Set(preferences?.hiddenModels ?? []);
    const order = new Map((preferences?.modelOrder ?? []).map((slug, index) => [slug, index]));
    const models = provider.models.filter(
      (model) => includeHidden || model.isCustom || !hiddenModels.has(model.slug),
    );
    if (order.size > 0)
      models.sort((a, b) => (order.get(a.slug) ?? Infinity) - (order.get(b.slug) ?? Infinity));
    const activeSlug =
      fallbackModelSelection?.instanceId === provider.instanceId
        ? fallbackModelSelection.model
        : undefined;
    for (const model of models) {
      const slug = model === fallbackModel && activeSlug ? activeSlug : model.slug;
      const key = `${provider.instanceId}:${slug}`;
      options.set(key, {
        key,
        ...(slug === model.slug ? {} : { catalogSlug: model.slug }),
        label: formatModelChoiceLabel(model.name),
        subtitle: model.subProvider ?? "",
        providerKey: provider.instanceId,
        providerLabel,
        providerDriver: provider.driver,
        providerBadge,
        ...(provider.supportedRuntimeModes === undefined
          ? {}
          : { supportedRuntimeModes: provider.supportedRuntimeModes }),
        ...(provider.iconUrl ? { providerIconUrl: provider.iconUrl } : {}),
        isHidden: !model.isCustom && hiddenModels.has(model.slug),
        canHide: !model.isCustom,
        isDefault: model.isDefault === true,
        isLegacy: model.isLegacy === true,
        ...(updateRequired ? { providerUpdateRequired: updateRequired } : {}),
        ...(provider.subProviders?.length ? { providerSubProviders: provider.subProviders } : {}),
        capabilities: model.capabilities,
        selection: normalizeSelectionOptions(
          {
            instanceId: provider.instanceId,
            model: slug,
          },
          model.capabilities,
        ),
      });
    }
  }

  if (
    fallbackModelSelection &&
    (providerInstanceId === undefined ||
      fallbackModelSelection.instanceId === providerInstanceId) &&
    (fallbackModel?.isCustom ||
      !config?.settings?.providerModelPreferences?.[
        fallbackModelSelection.instanceId
      ]?.hiddenModels.includes(fallbackModel?.slug ?? fallbackModelSelection.model))
  ) {
    const key = `${fallbackModelSelection.instanceId}:${fallbackModelSelection.model}`;
    const existing = options.get(key);
    if (existing) {
      options.set(key, {
        ...existing,
        selection:
          existing.providerDriver === "antigravity"
            ? fallbackModelSelection
            : normalizeSelectionOptions(fallbackModelSelection, existing.capabilities),
      });
    } else {
      const provider = fallbackProvider;
      const instanceConfig = config?.settings?.providerInstances[fallbackModelSelection.instanceId];
      const model = fallbackModel;
      const providerDriver =
        provider?.driver ?? instanceConfig?.driver ?? fallbackModelSelection.instanceId;
      const providerLabel = providerDisplayLabel({
        driver: providerDriver,
        displayName: provider?.displayName ?? instanceConfig?.displayName,
        instanceId: fallbackModelSelection.instanceId,
      });
      options.set(key, {
        key,
        label: formatModelChoiceLabel(model?.name ?? fallbackModelSelection.model),
        subtitle: model?.subProvider ?? "",
        providerKey: fallbackModelSelection.instanceId,
        providerLabel,
        providerDriver,
        providerBadge: providerBadgeFor(fallbackModelSelection.instanceId),
        isDefault: false,
        isLegacy: model?.isLegacy === true,
        ...(isModelSelectionUnavailable(config, fallbackModelSelection, projectId) ||
        (provider !== undefined && !isProviderEnabledForProject(config, provider, projectId)) ||
        provider?.updateRequiredModels?.some(
          (gated) => gated.slug === (model?.slug ?? fallbackModelSelection.model),
        )
          ? { isUnavailable: true }
          : {}),
        capabilities: model?.capabilities ?? null,
        selection: fallbackModelSelection,
      });
    }
  }

  return [...options.values()];
}

export function buildComposerModelOptions(
  config: T3ServerConfig | null | undefined,
  selection: ModelSelection | null,
  lockedInstanceId: ModelSelection["instanceId"] | undefined,
  projectId: ProjectId | null,
) {
  // Hidden models stay out of the picker, but an existing conversation still needs
  // the active model's controls. The catalog applies project and provider checks first.
  const catalog = buildModelOptions(config, selection, lockedInstanceId, projectId, true);
  return {
    modelOptions: catalog.filter((option) => !option.isHidden),
    currentModelOption: selection
      ? (catalog.find(
          (option) =>
            option.selection.instanceId === selection.instanceId &&
            option.selection.model === selection.model,
        ) ?? null)
      : null,
  };
}

export function isCodexQuotaPoolActiveForConfig(
  config: T3ServerConfig | null | undefined,
  projectId: ProjectId | null,
): boolean {
  if (!config) return false;
  if (config.settings?.codexQuotaPoolEnabled === false) return false;
  let enabledCodexCount = 0;
  for (const provider of config.providers) {
    if (
      isCodexQuotaPoolEligibleProvider(provider) &&
      !isDriverDisallowed(config, provider.driver) &&
      isProviderEnabledForProject(config, provider, projectId)
    ) {
      enabledCodexCount += 1;
      if (enabledCodexCount >= 2) return true;
    }
  }
  return false;
}

export function modelPickerProviderGroups(
  config: T3ServerConfig | null | undefined,
  groups: ReadonlyArray<ProviderGroup>,
  projectId: ProjectId | null,
  pooledInstanceIds: ReadonlySet<ModelSelection["instanceId"]>,
): ReadonlyArray<ProviderGroup> {
  if (!config) return groups;
  const snapshots = new Map(
    config.providers
      .filter((provider) => !pooledInstanceIds.has(provider.instanceId))
      .map((provider) => [provider.instanceId, provider]),
  );
  const enabled = (provider: T3ServerConfig["providers"][number]) =>
    isProviderEnabledForProject(config, provider, projectId);
  const catalog = groups.flatMap((group) => {
    const id = group.models[0]?.selection.instanceId;
    const snapshot = id && group.providerKey === id ? snapshots.get(id) : undefined;
    if (!snapshot) return [group];
    snapshots.delete(snapshot.instanceId);
    return enabled(snapshot) ? [{ ...group, providerSnapshot: snapshot }] : [];
  });
  return [
    ...catalog,
    ...[...snapshots.values()].filter(enabled).map((provider) => ({
      providerKey: provider.instanceId,
      providerLabel: providerDisplayLabel(provider),
      providerSnapshot: provider,
      subProviders: provider.subProviders,
      models: [],
    })),
  ];
}

export function groupByProvider(options: ReadonlyArray<ModelOption>): ReadonlyArray<ProviderGroup> {
  const groups = new Map<
    string,
    {
      providerLabel: string;
      models: ModelOption[];
      updateRequired: ProviderUpdateRequired | undefined;
      subProviders: ModelOption["providerSubProviders"];
    }
  >();
  for (const option of options) {
    const existing = groups.get(option.providerKey);
    if (existing) {
      existing.models.push(option);
      existing.updateRequired ??= option.providerUpdateRequired;
      existing.subProviders ??= option.providerSubProviders;
    } else {
      groups.set(option.providerKey, {
        providerLabel: option.providerLabel,
        models: [option],
        updateRequired: option.providerUpdateRequired,
        subProviders: option.providerSubProviders,
      });
    }
  }

  return [...groups.entries()].map(([providerKey, group]) => ({
    providerKey,
    providerLabel: group.providerLabel,
    models: group.models,
    ...(group.updateRequired ? { updateRequired: group.updateRequired } : {}),
    ...(group.subProviders ? { subProviders: group.subProviders } : {}),
  }));
}
