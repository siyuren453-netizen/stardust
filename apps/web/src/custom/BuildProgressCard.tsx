import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PackageIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { toastManager } from "../components/ui/toast";
import { useUiText } from "../i18n/useUiText";
import { setBuildTaskbarProgress } from "../threadNotifications";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  PREPARING_STAGE_STALE_MS,
  computeAggregateBuildTaskbarProgress,
  computeLiveElapsedMs,
  computeLiveRemainingMs,
  dismissBuildProgressJob,
  formatBuildDurationMs,
  formatBuildElapsed,
  formatBuildEta,
  pushBuildArtifactToTransfer,
  subscribeSharedBuildProgress,
  type BuildProgressJob,
} from "./buildProgressClient";
import { useErgonomicsText } from "./i18n/ergonomicsText";
import { useMultiHostEnvironments, useScopedMultiHostTargets } from "./multiHostEnvironments";

const MAX_AGGREGATED_HISTORY = 20;

const stageLabels = new Map([
  ["preparing", "Preparing build"],
  ["building", "Compiling build"],
  ["packaging", "Packaging build"],
  ["signing", "Signing build"],
  ["uploading", "Uploading build"],
  ["finalizing", "Finalizing build"],
]);

const platformLabels = new Map([
  ["web", "Web"],
  ["windows", "Windows"],
  ["ios", "iOS"],
  ["android", "Android"],
  ["macos", "macOS"],
  ["linux", "Linux"],
]);

interface HostBuildSnapshot {
  readonly jobs: readonly BuildProgressJob[];
  readonly history: readonly BuildProgressJob[];
  readonly serverNowMs: number;
  readonly receivedAtMs: number;
}

interface AggregatedBuildEntry {
  readonly job: BuildProgressJob;
  readonly environmentId: EnvironmentId;
  readonly hostLabel: string;
  readonly serverNowMs: number;
  readonly receivedAtMs: number;
}

