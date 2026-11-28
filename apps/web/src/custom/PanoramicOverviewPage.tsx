import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  LayersIcon,
  LayoutGridIcon,
  ListIcon,
  NetworkIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { QuotaTopbar } from "../components/usage/QuotaTopbar";
import { isElectron } from "../env";
import { useThreadActions } from "../hooks/useThreadActions";
import { getProjectDisplayTitle } from "../i18n/projectTitle";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  PanoramicRelationshipGraph,
  PanoramicTransitionContainer,
} from "./PanoramicRelationshipGraph";
import { PANORAMIC_COLUMN_META, PanoramicThreadCard } from "./PanoramicThreadCard";
import { SwarmBoardView, fetchSwarmBoards, type SwarmBoardsPayload } from "./SwarmBoardView";
import { useOverviewText } from "./i18n/overviewText";
import {
  PANORAMIC_COLUMN_ORDER,
  buildPanoramicDashboard,
  dispatchOpenInSplitEvent,
  groupPanoramicRoots,
  matchesPanoramicStatusFilter,
  type PanoramicStatusFilter,
  type PanoramicThreadNode,
  type PanoramicViewMode,
} from "./panoramicDashboard.logic";

type OverviewTab = "threads" | "swarm";

interface ArchiveSubtasksDialogState {
  readonly parentKey: string;
  readonly targets: readonly EnvironmentThreadShell[];
}

const ALL_PROJECTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;
const ARCHIVE_FADEOUT_DELAY_MS = 160;

function requestSwarmBoards(input: {
  readonly abortRef: { current: AbortController | null };
  readonly inFlightRef: { current: boolean };
  readonly lastFetchedAtRef: { current: number | null };
  readonly showLoading: boolean;
  readonly onNowMs: (ms: number) => void;
  readonly onPayload: (payload: SwarmBoardsPayload) => void;
  readonly onError: (error: string | null) => void;
  readonly onLoadingChange: (loading: boolean) => void;
}) {
  input.abortRef.current?.abort();
  const controller = new AbortController();
  input.abortRef.current = controller;
  input.inFlightRef.current = true;
  if (input.showLoading) {
    input.onLoadingChange(true);
  }
  return fetchSwarmBoards({
    limit: 20,
    boardTail: 60,
    signal: controller.signal,
  })
    .then((result) => {
      if (controller.signal.aborted) return;
      const completedAt = Date.now();
      input.lastFetchedAtRef.current = completedAt;
      input.onNowMs(completedAt);
      if (result.ok) {
        input.onPayload(result.data);
        input.onError(null);
      } else if (result.error !== "aborted") {
        input.onError(result.error);
      }
    })
    .finally(() => {
      if (input.abortRef.current === controller) {
        input.inFlightRef.current = false;
        if (input.showLoading) {
          input.onLoadingChange(false);
        }
      }
    });
}

function waitMs(durationMs: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, durationMs);
  });
}

