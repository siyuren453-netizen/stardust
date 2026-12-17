import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import {
  isReasoningEffortDescriptor,
  localizeReasoningDescriptorLabel,
  localizeReasoningEffortLabel,
} from "@t3tools/client-runtime/state/thread-execution";
import { useGT, useLocale, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { PrismEffortBar } from "./PrismEffortBar";
import { createV5StackNavigator as createNativeStackNavigator } from "../../native/createV5StackNavigator";
import { useSheetStackOptions } from "../layout/nested-stacks";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  isPhoneLocalEnvironmentId,
} from "@t3tools/contracts";
import {
  modelPreferencesMigrationPatch,
  resolveModelPreferences,
} from "@t3tools/shared/serverSettings";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  RuntimeMode,
  ServerSettings,
  ThreadId,
} from "@t3tools/contracts";
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  catalogModelFavorites,
  keepExplicitTraitOptions,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import {
  useIsFocused,
  useNavigation,
  useRoute,
  type RouteProp,
  type StaticScreenProps,
} from "@react-navigation/native";
import { type NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, ScrollView, View } from "react-native";
import { READABLE_WIDTH_STYLE, ROW_MIN_HEIGHT } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useReducedMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { limitsRefreshingAnyAtom, refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";
import { cn } from "../../lib/cn";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  buildModelOptions,
  groupByProvider,
  modelPickerProviderGroups,
  serverConfigForCwd,
  type ModelOption,
  type ProviderGroup,
  withStoredThreadModelOptions,
} from "../../lib/modelOptions";
import { groupModelsBySubProvider } from "@t3tools/client-runtime/providerSubProviders";
import { ModelEffortMenu, type ModelEffortChange } from "../../components/ModelEffortMenu";
import {
  applyProviderOptionSelection,
  modelEffortMenu,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import {
  registerProviderDriverLookup,
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { appAtomRegistry } from "../../state/atom-registry";
import { ChatGptSharingStatus } from "./ChatGptSharingStatus";
import { environmentCatalog } from "../../connection/catalog";
import { useEnvironmentQuery } from "../../state/query";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadReportedModelSelection } from "../../state/entities";
import {
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { activeComposerDraftKey, useQueuedRunEdit } from "../../state/queued-run-edit";
import { selectThreadModel, selectThreadModelOptions } from "../../state/thread-model-selection";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { providerWorkspaceSnapshotRefresh } from "../../state/provider-workspace-snapshot-refresh";
import { threadAllowsProviderSwitch } from "../../state/thread-provider-switching";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";

registerProviderDriverLookup((instanceId) => {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  for (const config of configs.values()) {
    const provider = config.providers.find((candidate) => candidate.instanceId === instanceId);
    if (provider) {
      return provider.driver;
    }
    const configured = config.settings?.providerInstances[instanceId];
    if (configured?.driver) {
      return configured.driver;
    }
  }
  return null;
});
import { mobilePreferencesAtom } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNewTaskFlow } from "./new-task-flow-provider";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  createProviderCatalogRefreshRunner,
  providerCatalogRefreshError,
} from "./provider-catalog-refresh";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import type { AppBarSearch } from "../../components/ui/AppBar";
import { ModelRow, ChoiceRow } from "./ThreadSettingsRows";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
  withProviderRuntimeModeLimits,
  type RuntimeModeChoice,
  selectableChoices,
} from "./thread-settings-options";
import {
  canCommitPendingModel,
  modelFavoriteKey,
  pendingModelAfterPress,
  providerSectionIsCollapsed,
  quickModelOptions,
  singleAvailableThreadModelAgent,
  threadModelAgents,
  type ThreadModelAgent,
  visibleCatalogModels,
} from "./thread-settings-sheet-state";
import {
  CODEX_QUOTA_POOL_GROUP_KEY,
  buildCodexQuotaPoolSummary,
  collapseCodexProviderGroups,
  formatCodexResetDuration,
  quotaRemainingTone,
  useCodexQuotaPoolText,
  type CodexPoolAccountStatus,
  type CodexQuotaPoolSummary,
  type QuotaRemainingTone,
} from "../../custom/codexQuotaPool";
import {
  buildThreadQuotaOverview,
  formatCompactProviderQuotaDetail,
  type ThreadQuotaOverview,
} from "../../custom/threadQuota";
import { useNowMinuteMs } from "../../lib/clock";
import { formatProviderUpdateRequiredNotice } from "@t3tools/client-runtime/providerUpdateRequiredModels";
import type { MessageResolver } from "../../i18n/messages";