function BuildProgressJobRow({
  job,
  serverNowMs,
  elapsedSinceSnapshotMs,
  environmentId,
  hostLabel,
  showHostBadge,
  canDismiss,
  canPushTransfer,
  isHistoryRow = false,
}: {
  readonly job: BuildProgressJob;
  readonly serverNowMs: number;
  readonly elapsedSinceSnapshotMs: number;
  readonly environmentId: EnvironmentId;
  readonly hostLabel: string;
  readonly showHostBadge: boolean;
  readonly canDismiss: boolean;
  readonly canPushTransfer: boolean;
  readonly isHistoryRow?: boolean;
}) {
  const text = useUiText();
  const { t: ergonomics } = useErgonomicsText();
  const navigate = useNavigate();
  const [dismissing, setDismissing] = useState(false);
  const [tailExpanded, setTailExpanded] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState(false);

  const platform = platformLabels.get(job.platform) ?? job.platform;
  const identity = `${job.project} · ${platform} · ${job.version}`;
  const percent = Math.min(100, Math.max(0, Math.round(job.percent)));
  const remainingMs = computeLiveRemainingMs(job, elapsedSinceSnapshotMs);
  const liveElapsedMs = computeLiveElapsedMs(job, serverNowMs, elapsedSinceSnapshotMs);
  const stage = stageLabels.get(job.stage);
  const isStalePreparing =
    job.status === "running" &&
    job.stage === "preparing" &&
    liveElapsedMs >= PREPARING_STAGE_STALE_MS;
  const stageText = isStalePreparing
    ? ergonomics("Building in progress")
    : stage
      ? text(stage)
      : job.stage;
  const runningTimeText =
    remainingMs !== null && remainingMs > 0
      ? text("About {duration} left", { duration: formatBuildEta(remainingMs, text) })
      : remainingMs !== null || liveElapsedMs >= PREPARING_STAGE_STALE_MS
        ? ergonomics("Elapsed {duration}", {
            duration: formatBuildDurationMs(liveElapsedMs, text),
          })
        : text("Estimating build time");
  const closeLabel = text("Dismiss build record");
  const sourceThreadId = job.sourceThreadId?.trim() ?? "";
  const artifactPath = job.artifactPath?.trim() ?? "";
  const tailError = job.tailError?.trim() ?? "";

  const openSourceThread = () => {
    if (!sourceThreadId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId,
        threadId: ThreadId.make(sourceThreadId),
      }),
    });
  };

  const dismiss = async () => {
    if (dismissing) return;
    setDismissing(true);
    if (!(await dismissBuildProgressJob(job.jobId, environmentId))) {
      setDismissing(false);
      toastManager.add({ type: "error", title: text("Could not dismiss build record") });
    }
  };

  const handlePushTransfer = async () => {
    if (pushing || !artifactPath) return;
    setPushing(true);
    const result = await pushBuildArtifactToTransfer(job.jobId, environmentId);
    setPushing(false);
    if (result.ok) {
      setPushed(true);
      toastManager.add({
        type: "success",
        title: ergonomics("Build artifact pushed to transfer"),
      });
      return;
    }
    toastManager.add({
      type: "error",
      title: ergonomics("Build artifact push failed"),
      description: result.error,
    });
  };

  return (
    <li className="min-w-0 space-y-1.5 border-sidebar-border border-t pt-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="wrap-anywhere font-medium text-sidebar-foreground">
              {job.label || job.project}
            </p>
            {showHostBadge && hostLabel ? (
              <Badge size="sm" variant="outline" data-host-badge={environmentId}>
                {hostLabel}
              </Badge>
            ) : null}
          </div>
          <p className="wrap-anywhere text-xs text-sidebar-muted-foreground">
            {job.label ? identity : `${platform} · ${job.version}`}
          </p>
        </div>
        {job.status === "running" ? (
          <span className="shrink-0 font-mono tabular-nums text-info-foreground">{percent}%</span>
        ) : !isHistoryRow && canDismiss ? (
          <Button
            aria-label={closeLabel}
            size="icon-xs"
            variant="ghost-muted"
            disabled={dismissing}
            onClick={() => void dismiss()}
          >
            <XIcon aria-hidden />
          </Button>
        ) : null}
      </div>

      {job.status === "running" ? (
        <>
          <div
            role="progressbar"
            aria-label={identity}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1 overflow-hidden rounded-full bg-info/15"
          >
            <div className="h-full rounded-full bg-info" style={{ width: `${percent}%` }} />
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 text-xs text-sidebar-muted-foreground">
            <span className="min-w-0 wrap-anywhere">{stageText}</span>
            <span className="shrink-0 tabular-nums">{runningTimeText}</span>
          </div>
        </>
      ) : job.status === "succeeded" ? (
        <p className="text-xs text-sidebar-muted-foreground">
          {text("Completed in {duration}", {
            duration: formatBuildElapsed(
              job.startedAtMs,
              job.finishedAtMs ?? job.updatedAtMs,
              text,
            ),
          })}
        </p>
      ) : (
        <div className="space-y-1">
          <p className="wrap-anywhere text-xs text-destructive">
            {job.error || text("Build failed")}
          </p>
          {tailError ? (
            <div className="space-y-1">
              <button
                type="button"
                aria-expanded={tailExpanded}
                onClick={() => setTailExpanded((prev) => !prev)}
                className="inline-flex min-h-6 cursor-pointer items-center gap-1 text-xs text-destructive/90 underline-offset-2 hover:underline"
              >
                {tailExpanded ? (
                  <ChevronDownIcon className="size-3" aria-hidden />
                ) : (
                  <ChevronRightIcon className="size-3" aria-hidden />
                )}
                <span>
                  {tailExpanded ? ergonomics("Hide error tail") : ergonomics("Show error tail")}
                </span>
              </button>
              {tailExpanded ? (
                <pre
                  data-slot="build-tail-error"
                  className="max-h-36 overflow-auto rounded-md border border-destructive/20 bg-destructive/5 p-1.5 font-mono text-xs whitespace-pre-wrap break-all text-destructive"
                >
                  {tailError}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {sourceThreadId || (job.status === "succeeded" && artifactPath && canPushTransfer) ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {sourceThreadId ? (
            <Button size="compact" variant="ghost-muted" onClick={openSourceThread}>
              <ExternalLinkIcon aria-hidden />
              <span>{ergonomics("Source thread")}</span>
            </Button>
          ) : null}
          {job.status === "succeeded" && artifactPath && canPushTransfer ? (
            <Button
              size="compact"
              variant="outline"
              disabled={pushing}
              onClick={() => void handlePushTransfer()}
            >
              <SendIcon aria-hidden />
              <span>
                {pushing
                  ? ergonomics("Pushing to transfer")
                  : pushed
                    ? ergonomics("Pushed to transfer")
                    : ergonomics("Push to transfer")}
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function BuildProgressMultiHost({
  readableTargets,
  operableIds,
  showHostBadge,
  historyOnly,
}: {
  readonly readableTargets: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly operableIds: ReadonlySet<EnvironmentId>;
  readonly showHostBadge: boolean;
  readonly historyOnly: boolean;
}) {
  const text = useUiText();
  const { t: ergonomics } = useErgonomicsText();
  const [snapshotsByEnv, setSnapshotsByEnv] = useState<Readonly<Record<string, HostBuildSnapshot>>>(
    {},
  );
  const [nowMs, setNowMs] = useState(0);
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const envIdsKey = readableTargets.map((target) => target.environmentId).join("\n");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to authenticated build snapshots across connected hosts
  useEffect(() => {
    const activeIds = envIdsKey ? (envIdsKey.split("\n") as EnvironmentId[]) : [];
    const unsubscribes = activeIds.map((environmentId) =>
      subscribeSharedBuildProgress(
        environmentId,
        ({ jobs, history, serverNowMs }, receivedAtMs) => {
          setSnapshotsByEnv((prev) => ({
            ...prev,
            [environmentId]: { jobs, history, serverNowMs, receivedAtMs },
          }));
        },
      ),
    );
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [envIdsKey]);

  const activeEntries: AggregatedBuildEntry[] = [];
  const historyEntries: AggregatedBuildEntry[] = [];

  for (const target of readableTargets) {
    const snapshot = snapshotsByEnv[target.environmentId];
    if (!snapshot) continue;
    for (const job of snapshot.jobs) {
      activeEntries.push({
        job,
        environmentId: target.environmentId,
        hostLabel: target.label,
        serverNowMs: snapshot.serverNowMs,
        receivedAtMs: snapshot.receivedAtMs,
      });
    }
    for (const job of snapshot.history) {
      historyEntries.push({
        job,
        environmentId: target.environmentId,
        hostLabel: target.label,
        serverNowMs: snapshot.serverNowMs,
        receivedAtMs: snapshot.receivedAtMs,
      });
    }
  }

  activeEntries.sort((a, b) => {
    const aRunning = a.job.status === "running" ? 0 : 1;
    const bRunning = b.job.status === "running" ? 0 : 1;
    if (aRunning !== bRunning) return aRunning - bRunning;
    if (aRunning === 0) return a.job.startedAtMs - b.job.startedAtMs;
    return (b.job.finishedAtMs ?? b.job.updatedAtMs) - (a.job.finishedAtMs ?? a.job.updatedAtMs);
  });

  historyEntries.sort(
    (a, b) => (b.job.finishedAtMs ?? b.job.updatedAtMs) - (a.job.finishedAtMs ?? a.job.updatedAtMs),
  );
  const recentHistory = historyEntries.slice(0, MAX_AGGREGATED_HISTORY);

  const taskbarProgress = computeAggregateBuildTaskbarProgress(
    activeEntries.map((entry) => entry.job),
  );
  const runningCount = taskbarProgress.runningCount;
  const hasRunningJobs = !historyOnly && runningCount > 0;
  const hasFailedJobs = activeEntries.some(({ job }) => job.status === "failed");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs aggregate running build progress to the Electron native taskbar bridge
  useEffect(() => {
    if (!historyOnly) setBuildTaskbarProgress(taskbarProgress.progress, runningCount);
  }, [historyOnly, taskbarProgress.progress, runningCount]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets native taskbar build progress when the build progress card unmounts
  useEffect(() => {
    if (!historyOnly) return () => setBuildTaskbarProgress(null, 0);
  }, [historyOnly]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advances the local ETA only while visible
  useEffect(() => {
    if (!hasRunningJobs) return;
    const tick = () => setNowMs(Date.now());
    const startTimer = () => window.setInterval(tick, 1_000);
    let timer = document.hidden ? undefined : startTimer();
    const syncVisibility = () => {
      window.clearInterval(timer);
      if (!document.hidden) {
        tick();
        timer = startTimer();
      }
    };
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [hasRunningJobs]);

  const finishingOpenJob = open && (activeEntries.length > 0 || recentHistory.length > 0);
  if (
    historyOnly
      ? recentHistory.length === 0
      : !hasRunningJobs && !hasFailedJobs && !finishingOpenJob
  ) {
    return null;
  }
  const label = historyOnly
    ? text("Build records")
    : hasRunningJobs
      ? text("Building · {count}", { count: runningCount })
      : hasFailedJobs
        ? text("Build failed")
        : text("Build records");

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setHistoryOpen(false);
      }}
    >
      <PopoverTrigger
        render={<Button size="compact" variant="ghost-muted" className="w-full justify-start" />}
      >
        {historyOnly ? <HistoryIcon aria-hidden /> : <PackageIcon aria-hidden />}
        <span className="min-w-0 truncate">{label}</span>
        {hasRunningJobs ? (
          <span className="ml-auto shrink-0 tabular-nums text-info-foreground">
            {Math.round((taskbarProgress.progress ?? 0) * 100)}%
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="right" align="end" width="sm" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>
            {historyOnly ? text("Build records") : text("Build progress")}
          </PopoverTitle>
          {!historyOnly && recentHistory.length > 0 ? (
            <Button
              size="compact"
              variant="ghost-muted"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((prev) => !prev)}
            >
              <HistoryIcon aria-hidden />
              <span>{ergonomics("History ({count})", { count: recentHistory.length })}</span>
            </Button>
          ) : null}
        </div>

        {!historyOnly && activeEntries.length > 0 ? (
          <ul className="max-h-52 space-y-2 overflow-y-auto">
            {activeEntries.map((entry) => {
              const canOperate = operableIds.has(entry.environmentId);
              return (
                <BuildProgressJobRow
                  key={`${entry.environmentId}:${entry.job.jobId}`}
                  job={entry.job}
                  serverNowMs={entry.serverNowMs}
                  environmentId={entry.environmentId}
                  hostLabel={entry.hostLabel}
                  showHostBadge={showHostBadge}
                  elapsedSinceSnapshotMs={nowMs - entry.receivedAtMs}
                  canDismiss={canOperate}
                  canPushTransfer={canOperate}
                />
              );
            })}
          </ul>
        ) : null}

        {(historyOnly || historyOpen) && recentHistory.length > 0 ? (
          <div
            data-slot="build-history-drawer"
            className="space-y-1.5 border-sidebar-border border-t pt-2"
          >
            <p className="text-xs font-medium text-sidebar-muted-foreground">
              {ergonomics("Recent completed builds ({count})", { count: recentHistory.length })}
            </p>
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {recentHistory.map((entry) => (
                <BuildProgressJobRow
                  key={`history:${entry.environmentId}:${entry.job.jobId}:${entry.job.finishedAtMs ?? entry.job.updatedAtMs}`}
                  job={entry.job}
                  serverNowMs={entry.serverNowMs}
                  environmentId={entry.environmentId}
                  hostLabel={entry.hostLabel}
                  showHostBadge={showHostBadge}
                  elapsedSinceSnapshotMs={0}
                  canDismiss={false}
                  canPushTransfer={operableIds.has(entry.environmentId)}
                  isHistoryRow
                />
              ))}
            </ul>
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

export function BuildProgressCard({
  historyOnly = false,
}: { readonly historyOnly?: boolean } = {}) {
  const { targets, isMultiHost } = useMultiHostEnvironments();
  const { allowedTargets: readableTargets } = useScopedMultiHostTargets(
    targets,
    AuthOrchestrationReadScope,
  );
  const { allowedIds: operableIds } = useScopedMultiHostTargets(
    readableTargets,
    AuthOrchestrationOperateScope,
  );

  if (readableTargets.length === 0) return null;

  return (
    <BuildProgressMultiHost
      readableTargets={readableTargets}
      operableIds={operableIds}
      showHostBadge={isMultiHost}
      historyOnly={historyOnly}
    />
  );
}
