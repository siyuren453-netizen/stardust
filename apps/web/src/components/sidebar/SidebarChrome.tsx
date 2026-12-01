import { appBaseName } from "~/branding";
import { platformProfile } from "~/lib/PlatformProfile";
import "./stardustWordmark.css";
import { StardustMark } from "./StardustMark";
import { useUiText } from "~/i18n/useUiText";
import { useUtilityTopbarActive } from "./utilityTopbarContext";
import { useMemoryProposalNotification } from "../settings/useMemoryProposalNotification";

import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BookmarkIcon,
  ChartNoAxesColumnIcon,
  CompassIcon,
  EllipsisIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  PanelLeftCloseIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useEnvironmentIdentificationMode, useLegacySidebarEnabled } from "../../hooks/useSettings";

import { useAtomValue } from "@effect/atom-react";
import { openCommandPalette } from "../../commandPaletteBus";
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
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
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
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { HistorySyncButton } from "./HistorySyncButton";
import { SidebarHostStatusRow } from "./SidebarHostStatusRow";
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
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarQuotaSummaryCard } from "../usage/QuotaTopbar";
import { ActiveWaitsBar } from "../../custom/ActiveWaitsBar";
import { BuildProgressCard } from "../../custom/BuildProgressCard";
import { QuickPromptsPopover } from "../../custom/QuickPromptsPopover";
import { useCustomText } from "../../custom/i18n/customText";
import { useOrchestratorRoomsText } from "../../custom/i18n/orchestratorRoomsText";
import { useOverviewText } from "../../custom/i18n/overviewText";
import {
  setShowOrchestratorInSidebar,
  useMasterOrchestratorState,
} from "../../custom/orchestratorRooms";
import {
  setCompactSidebar,
  setShowSidebarQuickBar,
  usePersonalPreferences,
} from "../../custom/personalPreferences";
import { setPixelPetEnabled, usePetPreferences } from "../../custom/pet/petPreferences";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
  onFocusSearch,
}: {
  isElectron: boolean;
  onFocusSearch?: () => void;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const customT = useCustomText();
  const navigate = useNavigate();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const pathname = useLocation({ select: (location) => location.pathname });
  const isSettings = pathname === "/settings" || pathname.startsWith("/settings/");
  const isUsage = pathname === "/usage";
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
  const toggleLabel = toggleShortcut
    ? gt("Toggle main sidebar ({shortcut})", { shortcut: toggleShortcut })
    : gt("Toggle main sidebar");
  const actionButtonVariant = backdropVariant !== null ? "media-navigation" : "ghost-muted";
  const handleSearchClick = () => {
    if (onFocusSearch) {
      onFocusSearch();
      return;
    }
    openCommandPalette();
  };
  const handleSettingsClick = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/settings" });
  };
  return (
    <div
      className={cn(
        "@container/sidebar-head relative flex h-[var(--workspace-topbar-height)] w-full shrink-0 flex-row items-center gap-1.5 pr-2 md:pl-(--sidebar-header-left-inset)",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-0 z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt("Toggle main sidebar")}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 items-center gap-1 overflow-hidden py-0.5 md:top-[calc(-1*var(--liquid-sidebar-inset,0px))]">
        <div className="flex min-w-0 shrink-0 items-center gap-0.5">
          <SidebarBrand onBackdrop={backdropVariant !== null} />
          {isElectron ? (
            // Back/forward stay out of sight until the pointer is in the sidebar (or a key focuses
            // them), so the titlebar row stays visually calm at rest.
            <div className="hidden items-center opacity-0 transition-opacity duration-150 focus-within:opacity-100 md:flex [[data-app-sidebar]:hover_&]:opacity-100">
              <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
              <HistoryNavigationButton direction="forward" onBackdrop={backdropVariant !== null} />
            </div>
          ) : null}
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 shrink-0 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
        <div className="ml-auto hidden shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag] @[11rem]/sidebar-head:flex">
          <SharedTooltipTrigger
            side="bottom"
            label={gt("Search threads")}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={actionButtonVariant}
                aria-label={gt("Search threads")}
                data-sidebar-header-action="search"
                onClick={handleSearchClick}
              />
            }
          >
            <SearchIcon />
          </SharedTooltipTrigger>
          <QuickPromptsPopover
            side="bottom"
            align="end"
            trigger={
              <SharedTooltipTrigger
                side="bottom"
                label={customT("Quick prompts")}
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={actionButtonVariant}
                    aria-label={customT("Quick prompts")}
                    data-sidebar-header-action="quick-prompts"
                  />
                }
              >
                <BookmarkIcon />
              </SharedTooltipTrigger>
            }
          />
          <SharedTooltipTrigger
            side="bottom"
            label={gt("Settings")}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={actionButtonVariant}
                aria-label={gt("Settings")}
                aria-current={isSettings ? "page" : undefined}
                data-pressed={isSettings ? "" : undefined}
                data-sidebar-header-action="settings"
                onClick={handleSettingsClick}
              />
            }
          >
            <SettingsIcon />
          </SharedTooltipTrigger>
          <span className="hidden md:inline-flex">
            <SharedTooltipTrigger
              side="bottom"
              label={toggleLabel}
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={actionButtonVariant}
                  aria-label={toggleLabel}
                  data-sidebar="trigger"
                  data-slot="sidebar-header-collapse"
                  onClick={toggleSidebar}
                />
              }
            >
              <PanelLeftCloseIcon />
            </SharedTooltipTrigger>
          </span>
        </div>
      </div>
    </div>
  );
});
export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-2 pl-(--sidebar-header-left-inset)"
      ref={observeWidth}
    >
      <div className="flex items-center gap-2">
        <SidebarBrandMark onBackdrop={false} alwaysShowLabel />
        <div className={isElectron ? "w-[108px]" : "w-[104px]"} />
      </div>
    </div>
  );
}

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
          size="icon-xs"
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

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <Link
      aria-label={gt("Stardust home")}
      className={cn(
        "relative z-10 flex h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-lg outline-hidden ring-ring [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset",
        onBackdrop ? "text-white" : "text-foreground",
      )}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} />
    </Link>
  );
}
/**
 * Quiet Cobalt brand anchor: pixel star + medium-weight wordmark when wide,
 * collapsing to the static star mark only when narrowed below 9rem.
 */
