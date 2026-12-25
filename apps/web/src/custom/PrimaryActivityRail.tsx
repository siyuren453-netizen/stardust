import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  SearchIcon,
  SquarePenIcon,
  BotMessageSquareIcon,
  ChartNoAxesColumnIcon,
  ClockIcon,
  Columns3Icon,
  CompassIcon,
  HistoryIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  EllipsisIcon,
  CircleUserRoundIcon,
  ShieldCheckIcon,
  ArchiveIcon,
  PaletteIcon,
  PinIcon,
  PinOffIcon,
  MailIcon,
} from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { openCommandPalette } from "../commandPaletteBus";

import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  SidebarStatusGlyph,
  type SidebarGlyphStatus,
} from "../components/shell/SidebarStatusGlyph";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { useUiText } from "../i18n/useUiText";
import { platformProfile } from "../lib/PlatformProfile";
import { isMacPlatform } from "../lib/utils";
import { useEnvironments } from "../state/environments";
import { usePrimaryNavigationState } from "./AssistantSidebarEntry";
import { isGuardHost } from "./AiGuardPage";
import { useCustomText } from "./i18n/customText";
import { useOptionalFeatureEnabled } from "../components/optionalFeatures";
import { HistorySyncButton } from "../components/sidebar/HistorySyncButton";
import { setProjectToolsInline } from "../sidebarProjectFirst";
import { openRecentWork } from "../workbenchNavigation";
import { useMailButlerBadge } from "./mailButlerBadgeStore";

function assistantGlyphStatus(
  kind: "waiting" | "error" | "working" | "unread",
): SidebarGlyphStatus {
  if (kind === "error") return "error";
  if (kind === "waiting") return "waiting";
  if (kind === "working") return "running";
  return "unread";
}

