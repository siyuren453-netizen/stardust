import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  BookmarkIcon,
  BotMessageSquareIcon,
  ChartNoAxesColumnIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { StardustMark } from "../components/sidebar/StardustMark";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { isElectron } from "../env";
import { useUiText } from "../i18n/useUiText";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useAssistantSidebarEntryState } from "./AssistantSidebarEntry";
import { QuickPromptsPopover } from "./QuickPromptsPopover";
import { useAssistantText } from "./i18n/assistantText";
import { useCustomText } from "./i18n/customText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import { useWebFileTransferBadge } from "./webFileTransferManager";

export const APP_ACTIVITY_RAIL_WIDTH = 44;

function isDedicatedRailPath(pathname: string): boolean {
  return (
    pathname === "/bots" ||
    pathname === "/overview" ||
    pathname === "/transfer" ||
    pathname === "/metrics" ||
    pathname === "/usage" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/")
  );
}

function railItemButtonClass(active: boolean): string {
  return cn(
    "relative flex size-8 cursor-pointer items-center justify-center rounded-lg border outline-none transition-colors duration-(--motion-hover) ease-standard motion-reduce:transition-none [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "border-primary/25 bg-primary/12 text-primary"
      : "border-transparent text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:bg-sidebar-row-active",
  );
}

function RailItemFrame({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="relative flex w-full items-center justify-center">
      {active ? (
        <span
          aria-hidden="true"
          data-rail-active-indicator=""
          className="pointer-events-none absolute top-1/2 left-0 h-4 w-0.5 -translate-y-1/2 rounded-r-full bg-primary"
        />
      ) : null}
      {children}
    </div>
  );
}

