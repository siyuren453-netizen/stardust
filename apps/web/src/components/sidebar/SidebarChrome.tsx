import { useUiText } from "~/i18n/useUiText";
import { CommunityUpdateActiveWorkActions } from "../settings/CommunityUpdates";
import { useMemoryProposalNotification } from "../settings/useMemoryProposalNotification";

import {
  ArchiveIcon,
  ChartNoAxesColumnIcon,
  CompassIcon,
  WrenchIcon,
  HistoryIcon,
  MessagesSquareIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { memo, use, useState } from "react";
import { createPortal } from "react-dom";
import { SidebarToolsHostContext } from "./glimmer/sidebarContexts";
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
import { usePersonalPreferences } from "../../custom/personalPreferences";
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
const _SidebarUtilityMenu = memo(function SidebarUtilityMenu({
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
  const { compactSidebar } = usePersonalPreferences();
  const toolsHost = use(SidebarToolsHostContext);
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
    ? customT("Tools (updates available)")
    : uiText("Tools");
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
  const tools = (
    <SidebarMenuItem className="ml-auto shrink-0">
      <Popover open={moreOpen} onOpenChange={setMoreOpen}>
        <PopoverTrigger
          render={
            <SidebarMenuButton aria-label={moreButtonLabel} title={moreButtonLabel} size="icon" />
          }
        >
          <WrenchIcon />
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" width="sm" padding="compact">
          <PopoverTitle>{uiText("Tools")}</PopoverTitle>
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
            <div className="flex items-center">
              <HistorySyncButton />
            </div>
            {compactSidebar && stickyProjectsSlot ? (
              <div className="flex items-center px-1 pt-0.5">{stickyProjectsSlot}</div>
            ) : null}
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
  );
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
      {compactSidebar && toolsHost ? createPortal(tools, toolsHost) : tools}
      {!compactSidebar ? <SidebarUpdatePillItem control={updateControl} /> : null}
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  const sidebarVisible = useSidebarVisibility();
  const { compactSidebar } = usePersonalPreferences();
  const providerUpdatePill = useSidebarProviderUpdatePill();
  const updateControl = useSidebarUpdateControl();
  return (
    <SidebarFooter className="empty:hidden has-[>ul:only-child:empty]:hidden">
      {!compactSidebar ? (
        <>
          <SidebarProviderUpdatePillView pill={providerUpdatePill} />
          <SidebarUpdateArchitectureWarning />
        </>
      ) : null}
      {updateControl.hasActiveNotice ? (
        <>
          <SidebarUpdateCompactNotice control={updateControl} />
          <CommunityUpdateActiveWorkActions compact />
        </>
      ) : null}
      {sidebarVisible ? (
        <>
          <ActiveWaitsBar />
          <BuildProgressCard />
        </>
      ) : null}
      <SidebarUpdateEverythingDialog control={updateControl} />
    </SidebarFooter>
  );
});