export function PanoramicOverviewPage() {
  const { t, locale } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const { archiveThread } = useThreadActions();

  const [activeTab, setActiveTab] = useState<OverviewTab>("threads");
  const [query, setQuery] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(ALL_PROJECTS_VALUE);
  const [statusFilter, setStatusFilter] = useState<PanoramicStatusFilter>("all");
  const [viewMode, setViewMode] = useState<PanoramicViewMode>("tree");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [archiveDialog, setArchiveDialog] = useState<ArchiveSubtasksDialogState | null>(null);
  const [fadingOutKeys, setFadingOutKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [archivingParentKey, setArchivingParentKey] = useState<string | null>(null);

  const [swarmPayload, setSwarmPayload] = useState<SwarmBoardsPayload | null>(null);
  const [swarmLoading, setSwarmLoading] = useState(false);
  const [swarmError, setSwarmError] = useState<string | null>(null);
  const [swarmAutoRefresh, setSwarmAutoRefresh] = useState(true);
  const swarmAbortRef = useRef<AbortController | null>(null);
  const swarmInFlightRef = useRef(false);
  const swarmLastFetchedAtRef = useRef<number | null>(null);

  const handleManualSwarmRefresh = async () => {
    await requestSwarmBoards({
      abortRef: swarmAbortRef,
      inFlightRef: swarmInFlightRef,
      lastFetchedAtRef: swarmLastFetchedAtRef,
      showLoading: true,
      onNowMs: setNowMs,
      onPayload: setSwarmPayload,
      onError: setSwarmError,
      onLoadingChange: setSwarmLoading,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort any in-flight Swarm board request on unmount.
  useEffect(() => {
    return () => {
      swarmAbortRef.current?.abort();
      swarmInFlightRef.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Issue one initial Swarm scan and run visibility-aware 8s polling only while the Swarm tab is active.
  useEffect(() => {
    const triggerFetch = () => {
      void requestSwarmBoards({
        abortRef: swarmAbortRef,
        inFlightRef: swarmInFlightRef,
        lastFetchedAtRef: swarmLastFetchedAtRef,
        showLoading: false,
        onNowMs: setNowMs,
        onPayload: setSwarmPayload,
        onError: setSwarmError,
        onLoadingChange: setSwarmLoading,
      });
    };

    const lastFetchedAt = swarmLastFetchedAtRef.current;
    const isFresh = lastFetchedAt !== null && Date.now() - lastFetchedAt < SWARM_POLL_INTERVAL_MS;

    if (
      !swarmInFlightRef.current &&
      (lastFetchedAt === null || (activeTab === "swarm" && !isFresh))
    ) {
      triggerFetch();
    }

    if (activeTab !== "swarm" || !swarmAutoRefresh) {
      return;
    }

    const tick = () => {
      if (document.visibilityState === "visible" && !swarmInFlightRef.current) {
        triggerFetch();
      }
    };
    const timer = window.setInterval(tick, SWARM_POLL_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !swarmInFlightRef.current) {
        triggerFetch();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeTab, swarmAutoRefresh]);

  const noProjectTitle = t("No project");
  const normalizedProjects = projects.map((project) => {
    const title = getProjectDisplayTitle(project, noProjectTitle);
    return title === project.title ? project : { ...project, title };
  });
  const projectsByKey = new Map<string, EnvironmentProject>();
  for (const project of normalizedProjects) {
    projectsByKey.set(`${project.environmentId}:${project.id}`, project);
  }

  const dashboard = buildPanoramicDashboard({
    threads,
    projects: normalizedProjects,
    query,
    projectKey: selectedProjectKey === ALL_PROJECTS_VALUE ? null : selectedProjectKey,
    statusFilter,
    viewMode,
  });

  const activeThreadCount = dashboard.summaryCounts.running + dashboard.summaryCounts.attention;
  const swarmCount = swarmPayload?.boards.length ?? 0;
  const hasActiveFilter =
    query.trim().length > 0 ||
    selectedProjectKey !== ALL_PROJECTS_VALUE ||
    statusFilter !== "all";

  const handleOpenThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const handleOpenInSplit = (thread: EnvironmentThreadShell) => {
    dispatchOpenInSplitEvent({
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
    });
    const mainHref = getMainAppHref();
    if (mainHref !== null && mainHref !== "/") {
      void navigateToMainApp();
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const handleToggleProjectFilter = (projectKey: string) => {
    setSelectedProjectKey((current) =>
      current === projectKey ? ALL_PROJECTS_VALUE : projectKey,
    );
  };

  const handleStatusPillClick = (next: PanoramicStatusFilter) => {
    setStatusFilter((current) => (next !== "all" && current === next ? "all" : next));
  };

  const handleResetFilters = () => {
    setQuery("");
    setSelectedProjectKey(ALL_PROJECTS_VALUE);
    setStatusFilter("all");
  };

  const handleRequestArchiveCompleted = (
    parentNode: PanoramicThreadNode,
    targets: readonly PanoramicThreadNode[],
  ) => {
    if (targets.length === 0 || archivingParentKey !== null) return;
    setArchiveDialog({
      parentKey: parentNode.key,
      targets: targets.map((node) => node.thread),
    });
  };

  const handleConfirmArchiveCompleted = async () => {
    if (archiveDialog === null || archivingParentKey !== null) return;
    const { parentKey, targets } = archiveDialog;
    const targetKeys = targets.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );

    setArchiveDialog(null);
    setArchivingParentKey(parentKey);
    setFadingOutKeys((current) => {
      const next = new Set(current);
      for (const key of targetKeys) next.add(key);
      return next;
    });

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reducedMotion && typeof window !== "undefined") {
      await waitMs(ARCHIVE_FADEOUT_DELAY_MS);
    }

    let failedCount = 0;
    for (const thread of targets) {
      const result = await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
      if (result._tag === "Failure") {
        failedCount += 1;
      }
    }

    setArchivingParentKey(null);
    setFadingOutKeys((current) => {
      const next = new Set(current);
      for (const key of targetKeys) next.delete(key);
      return next;
    });

    if (failedCount > 0) {
      toastManager.add({
        type: "error",
        title: t("Archive completed children failed"),
      });
    }
  };

  const selectedProjectTitle =
    selectedProjectKey === ALL_PROJECTS_VALUE
      ? t("All projects")
      : (dashboard.projectOptions.find((option) => option.key === selectedProjectKey)?.title ??
        t("All projects"));

  const statusPills: readonly {
    readonly id: PanoramicStatusFilter;
    readonly label: string;
    readonly count: number;
    readonly dotClass: string | null;
    readonly countClass: string;
  }[] = [
    {
      id: "all",
      label: t("All statuses"),
      count: dashboard.summaryCounts.total,
      dotClass: null,
      countClass: "text-foreground/80",
    },
    {
      id: "running",
      label: t("Running summary"),
      count: dashboard.summaryCounts.running,
      dotClass: "bg-primary",
      countClass:
        dashboard.summaryCounts.running > 0 ? "text-primary" : "text-muted-foreground/70",
    },
    {
      id: "attention",
      label: t("Needs attention summary"),
      count: dashboard.summaryCounts.attention,
      dotClass: dashboard.summaryCounts.error > 0 ? "bg-destructive" : "bg-warning",
      countClass:
        dashboard.summaryCounts.error > 0
          ? "text-destructive-foreground"
          : dashboard.summaryCounts.needsYou > 0
            ? "text-warning-foreground"
            : "text-muted-foreground/70",
    },
    {
      id: "done",
      label: t("Completed summary"),
      count: dashboard.summaryCounts.done,
      dotClass: "bg-success",
      countClass: "text-muted-foreground",
    },
  ];

  const transitionKey = `${statusFilter}:${selectedProjectKey}:${viewMode}`;
  const visibleFlatColumns = PANORAMIC_COLUMN_ORDER.filter((columnId) =>
    matchesPanoramicStatusFilter(columnId, statusFilter),
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} showQuota={false} className="border-b">
          <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <h1 className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
              <LayoutGridIcon className="hidden size-4 shrink-0 text-primary @min-[24rem]/quota-header:block" />
              {t("Panoramic board")}
            </h1>

            <div
              role="tablist"
              aria-label={t("Panoramic board")}
              className="[-webkit-app-region:no-drag] inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-card/65 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "threads"}
                onClick={() => {
                  setActiveTab("threads");
                  setNowMs(Date.now());
                }}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                  activeTab === "threads"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <LayersIcon className="size-3.5 shrink-0" />
                <span className="@max-[17rem]/quota-header:sr-only">{t("Threads")}</span>
                <Badge size="sm" variant={activeThreadCount > 0 ? "info" : "secondary"}>
                  {dashboard.totalVisibleThreads}
                </Badge>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "swarm"}
                onClick={() => {
                  setActiveTab("swarm");
                  setNowMs(Date.now());
                }}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                  activeTab === "swarm"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <UsersIcon className="size-3.5 shrink-0" />
                <span
                  className={
                    locale === "zh-CN"
                      ? "@max-[19.5rem]/quota-header:sr-only"
                      : "@max-[24rem]/quota-header:sr-only"
                  }
                >
                  {t("Swarm collaboration")}
                </span>
                <Badge size="sm" variant={swarmCount > 0 ? "success" : "secondary"}>
                  {swarmCount}
                </Badge>
              </button>
            </div>
          </div>
          <div className="@container/quota-header flex min-w-0 flex-1 justify-end">
            <div className="hidden min-w-0 max-w-full @min-[9rem]/quota-header:block">
              <QuotaTopbar />
            </div>
          </div>
        </WorkspacePageHeader>

        {activeTab === "threads" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Compact summary status filter bar + search/project/view controls */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/60 bg-background/95 px-4 py-2 sm:px-6">
              <div
                role="group"
                aria-label={t("Filter by status")}
                className="flex flex-wrap items-center gap-1"
              >
                {statusPills.map((pill, index) => {
                  const selected = statusFilter === pill.id;
                  return (
                    <Fragment key={pill.id}>
                      {index > 0 ? (
                        <span aria-hidden className="px-0.5 text-2xs text-border select-none">
                          ·
                        </span>
                      ) : null}
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => handleStatusPillClick(pill.id)}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium outline-none transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-colors motion-reduce:active:scale-100",
                          selected
                            ? "border-border/85 bg-card text-foreground shadow-xs dark:border-border dark:bg-accent"
                            : "border-transparent bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                        )}
                      >
                        {pill.dotClass ? (
                          <span
                            aria-hidden
                            className={cn(
                              "size-1.5 shrink-0 rounded-full transition-opacity duration-150",
                              pill.dotClass,
                              pill.count === 0 && !selected && "opacity-45",
                            )}
                          />
                        ) : null}
                        <span>{pill.label}</span>
                        <span
                          className={cn(
                            "text-2xs font-semibold tabular-nums transition-colors duration-150",
                            selected ? "text-foreground" : pill.countClass,
                          )}
                        >
                          {pill.count}
                        </span>
                      </button>
                    </Fragment>
                  );
                })}
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="flex w-48 items-center gap-1.5 sm:w-64">
                  <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="relative min-w-0 flex-1">
                    <Input
                      size="compact"
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t("Search threads placeholder")}
                      aria-label={t("Search threads")}
                    />
                    {query.length > 0 ? (
                      <button
                        type="button"
                        aria-label={t("Clear search")}
                        onClick={() => setQuery("")}
                        className="absolute top-1/2 right-2 z-10 inline-flex size-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <Select
                  value={selectedProjectKey}
                  onValueChange={(value) => setSelectedProjectKey(value ?? ALL_PROJECTS_VALUE)}
                >
                  <SelectTrigger
                    size="compact"
                    aria-label={t("Filter by project")}
                    className="w-36 shrink-0 sm:w-40"
                  >
                    <SelectValue>{selectedProjectTitle}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={ALL_PROJECTS_VALUE}>{t("All projects")}</SelectItem>
                    {dashboard.projectOptions.map((project) => (
                      <SelectItem key={project.key} value={project.key}>
                        {project.title} ({project.count})
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>

                <div
                  role="group"
                  aria-label={t("Threads")}
                  className="inline-flex items-center gap-0.5 rounded-md border border-border/70 bg-card/50 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={viewMode === "tree"}
                    onClick={() => setViewMode("tree")}
                    className={cn(
                      "inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      viewMode === "tree"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <NetworkIcon className="size-3" />
                    <span>{t("Relationship graph")}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "flat"}
                    onClick={() => setViewMode("flat")}
                    className={cn(
                      "inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      viewMode === "flat"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <ListIcon className="size-3" />
                    <span>{t("Status board")}</span>
                  </button>
                </div>

                {hasActiveFilter ? (
                  <Button size="xs" variant="ghost-muted" onClick={handleResetFilters}>
                    {t("Clear filters")}
                  </Button>
                ) : null}
              </div>
            </div>

            {dashboard.totalFilteredThreads === 0 && hasActiveFilter ? (
              <div className="panoramic-switch flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                <p className="text-sm font-medium text-foreground">{t("No matching threads")}</p>
                <p className="text-xs text-muted-foreground">{t("No matching threads hint")}</p>
                <Button size="xs" variant="outline" onClick={handleResetFilters}>
                  {t("Clear filters")}
                </Button>
              </div>
            ) : viewMode === "tree" ? (
              <PanoramicRelationshipGraph
                groups={groupPanoramicRoots(dashboard.columns)}
                projectsByKey={projectsByKey}
                selectedProjectKey={
                  selectedProjectKey === ALL_PROJECTS_VALUE ? null : selectedProjectKey
                }
                archivableCompletedByParent={dashboard.archivableCompletedByParent}
                fadingOutKeys={fadingOutKeys}
                archivingParentKey={archivingParentKey}
                transitionKey={transitionKey}
                nowMs={nowMs}
                onOpenThread={handleOpenThread}
                onOpenSplit={handleOpenInSplit}
                onToggleProjectFilter={handleToggleProjectFilter}
                onRequestArchiveCompleted={handleRequestArchiveCompleted}
              />
            ) : (
              <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 xl:overflow-hidden">
                <PanoramicTransitionContainer
                  key={transitionKey}
                  className={cn(
                    "grid grid-cols-1 gap-3 xl:h-full",
                    visibleFlatColumns.length === 1
                      ? "mx-auto max-w-2xl"
                      : visibleFlatColumns.length === 2
                        ? "md:grid-cols-2"
                        : "md:grid-cols-2 xl:grid-cols-4",
                  )}
                >
                  {visibleFlatColumns.map((columnId) => {
                    const meta = PANORAMIC_COLUMN_META[columnId];
                    const items = dashboard.columns[columnId];
                    return (
                      <section
                        key={columnId}
                        className="flex min-h-48 flex-col rounded-xl border border-border/60 bg-card/35 xl:min-h-0"
                      >
                        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3 py-2">
                          <div className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className={cn("size-2 shrink-0 rounded-full", meta.dotClass)}
                            />
                            <h2 className="text-xs font-semibold text-foreground">
                              {t(meta.titleKey)}
                            </h2>
                          </div>
                          <span className="text-2xs font-semibold tabular-nums text-muted-foreground">
                            {items.length}
                          </span>
                        </header>

                        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2.5 xl:overflow-y-auto">
                          {items.length === 0 ? (
                            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center text-2xs text-muted-foreground">
                              {columnId === "error" ? (
                                <AlertCircleIcon className="size-4 opacity-50" />
                              ) : columnId === "done" ? (
                                <CheckCircle2Icon className="size-4 opacity-50" />
                              ) : null}
                              <span>{t("No threads in this column")}</span>
                            </div>
                          ) : (
                            items.map((node, index) => (
                              <PanoramicThreadCard
                                key={node.key}
                                node={node}
                                viewMode="flat"
                                {...(index < 6 ? { staggerIndex: index } : {})}
                                isArchiving={fadingOutKeys.has(node.key)}
                                nowMs={nowMs}
                                onOpenThread={handleOpenThread}
                                onOpenSplit={handleOpenInSplit}
                              />
                            ))
                          )}
                        </div>
                      </section>
                    );
                  })}
                </PanoramicTransitionContainer>
              </div>
            )}
          </div>
        ) : (
          <SwarmBoardView
            payload={swarmPayload}
            loading={swarmLoading}
            error={swarmError}
            autoRefresh={swarmAutoRefresh}
            onAutoRefreshChange={setSwarmAutoRefresh}
            onRefresh={() => void handleManualSwarmRefresh()}
            nowMs={nowMs}
          />
        )}
      </div>

      <AlertDialog
        open={archiveDialog !== null}
        onOpenChange={(open) => {
          if (!open) setArchiveDialog(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Archive completed children")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Archive completed children confirm", {
                count: archiveDialog?.targets.length ?? 0,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline">{t("Cancel")}</Button>} />
            <Button variant="default" onClick={() => void handleConfirmArchiveCompleted()}>
              {t("Confirm archive")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SidebarInset>
  );
}
