import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  BookmarkIcon,
  BotMessageSquareIcon,
  ChartNoAxesColumnIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { memo } from "react";

import { openCommandPalette } from "../commandPaletteBus";
import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { StardustMark } from "../components/sidebar/StardustMark";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { useUiText } from "../i18n/useUiText";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { useEnvironments } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { ERROR_DOT_CLASS, usePrimaryNavigationState } from "./AssistantSidebarEntry";
import { useCustomText } from "./i18n/customText";
import { QuickPromptsPopover } from "./QuickPromptsPopover";

function primaryRailItemClass(active: boolean): string {
  return cn(
    "relative flex size-9 cursor-pointer items-center justify-center rounded-rail-item outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "bg-(--glimmer-accent-soft,var(--accent)) text-(--glimmer-accent,var(--accent-foreground)) shadow-2xs ring-1 ring-inset ring-(--glimmer-accent-ring,var(--border))"
      : "text-(--glimmer-t3,var(--sidebar-muted-foreground)) hover:bg-(--glimmer-hover,var(--sidebar-row-hover)) hover:text-(--glimmer-t1,var(--sidebar-foreground))",
  );
}

function utilityRailItemClass(active = false): string {
  return cn(
    "relative flex size-8 cursor-pointer items-center justify-center rounded-rail-item outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "bg-(--glimmer-accent-soft,var(--accent)) text-(--glimmer-accent,var(--accent-foreground)) shadow-2xs ring-1 ring-inset ring-(--glimmer-accent-ring,var(--border))"
      : "text-(--glimmer-t3,var(--sidebar-muted-foreground)) hover:bg-(--glimmer-hover,var(--sidebar-row-hover)) hover:text-(--glimmer-t1,var(--sidebar-foreground))",
  );
}

