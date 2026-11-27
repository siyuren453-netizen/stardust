import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { AuthProvidersManageScope } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  GaugeIcon,
  LayersIcon,
  LayoutGridIcon,
  ListIcon,
  NetworkIcon,
  RefreshCwIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { SidebarInset } from "../components/ui/sidebar";
import { barColor, PaceIcon } from "../components/usage/UsageLimits";
import { createQuotaAccountsSelector } from "../components/usage/quotaTopbarModel";
import { quotaWindowLabel } from "../components/usage/usageQuotaPresentation";
import { isElectron } from "../env";
import { getProjectDisplayTitle } from "../i18n/projectTitle";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { PanoramicRelationshipGraph } from "./PanoramicRelationshipGraph";
import { PANORAMIC_COLUMN_META, PanoramicThreadCard } from "./PanoramicThreadCard";
import { SwarmBoardView, fetchSwarmBoards, type SwarmBoardsPayload } from "./SwarmBoardView";
import { useOverviewText } from "./i18n/overviewText";
import {
  PANORAMIC_COLUMN_ORDER,
  buildPanoramicDashboard,
  buildPanoramicQuotaSummary,
  dispatchOpenInSplitEvent,
  groupPanoramicRoots,
  type PanoramicQuotaTone,
  type PanoramicViewMode,
} from "./panoramicDashboard.logic";

type OverviewTab = "threads" | "swarm";

const ALL_PROJECTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;

function quotaToneDotClass(tone: PanoramicQuotaTone): string {
  if (tone === "danger") return "bg-destructive";
  if (tone === "warning") return "bg-warning";
  return "bg-success";
}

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

