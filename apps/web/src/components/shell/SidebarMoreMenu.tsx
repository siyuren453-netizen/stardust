import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, MoreHorizontalIcon } from "lucide-react";
import { memo, useState } from "react";

import { usePrimaryNavigationState } from "../../custom/AssistantSidebarEntry";
import { useOrchestratorRoomsText } from "../../custom/i18n/orchestratorRoomsText";
import { useUiText } from "../../i18n/useUiText";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { useSidebar } from "../ui/sidebar";

const MORE_ROUTE_PATHS = [
  "/rooms",
  "/usage",
  "/transfer",
  "/schedule",
  "/settings/scheduled-tasks",
  "/workflows",
  "/metrics",
  "/pull-requests",
  "/issues",
] as const;

/**
 * Expandable "更多" navigation group right below "新会话" in the left sidebar:
 * 群聊 (/rooms), 用量 (/usage), 互传 (/transfer), 定时 (/schedule),
 * 工作流 (/workflows), 性能 (/metrics), 拉取请求 (/pull-requests), 议题 (/issues).
 */
export const SidebarMoreMenu = memo(function SidebarMoreMenu() {
  const gt = useGT();
  const uiText = useUiText();
  const { t: orchT } = useOrchestratorRoomsText();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: false });

  const isInsideMoreRoute = MORE_ROUTE_PATHS.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
  const [manualExpanded, setManualExpanded] = useState(false);
  const expanded = manualExpanded || isInsideMoreRoute;

  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <div data-sidebar-more-section="">
      <button
        type="button"
        aria-expanded={expanded}
        data-sidebar-more-toggle=""
        className="a-nav-btn"
        onClick={() => setManualExpanded((current) => !current)}
      >
        <span className="a-nav-left">
          <MoreHorizontalIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{gt("More")}</span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="a-more-chevron size-3.5" />
      </button>

      {expanded ? (
        <div className="a-more-panel" data-sidebar-more-list="">
          <Link
            to="/rooms"
            draggable={false}
            onClick={closeDrawer}
            aria-current={pathname === "/rooms" ? "page" : undefined}
            data-sidebar-more-item="rooms"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{orchT("Group chat rooms")}</span>
            </span>
          </Link>

          <Link
            to="/usage"
            draggable={false}
            onClick={closeDrawer}
            aria-current={nav.isUsage ? "page" : undefined}
            data-sidebar-more-item="usage"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{gt("Usage")}</span>
            </span>
          </Link>

          <Link
            to="/transfer"
            draggable={false}
            onClick={closeDrawer}
            aria-current={nav.isTransfer ? "page" : undefined}
            data-sidebar-more-item="transfer"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{uiText("File exchange")}</span>
            </span>
            {nav.transferActiveCount > 0 ? (
              <span className="a-nav-badge">{nav.transferCountLabel}</span>
            ) : null}
          </Link>

          <Link
            to="/schedule"
            draggable={false}
            onClick={closeDrawer}
            aria-current={nav.isSchedule ? "page" : undefined}
            data-sidebar-more-item="schedule"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{nav.scheduleLabel}</span>
            </span>
          </Link>

          <Link
            to="/workflows"
            draggable={false}
            onClick={closeDrawer}
            aria-current={pathname === "/workflows" ? "page" : undefined}
            data-sidebar-more-item="workflows"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{gt("Workflows")}</span>
            </span>
          </Link>

          <Link
            to="/metrics"
            draggable={false}
            onClick={closeDrawer}
            aria-current={nav.isMetrics ? "page" : undefined}
            data-sidebar-more-item="metrics"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{nav.metricsShortLabel}</span>
            </span>
          </Link>

          <Link
            to="/pull-requests"
            search={readPullRequestListPreferences()}
            draggable={false}
            onClick={closeDrawer}
            aria-current={pathname === "/pull-requests" ? "page" : undefined}
            data-sidebar-more-item="pull-requests"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{gt("Pull requests")}</span>
            </span>
          </Link>

          <Link
            to="/issues"
            search={readIssueListPreferences()}
            draggable={false}
            onClick={closeDrawer}
            aria-current={pathname === "/issues" ? "page" : undefined}
            data-sidebar-more-item="issues"
            className="a-nav-btn a-nav-btn--sub"
          >
            <span className="a-nav-left">
              <span className="truncate">{gt("Issues")}</span>
            </span>
          </Link>
        </div>
      ) : null}
    </div>
  );
});
