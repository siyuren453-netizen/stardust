import { AuthOrchestrationReadScope, type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  InboxIcon,
  LayoutGridIcon,
  PackageIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  subscribeSharedBuildProgress,
  type BuildProgressJob,
} from "../../custom/buildProgressClient";
import { subscribeSharedPeerWaits, type ActivePeerWait } from "../../custom/peerDispatchClient";
import { isElectron } from "../../env";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarTrigger, useSidebar, useSidebarVisibility } from "../ui/sidebar";
import { useNavigateToMainApp } from "./mainAppLocation";

interface UtilityNavItem {
  readonly id: string;
  readonly to: "/bots" | "/transfer" | "/overview" | "/metrics" | "/usage" | "/settings";
  readonly labelKey: string;
  readonly icon: typeof BotIcon;
  readonly matches: (pathname: string) => boolean;
}

const UTILITY_NAV_ITEMS: readonly UtilityNavItem[] = [
  {
    id: "bots",
    to: "/bots",
    labelKey: "Assistant",
    icon: BotIcon,
    matches: (pathname) => pathname === "/bots" || pathname.startsWith("/bots/"),
  },
  {
    id: "transfer",
    to: "/transfer",
    labelKey: "Transfer box",
    icon: InboxIcon,
    matches: (pathname) => pathname === "/transfer",
  },
  {
    id: "overview",
    to: "/overview",
    labelKey: "Panoramic view",
    icon: LayoutGridIcon,
    matches: (pathname) => pathname === "/overview",
  },
  {
    id: "metrics",
    to: "/metrics",
    labelKey: "System metrics",
    icon: ActivityIcon,
    matches: (pathname) => pathname === "/metrics",
  },
  {
    id: "usage",
    to: "/usage",
    labelKey: "Usage",
    icon: ChartNoAxesColumnIcon,
    matches: (pathname) => pathname === "/usage",
  },
  {
    id: "settings",
    to: "/settings",
    labelKey: "Settings",
    icon: SettingsIcon,
    matches: (pathname) => pathname === "/settings" || pathname.startsWith("/settings/"),
  },
];

function UtilityCollapsedStatusPillForEnvironment({
  environmentId,
  showSidebar,
}: {
  readonly environmentId: EnvironmentId;
  readonly showSidebar: boolean;
}) {
  const text = useUiText();
  const navigate = useNavigate();
  const { toggleSidebar } = useSidebar();
  const [runningBuilds, setRunningBuilds] = useState<readonly BuildProgressJob[]>([]);
  const [waits, setWaits] = useState<readonly ActivePeerWait[]>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to shared build-progress snapshot while sidebar is collapsed
  useEffect(
    () =>
      subscribeSharedBuildProgress(environmentId, ({ jobs }) => {
        setRunningBuilds(jobs.filter((job) => job.status === "running"));
      }),
    [environmentId],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to shared active-waits snapshot while sidebar is collapsed
  useEffect(
    () =>
      subscribeSharedPeerWaits(environmentId, ({ waits: nextWaits }) => {
        setWaits(nextWaits);
      }),
    [environmentId],
  );

  if (runningBuilds.length === 0 && waits.length === 0) return null;

  const topBuild = runningBuilds[0];
  const topBuildPercent = topBuild
    ? Math.min(100, Math.max(0, Math.round(topBuild.percent)))
    : null;
  const topWait = waits[0];

  return (
    <div
      data-utility-status-pills=""
      className="ml-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
    >
      {topBuild && topBuildPercent !== null ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-utility-build-pill=""
              aria-label={text("Building · {count}", { count: runningBuilds.length })}
              onClick={() => {
                if (showSidebar) {
                  toggleSidebar();
                } else {
                  void navigate({ to: "/overview" });
                }
              }}
              className="glimmer-num inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-info/30 bg-info/12 px-2 text-2xs font-medium whitespace-nowrap text-info-foreground transition-colors hover:bg-info/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <PackageIcon className="size-3 shrink-0" aria-hidden />
              <span>
                {runningBuilds.length > 1
                  ? `${runningBuilds.length} · ${topBuildPercent}%`
                  : `${topBuildPercent}%`}
              </span>
            </button>
          }
          label={`${topBuild.label || topBuild.project} · ${topBuildPercent}%`}
          side="bottom"
        />
      ) : null}

      {topWait ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-utility-wait-pill=""
              aria-label={text("Active waits · {count}", { count: waits.length })}
              onClick={() => {
                if (waits.length === 1 && topWait.targetThreadId.trim()) {
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams({
                      environmentId,
                      threadId: ThreadId.make(topWait.targetThreadId),
                    }),
                  });
                } else if (showSidebar) {
                  toggleSidebar();
                }
              }}
              className="glimmer-num inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-(--glimmer-accent)/30 bg-(--glimmer-accent-soft) px-2 text-2xs font-medium whitespace-nowrap text-(--glimmer-accent) transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ArrowLeftRightIcon className="size-3 shrink-0" aria-hidden />
              <span>{waits.length}</span>
            </button>
          }
          label={`${topWait.sourceTitle || topWait.sourceThreadId} → ${topWait.targetTitle || topWait.targetThreadId}`}
          side="bottom"
        />
      ) : null}
    </div>
  );
}

