import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useLocation, useRouter } from "@tanstack/react-router";
import { BookmarkIcon, CompassIcon, FilterIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useProjects, useQuietThreadShells } from "../state/entities";
import { THREAD_PLACEMENT_DRAG_TYPE } from "../sidebarThreadPlacement";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  getSplitWorkbenchSnapshot,
  isSplitWorkbenchChromeVisible,
  openThreadFromSidebar,
} from "./splitWorkbench";
import { cn } from "../lib/utils";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { Switch } from "../components/ui/switch";
import { useCustomText } from "./i18n/customText";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { useMasterOrchestratorState } from "./orchestratorRooms";
import { QuickPromptsPopover } from "./QuickPromptsPopover";
import {
  summarizePersonalActiveThreads,
  type PersonalThreadStatusKind,
} from "./activeThreadStatus";
import { setActiveOnlyFilter, usePersonalPreferences } from "./personalPreferences";

function statusDotClassName(kind: PersonalThreadStatusKind | "idle"): string {
  if (kind === "error") return "bg-destructive";
  if (kind === "attention") return "bg-warning";
  if (kind === "running") return "bg-sidebar-running-dot";
  return "bg-sidebar-muted-foreground/45";
}

function statusTextClassName(kind: PersonalThreadStatusKind): string {
  if (kind === "error") return "text-destructive";
  if (kind === "attention") return "text-warning-foreground";
  return "text-muted-foreground";
}

