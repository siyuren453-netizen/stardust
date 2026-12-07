import { useUiText } from "~/i18n/useUiText";
import { resolvePrismEffortLabel } from "./PrismEffortSlider";

import { useLegendListRef } from "~/hooks/useLegendListRef";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  isCodexQuotaPoolEligibleProvider,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderOptionDescriptor,
  type ResolvedKeybindingsConfig,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
} from "@t3tools/contracts";
import { ArrowLeftIcon, CheckIcon } from "lucide-react";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { resolveSelectableModel } from "@t3tools/shared/model";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { useAtomValue } from "@effect/atom-react";
import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@t3tools/client-runtime/providerUpdateRequiredModels";
import { useNavigate } from "@tanstack/react-router";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import {
  memo,
  useState,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { ModelListRow } from "./ModelListRow";
import { groupModelsBySubProvider } from "@t3tools/client-runtime/providerSubProviders";
import {
  describeUnavailableInstance,
  ModelPickerSidebar,
  type ModelPickerAgent,
  type ModelPickerTabId,
} from "./ModelPickerSidebar";
import {
  computeModelPickerTags,
  modelPickerQuotaInfo,
  resolveModelPickerRowMeta,
} from "./modelPickerQuota";
import { useUsage } from "../../state/usage";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import { getProviderStatusMessage, hasProviderSetup } from "./ProviderStatusBanner";
import {
  modelPickerLegacySectionKey,
  modelPickerModelKey,
  parseModelPickerLegacySectionKey,
  parseModelPickerModelKey,
} from "./modelPickerKeys";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { Combobox, ComboboxEmpty, ComboboxItem, ComboboxListVirtualized } from "../ui/combobox";
import "./composerV9.css";
import { ModelEsque } from "./providerIconUtils";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  modelPickerJumpCommandForIndex,
  modelPickerJumpIndexFromCommand,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../../keybindings";
import {
  useEnvironmentModelPreferences,
  useEnvironmentSettings,
  useToggleEnvironmentModelFavorite,
  useUpdateEnvironmentModelPreferences,
} from "~/hooks/useSettings";
import { announce } from "~/lib/announce";
import { cn } from "~/lib/utils";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { InlineButton } from "../ui/button";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { providerModelKey, sortProviderModelItems } from "../../modelOrdering";
import { hasRuntimeModelCatalog } from "../../providerModels";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { useCustomApiText } from "../../custom/i18n/customApiText";
import {
  getRememberedModelEffort,
  mergeRememberedEffortIntoOptions,
  publishCascadingEffortPick,
  rememberModelEffort,
  resolveRememberedReasoningChoice,
} from "../../custom/modelEffortMemory";

type ModelPickerItem = {
  slug: string;
  name: string;
  shortName?: string;
  subProvider?: string;
  badge?: "new";
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  instanceDisplayName: string;
  instanceAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  continuationGroupKey?: string | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
};

export function resolveModelPickerSelectedModel(input: {
  driverKind: ProviderDriverKind | undefined;
  model: string;
  options: ReadonlyArray<ModelEsque>;
}) {
  if (input.driverKind === "antigravity" && input.model === ANTIGRAVITY_DEFAULT_MODEL) {
    const availableModels = input.options.filter(
      (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL && !option.isUnavailable,
    );
    return (
      availableModels.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL)) ??
      availableModels.find((option) => option.isDefault)
    );
  }
  return input.options.find((option) => option.slug === input.model);
}

function shouldIncludeModelPickerOption(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (isProviderInstancePickerReady(input.entry)) return true;
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModel &&
    input.option.isUnavailable === true
  );
}

function shouldOfferModelPickerSetup(
  entry: ProviderInstanceEntry,
  options: ReadonlyArray<ModelEsque>,
): boolean {
  return (
    entry.enabled &&
    entry.status !== "disabled" &&
    hasProviderSetup(entry.snapshot) &&
    (!isProviderInstancePickerReady(entry) ||
      !entry.installed ||
      entry.snapshot.auth.status === "unauthenticated" ||
      !options.some((option) => !option.isUnavailable))
  );
}

const EMPTY_MODEL_JUMP_LABELS = new Map<string, string>();
const MODEL_LIST_ESTIMATED_ITEM_SIZE = 34;
const VIRTUALIZE_THRESHOLD = 48;
const selectCodexQuotaPoolEnabled = (settings: { readonly codexQuotaPoolEnabled: boolean }) =>
  settings.codexQuotaPoolEnabled;

type ReasoningSelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

function resolveModelReasoningDescriptor(
  entry: ProviderInstanceEntry | undefined,
  slug: string,
): ReasoningSelectDescriptor | null {
  if (!entry) return null;
  const serverModel =
    entry.models.find((item) => item.slug === slug) ??
    entry.snapshot.models.find((item) => item.slug === slug);
  const descriptors = serverModel?.capabilities?.optionDescriptors;
  if (!descriptors || descriptors.length === 0) return null;
  return (
    descriptors.find(
      (descriptor): descriptor is ReasoningSelectDescriptor =>
        descriptor.type === "select" && isReasoningControl(descriptor),
    ) ?? null
  );
}

function resolveModelTierCount(
  entry: ProviderInstanceEntry | undefined,
  slug: string,
): number | null {
  const reasoning = resolveModelReasoningDescriptor(entry, slug);
  if (!reasoning) return null;
  const choices = selectableProviderOptionChoices(reasoning);
  return choices.length >= 2 ? choices.length : null;
}

function seedRememberedModelEffortInDraftStore(input: {
  readonly instanceId: ProviderInstanceId;
  readonly modelSlug: string;
  readonly descriptor: ReasoningSelectDescriptor | null;
  readonly explicitValue?: string | undefined;
}): void {
  if (!input.descriptor) return;
  const currentMap = useComposerDraftStore.getState().stickyOptionsByModelByProvider;
  const existingForInstance = currentMap[input.instanceId] ?? {};
  const existingOptions = existingForInstance[input.modelSlug] ?? [];
  const nextOptions =
    input.explicitValue !== undefined
      ? [
          ...existingOptions.filter((option) => option.id !== input.descriptor!.id),
          { id: input.descriptor.id, value: input.explicitValue },
        ]
      : mergeRememberedEffortIntoOptions(
          existingOptions,
          input.descriptor,
          getRememberedModelEffort(input.instanceId, input.modelSlug),
        );
  if (nextOptions === existingOptions) return;
  useComposerDraftStore.setState((state) => ({
    stickyOptionsByModelByProvider: {
      ...state.stickyOptionsByModelByProvider,
      [input.instanceId]: {
        ...state.stickyOptionsByModelByProvider[input.instanceId],
        [input.modelSlug]: nextOptions,
      },
    },
  }));
}

