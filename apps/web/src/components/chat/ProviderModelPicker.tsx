import { ChevronDownIcon } from "lucide-react";
import { humanizeModelSlug } from "~/lib/humanizeModelSlug";
import { AgentStatusMark } from "../shell/AgentStatusMark";
import { useUiText } from "~/i18n/useUiText";

import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { formatModelChoiceLabel } from "@t3tools/shared/model";
import { RegistryContext } from "@effect/atom-react";
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { cn } from "~/lib/utils";
import "./composerV9.css";
import "./modelChip.css";
import { GeminiChipIcon, GrokChipIcon } from "./ComposerChipIcons";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { retainedModelWhileProviderLocked } from "./ProviderModelPicker.logic";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ModelEsque, getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { takeOpenTarget, useComposerMenuProps } from "./composerEventScope";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Holds the page still behind the open picker; its lifetime is the popup element's. */
function lockBackgroundScroll(popup: HTMLElement | null) {
  if (!popup) return;
  const { documentElement, body } = document;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) => {
    return (
      target instanceof Element &&
      target.closest(
        "[data-model-picker-content], [data-model-picker-effort], [data-model-picker-option-menu]",
      )
    );
  };
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (event.ctrlKey || shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };

  document.addEventListener("wheel", preventBackgroundWheel, { capture: true, passive: false });
  document.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    document.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    document.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

/** What a docked effort column needs from its picker: the model it serves. */
export const DockedPickerContext = createContext<{ modelLabel: string }>({ modelLabel: "" });

const catalogRefreshAt = new Map<EnvironmentId, number>();

