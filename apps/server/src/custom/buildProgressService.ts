// @effect-diagnostics nodeBuiltinImport:off - Build progress shares atomic JSON files with standalone Node scripts.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { BuildProgressReport, BuildProgressTimestamp } from "@t3tools/contracts";
import { backgroundSpan } from "@t3tools/shared/observability";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as BarkPushService from "./barkPushService.ts";

const MAX_IDLE_MS = 25 * 60_000;
const SUCCESS_VISIBLE_MS = 45_000;
const FAILURE_VISIBLE_MS = 5 * 60_000;
const SWEEP_INTERVAL = "2 seconds";
const CLOCK_GAP_MS = 30_000;
const MIN_REMAINING_MS = 5_000;
const MAX_BUILD_PROGRESS_HISTORY = 20;

class BuildProgressWatchError extends Schema.TaggedError<BuildProgressWatchError>()(
  "BuildProgressWatchError",
  { cause: Schema.Defect() },
) {}

type Report = BuildProgressReport;
export type BuildProgressJobRecord = Report & {
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
  readonly finishedAtMs?: number;
};
type Job = BuildProgressJobRecord;
export type EstimatedBuildProgressJob = Job & ReturnType<typeof estimateBuildProgress>;
type EstimatedJob = EstimatedBuildProgressJob;
export type BuildProgressSnapshot = {
  readonly jobs: ReadonlyArray<EstimatedJob>;
  readonly builds: ReadonlyArray<EstimatedJob>;
  readonly history: ReadonlyArray<EstimatedJob>;
  readonly historyAvgDurationMs: Readonly<Record<string, number>>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
};
type Snapshot = BuildProgressSnapshot;

const PersistedCompletedJob = Schema.Struct({
  ...BuildProgressReport.fields,
  startedAtMs: BuildProgressTimestamp,
  updatedAtMs: BuildProgressTimestamp,
  finishedAtMs: Schema.optionalKey(BuildProgressTimestamp),
});

const decodeReport = Schema.decodeUnknownOption(BuildProgressReport);
const decodeHistory = Schema.decodeUnknownOption(
  Schema.Struct({
    historyAvgDurationMs: Schema.Record(Schema.String, BuildProgressTimestamp),
    completedAtMs: Schema.Record(Schema.String, BuildProgressTimestamp),
    dismissedAtMs: Schema.Record(Schema.String, BuildProgressTimestamp),
    completedHistory: Schema.optionalKey(Schema.Array(PersistedCompletedJob)),
  }),
);

const BASELINE_MS = { windows: 420_000, ios: 150_000, android: 660_000 };

export function estimateBuildProgress(
  job: Pick<Job, "platform" | "percent" | "status" | "startedAtMs" | "finishedAtMs">,
  nowMs: number,
  historyAvgDurationMs?: number,
): { estimatedTotalMs: number | null; estimatedRemainingMs: number | null } {
  const elapsedMs = Math.max(0, (job.finishedAtMs ?? nowMs) - job.startedAtMs);
  if (job.status === "succeeded") {
    return { estimatedTotalMs: elapsedMs, estimatedRemainingMs: 0 };
  }
  if (job.status === "failed") {
    return { estimatedTotalMs: null, estimatedRemainingMs: null };
  }
  const baselineMs =
    historyAvgDurationMs ||
    (job.platform in BASELINE_MS ? BASELINE_MS[job.platform as keyof typeof BASELINE_MS] : 300_000);
  const fraction = job.percent / 100;
  const liveWeight = Math.max(0, (fraction - 0.05) / 0.95);
  const projectedTotalMs =
    job.percent <= 5
      ? baselineMs
      : baselineMs * (1 - liveWeight) + (elapsedMs / fraction) * liveWeight;
  const ceiling = job.percent >= 98 ? 30_000 : Infinity;
  const remainingMs = Math.max(MIN_REMAINING_MS, Math.min(ceiling, projectedTotalMs - elapsedMs));
  return {
    estimatedTotalMs: elapsedMs + Math.round(remainingMs),
    estimatedRemainingMs: Math.round(remainingMs),
  };
}

export class BuildProgressService extends Context.Service<
  BuildProgressService,
  {
    readonly getStatus: Effect.Effect<Snapshot>;
    readonly findJob: (jobId: string) => Effect.Effect<EstimatedJob | null>;
    readonly report: (input: Report) => Effect.Effect<Snapshot & { readonly job: EstimatedJob }>;
    readonly dismiss: (jobId: string) => Effect.Effect<Snapshot & { readonly removed: boolean }>;
    readonly removeRunning: (jobId: string) => Effect.Effect<void>;
    readonly subscribe: (listener: (snapshot: Snapshot) => void, nowMs: number) => () => void;
  }
