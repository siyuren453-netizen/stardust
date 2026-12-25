import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArchiveIcon,
  ArrowUpDownIcon,
  BotMessageSquareIcon,
  ChartNoAxesColumnIcon,
  CircleUserRoundIcon,
  ClockIcon,
  Columns3Icon,
  CompassIcon,
  EllipsisIcon,
  HistoryIcon,
  LayoutGridIcon,
  MailIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { startNewThreadFromContext } from "~/lib/chatThreadActions";
import { ShellQuotaCapsule } from "./ShellQuotaCapsule";

import { openCommandPalette } from "~/commandPaletteBus";
import { useOptionalFeatureEnabled } from "~/components/optionalFeatures";
import { HistorySyncButton } from "~/components/sidebar/HistorySyncButton";
import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { isGuardHost } from "~/custom/AiGuardPage";
import { usePrimaryNavigationState } from "~/custom/AssistantSidebarEntry";
import { useCustomText } from "~/custom/i18n/customText";
import { useMailButlerBadge } from "~/custom/mailButlerBadgeStore";
import { useUiText } from "~/i18n/useUiText";
import { platformProfile } from "~/lib/PlatformProfile";
import { cn, isMacPlatform } from "~/lib/utils";
import { useEnvironments } from "~/state/environments";
import { openRecentWork } from "~/workbenchNavigation";
import { SidebarStatusGlyph, type SidebarGlyphStatus } from "./SidebarStatusGlyph";

function assistantGlyphStatus(
  kind: "waiting" | "error" | "working" | "unread",
): SidebarGlyphStatus {
  if (kind === "error") return "error";
  if (kind === "waiting") return "waiting";
  if (kind === "working") return "running";
  return "unread";
}

function NewThreadButton() {
  const gt = useGT();
  const { activeDraftThread, activeThread, defaultProjectRef, handleNewThread } =
    useHandleNewThread();
  const createThread = async () => {
    const opened = await startNewThreadFromContext({
      activeDraftThread,
      activeThread: activeThread ?? undefined,
      defaultProjectRef,
      handleNewThread,
    });
    if (!opened) openCommandPalette({ open: "new-thread-in" });
  };
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={gt("New thread")}
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt("New thread")}
          onClick={createThread}
        />
      }
    >
      <PlusIcon />
    </SharedTooltipTrigger>
  );
}

