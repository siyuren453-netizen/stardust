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
  ChevronRightIcon,
  Columns2Icon,
  GaugeIcon,
  GitBranchIcon,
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
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { barColor, PaceIcon } from "../components/usage/UsageLimits";
import { createQuotaAccountsSelector } from "../components/usage/quotaTopbarModel";
import { quotaWindowLabel } from "../components/usage/usageQuotaPresentation";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { SwarmBoardView, fetchSwarmBoards, type SwarmBoardsPayload } from "./SwarmBoardView";
import { useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import {
  PANORAMIC_COLUMN_ORDER,
  buildPanoramicDashboard,
  buildPanoramicQuotaSummary,
  dispatchOpenInSplitEvent,
  formatCompactRelativeTime,
  type PanoramicColumnId,
  type PanoramicQuotaTone,
  type PanoramicThreadNode,
  type PanoramicViewMode,
} from "./panoramicDashboard.logic";

type OverviewTab = "threads" | "swarm";

const ALL_PROJECTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;
const MAX_TREE_RENDER_DEPTH = 4;

const COLUMN_META: Record<
  PanoramicColumnId,
  {
    readonly titleKey: OverviewCopyKey;
    readonly dotClass: string;
    readonly badgeVariant: "info" | "warning" | "success" | "error";
  }
> = {
  running: {
    titleKey: "Running column",
    dotClass: "bg-sidebar-running-dot",
    badgeVariant: "info",
  },
  needs_you: {
    titleKey: "Needs you column",
    dotClass: "bg-warning",
    badgeVariant: "warning",
  },
  done: {
    titleKey: "Done column",
    dotClass: "bg-success",
    badgeVariant: "success",
  },
  error: {
    titleKey: "Error column",
    dotClass: "bg-destructive",
    badgeVariant: "error",
  },
};

function quotaToneDotClass(tone: PanoramicQuotaTone): string {
  if (tone === "danger") return "bg-destructive";
  if (tone === "warning") return "bg-warning";
  return "bg-success";
}

function statusDotForColumn(column: PanoramicColumnId): string {
  return COLUMN_META[column].dotClass;
}

function statusBadgeVariantForColumn(
  column: PanoramicColumnId,
): "info" | "warning" | "secondary" | "error" {
  if (column === "running") return "info";
  if (column === "needs_you") return "warning";
  if (column === "error") return "error";
  return "secondary";
}

function shortModelName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const segments = trimmed.split("/");
  return segments.at(-1) ?? trimmed;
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
            className="[-webkit-app-region:no-drag] inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-card/75 px-2.5 text-xs text-foreground transition-colors outline-none hover:border-border hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {summary.accountCount > 0 ? (
              <>
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", quotaToneDotClass(summary.tone))}
                />
                <span className="hidden items-center gap-2 md:inline-flex">
                  {previewAccounts.map((account) => (
                    <span
                      key={account.id}
                      className="inline-flex items-center gap-1 text-2xs tabular-nums"
                    >
                      <span className="max-w-20 truncate text-muted-foreground">
                        {account.title}
                      </span>
                      <span className="font-medium text-foreground">
                        {account.lowestRemaining}%
                      </span>
                    </span>
                  ))}
                  {summary.accountCount > previewAccounts.length ? (
                    <span className="text-2xs tabular-nums text-muted-foreground">
                      +{summary.accountCount - previewAccounts.length}
                    </span>
                  ) : null}
                </span>
                <span className="inline-flex items-center gap-1 text-2xs font-medium tabular-nums md:hidden">
                  <span>{t("Account quota")}</span>
                  <span>{summary.lowestRemaining}%</span>
                </span>
              </>
            ) : (
              <>
                <GaugeIcon className="size-3.5 text-muted-foreground" />
                <span className="text-2xs text-muted-foreground">{t("Account quota")}</span>
              </>
            )}
            <ChevronDownIcon className="size-3 text-muted-foreground" />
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

