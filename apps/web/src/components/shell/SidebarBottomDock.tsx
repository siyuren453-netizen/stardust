import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MonitorIcon, SettingsIcon } from "lucide-react";
import { memo } from "react";

import { useUiText } from "../../i18n/useUiText";
import { useConnectedEnvironmentIds, useEnvironments } from "../../state/environments";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";
import { attachShellStatusBar } from "./ShellStatusBar";

/**
 * Fixed bottom dock of the Direction A left sidebar across all widths and all pages:
 * 1. Always-visible quota row with real agent icons + percentages (opens in-place popover)
 * 2. Connected computers count ("已连 N 台电脑") + Settings entry
 */
export const SidebarBottomDock = memo(function SidebarBottomDock() {
  const gt = useGT();
  const uiText = useUiText();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();

  const connectedCount = connectedEnvironmentIds.length;
  const isSettings =
    (pathname === "/settings" || pathname.startsWith("/settings/")) &&
    pathname !== "/settings/scheduled-tasks";
  const isConnections = pathname === "/settings/connections";
  const hasPendingMemoryProposal = environments.some(
    (environment) => (environment.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );
  const settingsLabel = hasPendingMemoryProposal
    ? `${gt("Settings")} · ${uiText("Pending memory proposals")}`
    : gt("Settings");
  const hostsLabel =
    connectedCount > 0
      ? gt(
          "{count, plural, one {{count} computer connected} other {{count} computers connected}}",
          {
            count: connectedCount,
          },
        )
      : gt("No computers connected");

  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <div ref={attachShellStatusBar} className="a-side-bottom" data-sidebar-bottom-dock="">
      <ShellQuotaSummary />
      <footer className="a-side-foot">
        <Link
          to="/settings/connections"
          draggable={false}
          onClick={closeDrawer}
          aria-current={isConnections ? "page" : undefined}
          aria-label={hostsLabel}
          data-sidebar-hosts-link=""
          className="a-host-btn"
        >
          <MonitorIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{hostsLabel}</span>
        </Link>

        <SharedTooltipTrigger
          side="top"
          label={settingsLabel}
          render={
            <Link
              to="/settings"
              draggable={false}
              onClick={closeDrawer}
              aria-label={settingsLabel}
              aria-current={isSettings ? "page" : undefined}
              data-sidebar-settings-link=""
              className="relative inline-flex size-7.5 shrink-0 items-center justify-center rounded-lg text-(--a-t2) transition-colors duration-120 hover:bg-(--a-bg-hover) hover:text-(--a-t1) aria-[current=page]:bg-(--a-bg-selected) aria-[current=page]:text-(--a-t1) focus-visible:outline-2 focus-visible:outline-(--a-accent)"
            />
          }
        >
          <SettingsIcon aria-hidden="true" className="size-4" />
          {hasPendingMemoryProposal ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-(--a-t3)"
            />
          ) : null}
        </SharedTooltipTrigger>
      </footer>
    </div>
  );
});
