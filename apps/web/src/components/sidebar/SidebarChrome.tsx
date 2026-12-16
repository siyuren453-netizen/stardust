import { useUiText } from "~/i18n/useUiText";
import { useMemoryProposalNotification } from "../settings/useMemoryProposalNotification";

import {
  ArchiveIcon,
  ChartNoAxesColumnIcon,
  CompassIcon,
  EllipsisIcon,
  HistoryIcon,
  MessagesSquareIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { memo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import { cn } from "../../lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";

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
import { SidebarStatusGlyph } from "../shell/SidebarStatusGlyph";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ActiveWaitsBar } from "../../custom/ActiveWaitsBar";
import { BuildProgressCard } from "../../custom/BuildProgressCard";
import { useCustomText } from "../../custom/i18n/customText";
import { useOrchestratorRoomsText } from "../../custom/i18n/orchestratorRoomsText";
import {
  setCompactSidebar,
  setShowSidebarQuickBar,
  usePersonalPreferences,
} from "../../custom/personalPreferences";
import { setPixelPetEnabled, usePetPreferences } from "../../custom/pet/petPreferences";
import { useOptionalFeatureEnabled } from "../optionalFeatures";

export { SidebarChromeHeader } from "./SidebarChromeHeader";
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
  const pullRequestsCapability = usePullRequestsSupported();
  const pullRequestsEnabled = useOptionalFeatureEnabled("pullRequests");
  const pullRequestsSupported = pullRequestsCapability && pullRequestsEnabled;
  const { compactSidebar, showSidebarQuickBar } = usePersonalPreferences();
  const petPreferences = usePetPreferences();
  const [moreOpen, setMoreOpen] = useState(false);
  useMemoryProposalNotification();
  const issuesCapability = useIssuesSupported();
  const issuesEnabled = useOptionalFeatureEnabled("issues");
  const issuesSupported = issuesCapability && issuesEnabled;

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