function SubagentTreeList({
  nodes,
  depth,
  onOpenThread,
  onOpenSplit,
}: {
  readonly nodes: readonly PanoramicThreadNode<EnvironmentThreadShell>[];
  readonly depth: number;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  if (nodes.length === 0 || depth > MAX_TREE_RENDER_DEPTH) return null;

  return (
    <ul className="mt-1.5 flex flex-col gap-1 border-l border-border/75 pl-2.5">
      {nodes.map((child) => (
        <li key={child.key} className="flex flex-col gap-1">
          <div className="group flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-accent/45">
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                statusDotForColumn(child.ownStatus.column),
              )}
            />
            <button
              type="button"
              onClick={() => onOpenThread(child.thread)}
              className="min-w-0 flex-1 cursor-pointer truncate text-left text-2xs font-medium text-foreground outline-none hover:underline focus-visible:underline"
            >
              {child.thread.title.trim() || t("Untitled thread")}
            </button>
            <span className="shrink-0 text-2xs text-muted-foreground">
              {t(child.ownStatus.labelKey)}
            </span>
            <SharedTooltipTrigger
              label={t("Open in split")}
              render={
                <button
                  type="button"
                  aria-label={t("Open in split")}
                  onClick={() => onOpenSplit(child.thread)}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <Columns2Icon className="size-3" />
                </button>
              }
            />
          </div>
          {child.children.length > 0 ? (
            <SubagentTreeList
              nodes={child.children}
              depth={depth + 1}
              onOpenThread={onOpenThread}
              onOpenSplit={onOpenSplit}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function PanoramicThreadCard({
  node,
  viewMode,
  nowMs,
  expandedOverride,
  onToggleTree,
  onOpenThread,
  onOpenSplit,
}: {
  readonly node: PanoramicThreadNode<EnvironmentThreadShell>;
  readonly viewMode: PanoramicViewMode;
  readonly nowMs: number;
  readonly expandedOverride: boolean | undefined;
  readonly onToggleTree: (nodeKey: string, currentExpanded: boolean) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}) {
  const { t, locale } = useOverviewText();
  const thread = node.thread;
  const title = thread.title.trim() || t("Untitled thread");
  const modelLabel = shortModelName(thread.modelSelection?.model);
  const relativeUpdated = formatCompactRelativeTime(
    new Date(node.effectiveUpdatedAtMs).toISOString(),
    nowMs,
    locale,
  );
  const hasChildren = viewMode === "tree" && node.children.length > 0;
  const isTreeExpanded = expandedOverride ?? node.hasActiveDescendant;

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/85 p-3 transition-colors hover:border-border">
      {/* Status & timestamp */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              statusDotForColumn(node.ownStatus.column),
            )}
          />
          <Badge size="sm" variant={statusBadgeVariantForColumn(node.ownStatus.column)}>
            {t(node.ownStatus.labelKey)}
          </Badge>
        </div>
        {relativeUpdated ? (
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
            {relativeUpdated}
          </span>
        ) : null}
      </div>

      {/* Clickable title */}
      <button
        type="button"
        onClick={() => onOpenThread(thread)}
        className="cursor-pointer text-left text-xs leading-snug font-semibold text-foreground outline-none hover:text-primary focus-visible:underline"
      >
        <span className="line-clamp-2 break-words">{title}</span>
      </button>

      {/* Parent hint when in flat mode */}
      {viewMode === "flat" && node.parentTitle ? (
        <p className="truncate text-2xs text-muted-foreground">
          {t("From parent: {title}", { title: node.parentTitle })}
        </p>
      ) : null}

      {/* Metadata pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="max-w-36 truncate rounded-sm bg-muted/65 px-1.5 py-0.5 text-foreground/85">
          {node.projectTitle ?? t("No project")}
        </span>
        {modelLabel ? (
          <span className="max-w-32 truncate rounded-sm border border-border/60 px-1.5 py-0.5 font-mono">
            {modelLabel}
          </span>
        ) : null}
        {thread.branch ? (
          <span className="inline-flex max-w-28 items-center gap-0.5 truncate">
            <GitBranchIcon className="size-3 shrink-0 opacity-75" />
            <span className="truncate font-mono">{thread.branch}</span>
          </span>
        ) : null}
      </div>

      {/* Error message preview */}
      {node.ownStatus.column === "error" && thread.runtime?.lastError ? (
        <p className="line-clamp-2 rounded-md border border-destructive/30 bg-destructive/8 px-2 py-1 text-2xs text-destructive">
          {thread.runtime.lastError}
        </p>
      ) : null}

      {/* Inline subagent tree */}
      {hasChildren ? (
        <div className="rounded-md border border-border/60 bg-card/55 px-2 py-1.5">
          <button
            type="button"
            onClick={() => onToggleTree(node.key, isTreeExpanded)}
            aria-expanded={isTreeExpanded}
            aria-label={isTreeExpanded ? t("Collapse subagents") : t("Expand subagents")}
            className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="inline-flex items-center gap-1">
              {isTreeExpanded ? (
                <ChevronDownIcon className="size-3.5 shrink-0" />
              ) : (
                <ChevronRightIcon className="size-3.5 shrink-0" />
              )}
              <NetworkIcon className="size-3 shrink-0" />
              <span>{t("{count} subagents", { count: node.descendantCounts.total })}</span>
            </span>
            <span className="flex items-center gap-1 tabular-nums">
              {node.descendantCounts.needsYou > 0 ? (
                <Badge size="sm" variant="warning">
                  {node.descendantCounts.needsYou}
                </Badge>
              ) : null}
              {node.descendantCounts.running > 0 ? (
                <Badge size="sm" variant="info">
                  {node.descendantCounts.running}
                </Badge>
              ) : null}
              {node.descendantCounts.error > 0 ? (
                <Badge size="sm" variant="error">
                  {node.descendantCounts.error}
                </Badge>
              ) : null}
            </span>
          </button>
          {isTreeExpanded ? (
            <SubagentTreeList
              nodes={node.children}
              depth={1}
              onOpenThread={onOpenThread}
              onOpenSplit={onOpenSplit}
            />
          ) : null}
        </div>
      ) : null}

      {/* Action footer */}
      <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
        <Button size="xs" variant="ghost" onClick={() => onOpenThread(thread)}>
          <span>{t("Open thread")}</span>
          <ArrowUpRightIcon />
        </Button>
        <Button size="xs" variant="outline" onClick={() => onOpenSplit(thread)}>
          <Columns2Icon />
          <span>{t("Open in split")}</span>
        </Button>
      </div>
    </article>
  );
}

export function PanoramicOverviewPage() {
  const { t } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const threads = useQuietThreadShells();
  const projects = useProjects();

  const [activeTab, setActiveTab] = useState<OverviewTab>("threads");
  const [query, setQuery] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(ALL_PROJECTS_VALUE);
  const [viewMode, setViewMode] = useState<PanoramicViewMode>("tree");
  const [expandedTreeOverrides, setExpandedTreeOverrides] = useState<Record<string, boolean>>({});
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

  const dashboard = buildPanoramicDashboard({
    threads,
    projects,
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

  const handleToggleTree = (nodeKey: string, currentExpanded: boolean) => {
    setExpandedTreeOverrides((prev) => ({
      ...prev,
      [nodeKey]: !currentExpanded,
    }));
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
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <h1 className="hidden items-center gap-1.5 text-sm font-semibold text-foreground sm:inline-flex">
              <LayoutGridIcon className="size-4 shrink-0 text-primary" />
              <span className="truncate">{t("Panoramic overview")}</span>
            </h1>

            {/* Dual view switch */}
            <div
              role="tablist"
              aria-label={t("Panoramic overview")}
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
                <span>{t("Threads board")}</span>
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
                <span>{t("Swarm collaboration")}</span>
                <Badge size="sm" variant={swarmCount > 0 ? "success" : "secondary"}>
                  {swarmCount}
                </Badge>
              </button>
            </div>
          </div>

          <PanoramicQuotaBentoBar />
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

              {/* Reversible tree / flat mode switcher */}
              <div
                role="group"
                aria-label={t("Subagent tree inline")}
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
                  <span>{t("Subagent tree inline")}</span>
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
                  <span>{t("Flat list")}</span>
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

            {/* 4-column status kanban */}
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
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 xl:overflow-hidden">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:h-full xl:grid-cols-4">
                  {PANORAMIC_COLUMN_ORDER.map((columnId) => {
                    const meta = COLUMN_META[columnId];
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
                                viewMode={viewMode}
                                nowMs={nowMs}
                                expandedOverride={expandedTreeOverrides[node.key]}
                                onToggleTree={handleToggleTree}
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