export const PrimaryActivityRail = memo(function PrimaryActivityRail({
  children,
  compactDesktop = false,
}: {
  children?: ReactNode;
  compactDesktop?: boolean;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const customT = useCustomText();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, pinned, togglePinned, setOpen, setOpenMobile } = useSidebar();
  const [moreOpen, setMoreOpen] = useState(false);
  const { environments } = useEnvironments();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: !compactDesktop });
  const mailBadge = useMailButlerBadge();
  const hasPendingMemoryProposal = environments.some(
    (environment) => (environment.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );
  const attention = nav.overviewIndicator?.kind === "attention" ? nav.overviewIndicator.count : 0;
  const closeDrawer = () => {
    setMoreOpen(false);
    if (isMobile) setOpenMobile(false);
    else if (!pinned) setOpen(false);
  };
  const handleChatClick = () => {
    closeDrawer();
    void navigateToMainApp();
  };
  const account = gt("Me", { $context: "personal settings navigation" });
  const quota = gt("Quota");
  const guard = customT("Guard");
  const scheduledTasksEnabled = useOptionalFeatureEnabled("scheduledTasks");
  const hideDesktopPrimaryNav = compactDesktop && !isMobile;
  const isMac = isMacPlatform(platformProfile.platform);
  const pinShortcut = isMac ? "⇧⌘B" : "Ctrl+Shift+B";
  const pinLabel = pinned ? gt("Unpin") : gt("Pin");

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-3 pb-1">
        <button
          type="button"
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-sidebar-row-hover px-3 text-sm text-sidebar-muted-foreground transition-[background-color,transform] duration-(--motion-press) ease-liquid hover:bg-sidebar-row-selected active:scale-98 motion-reduce:transition-none motion-reduce:active:scale-100"
          data-testid="command-palette-trigger"
          onClick={() => openCommandPalette()}
        >
          <SearchIcon className="size-4 shrink-0" />
          <span className="truncate">{gt("Search threads")}</span>
        </button>
        <Button
          size="icon"
          variant="ghost"
          data-slot="sidebar-new-thread-pill"
          aria-label={gt("New thread")}
          title={gt("New thread")}
          onClick={() => openCommandPalette({ open: "new-thread-in" })}
        >
          <SquarePenIcon />
        </Button>
      </div>
      {!hideDesktopPrimaryNav ? (
        <nav
          aria-label={uiText("Navigation")}
          data-primary-nav-section="main"
          className="shell-primary-nav mx-3 shrink-0 overflow-y-auto"
        >
          <SharedTooltipTrigger
            side="right"
            label={gt("Threads")}
            render={
              <button
                type="button"
                aria-label={gt("Threads")}
                aria-current={nav.isChat ? "page" : undefined}
                data-activity-rail-item="chat"
                data-mode-dock-item="chat"
                onClick={handleChatClick}
              />
            }
          >
            <MessagesSquareIcon aria-hidden="true" />
            <span className="truncate">{gt("Threads")}</span>
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            side="right"
            label={nav.assistantTooltip}
            render={
              <Link
                to="/bots"
                draggable={false}
                onClick={closeDrawer}
                search={{
                  host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
                }}
                activeOptions={{ includeSearch: false }}
                aria-label={nav.assistantTooltip}
                aria-current={nav.isBots ? "page" : undefined}
                data-activity-rail-item="bots"
                data-mode-dock-item="bots"
                data-butler-sidebar-row=""
              />
            }
          >
            <BotMessageSquareIcon aria-hidden="true" />
            <span className="truncate">{gt("Assistant")}</span>
            {nav.assistantIndicator ? (
              <span
                aria-hidden="true"
                data-butler-status={nav.assistantIndicator.kind}
                className="shell-rail-status-mark"
              >
                <SidebarStatusGlyph status={assistantGlyphStatus(nav.assistantIndicator.kind)} />
              </span>
            ) : null}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            side="right"
            label={uiText("File exchange")}
            render={
              <Link
                to="/transfer"
                draggable={false}
                onClick={closeDrawer}
                aria-label={uiText("File exchange")}
                aria-current={nav.isTransfer ? "page" : undefined}
                data-activity-rail-item="transfer"
                data-mode-dock-item="transfer"
              />
            }
          >
            <ArrowUpDownIcon aria-hidden="true" />
            <span className="truncate">{uiText("File exchange")}</span>
            {nav.transferActiveCount > 0 ? (
              <>
                <span
                  aria-hidden="true"
                  data-sidebar-transfer-badge="active"
                  className="shell-rail-badge"
                >
                  {nav.transferCountLabel}
                </span>
                {nav.transferProgressPercent !== null ? (
                  <span
                    aria-hidden="true"
                    data-sidebar-transfer-progress={String(nav.transferProgressPercent)}
                    className="pointer-events-none absolute inset-x-1.5 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-(--glimmer-seg-on)"
                  >
                    <span
                      className="block h-full rounded-full bg-(--glimmer-accent) transition-[width] duration-150"
                      style={{ width: `${nav.transferProgressPercent}%` }}
                    />
                  </span>
                ) : null}
              </>
            ) : nav.transferHasError ? (
              <span
                aria-hidden="true"
                data-sidebar-transfer-badge="error"
                className="shell-rail-status-mark"
              >
                <SidebarStatusGlyph status="error" />
              </span>
            ) : null}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            side="right"
            label={quota}
            render={
              <Link
                to="/usage"
                draggable={false}
                onClick={closeDrawer}
                aria-label={quota}
                aria-current={nav.isUsage ? "page" : undefined}
                data-activity-rail-item="usage"
                data-mode-dock-item="usage"
              />
            }
          >
            <ChartNoAxesColumnIcon aria-hidden="true" />
            <span className="truncate">{quota}</span>
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            side="right"
            label={customT("Mail")}
            render={
              <Link
                to="/mail"
                draggable={false}
                onClick={closeDrawer}
                aria-label={customT("Mail")}
                aria-current={nav.isMail ? "page" : undefined}
                data-activity-rail-item="mail"
                data-mode-dock-item="mail"
              />
            }
          >
            <MailIcon aria-hidden="true" />
            <span className="truncate">{customT("Mail")}</span>
            {mailBadge.unreadCount > 0 ? (
              <span className="shell-rail-badge tabular-nums">
                {mailBadge.unreadCount > 99 ? "99+" : mailBadge.unreadCount}
              </span>
            ) : null}
          </SharedTooltipTrigger>
          {isGuardHost() ? (
            <SharedTooltipTrigger
              side="right"
              label={guard}
              render={
                <Link
                  to="/guard"
                  draggable={false}
                  onClick={closeDrawer}
                  aria-label={guard}
                  aria-current={nav.isGuard ? "page" : undefined}
                  data-activity-rail-item="guard"
                  data-mode-dock-item="guard"
                />
              }
            >
              <ShieldCheckIcon aria-hidden="true" />
              <span className="truncate">{guard}</span>
            </SharedTooltipTrigger>
          ) : null}
        </nav>
      ) : null}
      {children}
      {hideDesktopPrimaryNav ? (
        <div
          data-primary-nav-section="pin-footer"
          className="mx-3 mb-2 flex shrink-0 items-center gap-1.5 border-t border-sidebar-border/70 pt-2"
        >
          <SharedTooltipTrigger
            side="top"
            label={`${pinLabel} (${pinShortcut})`}
            render={
              <button
                type="button"
                className="shell-drawer-pin-btn"
                data-slot="sidebar-pin-toggle"
                aria-pressed={pinned}
                aria-label={`${pinLabel} (${pinShortcut})`}
                onClick={togglePinned}
              />
            }
          >
            {pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
            <span className="truncate">{pinLabel}</span>
            <kbd className="shell-drawer-pin-kbd">{pinShortcut}</kbd>
          </SharedTooltipTrigger>
        </div>
      ) : (
        <div className="mx-3 mb-1 flex shrink-0 items-center gap-1">
          <div
            data-primary-nav-section="footer"
            className="flex min-w-0 flex-1 items-center gap-1 shell-primary-nav"
          >
            <Link
              to="/settings"
              draggable={false}
              onClick={closeDrawer}
              aria-current={nav.isSettings ? "page" : undefined}
              data-activity-rail-item="settings"
              className="min-w-0 flex-1"
              aria-label={
                hasPendingMemoryProposal
                  ? account + " · " + uiText("Pending memory proposals")
                  : account
              }
            >
              <CircleUserRoundIcon aria-hidden />
              <span className="truncate">{account}</span>
              {hasPendingMemoryProposal ? (
                <span data-memory-proposal-dot="" className="shell-rail-status-mark">
                  <SidebarStatusGlyph status="unread" />
                </span>
              ) : null}
            </Link>
            <Popover open={moreOpen} onOpenChange={setMoreOpen}>
              <PopoverTrigger
                className="min-w-0 flex-1"
                data-activity-rail-item="more"
                aria-current={
                  nav.isOverview ||
                  nav.isBoard ||
                  nav.isMetrics ||
                  (scheduledTasksEnabled && nav.isSchedule)
                    ? "page"
                    : undefined
                }
              >
                <EllipsisIcon />
                <span>{gt("More")}</span>
                {attention > 0 && !moreOpen && !nav.isOverview && !nav.isBoard ? (
                  <span className="shell-rail-badge">{attention}</span>
                ) : null}
              </PopoverTrigger>
              <PopoverPopup side="top" align="start" width="sm" padding="compact">
                <nav
                  data-primary-nav-section="more"
                  className="shell-primary-nav"
                  aria-label={gt("More")}
                >
                  <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                    {gt("Workspace")}
                  </p>
                  <SharedTooltipTrigger
                    side="right"
                    label={nav.overviewTooltip}
                    render={
                      <Link
                        to="/overview"
                        draggable={false}
                        onClick={closeDrawer}
                        aria-label={nav.overviewTooltip}
                        aria-current={nav.isOverview ? "page" : undefined}
                        data-activity-rail-item="overview"
                        data-mode-dock-item="overview"
                      />
                    }
                  >
                    <LayoutGridIcon aria-hidden="true" />
                    <span className="truncate">{nav.overviewLabel}</span>
                    {attention > 0 ? (
                      <span aria-hidden="true" className="shell-rail-badge">
                        {attention}
                      </span>
                    ) : nav.overviewIndicator ? (
                      <span
                        aria-hidden="true"
                        data-overview-status={nav.overviewIndicator.kind}
                        className="shell-rail-status-mark"
                      >
                        <SidebarStatusGlyph
                          status={
                            nav.overviewIndicator.kind === "attention" ? "waiting" : "running"
                          }
                        />
                      </span>
                    ) : null}
                  </SharedTooltipTrigger>
                  <SharedTooltipTrigger
                    side="right"
                    label={customT("Archived threads")}
                    render={
                      <Link
                        to="/settings/archived"
                        draggable={false}
                        onClick={closeDrawer}
                        aria-label={customT("Archived threads")}
                        data-activity-rail-item="archived"
                      />
                    }
                  >
                    <ArchiveIcon aria-hidden="true" />
                    <span className="truncate">{customT("Archived threads")}</span>
                  </SharedTooltipTrigger>
                  <SharedTooltipTrigger
                    side="right"
                    label={uiText("Recent and saved for later")}
                    render={
                      <button
                        type="button"
                        onClick={() => {
                          closeDrawer();
                          openRecentWork();
                        }}
                        aria-label={uiText("Recent and saved for later")}
                        data-activity-rail-item="recent"
                      />
                    }
                  >
                    <HistoryIcon aria-hidden="true" />
                    <span className="truncate">{uiText("Recent and saved for later")}</span>
                  </SharedTooltipTrigger>
                  <div className="my-1 border-t border-sidebar-border" />
                  <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                    {gt("Automation")}
                  </p>
                  <SharedTooltipTrigger
                    side="right"
                    label={nav.boardTooltip}
                    render={
                      <Link
                        to="/board"
                        draggable={false}
                        onClick={closeDrawer}
                        aria-label={nav.boardTooltip}
                        aria-current={nav.isBoard ? "page" : undefined}
                        data-activity-rail-item="board"
                        data-mode-dock-item="board"
                      />
                    }
                  >
                    <Columns3Icon aria-hidden="true" />
                    <span className="truncate">{nav.boardLabel}</span>
                  </SharedTooltipTrigger>
                  {scheduledTasksEnabled ? (
                    <SharedTooltipTrigger
                      side="right"
                      label={nav.scheduleLabel}
                      render={
                        <Link
                          to="/schedule"
                          draggable={false}
                          onClick={closeDrawer}
                          aria-label={nav.scheduleLabel}
                          aria-current={nav.isSchedule ? "page" : undefined}
                          data-activity-rail-item="schedule"
                          data-mode-dock-item="schedule"
                        />
                      }
                    >
                      <ClockIcon aria-hidden="true" />
                      <span className="truncate">{nav.scheduleLabel}</span>
                    </SharedTooltipTrigger>
                  ) : null}
                  <SharedTooltipTrigger
                    side="right"
                    label={nav.metricsLabel}
                    render={
                      <Link
                        to="/metrics"
                        draggable={false}
                        onClick={closeDrawer}
                        aria-label={nav.metricsLabel}
                        aria-current={nav.isMetrics ? "page" : undefined}
                        data-activity-rail-item="metrics"
                        data-mode-dock-item="metrics"
                      />
                    }
                  >
                    <ActivityIcon aria-hidden="true" />
                    <span className="truncate">{nav.metricsShortLabel}</span>
                  </SharedTooltipTrigger>
                  <SharedTooltipTrigger
                    side="right"
                    label={customT("Master orchestrator")}
                    render={
                      <Link
                        to="/orchestrator"
                        onClick={closeDrawer}
                        aria-label={customT("Master orchestrator")}
                      />
                    }
                  >
                    <CompassIcon aria-hidden="true" />
                    <span className="truncate">{customT("Master orchestrator")}</span>
                  </SharedTooltipTrigger>
                  <SharedTooltipTrigger
                    side="right"
                    label={customT("Group chat rooms")}
                    render={
                      <Link
                        to="/rooms"
                        onClick={closeDrawer}
                        aria-label={customT("Group chat rooms")}
                      />
                    }
                  >
                    <MessagesSquareIcon aria-hidden="true" />
                    <span className="truncate">{customT("Group chat rooms")}</span>
                  </SharedTooltipTrigger>
                  <div className="my-1 border-t border-sidebar-border" />
                  <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                    {gt("Appearance")}
                  </p>
                  <Link
                    to="/settings/appearance"
                    onClick={closeDrawer}
                    aria-label={gt("Appearance")}
                    data-activity-rail-item="appearance"
                  >
                    <PaletteIcon aria-hidden="true" />
                    <span className="truncate">{gt("Appearance")}</span>
                  </Link>
                  <div className="px-2 py-1 text-xs text-muted-foreground">
                    <HistorySyncButton />
                  </div>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-sidebar-row-hover"
                    onClick={() => {
                      setProjectToolsInline(true);
                      closeDrawer();
                    }}
                  >
                    <PinIcon className="size-3.5" aria-hidden="true" />
                    <span>{uiText("Persistent projects")}</span>
                  </button>
                </nav>
              </PopoverPopup>
            </Popover>
          </div>
        </div>
      )}
    </>
  );
});