>()("t3/custom/buildProgressService") {}

export interface MakeBuildProgressOptions {
  readonly onBuildCompleted?: (job: Job) => Effect.Effect<void>;
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse((await NodeFSP.readFile(file, "utf8")).replace(/^\uFEFF/u, ""));
  } catch {
    return null;
  }
}

async function writeHistory(file: string, history: unknown) {
  const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
  try {
    await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
    await NodeFSP.writeFile(temp, JSON.stringify(history), { mode: 0o600 });
    await NodeFSP.rename(temp, file);
    return true;
  } catch {
    await NodeFSP.rm(temp, { force: true }).catch(() => undefined);
    return false;
  }
}

function processExists(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

const historyKey = (job: Pick<Job, "project" | "platform">) => `${job.project}:${job.platform}`;

function recordCompletedHistory(entries: Job[], completedJob: Job): void {
  if (completedJob.status === "running") return;
  const existingIndex = entries.findIndex((item) => item.jobId === completedJob.jobId);
  if (existingIndex !== -1) {
    entries.splice(existingIndex, 1);
  }
  entries.unshift(completedJob);
  entries.sort(
    (left, right) =>
      (right.finishedAtMs ?? right.updatedAtMs) - (left.finishedAtMs ?? left.updatedAtMs) ||
      right.startedAtMs - left.startedAtMs,
  );
  if (entries.length > MAX_BUILD_PROGRESS_HISTORY) {
    entries.length = MAX_BUILD_PROGRESS_HISTORY;
  }
}

export const make = Effect.fn("BuildProgressService.make")(function* (
  stateDir?: string,
  isProcessAlive = processExists,
  wallClock: Effect.Effect<number> = Clock.currentTimeMillis,
  options?: MakeBuildProgressOptions,
) {
  const historyFile = stateDir && NodePath.join(stateDir, "build-progress-history.json");
  const fallbackDir = stateDir && NodePath.join(stateDir, "build-progress");
  const fallbackFile = fallbackDir && NodePath.join(fallbackDir, "build-progress.json");
  const legacyFallbackFile = stateDir && NodePath.join(stateDir, "build-progress.json");
  const stored = historyFile
    ? Option.getOrUndefined(decodeHistory(yield* Effect.promise(() => readJson(historyFile))))
    : undefined;
  const history = new Map(Object.entries(stored?.historyAvgDurationMs ?? {}));
  const completed = new Map(Object.entries(stored?.completedAtMs ?? {}));
  const dismissed = new Map(Object.entries(stored?.dismissedAtMs ?? {}));
  const completedHistory: Job[] = [];
  for (const item of stored?.completedHistory ?? []) {
    if (item.status !== "running") {
      recordCompletedHistory(completedHistory, item);
    }
  }
  const notifiedJobs = new Set<string>(completedHistory.map((item) => item.jobId));
  const jobs = new Map<string, Job>();
  const idleSince = new Map<string, number>();
  const listeners = new Set<(snapshot: Snapshot) => void>();
  const gate = yield* Semaphore.make(1);
  const wake = yield* Queue.sliding<void>(1);
  let updatedAtMs = yield* wallClock;
  let lastClockMs = updatedAtMs;
  let awakeMs = 0;
  let historyDirty = false;

  const advanceClock = (nowMs: number) => {
    const delta = nowMs - lastClockMs;
    // A delayed sweep after wake or a wall-clock adjustment cannot measure time spent idle.
    if (delta >= 0 && delta <= CLOCK_GAP_MS) awakeMs += delta;
    lastClockMs = nowMs;
  };

  const estimate = (job: Job, nowMs: number): EstimatedJob => ({
    ...job,
    ...estimateBuildProgress(job, nowMs, history.get(historyKey(job))),
  });
  const snapshot = (nowMs: number): Snapshot => {
    const activeJobs = [...jobs.values()]
      .sort((left, right) => right.startedAtMs - left.startedAtMs)
      .map((job) => estimate(job, nowMs));
    return {
      jobs: activeJobs,
      builds: activeJobs,
      history: completedHistory.map((job) => estimate(job, nowMs)),
      historyAvgDurationMs: Object.fromEntries(history),
      serverNowMs: nowMs,
      updatedAt: DateTime.formatIso(DateTime.makeUnsafe(updatedAtMs)),
    };
  };
  const notify = (nowMs: number) => {
    updatedAtMs = nowMs;
    if (listeners.size === 0) return;
    const next = snapshot(nowMs);
    for (const listener of listeners) listener(next);
  };

  const emitCompletionNotifications = Effect.fn("BuildProgressService.emitCompletionNotifications")(
    function* (settledJobs: ReadonlyArray<Job>) {
      const onBuildCompleted = options?.onBuildCompleted;
      if (!onBuildCompleted || settledJobs.length === 0) return;
      for (const job of settledJobs) {
        if (job.status === "running" || notifiedJobs.has(job.jobId)) continue;
        notifiedJobs.add(job.jobId);
        if (notifiedJobs.size > 256) {
          const oldest = notifiedJobs.values().next().value;
          if (oldest !== undefined) notifiedJobs.delete(oldest);
        }
        yield* onBuildCompleted(job).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Build completion notification handler failed.", {
              jobId: job.jobId,
              cause,
            }),
          ),
        );
      }
    },
  );

  const applyReport = (
    input: Report,
    nowMs: number,
  ): { readonly job: Job; readonly newlySettled: boolean } => {
    const previous = jobs.get(input.jobId);
    const timestamp = Math.min(input.updatedAtMs ?? nowMs, nowMs);
    if (
      previous &&
      (timestamp < previous.updatedAtMs ||
        (timestamp === previous.updatedAtMs &&
          input.status === previous.status &&
          input.percent <= previous.percent &&
          input.stage === previous.stage &&
          input.artifactPath === previous.artifactPath &&
          input.tailError === previous.tailError &&
          input.sourceThreadId === previous.sourceThreadId) ||
        (previous.status !== "running" && input.status === "running"))
    ) {
      return { job: previous, newlySettled: false };
    }
    const startedAtMs = Math.min(
      previous?.startedAtMs ?? input.startedAtMs ?? timestamp,
      timestamp,
    );
    const pid = input.pid ?? previous?.pid;
    const label = input.label ?? previous?.label;
    const sourceThreadId = input.sourceThreadId ?? previous?.sourceThreadId;
    const artifactPath = input.artifactPath ?? previous?.artifactPath;
    const tailError = input.tailError ?? previous?.tailError;
    const job: Job = {
      ...input,
      ...(pid === undefined ? {} : { pid }),
      ...(label === undefined ? {} : { label }),
      ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
      ...(artifactPath === undefined ? {} : { artifactPath }),
      ...(tailError === undefined ? {} : { tailError }),
      percent: input.status === "succeeded" ? 100 : Math.max(input.percent, previous?.percent ?? 0),
      startedAtMs,
      updatedAtMs: timestamp,
      ...(input.status === "running" ? {} : { finishedAtMs: previous?.finishedAtMs ?? timestamp }),
    };
    if (dismissed.has(job.jobId)) return { job, newlySettled: false };
    const wasRunning = previous === undefined || previous.status === "running";
    jobs.set(job.jobId, job);
    if (job.status === "running") {
      idleSince.set(job.jobId, previous ? awakeMs : awakeMs - (nowMs - timestamp));
    } else {
      idleSince.delete(job.jobId);
      recordCompletedHistory(completedHistory, job);
      historyDirty = true;
    }
    if (job.status === "succeeded" && !completed.has(job.jobId)) {
      const key = historyKey(job);
      const previousAverage = history.get(key);
      const durationMs = (job.finishedAtMs ?? timestamp) - startedAtMs;
      history.set(
        key,
        previousAverage ? Math.round(previousAverage * 0.6 + durationMs * 0.4) : durationMs,
      );
      completed.set(job.jobId, timestamp);
      historyDirty = true;
    }
    return { job, newlySettled: wasRunning && job.status !== "running" };
  };

  const sweep = (nowMs: number): { readonly changed: boolean; readonly newlySettled: Job[] } => {
    let changed = false;
    const newlySettled: Job[] = [];
    for (const [id, job] of jobs) {
      if (job.status === "running") {
        const idle = awakeMs - (idleSince.get(id) ?? awakeMs) >= MAX_IDLE_MS;
        const exited = job.pid !== undefined && !isProcessAlive(job.pid);
        if (!idle && !exited) continue;
        idleSince.delete(id);
        const failedJob: Job = {
          ...job,
          status: "failed",
          stage: "打包中断",
          error: exited ? "打包进程已退出。" : "打包进度超过 25 分钟未更新。",
          finishedAtMs: nowMs,
        };
        jobs.set(id, failedJob);
        recordCompletedHistory(completedHistory, failedJob);
        newlySettled.push(failedJob);
        historyDirty = true;
      } else {
        const visibleMs = job.status === "succeeded" ? SUCCESS_VISIBLE_MS : FAILURE_VISIBLE_MS;
        if (nowMs - (job.finishedAtMs ?? job.updatedAtMs) < visibleMs) continue;
        jobs.delete(id);
        dismissed.set(id, nowMs);
      }
      changed = true;
    }
    for (const entries of [completed, dismissed]) {
      for (const [id, at] of entries) {
        if (nowMs - at >= MAX_IDLE_MS + FAILURE_VISIBLE_MS) entries.delete(id);
      }
    }
    return { changed, newlySettled };
  };

  const persistHistory = Effect.fn("BuildProgressService.persistHistory")(function* () {
    if (!historyFile || !historyDirty) return;
    historyDirty = !(yield* Effect.promise(() =>
      writeHistory(historyFile, {
        historyAvgDurationMs: Object.fromEntries(history),
        completedAtMs: Object.fromEntries(completed),
        dismissedAtMs: Object.fromEntries(dismissed),
        completedHistory,
      }),
    ));
  });

  const refresh = Effect.fn("BuildProgressService.refresh")(function* () {
    const rawReports =
      fallbackFile && legacyFallbackFile
        ? yield* Effect.promise(() =>
            Promise.all([readJson(legacyFallbackFile), readJson(fallbackFile)]),
          )
        : [];
    const reports = rawReports.flatMap((raw) => {
      const entries = raw && typeof raw === "object" && "jobs" in raw ? raw.jobs : raw;
      return Array.isArray(entries) ? entries : [entries];
    });
    const nowMs = yield* wallClock;
    advanceClock(nowMs);
    let changed = false;
    const newlySettled: Job[] = [];
    for (const entry of reports) {
      const input = Option.getOrUndefined(decodeReport(entry));
      if (!input || input.updatedAtMs === undefined || dismissed.has(input.jobId)) continue;
      const visibleMs =
        input.status === "running"
          ? MAX_IDLE_MS
          : input.status === "succeeded"
            ? SUCCESS_VISIBLE_MS
            : FAILURE_VISIBLE_MS;
      if (nowMs - input.updatedAtMs >= visibleMs) continue;
      const previous = jobs.get(input.jobId);
      const applied = applyReport(input, nowMs);
      changed = applied.job !== previous || changed;
      if (applied.newlySettled) newlySettled.push(applied.job);
    }
    const swept = sweep(nowMs);
    if (swept.newlySettled.length > 0) newlySettled.push(...swept.newlySettled);
    if (swept.changed || changed) notify(nowMs);
    yield* persistHistory();
    yield* emitCompletionNotifications(newlySettled);
    return nowMs;
  });

  const getStatus = Effect.fn("BuildProgressService.getStatus")(function* () {
    return snapshot(yield* refresh());
  }, gate.withPermit);

  const findJob = Effect.fn("BuildProgressService.findJob")(function* (jobId: string) {
    const nowMs = yield* refresh();
    const active = jobs.get(jobId);
    if (active !== undefined) {
      return estimate(active, nowMs);
    }
    const historical = completedHistory.find((entry) => entry.jobId === jobId);
    return historical !== undefined ? estimate(historical, nowMs) : null;
  }, gate.withPermit);

  const report = Effect.fn("BuildProgressService.report")(function* (input: Report) {
    const nowMs = yield* wallClock;
    advanceClock(nowMs);
    const previous = jobs.get(input.jobId);
    const applied = applyReport(input, nowMs);
    if (jobs.get(applied.job.jobId) !== previous) notify(nowMs);
    if (previous === undefined && jobs.size === 1) yield* Queue.offer(wake, undefined);
    yield* persistHistory();
    if (applied.newlySettled) {
      yield* emitCompletionNotifications([applied.job]);
    }
    return { ...snapshot(nowMs), job: estimate(applied.job, nowMs) };
  }, gate.withPermit);

  const dismiss = Effect.fn("BuildProgressService.dismiss")(function* (jobId: string) {
    const nowMs = yield* refresh();
    const job = jobs.get(jobId);
    const removed = job !== undefined && job.status !== "running";
    if (removed) {
      jobs.delete(jobId);
      dismissed.set(jobId, nowMs);
      historyDirty = true;
      notify(nowMs);
      yield* persistHistory();
    }
    return { ...snapshot(nowMs), removed };
  }, gate.withPermit);

  const removeRunning = Effect.fn("BuildProgressService.removeRunning")(function* (jobId: string) {
    if (jobs.get(jobId)?.status !== "running") return;
    const nowMs = yield* wallClock;
    jobs.delete(jobId);
    idleSince.delete(jobId);
    dismissed.set(jobId, nowMs);
    historyDirty = true;
    notify(nowMs);
    yield* persistHistory();
  }, gate.withPermit);

  if (fallbackDir && fallbackFile && legacyFallbackFile) {
    // The reporter atomically replaces the file, so watch each existing parent directory without polling watchFile.
    yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: async () => {
          await NodeFSP.mkdir(fallbackDir, { recursive: true });
          const fallbackName = NodePath.basename(fallbackFile);
          const legacyDir = NodePath.dirname(legacyFallbackFile);
          const legacyName = NodePath.basename(legacyFallbackFile);
          const sameDir = NodePath.relative(fallbackDir, legacyDir) === "";
          const watchers: NodeFS.FSWatcher[] = [];
          const primaryWatcher = NodeFS.watch(fallbackDir, { persistent: false }, (_, name) => {
            if (name === null || name === fallbackName || (sameDir && name === legacyName)) {
              Queue.offerUnsafe(wake, undefined);
            }
          });
          primaryWatcher.on("error", () => primaryWatcher.close());
          watchers.push(primaryWatcher);

          if (!sameDir) {
            const legacyDirExists = await NodeFSP.stat(legacyDir).then(
              (stat) => stat.isDirectory(),
              () => false,
            );
            if (legacyDirExists) {
              try {
                const legacyWatcher = NodeFS.watch(legacyDir, { persistent: false }, (_, name) => {
                  if (name === null || name === legacyName) {
                    Queue.offerUnsafe(wake, undefined);
                  }
                });
                legacyWatcher.on("error", () => legacyWatcher.close());
                watchers.push(legacyWatcher);
              } catch {
                // Keep primary directory watch active if legacy parent watch cannot be attached.
              }
            }
          }

          return () => {
            for (const watcher of watchers) {
              watcher.close();
            }
          };
        },
        catch: (cause) => new BuildProgressWatchError({ cause }),
      }),
      (stopWatching) => Effect.sync(stopWatching),
    ).pipe(
      Effect.catch((cause) => Effect.logWarning("Build progress file watch failed", { cause })),
    );
  }

  yield* refresh();
  yield* Effect.gen(function* () {
    if (jobs.size > 0 || (historyFile !== undefined && historyDirty)) {
      yield* Queue.take(wake).pipe(
        Effect.timeoutOrElse({ duration: SWEEP_INTERVAL, orElse: () => Effect.void }),
      );
    } else {
      yield* Queue.take(wake);
    }
    yield* gate.withPermit(refresh().pipe(Effect.annotateSpans(backgroundSpan)));
  }).pipe(Effect.forever, Effect.forkScoped);
  return BuildProgressService.of({
    getStatus: getStatus(),
    findJob,
    report,
    dismiss,
    removeRunning,
    subscribe: (listener, nowMs) => {
      listeners.add(listener);
      listener(snapshot(Math.max(updatedAtMs, nowMs)));
      return () => {
        listeners.delete(listener);
      };
    },
  });
});

