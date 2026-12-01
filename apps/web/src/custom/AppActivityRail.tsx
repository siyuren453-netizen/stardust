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

export const APP_ACTIVITY_RAIL_WIDTH = 48;

export type GlimmerSkyState = "run" | "idle" | "offline";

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
    "relative flex size-[34px] cursor-pointer items-center justify-center rounded-rail-item outline-none transition-colors duration-(--motion-hover) ease-standard motion-reduce:transition-none [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "bg-(--glimmer-pick) text-(--glimmer-t1) shadow-glimmer-pick"
      : "text-(--glimmer-t3) hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1)",
  );
}

export function AppActivityRail({
  reserveMacosTrafficLights = false,
  skyState,
  onToggleOverride,
}: {
  readonly reserveMacosTrafficLights?: boolean;
  readonly skyState?: GlimmerSkyState | undefined;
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
      ? "size-1.5 rounded-full bg-(--glimmer-del)"
      : hubStatus.badgeKind === "waiting"
        ? "size-1.5 rounded-full bg-(--glimmer-warn)"
        : hubStatus.badgeKind === "working"
          ? "glimmer-lamp-sm"
          : hubStatus.badgeKind === "unread"
            ? "size-1.5 rounded-full bg-(--glimmer-accent)"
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

  const brandActive =
    skyState === "offline"
      ? false
      : skyState === "run" ||
        hubStatus.runningCount > 0 ||
        hubStatus.waitingCount > 0 ||
        transferActiveCount > 0;
  const brandState: GlimmerSkyState =
    skyState === "offline" ? "offline" : brandActive ? "run" : "idle";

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
          data-rail-brand-state={brandState}
          aria-label={toggleLabel}
          aria-pressed={open}
          onClick={onToggleOverride ?? toggleSidebar}
          className={cn(
            "group/rail-brand relative flex h-7 w-[34px] cursor-pointer items-center justify-center rounded-lg outline-none transition-colors duration-600 ease-out motion-reduce:transition-none [-webkit-app-region:no-drag] hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            brandActive ? "text-(--glimmer-lamp)" : "text-(--glimmer-t3)",
          )}
        >
          <StardustMark
            tone="neutral"
            className={cn(
              "size-4 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/rail-brand:opacity-0 group-focus-visible/rail-brand:opacity-0",
              brandActive && "glimmer-brand-glow",
            )}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-(--glimmer-t1) opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/rail-brand:opacity-100 group-focus-visible/rail-brand:opacity-100"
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
      className="relative z-42 hidden h-full w-12 shrink-0 flex-col items-center bg-sidebar text-sidebar-foreground select-none md:flex"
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

      <div className="flex w-full flex-col items-center gap-1 pt-1">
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
              <MessagesSquareIcon className="size-[18px]" aria-hidden="true" />
            </button>
          }
        />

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
              <BotMessageSquareIcon className="size-[18px]" aria-hidden="true" />
              {assistantDotClass ? (
                <span
                  aria-hidden="true"
                  data-rail-assistant-dot={hubStatus.badgeKind}
                  className={cn(
                    "pointer-events-none absolute top-[5px] right-[5px]",
                    assistantDotClass,
                  )}
                />
              ) : null}
            </Link>
          }
        />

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
              <LayoutGridIcon className="size-[18px]" aria-hidden="true" />
            </Link>
          }
        />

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
              <ArrowUpDownIcon className="size-[18px]" aria-hidden="true" />
              {transferActiveCount > 0 ? (
                <>
                  <span
                    aria-hidden="true"
                    data-rail-transfer-badge="active"
                    className="glimmer-num pointer-events-none absolute -top-0.5 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-(--glimmer-accent) px-1 text-4xs font-medium leading-none text-(--glimmer-accent-fg)"
                  >
                    {transferCountLabel}
                  </span>
                  {transferProgressPercent !== null ? (
                    <span
                      aria-hidden="true"
                      data-rail-transfer-progress={String(transferProgressPercent)}
                      className="pointer-events-none absolute inset-x-2 bottom-1 h-0.5 overflow-hidden rounded-full bg-(--glimmer-track)"
                    >
                      <span
                        className="block h-full rounded-full bg-(--glimmer-accent) transition-[width] duration-150"
                        style={{ width: `${transferProgressPercent}%` }}
                      />
                    </span>
                  ) : null}
                </>
              ) : transferBadge.hasError ? (
                <span
                  aria-hidden="true"
                  data-rail-transfer-badge="error"
                  className="pointer-events-none absolute top-[5px] right-[5px] size-1.5 rounded-full bg-(--glimmer-del)"
                />
              ) : null}
            </Link>
          }
        />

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
              <ActivityIcon className="size-[18px]" aria-hidden="true" />
            </Link>
          }
        />
      </div>

      <div className="mt-auto flex w-full flex-col items-center gap-1 pb-2.5">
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
                  <BookmarkIcon className="size-[18px]" aria-hidden="true" />
                </button>
              }
            />
          }
        />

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
              <ChartNoAxesColumnIcon className="size-[18px]" aria-hidden="true" />
            </Link>
          }
        />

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
              <SettingsIcon className="size-[18px]" aria-hidden="true" />
            </Link>
          }
        />
      </div>
    </nav>
  );
}