/** Keep measured size changes stable; let catalog mutations return underflowing filtered lists to the top. */
const THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  data: false,
  size: true,
} as const;
const THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION = LinearTransition.duration(180);
const THREAD_SETTINGS_CATALOG_ENTER_TRANSITION = FadeIn.duration(140);
const THREAD_SETTINGS_CATALOG_EXIT_TRANSITION = FadeOut.duration(120);
const EMPTY_MODEL_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];
// Servers that predate `migrateModelPreferences` drop it and keep reporting null favorites.
const attemptedMigrationGenerations = new Map<EnvironmentId, number>();
function ProviderHeader(props: {
  readonly driver: string | undefined;
  readonly iconUrl: string | undefined;
  readonly label: string;
  /** A backend inside a provider's section, such as one of fx's: no icon. */
  readonly nested?: boolean;
  /** Why the section has no usable models, such as a signed-out backend. */
  readonly detail?: string | undefined;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly modelCount: number;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const content = (
    <>
      {props.nested ? null : (
        <ProviderIcon iconUrl={props.iconUrl} provider={props.driver} size={15} />
      )}
      {props.detail ? (
        <View className="min-w-0 flex-1 py-1">
          <Text className="text-sm font-t3-medium text-foreground-muted">{props.label}</Text>
          <Text className="text-xs text-foreground-muted">{props.detail}</Text>
        </View>
      ) : (
        <Text className="text-sm font-t3-medium text-foreground-muted">{props.label}</Text>
      )}
      {props.collapsible ? (
        <>
          {props.detail ? null : <View className="flex-1" />}
          {props.collapsed ? (
            <Text className="text-2xs font-t3-medium text-foreground-muted">
              {props.modelCount}
            </Text>
          ) : null}
          <SymbolView
            name={props.collapsed ? "chevron.down" : "chevron.up"}
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </>
      ) : null}
    </>
  );

  if (props.collapsible) {
    return (
      <Pressable
        accessibilityLabel={gt(
          "{provider}, {count, plural, one {{count} model} other {{count} models}}",
          {
            provider: props.label,
            count: props.modelCount,
          },
        )}
        accessibilityRole="button"
        accessibilityState={{ expanded: !props.collapsed }}
        className="mx-4 mt-1 flex-row items-center gap-2 rounded-xl px-1 pt-2 active:opacity-60"
        style={{ minHeight: ROW_MIN_HEIGHT.control }}
        onPress={props.onToggle}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View
      accessibilityRole="header"
      className={cn("mx-4 min-h-9 flex-row items-center gap-2 px-1 pt-1", props.nested && "mt-1")}
    >
      {content}
    </View>
  );
}

function DisclosureRow(props: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onPress: () => void;
  readonly isLast?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-2 bg-grouped-card px-4 py-2 active:bg-subtle",
        !props.isLast && "border-b border-border-subtle",
      )}
      style={{ minHeight: ROW_MIN_HEIGHT.item }}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
      <View className="flex-1" />
      {props.value ? (
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          {props.value}
        </Text>
      ) : null}
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

function SwitchRow(props: {
  readonly label: string;
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly isLast?: boolean;
}) {
  return (
    <View
      className={cn(
        "min-h-11 flex-row items-center justify-between bg-grouped-card px-4 py-1",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        onValueChange={props.onValueChange}
        value={props.value}
      />
    </View>
  );
}

type ThreadSettingsSubmenuPage =
  | { readonly kind: "descriptor"; readonly id: string }
  | { readonly kind: "runtime" };

type ThreadSettingsSessionProps = {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly lockedProviderInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModel: ModelSelection | null;
  readonly defaultModel?: ModelSelection | null;
  readonly prompt: string;
  readonly onPromptChange: (prompt: string) => void;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
  readonly optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly onUpdateOptionSelections: (selections: ReadonlyArray<ProviderOptionSelection>) => void;
  readonly runtimeMode: RuntimeMode;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
};

/** The composer draft the sheet edits: the thread's own, or a queued message being edited. */
export type ExistingThreadSettingsRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  readonly initialTrait?: { readonly id: string; readonly title: string };
  readonly showControls?: boolean;
};

type ThreadSettingsSessionValue = {
  readonly environmentId: EnvironmentId | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly agentGroups: ReadonlyArray<ProviderGroup>;
  readonly effectiveDefaultModelKey: string | null;
  readonly codexPoolSummary: CodexQuotaPoolSummary | null;
  readonly quotaOverview: ThreadQuotaOverview;
  readonly codexPoolAccountsExpanded: boolean;
  readonly toggleCodexPoolAccountsExpanded: () => void;
  readonly preferredCodexInstanceId: ProviderInstanceId | null;
  readonly selectCodexPoolAccount: (instanceId: ProviderInstanceId) => void;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesLoaded: boolean;
  readonly toggleFavorite: (option: ModelOption) => void;
  readonly toggleHidden: (option: ModelOption) => void;
  readonly pendingHiddenKeys: ReadonlySet<string>;
  readonly manageHidden: boolean;
  readonly setManageHidden: (value: boolean) => void;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
  readonly displayedDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly promptTraits: ReturnType<typeof getPromptControlledTraits>;
  readonly displayedModel: ModelOption | null;
  readonly displayedModelSelection: ModelSelection | null;
  readonly reportedModelSelection: ModelSelection | null;
  readonly providerExpansionOverrides: ReadonlySet<string>;
  readonly hasLegacyModels: boolean;
  readonly pendingModel: ModelOption | null;
  readonly showLegacy: boolean;
  readonly applyOptionChange: (id: string, value: string | boolean) => void;
  readonly commitPendingModel: () => boolean;
  readonly effortForModel: (option: ModelOption) => ReturnType<typeof modelEffortMenu>;
  readonly selectModelImmediately: (option: ModelOption, change?: ModelEffortChange) => boolean;
  readonly isApplied: (option: ModelOption) => boolean;
  readonly isDisplayed: (option: ModelOption) => boolean;
  readonly pressModel: (option: ModelOption) => void;
  readonly setShowLegacy: (showLegacy: boolean) => void;
  readonly toggleProvider: (providerKey: string) => void;
  /** The provider whose catalog for this folder the picker keeps fresh. */
  readonly cwd: string | null;
  readonly workspaceScan: { readonly instanceId: ProviderInstanceId; readonly cwd: string } | null;
};

const ThreadSettingsSessionContext = createContext<ThreadSettingsSessionValue | null>(null);

function ThreadSettingsSessionProvider(
  props: ThreadSettingsSessionProps & { readonly children: ReactNode },
) {
  const gt = useGT();
  const messages = useMessages();
  const tPool = useCodexQuotaPoolText();
  const nowMs = useNowMinuteMs();
  const registry = use(RegistryContext);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const config = props.environmentId ? configs.get(props.environmentId) : undefined;
  const isPhoneLocal = isPhoneLocalEnvironmentId(props.environmentId);
  const settings = config?.settings;
  const connection = useEnvironmentQuery(
    props.environmentId ? environmentCatalog.stateAtom(props.environmentId) : null,
  ).data;
  const connectionGeneration = connection?.phase === "connected" ? connection.generation : null;
  const [manageHidden, setManageHidden] = useState(false);
  const [codexPoolAccountsExpanded, setCodexPoolAccountsExpanded] = useState(false);
  const [preferredCodexInstanceId, setPreferredCodexInstanceId] =
    useState<ProviderInstanceId | null>(null);
  const [pendingModel, setPendingModel] = useState<ModelOption | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const pendingHidden = useRef(new Set<string>());
  const pendingFavorites = useRef(
    new Map<string, { favorite: boolean; settings: ServerSettings; pending: boolean }>(),
  );
  const [pendingHiddenKeys, setPendingHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const rawProviderGroups =
    manageHidden && config
      ? groupByProvider(
          buildModelOptions(
            serverConfigForCwd(config, props.cwd),
            props.selectedModel,
            props.lockedProviderInstanceId,
            props.projectId,
            true,
          ),
        )
      : props.providerGroups;
  const legacyFavorites = AsyncResult.isSuccess(preferences)
    ? (preferences.value.modelFavorites ?? EMPTY_MODEL_FAVORITES)
    : EMPTY_MODEL_FAVORITES;
  const favoritesLoaded =
    settings !== undefined && (settings.favorites !== null || AsyncResult.isSuccess(preferences));
  const modelFavorites = resolveModelPreferences(settings ?? DEFAULT_SERVER_SETTINGS, {
    favorites: legacyFavorites,
  }).favorites;
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, "model favorites update");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the one-time legacy model favorites migration to server settings once per connection
  useEffect(() => {
    if (
      !props.environmentId ||
      isPhoneLocal ||
      !settings ||
      !AsyncResult.isSuccess(preferences) ||
      connectionGeneration === null ||
      attemptedMigrationGenerations.get(props.environmentId) === connectionGeneration
    )
      return;
    const patch = modelPreferencesMigrationPatch(settings, { favorites: legacyFavorites });
    if (!patch) return;
    attemptedMigrationGenerations.set(props.environmentId, connectionGeneration);
    void saveSettings({ environmentId: props.environmentId, input: { patch } });
  }, [
    connectionGeneration,
    isPhoneLocal,
    legacyFavorites,
    preferences,
    props.environmentId,
    saveSettings,
    settings,
  ]);
  const providers = serverConfigForCwd(config, props.cwd)?.providers;
  const lookupProvider = (id: ProviderInstanceId) => providers?.find((p) => p.instanceId === id);
  const rawFavoriteKeys = new Set(
    catalogModelFavorites(modelFavorites, lookupProvider).map((favorite) =>
      modelFavoriteKey(favorite.provider, favorite.catalogSlug),
    ),
  );
  for (const group of rawProviderGroups) {
    for (const option of group.models) {
      if (
        option.catalogSlug &&
        rawFavoriteKeys.has(modelFavoriteKey(option.selection.instanceId, option.catalogSlug))
      ) {
        rawFavoriteKeys.add(option.key);
      }
    }
  }
  const activeSelection = pendingModel?.selection ?? props.selectedModel;
  const codexPoolSummary = buildCodexQuotaPoolSummary({
    providers: config?.providers ?? [],
    settings,
    activeInstanceId: preferredCodexInstanceId ?? activeSelection?.instanceId,
    now: nowMs,
    connected: connection?.phase === "connected",
  });
  const quotaOverview = buildThreadQuotaOverview({
    providers: config?.providers ?? [],
    settings,
    usageLimitSources: config?.usageLimitSources,
    activeSelection,
    now: nowMs,
    connected: connection?.phase === "connected",
    t: tPool,
  });
  const collapsedCodex = manageHidden
    ? {
        groups: rawProviderGroups,
        isPooled: false,
        pooledCodexInstanceIds: new Set<ProviderInstanceId>(),
        pooledFavoriteKeys: rawFavoriteKeys,
        representativeInstanceId: undefined,
      }
    : collapseCodexProviderGroups({
        groups: rawProviderGroups,
        providers: config?.providers ?? [],
        settings,
        activeSelection,
        preferredCodexInstanceId,
        favoriteKeys: rawFavoriteKeys,
        now: nowMs,
        poolLabel: tPool("Codex (Smart Quota Pool · Auto-switch)"),
      });
  const providerGroups = collapsedCodex.groups;
  const favoriteKeys = collapsedCodex.pooledFavoriteKeys;
  const toggleFavorite = async (option: ModelOption) => {
    const environmentId = props.environmentId;
    if (isPhoneLocal || !favoritesLoaded || !environmentId) return;
    const currentSettings = registry.get(environmentServerConfigsAtom).get(environmentId)?.settings;
    if (!currentSettings) return;
    const favorites = resolveModelPreferences(currentSettings, {
      favorites: legacyFavorites,
    }).favorites;
    const isPooledCodexOption =
      collapsedCodex.isPooled &&
      (option.providerKey === CODEX_QUOTA_POOL_GROUP_KEY ||
        collapsedCodex.pooledCodexInstanceIds.has(option.selection.instanceId));
    const slug = option.catalogSlug ?? option.selection.model;
    const saved = catalogModelFavorites(favorites, lookupProvider).filter(
      (fav) =>
        fav.catalogSlug === slug &&
        (isPooledCodexOption
          ? collapsedCodex.pooledCodexInstanceIds.has(fav.provider)
          : fav.provider === option.selection.instanceId),
    );
    const key = JSON.stringify([
      environmentId,
      isPooledCodexOption ? CODEX_QUOTA_POOL_GROUP_KEY : option.selection.instanceId,
      slug,
    ]);
    const previous = pendingFavorites.current.get(key);
    const previousFavorite =
      previous && (previous.pending || previous.settings.favorites === currentSettings.favorites)
        ? previous.favorite
        : saved.length > 0;
    const pending = { favorite: !previousFavorite, settings: currentSettings, pending: true };
    pendingFavorites.current.set(key, pending);
    void Haptics.selectionAsync();
    const targets = saved.length ? saved : [{ provider: option.selection.instanceId, model: slug }];
    const result = await saveSettings({
      environmentId: environmentId,
      input: {
        patch: {
          setModelFavorites: targets.map(({ provider, model }) => ({
            provider,
            model,
            favorite: pending.favorite,
          })),
          ...(currentSettings.favorites === null ? { migrateModelPreferences: { favorites } } : {}),
        },
      },
    });
    if (
      AsyncResult.isSuccess(result) &&
      registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
        currentSettings.favorites
    ) {
      pending.pending = false;
    }
    if (pending.pending && pendingFavorites.current.get(key) === pending) {
      if (
        previous &&
        !previous.pending &&
        registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
          previous.settings.favorites
      ) {
        pendingFavorites.current.set(key, previous);
      } else {
        pendingFavorites.current.delete(key);
      }
    }
  };
  const toggleHidden = (option: ModelOption) => {
    if (
      isPhoneLocal ||
      !settings ||
      !props.environmentId ||
      !option.canHide ||
      pendingHidden.current.has(option.key)
    )
      return;
    pendingHidden.current.add(option.key);
    setPendingHiddenKeys(new Set(pendingHidden.current));
    void Haptics.selectionAsync();
    void saveSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          setModelsHidden: [
            {
              provider: option.selection.instanceId,
              model: option.catalogSlug ?? option.selection.model,
              hidden: !option.isHidden,
            },
          ],
        },
      },
    }).then(() => {
      pendingHidden.current.delete(option.key);
      setPendingHiddenKeys(new Set(pendingHidden.current));
    });
  };
  const [showLegacyToggle, setShowLegacyToggle] = useState(false);
  const [providerExpansionOverrides, setProviderExpansionOverrides] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const displayedPrompt = pendingModel ? (pendingPrompt ?? props.prompt) : props.prompt;

  const isApplied = (option: ModelOption) =>
    option.selection.instanceId === props.selectedModel?.instanceId &&
    option.selection.model === props.selectedModel.model;
  const isDisplayed = (option: ModelOption) =>
    pendingModel ? option.key === pendingModel.key : isApplied(option);

  const displayedDescriptors = pendingModel
    ? resolveProviderOptionDescriptors({
        capabilities: pendingModel.capabilities,
        selections: pendingModel.selection.options,
      })
    : props.optionDescriptors;
  const promptTraits = getPromptControlledTraits(displayedDescriptors, displayedPrompt);
  const displayedModel =
    pendingModel ??
    props.providerGroups.flatMap((group) => group.models).find((option) => isApplied(option)) ??
    null;
  // The sheet mounts when it opens, which asks again once the last answer is a few seconds old.
  const runtimeModeLimits = useEnvironmentQuery(
    props.environmentId && !isPhoneLocal && props.cwd && displayedModel
      ? serverEnvironment.providerRuntimeModeLimits({
          environmentId: props.environmentId,
          input: { instanceId: displayedModel.selection.instanceId, cwd: props.cwd },
        })
      : null,
  ).data?.limits;
  const runtimeModeChoices = withProviderRuntimeModeLimits(
    withManagedRuntimeModeLimits(
      runtimeModeChoicesForSupportedModes(displayedModel?.supportedRuntimeModes),
      [config?.managedPolicy],
      messages,
    ),
    runtimeModeLimits,
    messages,
  );
  const compatibleRuntimeMode = compatibleRuntimeModeForChoices(
    props.runtimeMode,
    runtimeModeChoices,
  );

  const hasLegacyModels = props.providerGroups.some((group) =>
    group.models.some((model) => model.isLegacy),
  );
  const commitPendingModel = () => {
    if (pendingModel) {
      if (!canCommitPendingModel(pendingModel, props.providerGroups)) {
        Dialog.alert(
          gt("Model unavailable"),
          gt("Set up this provider on web or desktop, or select another model."),
        );
        return false;
      }
      void Haptics.selectionAsync();
      props.onSelectModel(pendingModel);
      if (pendingPrompt !== null && pendingPrompt !== props.prompt) {
        props.onPromptChange(pendingPrompt);
      }
    }
    return true;
  };

  const rememberPickOptions = (
    option: ModelOption,
    options: ReadonlyArray<ProviderOptionSelection>,
  ) => {
    if (!props.restoreSelection) return;
    rememberModelOptions(
      option.selection.instanceId,
      option.selection.model,
      options,
      option.providerDriver,
    );
  };

  const applyOptionChange = (id: string, value: string | boolean) => {
    const descriptor = displayedDescriptors.find((entry) => entry.id === id);
    const change =
      descriptor?.type === "select" && typeof value === "string"
        ? getTraitSelectChange(
            { ...promptTraits, descriptors: displayedDescriptors },
            descriptor,
            displayedPrompt,
            value,
          )
        : null;
    if (descriptor?.type === "select") {
      if (!change) return;
      if (change.prompt !== displayedPrompt) {
        if (pendingModel) {
          setPendingPrompt(change.prompt);
        } else {
          props.onPromptChange(change.prompt);
        }
      }
    }
    const updated = change
      ? (change.modelOptions ?? [])
      : applyProviderOptionSelection(displayedDescriptors, { id, value });
    if (!updated) return;
    const next =
      keepExplicitTraitOptions(displayedDescriptors, activeSelection?.options, updated, id) ?? [];
    if (pendingModel) {
      rememberPickOptions(pendingModel, next);
      setPendingModel({
        ...pendingModel,
        selection: { ...pendingModel.selection, options: next },
      });
    } else {
      props.onUpdateOptionSelections(next);
    }
  };

  const toggleProvider = (providerKey: string) => {
    setProviderExpansionOverrides((current) => {
      const next = new Set(current);
      if (!next.delete(providerKey)) {
        next.add(providerKey);
      }
      return next;
    });
  };

  const pressModel = (option: ModelOption) => {
    void Haptics.selectionAsync();
    if (isApplied(option) || option.key !== pendingModel?.key) {
      setPendingPrompt(null);
    }
    setPendingModel((current) =>
      pendingModelAfterPress({
        current,
        pressed: option,
        pressedIsApplied: isApplied(option),
        restoreSelection: props.restoreSelection,
      }),
    );
  };

  const selectionForModel = (option: ModelOption) =>
    isDisplayed(option)
      ? (activeSelection ?? option.selection)
      : (props.restoreSelection?.(option.selection) ?? option.selection);
  const effortForModel = (option: ModelOption) => {
    if (manageHidden || option.isUnavailable || option.isHidden) return null;
    const selection = selectionForModel(option);
    return modelEffortMenu({
      selection,
      descriptors: resolveProviderOptionDescriptors({
        capabilities: option.capabilities,
        selections: selection.options,
      }),
      reportedSelection: isApplied(option) ? props.reportedModelSelection : null,
      prompt: isDisplayed(option) ? displayedPrompt : props.prompt,
    });
  };

  const selectModelImmediately = (option: ModelOption, change?: ModelEffortChange): boolean => {
    if (manageHidden) {
      pressModel(option);
      return false;
    }
    if (!canCommitPendingModel(option, props.providerGroups)) {
      Dialog.alert(
        gt("Model unavailable"),
        gt("Set up this provider on web or desktop, or select another model."),
      );
      return false;
    }
    void Haptics.selectionAsync();
    if (change) {
      const options = change.modelOptions ?? [];
      if (isApplied(option)) {
        props.onUpdateOptionSelections(options);
      } else {
        rememberPickOptions(option, options);
        props.onSelectModel({ ...option, selection: { ...option.selection, options } });
      }
      if (change.prompt !== props.prompt) props.onPromptChange(change.prompt);
    } else if (!isApplied(option)) {
      props.onSelectModel({ ...option, selection: selectionForModel(option) });
      if (isDisplayed(option) && displayedPrompt !== props.prompt)
        props.onPromptChange(displayedPrompt);
    }
    setPendingModel(null);
    setPendingPrompt(null);
    return true;
  };

  const toggleCodexPoolAccountsExpanded = () => {
    void Haptics.selectionAsync();
    setCodexPoolAccountsExpanded((expanded) => !expanded);
  };

  const selectCodexPoolAccount = (instanceId: ProviderInstanceId) => {
    setPreferredCodexInstanceId(instanceId);
    const instanceGroup = rawProviderGroups.find(
      (group) => group.models[0]?.selection.instanceId === instanceId,
    );
    if (!instanceGroup) return;
    const usableModels = instanceGroup.models.filter(
      (model) => !model.isUnavailable && !model.isHidden,
    );
    const candidates = usableModels.length > 0 ? usableModels : instanceGroup.models;
    const activeSlug = displayedModel?.catalogSlug ?? activeSelection?.model;
    const targetOption =
      (activeSlug
        ? candidates.find((model) => (model.catalogSlug ?? model.selection.model) === activeSlug)
        : undefined) ??
      candidates.find((model) => model.isDefault) ??
      candidates[0];
    if (targetOption) {
      if (manageHidden) {
        pressModel(targetOption);
      } else if (canCommitPendingModel(targetOption, props.providerGroups)) {
        void Haptics.selectionAsync();
        const restoredOption = props.restoreSelection
          ? { ...targetOption, selection: props.restoreSelection(targetOption.selection) }
          : targetOption;
        props.onSelectModel(restoredOption);
      }
    }
  };

  const defaultModel =
    props.defaultModel === undefined && settings
      ? resolveProjectSettings(settings, props.projectId).settings.defaultModelSelection
      : props.defaultModel;
  const catalogModels = providerGroups
    .flatMap((group) => group.models)
    .filter((option) => !option.isUnavailable && !option.isHidden);
  const effectiveDefaultModel = defaultModel
    ? catalogModels.find(
        (option) =>
          option.selection.instanceId === defaultModel.instanceId &&
          (option.selection.model === defaultModel.model ||
            option.catalogSlug === defaultModel.model),
      )
    : (catalogModels.find((option) => option.isDefault) ?? catalogModels[0]);
  const environmentId = props.environmentId;
  const scannedInstanceId = props.providerInstanceId ?? activeSelection?.instanceId;
  const workspaceScan =
    props.cwd && scannedInstanceId ? { instanceId: scannedInstanceId, cwd: props.cwd } : null;

  const value = {
    environmentId,
    providerInstanceId: props.providerInstanceId,
    providerGroups,
    agentGroups: modelPickerProviderGroups(
      config,
      providerGroups,
      props.projectId,
      collapsedCodex.pooledCodexInstanceIds,
    ),
    effectiveDefaultModelKey: effectiveDefaultModel?.key ?? null,
    codexPoolSummary,
    quotaOverview,
    codexPoolAccountsExpanded,
    toggleCodexPoolAccountsExpanded,
    preferredCodexInstanceId,
    selectCodexPoolAccount,
    manageHidden,
    setManageHidden,
    toggleHidden,
    pendingHiddenKeys,
    runtimeMode: compatibleRuntimeMode,
    runtimeModeChoices,
    onUpdateRuntimeMode: props.onUpdateRuntimeMode,
    displayedDescriptors,
    promptTraits,
    displayedModel,
    displayedModelSelection: pendingModel?.selection ?? props.selectedModel,
    reportedModelSelection: pendingModel ? null : (props.reportedModelSelection ?? null),
    favoriteKeys,
    favoritesLoaded,
    providerExpansionOverrides,
    hasLegacyModels,
    pendingModel,
    showLegacy: showLegacyToggle,
    applyOptionChange,
    commitPendingModel,
    effortForModel,
    selectModelImmediately,
    isApplied,
    isDisplayed,
    pressModel,
    setShowLegacy: setShowLegacyToggle,
    toggleProvider,
    toggleFavorite,
    cwd: props.cwd,
    workspaceScan,
  } satisfies ThreadSettingsSessionValue;

  return (
    <ThreadSettingsSessionContext.Provider value={value}>
      {props.children}
    </ThreadSettingsSessionContext.Provider>
  );
}