export const layer = Layer.effect(
  BuildProgressService,
  Effect.gen(function* () {
    const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const barkPushOption = yield* Effect.serviceOption(BarkPushService.BarkPushService);
    const envOption = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    const environmentId = Option.isSome(envOption)
      ? yield* envOption.value.getEnvironmentId.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;

    const onBuildCompleted = Option.isSome(barkPushOption)
      ? (job: Job) =>
          Effect.gen(function* () {
            if (job.status === "running") return;
            const barkConfig = yield* barkPushOption.value.getConfig;
            if (!barkConfig.enabled || !barkConfig.configured) return;
            const durationMs = Math.max(0, (job.finishedAtMs ?? job.updatedAtMs) - job.startedAtMs);
            const notification = BarkPushService.formatBuildCompletionBarkNotification({
              project: job.project,
              platform: job.platform,
              version: job.version,
              label: job.label,
              status: job.status,
              durationMs,
              sourceThreadId: job.sourceThreadId,
              environmentId,
              error: job.error,
            });
            if (notification === null) return;
            yield* barkPushOption.value.send(notification);
          })
      : undefined;

    return yield* make(
      Option.getOrUndefined(config)?.stateDir,
      undefined,
      undefined,
      onBuildCompleted === undefined ? undefined : { onBuildCompleted },
    );
  }),
);