export const ProviderModelPicker = memo(function ProviderModelPicker(props: {
  environmentId: EnvironmentId | null;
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
  activeProviderIconClassName?: string;
  instanceIndicatorBackground?: string;
  size?: ComposerControlSize;
  compact?: boolean;
  isComposerOwned?: boolean;
  splitComposerTrigger?: boolean;
  compactAgentTrigger?: boolean;
  disabled?: boolean;
  terminalOpen?: boolean;
  open?: boolean;
  popupAlign?: "start" | "end";
  triggerClassName?: string;
  triggerLabel?: string;
  showActiveAgent?: boolean;
  triggerAriaLabel?: string;
  onOpenChange?: (open: boolean) => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** Shown after the model name inside the same trigger, such as the effort level. */
  triggerSuffix?: ReactNode;
  /** Names the suffix for the tooltip and screen readers. */
  triggerDetail?: string | null;
  triggerEffortLevel?: number;
  /** Composer shortcuts this trigger answers besides the picker's own. */
  triggerShortcuts?: string;
  /**
   * Docks an effort column beside the list and a footer under both. The popup then stays open
   * until Escape or an outside press, and picking a model moves focus to its levels.
   */
  effortColumn?: ReactNode;
  footer?: ReactNode;
}) {
  const uiText = useUiText();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const [splitPage, setSplitPage] = useState<"model" | "agents">("model");
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    const now = Date.now();
    const last = catalogRefreshAt.get(environmentId);
    if (last !== undefined && now - last < 60_000) return;
    catalogRefreshAt.set(environmentId, now);
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models on open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isMenuOpen) refreshModelCatalog();
  }, [isMenuOpen]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [workspace, setWorkspace] = useState<Element>();
  const popupRef = useRef<HTMLDivElement | null>(null);
  // Touch opens on the popup itself so the on-screen keyboard stays down until the search is tapped.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const size = props.size ?? "sm";
  const docked = props.effortColumn !== undefined;

  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;

  const activeInstanceId = props.activeInstanceId;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      entry: activeEntry,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" ||
    activeEntry?.driverKind === "antigravity" ||
    activeEntry?.driverKind === "codex"
      ? undefined
      : selectedInstanceOptions[0]);
  const useChip = Boolean(
    props.isComposerOwned &&
    (!props.splitComposerTrigger || props.compact) &&
    !props.showActiveAgent &&
    !props.selectedModels &&
    !props.triggerLabel,
  );
  const chipProvider = activeEntry?.driverKind;
  const modelSlug = selectedModel?.slug ?? props.model;
  const ChipIcon =
    /(?:^|\/)gemini(?:[- .]|$)/i.test(modelSlug) ||
    (chipProvider === "antigravity" && /^Gemini\b/.test(selectedModel?.name ?? ""))
      ? GeminiChipIcon
      : chipProvider === "grok" || /(?:^|\/)grok(?:[- .]|$)/i.test(modelSlug)
        ? GrokChipIcon
        : null;
  const triggerTitle = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL
      ? uiText("Choose model")
      : props.model
        ? formatModelChoiceLabel(humanizeModelSlug(props.model) ?? props.model)
        : uiText("Choose model");
  const triggerLabel = selectedModel
    ? selectedModel.isUnavailable
      ? uiText("{model} (Unavailable)", { model: getDisplayModelName(selectedModel) })
      : getDisplayModelName(selectedModel)
    : triggerTitle;
  const showInstanceBadge =
    activeEntry !== null && shouldShowInstanceBadge(activeEntry, props.instanceEntries);

  const accountNumber =
    useChip && !props.splitComposerTrigger && showInstanceBadge
      ? props.instanceEntries
          .filter((entry) => entry.driverKind === activeEntry.driverKind)
          .findIndex((entry) => entry.instanceId === activeEntry.instanceId) + 1
      : 0;
  const shortTitle = useChip
    ? triggerTitle.replace(/^Claude[ -]+/i, "").replace(/\s+(?:Preview|Latest)$/i, "")
    : triggerTitle;
  const shortCharacters = Array.from(shortTitle);
  const splitLongName = shortCharacters.length > 18;

  const setIsMenuOpen = (open: boolean) => {
    props.onOpenChange?.(open);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  /**
   * Focuses the selected reasoning level, else the first level. With `rows: "any"` it falls back
   * to the column's first enabled option. False when nothing took focus.
   */
  const focusEffort = (rows: "levels" | "any") => {
    const column = popupRef.current?.querySelector("[data-model-picker-effort]");
    const level =
      column?.querySelector<HTMLElement>('[data-effort-slider]:not([aria-disabled="true"])') ??
      column?.querySelector<HTMLElement>(
        '[data-effort-level][aria-checked="true"]:not(:disabled)',
      ) ??
      column?.querySelector<HTMLElement>("[data-effort-level]:not(:disabled)");
    // No aria-checked here: an On switch is checked but is not where focus belongs.
    const row =
      level ??
      (rows === "any"
        ? column?.querySelector<HTMLElement>("[data-effort-row]:not(:disabled)")
        : null);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return row != null;
  };
  const openTarget = (target: "effort" | "permissions") => {
    if (target === "effort") {
      focusEffort("any");
      return;
    }
    const checkedPermission = popupRef.current?.querySelector<HTMLButtonElement>(
      '[data-composer-permission-option][aria-checked="true"]',
    );
    if (checkedPermission) {
      checkedPermission.focus({ preventScroll: true });
      return;
    }
    popupRef.current
      ?.querySelector<HTMLButtonElement>("[data-composer-permissions-trigger]")
      ?.click();
  };

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    if (props.disabled) return;
    props.onInstanceModelChange(instanceId, model);
    if (!docked) {
      setIsMenuOpen(false);
      return;
    }
    // The column renders the new model's levels on commit.
    window.requestAnimationFrame(() => focusEffort("levels"));
  };

  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      entry,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    const baseLabel = model
      ? getTriggerDisplayModelName(model, entry?.driverKind)
      : formatModelChoiceLabel(humanizeModelSlug(selection.model) ?? selection.model);
    const baseFullLabel = model ? getDisplayModelName(model) : baseLabel;
    return {
      ...selection,
      entry,
      label: model?.isUnavailable
        ? uiText("{model} (Unavailable)", { model: baseLabel })
        : baseLabel,
      fullLabel: model?.isUnavailable
        ? uiText("{model} (Unavailable)", { model: baseFullLabel })
        : baseFullLabel,
    };
  });
  const multipleBaseLabel = selectedEntries
    ?.slice(0, 2)
    .map((selection) => selection.label)
    .join(", ");
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? uiText("Choose models")
      : selectedEntries.length > 2
        ? uiText("{models}, {count} more", {
            models: multipleBaseLabel ?? "",
            count: selectedEntries.length - 2,
          })
        : multipleBaseLabel
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") || uiText("Choose models")
    : undefined;
  const triggerTooltipContent = [
    useChip ? activeEntry?.displayName : null,
    accountNumber > 0 ? uiText("Account {number}", { number: accountNumber }) : null,
    props.triggerLabel ?? allModelNames ?? triggerLabel,
    props.triggerDetail ?? null,
    shortcutLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const triggerText =
    props.triggerLabel ??
    (props.showActiveAgent && activeEntry
      ? `${activeEntry.displayName} · ${multipleLabel ?? triggerTitle}`
      : (multipleLabel ?? triggerTitle));
  const triggerTextProps = {
    className: cn(
      "min-w-0 overflow-hidden truncate",
      // The split trigger gives up its option summary (which grows from zero) before the model name.
      !props.splitComposerTrigger && "flex-1",
      // Long names such as "Fusion (Claude Opus 5.5 Medium + SWE-2 High)" would push the composer.
      props.isComposerOwned && "max-w-56",
    ),
    "data-chat-provider-model-picker-label": "true",
  } as const;

  const initialPage = props.splitComposerTrigger ? splitPage : "auto";
  const picker = (
    <ModelPickerContent
      searchInputRef={searchInputRef}
      environmentId={props.environmentId}
      workspaceCwd={props.workspaceCwd ?? null}
      activeInstanceId={activeInstanceId}
      groupCodexAccounts={props.groupCodexAccounts ?? false}
      model={props.model}
      {...(props.selectedModels !== undefined ? { selectedModels: props.selectedModels } : {})}
      {...(props.onToggleModel
        ? {
            onToggleModel: (instanceId: ProviderInstanceId, model: string) => {
              if (!props.disabled) props.onToggleModel?.(instanceId, model);
            },
          }
        : {})}
      lockedProvider={props.lockedProvider}
      lockedContinuationGroupKey={props.lockedContinuationGroupKey ?? null}
      instanceEntries={props.instanceEntries}
      {...(props.keybindings ? { keybindings: props.keybindings } : {})}
      modelOptionsByInstance={props.modelOptionsByInstance}
      terminalOpen={props.terminalOpen ?? false}
      onRequestClose={() => setIsMenuOpen(false)}
      {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
      getModelDisabledReason={(instanceId, model) =>
        props.disabled
          ? uiText("Model picker is disabled")
          : (props.getModelDisabledReason?.(instanceId, model) ?? null)
      }
      onInstanceModelChange={handleInstanceModelChange}
      initialPage={initialPage}
      {...(docked
        ? {
            docked,
            onFocusEffort: () => void focusEffort("any"),
            // Inside the fixed height, so switching to or from a ChatGPT plan never resizes it.
            ...(props.selectedModels === undefined
              ? { listFooter: <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} /> }
              : {}),
          }
        : {})}
    />
  );

  return (
    <Popover
      open={isMenuOpen}
      onOpenChange={(open, details) => {
        if (props.disabled) {
          setIsMenuOpen(false);
          return;
        }
        if (open && props.splitComposerTrigger) {
          setSplitPage(details.trigger === triggerRef.current ? "model" : "agents");
        }
        setIsMenuOpen(open);
      }}
      onOpenChangeComplete={(open) => {
        const target = takeOpenTarget(triggerRef.current);
        if (open && docked && target) openTarget(target);
      }}
    >
      {props.splitComposerTrigger && activeEntry ? (
        <PopoverTrigger
          render={
            <ComposerControl
              size="xs"
              disabled={props.disabled}
              aria-label={uiText("Choose agent")}
              className="order-first h-7 min-w-12 shrink gap-1.5 rounded-md px-1.5 text-stardust-body"
            />
          }
        >
          <AgentStatusMark
            driverKind={activeEntry.driverKind}
            displayName={activeEntry.displayName}
            status="idle"
            className="size-4"
          />
          {!props.compactAgentTrigger ? (
            <span className="max-w-24 truncate">{activeEntry.displayName}</span>
          ) : null}
          <ChevronDownIcon aria-hidden className="size-3" />
        </PopoverTrigger>
      ) : null}
      <PopoverTrigger
        render={
          <ComposerControl
            ref={(trigger) => {
              triggerRef.current = trigger;
              if (trigger && docked && props.isComposerOwned) {
                setWorkspace(trigger.closest('[data-slot="workspace-main-shell"]') ?? undefined);
              }
            }}
            title={useChip || props.splitComposerTrigger ? triggerTooltipContent : undefined}
            data-stardust-model-chip={useChip || undefined}
            aria-description={useChip ? triggerTooltipContent : undefined}
            aria-label={[
              props.triggerAriaLabel ??
                props.triggerLabel ??
                (props.showActiveAgent ? triggerText : (allModelNames ?? triggerLabel)),
              props.triggerDetail ?? null,
            ]
              .filter(Boolean)
              .join(", ")}
            size={size}
            data-chat-provider-model-picker="true"
            data-v9-unified-model-btn={
              props.isComposerOwned && !props.splitComposerTrigger ? "true" : undefined
            }
            data-composer-shortcut={props.triggerShortcuts}
            onClick={(event) => {
              if (!isMenuOpen || !docked) return;
              const target = takeOpenTarget(triggerRef.current);
              if (!target) return;
              // A shortcut aimed at the open picker moves within it instead of closing it.
              (
                event as typeof event & { preventBaseUIHandler?: () => void }
              ).preventBaseUIHandler?.();
              openTarget(target);
            }}
            className={cn(
              "min-w-0 shrink justify-between whitespace-nowrap",
              props.compact
                ? "max-w-42 shrink-0"
                : !props.isComposerOwned && "max-w-48 sm:max-w-56",
              props.splitComposerTrigger && "ms-auto h-7 rounded-md px-1.5 text-stardust-body",
              props.triggerClassName,
            )}
            disabled={props.disabled}
          />
        }
      >
        <span
          className={cn("flex min-w-0 flex-1 items-center", size === "xs" ? "gap-1" : "gap-1.5")}
        >
          {selectedEntries && props.triggerLabel === undefined ? (
            <span
              data-chat-provider-model-picker-icon
              className="flex shrink-0 items-center -space-x-1"
              aria-hidden="true"
            >
              {selectedEntries
                .slice(0, 3)
                .map((selection) =>
                  selection.entry ? (
                    <ProviderInstanceIcon
                      key={`${selection.instanceId}:${selection.model}`}
                      driverKind={selection.entry.driverKind}
                      displayName={selection.entry.displayName}
                      accentColor={selection.entry.accentColor}
                      acpRegistryAgentId={selection.entry.acpRegistryAgentId}
                      acpRegistryIconUrl={selection.entry.acpRegistryIconUrl}
                      className="size-4 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
                      iconClassName="size-4"
                    />
                  ) : null,
                )}
              {selectedEntries.length > 3 ? (
                <span className="relative z-30 flex size-4 items-center justify-center rounded-full bg-(--chat-composer-glass-surface,var(--background)) text-3xs ring-2 ring-(--chat-composer-glass-surface,var(--background))">
                  +{selectedEntries.length - 3}
                </span>
              ) : null}
            </span>
          ) : activeEntry && props.triggerLabel === undefined && !props.splitComposerTrigger ? (
            // Narrow compacted composers hide the provider icon before truncating the name.
            <span
              data-chat-provider-model-picker-icon
              data-v9-logo-chip={props.isComposerOwned ? "" : undefined}
              data-size={props.isComposerOwned ? "trigger" : undefined}
              className={props.isComposerOwned ? undefined : "contents"}
            >
              {useChip && ChipIcon ? (
                <ChipIcon className="size-[15px]" />
              ) : (
                <ProviderInstanceIcon
                  driverKind={activeEntry.driverKind}
                  displayName={activeEntry.displayName}
                  accentColor={activeEntry.accentColor}
                  acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                  acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                  showBadge={showInstanceBadge && !useChip}
                  className={props.isComposerOwned ? "size-3.5" : "size-4"}
                  iconClassName={cn(
                    props.isComposerOwned ? "size-3.5" : "size-4",
                    props.activeProviderIconClassName,
                  )}
                  indicatorBackground={
                    props.isComposerOwned
                      ? "var(--v9-logo-bg)"
                      : (props.instanceIndicatorBackground ?? "var(--contrast-input)")
                  }
                  badgeClassName={cn(
                    "right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs",
                    size === "xs" && "shadow-none",
                  )}
                />
              )}
              {accountNumber > 0 ? (
                <span aria-hidden data-model-account-number>
                  {accountNumber}
                </span>
              ) : null}
            </span>
          ) : null}
          {useChip ? (
            <span data-model-chip-copy data-chat-provider-model-picker-label="true">
              <span className="sr-only">{shortTitle}</span>
              <span aria-hidden data-model-chip-middot>
                {splitLongName ? shortCharacters.slice(0, -7).join("") : shortTitle}
              </span>
              {splitLongName ? (
                <span aria-hidden data-model-chip-tail>
                  {shortCharacters.slice(-7).join("")}
                </span>
              ) : null}
              {props.triggerEffortLevel !== undefined ? (
                <span data-model-effort-track aria-hidden>
                  {[0, 1, 2, 3, 4].map((level) => (
                    <i key={level} data-filled={level <= props.triggerEffortLevel! || undefined} />
                  ))}
                </span>
              ) : null}
            </span>
          ) : props.isComposerOwned ? (
            <span {...triggerTextProps}>{triggerText}</span>
          ) : (
            <SharedTooltipTrigger
              render={<span {...triggerTextProps} />}
              label={triggerTooltipContent}
            >
              {triggerText}
            </SharedTooltipTrigger>
          )}
          {props.splitComposerTrigger && !props.compact && props.triggerDetail ? (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              · {props.triggerDetail}
            </span>
          ) : (
            props.triggerSuffix
          )}
          {props.splitComposerTrigger ? (
            <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
          ) : null}
          {selectedModel?.isUnavailable && !selectedEntries && props.triggerLabel === undefined ? (
            <Badge variant="outline" size="sm">
              {uiText("Unavailable")}
            </Badge>
          ) : null}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        // Switching split triggers replaces the focused list and its keyboard listeners together.
        key={initialPage}
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
        ref={(popup) => {
          popupRef.current = popup;
          const unlock = lockBackgroundScroll(popup);
          return () => {
            popupRef.current = null;
            unlock?.();
          };
        }}
        initialFocus={() => {
          if (isCoarsePointer) return popupRef.current;
          const sidebar = popupRef.current?.querySelector("[data-model-picker-sidebar]");
          return (
            sidebar?.querySelector<HTMLButtonElement>(
              'button[aria-pressed="true"]:not(:disabled)',
            ) ??
            sidebar?.querySelector<HTMLButtonElement>("button:not(:disabled)") ??
            searchInputRef.current
          );
        }}
        align={props.popupAlign ?? "start"}
        data-v9-model-picker-popup
        data-align={props.popupAlign ?? "start"}
        // Docked, the popup opens above the composer and slides over it when that space is short,
        // so a short window gets its full height (Floating UI sizes to the viewport) instead of a sliver.
        {...(docked
          ? {
              side: "top" as const,
              sideOffset: 10,
              collisionBoundary: workspace,
              collisionAvoidance: { side: "shift", align: "shift" } as const,
            }
          : {})}
        className="before:hidden"
        padding="none"
        touchBackdrop
      >
        {props.effortColumn ? (
          <DockedPickerContext value={{ modelLabel: triggerTitle }}>
            <div data-v9-picker-stack className="max-h-(--available-height)">
              {picker}
              <div
                data-model-picker-effort
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" || event.altKey || event.ctrlKey || event.metaKey)
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  searchInputRef.current?.focus();
                }}
              >
                {props.effortColumn}
              </div>
              {props.footer}
            </div>
          </DockedPickerContext>
        ) : (
          <div data-v9-picker-stack>{picker}</div>
        )}
        {props.selectedModels === undefined && !docked ? (
          <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});
