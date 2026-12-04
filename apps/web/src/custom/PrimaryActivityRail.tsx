import { Link } from "@tanstack/react-router";
import { ArrowUpDownIcon, BotIcon, ClockIcon, LayoutGridIcon } from "lucide-react";
import { memo } from "react";
import { useSidebar } from "../components/ui/sidebar";
import { useUiText } from "../i18n/useUiText";
import { usePrimaryNavigationState } from "./AssistantSidebarEntry";

export const PrimaryActivityRail = memo(function PrimaryActivityRail() {
  const text = useUiText();
  const { isMobile, setOpenMobile } = useSidebar();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: true });
  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };
  const attention = nav.overviewIndicator?.kind === "attention" ? nav.overviewIndicator.count : 0;
  return (
    <nav className="shell-primary-nav" aria-label={text("Navigation")}>
      <Link
        to="/overview"
        onClick={closeDrawer}
        data-mode-dock-item="overview"
        aria-current={nav.isOverview ? "page" : undefined}
        aria-label={nav.overviewTooltip}
      >
        <LayoutGridIcon />
        {text("Overview")}
        {attention > 0 && <span className="shell-attention-count">{attention}</span>}
      </Link>
      <Link
        to="/bots"
        onClick={closeDrawer}
        search={{ host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined }}
        activeOptions={{ includeSearch: false }}
        data-mode-dock-item="bots"
        aria-current={nav.isBots || nav.pathname === "/rooms" ? "page" : undefined}
        aria-label={nav.assistantTooltip}
      >
        <BotIcon />
        {text("Assistant")}
        {nav.assistantUnread && <span className="shell-unread-dot" />}
      </Link>
      <Link
        to="/transfer"
        onClick={closeDrawer}
        data-mode-dock-item="transfer"
        aria-current={nav.isTransfer ? "page" : undefined}
        aria-label={nav.transferTooltip}
      >
        <ArrowUpDownIcon />
        {text("File exchange")}
        {nav.transferActiveCount > 0 && (
          <span className="ml-auto text-xs">{nav.transferCountLabel}</span>
        )}
      </Link>
      <Link
        to="/settings/scheduled-tasks"
        onClick={closeDrawer}
        aria-current={nav.pathname === "/settings/scheduled-tasks" ? "page" : undefined}
      >
        <ClockIcon />
        {text("Scheduled runs")}
      </Link>
    </nav>
  );
});