function CascadingEffortColumn(props: {
  readonly target: ModelPickerItem | null;
  readonly descriptor: ReasoningSelectDescriptor | null;
  readonly docked: boolean;
  readonly onPickEffort: (
    target: ModelPickerItem,
    descriptor: ReasoningSelectDescriptor,
    value: string,
  ) => void;
}) {
  const t = useCustomApiText();
  const uiText = useUiText();
  const stickyOptions = useComposerDraftStore((state) =>
    props.target
      ? state.stickyOptionsByModelByProvider[props.target.instanceId]?.[props.target.slug]
      : undefined,
  );

  if (!props.target) {
    return (
      <aside
        data-cascading-effort-column="true"
        aria-label={t("Cascading effort options")}
        className={cn(
          "hidden w-44 shrink-0 flex-col border-l border-border/70 pl-2.5 sm:flex",
          props.docked ? "max-h-36" : "max-h-64",
        )}
      >
        <div className="px-2 py-1 text-2xs font-medium text-muted-foreground">
          {uiText("Reasoning effort")}
        </div>
        <div className="px-2 py-1 text-2xs text-muted-foreground/80">
          {t("Hover or select a model")}
        </div>
      </aside>
    );
  }

  const target = props.target;
  const descriptor = props.descriptor;
  const choices = descriptor ? selectableProviderOptionChoices(descriptor) : [];
  const rememberedEntry = getRememberedModelEffort(target.instanceId, target.slug);
  const rememberedValue = resolveRememberedReasoningChoice(rememberedEntry, descriptor);
  const stickyValue = descriptor
    ? stickyOptions?.find((option) => option.id === descriptor.id)?.value
    : undefined;
  const defaultChoiceId =
    descriptor?.currentValue ?? choices.find((choice) => choice.isDefault)?.id ?? choices[0]?.id;
  const selectedChoiceId =
    (typeof rememberedValue === "string" ? rememberedValue : undefined) ??
    (typeof stickyValue === "string" ? stickyValue : undefined) ??
    defaultChoiceId;

  return (
    <aside
      data-cascading-effort-column="true"
      aria-label={t("Cascading effort options")}
      className={cn(
        "hidden w-44 shrink-0 flex-col overflow-hidden border-l border-border/70 pl-2.5 sm:flex",
        props.docked ? "max-h-36" : "max-h-64",
      )}
    >
      <div className="shrink-0 px-2 pb-1">
        <div className="truncate text-2xs font-medium text-foreground">{target.name}</div>
        <div className="text-2xs text-muted-foreground">{uiText("Reasoning effort")}</div>
      </div>
      {descriptor && choices.length >= 2 ? (
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5">
          {choices.map((choice) => {
            const isSelected = choice.id === selectedChoiceId;
            return (
              <button
                key={choice.id}
                type="button"
                aria-pressed={isSelected}
                data-cascading-effort-choice={choice.id}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  isSelected
                    ? "bg-primary/12 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onPickEffort(target, descriptor, choice.id)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {resolvePrismEffortLabel(choice, uiText)}
                </span>
                {choice.isDefault || isSelected ? (
                  <span className="flex shrink-0 items-center gap-1">
                    {choice.isDefault ? (
                      <span className="shrink-0 text-2xs text-muted-foreground/70">
                        {t("Default")}
                      </span>
                    ) : null}
                    {isSelected ? (
                      <CheckIcon aria-hidden="true" className="size-3 shrink-0 text-primary" />
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-2 py-1 text-2xs text-muted-foreground/80">{t("No reasoning tiers")}</div>
      )}
    </aside>
  );
}

function V9SearchIcon() {
  return (
    <svg
      data-v9-mp-search-icon
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function ModelListSeparator() {
  return <div className="h-0.5" />;
}

function modelJumpLabelsByKey(
  modelKeys: ReadonlyArray<string>,
  keybindings: ResolvedKeybindingsConfig,
  terminalOpen: boolean,
): ReadonlyMap<string, string> {
  const shortcutLabelOptions = {
    platform: navigator.platform,
    context: { terminalFocus: false, terminalOpen, modelPickerOpen: true },
  };
  const mapping = new Map<string, string>();
  for (const [index, modelKey] of modelKeys.entries()) {
    const command = modelPickerJumpCommandForIndex(index);
    const label = command && shortcutLabelForCommand(keybindings, command, shortcutLabelOptions);
    if (label) {
      mapping.set(modelKey, label);
    }
  }
  return mapping.size > 0 ? mapping : EMPTY_MODEL_JUMP_LABELS;
}

function ModelPickerProviderNotices({
  setupEntries,
  updateRequiredNotices,
  emptyLabel,
  onRequestClose,
  onOpenProviderSetup,
}: {
  setupEntries: ReadonlyArray<ProviderInstanceEntry>;
  emptyLabel: string;
  updateRequiredNotices: ReadonlyArray<{
    instanceId: ProviderInstanceId;
    notice: string;
    canUpdateInSettings: boolean;
  }>;
  onRequestClose: (() => void) | undefined;
  onOpenProviderSetup: ((instanceId: ProviderInstanceId) => void) | undefined;
}) {
  const navigate = useNavigate();
  return (
    <>
      {setupEntries.length > 0 ? (
        <div className="max-h-44 shrink-0 overflow-y-auto border-t border-border/70 p-2">
          {setupEntries.map((entry) => (
            <div key={entry.instanceId} className="px-1 py-1.5 text-xs leading-snug">
              <p className="line-clamp-3 text-muted-foreground">
                {getProviderStatusMessage(entry.snapshot)}
              </p>
              <InlineButton
                className="mt-1"
                onClick={() => {
                  onRequestClose?.();
                  onOpenProviderSetup?.(entry.instanceId);
                }}
              >
                {setupEntries.length > 1 ? `Set up ${entry.displayName}` : "Open provider setup"}
              </InlineButton>
            </div>
          ))}
        </div>
      ) : (
        <ComboboxEmpty className="empty:h-0">{emptyLabel}</ComboboxEmpty>
      )}
      {updateRequiredNotices.map(({ instanceId, notice, canUpdateInSettings }) => (
        <p
          key={instanceId}
          className="shrink-0 border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground"
        >
          {notice}
          {canUpdateInSettings ? (
            <>
              {" "}
              <InlineButton
                onClick={() => {
                  onRequestClose?.();
                  void navigate({ to: "/settings/providers" });
                }}
              >
                Provider settings
              </InlineButton>
            </>
          ) : null}
        </p>
      ))}
    </>
  );
}

function ModelPickerList({
  listRef,
  itemKeys,
  extraData,
  docked,
  renderItem,
}: {
  listRef: RefObject<LegendListRef | null>;
  itemKeys: ReadonlyArray<string>;
  extraData: unknown;
  docked: boolean;
  renderItem: (props: { item: string; index: number }) => ReactNode;
}) {
  const [showTopScrollFade, setShowTopScrollFade] = useState(false);
  const [showBottomScrollFade, setShowBottomScrollFade] = useState(false);
  const updateScrollFades = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    setShowTopScrollFade(!metrics.isAtStart);
    setShowBottomScrollFade(!metrics.isAtEnd);
  };
  const scrollRef = useLegendListRef(listRef, updateScrollFades);

  if (itemKeys.length === 0) {
    return null;
  }

  // Render short lists directly so the V9 146px list sizes crisply on frame 1 without virtualizer jitter.
  if (itemKeys.length <= VIRTUALIZE_THRESHOLD) {
    return (
      <div data-v9-mp-list-wrap data-v9-undocked={docked ? undefined : "true"}>
        <ComboboxListVirtualized>
          {itemKeys.map((item, index) => renderItem({ item, index }))}
        </ComboboxListVirtualized>
      </div>
    );
  }

  return (
    <div
      data-v9-mp-list-wrap
      data-v9-undocked={docked ? undefined : "true"}
      className="relative min-h-0 overflow-hidden"
    >
      <ComboboxListVirtualized>
        <LegendList<string>
          ref={scrollRef}
          data={itemKeys}
          extraData={extraData}
          keyExtractor={(modelKey) => modelKey}
          renderItem={renderItem}
          estimatedItemSize={MODEL_LIST_ESTIMATED_ITEM_SIZE}
          drawDistance={480}
          recycleItems
          ItemSeparatorComponent={ModelListSeparator}
          onLayout={updateScrollFades}
          onScroll={updateScrollFades}
          onReady={updateScrollFades}
          className={cn(
            "scrollbar-gutter-stable h-full overflow-x-hidden overscroll-y-contain",
            getVirtualizedScrollFadeClassName({
              top: showTopScrollFade,
              bottom: showBottomScrollFade,
            }),
          )}
        />
      </ComboboxListVirtualized>
    </div>
  );
}

// Capture gives picker shortcuts priority over the composer.
function WindowKeyDownListener({ onKeyDown }: { onKeyDown: (event: KeyboardEvent) => void }) {
  const handleKeyDown = useEffectEvent(onKeyDown);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a capture-phase window keydown listener for the picker's lifetime
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => {
      window.removeEventListener("keydown", listener, true);
    };
  }, []);
  return null;
}

export const ModelPickerContent = memo(function ModelPickerContent(props: {
  environmentId: EnvironmentId | null;
  /** Keeps the open provider tab's catalog fresh for this directory. */
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  groupCodexAccounts?: boolean;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  terminalOpen: boolean;
  onRequestClose?: () => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** The owning popup moves focus here when it opens (its `initialFocus`). */
  searchInputRef: RefObject<HTMLInputElement | null>;
  /** Sits beside an effort column: fills the shared row, and stacks above it on narrow screens. */
  docked?: boolean;
  /** Right at the end of the search text moves into the popup's effort column. */
  onFocusEffort?: () => void;
  /** Closes the list column, inside the popup's fixed height. */
  listFooter?: ReactNode;
}) {
  const uiText = useUiText();
  const codexText = useCodexSwitchText();
  const codexQuotaPoolEnabled = useEnvironmentSettings(
    props.environmentId,
    selectCodexQuotaPoolEnabled,
  );
  const {
    searchInputRef,
    keybindings: providedKeybindings,
    modelOptionsByInstance,
    instanceEntries,
    getModelDisabledReason,
    onInstanceModelChange,
    onToggleModel,
    onRequestClose,
    onOpenProviderSetup,
  } = props;
  const [searchQuery, setSearchQuery] = useState("");
  const [hoveredModelKey, setHoveredModelKey] = useState<string | null>(null);
  const modelListRef = useRef<LegendListRef | null>(null);
  const pickerContentRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes this picker's mount to global keydown handlers
  useLayoutEffect(() => registerModelPickerContent(), []);
  const highlightedModelKeyRef = useRef<string | null>(null);
  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const activeEntry = props.instanceEntries.find(
    (entry) => entry.instanceId === props.activeInstanceId,
  );
  const lockedProvider = props.lockedProvider;
  const lockedContinuationGroupKey = props.lockedContinuationGroupKey;
  const matchesLockedProvider = (
    entry: Pick<ProviderInstanceEntry, "driverKind" | "continuationGroupKey">,
  ): boolean =>
    lockedProvider === null ||
    (entry.driverKind === lockedProvider &&
      (!lockedContinuationGroupKey || entry.continuationGroupKey === lockedContinuationGroupKey));
  const entryByInstanceId = new Map(instanceEntries.map((entry) => [entry.instanceId, entry]));
  const codexEntries = props.groupCodexAccounts
    ? instanceEntries.filter(
        (entry) =>
          isCodexQuotaPoolEligibleProvider(entry.snapshot) &&
          isProviderInstancePickerVisible(entry),
      )
    : [];
  const codexEntryIds = new Set(codexEntries.map((entry) => entry.instanceId));
  const codexEntriesInContext = codexEntries.filter(matchesLockedProvider);
  const codexTabEntry =
    codexEntriesInContext.find(
      (entry) =>
        entry.instanceId === props.activeInstanceId && isProviderInstancePickerReady(entry),
    ) ??
    codexEntriesInContext.find(isProviderInstancePickerReady) ??
    codexEntriesInContext.find((entry) => entry.instanceId === props.activeInstanceId) ??
    codexEntriesInContext[0] ??
    codexEntries[0];
  const codexTabId = codexTabEntry?.instanceId;
  const activeModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: props.model,
    options: modelOptionsByInstance.get(props.activeInstanceId) ?? [],
  });
  const activeModelSlug =
    activeModel?.slug ?? (props.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : props.model);
  const activeModelKey = activeModelSlug
    ? modelPickerModelKey(props.activeInstanceId, activeModelSlug)
    : null;
  const selectedModelKeys = props.selectedModels?.map((selection) => {
    const entry = instanceEntries.find((entry) => entry.instanceId === selection.instanceId);
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return modelPickerModelKey(selection.instanceId, model?.slug ?? selection.model);
  });
  const selectedModelKeySet = new Set(
    selectedModelKeys ?? (activeModelKey ? [activeModelKey] : []),
  );
  const activeAgentId =
    codexTabId && codexEntryIds.has(props.activeInstanceId) ? codexTabId : props.activeInstanceId;
  const [page, setPage] = useState<string | null>(null);
  const savedFavorites = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));
  const [expandedLegacyInstances, setExpandedLegacyInstances] = useState(
    () =>
      new Set<ProviderInstanceId>(
        activeModel?.isLegacy &&
          !savedFavorites.has(providerModelKey(props.activeInstanceId, activeModelSlug))
          ? [
              activeEntry !== undefined && codexEntryIds.has(activeEntry.instanceId) && codexTabId
                ? codexTabId
                : props.activeInstanceId,
            ]
          : [],
      ),
  );
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = providedKeybindings ?? serverKeybindings;
  const toggleFavorite = useToggleEnvironmentModelFavorite(props.environmentId);
  const saveModelPreferences = useUpdateEnvironmentModelPreferences(props.environmentId);

  const focusSearchInput = () => {
    searchInputRef.current?.focus({ preventScroll: true });
  };

  const handleSelectAgent = (agent: ModelPickerAgent | "favorites") => {
    setPage(agent === "favorites" ? agent : agent.key);
    setSearchQuery("");
    if (!window.matchMedia("(pointer: coarse)").matches) focusSearchInput();
  };

  const focusAgentList = () => {
    const sidebar = pickerContentRef.current?.querySelector("[data-model-picker-sidebar]");
    const target =
      sidebar?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)') ??
      sidebar?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    target?.focus({ preventScroll: true });
  };

  const returnToAgents = () => {
    if (!window.matchMedia("(pointer: coarse)").matches) focusSearchInput();
    setPage(null);
    setSearchQuery("");
    window.requestAnimationFrame(focusAgentList);
  };

  const toggleLegacySection = (instanceId: ProviderInstanceId) => {
    setExpandedLegacyInstances((expanded) => {
      const next = new Set(expanded);
      if (next.has(instanceId)) {
        next.delete(instanceId);
      } else {
        next.add(instanceId);
      }
      return next;
    });
  };

  const handleModelSelect = (
    modelSlug: string,
    instanceId: ProviderInstanceId,
    additive = false,
  ): string | null => {
    if (getModelDisabledReason?.(instanceId, modelSlug)) {
      return null;
    }
    const options = modelOptionsByInstance.get(instanceId);
    if (!options) {
      return null;
    }
    const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
    if (!entry) {
      return null;
    }
    const resolvedModel = resolveSelectableModel(entry.driverKind, modelSlug, options);
    if (!resolvedModel) return null;
    if (additive && onToggleModel) {
      onToggleModel(instanceId, resolvedModel);
    } else {
      const reasoningDescriptor = resolveModelReasoningDescriptor(entry, resolvedModel);
      seedRememberedModelEffortInDraftStore({
        instanceId,
        modelSlug: resolvedModel,
        descriptor: reasoningDescriptor,
      });
      onInstanceModelChange(instanceId, resolvedModel);
    }
    return resolvedModel;
  };

  const modelJumpShortcutContext = {
    terminalFocus: false,
    terminalOpen: props.terminalOpen,
    modelPickerOpen: true,
  } as const;
  const canOpenProviderSetup = onOpenProviderSetup !== undefined;

  const selectableUnavailableInstanceIds = (() => {
    const instanceIds = new Set<ProviderInstanceId>();
    if (
      activeEntry &&
      !isProviderInstancePickerReady(activeEntry) &&
      (modelOptionsByInstance.get(props.activeInstanceId) ?? []).some((option) =>
        shouldIncludeModelPickerOption({
          entry: activeEntry,
          option,
          activeInstanceId: props.activeInstanceId,
          activeModel: activeModelSlug,
        }),
      )
    ) {
      instanceIds.add(props.activeInstanceId);
    }
    if (canOpenProviderSetup) {
      for (const entry of instanceEntries) {
        if (
          shouldOfferModelPickerSetup(entry, modelOptionsByInstance.get(entry.instanceId) ?? [])
        ) {
          instanceIds.add(entry.instanceId);
        }
      }
    }
    return instanceIds.size > 0 ? instanceIds : undefined;
  })();

  const flatModels = (() => {
    const out: ModelPickerItem[] = [];
    const seenKeys = new Set<string>();
    for (const [instanceId, models] of modelOptionsByInstance) {
      const entry = entryByInstanceId.get(instanceId);
      if (!entry) {
        continue;
      }
      for (const model of models) {
        const key = modelPickerModelKey(instanceId, model.slug);
        if (
          seenKeys.has(key) ||
          !shouldIncludeModelPickerOption({
            entry,
            option: model,
            activeInstanceId: props.activeInstanceId,
            activeModel: activeModelSlug,
          })
        ) {
          continue;
        }
        seenKeys.add(key);
        out.push({
          slug: model.slug,
          name: model.name,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          ...(model.badge ? { badge: model.badge } : {}),
          ...(model.isLegacy ? { isLegacy: true } : {}),
          ...(model.isUnavailable ? { isUnavailable: true } : {}),
          instanceId,
          driverKind: entry.driverKind,
          instanceDisplayName: entry.displayName,
          ...(entry.accentColor ? { instanceAccentColor: entry.accentColor } : {}),
          ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
          ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
          ...(entry.continuationGroupKey
            ? { continuationGroupKey: entry.continuationGroupKey }
            : {}),
        });
      }
    }
    return out;
  })();

  const isSearching = searchQuery.trim().length > 0;
  const [nowMs] = useState(() => Date.now());
  const codexContextIds = new Set(codexEntriesInContext.map((entry) => entry.instanceId));
  const favoriteCodexBySlug = new Map<string, ProviderInstanceId[]>();
  for (const { provider, model } of favorites) {
    if (!codexContextIds.has(provider)) continue;
    const saved = favoriteCodexBySlug.get(model);
    if (saved) saved.push(provider);
    else favoriteCodexBySlug.set(model, [provider]);
  }
  const { pickerModels, favoritesSet } = (() => {
    if (codexTabEntry === undefined)
      return { pickerModels: flatModels, favoritesSet: savedFavorites };
    const pickerModels = flatModels.filter((item) => !codexEntryIds.has(item.instanceId));
    const codexCandidatesBySlug = new Map<string, ModelPickerItem[]>();
    for (const item of flatModels) {
      if (!codexContextIds.has(item.instanceId)) continue;
      const candidates = codexCandidatesBySlug.get(item.slug);
      if (candidates) candidates.push(item);
      else codexCandidatesBySlug.set(item.slug, [item]);
    }
    const favoritesSet = new Set(savedFavorites);
    for (const candidates of codexCandidatesBySlug.values()) {
      const usable = candidates.filter(
        (model) => !model.isUnavailable && !getModelDisabledReason?.(model.instanceId, model.slug),
      );
      const selected = candidates.find((item) =>
        selectedModelKeySet.has(modelPickerModelKey(item.instanceId, item.slug)),
      );
      const current = usable.find((item) => item.instanceId === props.activeInstanceId);
      const item = selected ?? current ?? usable[0] ?? candidates[0]!;
      pickerModels.push({ ...item, instanceDisplayName: "Codex", instanceAccentColor: undefined });
      if (favoriteCodexBySlug.has(item.slug)) {
        favoritesSet.add(providerModelKey(item.instanceId, item.slug));
      }
    }
    return { pickerModels, favoritesSet };
  })();
  const togglePickerFavorite = (instanceId: ProviderInstanceId, slug: string) => {
    const saved = codexContextIds.has(instanceId) ? favoriteCodexBySlug.get(slug) : undefined;
    if (saved && saved.length > 1) {
      void saveModelPreferences({
        setModelFavorites: saved.map((provider) => ({ provider, model: slug, favorite: false })),
      });
      return;
    }
    void toggleFavorite(saved?.[0] ?? instanceId, slug);
  };
  // Day-stable 30d window shares the default UsagePage cache (60s staleTimeMs) so opening the picker never rescans.
  const [usageWindow] = useState(() => makeWindow(30));
  const usageEnvironmentIds = props.environmentId
    ? new Set<EnvironmentId>([props.environmentId])
    : null;
  const { merged: usageSummary } = useUsage(usageWindow, usageEnvironmentIds);
  const enabledCodexCount = instanceEntries.filter((entry) =>
    isCodexQuotaPoolEligibleProvider(entry.snapshot),
  ).length;
  const codexAutoSwitchEnabled = codexQuotaPoolEnabled && enabledCodexCount >= 2;
  const quotaByInstanceId = new Map(
    instanceEntries.map((entry) => [
      entry.instanceId,
      modelPickerQuotaInfo(entry.snapshot, nowMs, {
        ...(isCodexQuotaPoolEligibleProvider(entry.snapshot)
          ? { autoSwitchEnabled: codexAutoSwitchEnabled }
          : {}),
        text: uiText,
        codexText,
      }),
    ]),
  );
  const modelTagsByKey = computeModelPickerTags({
    models: flatModels.map((model) => ({
      key: modelPickerModelKey(model.instanceId, model.slug),
      instanceId: model.instanceId,
      driverKind: model.driverKind,
      slug: model.slug,
      isUnavailable: model.isUnavailable,
    })),
    modelUnitPrices: usageSummary.modelUnitPrices,
    throughput: usageSummary.throughput.byModel,
  });
  const agents = instanceEntries
    .filter(isProviderInstancePickerVisible)
    .flatMap((entry): ModelPickerAgent[] => {
      if (codexTabEntry && codexEntryIds.has(entry.instanceId) && entry.instanceId !== codexTabId) {
        return [];
      }
      const pooled = entry.instanceId === codexTabId;
      const label = pooled ? "Codex" : entry.displayName;
      const models = pooled
        ? pickerModels.filter((model) => codexContextIds.has(model.instanceId))
        : pickerModels.filter((model) => model.instanceId === entry.instanceId);
      const unavailable = !isProviderInstancePickerReady(entry);
      const locked = !matchesLockedProvider(entry);
      const disabled =
        locked || (unavailable && !selectableUnavailableInstanceIds?.has(entry.instanceId));
      const reason = locked
        ? uiText("{name} is unavailable in this thread. Start a new thread to switch providers.", {
            name: label,
          })
        : unavailable
          ? describeUnavailableInstance(entry)
          : undefined;
      const agent = (
        candidates: ReadonlyArray<ModelPickerItem>,
        channel?: string | null,
        channelReason?: string,
      ): ModelPickerAgent => {
        const current = candidates.find(
          (model) => modelPickerModelKey(model.instanceId, model.slug) === activeModelKey,
        );
        const defaultModel = entry.snapshot.models.find((model) => model.isDefault);
        return {
          key: JSON.stringify([entry.instanceId, channel]),
          entry,
          label: channel ? `${label} ? ${channel}` : label,
          model:
            current?.name ??
            (entry.instanceId === activeAgentId && channel === undefined
              ? activeModel?.name
              : undefined) ??
            (entry.instanceId === activeAgentId && channel === undefined
              ? activeModelSlug || undefined
              : undefined) ??
            candidates.find((model) => model.slug === defaultModel?.slug)?.name ??
            candidates.find((model) => !model.isUnavailable && !model.isLegacy)?.name ??
            candidates[0]?.name,
          ...(channel !== undefined ? { channel } : {}),
          selected:
            entry.instanceId === activeAgentId && (channel === undefined || current !== undefined),
          disabled: disabled || channelReason !== undefined,
          ...(channelReason || reason ? { reason: channelReason ?? reason! } : {}),
        };
      };
      const channels = pooled ? undefined : entry.snapshot.subProviders;
      if (!channels?.length) return [agent(models)];
      const { ungrouped, groups } = groupModelsBySubProvider(
        models,
        channels,
        (model) => model.subProvider,
      );
      return [
        ...(ungrouped.length ? [agent(ungrouped, null)] : []),
        ...groups.map(({ subProvider, models: channelModels }) =>
          agent(channelModels, subProvider.name, subProvider.unavailableReason),
        ),
      ];
    })
    .sort((left, right) => Number(right.selected) - Number(left.selected));
  const availableAgents = agents.filter((agent) => !agent.disabled);
  const onlyAgent = availableAgents.length === 1 ? availableAgents[0] : undefined;
  const selectedAgent =
    page && page !== "favorites"
      ? agents.find((agent) => agent.key === page)
      : page === null
        ? onlyAgent
        : undefined;
  const selectedInstanceId: ModelPickerTabId =
    page === "favorites" ? "favorites" : (selectedAgent?.entry.instanceId ?? "all");
  const canGoBack = page !== null;
  const showAgents = selectedInstanceId === "all" && !isSearching;
  const hasFavorites = pickerModels.some(
    (model) =>
      matchesLockedProvider(model) &&
      favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
  );
  const instanceOrder = instanceEntries.map((entry) => entry.instanceId);

  const { scanning: workspaceModelsScanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId: props.environmentId,
    gitCwd: props.workspaceCwd ?? null,
    instanceId:
      selectedInstanceId === "favorites" || selectedInstanceId === "all"
        ? isSearching
          ? undefined
          : activeAgentId
        : selectedInstanceId,
  });
  const filteredModels = (() => {
    if (showAgents) return [];
    let result = pickerModels.filter(matchesLockedProvider);

    if (selectedInstanceId === "favorites") {
      result = result.filter((m) => favoritesSet.has(providerModelKey(m.instanceId, m.slug)));
    } else if (selectedAgent) {
      result = result.filter((m) =>
        selectedInstanceId === codexTabId
          ? codexContextIds.has(m.instanceId)
          : m.instanceId === selectedInstanceId &&
            (selectedAgent.channel === undefined ||
              (selectedAgent.channel === null
                ? !selectedAgent.entry.snapshot.subProviders?.some(
                    (channel) => channel.name === m.subProvider,
                  )
                : m.subProvider === selectedAgent.channel)),
      );
    }

    if (isSearching) {
      const ranked = rankModelPickerSearch(result, searchQuery, (model) => ({
        name: model.name,
        slug: model.slug,
        ...(model.shortName ? { shortName: model.shortName } : {}),
        ...(model.subProvider ? { subProvider: model.subProvider } : {}),
        driverKind: model.driverKind,
        providerDisplayName: model.instanceDisplayName,
        isFavorite: favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
      }));
      if (selectedInstanceId !== "all") return ranked;
      const groups = new Map<ProviderInstanceId, ModelPickerItem[]>();
      for (const model of ranked) {
        const key =
          codexTabId && codexContextIds.has(model.instanceId) ? codexTabId : model.instanceId;
        const group = groups.get(key);
        if (group) group.push(model);
        else groups.set(key, [model]);
      }
      return [...groups.values()].flat();
    }

    return sortProviderModelItems(result, {
      favoriteModelKeys: favoritesSet,
      groupFavorites: selectedInstanceId !== "favorites",
      instanceOrder: selectedInstanceId === "favorites" ? instanceOrder : [],
    });
  })();

  const legacySection = (() => {
    if (isSearching || selectedInstanceId === "favorites" || selectedInstanceId === "all") {
      return null;
    }
    const currentModels: ModelPickerItem[] = [];
    const legacyModels: ModelPickerItem[] = [];
    for (const model of filteredModels) {
      const isLegacy =
        model.isLegacy && !favoritesSet.has(providerModelKey(model.instanceId, model.slug));
      (isLegacy ? legacyModels : currentModels).push(model);
    }
    if (legacyModels.length === 0) {
      return null;
    }
    return {
      key: modelPickerLegacySectionKey(selectedInstanceId),
      currentModels,
      legacyModels,
      isExpanded: expandedLegacyInstances.has(selectedInstanceId),
    };
  })();

  const visibleModels = (() => {
    if (!legacySection) {
      return filteredModels;
    }
    return [
      ...legacySection.currentModels,
      ...(legacySection.isExpanded ? legacySection.legacyModels : []),
    ];
  })();

  const selectedEntry =
    selectedInstanceId === "favorites" || selectedInstanceId === "all"
      ? undefined
      : entryByInstanceId.get(selectedInstanceId);
  const providerSetupEntries =
    !isSearching && canOpenProviderSetup
      ? instanceEntries.filter(
          (entry) =>
            matchesLockedProvider(entry) &&
            shouldOfferModelPickerSetup(
              entry,
              modelOptionsByInstance.get(entry.instanceId) ?? [],
            ) &&
            (selectedEntry
              ? entry.instanceId === selectedEntry.instanceId
              : filteredModels.length === 0),
        )
      : [];

  const updateRequiredNotices = instanceEntries.flatMap((entry) => {
    const shown = isSearching
      ? matchesLockedProvider(entry)
      : entry.instanceId === selectedEntry?.instanceId;
    const notice = shown ? formatProviderUpdateRequiredNotice(entry.snapshot, searchQuery) : null;
    return notice
      ? [
          {
            instanceId: entry.instanceId,
            notice,
            canUpdateInSettings: !providerUpdateChannelLags(entry.snapshot, searchQuery),
          },
        ]
      : [];
  });

  const modelJumpModelKeys = visibleModels
    .filter((model) => !getModelDisabledReason?.(model.instanceId, model.slug))
    .slice(0, MODEL_PICKER_JUMP_KEYBINDING_COMMANDS.length)
    .map((model) => modelPickerModelKey(model.instanceId, model.slug));
  const searchGroupLabels = new Map<string, string>();
  const filteredItemKeys = ((): string[] => {
    let previousGroup: ProviderInstanceId | undefined;
    const keys: string[] = [];
    for (const model of visibleModels) {
      if (selectedInstanceId === "all") {
        const pooled = codexTabId !== undefined && codexContextIds.has(model.instanceId);
        const group = pooled ? codexTabId : model.instanceId;
        if (previousGroup !== group) {
          previousGroup = group;
          const groupKey = JSON.stringify(["model-picker-agent", group]);
          searchGroupLabels.set(groupKey, pooled ? "Codex" : model.instanceDisplayName);
          keys.push(groupKey);
        }
      }
      keys.push(modelPickerModelKey(model.instanceId, model.slug));
    }
    // The toggle trails the list, so expanding it reveals older models above it.
    return legacySection ? [...keys, legacySection.key] : keys;
  })();
  const allItemKeys = [
    ...flatModels.map((model) => modelPickerModelKey(model.instanceId, model.slug)),
    ...searchGroupLabels.keys(),
    ...(legacySection ? [legacySection.key] : []),
  ];
  const filteredModelByKey = ((): ReadonlyMap<string, ModelPickerItem> =>
    new Map(
      visibleModels.map(
        (model) => [modelPickerModelKey(model.instanceId, model.slug), model] as const,
      ),
    ))();
  const visibleModelsHaveReasoning = visibleModels.some(
    (model) => resolveModelTierCount(entryByInstanceId.get(model.instanceId), model.slug) !== null,
  );
  // Docked pickers already show the full-width cosmic effort slider below the model list;
  // rendering the side effort column too duplicates controls and crushes model names to one letter.
  const showCascadingEffortColumn =
    onToggleModel === undefined && !props.docked && visibleModelsHaveReasoning;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- widens the enclosing V9 model picker popup on desktop when the cascading effort column is active so neither column truncates
  useLayoutEffect(() => {
    const popup = pickerContentRef.current?.closest<HTMLElement>("[data-v9-model-picker-popup]");
    if (!popup || !showCascadingEffortColumn || showAgents) return;
    const previousWidth = popup.style.width;
    const previousMaxWidth = popup.style.maxWidth;
    const media = window.matchMedia("(min-width: 640px)");
    const syncWidth = () => {
      if (media.matches) {
        popup.style.width = "34rem";
        popup.style.maxWidth = "calc(100vw - 2rem)";
      } else {
        popup.style.width = previousWidth;
        popup.style.maxWidth = previousMaxWidth;
      }
    };
    syncWidth();
    media.addEventListener("change", syncWidth);
    return () => {
      media.removeEventListener("change", syncWidth);
      popup.style.width = previousWidth;
      popup.style.maxWidth = previousMaxWidth;
    };
  }, [showAgents, showCascadingEffortColumn]);
  const cascadingTargetModel = (() => {
    if (!showCascadingEffortColumn) return null;
    const hovered = hoveredModelKey ? filteredModelByKey.get(hoveredModelKey) : undefined;
    if (hovered) return hovered;
    const activeInView = activeModelKey ? filteredModelByKey.get(activeModelKey) : undefined;
    if (activeInView) return activeInView;
    if (selectedInstanceId === "all" || selectedInstanceId === "favorites") {
      const activeAny = activeModelKey
        ? flatModels.find(
            (item) => modelPickerModelKey(item.instanceId, item.slug) === activeModelKey,
          )
        : undefined;
      if (activeAny) return activeAny;
    }
    return visibleModels[0] ?? null;
  })();
  const cascadingTargetDescriptor = cascadingTargetModel
    ? resolveModelReasoningDescriptor(
        entryByInstanceId.get(cascadingTargetModel.instanceId),
        cascadingTargetModel.slug,
      )
    : null;

  const handleCascadingEffortPick = (
    target: ModelPickerItem,
    descriptor: ReasoningSelectDescriptor,
    choiceId: string,
  ) => {
    if (getModelDisabledReason?.(target.instanceId, target.slug)) return;
    rememberModelEffort(target.instanceId, target.slug, {
      optionId: descriptor.id,
      value: choiceId,
    });
    seedRememberedModelEffortInDraftStore({
      instanceId: target.instanceId,
      modelSlug: target.slug,
      descriptor,
      explicitValue: choiceId,
    });
    publishCascadingEffortPick({
      instanceId: target.instanceId,
      model: target.slug,
      optionId: descriptor.id,
      value: choiceId,
    });
    const targetKey = modelPickerModelKey(target.instanceId, target.slug);
    if (targetKey !== activeModelKey) {
      handleModelSelect(target.slug, target.instanceId);
    }
  };

  const modelJumpLabelByKey = modelJumpLabelsByKey(
    modelJumpModelKeys,
    keybindings,
    props.terminalOpen,
  );
  const badgedInstanceIds = new Set(
    instanceEntries
      .filter(
        (entry) =>
          (!codexTabEntry || !codexEntryIds.has(entry.instanceId)) &&
          shouldShowInstanceBadge(entry, instanceEntries),
      )
      .map((entry) => entry.instanceId),
  );
  const modelListExtraData = {
    badgedInstanceIds,
    favoritesSet,
    modelJumpLabelByKey,
    activeModelKey,
    selectedModelKeySet,
    modelTagsByKey,
    quotaByInstanceId,
  };

  const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen()
    ) {
      return;
    }

    const command = resolveShortcutCommand(event, keybindings, {
      platform: navigator.platform,
      context: modelJumpShortcutContext,
    });
    if (command === "modelPicker.previousProvider" || command === "modelPicker.nextProvider") {
      event.preventDefault();
      event.stopPropagation();
      if (availableAgents.length <= 1) return;
      const index = selectedAgent ? availableAgents.indexOf(selectedAgent) : -1;
      const direction = command === "modelPicker.nextProvider" ? 1 : -1;
      const nextIndex =
        index < 0
          ? direction === 1
            ? 0
            : availableAgents.length - 1
          : (index + direction + availableAgents.length) % availableAgents.length;
      const next = availableAgents[nextIndex]!;
      handleSelectAgent(next);
      announce(next.label, "model-picker");
      return;
    }
    const jumpIndex = modelPickerJumpIndexFromCommand(command ?? "");
    if (jumpIndex === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const targetModelKey = modelJumpModelKeys[jumpIndex];
    if (!targetModelKey) {
      return;
    }
    const model = parseModelPickerModelKey(targetModelKey);
    if (!model) {
      return;
    }
    const selectedSlug = handleModelSelect(model.slug, model.instanceId);
    if (selectedSlug === null) return;
    const name = flatModels.find(
      (item) => item.slug === selectedSlug && item.instanceId === model.instanceId,
    )?.name;
    announce(`Model: ${name ?? selectedSlug}`, "model-picker");
  };

  const onPickerKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    const goBack =
      canGoBack &&
      (event.key === "Escape" ||
        (event.target === searchInputRef.current &&
          searchQuery.length === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          (event.key === "Backspace" || event.key === "ArrowLeft")));
    if (goBack || (event.key === "Escape" && onRequestClose)) {
      event.preventDefault();
      event.stopPropagation();
      if (goBack) returnToAgents();
      else onRequestClose?.();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the popup also contains the composer's separate effort controls
  useLayoutEffect(() => {
    const content = pickerContentRef.current;
    const popup = content?.closest("[data-v9-model-picker-popup]") ?? content;
    const onKeyDown = (event: Event) => onPickerKeyDown(event as KeyboardEvent);
    popup?.addEventListener("keydown", onKeyDown, true);
    return () => popup?.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const toggleShortcutHint = shortcutLabelForCommand(keybindings, "modelPicker.toggle");

  return (
    <>
      <WindowKeyDownListener onKeyDown={onWindowKeyDown} />
      <div
        ref={pickerContentRef}
        className={cn(
          "relative flex w-full min-w-0 flex-col overflow-hidden",
          showCascadingEffortColumn && "max-w-[calc(100vw-2rem)]",
        )}
        data-model-picker-content="true"
      >
        <Combobox<string, boolean>
          inline
          items={allItemKeys}
          filteredItems={filteredItemKeys}
          filter={null}
          autoHighlight
          open
          virtualized
          multiple={onToggleModel !== undefined}
          value={onToggleModel ? [...selectedModelKeySet] : activeModelKey}
          onItemHighlighted={(modelKey, eventDetails) => {
            const nextKey = typeof modelKey === "string" ? modelKey : null;
            highlightedModelKeyRef.current = nextKey;
            setHoveredModelKey(nextKey && parseModelPickerModelKey(nextKey) ? nextKey : null);
            if (eventDetails.reason === "keyboard" && eventDetails.index >= 0) {
              void modelListRef.current?.scrollIndexIntoView?.({
                index: eventDetails.index,
                animated: false,
              });
            }
          }}
          onValueChange={(value, details) => {
            const modelKey = Array.isArray(value)
              ? (value.find((key) => !selectedModelKeySet.has(key)) ??
                [...selectedModelKeySet].find((key) => !value.includes(key)))
              : value;
            if (typeof modelKey !== "string") {
              return;
            }
            const legacyInstanceId = parseModelPickerLegacySectionKey(modelKey);
            if (legacyInstanceId) {
              toggleLegacySection(legacyInstanceId);
              return;
            }
            const model = parseModelPickerModelKey(modelKey);
            if (model) {
              handleModelSelect(
                model.slug,
                model.instanceId,
                "shiftKey" in details.event && details.event.shiftKey === true,
              );
            }
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {selectedInstanceId !== "all" && (
              <div className="flex min-w-0 items-center gap-2 px-2 pb-2 text-sm font-medium">
                {canGoBack && (
                  <InlineButton aria-label={uiText("Back to agents")} onClick={returnToAgents}>
                    <ArrowLeftIcon className="size-4" />
                  </InlineButton>
                )}
                <span className="truncate">{selectedAgent?.label ?? uiText("Frequent")}</span>
              </div>
            )}
            <div data-v9-mp-search>
              <V9SearchIcon />
              <ComboboxPrimitive.Input
                ref={searchInputRef}
                data-slot="combobox-input"
                placeholder={uiText("Search models...")}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    (
                      e as typeof e & { preventBaseUIHandler?: () => void }
                    ).preventBaseUIHandler?.();
                    e.stopPropagation();
                    return;
                  }
                  if (showAgents && e.key === "ArrowDown") {
                    e.preventDefault();
                    e.stopPropagation();
                    focusAgentList();
                    return;
                  }
                  if (
                    props.onFocusEffort &&
                    e.key === "ArrowRight" &&
                    !e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey &&
                    e.currentTarget.selectionStart === searchQuery.length
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    const highlighted = highlightedModelKeyRef.current
                      ? parseModelPickerModelKey(highlightedModelKeyRef.current)
                      : null;
                    const pickedNew =
                      highlighted !== null &&
                      highlightedModelKeyRef.current !== activeModelKey &&
                      handleModelSelect(highlighted.slug, highlighted.instanceId) !== null;
                    if (!pickedNew) props.onFocusEffort();
                    return;
                  }
                  if (e.key === "Enter" && highlightedModelKeyRef.current) {
                    (
                      e as typeof e & { preventBaseUIHandler?: () => void }
                    ).preventBaseUIHandler?.();
                    e.preventDefault();
                    e.stopPropagation();
                    const legacyInstanceId = parseModelPickerLegacySectionKey(
                      highlightedModelKeyRef.current,
                    );
                    if (legacyInstanceId) {
                      toggleLegacySection(legacyInstanceId);
                      return;
                    }
                    const model = parseModelPickerModelKey(highlightedModelKeyRef.current);
                    if (model) {
                      handleModelSelect(model.slug, model.instanceId, e.shiftKey);
                    }
                    return;
                  }
                  e.stopPropagation();
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
              />
              {toggleShortcutHint && (
                <span data-v9-mp-search-kbd aria-hidden="true">
                  {toggleShortcutHint}
                </span>
              )}
            </div>

            {showAgents ? (
              <ModelPickerSidebar
                agents={agents}
                showFavorites={hasFavorites}
                onSelectAgent={handleSelectAgent}
                onSelectFavorites={() => handleSelectAgent("favorites")}
              />
            ) : (
              <div
                key={selectedAgent?.key ?? selectedInstanceId}
                data-v9-mp-page={selectedInstanceId === "all" ? undefined : ""}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div
                  className="flex min-h-0 flex-1 items-stretch gap-2 overflow-hidden"
                  onMouseLeave={() => setHoveredModelKey(null)}
                >
                  <div className="min-w-0 flex-1">
                    <ModelPickerList
                      listRef={modelListRef}
                      itemKeys={filteredItemKeys}
                      extraData={modelListExtraData}
                      docked={props.docked === true}
                      renderItem={({ item: modelKey, index }) => {
                        const groupLabel = searchGroupLabels.get(modelKey);
                        if (groupLabel !== undefined) {
                          return (
                            <ComboboxItem
                              key={modelKey}
                              value={modelKey}
                              index={index}
                              disabled
                              hideIndicator
                            >
                              <span className="text-xs font-medium text-muted-foreground">
                                {groupLabel}
                              </span>
                            </ComboboxItem>
                          );
                        }
                        if (legacySection?.key === modelKey) {
                          return (
                            <ComboboxItem
                              hideIndicator
                              index={index}
                              value={modelKey}
                              aria-expanded={legacySection.isExpanded}
                              className="group w-full cursor-pointer"
                            >
                              <span className="text-xs leading-snug text-muted-foreground group-hover:text-foreground group-data-highlighted:text-foreground">
                                {legacySection.isExpanded
                                  ? uiText("Show less")
                                  : uiText("Show more")}
                              </span>
                            </ComboboxItem>
                          );
                        }
                        const model = filteredModelByKey.get(modelKey);
                        if (!model) {
                          return null;
                        }
                        const entry = entryByInstanceId.get(model.instanceId);
                        const quota = quotaByInstanceId.get(model.instanceId) ?? null;
                        const rowMeta = resolveModelPickerRowMeta({
                          quota,
                          tag: modelTagsByKey.get(modelKey),
                          text: uiText,
                        });
                        const tierCount = resolveModelTierCount(entry, model.slug);
                        const disabledReason =
                          getModelDisabledReason?.(model.instanceId, model.slug) ?? null;
                        return (
                          <ModelListRow
                            key={modelKey}
                            index={index}
                            slug={model.slug}
                            name={model.name}
                            subProvider={model.subProvider}
                            instanceId={model.instanceId}
                            driverKind={model.driverKind}
                            providerDisplayName={model.instanceDisplayName}
                            providerAccentColor={model.instanceAccentColor}
                            acpRegistryAgentId={model.acpRegistryAgentId}
                            acpRegistryIconUrl={model.acpRegistryIconUrl}
                            isFavorite={favoritesSet.has(
                              providerModelKey(model.instanceId, model.slug),
                            )}
                            isSelected={
                              selectedModelKeys !== undefined
                                ? selectedModelKeySet.has(modelKey)
                                : modelKey === activeModelKey
                            }
                            favoriteStarOnHover={selectedInstanceId === "favorites" && !isSearching}
                            showInstanceBadge={badgedInstanceIds.has(model.instanceId)}
                            showNewBadge={model.badge === "new"}
                            unavailable={model.isUnavailable === true}
                            jumpLabel={modelJumpLabelByKey.get(modelKey) ?? null}
                            tierCount={tierCount}
                            quotaLabel={rowMeta?.label ?? null}
                            quotaTooltip={rowMeta?.tooltip ?? null}
                            quotaLow={rowMeta?.low ?? false}
                            disabledReason={disabledReason}
                            onToggleFavorite={togglePickerFavorite}
                          />
                        );
                      }}
                    />
                  </div>
                  {showCascadingEffortColumn ? (
                    <CascadingEffortColumn
                      target={cascadingTargetModel}
                      descriptor={cascadingTargetDescriptor}
                      docked={props.docked === true}
                      onPickEffort={handleCascadingEffortPick}
                    />
                  ) : null}
                </div>
                <ModelPickerProviderNotices
                  setupEntries={providerSetupEntries}
                  updateRequiredNotices={updateRequiredNotices}
                  emptyLabel={
                    selectedInstanceId === "favorites" && !isSearching
                      ? uiText("No favorites yet")
                      : workspaceModelsScanning
                        ? uiText("Searching project models...")
                        : uiText("No matching models")
                  }
                  onRequestClose={onRequestClose}
                  onOpenProviderSetup={onOpenProviderSetup}
                />
              </div>
            )}
            {props.listFooter}
          </div>
        </Combobox>
      </div>
    </>
  );
});
