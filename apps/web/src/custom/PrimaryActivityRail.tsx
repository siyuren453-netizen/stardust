import { Link } from "@tanstack/react-router";
import { ArrowUpDownIcon, BotIcon, ClockIcon, LayoutGridIcon } from "lucide-react";
import { memo } from "react";
import { useSidebar } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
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
  const scheduleLabel = text("Scheduled runs");
  return (
    <nav className="shell-primary-nav" aria-label={text("Navigation")}>
      <SharedTooltipTrigger
        side="right"
        label={nav.overviewTooltip}
        render={
          <Link
            to="/overview"
            onClick={closeDrawer}
            data-mode-dock-item="overview"
            aria-current={nav.isOverview ? "page" : undefined}
            aria-label={nav.overviewTooltip}
          />
        }
      >
        <LayoutGridIcon />
        <span className="sr-only">{text("Overview")}</span>
        {attention > 0 && (
          <span className="shell-rail-badge shell-attention-count">{attention}</span>
        )}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        side="right"
        label={nav.assistantTooltip}
        render={
          <Link
            to="/bots"
            onClick={closeDrawer}
            search={{
              host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
            }}
            activeOptions={{ includeSearch: false }}
            data-mode-dock-item="bots"
            aria-current={nav.isBots || nav.pathname === "/rooms" ? "page" : undefined}
            aria-label={nav.assistantTooltip}
          />
        }
      >
        <BotIcon />
        <span className="sr-only">{text("Assistant")}</span>
        {nav.assistantUnread && <span className="shell-unread-dot" />}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        side="right"
        label={nav.transferTooltip}
        render={
          <Link
            to="/transfer"
            onClick={closeDrawer}
            data-mode-dock-item="transfer"
            aria-current={nav.isTransfer ? "page" : undefined}
            aria-label={nav.transferTooltip}
          />
        }
      >
        <ArrowUpDownIcon />
        <span className="sr-only">{text("File exchange")}</span>
        {nav.transferActiveCount > 0 && (
          <span className="shell-rail-badge">{nav.transferCountLabel}</span>
        )}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        side="right"
        label={scheduleLabel}
        render={
          <Link
            to="/settings/scheduled-tasks"
            onClick={closeDrawer}
            aria-current={nav.pathname === "/settings/scheduled-tasks" ? "page" : undefined}
            aria-label={scheduleLabel}
          />
        }
      >
        <ClockIcon />
        <span className="sr-only">{scheduleLabel}</span>
      </SharedTooltipTrigger>
    </nav>
  );
});
