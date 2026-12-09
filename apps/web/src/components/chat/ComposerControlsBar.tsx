import { createPortal } from "react-dom";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { composerFloatingLayerProps } from "./composerEventScope";
import type { ChatComposerProps } from "./ChatComposer";
import type { PromptUltrathink } from "./TraitsPicker";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { type AppModelOption } from "../../modelSelection";
import { useGT } from "gt-react";
import { useUiText } from "~/i18n/useUiText";
import { ChevronDownIcon, CircleAlertIcon } from "lucide-react";
import { ComposerControl } from "./ComposerControl";
import { ComposerModelPicker, type RuntimeModeOption } from "./ComposerFooterControls";
import {
  type EnvironmentId,
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
} from "@t3tools/contracts";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { cn } from "~/lib/utils";
import { resolveComposerTraitsInput } from "./composerProviderState";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import type { useComposerProviderModel } from "./useComposerProviderModel";

/**
 * The composer model & runtime-mode controls. In Direction A, the model picker
 * (housing permissions and run-mode options inside its popover) portals into the
 * session header or new-session model slot, keeping the composer footer minimal.
 */
const MODEL_TRIGGER_STATES = "data-popup-open:bg-accent data-popup-open:text-foreground";

export function ComposerControlsBar(props: {
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  routeKind: ChatComposerProps["routeKind"];
  routeThreadRef: ChatComposerProps["routeThreadRef"];
  draftId: ChatComposerProps["draftId"];
  selectedProvider: ProviderDriverKind;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  selectedProviderModels: ServerProvider["models"];
  composerModelOptions: ReturnType<typeof useComposerProviderModel>["composerModelOptions"];
  reportedModelSelection: ChatComposerProps["reportedModelSelection"];
  promptUltrathink: PromptUltrathink;
  onPromptEdit: (edit: (prompt: string) => string) => void;
  effortDisplay: EffortDisplay;
  /** The strip under a new thread names the permissions, so the row does not repeat them. */
  permissionsShownInStrip: boolean;
  desktopConversation?: boolean | undefined;
  assistantComposerMode?: boolean | undefined;
  compactFooter?: boolean | undefined;
  headerModelHost?: HTMLElement | null | undefined;
  hideFooterControls?: boolean | undefined;
  compatibleRuntimeMode: RuntimeMode;
  defaultRuntimeMode: RuntimeMode | undefined;
  compatibleRuntimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  composerControlsCollapsed: boolean;
  composerControlsHidden: boolean;
  restingHiddenBlockCount: number;
  iconOnlyBlockCount: number;
  showProviderUnavailable: boolean;
  providerSetupInstanceId: ProviderInstanceId | undefined;
  onOpenProviderSetup: ChatComposerProps["onOpenProviderSetup"];
  providerCatalogPending: boolean;
  isSendBusy: boolean;
  multipleModelsEnabled: boolean;
  multipleModelSelections: ChatComposerProps["multipleModelSelections"];
  onMultipleModelSelectionsChange: ChatComposerProps["onMultipleModelSelectionsChange"];
  selectedModelSelection: ModelSelection;
  onProviderModelSelect: ChatComposerProps["onProviderModelSelect"];
  activeThreadModelSelection: ChatComposerProps["activeThreadModelSelection"];
  selectedModelForPickerWithCustomFallback: string;
  lockedProvider: ChatComposerProps["lockedProvider"];
  lockedContinuationGroupKey: string | null;
  providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings: ChatComposerProps["keybindings"];
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  terminalOpen: boolean;
  modelPickerOpen: boolean;
  onModelPickerOpenChange: (open: boolean) => void;
  modelPickerIconClassName: string | undefined;
  getModelDisabledReason: ChatComposerProps["getModelDisabledReason"];
}) {
  const {
    environmentId,
    routeKind,
    routeThreadRef,
    draftId,
    selectedProvider,
    selectedInstanceId,
    selectedModel,
    selectedProviderModels,
    composerModelOptions,
    reportedModelSelection,
    promptUltrathink,
    onPromptEdit,
    compatibleRuntimeMode,
    compatibleRuntimeModeOptions,
    handleRuntimeModeChange,
    composerControlsCollapsed,
    showProviderUnavailable,
    providerSetupInstanceId,
    onOpenProviderSetup,
    providerCatalogPending,
    isSendBusy,
    multipleModelsEnabled,
    multipleModelSelections,
    onMultipleModelSelectionsChange,
    selectedModelSelection,
    onProviderModelSelect,
    activeThreadModelSelection,
    selectedModelForPickerWithCustomFallback,
    lockedProvider,
    lockedContinuationGroupKey,
    providerInstanceEntries,
    keybindings,
    modelOptionsByInstance,
    terminalOpen,
    modelPickerOpen,
    onModelPickerOpenChange,
    modelPickerIconClassName,
    getModelDisabledReason,
    headerModelHost,
    hideFooterControls,
    assistantComposerMode,
  } = props;
  const controlSize =
    headerModelHost || assistantComposerMode || composerControlsCollapsed ? "xs" : "sm";
  const gt = useGT();
  const uiText = useUiText();
  const isDirectionAModelPill = Boolean(headerModelHost || assistantComposerMode);
  const isNewSessionModelSlot = Boolean(
    headerModelHost?.hasAttribute("data-new-session-model-slot"),
  );
  const applyThreadModelPick = useApplyThreadModelPick();
  const applyRouteThreadModelPick = useStableCallback(() => applyThreadModelPick(routeThreadRef));
  const traitsInput = resolveComposerTraitsInput({
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server"
      ? { threadRef: routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    reportedModelSelection,
    promptUltrathink,
    onPromptEdit,
  });
  const effort = describeComposerEffort(traitsInput, props.effortDisplay, controlSize, true);
  const splitDesktopTrigger = Boolean(
    !headerModelHost &&
    props.desktopConversation &&
    !composerControlsCollapsed &&
    !props.compactFooter,
  );
  const accounts = splitDesktopTrigger
    ? providerInstanceEntries.filter(
        (entry) => entry.driverKind === selectedProvider && entry.enabled,
      )
    : [];
  const activeAccount = accounts.find((entry) => entry.instanceId === selectedInstanceId);
  const accountPicker =
    activeAccount && accounts.length > 1 ? (
      <Menu>
        <MenuTrigger
          render={
            <ComposerControl
              size="xs"
              className="h-7 min-w-0 gap-1.5 rounded-md px-1.5 text-stardust-body"
            />
          }
          aria-label={gt("Account {name}", { name: activeAccount.displayName })}
        >
          <span className="max-w-20 truncate">{activeAccount.displayName}</span>
          <ChevronDownIcon aria-hidden className="size-3" />
        </MenuTrigger>
        <MenuPopup
          side={headerModelHost ? "bottom" : "top"}
          align="end"
          {...composerFloatingLayerProps}
        >
          {accounts.map((entry) => {
            const reason = getModelDisabledReason?.(entry.instanceId, selectedModel);
            return (
              <MenuItem
                key={entry.instanceId}
                disabled={
                  Boolean(reason) ||
                  !entry.isAvailable ||
                  !entry.models.some((model) => model.slug === selectedModel)
                }
                title={reason ?? undefined}
                onClick={() => onProviderModelSelect(entry.instanceId, selectedModel)}
              >
                {entry.displayName}
              </MenuItem>
            );
          })}
        </MenuPopup>
      </Menu>
    ) : null;
  // Permissions and run/effort options live inside the model picker popover; no amber badge outside.
  const directionAEffortLabel =
    isDirectionAModelPill && !isNewSessionModelSlot && effort.effortLabel
      ? uiText(effort.effortLabel)
      : null;
  const composerModelPicker = (
    <ComposerModelPicker
      triggerSuffix={isDirectionAModelPill ? null : effort.suffix}
      triggerDetail={effort.detail}
      directionAPill={isDirectionAModelPill}
      directionAEffortLabel={directionAEffortLabel}
      {...(isDirectionAModelPill || effort.level === undefined
        ? {}
        : { triggerEffortLevel: effort.level })}
      triggerShortcuts="composer.effort composer.mode"
      effortColumn={<ComposerEffortColumn traits={traitsInput} />}
      footer={
        <ComposerPickerFooter
          traits={traitsInput}
          runtimeMode={compatibleRuntimeMode}
          runtimeModeOptions={compatibleRuntimeModeOptions}
          onRuntimeModeChange={handleRuntimeModeChange}
        />
      }
      environmentId={environmentId}
      workspaceCwd={props.workspaceCwd}
      compact={false}
      isComposerOwned
      splitComposerTrigger={splitDesktopTrigger}
      popupSide={headerModelHost ? "bottom" : "top"}
      popupAlign={
        headerModelHost
          ? "end"
          : assistantComposerMode || composerControlsCollapsed
            ? "start"
            : "end"
      }
      disabled={providerCatalogPending || isSendBusy}
      multipleModelsEnabled={multipleModelsEnabled}
      multipleModelSelections={multipleModelSelections}
      onMultipleModelSelectionsChange={onMultipleModelSelectionsChange}
      selectedModelSelection={selectedModelSelection}
      onProviderModelSelect={onProviderModelSelect}
      groupCodexAccounts
      activeInstanceId={
        providerCatalogPending
          ? (activeThreadModelSelection?.instanceId ?? selectedInstanceId)
          : selectedInstanceId
      }
      model={
        providerCatalogPending
          ? (activeThreadModelSelection?.model ?? selectedModelForPickerWithCustomFallback)
          : selectedModelForPickerWithCustomFallback
      }
      lockedProvider={lockedProvider}
      lockedContinuationGroupKey={lockedContinuationGroupKey}
      instanceEntries={providerInstanceEntries}
      keybindings={keybindings}
      modelOptionsByInstance={modelOptionsByInstance}
      size={controlSize}
      triggerClassName={cn(
        "group/model-trigger",
        headerModelHost || assistantComposerMode
          ? "a-model-btn max-w-64"
          : props.desktopConversation && "max-w-64",
        MODEL_TRIGGER_STATES,
        composerControlsCollapsed ? "min-w-13 shrink text-xs!" : "min-w-13 shrink",
      )}
      terminalOpen={terminalOpen}
      open={modelPickerOpen}
      instanceIndicatorBackground={
        headerModelHost
          ? "var(--card)"
          : composerControlsCollapsed
            ? "color-mix(in srgb, var(--chat-composer-glass-surface) var(--glass-opacity), transparent)"
            : "var(--contrast-input)"
      }
      {...(modelPickerIconClassName
        ? { activeProviderIconClassName: modelPickerIconClassName }
        : {})}
      onOpenChange={onModelPickerOpenChange}
      getModelDisabledReason={getModelDisabledReason}
      onOpenProviderSetup={onOpenProviderSetup}
    />
  );

  const controlsNode = showProviderUnavailable ? (
    <ComposerControl
      type="button"
      disabled={!providerSetupInstanceId}
      onClick={() => {
        if (providerSetupInstanceId) {
          onOpenProviderSetup(providerSetupInstanceId);
        }
      }}
      data-chat-provider-unavailable="true"
      className="shrink-0"
    >
      <CircleAlertIcon className="size-4" />
      {providerSetupInstanceId ? gt("Open provider settings") : gt("No provider available")}
    </ComposerControl>
  ) : (
    <>
      {accountPicker}
      {composerModelPicker}
    </>
  );

  if (headerModelHost) {
    return createPortal(controlsNode, headerModelHost);
  }
  if (hideFooterControls) {
    return null;
  }
  return controlsNode;
}