export const PrimaryActivityRail = memo(function PrimaryActivityRail({
  isElectron,
  isMacosDesktop,
  isWindowFullscreen,
  isUtilitySidebarHidden,
}: {
  readonly isElectron: boolean;
  readonly isMacosDesktop: boolean;
  readonly isWindowFullscreen: boolean;
  readonly isUtilitySidebarHidden: boolean;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const customT = useCustomText();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, open, toggleSidebar } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { environments } = useEnvironments();
  const nav = usePrimaryNavigationState({ mountActiveFamilies: !isMobile });

  const isSettings = nav.pathname === "/settings" || nav.pathname.startsWith("/settings/");
  const isUsage = nav.pathname === "/usage";
  const hasPendingMemoryProposal = environments.some(
    (environment) => (environment.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );

  const searchShortcut = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const searchBaseLabel = uiText("Search");
  const searchTooltip = searchShortcut ? `${searchBaseLabel} (${searchShortcut})` : searchBaseLabel;

  const toggleShortcut = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen: isUsage },
  });
  const expandSidebarLabel = toggleShortcut
    ? gt("Toggle main sidebar ({shortcut})", { shortcut: toggleShortcut })
    : gt("Toggle main sidebar");

  const reserveTrafficLightsTop = isMacosDesktop && !isWindowFullscreen;

  const handleChatClick = () => {
    if (!nav.isChat) {
      void navigateToMainApp();
      return;
    }
    toggleSidebar();
  };

  return (
    <aside
      data-primary-activity-rail=""
      aria-label={uiText("Navigation")}
      className={cn(
        "relative z-30 hidden h-full w-12 shrink-0 select-none flex-col items-center md:flex",
        "bg-(--glimmer-bg,var(--sidebar)) in-[html[data-stardust-wallpaper=on]]:bg-(--glimmer-bg,var(--sidebar))/56",
        "border-r border-(--glimmer-line,var(--sidebar-border))/70",
        isUtilitySidebarHidden &&
          "in-[html[data-theme-id=stardust]]:border-(--glimmer-hair,transparent)",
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
                className="flex size-8 cursor-pointer items-center justify-center rounded-rail-item text-(--glimmer-accent,var(--primary)) outline-none transition-colors duration-(--motion-hover) [-webkit-app-region:no-drag] hover:bg-(--glimmer-hover,var(--sidebar-row-hover)) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <StardustMark tone="brand" className="size-5 shrink-0" />
              </button>
            }
          />
        </div>
      )}

      <nav
        aria-label={uiText("Navigation")}
        data-slot="primary-activity-rail-nav"
        className="flex flex-col items-center gap-1.5 pt-1.5 [-webkit-app-region:no-drag]"
      >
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
              className={primaryRailItemClass(nav.isChat)}
            >
              <MessagesSquareIcon className="size-[18px] shrink-0" aria-hidden="true" />
            </button>
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={nav.overviewTooltip}
          render={
            <Link
              to="/overview"
              aria-label={nav.overviewTooltip}
              aria-current={nav.isOverview ? "page" : undefined}
              data-activity-rail-item="overview"
              data-mode-dock-item="overview"
              className={primaryRailItemClass(nav.isOverview)}
            >
              <LayoutGridIcon className="size-[18px] shrink-0" aria-hidden="true" />
              {nav.overviewIndicator && nav.overviewDotClass ? (
                <span
                  aria-hidden="true"
                  data-overview-status={nav.overviewIndicator.kind}
                  className={cn(
                    "pointer-events-none absolute top-1.5 right-1.5",
                    nav.overviewDotClass,
                  )}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={nav.assistantTooltip}
          render={
            <Link
              to="/bots"
              search={{
                host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
              }}
              activeOptions={{ includeSearch: false }}
              aria-label={nav.assistantTooltip}
              aria-current={nav.isBots ? "page" : undefined}
              data-activity-rail-item="bots"
              data-mode-dock-item="bots"
              data-butler-sidebar-row=""
              className={primaryRailItemClass(nav.isBots)}
            >
              <BotMessageSquareIcon className="size-[18px] shrink-0" aria-hidden="true" />
              {nav.assistantIndicator && nav.assistantDotClass ? (
                <span
                  aria-hidden="true"
                  data-butler-status={nav.assistantIndicator.kind}
                  className={cn(
                    "pointer-events-none absolute top-1.5 right-1.5",
                    nav.assistantDotClass,
                  )}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={nav.transferTooltip}
          render={
            <Link
              to="/transfer"
              aria-label={nav.transferTooltip}
              aria-current={nav.isTransfer ? "page" : undefined}
              data-activity-rail-item="transfer"
              data-mode-dock-item="transfer"
              className={primaryRailItemClass(nav.isTransfer)}
            >
              <ArrowUpDownIcon className="size-[18px] shrink-0" aria-hidden="true" />
              {nav.transferActiveCount > 0 ? (
                <>
                  <span
                    aria-hidden="true"
                    data-sidebar-transfer-badge="active"
                    className="glimmer-num pointer-events-none absolute top-0.5 right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-(--glimmer-accent,var(--primary)) px-1 text-4xs leading-none font-medium text-(--glimmer-accent-fg,var(--primary-foreground))"
                  >
                    {nav.transferCountLabel}
                  </span>
                  {nav.transferProgressPercent !== null ? (
                    <span
                      aria-hidden="true"
                      data-sidebar-transfer-progress={String(nav.transferProgressPercent)}
                      className="pointer-events-none absolute inset-x-1.5 bottom-1 h-0.5 overflow-hidden rounded-full bg-(--glimmer-track,var(--muted))"
                    >
                      <span
                        className="block h-full rounded-full bg-(--glimmer-accent,var(--primary)) transition-[width] duration-150"
                        style={{ width: `${nav.transferProgressPercent}%` }}
                      />
                    </span>
                  ) : null}
                </>
              ) : nav.transferHasError ? (
                <span
                  aria-hidden="true"
                  data-sidebar-transfer-badge="error"
                  className={cn("pointer-events-none absolute top-1.5 right-1.5", ERROR_DOT_CLASS)}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={nav.metricsLabel}
          render={
            <Link
              to="/metrics"
              aria-label={nav.metricsLabel}
              aria-current={nav.isMetrics ? "page" : undefined}
              data-activity-rail-item="metrics"
              data-mode-dock-item="metrics"
              className={primaryRailItemClass(nav.isMetrics)}
            >
              <ActivityIcon className="size-[18px] shrink-0" aria-hidden="true" />
            </Link>
          }
        />
      </nav>

      <div
        data-slot="primary-activity-rail-utilities"
        className="mt-auto flex flex-col items-center gap-1 pb-2.5 [-webkit-app-region:no-drag]"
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
                className={utilityRailItemClass()}
              >
                <PanelLeftOpenIcon className="size-4 shrink-0" aria-hidden="true" />
              </button>
            }
          />
        ) : null}

        <SharedTooltipTrigger
          side="right"
          label={searchTooltip}
          render={
            <button
              type="button"
              aria-label={searchTooltip}
              data-activity-rail-item="search"
              onClick={() => openCommandPalette()}
              className={utilityRailItemClass()}
            >
              <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
            </button>
          }
        />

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
                  className={utilityRailItemClass()}
                >
                  <BookmarkIcon className="size-4 shrink-0" aria-hidden="true" />
                </button>
              }
            />
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={gt("Usage")}
          render={
            <Link
              to="/usage"
              aria-label={gt("Usage")}
              aria-current={isUsage ? "page" : undefined}
              data-activity-rail-item="usage"
              className={utilityRailItemClass(isUsage)}
            >
              <ChartNoAxesColumnIcon className="size-4 shrink-0" aria-hidden="true" />
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="right"
          label={gt("Settings")}
          render={
            <Link
              to="/settings"
              aria-label={gt("Settings")}
              aria-current={isSettings ? "page" : undefined}
              data-activity-rail-item="settings"
              className={utilityRailItemClass(isSettings)}
            >
              <SettingsIcon className="size-4 shrink-0" aria-hidden="true" />
              {hasPendingMemoryProposal ? (
                <span
                  aria-hidden="true"
                  data-memory-proposal-dot=""
                  className="pointer-events-none absolute top-1.5 right-1.5 inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-accent,var(--primary))"
                />
              ) : null}
            </Link>
          }
        />
      </div>
    </aside>
  );
});