export function AppActivityRail({
  reserveMacosTrafficLights = false,
  onToggleOverride,
}: {
  readonly reserveMacosTrafficLights?: boolean;
  readonly onToggleOverride?: (() => void) | undefined;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const assistantT = useAssistantText();
  const customT = useCustomText();
  const { t: overviewT } = useOverviewText();
  const { t: fileTransferT } = useFileTransferText();
  const { t: systemMetricsT } = useSystemMetricsText();
  const pathname = useLocation({ select: (location) => location.pathname });
  const navigateToMainApp = useNavigateToMainApp();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { isMobile, open, setOpen, toggleSidebar } = useSidebar();
  const { environmentId, hubStatus } = useAssistantSidebarEntryState(!isMobile);
  const transferBadge = useWebFileTransferBadge();

  const isBots = pathname === "/bots";
  const isOverview = pathname === "/overview";
  const isTransfer = pathname === "/transfer";
  const isMetrics = pathname === "/metrics";
  const isUsage = pathname === "/usage";
  const isSettings = pathname === "/settings" || pathname.startsWith("/settings/");
  const isConversation = !isDedicatedRailPath(pathname);

  const toggleShortcut = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen: isUsage },
  });
  const toggleLabel = toggleShortcut
    ? gt("Toggle main sidebar ({shortcut})", { shortcut: toggleShortcut })
    : gt("Toggle main sidebar");

  const assistantStatusText =
    hubStatus.badgeKind === "waiting"
      ? hubStatus.waitingCount > 1
        ? assistantT("{count} waiting", { count: String(hubStatus.waitingCount) })
        : assistantT("Waiting")
      : hubStatus.badgeKind === "error"
        ? hubStatus.errorCount > 1
          ? assistantT("{count} failed", { count: String(hubStatus.errorCount) })
          : assistantT("Error")
        : hubStatus.badgeKind === "working"
          ? hubStatus.runningCount > 1
            ? assistantT("{count} running", { count: String(hubStatus.runningCount) })
            : assistantT("Running")
          : hubStatus.badgeKind === "unread"
            ? assistantT("{count} unread", {
                count: hubStatus.unreadCount > 99 ? "99+" : String(hubStatus.unreadCount),
              })
            : null;
  const assistantTooltip = assistantStatusText
    ? `${assistantT("Assistant messages")} · ${assistantStatusText}`
    : assistantT("Assistant messages");
  const assistantDotClass =
    hubStatus.badgeKind === "error"
      ? "bg-destructive"
      : hubStatus.badgeKind === "waiting"
        ? "bg-warning"
        : hubStatus.badgeKind === "working"
          ? "bg-success"
          : hubStatus.badgeKind === "unread"
            ? "bg-primary"
            : null;

  const conversationLabel = overviewT("Col conversation");
  const quickPromptsLabel = customT("Quick prompts");
  const usageLabel = gt("Usage");
  const settingsLabel = gt("Settings");
  const transferActiveCount = Math.max(0, Math.trunc(transferBadge.activeCount));
  const transferProgressPercent =
    transferBadge.progressPercent !== null && Number.isFinite(transferBadge.progressPercent)
      ? Math.max(0, Math.min(100, Math.round(transferBadge.progressPercent)))
      : null;
  const transferCountLabel = transferActiveCount > 99 ? "99+" : String(transferActiveCount);
  const transferStatusText =
    transferActiveCount > 0
      ? transferProgressPercent !== null
        ? `${transferCountLabel} · ${transferProgressPercent}%`
        : assistantT("{count} running", { count: transferCountLabel })
      : transferBadge.hasError
        ? assistantT("Error")
        : null;
  const transferTooltip = transferStatusText
    ? `${fileTransferT("File transfer")} · ${transferStatusText}`
    : fileTransferT("File transfer");

  const handleConversationClick = () => {
    if (!isConversation) {
      void navigateToMainApp();
      if (!open) {
        setOpen(true);
      }
      return;
    }
    toggleSidebar();
  };

  const brandToggleButton = (
    <SharedTooltipTrigger
      side="right"
      label={toggleLabel}
      render={
        <button
          type="button"
          data-sidebar="trigger"
          data-slot="activity-rail-sidebar-toggle"
          aria-label={toggleLabel}
          aria-pressed={open}
          onClick={onToggleOverride ?? toggleSidebar}
          className={cn(
            "group/rail-brand relative flex size-8 cursor-pointer items-center justify-center rounded-lg border outline-none transition-colors duration-(--motion-hover) ease-standard motion-reduce:transition-none [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            open
              ? "border-primary/25 bg-primary/10 text-primary hover:bg-primary/16"
              : "border-border/70 bg-sidebar-control-surface text-sidebar-foreground hover:bg-sidebar-row-hover",
          )}
        >
          <StardustMark className="size-4.5 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/rail-brand:opacity-0 group-focus-visible/rail-brand:opacity-0" />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-sidebar-foreground opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/rail-brand:opacity-100 group-focus-visible/rail-brand:opacity-100"
          >
            {open ? (
              <PanelLeftCloseIcon className="size-4" />
            ) : (
              <PanelLeftOpenIcon className="size-4" />
            )}
          </span>
        </button>
      }
    />
  );

  return (
    <nav
      aria-label={uiText("Navigation")}
      data-slot="app-activity-rail"
      className="relative z-42 hidden h-full w-11 shrink-0 flex-col items-center border-r border-border/60 bg-sidebar text-sidebar-foreground select-none md:flex"
    >
      {reserveMacosTrafficLights ? (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "h-[var(--workspace-topbar-height)] w-full shrink-0",
              isElectron && "drag-region",
            )}
          />
          <div className="flex w-full shrink-0 items-center justify-center pt-1 pb-1.5">
            {brandToggleButton}
          </div>
        </>
      ) : (
        <div
          className={cn(
            "flex h-[var(--workspace-topbar-height)] w-full shrink-0 items-center justify-center",
            isElectron && "drag-region",
          )}
        >
          {brandToggleButton}
        </div>
      )}

      <div className="flex w-full flex-col items-center gap-1.5 pt-1">
        <RailItemFrame active={isConversation}>
          <SharedTooltipTrigger
            side="right"
            label={conversationLabel}
            render={
              <button
                type="button"
                aria-label={conversationLabel}
                aria-current={isConversation ? "page" : undefined}
                data-rail-item="conversation"
                onClick={handleConversationClick}
                className={railItemButtonClass(isConversation)}
              >
                <MessagesSquareIcon className="size-4" aria-hidden="true" />
              </button>
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isBots}>
          <SharedTooltipTrigger
            side="right"
            label={assistantTooltip}
            render={
              <Link
                to="/bots"
                search={{ host: environmentId ?? undefined }}
                activeOptions={{ includeSearch: false }}
                aria-label={assistantTooltip}
                aria-current={isBots ? "page" : undefined}
                data-rail-item="bots"
                className={railItemButtonClass(isBots)}
              >
                <BotMessageSquareIcon className="size-4" aria-hidden="true" />
                {assistantDotClass ? (
                  <span
                    aria-hidden="true"
                    data-rail-assistant-dot={hubStatus.badgeKind}
                    className={cn(
                      "pointer-events-none absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar",
                      assistantDotClass,
                    )}
                  />
                ) : null}
              </Link>
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isOverview}>
          <SharedTooltipTrigger
            side="right"
            label={overviewT("Panoramic board")}
            render={
              <Link
                to="/overview"
                aria-label={overviewT("Panoramic board")}
                aria-current={isOverview ? "page" : undefined}
                data-rail-item="overview"
                className={railItemButtonClass(isOverview)}
              >
                <LayoutGridIcon className="size-4" aria-hidden="true" />
              </Link>
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isTransfer}>
          <SharedTooltipTrigger
            side="right"
            label={transferTooltip}
            render={
              <Link
                to="/transfer"
                aria-label={transferTooltip}
                aria-current={isTransfer ? "page" : undefined}
                data-rail-item="transfer"
                className={railItemButtonClass(isTransfer)}
              >
                <ArrowUpDownIcon className="size-4" aria-hidden="true" />
                {transferActiveCount > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      data-rail-transfer-badge="active"
                      className="pointer-events-none absolute -top-0.5 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-4xs font-semibold leading-none tabular-nums text-primary-foreground ring-2 ring-sidebar"
                    >
                      {transferCountLabel}
                    </span>
                    {transferProgressPercent !== null ? (
                      <span
                        aria-hidden="true"
                        data-rail-transfer-progress={String(transferProgressPercent)}
                        className="pointer-events-none absolute inset-x-1.5 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-primary/20"
                      >
                        <span
                          className="block h-full rounded-full bg-primary transition-[width] duration-150"
                          style={{ width: `${transferProgressPercent}%` }}
                        />
                      </span>
                    ) : null}
                  </>
                ) : transferBadge.hasError ? (
                  <span
                    aria-hidden="true"
                    data-rail-transfer-badge="error"
                    className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-destructive ring-2 ring-sidebar"
                  />
                ) : null}
              </Link>
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isMetrics}>
          <SharedTooltipTrigger
            side="right"
            label={systemMetricsT("System metrics")}
            render={
              <Link
                to="/metrics"
                aria-label={systemMetricsT("System metrics")}
                aria-current={isMetrics ? "page" : undefined}
                data-rail-item="metrics"
                className={railItemButtonClass(isMetrics)}
              >
                <ActivityIcon className="size-4" aria-hidden="true" />
              </Link>
            }
          />
        </RailItemFrame>
      </div>

      <div className="mt-auto flex w-full flex-col items-center gap-1.5 pb-2.5">
        <div aria-hidden="true" className="mb-0.5 h-px w-5 bg-border/60" />

        <RailItemFrame active={false}>
          <QuickPromptsPopover
            side="right"
            align="end"
            trigger={
              <SharedTooltipTrigger
                side="right"
                label={quickPromptsLabel}
                render={
                  <button
                    type="button"
                    aria-label={quickPromptsLabel}
                    data-rail-item="quick-prompts"
                    className={railItemButtonClass(false)}
                  >
                    <BookmarkIcon className="size-4" aria-hidden="true" />
                  </button>
                }
              />
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isUsage}>
          <SharedTooltipTrigger
            side="right"
            label={usageLabel}
            render={
              <Link
                to="/usage"
                aria-label={usageLabel}
                aria-current={isUsage ? "page" : undefined}
                data-rail-item="usage"
                className={railItemButtonClass(isUsage)}
              >
                <ChartNoAxesColumnIcon className="size-4" aria-hidden="true" />
              </Link>
            }
          />
        </RailItemFrame>

        <RailItemFrame active={isSettings}>
          <SharedTooltipTrigger
            side="right"
            label={settingsLabel}
            render={
              <Link
                to="/settings"
                aria-label={settingsLabel}
                aria-current={isSettings ? "page" : undefined}
                data-rail-item="settings"
                className={railItemButtonClass(isSettings)}
              >
                <SettingsIcon className="size-4" aria-hidden="true" />
              </Link>
            }
          />
        </RailItemFrame>
      </div>
    </nav>
  );
}