export function SidebarPersonalDeck() {
  const t = useCustomText();
  const { t: orchT } = useOrchestratorRoomsText();
  const { showSidebarQuickBar, activeOnlyFilter } = usePersonalPreferences();
  const { showInSidebar: showOrchestratorInSidebar } = useMasterOrchestratorState();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const router = useRouter();
  const isOnOrchestrator = useLocation({
    select: (location) => location.pathname === "/orchestrator",
  });
  const { isMobile, setOpenMobile } = useSidebar();
  const [overviewOpen, setOverviewOpen] = useState(false);

  if (!showSidebarQuickBar && !activeOnlyFilter) {
    return null;
  }

  const summary = summarizePersonalActiveThreads(threads);
  const projectTitleByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );

  if (!showSidebarQuickBar && activeOnlyFilter) {
    return (
      <div className="mt-1.5 flex items-center justify-between gap-1.5 rounded-md border border-sidebar-border bg-sidebar-row-selected px-2 py-1 text-xs text-sidebar-foreground">
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <FilterIcon className="size-3 shrink-0 text-(--sidebar-icon-color)" />
          <span className="truncate">{t("Active threads only")}</span>
          <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
            {summary.totalCount}
          </span>
        </span>
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={t("Close active threads filter")}
          onClick={() => setActiveOnlyFilter(false)}
        >
          <XIcon />
        </Button>
      </div>
    );
  }

  const leadingStatus: PersonalThreadStatusKind | "idle" =
    summary.error.length > 0
      ? "error"
      : summary.attention.length > 0
        ? "attention"
        : summary.running.length > 0
          ? "running"
          : "idle";

  const breakdownParts = [
    summary.running.length > 0 ? t("Running {count}", { count: summary.running.length }) : null,
    summary.attention.length > 0
      ? t("Attention {count}", { count: summary.attention.length })
      : null,
    summary.error.length > 0 ? t("Errors {count}", { count: summary.error.length }) : null,
  ].filter((part): part is string => part !== null);

  return (
    <div
      className="@container/deck mt-1.5 flex items-center gap-1"
      data-slot="sidebar-personal-deck"
    >
      <Popover open={overviewOpen} onOpenChange={setOverviewOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("Active threads overview")}
              className={cn(
                "flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                activeOnlyFilter
                  ? "border-sidebar-border bg-sidebar-row-selected text-sidebar-foreground"
                  : "border-transparent text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full transition-colors",
                  statusDotClassName(leadingStatus),
                )}
              />
              <span className="min-w-0 flex-1 truncate text-left">
                {activeOnlyFilter ? t("Active only") : t("Active")}
              </span>
              <span className="shrink-0 text-2xs tabular-nums">{summary.totalCount}</span>
            </button>
          }
        />
        <PopoverPopup side="right" align="start" width="md" padding="compact">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>{t("Active threads overview")}</PopoverTitle>
            <span className="text-2xs tabular-nums text-muted-foreground">
              {breakdownParts.length > 0 ? breakdownParts.join(" · ") : t("All idle")}
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5">
            <label
              htmlFor="sidebar-active-only-filter"
              className="min-w-0 flex-1 cursor-pointer select-none"
            >
              <span className="block text-xs font-medium text-foreground">
                {t("Active threads only")}
              </span>
              <span className="block text-2xs text-muted-foreground">
                {t("Show only running, pending, or failed threads")}
              </span>
            </label>
            <Switch
              id="sidebar-active-only-filter"
              size="sm"
              checked={activeOnlyFilter}
              onCheckedChange={setActiveOnlyFilter}
            />
          </div>

          <Separator className="my-2" />

          {summary.ordered.length > 0 ? (
            <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto pr-0.5">
              {summary.ordered.map(({ thread, status }) => {
                const projectTitle =
                  projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
                return (
                  <li key={`${thread.environmentId}:${thread.id}`}>
                    <button
                      type="button"
                      draggable={!isMobile}
                      onDragStart={(event) => {
                        const ref = scopeThreadRef(thread.environmentId, thread.id);
                        event.dataTransfer.setData(
                          THREAD_PLACEMENT_DRAG_TYPE,
                          scopedThreadKey(ref),
                        );
                        event.dataTransfer.setData("text/plain", thread.title.trim());
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => {
                        setOverviewOpen(false);
                        if (isMobile) setOpenMobile(false);
                        const ref = scopeThreadRef(thread.environmentId, thread.id);
                        if (
                          !isMobile &&
                          isSplitWorkbenchChromeVisible(getSplitWorkbenchSnapshot())
                        ) {
                          const outcome = openThreadFromSidebar({
                            environmentId: ref.environmentId,
                            threadId: ref.threadId,
                            ...(thread.title.trim() ? { title: thread.title.trim() } : {}),
                          });
                          if (outcome.handledInPane) return;
                          void router.navigate({
                            to: "/$environmentId/$threadId",
                            params: buildThreadRouteParams(
                              scopeThreadRef(
                                outcome.navigateTo.environmentId as EnvironmentId,
                                outcome.navigateTo.threadId as ThreadId,
                              ),
                            ),
                          });
                          return;
                        }
                        void router.navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(ref),
                        });
                      }}
                      className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          statusDotClassName(status.kind),
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-baseline justify-between gap-2">
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">
                            {thread.title.trim() || t("Untitled thread")}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 text-2xs tabular-nums",
                              statusTextClassName(status.kind),
                            )}
                          >
                            {t(status.labelKey)}
                          </span>
                        </span>
                        {projectTitle ? (
                          <span className="block truncate text-2xs text-muted-foreground">
                            {projectTitle}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 py-4 text-center">
              <p className="text-xs text-muted-foreground">
                {t("No running, pending, or failed threads right now")}
              </p>
              {activeOnlyFilter ? (
                <Button size="xs" variant="outline" onClick={() => setActiveOnlyFilter(false)}>
                  {t("Show all threads")}
                </Button>
              ) : null}
            </div>
          )}
        </PopoverPopup>
      </Popover>

      {showOrchestratorInSidebar ? (
        <SharedTooltipTrigger
          label={orchT("Master orchestrator")}
          side="bottom"
          render={
            <button
              type="button"
              aria-label={orchT("Master orchestrator")}
              aria-current={isOnOrchestrator ? "page" : undefined}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void router.navigate({ href: "/orchestrator" });
              }}
              className={cn(
                "flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border px-1.5 text-xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                isOnOrchestrator
                  ? "border-sidebar-border bg-sidebar-row-selected text-sidebar-foreground"
                  : "border-transparent text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              )}
            />
          }
        >
          <CompassIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
        </SharedTooltipTrigger>
      ) : null}

      <QuickPromptsPopover
        side="right"
        align="start"
        trigger={
          <SharedTooltipTrigger
            label={t("Quick prompts")}
            side="bottom"
            render={
              <button
                type="button"
                aria-label={t("Quick prompts")}
                className="flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border border-transparent px-1.5 text-xs font-medium text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <BookmarkIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
            <span className="hidden @[17rem]/deck:inline">{t("Prompts")}</span>
          </SharedTooltipTrigger>
        }
      />
    </div>
  );
}
