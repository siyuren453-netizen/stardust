import "./stardustWordmark.css";
import { StardustMark } from "./StardustMark";
import { useUiText } from "~/i18n/useUiText";

import { ArrowLeftIcon, ArrowRightIcon, BookmarkIcon, PanelLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { memo } from "react";
import { useNavigateToMainApp } from "./mainAppLocation";
import { Link, useLocation } from "@tanstack/react-router";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";

import { useAtomValue } from "@effect/atom-react";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";

import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Button } from "../ui/button";
import { SidebarFooter, useSidebar, useSidebarVisibility } from "../ui/sidebar";
import {
  SidebarProviderUpdatePillView,
  useSidebarProviderUpdatePill,
} from "./SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdateEverythingDialog,
  SidebarUpdatePillItem,
  useSidebarUpdateControl,
} from "./SidebarUpdatePill";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ActiveWaitsBar } from "../../custom/ActiveWaitsBar";
import { BuildProgressCard } from "../../custom/BuildProgressCard";
import { QuickPromptsPopover } from "../../custom/QuickPromptsPopover";
import { useCustomText } from "../../custom/i18n/customText";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
  showQuickPrompts = true,
  showBrandMark = true,
}: {
  isElectron: boolean;
  showQuickPrompts?: boolean;
  showBrandMark?: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const uiText = useUiText();
  const customT = useCustomText();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { open, isMobile, toggleSidebar } = useSidebar();
  const isUsage = useLocation({ select: (location) => location.pathname === "/usage" });
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;
  const toggleShortcut = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen: isUsage },
  });
  const toggleLabel = open
    ? toggleShortcut
      ? uiText("Collapse thread sidebar ({shortcut})", { shortcut: toggleShortcut })
      : uiText("Collapse thread sidebar")
    : toggleShortcut
      ? uiText("Expand thread sidebar ({shortcut})", { shortcut: toggleShortcut })
      : uiText("Expand thread sidebar");
  const actionButtonVariant = backdropVariant !== null ? "media-navigation" : "ghost-muted";
  return (
    <div
      className={cn(
        "shell-brand",
        isElectron && "drag-region",
        isMobile && "wco:[--sidebar-header-right-inset:var(--workspace-native-controls-inset)]",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <SidebarBrand onBackdrop={backdropVariant !== null} showBrandMark={showBrandMark} />
      {pillLabel && (
        <span data-environment-identification="pill" className="shell-stage-chip">
          {pillLabel}
        </span>
      )}
      {isElectron || showQuickPrompts ? (
        <div className="shell-brand-extras">
          {isElectron && (
            <>
              <HistoryNavigationButton direction="back" onBackdrop={!!backdropVariant} />
              <HistoryNavigationButton direction="forward" onBackdrop={!!backdropVariant} />
            </>
          )}
          {showQuickPrompts ? (
            <QuickPromptsPopover
              side="bottom"
              align="end"
              trigger={
                <Button
                  size="icon-sm"
                  variant={actionButtonVariant}
                  aria-label={customT("Quick prompts")}
                  data-sidebar-header-action="quick-prompts"
                >
                  <BookmarkIcon />
                </Button>
              }
            />
          ) : null}
        </div>
      ) : null}
      <SharedTooltipTrigger
        side="bottom"
        label={toggleLabel}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant={actionButtonVariant}
            aria-label={toggleLabel}
            data-sidebar="trigger"
            data-slot="sidebar-header-collapse"
            onClick={toggleSidebar}
          />
        }
      >
        <PanelLeftIcon />
      </SharedTooltipTrigger>
    </div>
  );
});
function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt("Go back") : gt("Go forward");
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className={cn(
            "[-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant={onBackdrop ? "media-navigation" : "ghost-muted"}
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarBrand({
  onBackdrop,
  showBrandMark = true,
}: {
  onBackdrop: boolean;
  showBrandMark?: boolean;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const goHome = useNavigateToMainApp();
  return (
    <Link
      aria-label={gt("Stardust home")}
      className={cn(
        "relative z-10 flex h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-lg px-1.5 outline-hidden ring-ring transition-colors duration-(--motion-hover) [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset",
        onBackdrop ? "text-white hover:bg-white/10" : "text-foreground hover:bg-(--glimmer-hover)",
      )}
      onClick={(event) => {
        event.preventDefault();
        if (isMobile) setOpenMobile(false);
        void goHome();
      }}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} showBrandMark={showBrandMark} />
    </Link>
  );
}
function SidebarBrandMark({
  onBackdrop,
  showBrandMark = true,
}: {
  onBackdrop: boolean;
  showBrandMark?: boolean;
}) {
  const uiText = useUiText();
  return (
    <span
      data-stardust-wordmark
      data-on-backdrop={onBackdrop || undefined}
      className="inline-flex items-center gap-1.5 text-sm leading-5 font-semibold tracking-wide"
    >
      {showBrandMark ? <StardustMark tone="neutral" className="shell-brand-mark" /> : null}
      <span data-stardust-label="" className="whitespace-nowrap">
        {uiText("Glimmer")}
      </span>
    </span>
  );
}
export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  archiveSlot: _archiveSlot,
  stickyProjectsSlot: _stickyProjectsSlot,
}: {
  archiveSlot?: ReactNode;
  stickyProjectsSlot?: ReactNode;
}) {
  const sidebarVisible = useSidebarVisibility();
  const providerUpdatePill = useSidebarProviderUpdatePill();
  const updateControl = useSidebarUpdateControl();
  const hasTransientNotices =
    providerUpdatePill.displayedView !== null ||
    updateControl.hasActiveNotice ||
    updateControl.hasArchitectureWarning;

  return (
    <>
      {hasTransientNotices || sidebarVisible ? (
        <SidebarFooter className="empty:hidden [&:not(:has(*))]:hidden">
          <SidebarProviderUpdatePillView pill={providerUpdatePill} />
          <SidebarUpdateArchitectureWarning />
          <SidebarUpdatePillItem control={updateControl} />
          {sidebarVisible ? (
            <>
              <ActiveWaitsBar />
              <BuildProgressCard />
            </>
          ) : null}
          <SidebarThreadUndoNotice />
        </SidebarFooter>
      ) : null}
      <SidebarUpdateEverythingDialog control={updateControl} />
    </>
  );
});