export function WorkspaceShellBar({ sidebarControl }: { sidebarControl: ReactNode }) {
  const gt = useGT();
  const uiText = useUiText();
  const customT = useCustomText();
  const navigateToMainApp = useNavigateToMainApp();
  const [moreOpen, setMoreOpen] = useState(false);
  const { environments } = useEnvironments();
  const nav = usePrimaryNavigationState();
  const mailBadge = useMailButlerBadge();
  const scheduledTasksEnabled = useOptionalFeatureEnabled("scheduledTasks");
  const isMac = isMacPlatform(platformProfile.platform);

  const hasPendingMemoryProposal = environments.some(
    (environment) => (environment.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );
  const overviewAttention =
    nav.overviewIndicator?.kind === "attention" ? nav.overviewIndicator.count : 0;
  const overviewRunning = nav.overviewIndicator?.kind === "running";
  const isMoreActive =
    nav.isBots ||
    nav.isGuard ||
    nav.isBoard ||
    nav.isMetrics ||
    nav.isSettings ||
    (scheduledTasksEnabled && nav.isSchedule);
  const hasMoreBadge = Boolean(nav.assistantIndicator) || hasPendingMemoryProposal;

  const chatLabel = nav.chatShortLabel;
  const overviewLabel = nav.overviewLabel;
  const mailLabel = customT("Mail");
  const transferLabel = uiText("Transfer box");
  const quotaLabel = gt("Quota");
  const accountLabel = gt("Settings");
  const guardLabel = customT("Guard");
  const commandLabel = uiText("Command palette");
  const commandShortcut = isMac ? "⌘K" : "Ctrl K";

  const closeMore = () => setMoreOpen(false);
  const handleChatClick = () => {
    closeMore();
    void navigateToMainApp();
  };

  return (
    <header
      data-workspace-shell-bar=""
      data-shell-floating-nav-host=""
      className="workspace-shell-bar drag-region"
    >
      <div className="flex w-fit items-center gap-0.5" data-sidebar-control="">
        {sidebarControl}
        <NewThreadButton />
      </div>
      <nav
        aria-label={uiText("Navigation")}
        data-shell-module-nav=""
        data-shell-floating-nav="true"
        className="shell-floating-nav pointer-events-auto [-webkit-app-region:no-drag]"
      >
        <SharedTooltipTrigger
          side="bottom"
          label={chatLabel}
          render={
            <button
              type="button"
              className="shell-floating-nav-item"
              aria-label={chatLabel}
              aria-current={nav.isChat ? "page" : undefined}
              data-floating-nav-item="chat"
              data-mode-dock-item="chat"
              onClick={handleChatClick}
            />
          }
        >
          <MessagesSquareIcon aria-hidden="true" />
          <span className="shell-floating-nav-label">{chatLabel}</span>
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          side="bottom"
          label={nav.overviewTooltip}
          render={
            <Link
              to="/overview"
              draggable={false}
              onClick={closeMore}
              className="shell-floating-nav-item"
              aria-label={nav.overviewTooltip}
              aria-current={nav.isOverview ? "page" : undefined}
              data-floating-nav-item="overview"
              data-mode-dock-item="overview"
            />
          }
        >
          <LayoutGridIcon aria-hidden="true" />
          <span className="shell-floating-nav-label">{overviewLabel}</span>
          {overviewAttention > 0 ? (
            <span
              aria-hidden="true"
              data-floating-nav-badge="attention"
              className="shell-floating-nav-badge shell-floating-nav-badge-warn tabular-nums"
            >
              {overviewAttention > 99 ? "99+" : overviewAttention}
            </span>
          ) : overviewRunning ? (
            <span
              aria-hidden="true"
              data-floating-nav-dot="running"
              className="shell-floating-nav-dot shell-floating-nav-dot-running"
            />
          ) : null}
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          side="bottom"
          label={mailLabel}
          render={
            <Link
              to="/mail"
              draggable={false}
              onClick={closeMore}
              className="shell-floating-nav-item"
              aria-label={mailLabel}
              aria-current={nav.isMail ? "page" : undefined}
              data-floating-nav-item="mail"
              data-mode-dock-item="mail"
            />
          }
        >
          <MailIcon aria-hidden="true" />
          <span className="shell-floating-nav-label">{mailLabel}</span>
          {mailBadge.unreadCount > 0 ? (
            <span
              aria-hidden="true"
              data-floating-nav-badge="unread"
              className="shell-floating-nav-badge tabular-nums"
            >
              {mailBadge.unreadCount > 99 ? "99+" : mailBadge.unreadCount}
            </span>
          ) : null}
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          side="bottom"
          label={nav.transferTooltip}
          render={
            <Link
              to="/transfer"
              draggable={false}
              onClick={closeMore}
              className="shell-floating-nav-item"
              aria-label={transferLabel}
              aria-current={nav.isTransfer ? "page" : undefined}
              data-floating-nav-item="transfer"
              data-mode-dock-item="transfer"
            />
          }
        >
          <ArrowUpDownIcon aria-hidden="true" />
          <span className="shell-floating-nav-label">{transferLabel}</span>
          {nav.transferActiveCount > 0 ? (
            <>
              <span
                aria-hidden="true"
                data-floating-nav-badge="transfer"
                className="shell-floating-nav-badge tabular-nums"
              >
                {nav.transferCountLabel}
              </span>
              {nav.transferProgressPercent !== null ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-(--glimmer-seg-on)"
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
              data-floating-nav-dot="error"
              className="shell-floating-nav-dot shell-floating-nav-dot-error"
            />
          ) : null}
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          side="bottom"
          label={quotaLabel}
          render={
            <Link
              to="/usage"
              draggable={false}
              onClick={closeMore}
              className="shell-floating-nav-item"
              aria-label={quotaLabel}
              aria-current={nav.isUsage ? "page" : undefined}
              data-floating-nav-item="usage"
              data-mode-dock-item="usage"
            />
          }
        >
          <ChartNoAxesColumnIcon aria-hidden="true" />
          <span className="shell-floating-nav-label">{quotaLabel}</span>
        </SharedTooltipTrigger>

        <span aria-hidden="true" className="shell-floating-nav-divider" />

        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <SharedTooltipTrigger
            side="bottom"
            label={gt("More")}
            render={
              <PopoverTrigger
                data-floating-nav-item="more"
                aria-label={gt("More")}
                aria-current={isMoreActive ? "page" : undefined}
              />
            }
          >
            <EllipsisIcon aria-hidden="true" />
            {hasMoreBadge && !moreOpen ? (
              <span
                aria-hidden="true"
                className={cn(
                  "shell-floating-nav-corner-dot",
                  nav.assistantIndicator?.kind === "error"
                    ? "bg-(--glimmer-del,var(--destructive))"
                    : nav.assistantIndicator?.kind === "waiting"
                      ? "bg-(--glimmer-warn,var(--warning))"
                      : nav.assistantIndicator?.kind === "working"
                        ? "bg-(--glimmer-ok,var(--success))"
                        : "bg-(--glimmer-accent,var(--primary))",
                )}
              />
            ) : null}
          </SharedTooltipTrigger>
          <PopoverPopup side="bottom" align="end" sideOffset={8} width="sm" padding="compact">
            <nav
              data-primary-nav-section="floating-more"
              className="shell-primary-nav shell-floating-more-menu"
              aria-label={gt("More")}
            >
              <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                {gt("Automation")}
              </p>
              <Link
                to="/bots"
                draggable={false}
                onClick={closeMore}
                search={{
                  host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
                }}
                activeOptions={{ includeSearch: false }}
                aria-label={nav.assistantTooltip}
                aria-current={nav.isBots ? "page" : undefined}
                data-activity-rail-item="bots"
                data-mode-dock-item="bots"
                data-butler-sidebar-row=""
              >
                <BotMessageSquareIcon aria-hidden="true" />
                <span className="truncate">{gt("Assistant")}</span>
                {nav.assistantIndicator ? (
                  <span
                    aria-hidden="true"
                    data-butler-status={nav.assistantIndicator.kind}
                    className="shell-rail-status-mark"
                  >
                    <SidebarStatusGlyph
                      status={assistantGlyphStatus(nav.assistantIndicator.kind)}
                    />
                  </span>
                ) : null}
              </Link>
              {isGuardHost() ? (
                <Link
                  to="/guard"
                  draggable={false}
                  onClick={closeMore}
                  aria-label={guardLabel}
                  aria-current={nav.isGuard ? "page" : undefined}
                  data-activity-rail-item="guard"
                  data-mode-dock-item="guard"
                >
                  <ShieldCheckIcon aria-hidden="true" />
                  <span className="truncate">{guardLabel}</span>
                </Link>
              ) : null}
              <Link
                to="/board"
                draggable={false}
                onClick={closeMore}
                aria-label={nav.boardTooltip}
                aria-current={nav.isBoard ? "page" : undefined}
                data-activity-rail-item="board"
                data-mode-dock-item="board"
              >
                <Columns3Icon aria-hidden="true" />
                <span className="truncate">{nav.boardLabel}</span>
              </Link>
              {scheduledTasksEnabled ? (
                <Link
                  to="/schedule"
                  draggable={false}
                  onClick={closeMore}
                  aria-label={nav.scheduleLabel}
                  aria-current={nav.isSchedule ? "page" : undefined}
                  data-activity-rail-item="schedule"
                  data-mode-dock-item="schedule"
                >
                  <ClockIcon aria-hidden="true" />
                  <span className="truncate">{nav.scheduleLabel}</span>
                </Link>
              ) : null}
              <Link
                to="/metrics"
                draggable={false}
                onClick={closeMore}
                aria-label={nav.metricsLabel}
                aria-current={nav.isMetrics ? "page" : undefined}
                data-activity-rail-item="metrics"
                data-mode-dock-item="metrics"
              >
                <ActivityIcon aria-hidden="true" />
                <span className="truncate">{nav.metricsShortLabel}</span>
              </Link>
              <Link
                to="/orchestrator"
                draggable={false}
                onClick={closeMore}
                aria-label={customT("Master orchestrator")}
              >
                <CompassIcon aria-hidden="true" />
                <span className="truncate">{customT("Master orchestrator")}</span>
              </Link>
              <Link
                to="/rooms"
                draggable={false}
                onClick={closeMore}
                aria-label={customT("Group chat rooms")}
              >
                <MessagesSquareIcon aria-hidden="true" />
                <span className="truncate">{customT("Group chat rooms")}</span>
              </Link>
              <div className="my-1 border-t border-sidebar-border" />
              <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                {gt("Workspace")}
              </p>
              <Link
                to="/settings/archived"
                draggable={false}
                onClick={closeMore}
                aria-label={customT("Archived threads")}
                data-activity-rail-item="archived"
              >
                <ArchiveIcon aria-hidden="true" />
                <span className="truncate">{customT("Archived threads")}</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  closeMore();
                  openRecentWork();
                }}
                aria-label={uiText("Recent and saved for later")}
                data-activity-rail-item="recent"
              >
                <HistoryIcon aria-hidden="true" />
                <span className="truncate">{uiText("Recent and saved for later")}</span>
              </button>
              <div className="my-1 border-t border-sidebar-border" />
              <Link
                to="/settings"
                draggable={false}
                onClick={closeMore}
                aria-current={nav.isSettings ? "page" : undefined}
                data-activity-rail-item="settings"
                aria-label={
                  hasPendingMemoryProposal
                    ? `${accountLabel} · ${uiText("Pending memory proposals")}`
                    : accountLabel
                }
              >
                <CircleUserRoundIcon aria-hidden="true" />
                <span className="truncate">{accountLabel}</span>
                {hasPendingMemoryProposal ? (
                  <span data-memory-proposal-dot="" className="shell-rail-status-mark">
                    <SidebarStatusGlyph status="unread" />
                  </span>
                ) : null}
              </Link>
              <Link
                to="/settings/appearance"
                draggable={false}
                onClick={closeMore}
                aria-label={gt("Appearance")}
                data-activity-rail-item="appearance"
              >
                <PaletteIcon aria-hidden="true" />
                <span className="truncate">{gt("Appearance")}</span>
              </Link>
              <div className="px-2 py-1 text-xs text-muted-foreground">
                <HistorySyncButton />
              </div>
            </nav>
          </PopoverPopup>
        </Popover>
      </nav>
      <div className="flex w-fit items-center justify-self-end gap-1.5 whitespace-nowrap [-webkit-app-region:no-drag]">
        <ShellQuotaCapsule />
        <SharedTooltipTrigger
          side="bottom"
          label={`${commandLabel} (${commandShortcut})`}
          render={
            <button
              type="button"
              className="shell-floating-nav-cmd-btn"
              aria-label={commandLabel}
              data-floating-nav-item="command"
              onClick={() => {
                closeMore();
                openCommandPalette();
              }}
            />
          }
        >
          <SearchIcon aria-hidden="true" />
          <kbd className="shell-floating-nav-kbd">{commandShortcut}</kbd>
        </SharedTooltipTrigger>
      </div>
    </header>
  );
}
