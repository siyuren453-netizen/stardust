import "./stardustWordmark.css";
import { StardustMark } from "./StardustMark";
import { useUiText } from "~/i18n/useUiText";
import { useMemoryProposalNotification } from "../settings/useMemoryProposalNotification";

import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BookmarkIcon,
  ChartNoAxesColumnIcon,
  CompassIcon,
  EllipsisIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PanelLeftIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { memo, useState } from "react";
import { useNavigateToMainApp } from "./mainAppLocation";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useEnvironmentIdentificationMode, useLegacySidebarEnabled } from "../../hooks/useSettings";

import { useAtomValue } from "@effect/atom-react";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";

import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
  useSidebarVisibility,
} from "../ui/sidebar";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Separator } from "../ui/separator";
import { Switch } from "../ui/switch";
import { openRecentWork } from "../../workbenchNavigation";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { HistorySyncButton } from "./HistorySyncButton";
import {
  SidebarProviderUpdatePillView,
  useSidebarProviderUpdatePill,
  type SidebarProviderUpdatePillState,
} from "./SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdateCompactNotice,
  SidebarUpdateEverythingDialog,
  SidebarUpdatePillItem,
  useSidebarUpdateControl,
  type SidebarUpdateControlState,
} from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { SidebarStatusGlyph } from "../shell/AgentStatusMark";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ActiveWaitsBar } from "../../custom/ActiveWaitsBar";
import { BuildProgressCard } from "../../custom/BuildProgressCard";
import { QuickPromptsPopover } from "../../custom/QuickPromptsPopover";
import { useCustomText } from "../../custom/i18n/customText";
import { useOrchestratorRoomsText } from "../../custom/i18n/orchestratorRoomsText";
import {
  setCompactSidebar,
  setShowSidebarQuickBar,
  usePersonalPreferences,
} from "../../custom/personalPreferences";
import { setPixelPetEnabled, usePetPreferences } from "../../custom/pet/petPreferences";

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
function SidebarUtilityItem({
  icon,
  label,
  onClick,
  className,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <SidebarMenuItem className={cn("shrink-0", className)}>
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}
const SidebarUtilityMenu = memo(function SidebarUtilityMenu({
  archiveSlot,
  stickyProjectsSlot,
  providerUpdatePill,
  updateControl,
}: {
  archiveSlot?: ReactNode;
  stickyProjectsSlot?: ReactNode;
  providerUpdatePill: SidebarProviderUpdatePillState;
  updateControl: SidebarUpdateControlState;
}) {
  const uiText = useUiText();
  const customT = useCustomText();
  const { t: orchT } = useOrchestratorRoomsText();
  const navigate = useNavigate();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const pullRequestsSupported = usePullRequestsSupported();
  const legacySidebarEnabled = useLegacySidebarEnabled();
  const { compactSidebar, showSidebarQuickBar } = usePersonalPreferences();
  const petPreferences = usePetPreferences();
  const [moreOpen, setMoreOpen] = useState(false);
  useMemoryProposalNotification();
  const issuesSupported = useIssuesSupported();

  const hasUpdateNotice = updateControl.hasActiveNotice;
  const hasProviderNotice = providerUpdatePill.displayedView !== null;
  const hasArchWarning = updateControl.hasArchitectureWarning;
  const hasCompactNotices = hasUpdateNotice || hasProviderNotice || hasArchWarning;
  const showCompactNoticeDot = compactSidebar && hasCompactNotices;
  const hasCompactErrorNotice =
    providerUpdatePill.displayedView?.tone === "error" || updateControl.hasFailure;
  const hasCompactWarningNotice =
    hasArchWarning || providerUpdatePill.displayedView?.tone === "warning";
  const compactNoticeGlyphStatus = hasCompactErrorNotice
    ? "error"
    : hasCompactWarningNotice
      ? "waiting"
      : "unread";
  const moreButtonLabel = showCompactNoticeDot
    ? customT("More actions (updates available)")
    : uiText("More actions");
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };
  const handleUsageClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/usage" });
  };
  const handleOrchestratorClick = () => {
    closeMobileSidebar();
    void navigate({ href: "/orchestrator" });
  };
  const handleRoomsClick = () => {
    closeMobileSidebar();
    void navigate({ href: "/rooms" });
  };
  const handleArchivedClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings/archived" });
  };
  return (
    <SidebarMenu className="flex-row items-center">
      {!compactSidebar && !legacySidebarEnabled && pullRequestsSupported ? (
        <SidebarUtilityItem
          icon={<PullRequestGlyph.pullRequest />}
          label={gt("Pull requests")}
          onClick={handlePullRequestsClick}
        />
      ) : null}
      {!compactSidebar && issuesSupported ? (
        <SidebarUtilityItem
          icon={<IssueGlyph.issue />}
          label={gt("Issues", { $context: "sidebar link to the list of issues" })}
          onClick={handleIssuesClick}
        />
      ) : null}
      {!compactSidebar ? archiveSlot : null}
      <SidebarThreadUndoNotice />
      <SidebarMenuItem className="ml-auto shrink-0">
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger
            render={
              <SidebarMenuButton aria-label={moreButtonLabel} title={moreButtonLabel} size="icon" />
            }
          >
            <EllipsisIcon />
          </PopoverTrigger>
          <PopoverPopup side="top" align="start" width="sm" padding="compact">
            <PopoverTitle>{customT("More tools")}</PopoverTitle>
            {showCompactNoticeDot ? (
              <>
                <div className="mt-2 flex flex-col gap-1.5">
                  <span className="px-1 text-xs font-medium text-muted-foreground">
                    {customT("Updates & notices")}
                  </span>
                  {hasUpdateNotice ? (
                    <SidebarUpdateCompactNotice
                      control={updateControl}
                      onBeforeOpenModal={() => setMoreOpen(false)}
                    />
                  ) : null}
                  {hasProviderNotice ? (
                    <SidebarProviderUpdatePillView
                      pill={providerUpdatePill}
                      onOpenSettings={() => {
                        setMoreOpen(false);
                        closeMobileSidebar();
                      }}
                    />
                  ) : null}
                  {hasArchWarning ? <SidebarUpdateArchitectureWarning /> : null}
                </div>
                <Separator className="my-2" />
              </>
            ) : null}
            <div className="mt-2 flex flex-col gap-0.5">
              {moreOpen ? <BuildProgressCard historyOnly /> : null}
              {isMobile && compactSidebar ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setMoreOpen(false);
                    handleUsageClick();
                  }}
                >
                  <ChartNoAxesColumnIcon />
                  <span>{gt("Usage")}</span>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setMoreOpen(false);
                  handleOrchestratorClick();
                }}
              >
                <CompassIcon />
                <span>{orchT("Master orchestrator")}</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setMoreOpen(false);
                  handleRoomsClick();
                }}
              >
                <MessagesSquareIcon />
                <span>{orchT("Group chat rooms")}</span>
              </Button>
              {legacySidebarEnabled ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setMoreOpen(false);
                    openRecentWork();
                  }}
                >
                  <HistoryIcon />
                  <span>{uiText("Recent and saved for later")}</span>
                </Button>
              ) : null}
              {(compactSidebar || legacySidebarEnabled) && pullRequestsSupported ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setMoreOpen(false);
                    handlePullRequestsClick();
                  }}
                >
                  <PullRequestGlyph.pullRequest />
                  <span>{gt("Pull requests")}</span>
                </Button>
              ) : null}
              {compactSidebar && issuesSupported ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setMoreOpen(false);
                    handleIssuesClick();
                  }}
                >
                  <IssueGlyph.issue />
                  <span>{gt("Issues", { $context: "sidebar link to the list of issues" })}</span>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setMoreOpen(false);
                  handleArchivedClick();
                }}
              >
                <ArchiveIcon />
                <span>{customT("Archived threads")}</span>
              </Button>
              {isMobile && compactSidebar ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setMoreOpen(false);
                    handleSettingsClick();
                  }}
                >
                  <SettingsIcon />
                  <span>{gt("Settings")}</span>
                </Button>
              ) : null}
              <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-muted-foreground">
                <span>{customT("History sync")}</span>
                <HistorySyncButton />
              </div>
              {compactSidebar && stickyProjectsSlot ? (
                <div className="flex items-center px-1 pt-0.5">{stickyProjectsSlot}</div>
              ) : null}
            </div>
            <Separator className="my-2" />
            <div className="flex flex-col gap-2 px-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sidebar-compact-mode-toggle"
                  className="cursor-pointer select-none text-xs text-foreground"
                >
                  {customT("Compact footer")}
                </label>
                <Switch
                  id="sidebar-compact-mode-toggle"
                  size="sm"
                  checked={compactSidebar}
                  onCheckedChange={setCompactSidebar}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sidebar-quick-bar-toggle"
                  className="cursor-pointer select-none text-xs text-foreground"
                >
                  {customT("Top quick bar")}
                </label>
                <Switch
                  id="sidebar-quick-bar-toggle"
                  size="sm"
                  checked={showSidebarQuickBar}
                  onCheckedChange={setShowSidebarQuickBar}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sidebar-pixel-pets-toggle"
                  className="cursor-pointer select-none text-xs text-foreground"
                >
                  {customT("Pixel pets")}
                </label>
                <Switch
                  id="sidebar-pixel-pets-toggle"
                  size="sm"
                  checked={petPreferences.mode !== "off"}
                  onCheckedChange={setPixelPetEnabled}
                />
              </div>
            </div>
          </PopoverPopup>
        </Popover>
        {showCompactNoticeDot ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0.5 right-0.5 inline-flex items-center justify-center rounded-full bg-sidebar p-px"
          >
            <SidebarStatusGlyph status={compactNoticeGlyphStatus} />
          </span>
        ) : null}
      </SidebarMenuItem>
      {!compactSidebar ? <SidebarUpdatePillItem control={updateControl} /> : null}
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  archiveSlot,
  stickyProjectsSlot,
}: {
  archiveSlot?: ReactNode;
  stickyProjectsSlot?: ReactNode;
}) {
  const sidebarVisible = useSidebarVisibility();
  const { compactSidebar } = usePersonalPreferences();
  const providerUpdatePill = useSidebarProviderUpdatePill();
  const updateControl = useSidebarUpdateControl();
  return (
    <SidebarFooter>
      {!compactSidebar ? (
        <>
          <SidebarProviderUpdatePillView pill={providerUpdatePill} />
          <SidebarUpdateArchitectureWarning />
        </>
      ) : null}
      {sidebarVisible ? (
        <>
          <ActiveWaitsBar />
          <BuildProgressCard />
        </>
      ) : null}
      <SidebarUtilityMenu
        archiveSlot={archiveSlot}
        stickyProjectsSlot={stickyProjectsSlot}
        providerUpdatePill={providerUpdatePill}
        updateControl={updateControl}
      />
      <SidebarUpdateEverythingDialog control={updateControl} />
    </SidebarFooter>
  );
});
