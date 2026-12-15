import { useAtomValue } from "@effect/atom-react";
import { localizeReasoningEffortLabel } from "@t3tools/client-runtime/state/thread-execution";
import type { ModelSelection, ServerConfig } from "@t3tools/contracts";
import { catalogModelFavorites } from "@t3tools/shared/model";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import type { RefObject } from "react";
import { Pressable, View, type ViewInstance } from "react-native";

import { collapseCodexProviderGroups, useCodexQuotaPoolText } from "../custom/codexQuotaPool";
import {
  modelFavoriteKey,
  threadModelAgents,
} from "../features/threads/thread-settings-sheet-state";
import { useNowMinuteMs } from "../lib/clock";
import { groupByProvider, type ModelOption } from "../lib/modelOptions";
import { modelEffortMenu, resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { mobilePreferencesAtom } from "../state/preferences";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import { ProviderIcon } from "./ProviderIcon";
import { AppText } from "./ui/AppText";
import { SymbolView } from "./ui/AppSymbol";
import { ComposerChoicePanel } from "./ui/ComposerChoicePanel";

export function ComposerModelChoices(props: {
  readonly anchor: RefObject<ViewInstance | null>;
  readonly config: ServerConfig | null;
  readonly models: ReadonlyArray<ModelOption>;
  readonly selection: ModelSelection | null;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly onSelect: (model: ModelOption) => void;
  readonly onBrowse: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const tPool = useCodexQuotaPoolText();
  const tokens = useGlimmerDepthTokens();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const settings = props.config?.settings;
  const providers = props.config?.providers ?? [];
  const favorites =
    settings?.favorites ??
    (AsyncResult.isSuccess(preferences) ? preferences.value.modelFavorites : null) ??
    [];
  const keys = new Set(
    catalogModelFavorites(favorites, (id) =>
      providers.find((provider) => provider.instanceId === id),
    ).map((favorite) => modelFavoriteKey(favorite.provider, favorite.catalogSlug)),
  );
  for (const option of props.models) {
    if (
      option.catalogSlug &&
      keys.has(modelFavoriteKey(option.selection.instanceId, option.catalogSlug))
    )
      keys.add(option.key);
  }
  const { groups, pooledFavoriteKeys } = collapseCodexProviderGroups({
    groups: groupByProvider(props.models),
    providers,
    settings,
    activeSelection: props.selection,
    favoriteKeys: keys,
    now: useNowMinuteMs(),
    poolLabel: tPool("Codex (Smart Quota Pool · Auto-switch)"),
  });
  const current = props.selection;
  const selected = (model: ModelOption) =>
    model.selection.instanceId === current?.instanceId && model.selection.model === current.model;
  const agents = threadModelAgents(groups, selected).filter((agent) => !agent.disabled);
  const all = agents
    .flatMap((agent) => agent.group.models)
    .filter((model) => !model.isHidden && !model.isUnavailable);
  const frequent = all.filter((model) => pooledFavoriteKeys.has(model.key));
  const choices = [
    ...new Set([
      ...all.filter(selected),
      ...frequent,
      ...agents.flatMap((agent) =>
        agent.model && !agent.model.isLegacy && all.includes(agent.model) ? [agent.model] : [],
      ),
      ...all.filter((model) => !model.isLegacy),
    ]),
  ].slice(0, 6);
  return (
    <ComposerChoicePanel
      anchor={props.anchor}
      title={gt("Switch model")}
      onClose={props.onClose}
      footer={
        <Pressable
          accessibilityRole="button"
          onPress={props.onBrowse}
          className="min-h-[46px] flex-row items-center gap-2 rounded-xl px-3 py-1 active:bg-subtle"
        >
          <AppText
            numberOfLines={2}
            maxFontSizeMultiplier={1.4}
            className="min-w-0 flex-1 font-t3-medium text-sm"
            style={{ color: tokens.accentText }}
          >
            {gt("All models and settings")}
          </AppText>
          <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
        </Pressable>
      }
    >
      {!choices.length ? (
        <AppText className="p-3 text-foreground-muted">{gt("No models available")}</AppText>
      ) : null}
      {choices.map((model) => {
        const active = selected(model);
        const selection =
          active && current
            ? current
            : withRememberedModelOptions(model.selection, model.providerDriver);
        const menu = modelEffortMenu({
          descriptors: resolveProviderOptionDescriptors({
            capabilities: model.capabilities,
            selections: selection.options,
          }),
          selection,
          reportedSelection: active ? props.reportedSelection : null,
          prompt: props.prompt,
        });
        const level = menu?.currentLabel
          ? (localizeReasoningEffortLabel(menu.currentLabel, messages) ?? menu.currentLabel)
          : null;
        const duplicate = choices.some((other) => other !== model && other.label === model.label);
        return (
          <Pressable
            key={model.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={[model.label, model.providerLabel, level]
              .filter(Boolean)
              .join(", ")}
            onPress={() => (active ? props.onClose() : props.onSelect({ ...model, selection }))}
            className="min-h-[50px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-subtle"
          >
            <ProviderIcon
              provider={model.providerDriver}
              iconUrl={model.providerIconUrl}
              size={20}
            />
            <View className="min-w-0 flex-1">
              <AppText className="font-t3-medium text-base" numberOfLines={2}>
                {model.label}
              </AppText>
              {duplicate ? (
                <AppText className="text-xs text-foreground-muted" numberOfLines={2}>
                  {model.providerLabel}
                </AppText>
              ) : null}
            </View>
            {level ? (
              <AppText
                numberOfLines={2}
                className="max-w-[30%] text-right text-xs text-foreground-muted"
              >
                {level}
              </AppText>
            ) : null}
            <View className="size-[18px] items-center justify-center">
              {active ? (
                <SymbolView
                  name="checkmark"
                  size={17}
                  weight="semibold"
                  tintColor={tokens.accentText}
                />
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </ComposerChoicePanel>
  );
}
