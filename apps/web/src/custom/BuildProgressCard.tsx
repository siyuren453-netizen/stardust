import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { PackageIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { useUiText } from "../i18n/useUiText";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import {
  computeLiveRemainingMs,
  dismissBuildProgressJob,
  formatBuildElapsed,
  formatBuildEta,
  subscribeSharedBuildProgress,
  type BuildProgressJob,
} from "./buildProgressClient";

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

function BuildProgressJobRow({
  job,
  elapsedSinceSnapshotMs,
  environmentId,
  canDismiss,
}: {
  readonly job: BuildProgressJob;
  readonly elapsedSinceSnapshotMs: number;
  readonly environmentId: EnvironmentId;
  readonly canDismiss: boolean;
}) {
  const text = useUiText();
  const [dismissing, setDismissing] = useState(false);
  const platform = platformLabels.get(job.platform) ?? job.platform;
  const identity = `${job.project} · ${platform} · ${job.version}`;
  const percent = Math.min(100, Math.max(0, Math.round(job.percent)));
  const remainingMs = computeLiveRemainingMs(job, elapsedSinceSnapshotMs);
  const stage = stageLabels.get(job.stage);
  const stageText = stage ? text(stage) : job.stage;
  const closeLabel = text("Dismiss build record");

  const dismiss = async () => {
    if (dismissing) return;
    setDismissing(true);
    if (!(await dismissBuildProgressJob(job.jobId, environmentId))) {
      setDismissing(false);
      toastManager.add({ type: "error", title: text("Could not dismiss build record") });
    }
  };

  return (
    <li className="min-w-0 space-y-1.5 border-sidebar-border border-t pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="wrap-anywhere font-medium text-sidebar-foreground">
            {job.label || job.project}
          </p>
          <p className="wrap-anywhere text-2xs text-sidebar-muted-foreground">
            {job.label ? identity : `${platform} · ${job.version}`}
          </p>
        </div>
        {job.status === "running" ? (
          <span className="shrink-0 font-mono tabular-nums text-info-foreground">{percent}%</span>
        ) : canDismiss ? (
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
          <div className="flex flex-wrap justify-between gap-x-2 text-2xs text-sidebar-muted-foreground">
            <span className="min-w-0 wrap-anywhere">{stageText}</span>
            <span className="shrink-0 tabular-nums">
              {remainingMs === null
                ? text("Estimating build time")
                : text("About {duration} left", { duration: formatBuildEta(remainingMs, text) })}
            </span>
          </div>
        </>
      ) : job.status === "succeeded" ? (
        <p className="text-2xs text-sidebar-muted-foreground">
          {text("Completed in {duration}", {
            duration: formatBuildElapsed(
              job.startedAtMs,
              job.finishedAtMs ?? job.updatedAtMs,
              text,
            ),
          })}
        </p>
      ) : (
        <p className="wrap-anywhere text-2xs text-destructive">
          {job.error || text("Build failed")}
        </p>
      )}
    </li>
  );
}

function BuildProgressForEnvironment({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const text = useUiText();
  const canDismiss = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [progress, setProgress] = useState<{
    readonly jobs: readonly BuildProgressJob[];
    readonly receivedAtMs: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const runningCount = progress?.jobs.filter((job) => job.status === "running").length ?? 0;
  const hasRunningJobs = runningCount > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to authenticated build snapshots
  useEffect(
    () =>
      subscribeSharedBuildProgress(environmentId, ({ jobs }, receivedAtMs) => {
        setProgress({ jobs, receivedAtMs });
      }),
    [environmentId],
  );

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

  if (!progress?.jobs.length) return null;

  return (
    <section
      aria-label={text("Build progress")}
      className="space-y-2 rounded-lg border border-sidebar-border bg-sidebar-control-surface p-2.5 text-xs"
    >
      <h2 className="flex items-center gap-1.5 font-medium text-sidebar-foreground">
        <PackageIcon className="size-3.5 shrink-0 text-info-foreground" aria-hidden />
        {hasRunningJobs
          ? text("Building · {count}", { count: runningCount })
          : text("Build records")}
      </h2>
      <ul className="max-h-52 space-y-2 overflow-y-auto">
        {progress.jobs.map((job) => (
          <BuildProgressJobRow
            key={job.jobId}
            job={job}
            environmentId={environmentId}
            elapsedSinceSnapshotMs={nowMs - progress.receivedAtMs}
            canDismiss={canDismiss}
          />
        ))}
      </ul>
    </section>
  );
}

export function BuildProgressCard() {
  const environmentId = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return environmentId && canRead ? (
    <BuildProgressForEnvironment key={environmentId} environmentId={environmentId} />
  ) : null;
}
