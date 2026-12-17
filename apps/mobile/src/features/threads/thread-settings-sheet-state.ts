import { groupModelsBySubProvider } from "@t3tools/client-runtime/providerSubProviders";
import { CODEX_QUOTA_POOL_GROUP_KEY } from "../../custom/codexQuotaPool";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function modelMatchesCatalogQuery(input: {
  readonly model: ModelOption;
  readonly providerLabel: string;
  readonly query: string;
}): boolean {
  const query = input.query.trim().toLocaleLowerCase();
  if (query.length === 0) {
    return true;
  }

  return [
    input.model.label,
    input.model.subtitle,
    input.model.selection.model,
    input.providerLabel,
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

export function visibleCatalogModels(input: {
  readonly models: ReadonlyArray<ModelOption>;
  readonly providerLabel: string;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly isDisplayed: (model: ModelOption) => boolean;
}): ReadonlyArray<ModelOption> {
  const displayed: ModelOption[] = [];
  const favorites: ModelOption[] = [];
  const others: ModelOption[] = [];
  const showLegacy = input.showLegacy || input.query.trim().length > 0;
  for (const model of input.models) {
    const favorite = input.favoriteKeys.has(model.key);
    if (input.favoritesOnly && !favorite) continue;
    const selected = input.isDisplayed(model);
    if (model.isLegacy && !showLegacy && !favorite && !selected) continue;
    if (
      !modelMatchesCatalogQuery({ model, providerLabel: input.providerLabel, query: input.query })
    )
      continue;
    if (selected) displayed.push(model);
    else if (favorite) favorites.push(model);
    else others.push(model);
  }
  return [...displayed, ...favorites, ...others];
}

export function pendingModelAfterPress(input: {
  readonly current: ModelOption | null;
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  if (input.current?.key === input.pressed.key) {
    return input.current;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
  readonly isNarrowed: boolean;
}): boolean {
  if (input.isNarrowed) {
    return false;
  }
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

export type ThreadModelAgent = {
  readonly key: string;
  readonly group: ProviderGroup;
  readonly label: string;
  readonly model: ModelOption | undefined;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly reason: string | undefined;
};

export function threadModelAgents(
  providerGroups: ReadonlyArray<ProviderGroup>,
  isApplied: (option: ModelOption) => boolean,
): ReadonlyArray<ThreadModelAgent> {
  return providerGroups
    .flatMap((group) => {
      const pooled = group.providerKey === CODEX_QUOTA_POOL_GROUP_KEY;
      const agent = (
        models: ReadonlyArray<ModelOption>,
        channel?: string | null,
        reason?: string,
      ): ThreadModelAgent => {
        const current = models.find(isApplied);
        const available = models.filter((model) => !model.isHidden && !model.isUnavailable);
        return {
          key: JSON.stringify([group.providerKey, channel]),
          group:
            channel === undefined
              ? group
              : {
                  ...group,
                  models,
                  subProviders: undefined,
                },
          label: pooled
            ? "Codex"
            : channel
              ? `${group.providerLabel} · ${channel}`
              : group.providerLabel,
          model: current ?? available.find((model) => model.isDefault) ?? available[0] ?? models[0],
          selected: current !== undefined,
          disabled: reason !== undefined || available.length === 0,
          reason: reason ?? (available.length === 0 ? group.providerSnapshot?.message : undefined),
        };
      };
      if (pooled || !group.subProviders?.length) return [agent(group.models)];
      const { ungrouped, groups } = groupModelsBySubProvider(
        group.models,
        group.subProviders,
        (model) => model.subtitle,
      );
      return [
        ...(ungrouped.length > 0 ? [agent(ungrouped, null)] : []),
        ...groups.map(({ subProvider, models }) =>
          agent(models, subProvider.name, subProvider.unavailableReason),
        ),
      ];
    })
    .sort((left, right) => Number(right.selected) - Number(left.selected));
}

export function singleAvailableThreadModelAgent(agents: ReadonlyArray<ThreadModelAgent>) {
  const available = agents.filter((agent) => !agent.disabled);
  return available.length === 1 ? available[0] : undefined;
}

const QUICK_MODEL_LIMIT = 6;

export function quickModelOptions(
  agents: ReadonlyArray<ThreadModelAgent>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  const picks = new Map<string, ModelOption>();
  const add = (model: ModelOption | undefined) => {
    if (model && !model.isHidden && !model.isUnavailable && !picks.has(model.key)) {
      picks.set(model.key, model);
    }
  };
  const available = agents.filter((agent) => !agent.disabled);
  const current = available.find((agent) => agent.selected);
  add(current?.model);
  for (const agent of available) {
    for (const model of agent.group.models) {
      if (favoriteKeys.has(model.key)) add(model);
      if (picks.size === QUICK_MODEL_LIMIT) return [...picks.values()];
    }
  }
  // Leave room for picks from other providers.
  for (const model of current?.group.models ?? []) {
    if (picks.size >= 4) break;
    if (!model.isLegacy) add(model);
  }
  for (const agent of available) {
    if (!agent.model?.isLegacy) add(agent.model);
    if (picks.size === QUICK_MODEL_LIMIT) break;
  }
  return [...picks.values()];
}