function SidebarBrandMark({
  onBackdrop,
  alwaysShowLabel = false,
}: {
  onBackdrop: boolean;
  alwaysShowLabel?: boolean;
}) {
  const uiText = useUiText();
  return (
    <span
      data-stardust-wordmark
      data-on-backdrop={onBackdrop || undefined}
      className="inline-flex items-center gap-1.5 text-sm leading-5 font-medium tracking-wide"
    >
      <StardustMark
        tone="neutral"
        className={cn("size-4 shrink-0", onBackdrop ? "text-white" : "text-(--glimmer-accent)")}
      />
      <span
        data-stardust-label=""
        className={cn(
          "whitespace-nowrap",
          !alwaysShowLabel && "hidden @[9rem]/sidebar-head:inline",
        )}
      >
        {platformProfile.isWindowsDesktop ? appBaseName() : uiText("Stardust")}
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
  const { t: overviewT } = useOverviewText();
  const { t: orchT } = useOrchestratorRoomsText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const utilityTopbarActive = useUtilityTopbarActive();
  const showSidebarBackButton = isOnUtilityPage && !utilityTopbarActive;
  const pullRequestsSupported = usePullRequestsSupported();
  const legacySidebarEnabled = useLegacySidebarEnabled();
  const { compactSidebar, showSidebarQuickBar } = usePersonalPreferences();
  const orchestratorState = useMasterOrchestratorState();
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
  const compactNoticeDotClassName = hasCompactErrorNotice
    ? "bg-(--glimmer-del)"
    : hasCompactWarningNotice
      ? "bg-(--glimmer-warn)"
      : "bg-(--glimmer-accent)";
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
  const handleOverviewClick = () => {
    closeMobileSidebar();
    void navigate({ href: "/overview" });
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
  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };
  return (
    <SidebarMenu className="flex-row items-center">
      {showSidebarBackButton ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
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
          {!compactSidebar ? (
            <SidebarUtilityItem
              icon={<LayoutGridIcon />}
              label={overviewT("Panoramic board")}
              onClick={handleOverviewClick}
            />
          ) : null}
          {!compactSidebar ? (
            <SidebarUtilityItem
              icon={<ChartNoAxesColumnIcon />}
              label={gt("Usage")}
              onClick={handleUsageClick}
            />
          ) : null}
          {!compactSidebar ? archiveSlot : null}
        </>
      )}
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
                  <span className="px-1 text-2xs font-medium text-muted-foreground">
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
              <Button
                size="sm"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setMoreOpen(false);
                  handleOverviewClick();
                }}
              >
                <LayoutGridIcon />
                <span>{overviewT("Panoramic board")}</span>
              </Button>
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
                  {uiText("Recent and saved for later")}
                </Button>
              ) : null}
              {pullRequestsSupported ? (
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
              {issuesSupported ? (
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
                  htmlFor="sidebar-orchestrator-pin-toggle"
                  className="cursor-pointer select-none text-xs text-foreground"
                >
                  {orchT("Pin orchestrator in sidebar")}
                </label>
                <Switch
                  id="sidebar-orchestrator-pin-toggle"
                  size="sm"
                  checked={orchestratorState.showInSidebar}
                  onCheckedChange={setShowOrchestratorInSidebar}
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
            className={cn(
              "pointer-events-none absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar",
              compactNoticeDotClassName,
            )}
          />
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
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const sidebarVisible = useSidebarVisibility();
  const isOnUsagePage = useLocation({
    select: (location) => location.pathname === "/usage",
  });
  const { compactSidebar } = usePersonalPreferences();
  const providerUpdatePill = useSidebarProviderUpdatePill();
  const updateControl = useSidebarUpdateControl();
  const handleOpenUsage = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };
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
      <SidebarQuotaSummaryCard active={isOnUsagePage} onOpenUsage={handleOpenUsage} />
      <SidebarHostStatusRow />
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
