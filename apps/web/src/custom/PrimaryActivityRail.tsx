import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  BookmarkIcon,
  BotMessageSquareIcon,
  ChartNoAxesColumnIcon,
  ClockIcon,
  Columns3Icon,
  LayoutGridIcon,
  MessagesSquareIcon,
  PanelLeftOpenIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { memo } from "react";

import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { StardustMark } from "../components/sidebar/StardustMark";
import {
  SidebarStatusGlyph,
  type SidebarGlyphStatus,
} from "../components/shell/SidebarStatusGlyph";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { useUiText } from "../i18n/useUiText";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { useEnvironments } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { usePrimaryNavigationState } from "./AssistantSidebarEntry";
import { isGuardHost } from "./AiGuardPage";
import { useCustomText } from "./i18n/customText";
import { QuickPromptsPopoverHost as QuickPromptsPopover } from "./QuickPromptsPopoverHost";

function assistantGlyphStatus(
  kind: "waiting" | "error" | "working" | "unread",
): SidebarGlyphStatus {
  if (kind === "error") return "error";
  if (kind === "waiting") return "waiting";
  if (kind === "working") return "running";
  return "unread";
}

export interface PrimaryActivityRailProps {
  readonly isElectron?: boolean;
  readonly isMacosDesktop?: boolean;
  readonly isWindowFullscreen?: boolean;
  readonly isUtilitySidebarHidden?: boolean;
  readonly mobileDrawer?: boolean;
}