function PanoramicQuotaBentoBar() {
  const { t, locale } = useOverviewText();
  const navigate = useNavigate();
  const [selectAccounts] = useState(createQuotaAccountsSelector);
  const accounts = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectAccounts,
  );
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const summary = buildPanoramicQuotaSummary(accounts, nowMs);
  const previewAccounts = summary.accounts.slice(0, 2);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await Promise.all(
      [...appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom)].map(
        ([environmentId, presentation]) => {
          if (
            presentation.connection.phase !== "connected" ||
            !readEnvironmentScope(environmentId, AuthProvidersManageScope)
          ) {
            return;
          }
          return refreshUsageLimits(
            environmentId,
            () => refreshProviders({ environmentId, input: {} }),
            false,
          );
        },
      ),
    )
      .catch(() => undefined)
      .finally(() => {
        setNowMs(Date.now());
        setRefreshing(false);
      });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) setNowMs(Date.now());
      }}
    >
      {/* Layer 1: Compact remaining quota capsule */}
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={t("Quota overview")}
            className="[-webkit-app-region:no-drag] hidden h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-card/75 px-2.5 text-xs whitespace-nowrap text-foreground transition-colors outline-none hover:border-border hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[4.5rem]/panoramic-quota:inline-flex"
          >
            {summary.accountCount > 0 ? (
              <>
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", quotaToneDotClass(summary.tone))}
                />
                <span className="hidden min-w-0 items-center gap-2 @min-[18rem]/panoramic-quota:inline-flex">
                  {previewAccounts.map((account) => (
                    <span
                      key={account.id}
                      className="inline-flex min-w-0 items-center gap-1 text-2xs tabular-nums"
                    >
                      <span className="max-w-20 truncate text-muted-foreground">
                        {account.title}
                      </span>
                      <span className="shrink-0 font-medium text-foreground">
                        {account.lowestRemaining}%
                      </span>
                    </span>
                  ))}
                  {summary.accountCount > previewAccounts.length ? (
                    <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                      +{summary.accountCount - previewAccounts.length}
                    </span>
                  ) : null}
                </span>
                <span className="inline-flex items-center gap-1 text-2xs font-medium tabular-nums @min-[18rem]/panoramic-quota:hidden">
                  <span className="hidden @min-[10rem]/panoramic-quota:inline">
                    {t("Account quota")}
                  </span>
                  <span>{summary.lowestRemaining}%</span>
                </span>
              </>
            ) : (
              <>
                <GaugeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="hidden text-2xs text-muted-foreground @min-[10rem]/panoramic-quota:inline">
                  {t("Account quota")}
                </span>
              </>
            )}
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
          </button>
        }
      />

      {/* Layer 2: Multi-account Bento popover with 5h / weekly bars & reset countdown */}
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <PopoverTitle>{t("Quota overview")}</PopoverTitle>
            {summary.accountCount > 0 ? (
              <Badge size="sm" variant="secondary">
                {t("{count} accounts", { count: summary.accountCount })}
              </Badge>
            ) : null}
            {summary.tightAccountCount > 0 ? (
              <Badge size="sm" variant={summary.tone === "danger" ? "error" : "warning"}>
                {t("Tight quota count", { count: summary.tightAccountCount })}
              </Badge>
            ) : null}
          </div>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCwIcon />
            <span>{refreshing ? t("Refreshing quota") : t("Refresh quota")}</span>
          </Button>
        </div>

        <div className="mt-2.5 flex max-h-80 flex-col gap-2 overflow-y-auto pr-0.5">
          {summary.accounts.length === 0 ? (
            <div className="rounded-lg border border-border/60 bg-muted/35 px-3 py-4 text-center">
              <p className="text-xs font-medium text-foreground">{t("No quota data yet")}</p>
              <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">
                {t("No quota data hint")}
              </p>
            </div>
          ) : (
            summary.accounts.map((account) => {
              const color = barColor(account.driver);
              return (
                <div
                  key={account.id}
                  className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card/65 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          quotaToneDotClass(account.tone),
                        )}
                      />
                      <span className="truncate text-xs font-semibold text-foreground">
                        {account.title}
                      </span>
                      {account.alias ? (
                        <span className="truncate text-2xs text-muted-foreground">
                          {account.alias}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!account.connected || account.failed ? (
                        <Badge size="sm" variant="warning">
                          {t("Stale reading")}
                        </Badge>
                      ) : null}
                      <span className="text-xs font-semibold tabular-nums text-foreground">
                        {t("{percent}% left", { percent: account.lowestRemaining })}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {account.windows.slice(0, 3).map((window) => {
                      const localizedLabel =
                        window.kind === "session" && window.windowDurationMins === 300
                          ? t("Session 5h window")
                          : window.kind === "weekly" && /^(weekly|week)$/i.test(window.label)
                            ? t("Weekly window")
                            : quotaWindowLabel(window.label, locale === "zh-CN");
                      return (
                        <div key={window.id} className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2 text-2xs">
                            <span className="truncate text-muted-foreground">{localizedLabel}</span>
                            <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-muted-foreground">
                              {window.pace ? <PaceIcon pace={window.pace} /> : null}
                              <span className="font-medium text-foreground">
                                {window.remainingPercent}%
                              </span>
                              <span>
                                {window.resetsIn
                                  ? t("Resets {when}", { when: window.resetsIn })
                                  : t("No reset time")}
                              </span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full transition-[width] duration-200"
                              style={{
                                width: `${window.remainingPercent}%`,
                                backgroundColor: color,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Layer 3: Direct link to full /usage page */}
        <Separator className="my-2.5" />
        <div className="flex items-center justify-end">
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setOpen(false);
              void navigate({ to: "/usage" });
            }}
          >
            <span>{t("Open full usage page")}</span>
            <ArrowUpRightIcon />
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function PanoramicOverviewPage() {
  const { t, locale } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const threads = useQuietThreadShells();
  const projects = useProjects();

  const [activeTab, setActiveTab] = useState<OverviewTab>("threads");
  const [query, setQuery] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(ALL_PROJECTS_VALUE);
  const [viewMode, setViewMode] = useState<PanoramicViewMode>("tree");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Swarm board live state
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
  const dashboard = buildPanoramicDashboard({
    threads,
    projects: projects.map((project) => {
      const title = getProjectDisplayTitle(project, noProjectTitle);
      return title === project.title ? project : { ...project, title };
    }),
    query,
    projectKey: selectedProjectKey === ALL_PROJECTS_VALUE ? null : selectedProjectKey,
    viewMode,
  });

  const activeThreadCount =
    dashboard.counts.running + dashboard.counts.needs_you + dashboard.counts.error;
  const swarmCount = swarmPayload?.boards.length ?? 0;
  const hasActiveFilter = query.trim().length > 0 || selectedProjectKey !== ALL_PROJECTS_VALUE;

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

  const selectedProjectTitle =
    selectedProjectKey === ALL_PROJECTS_VALUE
      ? t("All projects")
      : (dashboard.projectOptions.find((option) => option.key === selectedProjectKey)?.title ??
        t("All projects"));

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* Top bar */}
        <WorkspacePageHeader electron={isElectron} showQuota={false} className="border-b">
          <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <h1 className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
              <LayoutGridIcon className="hidden size-4 shrink-0 text-primary @min-[24rem]/quota-header:block" />
              {t("Panoramic board")}
            </h1>

            {/* Dual view switch */}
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

          <div className="@container/panoramic-quota flex min-w-0 flex-1 justify-end">
            <PanoramicQuotaBentoBar />
          </div>
        </WorkspacePageHeader>

        {activeTab === "threads" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Search, project filter & tree/flat toggle */}
            <div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-card/35 px-4 py-2.5">
              <div className="flex min-w-44 flex-1 items-center gap-1.5 sm:max-w-xs">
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
                  className="w-44 shrink-0"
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
                className="inline-flex items-center gap-0.5 rounded-md border border-border/70 bg-background/80 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === "tree"}
                  onClick={() => setViewMode("tree")}
                  className={cn(
                    "inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                    viewMode === "tree"
                      ? "bg-accent text-foreground"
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
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ListIcon className="size-3" />
                  <span>{t("Status board")}</span>
                </button>
              </div>

              <div className="ms-auto flex items-center gap-2 text-2xs tabular-nums text-muted-foreground">
                <span>
                  {t("Showing {shown} of {total} threads", {
                    shown: dashboard.totalFilteredThreads,
                    total: dashboard.totalVisibleThreads,
                  })}
                </span>
                {hasActiveFilter ? (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => {
                      setQuery("");
                      setSelectedProjectKey(ALL_PROJECTS_VALUE);
                    }}
                  >
                    {t("Clear filters")}
                  </Button>
                ) : null}
              </div>
            </div>

            {dashboard.totalFilteredThreads === 0 && hasActiveFilter ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                <p className="text-sm font-medium text-foreground">{t("No matching threads")}</p>
                <p className="text-xs text-muted-foreground">{t("No matching threads hint")}</p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setSelectedProjectKey(ALL_PROJECTS_VALUE);
                  }}
                >
                  {t("Clear filters")}
                </Button>
              </div>
            ) : viewMode === "tree" ? (
              <PanoramicRelationshipGraph
                groups={groupPanoramicRoots(dashboard.columns)}
                nowMs={nowMs}
                onOpenThread={handleOpenThread}
                onOpenSplit={handleOpenInSplit}
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 xl:overflow-hidden">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:h-full xl:grid-cols-4">
                  {PANORAMIC_COLUMN_ORDER.map((columnId) => {
                    const meta = PANORAMIC_COLUMN_META[columnId];
                    const items = dashboard.columns[columnId];
                    return (
                      <section
                        key={columnId}
                        className="flex min-h-48 flex-col rounded-xl border border-border/70 bg-card/55 xl:min-h-0"
                      >
                        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/55 px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className={cn("size-2 shrink-0 rounded-full", meta.dotClass)}
                            />
                            <h2 className="text-xs font-semibold text-foreground">
                              {t(meta.titleKey)}
                            </h2>
                          </div>
                          <Badge
                            size="sm"
                            variant={items.length > 0 ? meta.badgeVariant : "secondary"}
                          >
                            {items.length}
                          </Badge>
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
                            items.map((node) => (
                              <PanoramicThreadCard
                                key={node.key}
                                node={node}
                                viewMode="flat"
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
                </div>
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
    </SidebarInset>
  );
}
