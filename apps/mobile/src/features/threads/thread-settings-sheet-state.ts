import { groupModelsBySubProvider } from "@t3tools/client-runtime/providerSubProviders";
import { CODEX_QUOTA_POOL_GROUP_KEY } from "../../custom/codexQuotaPool";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function favoritesFirst(
  models: ReadonlyArray<ModelOption>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  const favorites: ModelOption[] = [];
  const others: ModelOption[] = [];
  for (const model of models) {
    (favoriteKeys.has(model.key) ? favorites : others).push(model);
  }
  return [...favorites, ...others];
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
  const catalogModels =
    input.showLegacy || input.favoritesOnly || input.query.trim().length > 0
      ? input.models
      : input.models.filter(
          (model) =>
            !model.isLegacy || input.isDisplayed(model) || input.favoriteKeys.has(model.key),
        );
  return favoritesFirst(
    catalogModels.filter(
      (model) =>
        (!input.favoritesOnly || input.favoriteKeys.has(model.key)) &&
        modelMatchesCatalogQuery({
          model,
          providerLabel: input.providerLabel,
          query: input.query,
        }),
    ),
    input.favoriteKeys,
  );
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
              ? `${group.providerLabel} ? ${channel}`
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