export const PrimaryActivityRail = memo(function PrimaryActivityRail({
  isElectron = false,
  isMacosDesktop = false,
  isWindowFullscreen = false,
  isUtilitySidebarHidden = false,
  mobileDrawer = false,
}: PrimaryActivityRailProps) {
  const gt = useGT();
  const uiText = useUiText();
  const customT = useCustomText();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, open, setOpenMobile, toggleSidebar } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { environments } = useEnvironments();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: !isMobile || mobileDrawer });

  const hasPendingMemoryProposal = environments.some(
    (environment) => (environment.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );
  const attention = nav.overviewIndicator?.kind === "attention" ? nav.overviewIndicator.count : 0;

  const toggleShortcut = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen: nav.isUsage },
  });
  const expandSidebarLabel = toggleShortcut
    ? uiText("Expand thread sidebar ({shortcut})", { shortcut: toggleShortcut })
    : uiText("Expand thread sidebar");
  const settingsLabel = hasPendingMemoryProposal
    ? `${gt("Settings")} · ${uiText("Pending memory proposals")}`
    : gt("Settings");

  const reserveTrafficLightsTop = isMacosDesktop && !isWindowFullscreen;

  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };

  const handleChatClick = () => {
    if (!nav.isChat) {
      closeDrawer();
      void navigateToMainApp();
      return;
    }
    toggleSidebar();
  };

  const navLinks = (
    <>
      <SharedTooltipTrigger
        side="right"
        label={nav.chatShortLabel}
        render={
          <button
            type="button"
            aria-label={nav.chatShortLabel}
            aria-current={nav.isChat ? "page" : undefined}
            data-activity-rail-item="chat"
            data-mode-dock-item="chat"
            onClick={handleChatClick}
          />
        }
      >
        <MessagesSquareIcon aria-hidden="true" />
        <span className="sr-only">{nav.chatShortLabel}</span>
      </SharedTooltipTrigger>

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
        <span className="sr-only">{nav.overviewLabel}</span>
        {attention > 0 ? (
          <span aria-hidden="true" className="shell-rail-badge shell-attention-count">
            {attention}
          </span>
        ) : nav.overviewIndicator ? (
          <span
            aria-hidden="true"
            data-overview-status={nav.overviewIndicator.kind}
            className="shell-rail-status-mark"
          >
            <SidebarStatusGlyph
              status={nav.overviewIndicator.kind === "attention" ? "waiting" : "running"}
            />
          </span>
        ) : null}
      </SharedTooltipTrigger>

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
        <span className="sr-only">{nav.boardLabel}</span>
        {nav.overviewIndicator ? (
          <span
            aria-hidden="true"
            data-board-status={nav.overviewIndicator.kind}
            className="shell-rail-status-mark"
          >
            <SidebarStatusGlyph
              status={nav.overviewIndicator.kind === "attention" ? "waiting" : "running"}
            />
          </span>
        ) : null}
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
        <span className="sr-only">{uiText("Assistant")}</span>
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
        label={nav.transferTooltip}
        render={
          <Link
            to="/transfer"
            draggable={false}
            onClick={closeDrawer}
            aria-label={nav.transferTooltip}
            aria-current={nav.isTransfer ? "page" : undefined}
            data-activity-rail-item="transfer"
            data-mode-dock-item="transfer"
          />
        }
      >
        <ArrowUpDownIcon aria-hidden="true" />
        <span className="sr-only">{uiText("File exchange")}</span>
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
        <span className="sr-only">{nav.scheduleLabel}</span>
      </SharedTooltipTrigger>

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
        <span className="sr-only">{nav.metricsShortLabel}</span>
      </SharedTooltipTrigger>

      <SharedTooltipTrigger
        side="right"
        label={nav.usageLabel}
        render={
          <Link
            to="/usage"
            draggable={false}
            onClick={closeDrawer}
            aria-label={nav.usageLabel}
            aria-current={nav.isUsage ? "page" : undefined}
            data-activity-rail-item="usage"
            data-mode-dock-item="usage"
          />
        }
      >
        <ChartNoAxesColumnIcon aria-hidden="true" />
        <span className="sr-only">{nav.usageLabel}</span>
      </SharedTooltipTrigger>
      {isGuardHost() ? (
        <SharedTooltipTrigger
          side="right"
          label={customT("AI Guard")}
          render={
            <Link
              to="/guard"
              draggable={false}
              onClick={closeDrawer}
              aria-label={customT("AI Guard")}
              data-activity-rail-item="guard"
              data-mode-dock-item="guard"
            />
          }
        >
          <ShieldCheckIcon aria-hidden="true" />
          <span className="sr-only">{customT("AI Guard")}</span>
        </SharedTooltipTrigger>
      ) : null}
    </>
  );

  if (mobileDrawer) {
    return (
      <nav
        aria-label={uiText("Navigation")}
        data-primary-activity-rail="drawer"
        className="shell-primary-nav shell-primary-nav-drawer"
      >
        {navLinks}
      </nav>
    );
  }

  return (
    <aside
      data-primary-activity-rail=""
      aria-label={uiText("Navigation")}
      className={cn(
        "shell-primary-rail relative z-30 hidden h-full w-12 shrink-0 select-none flex-col items-center min-[906px]:flex",
        isUtilitySidebarHidden && "border-(--glimmer-hair,transparent)",
      )}
    >
      {reserveTrafficLightsTop ? (
        <div
          data-activity-rail-macos-spacer=""
          aria-hidden="true"
          className="h-[var(--workspace-topbar-height)] w-full shrink-0 drag-region"
        />
      ) : (
        <div
          className={cn(
            "flex h-[var(--workspace-topbar-height)] w-full shrink-0 items-center justify-center",
            isElectron && "drag-region",
          )}
        >
          <SharedTooltipTrigger
            side="right"
            label={gt("Stardust home")}
            render={
              <button
                type="button"
                aria-label={gt("Stardust home")}
                data-activity-rail-brand=""
                onClick={() => {
                  void navigateToMainApp();
                }}
                className="flex size-8 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors duration-(--motion-hover) [-webkit-app-region:no-drag] hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <StardustMark tone="neutral" className="shell-brand-mark" />
              </button>
            }
          />
        </div>
      )}

      <nav
        aria-label={uiText("Navigation")}
        data-slot="primary-activity-rail-nav"
        className="shell-primary-nav min-h-0 flex-1 overflow-y-auto scrollbar-none [-webkit-app-region:no-drag]"
      >
        {navLinks}
      </nav>

      <div
        data-slot="primary-activity-rail-utilities"
        className="shell-primary-utilities mt-auto flex flex-none flex-col items-center gap-1 pb-2.5 [-webkit-app-region:no-drag]"
      >
        {!isUtilitySidebarHidden && !open ? (
          <SharedTooltipTrigger
            side="right"
            label={expandSidebarLabel}
            render={
              <button
                type="button"
                aria-label={expandSidebarLabel}
                data-activity-rail-item="expand-sidebar"
                data-sidebar="trigger"
                onClick={toggleSidebar}
              >
                <PanelLeftOpenIcon aria-hidden="true" />
                <span className="sr-only">{expandSidebarLabel}</span>
              </button>
            }
          />
        ) : null}

        <QuickPromptsPopover
          side="right"
          align="end"
          trigger={
            <SharedTooltipTrigger
              side="right"
              label={customT("Quick prompts")}
              render={
                <button
                  type="button"
                  aria-label={customT("Quick prompts")}
                  data-activity-rail-item="quick-prompts"
                >
                  <BookmarkIcon aria-hidden="true" />
                  <span className="sr-only">{customT("Quick prompts")}</span>
                </button>
              }
            />
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={settingsLabel}
          render={
            <Link
              to="/settings"
              draggable={false}
              aria-label={settingsLabel}
              aria-current={nav.isSettings ? "page" : undefined}
              data-activity-rail-item="settings"
            >
              <SettingsIcon aria-hidden="true" />
              <span className="sr-only">{settingsLabel}</span>
              {hasPendingMemoryProposal ? (
                <span
                  aria-hidden="true"
                  data-memory-proposal-dot=""
                  className="shell-rail-status-mark"
                >
                  <SidebarStatusGlyph status="unread" />
                </span>
              ) : null}
            </Link>
          }
        />
      </div>
    </aside>
  );
});
