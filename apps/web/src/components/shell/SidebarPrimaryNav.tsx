import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, BotMessageSquareIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import { memo } from "react";

import { usePrimaryNavigationState } from "../../custom/AssistantSidebarEntry";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useUiText } from "../../i18n/useUiText";
import { openCommandPalette } from "../../commandPaletteBus";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { useSidebar } from "../ui/sidebar";
import { SidebarMoreMenu } from "./SidebarMoreMenu";

/**
 * Top primary navigation for the unified Direction A left sidebar:
 * - On Settings pages: "← 返回工作区"
 * - Everywhere else: 总览 (with neutral pending-approval badge) / 助手 / 新会话
 */
export const SidebarPrimaryNav = memo(function SidebarPrimaryNav({
  pathname,
}: {
  readonly pathname: string;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const navigateToMainApp = useNavigateToMainApp();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { isMobile, setOpenMobile } = useSidebar();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: true });

  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };

  const isSettingsPath =
    (pathname === "/settings" || pathname.startsWith("/settings/")) &&
    pathname !== "/settings/scheduled-tasks";

  if (isSettingsPath) {
    return (
      <div className="a-side-top" data-sidebar-primary-nav="settings">
        <button
          type="button"
          className="a-nav-btn"
          onClick={() => {
            closeDrawer();
            void navigateToMainApp();
          }}
        >
          <span className="a-nav-left">
            <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">{gt("Back to workspace")}</span>
          </span>
        </button>
      </div>
    );
  }

  const attentionCount =
    nav.overviewIndicator?.kind === "attention" ? nav.overviewIndicator.count : 0;
  const isNewSessionActive =
    pathname === "/" || pathname === "/new" || pathname.startsWith("/draft/");

  return (
    <nav
      aria-label={uiText("Navigation")}
      className="a-side-top"
      data-sidebar-primary-nav="workspace"
    >
      <Link
        to="/overview"
        draggable={false}
        onClick={closeDrawer}
        aria-current={nav.isOverview || nav.isBoard ? "page" : undefined}
        data-sidebar-primary-item="overview"
        className="a-nav-btn"
      >
        <span className="a-nav-left">
          <LayoutGridIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{nav.overviewLabel}</span>
        </span>
        {attentionCount > 0 ? (
          <span
            aria-label={gt("{count} waiting for approval", { count: attentionCount })}
            data-sidebar-pending-badge=""
            className="a-nav-badge"
          >
            {attentionCount}
          </span>
        ) : null}
      </Link>

      <Link
        to="/bots"
        draggable={false}
        onClick={closeDrawer}
        search={{
          host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
        }}
        activeOptions={{ includeSearch: false }}
        aria-current={pathname === "/bots" || pathname.startsWith("/bots/") ? "page" : undefined}
        data-sidebar-primary-item="bots"
        data-butler-sidebar-row=""
        className="a-nav-btn"
      >
        <span className="a-nav-left">
          <BotMessageSquareIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{uiText("Assistant")}</span>
        </span>
        {nav.assistantIndicator ? (
          <span
            aria-hidden="true"
            data-butler-status={nav.assistantIndicator.kind}
            className="size-1.5 shrink-0 rounded-full bg-(--a-t3)"
          />
        ) : null}
      </Link>

      <button
        type="button"
        aria-current={isNewSessionActive ? "page" : undefined}
        data-sidebar-primary-item="new-session"
        className="a-nav-btn"
        onClick={() => {
          closeDrawer();
          if (defaultProjectRef) {
            void handleNewThread(defaultProjectRef);
          } else {
            openCommandPalette({ open: "new-thread-in" });
          }
        }}
      >
        <span className="a-nav-left">
          <PlusIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{gt("New session")}</span>
        </span>
      </button>

      <SidebarMoreMenu />
    </nav>
  );
});