/** A project's own provider config can add models only its workspace scan lists. */
function ProviderWorkspaceSnapshotScan(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
}) {
  useAtomMount(providerWorkspaceSnapshotRefresh(props));
  return null;
}

function useThreadSettingsSession() {
  const value = use(ThreadSettingsSessionContext);
  if (!value) {
    throw new Error("useThreadSettingsSession must be used inside ThreadSettingsSessionProvider.");
  }
  return value;
}

const CODEX_POOL_TONE_DOT_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/40",
};

type ThreadSettingsProviderCatalog = {
  readonly key: string;
  readonly driver: string | undefined;
  readonly iconUrl: string | undefined;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly modelCount: number;
  readonly models: ReadonlyArray<ModelOption>;
};

type ThreadSettingsCatalogItem =
  | {
      readonly kind: "quickControls";
      readonly key: "quick-controls";
    }
  | { readonly kind: "agent"; readonly key: string; readonly agent: ThreadModelAgent }
  | { readonly kind: "heading"; readonly key: "quick-models" | "providers"; readonly label: string }
  | {
      readonly kind: "provider";
      readonly key: string;
      readonly provider: ThreadSettingsProviderCatalog;
    }
  | {
      readonly kind: "subProvider";
      readonly key: string;
      readonly expansionKey: string;
      readonly label: string;
      readonly detail: string | undefined;
      readonly collapsed: boolean;
      readonly modelCount: number;
    }
  | {
      readonly kind: "model";
      readonly key: string;
      readonly option: ModelOption;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | {
      readonly kind: "codexPoolAccounts";
      readonly key: "codex-pool-accounts";
    }
  | {
      readonly kind: "notice";
      readonly key: string;
      readonly text: string;
    }
  | {
      readonly kind: "empty";
      readonly key: "empty";
    }
  | {
      readonly kind: "options";
      readonly key: "options";
    };

function ThreadSettingsCodexPoolAccountRow(props: {
  readonly account: CodexPoolAccountStatus;
  readonly selected: boolean;
  readonly isLast: boolean;
  readonly onPress: () => void;
}) {
  const tPool = useCodexQuotaPoolText();
  const { account } = props;
  const unusable = !account.usable;
  const dotTone = unusable ? "unavailable" : quotaRemainingTone(account.bottleneckRemainingPercent);
  const statusLabel = account.authIssue
    ? tPool(account.authIssue)
    : account.blocked
      ? tPool(account.blocked)
      : !account.available
        ? tPool("Unavailable")
        : account.exhausted
          ? tPool("Exhausted")
          : account.usingCredits
            ? tPool("Using workspace credits")
            : !account.inPool && !account.active
              ? tPool("Outside pool")
              : null;
  const quotaParts: string[] = [];
  if (account.sessionWindow) {
    quotaParts.push(tPool("5h {percent}%", { percent: account.sessionWindow.remainingPercent }));
  }
  if (account.weeklyWindow) {
    quotaParts.push(tPool("Wk {percent}%", { percent: account.weeklyWindow.remainingPercent }));
  }
  if (account.soonestResetMs !== null && quotaParts.length > 0) {
    quotaParts.push(
      tPool("Resets in {duration}", {
        duration: formatCodexResetDuration(account.soonestResetMs, tPool),
      }),
    );
  }
  const canPick = account.available && !account.authIssue && !account.blocked;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[account.identity.name, statusLabel, quotaParts.join(" · ")]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={{ selected: props.selected, disabled: !canPick }}
      disabled={!canPick}
      onPress={props.onPress}
      className={cn(
        "min-h-[44px] flex-row items-center gap-2.5 px-3.5 py-2.5 active:bg-subtle",
        !props.isLast && "border-b border-border-subtle",
        !canPick && "opacity-55",
      )}
    >
      <View className={cn("size-2 shrink-0 rounded-full", CODEX_POOL_TONE_DOT_CLASS[dotTone])} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <Text numberOfLines={1} className="min-w-0 shrink text-sm font-t3-medium text-foreground">
            {account.identity.name}
          </Text>
          {account.identity.plan ? (
            <View className="rounded-md bg-subtle px-1.5 py-0.5">
              <Text className="text-3xs font-t3-medium text-foreground-muted">
                {formatProviderPlanName(account.identity.plan)}
              </Text>
            </View>
          ) : null}
          {props.selected ? (
            <View className="rounded-md bg-subtle-strong px-1.5 py-0.5">
              <Text className="text-3xs font-t3-semibold text-foreground">{tPool("Active")}</Text>
            </View>
          ) : null}
          {statusLabel ? (
            <Text
              numberOfLines={1}
              className={cn(
                "text-2xs font-t3-medium",
                account.authIssue || account.blocked || account.exhausted
                  ? "text-danger-foreground"
                  : "text-foreground-muted",
              )}
            >
              {statusLabel}
            </Text>
          ) : null}
        </View>
        {canPick ? (
          <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
            {quotaParts.length > 0
              ? quotaParts.join(" · ")
              : account.needsRefresh
                ? tPool("Refresh due")
                : tPool("No quota data")}
          </Text>
        ) : null}
      </View>
      {props.selected ? (
        <SymbolView
          name="checkmark"
          size={14}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </Pressable>
  );
}

function ThreadSettingsCodexPoolInspector() {
  const session = useThreadSettingsSession();
  const tPool = useCodexQuotaPoolText();
  const summary = session.codexPoolSummary;
  if (!summary || !summary.isPooled) return null;

  const selectedInstanceId =
    session.displayedModelSelection?.instanceId ?? session.preferredCodexInstanceId;

  return (
    <View className="mx-4 mt-2 overflow-hidden rounded-2xl bg-grouped-card">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: session.codexPoolAccountsExpanded }}
        accessibilityLabel={
          session.codexPoolAccountsExpanded
            ? tPool("Hide accounts")
            : tPool("Inspect accounts ({count})", { count: summary.totalCount })
        }
        onPress={session.toggleCodexPoolAccountsExpanded}
        className="min-h-[44px] flex-row items-center gap-2 px-3.5 py-2.5 active:bg-subtle"
      >
        <SymbolView
          name="arrow.left.arrow.right"
          size={13}
          tintColorClassName="accent-primary"
          type="monochrome"
        />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-xs font-t3-medium text-foreground">
          {session.codexPoolAccountsExpanded
            ? tPool("Hide accounts")
            : tPool("Inspect accounts ({count})", { count: summary.totalCount })}
        </Text>
        <Text className="text-2xs tabular-nums text-foreground-muted">
          {tPool("{usable}/{total} ready", {
            usable: summary.usableCount,
            total: summary.totalCount,
          })}
        </Text>
        <SymbolView
          name={session.codexPoolAccountsExpanded ? "chevron.up" : "chevron.down"}
          size={11}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </Pressable>
      {session.codexPoolAccountsExpanded ? (
        <View className="border-t border-border-subtle">
          <Text className="px-3.5 pb-1 pt-2 text-2xs text-foreground-muted">
            {tPool("Tap an available account to use it directly")}
          </Text>
          {summary.accounts.map((account, index) => (
            <ThreadSettingsCodexPoolAccountRow
              key={account.instanceId}
              account={account}
              selected={account.instanceId === selectedInstanceId}
              isLast={index === summary.accounts.length - 1}
              onPress={() => session.selectCodexPoolAccount(account.instanceId)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ThreadSettingsQuickControlsCard(props: {
  readonly onOpenSubmenu: (submenu: ThreadSettingsSubmenuPage) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tPool = useCodexQuotaPoolText();
  const registry = use(RegistryContext);
  const session = useThreadSettingsSession();
  const refreshingQuota = useAtomValue(limitsRefreshingAnyAtom(session.environmentId ?? ""));
  const [localRefreshingQuota, setLocalRefreshingQuota] = useState(false);
  const isRefreshingQuota = refreshingQuota || localRefreshingQuota;
  const activeCard = session.quotaOverview.activeCard;
  const activeDotTone = activeCard?.tone ?? "unavailable";
  const currentModelLabel =
    session.displayedModel?.label ?? session.displayedModelSelection?.model ?? null;
  const currentDriver = session.displayedModel?.providerDriver;
  const currentIconUrl = session.displayedModel?.providerIconUrl;
  const selectDescriptors = session.displayedDescriptors.filter(
    (descriptor) => descriptor.type === "select",
  );
  const booleanDescriptors = session.displayedDescriptors.filter(
    (descriptor) => descriptor.type === "boolean",
  );
  const inlineRuntimeChoices = session.runtimeModeChoices.length <= 4;

  const handleRefreshQuota = () => {
    const environmentId = session.environmentId;
    if (!environmentId || isRefreshingQuota) return;
    void Haptics.selectionAsync();
    setLocalRefreshingQuota(true);
    void refreshEnvironmentLimits(registry, environmentId, { automatic: false }).then((ok) => {
      setLocalRefreshingQuota(false);
      void Haptics.notificationAsync(
        ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      );
    });
  };

  return (
    <View className="mx-4 mb-2 mt-1 gap-3 rounded-2xl bg-grouped-card px-3.5 py-3">
      {currentModelLabel ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-2">
          <View className="min-w-[140px] flex-1 flex-row items-center gap-2">
            <ProviderIcon iconUrl={currentIconUrl} provider={currentDriver} size={15} />
            <Text
              numberOfLines={1}
              className="min-w-0 shrink text-sm font-t3-semibold text-foreground"
            >
              {currentModelLabel}
            </Text>
          </View>
          <View className="shrink-0 flex-row items-center gap-1.5">
            {activeCard && activeCard.headlinePercent !== null ? (
              <View className="min-h-[28px] shrink-0 flex-row items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1">
                <View
                  className={cn("size-1.5 rounded-full", CODEX_POOL_TONE_DOT_CLASS[activeDotTone])}
                />
                <Text
                  numberOfLines={1}
                  className="text-2xs font-t3-semibold tabular-nums text-foreground"
                >
                  {activeCard.headlinePercent}%
                </Text>
              </View>
            ) : null}
            {session.environmentId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tPool("Refresh limits")}
                disabled={isRefreshingQuota}
                onPress={handleRefreshQuota}
                hitSlop={6}
                className={cn(
                  "min-h-[36px] shrink-0 flex-row items-center gap-1.5 rounded-full bg-subtle px-3 py-1.5 active:opacity-70",
                  isRefreshingQuota && "opacity-60",
                )}
              >
                {isRefreshingQuota ? (
                  <AppActivityIndicator size="small" colorClassName="accent-primary" />
                ) : (
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                )}
                <Text numberOfLines={1} className="text-2xs font-t3-medium text-foreground-muted">
                  {isRefreshingQuota ? tPool("Refreshing…") : tPool("Refresh limits")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {selectDescriptors.map((descriptor) => {
        const isReasoning = isReasoningEffortDescriptor(descriptor);
        const descriptorTitle = isReasoning
          ? localizeReasoningDescriptorLabel(descriptor.label, m)
          : descriptor.label;
        const choices = selectableChoices(descriptor);
        const currentValue =
          session.promptTraits.ultrathinkPromptControlled &&
          descriptor.id === session.promptTraits.primarySelectDescriptor?.id
            ? "ultrathink"
            : getProviderOptionCurrentValue(
                descriptor,
                session.displayedModelSelection,
                session.reportedModelSelection,
              );
        if (choices.length > 6) {
          const currentLabel =
            session.promptTraits.ultrathinkPromptControlled &&
            descriptor.id === session.promptTraits.primarySelectDescriptor?.id
              ? "Ultrathink"
              : getProviderOptionCurrentLabel(
                  descriptor,
                  session.displayedModelSelection,
                  session.reportedModelSelection,
                );
          return (
            <View
              key={descriptor.id}
              className="-mx-3.5 overflow-hidden border-t border-border-subtle"
            >
              <DisclosureRow
                isLast
                label={descriptorTitle}
                value={
                  isReasoning
                    ? (localizeReasoningEffortLabel(currentLabel, m) ?? currentLabel)
                    : currentLabel
                }
                onPress={() => props.onOpenSubmenu({ kind: "descriptor", id: descriptor.id })}
              />
            </View>
          );
        }
        if (isReasoning && choices.length >= 2) {
          const localizedChoices = choices.map((choice) => ({
            id: choice.id,
            label: localizeReasoningEffortLabel(choice.label, m) ?? choice.label,
            isDefault: choice.isDefault,
          }));
          return (
            <PrismEffortBar
              key={descriptor.id}
              title={descriptorTitle}
              choices={localizedChoices}
              currentValue={typeof currentValue === "string" ? currentValue : undefined}
              onSelect={(choiceId) => {
                if (
                  session.promptTraits.ultrathinkInBodyText &&
                  descriptor.id === session.promptTraits.primarySelectDescriptor?.id
                ) {
                  Dialog.alert(
                    gt("Reasoning controlled by prompt"),
                    gt(
                      'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
                    ),
                  );
                  return;
                }
                session.applyOptionChange(descriptor.id, choiceId);
              }}
            />
          );
        }
        return (
          <View key={descriptor.id} className="gap-1.5">
            <Text className="text-2xs font-t3-medium text-foreground-muted">{descriptorTitle}</Text>
            <View className="flex-row flex-wrap gap-1.5">
              {choices.map((choice) => {
                const selected = choice.id === currentValue;
                const choiceLabel = isReasoning
                  ? (localizeReasoningEffortLabel(choice.label, m) ?? choice.label)
                  : choice.label;
                return (
                  <Pressable
                    key={choice.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (
                        session.promptTraits.ultrathinkInBodyText &&
                        descriptor.id === session.promptTraits.primarySelectDescriptor?.id
                      ) {
                        Dialog.alert(
                          gt("Reasoning controlled by prompt"),
                          gt(
                            'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
                          ),
                        );
                        return;
                      }
                      session.applyOptionChange(descriptor.id, choice.id);
                    }}
                    className={cn(
                      "min-h-[36px] items-center justify-center rounded-full px-3.5 py-1.5 active:opacity-75",
                      selected ? "bg-primary" : "bg-subtle",
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cn(
                        "text-xs font-t3-medium",
                        selected ? "text-primary-foreground" : "text-foreground",
                      )}
                    >
                      {choiceLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}

      {booleanDescriptors.map((descriptor) => (
        <View
          key={descriptor.id}
          className="flex-row items-center justify-between border-t border-border-subtle pt-2"
        >
          <Text className="text-xs font-t3-medium text-foreground">{descriptor.label}</Text>
          <ThemedSwitch
            accessibilityLabel={descriptor.label}
            value={descriptor.currentValue ?? false}
            onValueChange={(value) => session.applyOptionChange(descriptor.id, value)}
          />
        </View>
      ))}

      {inlineRuntimeChoices ? (
        <View className="gap-1.5 border-t border-border-subtle pt-2.5">
          <Text className="text-2xs font-t3-medium text-foreground-muted">
            {gt("Runtime", { $context: "agent permission mode setting" })}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {session.runtimeModeChoices.map((choice) => {
              const selected = choice.mode === session.runtimeMode;
              const disabled = choice.disabledReason !== undefined;
              return (
                <Pressable
                  key={choice.mode}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    session.onUpdateRuntimeMode(choice.mode);
                  }}
                  className={cn(
                    "min-h-[36px] items-center justify-center rounded-full px-3.5 py-1.5 active:opacity-75",
                    selected ? "bg-primary" : "bg-subtle",
                    disabled && "opacity-40",
                  )}
                >
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "text-xs font-t3-medium",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                  >
                    {m(choice.label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : (
        <View className="-mx-3.5 overflow-hidden border-t border-border-subtle">
          <DisclosureRow
            isLast
            label={gt("Runtime", { $context: "agent permission mode setting" })}
            value={(() => {
              const label = session.runtimeModeChoices.find(
                (choice) => choice.mode === session.runtimeMode,
              )?.label;
              return label === undefined ? undefined : m(label);
            })()}
            onPress={() => props.onOpenSubmenu({ kind: "runtime" })}
          />
        </View>
      )}
    </View>
  );
}

function ThreadSettingsAgentRow(props: {
  readonly agent: ThreadModelAgent;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { agent } = props;
  const { quotaOverview } = useThreadSettingsSession();
  const remaining = quotaOverview.byProviderKey.get(agent.group.providerKey)?.headlinePercent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: agent.selected, disabled: agent.disabled }}
      accessibilityHint={agent.reason}
      disabled={agent.disabled}
      onPress={props.onPress}
      className={cn(
        "mx-4 my-0.5 min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-75",
        agent.selected ? "bg-primary/10" : "bg-grouped-card",
        agent.disabled && "opacity-55",
      )}
    >
      <ProviderIcon
        provider={
          agent.model?.providerDriver ??
          agent.group.providerSnapshot?.driver ??
          agent.group.providerKey
        }
        iconUrl={agent.model?.providerIconUrl ?? agent.group.providerSnapshot?.iconUrl}
        size={20}
      />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
          {agent.label}
        </Text>
        {agent.disabled ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {agent.reason ?? gt("Model unavailable")}
          </Text>
        ) : null}
      </View>
      {!agent.disabled && remaining != null ? (
        <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
          {gt("{remaining}% left", { remaining })}
        </Text>
      ) : null}
      {!agent.disabled ? (
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon" />
      ) : null}
    </Pressable>
  );
}

function ThreadSettingsModelListRow(props: {
  readonly showProvider: boolean;
  readonly option: ModelOption;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onSelectedAndClose: () => void;
}) {
  const session = useThreadSettingsSession();
  const isPhoneLocal = isPhoneLocalEnvironmentId(session.environmentId);
  const effort = session.effortForModel(props.option);
  const select = (change?: ModelEffortChange) => {
    if (session.selectModelImmediately(props.option, change)) props.onSelectedAndClose();
  };

  return (
    <ModelRow
      isFirst={props.isFirst}
      isLast={props.isLast}
      onPress={() => select()}
      effortMenu={
        effort ? (
          <ModelEffortMenu
            key={props.option.key}
            menu={effort}
            modelLabel={props.option.label}
            refreshTarget={
              session.environmentId && !isPhoneLocal
                ? {
                    environmentId: session.environmentId,
                    instanceId: props.option.selection.instanceId,
                  }
                : undefined
            }
            onChange={select}
          />
        ) : null
      }
      isFavorite={session.favoriteKeys.has(props.option.key)}
      favoritesLoaded={session.favoritesLoaded}
      onToggleFavorite={isPhoneLocal ? undefined : () => session.toggleFavorite(props.option)}
      onToggleHidden={
        !isPhoneLocal && session.manageHidden && props.option.canHide
          ? () => session.toggleHidden(props.option)
          : undefined
      }
      hiddenUpdatePending={session.pendingHiddenKeys.has(props.option.key)}
      option={
        props.showProvider
          ? {
              ...props.option,
              subtitle: [
                props.option.providerKey === CODEX_QUOTA_POOL_GROUP_KEY
                  ? "Codex"
                  : props.option.providerLabel,
                props.option.subtitle,
              ]
                .filter(Boolean)
                .join(" · "),
            }
          : props.option
      }
      showDefaultBadge={props.option.key === session.effectiveDefaultModelKey}
      selected={session.isDisplayed(props.option)}
    />
  );
}

function ThreadSettingsProviderListHeader(props: {
  readonly provider: ThreadSettingsProviderCatalog;
}) {
  const session = useThreadSettingsSession();
  const onToggle = () => session.toggleProvider(props.provider.key);

  return (
    <ProviderHeader
      collapsible={props.provider.collapsible}
      collapsed={props.provider.collapsed}
      detail={props.provider.detail}
      driver={props.provider.driver}
      iconUrl={props.provider.iconUrl}
      label={props.provider.label}
      modelCount={props.provider.modelCount}
      onToggle={onToggle}
    />
  );
}

function ThreadSettingsSubProviderListHeader(props: {
  readonly item: Extract<ThreadSettingsCatalogItem, { kind: "subProvider" }>;
}) {
  const session = useThreadSettingsSession();
  const onToggle = () => session.toggleProvider(props.item.expansionKey);

  return (
    <ProviderHeader
      nested
      collapsible={props.item.detail === undefined}
      collapsed={props.item.collapsed}
      detail={props.item.detail}
      driver={undefined}
      iconUrl={undefined}
      label={props.item.label}
      modelCount={props.item.modelCount}
      onToggle={onToggle}
    />
  );
}

const modelItems = (models: ReadonlyArray<ModelOption>) =>
  models.map((option, index) => ({
    kind: "model" as const,
    key: `model:${option.key}`,
    option,
    isFirst: index === 0,
    isLast: index === models.length - 1,
  }));

/**
 * A provider whose models run on several backends, such as fx, lists each
 * backend under its own collapsible heading; the thread's backend opens.
 * Search and Favorites stay flat.
 */
function subProviderCatalogItems(
  session: ThreadSettingsCatalogSession,
  group: ProviderGroup,
  models: ReadonlyArray<ModelOption>,
): ReadonlyArray<ThreadSettingsCatalogItem> | null {
  if (
    !group.subProviders?.length ||
    session.searchQuery.trim().length > 0 ||
    session.favoritesOnly
  ) {
    return null;
  }
  const { ungrouped, groups } = groupModelsBySubProvider(
    models,
    group.subProviders,
    (option) => option.subtitle,
  );
  return [
    ...modelItems(ungrouped),
    ...groups.flatMap(({ subProvider, models: backendModels }) => {
      const expansionKey = `${group.providerKey}:sub-provider:${subProvider.name}`;
      const collapsed =
        subProvider.unavailableReason !== undefined ||
        providerSectionIsCollapsed({
          defaultExpanded: backendModels.some(session.isApplied),
          hasExpansionOverride: session.providerExpansionOverrides.has(expansionKey),
          isNarrowed: false,
        });
      return [
        {
          kind: "subProvider" as const,
          key: `sub-provider:${expansionKey}`,
          expansionKey,
          label: subProvider.name,
          detail: subProvider.unavailableReason,
          collapsed,
          modelCount: backendModels.length,
        },
        // The heading names the backend, so rows drop it.
        ...(collapsed
          ? []
          : modelItems(backendModels.map((option) => ({ ...option, subtitle: "" })))),
      ];
    }),
  ];
}

type ThreadSettingsCatalogSession = ThreadSettingsSessionValue & {
  readonly favoritesOnly: boolean;
  readonly providerFilter: string | null;
  readonly searchQuery: string;
};

function buildThreadSettingsCatalogItems(
  session: ThreadSettingsCatalogSession,
  resolve: MessageResolver,
  locale: string,
  tPool: ReturnType<typeof useCodexQuotaPoolText>,
): ReadonlyArray<ThreadSettingsCatalogItem> {
  return session.providerGroups.flatMap((group) => {
    if (session.providerFilter !== null && group.providerKey !== session.providerFilter) {
      return [];
    }
    const driver = group.models[0]?.providerDriver ?? group.providerKey;
    const isCodexPoolGroup =
      group.providerKey === CODEX_QUOTA_POOL_GROUP_KEY && session.codexPoolSummary?.isPooled;
    const visibleModels = visibleCatalogModels({
      models: group.models,
      providerLabel: group.providerLabel,
      query: session.searchQuery,
      favoriteKeys: session.favoriteKeys,
      favoritesOnly: session.favoritesOnly,
      showLegacy: session.manageHidden || session.showLegacy,
      isDisplayed: session.isDisplayed,
    });
    const updateRequiredNotice =
      group.updateRequired && !session.favoritesOnly
        ? formatProviderUpdateRequiredNotice(
            group.updateRequired,
            session.searchQuery,
            resolve,
            locale,
          )
        : null;
    if (visibleModels.length === 0 && !updateRequiredNotice) {
      return [];
    }
    const containsAppliedSelection = group.models.some(session.isApplied);
    const isNarrowed =
      session.favoritesOnly ||
      session.providerFilter !== null ||
      session.searchQuery.trim().length > 0;
    const collapsible = !isNarrowed;
    const collapsed = providerSectionIsCollapsed({
      defaultExpanded:
        containsAppliedSelection ||
        (session.displayedModel === null && group === session.providerGroups[0]),
      hasExpansionOverride: session.providerExpansionOverrides.has(group.providerKey),
      isNarrowed,
    });
    const poolSummaryParts: string[] = [];
    if (isCodexPoolGroup && session.codexPoolSummary) {
      const summary = session.codexPoolSummary;
      if (summary.sessionRemainingPercent !== null) {
        poolSummaryParts.push(tPool("5h {percent}%", { percent: summary.sessionRemainingPercent }));
      }
      if (summary.weeklyRemainingPercent !== null) {
        poolSummaryParts.push(tPool("Wk {percent}%", { percent: summary.weeklyRemainingPercent }));
      }
      poolSummaryParts.push(
        tPool("{usable}/{total} ready", {
          usable: summary.usableCount,
          total: summary.totalCount,
        }),
      );
    }
    const providerQuotaCard = session.quotaOverview.byProviderKey.get(group.providerKey);
    const providerDetail =
      poolSummaryParts.length > 0
        ? poolSummaryParts.join("  ")
        : providerQuotaCard
          ? formatCompactProviderQuotaDetail(providerQuotaCard, tPool)
          : null;
    const provider: ThreadSettingsProviderCatalog = {
      key: group.providerKey,
      driver,
      iconUrl: group.models[0]?.providerIconUrl,
      label: group.providerLabel,
      ...(providerDetail ? { detail: providerDetail } : {}),
      collapsible,
      collapsed,
      modelCount: visibleModels.length,
      models: collapsed ? [] : visibleModels,
    };
    const showPoolInspector =
      isCodexPoolGroup &&
      !collapsed &&
      !session.favoritesOnly &&
      session.searchQuery.trim().length === 0;
    return [
      {
        kind: "provider" as const,
        key: `provider:${group.providerKey}`,
        provider,
      },
      ...((collapsed ? null : subProviderCatalogItems(session, group, provider.models)) ??
        modelItems(provider.models)),
      ...(showPoolInspector
        ? [
            {
              kind: "codexPoolAccounts" as const,
              key: "codex-pool-accounts" as const,
            },
          ]
        : []),
      ...(!collapsed && updateRequiredNotice
        ? [
            {
              kind: "notice" as const,
              key: `notice:${group.providerKey}`,
              text: updateRequiredNotice,
            },
          ]
        : []),
    ];
  });
}

function ThreadSettingsOptionsItem(props: { readonly bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const session = useThreadSettingsSession();
  const configs = useAtomValue(environmentServerConfigsAtom);
  if (isPhoneLocalEnvironmentId(session.environmentId)) {
    return <View style={{ paddingBottom: insets.bottom + props.bottomInset + 12 }} />;
  }
  const selectedProvider = session.environmentId
    ? (configs
        .get(session.environmentId)
        ?.providers.find((provider) => provider.instanceId === session.providerInstanceId) ?? null)
    : null;

  return (
    <View style={{ paddingBottom: insets.bottom + props.bottomInset + 12 }}>
      <ChatGptSharingStatus provider={selectedProvider} />
      <Text className="px-5 pb-2 pt-5 text-sm font-t3-medium text-foreground-muted">
        {gt("Catalog", { $context: "section heading for the model catalog" })}
      </Text>
      <View className="mx-4 overflow-hidden rounded-2xl bg-grouped-card">
        <SwitchRow
          label={gt("Manage hidden models")}
          value={session.manageHidden}
          onValueChange={session.setManageHidden}
          isLast
        />
      </View>
    </View>
  );
}

function ThreadSettingsMainContent(props: {
  readonly showControls: boolean;
  readonly bottomInset: number;
  readonly onOpenSubmenu: (submenu: ThreadSettingsSubmenuPage) => void;
  readonly onSelectedAndClose: () => void;
  readonly agent: ThreadModelAgent | undefined;
  readonly agents: ReadonlyArray<ThreadModelAgent>;
  readonly favoritesOnly: boolean;
  readonly searchQuery: string;
  readonly onOpenAgent: (agent: ThreadModelAgent) => void;
  readonly refreshOnMount: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const tPool = useCodexQuotaPoolText();
  const sharedSession = useThreadSettingsSession();
  const focused = useIsFocused();
  const agentInstanceId = props.agent?.model?.selection.instanceId;
  const workspaceScan =
    sharedSession.cwd && agentInstanceId
      ? { cwd: sharedSession.cwd, instanceId: agentInstanceId }
      : sharedSession.workspaceScan;
  const agentGroup = !sharedSession.manageHidden ? props.agent?.group : undefined;
  const session = {
    ...sharedSession,
    providerGroups: agentGroup ? [agentGroup] : sharedSession.providerGroups,
    providerFilter: agentGroup?.providerKey ?? null,
    favoritesOnly: !sharedSession.manageHidden && props.favoritesOnly,
    searchQuery: props.searchQuery,
    workspaceScan,
  };
  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshProviderCatalog = createProviderCatalogRefreshRunner(refreshProvidersCommand);
  const registry = use(RegistryContext);
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = session.environmentId;
    if (!environmentId) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models when the model list opens
  useEffect(() => {
    if (props.refreshOnMount) refreshModelCatalog();
  }, [props.refreshOnMount]);
  const [isRefreshingProviders, setIsRefreshingProviders] = useState(false);
  const refreshProviders = () => {
    if (!session.environmentId || isRefreshingProviders) return;
    setIsRefreshingProviders(true);
    const environmentId = session.environmentId;
    const workspaceScan = session.workspaceScan;
    void refreshProviderCatalog(environmentId)
      .then(async (result) => {
        // A project's own models are read per folder, so the machine refresh alone keeps them stale.
        // A failed folder read keeps its previous models and retries, so only the machine result alerts.
        if (result._tag === "Success" && workspaceScan) {
          await refreshProvidersCommand({
            environmentId,
            input: { ...workspaceScan, fresh: true },
          });
        }
        return result;
      })
      .then((result) => {
        setIsRefreshingProviders(false);
        const error = providerCatalogRefreshError(result);
        if (error) Dialog.alert(gt("Could not refresh models"), error);
      });
  };
  const [listLoaded, setListLoaded] = useState(false);
  // Android can drop the first frame of a reduced-motion fade, leaving rows invisible.
  const reducedMotion = useReducedMotion();
  const reduceMotionEnabled = useReduceMotionEnabled();
  const animationsReady = listLoaded && !reducedMotion && !reduceMotionEnabled;
  const hasActiveCatalogFilter =
    session.favoritesOnly ||
    session.providerFilter !== null ||
    session.searchQuery.trim().length > 0;
  const showAgents = !hasActiveCatalogFilter && !session.manageHidden;
  const showQuickControls = props.showControls && !session.manageHidden;
  const listItems: ThreadSettingsCatalogItem[] = [];
  if (showAgents) {
    const picks = quickModelOptions(props.agents, session.favoriteKeys);
    if (picks.length) {
      listItems.push(
        { kind: "heading", key: "quick-models", label: gt("Frequent models") },
        ...modelItems(picks),
      );
    }
    if (props.agents.length) {
      listItems.push({ kind: "heading", key: "providers", label: gt("All providers") });
      for (const agent of props.agents) listItems.push({ kind: "agent", key: agent.key, agent });
    }
  } else {
    listItems.push(...buildThreadSettingsCatalogItems(session, m, locale, tPool));
  }
  if (!listItems.length) listItems.push({ kind: "empty", key: "empty" });
  if (showQuickControls) listItems.unshift({ kind: "quickControls", key: "quick-controls" });
  listItems.push({ kind: "options", key: "options" });
  const renderCatalogItem = (itemProps: LegendListRenderItemProps<ThreadSettingsCatalogItem>) => {
    const item = itemProps.item;
    let content: ReactNode;

    if (item.kind === "quickControls") {
      content = <ThreadSettingsQuickControlsCard onOpenSubmenu={props.onOpenSubmenu} />;
    } else if (item.kind === "agent") {
      content = (
        <ThreadSettingsAgentRow agent={item.agent} onPress={() => props.onOpenAgent(item.agent)} />
      );
    } else if (item.kind === "heading") {
      const remaining = session.quotaOverview.activeCard?.headlinePercent;
      content = (
        <View className="flex-row items-center justify-between gap-2 px-5 pb-2 pt-3">
          <Text
            accessibilityRole="header"
            className="shrink text-xs font-t3-medium text-foreground-muted"
          >
            {item.label}
          </Text>
          {item.key === "quick-models" && !showQuickControls && remaining != null ? (
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {gt("{remaining}% left", { remaining })}
            </Text>
          ) : null}
        </View>
      );
    } else if (item.kind === "provider") {
      content = <ThreadSettingsProviderListHeader provider={item.provider} />;
    } else if (item.kind === "subProvider") {
      content = <ThreadSettingsSubProviderListHeader item={item} />;
    } else if (item.kind === "model") {
      content = (
        <ThreadSettingsModelListRow
          showProvider={showAgents}
          isFirst={item.isFirst}
          isLast={item.isLast}
          option={item.option}
          onSelectedAndClose={props.onSelectedAndClose}
        />
      );
    } else if (item.kind === "codexPoolAccounts") {
      content = <ThreadSettingsCodexPoolInspector />;
    } else if (item.kind === "notice") {
      content = <Text className="mx-8 mt-2 text-xs text-foreground-muted">{item.text}</Text>;
    } else if (item.kind === "empty") {
      content = (
        <View className="items-center px-8 py-14">
          <Text className="text-center text-sm text-foreground-muted">
            {session.favoritesOnly &&
            session.providerFilter === null &&
            session.searchQuery.trim().length === 0
              ? gt("No favorite models")
              : hasActiveCatalogFilter
                ? gt("No matching models")
                : gt("No available models")}
          </Text>
        </View>
      );
    } else {
      content = <ThreadSettingsOptionsItem bottomInset={props.bottomInset} />;
    }

    return (
      <Animated.View
        key={item.key}
        entering={animationsReady ? THREAD_SETTINGS_CATALOG_ENTER_TRANSITION : undefined}
        exiting={animationsReady ? THREAD_SETTINGS_CATALOG_EXIT_TRANSITION : undefined}
      >
        {content}
      </Animated.View>
    );
  };

  const list = (
    // oxlint-disable-next-line t3code/require-registered-list-scroll -- Sheet content owns its header.
    <AnimatedLegendList
      key={showQuickControls ? "controls" : "models"}
      alwaysBounceVertical
      automaticallyAdjustsScrollIndicatorInsets
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{ paddingTop: 4 }}
      contentInsetAdjustmentBehavior="automatic"
      data={listItems}
      estimatedItemSize={ROW_MIN_HEIGHT.item}
      extraData={animationsReady}
      getItemType={(item) => item.kind}
      itemLayoutAnimation={THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION}
      keyExtractor={(item) => item.key}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION}
      recycleItems
      refreshControl={
        session.environmentId ? (
          <RefreshControl refreshing={isRefreshingProviders} onRefresh={refreshProviders} />
        ) : undefined
      }
      onLoad={() => setListLoaded(true)}
      renderItem={renderCatalogItem}
      showsVerticalScrollIndicator={false}
    />
  );
  return (
    <>
      {focused && session.environmentId && workspaceScan ? (
        <ProviderWorkspaceSnapshotScan
          key={workspaceScan.instanceId}
          environmentId={session.environmentId}
          instanceId={workspaceScan.instanceId}
          cwd={workspaceScan.cwd}
        />
      ) : null}
      {list}
    </>
  );
}

function ThreadSettingsChoiceContent(props: {
  readonly submenu: ThreadSettingsSubmenuPage;
  readonly onSelected: () => void;
}) {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const session = useThreadSettingsSession();
  const descriptorId = props.submenu.kind === "descriptor" ? props.submenu.id : null;

  const activeDescriptor =
    descriptorId !== null
      ? session.displayedDescriptors.find(
          (descriptor) => descriptor.type === "select" && descriptor.id === descriptorId,
        )
      : undefined;

  const submenuContent =
    props.submenu.kind === "runtime"
      ? {
          rows: session.runtimeModeChoices.map((choice) => ({
            id: choice.mode,
            label: m(choice.label),
            description: choice.disabledReason ?? m(choice.description),
            disabled: choice.disabledReason !== undefined,
            selected: choice.mode === session.runtimeMode,
            onPress: () => {
              void Haptics.selectionAsync();
              session.onUpdateRuntimeMode(choice.mode);
              props.onSelected();
            },
          })),
        }
      : activeDescriptor?.type === "select"
        ? {
            rows: selectableChoices(activeDescriptor).map((choice) => ({
              id: choice.id,
              label: isReasoningEffortDescriptor(activeDescriptor)
                ? (localizeReasoningEffortLabel(choice.label, m) ?? choice.label)
                : choice.label,
              description: choice.description,
              disabled: false,
              selected:
                choice.id ===
                (session.promptTraits.ultrathinkPromptControlled &&
                activeDescriptor.id === session.promptTraits.primarySelectDescriptor?.id
                  ? "ultrathink"
                  : getProviderOptionCurrentValue(
                      activeDescriptor,
                      session.displayedModelSelection,
                      session.reportedModelSelection,
                    )),
              onPress: () => {
                void Haptics.selectionAsync();
                if (
                  session.promptTraits.ultrathinkInBodyText &&
                  activeDescriptor.id === session.promptTraits.primarySelectDescriptor?.id
                ) {
                  Dialog.alert(
                    gt("Reasoning controlled by prompt"),
                    gt(
                      'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
                    ),
                  );
                  return;
                }
                session.applyOptionChange(activeDescriptor.id, choice.id);
                props.onSelected();
              },
            })),
          }
        : null;

  if (!submenuContent) {
    return <View className="flex-1 bg-sheet" />;
  }

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingBottom: insets.bottom + 12,
        paddingHorizontal: 16,
        paddingTop: 16,
      }}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
    >
      <View className="overflow-hidden rounded-2xl bg-grouped-card">
        {submenuContent.rows.map((row, index) => (
          <ChoiceRow
            key={row.id}
            description={row.description}
            isLast={index === submenuContent.rows.length - 1}
            label={row.label}
            selected={row.selected}
            disabled={row.disabled}
            onPress={row.onPress}
          />
        ))}
      </View>
    </ScrollView>
  );
}

type ThreadSettingsPickerStackParams = {
  ThreadSettingsModels: undefined;
  ThreadSettingsAgent: { readonly agentKey: string | null; readonly title: string };
  ThreadSettingsChoice: ThreadSettingsSubmenuPage & { readonly title: string };
};

type ThreadSettingsPickerPresentation = {
  readonly initialTrait?: ExistingThreadSettingsRouteParams["initialTrait"];
  readonly showControls?: ExistingThreadSettingsRouteParams["showControls"];
  readonly onClose: () => void;
};

const ThreadSettingsPickerStack = createNativeStackNavigator<ThreadSettingsPickerStackParams>();
const ThreadSettingsPickerPresentationContext =
  createContext<ThreadSettingsPickerPresentation | null>(null);

function useThreadSettingsPickerPresentation() {
  const value = use(ThreadSettingsPickerPresentationContext);
  if (!value) {
    throw new Error(
      "useThreadSettingsPickerPresentation must be used inside ThreadSettingsPickerNavigator.",
    );
  }
  return value;
}

function ThreadSettingsModelsScreen() {
  const gt = useGT();
  const m = useMessages();
  const session = useThreadSettingsSession();
  const presentation = useThreadSettingsPickerPresentation();
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const route =
    useRoute<
      RouteProp<ThreadSettingsPickerStackParams, "ThreadSettingsModels" | "ThreadSettingsAgent">
    >();
  const [searchQuery, setSearchQuery] = useState("");
  const agents = threadModelAgents(session.agentGroups, session.isApplied);
  const isAgentPage = route.name === "ThreadSettingsAgent";
  const [showControls, setShowControls] = useState(
    !isAgentPage && presentation.showControls === true,
  );
  const agent = isAgentPage
    ? agents.find((item) => item.key === route.params?.agentKey)
    : singleAvailableThreadModelAgent(agents);
  const favoritesOnly = isAgentPage && route.params?.agentKey === null;
  const title = session.manageHidden
    ? gt("Manage hidden models")
    : (agent?.label ?? (favoritesOnly ? gt("Frequent models") : gt("Choose model")));
  const openAgent = (item?: ThreadModelAgent) => {
    void Haptics.selectionAsync();
    navigation.push("ThreadSettingsAgent", {
      agentKey: item?.key ?? null,
      title: item?.label ?? gt("Frequent models"),
    });
  };
  const showFavorites =
    !isAgentPage &&
    !session.manageHidden &&
    session.providerGroups.some((group) =>
      group.models.some(
        (model) => session.favoriteKeys.has(model.key) && !model.isUnavailable && !model.isHidden,
      ),
    );
  const filters: AppBarMenuItem[] = [];
  if (showFavorites) {
    filters.push({
      id: "favorites",
      title: gt("Frequent models"),
      icon: "star",
      onPress: () => openAgent(),
    });
  }
  if (session.hasLegacyModels) {
    filters.push({
      id: "show-legacy",
      title: gt("Show legacy models"),
      selected: session.showLegacy,
      onPress: () => session.setShowLegacy(!session.showLegacy),
    });
  }
  const commitAndClose = () => {
    if (session.commitPendingModel()) presentation.onClose();
  };
  const search: AppBarSearch = {
    value: searchQuery,
    onChangeText: setSearchQuery,
    placeholder: gt("Find a model"),
    clearAccessibilityLabel: gt("Clear model search"),
    mode: "inline",
    compactToolbar: false,
  };
  const searchToolbarInset = useSearchToolbarInset(search);
  return (
    <>
      <AppBar
        title={title}
        {...(isAgentPage
          ? { onBack: () => navigation.goBack() }
          : {
              onClose: presentation.onClose,
              ...(session.pendingModel
                ? { closeAccessibilityLabel: gt("Cancel thread settings") }
                : {}),
            })}
        search={search}
        actions={
          session.manageHidden
            ? []
            : [
                {
                  icon: "slider.horizontal.3",
                  accessibilityLabel: gt("Model and reasoning settings"),
                  selected: showControls,
                  onPress: () => setShowControls((shown) => !shown),
                },
              ]
        }
        menus={
          filters.length
            ? [
                {
                  title: gt("Model filters"),
                  icon: session.showLegacy
                    ? "line.3.horizontal.decrease.circle.fill"
                    : "line.3.horizontal.decrease",
                  items: filters,
                },
              ]
            : []
        }
        optionsVersion={[
          session.showLegacy,
          session.hasLegacyModels,
          session.manageHidden,
          showControls,
          showFavorites,
          session.pendingModel?.key,
        ]}
        {...(session.pendingModel
          ? {
              confirm: {
                label: gt("Save", { $context: "verb, button" }),
                onPress: commitAndClose,
              },
            }
          : {})}
        hideBottomBorder
      />
      <ScreenContent>
        <ThreadSettingsMainContent
          bottomInset={searchToolbarInset}
          agent={agent}
          agents={agents}
          refreshOnMount={!isAgentPage}
          favoritesOnly={favoritesOnly}
          searchQuery={searchQuery}
          onOpenAgent={openAgent}
          showControls={showControls}
          onSelectedAndClose={presentation.onClose}
          onOpenSubmenu={(submenu) => {
            const matchedDescriptor =
              submenu.kind === "descriptor"
                ? session.displayedDescriptors.find(
                    (descriptor) => descriptor.type === "select" && descriptor.id === submenu.id,
                  )
                : undefined;
            const title =
              submenu.kind === "runtime"
                ? gt("Runtime", { $context: "agent permission mode setting" })
                : matchedDescriptor
                  ? isReasoningEffortDescriptor(matchedDescriptor)
                    ? localizeReasoningDescriptorLabel(matchedDescriptor.label, m)
                    : matchedDescriptor.label
                  : gt("Option");
            navigation.navigate("ThreadSettingsChoice", { ...submenu, title });
          }}
        />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsChoiceScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const route = useRoute<RouteProp<ThreadSettingsPickerStackParams, "ThreadSettingsChoice">>();

  return (
    <>
      <AppBar title={route.params.title} onBack={() => navigation.goBack()} hideBottomBorder />
      <ScreenContent>
        <ThreadSettingsChoiceContent
          submenu={route.params}
          onSelected={() => navigation.goBack()}
        />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsPickerNavigator(props: ThreadSettingsPickerPresentation) {
  const screenOptions = useSheetStackOptions();
  const gt = useGT();
  const presentation = { onClose: props.onClose, showControls: props.showControls };

  return (
    <ThreadSettingsPickerPresentationContext.Provider value={presentation}>
      <ThreadSettingsPickerStack.Navigator
        initialRouteName={props.initialTrait ? "ThreadSettingsChoice" : "ThreadSettingsModels"}
        screenOptions={screenOptions}
      >
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsModels"
          component={ThreadSettingsModelsScreen}
          options={{ headerBackVisible: false, title: gt("Thread settings") }}
        />
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsAgent"
          component={ThreadSettingsModelsScreen}
          options={({ route }) => ({ title: route.params.title })}
        />
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsChoice"
          initialParams={
            props.initialTrait ? { kind: "descriptor", ...props.initialTrait } : undefined
          }
          component={ThreadSettingsChoiceScreen}
          options={({ route }) => ({ title: route.params.title })}
        />
      </ThreadSettingsPickerStack.Navigator>
    </ThreadSettingsPickerPresentationContext.Provider>
  );
}

export function ThreadSettingsPickerScreen(
  props: ThreadSettingsSessionProps & ThreadSettingsPickerPresentation,
) {
  return (
    <ThreadSettingsSessionProvider {...props}>
      <ThreadSettingsPickerNavigator
        onClose={props.onClose}
        initialTrait={props.initialTrait}
        showControls={props.showControls}
      />
    </ThreadSettingsSessionProvider>
  );
}

export function ExistingThreadSettingsRouteScreen({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams>) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  // Reads the same environmentId/threadId params as the Thread route beneath it.
  const { selectedThread, selectedThreadDetailRef, selectedEnvironmentRuntime } =
    useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // Streamed text would otherwise re-render the whole model picker on every delta.
  const structure = useQuietThreadStructure(selectedThreadDetailRef);
  const reportedModelSelection = useThreadReportedModelSelection(selectedThreadDetailRef);
  const threadKey = scopedThreadKey(route.params.environmentId, route.params.threadId);
  const queuedRunEdit = useQueuedRunEdit(threadKey);
  // A queued edit can end while the sheet is open; the prompt then belongs to the thread's draft.
  const draftKey = activeComposerDraftKey(threadKey, route.params.draftKey, queuedRunEdit);
  const draftSettings = useComposerDraftSettings(draftKey);
  const threadDraftSettings = useComposerDraftSettings(threadKey);
  const prompt = useComposerDraft(draftKey).text;

  if (!selectedThread) {
    return <View className="flex-1 bg-sheet" />;
  }

  const serverConfig = serverConfigForCwd(
    selectedEnvironmentRuntime?.serverConfig ?? null,
    selectedThreadCwd,
  );
  const modelSelection = draftSettings.modelSelection ?? selectedThread.modelSelection;
  const lockedProviderInstanceId = threadAllowsProviderSwitch({
    thread: selectedThread,
    projection: structure?.projection,
  })
    ? undefined
    : modelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfig,
    modelSelection,
    lockedProviderInstanceId,
    selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === modelSelection.instanceId &&
        option.selection.model === modelSelection.model,
    ) ?? null;

  return (
    <ThreadSettingsPickerScreen
      initialTrait={route.params.initialTrait}
      showControls={route.params.showControls}
      environmentId={selectedThread.environmentId}
      projectId={selectedThread.projectId}
      cwd={selectedThreadCwd}
      providerInstanceId={modelSelection.instanceId}
      {...(lockedProviderInstanceId ? { lockedProviderInstanceId } : {})}
      providerGroups={groupByProvider(modelOptions)}
      selectedModel={modelSelection}
      prompt={prompt}
      onPromptChange={(text) => setComposerDraftText(draftKey, text)}
      reportedModelSelection={reportedModelSelection}
      onSelectModel={(option) => selectThreadModel(route.params, option.selection)}
      restoreSelection={(selection) =>
        withStoredThreadModelOptions(
          withRememberedModelOptions(selection),
          selectedThread.modelSelection,
          serverConfig,
        )
      }
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: currentModelOption?.capabilities,
        selections: modelSelection.options,
      })}
      onUpdateOptionSelections={(options) =>
        selectThreadModelOptions(
          route.params,
          modelSelection,
          options,
          currentModelOption?.providerDriver,
        )
      }
      runtimeMode={threadDraftSettings.runtimeMode ?? selectedThread.runtimeMode}
      onUpdateRuntimeMode={(runtimeMode) => updateComposerDraftSettings(threadKey, { runtimeMode })}
      onClose={() => navigation.goBack()}
    />
  );
}

/** RNS owns nested sheet dismissal; Reasoning and Runtime remain ordinary pushes. */
export function NewTaskThreadSettingsRouteScreen() {
  const flow = useNewTaskFlow();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const optionDescriptors = resolveProviderOptionDescriptors({
    capabilities: flow.selectedModelOption?.capabilities,
    selections: flow.selectedModel?.options,
  });

  return (
    <ThreadSettingsPickerScreen
      environmentId={flow.selectedEnvironmentId}
      projectId={flow.selectedProject?.id ?? null}
      cwd={flow.workspaceCwd}
      {...(flow.selectedModel ? { providerInstanceId: flow.selectedModel.instanceId } : {})}
      providerGroups={flow.providerGroups}
      selectedModel={flow.selectedModel}
      defaultModel={flow.defaultModelSelection}
      prompt={flow.prompt}
      onPromptChange={flow.setPrompt}
      onSelectModel={(option) => flow.setSelectedModelKey(option.key, option.selection.options)}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={flow.setSelectedModelOptions}
      runtimeMode={flow.runtimeMode}
      onUpdateRuntimeMode={flow.setRuntimeMode}
      onClose={() => navigation.goBack()}
    />
  );
}