function UtilityCollapsedStatusPill({ showSidebar }: { readonly showSidebar: boolean }) {
  const environmentId = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!environmentId || !canRead) return null;
  return (
    <UtilityCollapsedStatusPillForEnvironment
      key={environmentId}
      environmentId={environmentId}
      showSidebar={showSidebar}
    />
  );
}

export function UtilityQuickNavBar({
  showSidebar,
  sidebarToggleLabel,
  sidebarToggleTooltip,
  macosCollapsedInset = false,
}: {
  readonly showSidebar: boolean;
  readonly sidebarToggleLabel: string;
  readonly sidebarToggleTooltip: string;
  readonly macosCollapsedInset?: boolean;
}) {
  const text = useUiText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });
  const isSidebarVisible = useSidebarVisibility();

  const backToThreadsLabel = text("Back to threads");
  const threadsLabel = text("Threads");

  return (
    <nav
      aria-label={text("Quick navigation")}
      data-utility-quick-nav=""
      className={cn(
        "relative z-40 flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] max-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1.5 border-b border-border/60 bg-background px-2.5",
        isElectron && "drag-region",
        "wco:pr-(--workspace-native-controls-inset)",
        macosCollapsedInset && !isSidebarVisible && "pl-(--workspace-controls-left)",
      )}
    >
      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        {showSidebar ? (
          <SharedTooltipTrigger
            render={
              <SidebarTrigger
                variant="ghost"
                className={cn(isSidebarVisible && "md:hidden")}
                aria-label={sidebarToggleLabel}
              />
            }
            label={sidebarToggleTooltip}
            side="bottom"
          />
        ) : null}

        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-utility-nav-back=""
              onClick={() => void navigateToMainApp()}
              aria-label={backToThreadsLabel}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-(--glimmer-accent)/40 hover:bg-(--glimmer-accent-soft) hover:text-(--glimmer-accent) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ArrowLeftIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">{threadsLabel}</span>
            </button>
          }
          label={backToThreadsLabel}
          side="bottom"
        />
      </div>

      <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70" />

      <div
        role="list"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [-webkit-app-region:no-drag]"
      >
        {UTILITY_NAV_ITEMS.map((item) => {
          const active = item.matches(pathname);
          const Icon = item.icon;
          const label = text(item.labelKey);
          return (
            <SharedTooltipTrigger
              key={item.id}
              render={
                <button
                  type="button"
                  role="listitem"
                  data-utility-nav-item={item.id}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    if (active) return;
                    void navigate({ to: item.to });
                  }}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active
                      ? "bg-(--glimmer-accent-soft) font-medium text-(--glimmer-accent)"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span className={cn(!active && "max-sm:hidden")}>{label}</span>
                </button>
              }
              label={label}
              side="bottom"
            />
          );
        })}
      </div>

      {!isSidebarVisible ? <UtilityCollapsedStatusPill showSidebar={showSidebar} /> : null}
    </nav>
  );
}
