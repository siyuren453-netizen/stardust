import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  resolveProviderInstanceEnabled,
  type ModelFallbackChains,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";

export interface FallbackModelCatalogOption {
  readonly slug: string;
  readonly label: string;
}

export interface EffectiveModelFallbackSummary {
  readonly source: string;
  readonly targets: ReadonlyArray<string>;
  readonly isDefault: boolean;
}

export function resolveEffectiveModelFallbackChain(
  configured: ModelFallbackChains | undefined,
  sourceModel: string,
): { readonly chain: ReadonlyArray<string>; readonly isDefault: boolean } {
  if (configured && Object.hasOwn(configured, sourceModel)) {
    return { chain: configured[sourceModel] ?? [], isDefault: false };
  }
  const builtIn = DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel];
  return builtIn ? { chain: builtIn, isDefault: true } : { chain: [], isDefault: false };
}

export function collectEffectiveModelFallbackSummaries(
  configured: ModelFallbackChains | undefined,
): ReadonlyArray<EffectiveModelFallbackSummary> {
  const keys = new Set<string>([
    ...Object.keys(DEFAULT_MODEL_FALLBACK_CHAINS),
    ...Object.keys(configured ?? {}),
  ]);
  const summaries: EffectiveModelFallbackSummary[] = [];
  for (const source of keys) {
    const { chain, isDefault } = resolveEffectiveModelFallbackChain(configured, source);
    if (chain.length > 0) {
      summaries.push({ source, targets: chain, isDefault });
    }
  }
  return summaries;
}

export function collectFallbackModelCatalogOptions(
  providers: ReadonlyArray<ServerProvider>,
  configured: ModelFallbackChains | undefined,
): ReadonlyArray<FallbackModelCatalogOption> {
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
  for (const [source, targets] of Object.entries(configured ?? {})) {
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

export function canRestoreModelFallbackDefault(
  configured: ModelFallbackChains | undefined,
  sourceModel: string | null,
): boolean {
  if (sourceModel === null) return false;
  const builtIn = DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel];
  if (!builtIn) return false;
  const current = resolveEffectiveModelFallbackChain(configured, sourceModel).chain;
  return (
    current.length !== builtIn.length || current.some((slug, index) => slug !== builtIn[index])
  );
}

export function reorderFallbackItems<T>(
  items: ReadonlyArray<T>,
  index: number,
  offset: -1 | 1,
): ReadonlyArray<T> {
  const target = index + offset;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const next = [...items];
  const currentItem = next[index]!;
  next[index] = next[target]!;
  next[target] = currentItem;
  return next;
}

export function appendFallbackItem<T extends string>(
  items: ReadonlyArray<T>,
  rawCandidate: string,
  sourceKey: string | null,
): ReadonlyArray<T> {
  const candidate = rawCandidate.trim() as T;
  if (!candidate || candidate === sourceKey || items.includes(candidate)) {
    return items;
  }
  return [...items, candidate];
}

export function removeFallbackItemAt<T>(items: ReadonlyArray<T>, index: number): ReadonlyArray<T> {
  if (index < 0 || index >= items.length) return items;
  return items.filter((_, i) => i !== index);
}

export interface ProviderFallbackInstanceEntry {
  readonly instanceId: ProviderInstanceId;
  readonly label: string;
  readonly driver: string;
  readonly enabled: boolean;
  readonly billingMode: ProviderInstanceConfig["billingMode"];
}

export function resolveProviderFallbackInstances(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "providerInstances">,
): ReadonlyArray<ProviderFallbackInstanceEntry> {
  const seen = new Set<ProviderInstanceId>();
  const entries: ProviderFallbackInstanceEntry[] = [];
  const snapshotById = new Map(providers.map((provider) => [provider.instanceId, provider]));

  const add = (
    instanceId: ProviderInstanceId,
    snapshot: ServerProvider | undefined,
    config: ProviderInstanceConfig | undefined,
  ) => {
    if (seen.has(instanceId)) return;
    const driver = snapshot?.driver ?? config?.driver;
    if (!driver) return;
    seen.add(instanceId);
    const label = resolveProviderInstanceDisplayName({
      instanceId,
      driver,
      displayName: snapshot?.displayName ?? config?.displayName,
    });
    const enabled = config ? resolveProviderInstanceEnabled(config) : (snapshot?.enabled ?? false);
    entries.push({
      instanceId,
      label,
      driver,
      enabled,
      billingMode: config?.billingMode ?? "subscription",
    });
  };

  for (const provider of providers) {
    add(provider.instanceId, provider, settings.providerInstances[provider.instanceId]);
  }
  for (const [id, config] of Object.entries(settings.providerInstances)) {
    const instanceId = id as ProviderInstanceId;
    add(instanceId, snapshotById.get(instanceId), config);
  }
  return entries;
}
