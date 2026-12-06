import { type OrchestrationV2Run, type ThreadId, type RunId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as BuildProgressService from "./buildProgressService.ts";

import {
  clampEpochMs,
  clampInt,
  clampText,
  type CommandExecutionTurnItem,
  type ObserveCommandExecutionDeps,
  setBounded,
  type TrackedBuildCommand,
} from "./buildCommandTypes.ts";
import {
  BACKGROUND_LAUNCH_RE,
  backgroundLogExitCode,
  computeIncrementalOutputScan,
  extractBackgroundLogPath,
  extractBuildArtifactPath,
  extractBuildTailError,
  MAX_LOG_TAIL_BYTES,
  MAX_OUTPUT_TAIL,
  readSafeLogTail,
  stripAnsi,
} from "./buildCommandOutput.ts";
import { classifyBuildCommand, mergeClassification } from "./buildCommandClassification.ts";
import {
  createWorkspaceBuildMetadataResolver,
  readWorkspaceBuildMetadataFromDisk,
  WORKSPACE_META_TIMEOUT_MS,
} from "./buildWorkspaceMetadata.ts";

export {
  type BuildCommandClassification,
  type BuildPlatform,
  type BuildStageKey,
  type CommandExecutionTurnItem,
  type ObserveCommandExecutionDeps,
  type TrackedBuildCommand,
  type WorkspaceBuildMetadata,
} from "./buildCommandTypes.ts";
export { extractBackgroundLogPath, readSafeLogTail } from "./buildCommandOutput.ts";
export { classifyBuildCommand } from "./buildCommandClassification.ts";

const DEFAULT_PROJECT_NAME = "未命名项目";

const MAX_TRACKED_JOBS = 256;

const MAX_PROJECT_CACHE_SIZE = 256;

const BACKGROUND_LOG_POLL_INTERVAL_MS = 3_000;

const MAX_LOG_POLL_ITERATIONS = 2_400;

const TERMINAL_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);

function resolveStartedAtMs(item: CommandExecutionTurnItem): number {
  const dt = item.startedAt ?? item.updatedAt;
  return clampEpochMs(DateTime.toEpochMillis(dt));
}

function formatFailureReason(item: CommandExecutionTurnItem): string {
  if (item.status === "cancelled") return "构建已取消";
  if (item.status === "interrupted") return "构建已中断";
  if (item.exitCode !== undefined && item.exitCode !== 0) {
    return `编译失败（退出码 ${item.exitCode}）`;
  }
  if (item.outputIndicatesFailure) {
    return "编译失败（输出包含错误）";
  }
  return "编译失败";
}

const pollTrackedBuildLog = Effect.fn("BuildCommandObserver.pollTrackedBuildLog")(function* (
  itemId: string,
  deps: Pick<ObserveCommandExecutionDeps, "buildProgress" | "trackedJobs" | "hostPlatform">,
): Effect.fn.Return<boolean> {
  const current = deps.trackedJobs?.get(itemId);
  if (!current || current.terminal || !current.logPath || !current.input) {
    return false;
  }

  const logPath = current.logPath;
  const readResult = yield* Effect.promise(() =>
    readSafeLogTail(logPath, current.logSnapshot, MAX_LOG_TAIL_BYTES),
  );
  const latest = deps.trackedJobs?.get(itemId);
  if (!latest || latest.terminal) return false;
  if (latest.logPath !== logPath) return true;
  if (!readResult.ok) return !readResult.permanent;
  if (readResult.unchanged) return true;

  const scan = computeIncrementalOutputScan(readResult.content, latest.logSnapshot?.cursor);
  const classified = scan.unchanged
    ? latest.classification
    : (classifyBuildCommand(
        latest.input ?? "",
        scan.addedOutput,
        deps.hostPlatform,
        scan.counts,
        latest.workspaceMeta,
      ) ?? latest.classification);
  const next = mergeClassification(latest.classification, classified) ?? latest.classification;
  const nextOutputTail =
    readResult.content.length > 0 ? readResult.content.slice(-MAX_OUTPUT_TAIL) : latest.outputTail;
  const detectedArtifactPath =
    extractBuildArtifactPath(readResult.content, {
      workspaceRoot: latest.workspaceRoot,
      hostPlatform: deps.hostPlatform,
    }) ?? latest.artifactPath;

  const updated: TrackedBuildCommand = {
    ...latest,
    classification: next,
    outputTail: nextOutputTail,
    artifactPath: detectedArtifactPath,
    logSnapshot: {
      size: readResult.size,
      mtimeMs: readResult.mtimeMs,
      cursor: scan.cursor,
    },
  };
  const exitCode = latest.background ? backgroundLogExitCode(readResult.content) : undefined;
  if (exitCode !== undefined) {
    deps.trackedJobs?.set(itemId, { ...updated, terminal: true, outputCursor: undefined });
    yield* reportTrackedBuild(
      itemId,
      updated,
      exitCode === 0 ? "succeeded" : "failed",
      deps,
      exitCode === 0 ? undefined : `编译失败（退出码 ${exitCode}）`,
    );
    return false;
  }
  deps.trackedJobs?.set(itemId, updated);

  const changed =
    next.stage !== latest.classification.stage ||
    next.percent !== latest.classification.percent ||
    next.version !== latest.classification.version ||
    next.label !== latest.classification.label ||
    next.platform !== latest.classification.platform ||
    detectedArtifactPath !== latest.artifactPath;

  if (changed) yield* reportTrackedBuild(itemId, updated, "running", deps);
  return true;
});

const reportTrackedBuild = Effect.fn("BuildCommandObserver.reportTrackedBuild")(function* (
  itemId: string,
  job: TrackedBuildCommand,
  status: BuildProgressService.BuildProgressJobRecord["status"],
  deps: Pick<ObserveCommandExecutionDeps, "buildProgress">,
  error?: string,
) {
  const { classification, artifactPath } = job;
  const tailError = status === "failed" ? extractBuildTailError(job.outputTail) : undefined;
  yield* deps.buildProgress.report({
    jobId: clampText(`cmd:${itemId}`, "cmd:unknown", 200),
    project: job.project,
    platform: classification.platform,
    version: classification.version,
    label: classification.label,
    stage: status === "succeeded" ? "finalizing" : classification.stage,
    percent: status === "succeeded" ? 100 : clampInt(classification.percent, 0, 99),
    status,
    startedAtMs: job.startedAtMs ?? 0,
    sourceThreadId: clampText(String(job.threadId), "unknown", 200),
    ...(error !== undefined ? { error } : {}),
    ...(tailError ? { tailError } : {}),
    ...(artifactPath ? { artifactPath } : {}),
  });
});

export const observeCommandExecutionItem = Effect.fn(
  "BuildCommandObserver.observeCommandExecutionItem",
)(function* (
  item: CommandExecutionTurnItem,
  deps: ObserveCommandExecutionDeps,
): Effect.fn.Return<boolean> {
  if (item.status === "idle") return false;

  const existing = deps.trackedJobs?.get(item.id);
  if (existing?.terminal) return false;

  // Match the command before touching its output or workspace metadata. Normal tests and log readers never scan it.
  const quickMatch =
    existing?.classification ?? classifyBuildCommand(item.input, undefined, deps.hostPlatform);
  if (!quickMatch) return false;

  const project =
    existing?.project ??
    clampText(yield* deps.resolveProjectName(item.threadId), DEFAULT_PROJECT_NAME, 200);
  const workspaceRoot =
    existing?.workspaceRoot !== undefined
      ? existing.workspaceRoot
      : deps.resolveWorkspaceRoot
        ? yield* deps.resolveWorkspaceRoot(item.threadId)
        : null;
  const workspaceMeta =
    existing?.workspaceMeta !== undefined
      ? existing.workspaceMeta
      : workspaceRoot && deps.resolveWorkspaceMetadata
        ? yield* deps.resolveWorkspaceMetadata(workspaceRoot)
        : workspaceRoot
          ? yield* Effect.promise(() => readWorkspaceBuildMetadataFromDisk(workspaceRoot)).pipe(
              Effect.timeoutOption(Duration.millis(WORKSPACE_META_TIMEOUT_MS)),
              Effect.map(Option.getOrNull),
            )
          : null;

  const matched =
    existing?.classification ??
    classifyBuildCommand(item.input, undefined, deps.hostPlatform, undefined, workspaceMeta) ??
    quickMatch;
  const output = item.output;
  const previous = existing?.outputCursor;
  let outputCursor = previous;
  let classified = matched;
  let outputTail = existing?.outputTail;
  if (output !== undefined) {
    if (output.length > 0) {
      outputTail = output.slice(-MAX_OUTPUT_TAIL);
    }
    const scan = computeIncrementalOutputScan(output, previous);
    if (!scan.unchanged) {
      outputCursor = scan.cursor;
      classified =
        classifyBuildCommand(
          item.input,
          scan.addedOutput,
          deps.hostPlatform,
          scan.counts,
          workspaceMeta,
        ) ?? matched;
    }
  }
  const next = mergeClassification(existing?.classification, classified);
  if (next === null) return false;

  const detectedArtifactPath =
    extractBuildArtifactPath(output ?? outputTail, {
      workspaceRoot,
      hostPlatform: deps.hostPlatform,
    }) ?? existing?.artifactPath;
  const logPath = extractBackgroundLogPath(output ?? outputTail) ?? existing?.logPath;
  const launchAcknowledged = output !== undefined && BACKGROUND_LAUNCH_RE.test(stripAnsi(output));
  const background = launchAcknowledged || existing?.background === true;
  const failed =
    item.status === "failed" ||
    item.status === "cancelled" ||
    item.status === "interrupted" ||
    (item.status === "completed" &&
      ((item.exitCode !== undefined && item.exitCode !== 0) ||
        item.outputIndicatesFailure === true));
  // A provider can finish the tool call as soon as it launches the background process.
  const succeeded =
    item.status === "completed" &&
    !failed &&
    (!background || (item.exitCode === 0 && !launchAcknowledged));
  const terminal = failed || succeeded;
  const job: TrackedBuildCommand = {
    threadId: item.threadId,
    runId: item.runId ?? existing?.runId ?? null,
    input: item.input,
    startedAtMs: existing?.startedAtMs ?? resolveStartedAtMs(item),
    project,
    workspaceRoot,
    workspaceMeta,
    classification: next,
    terminal,
    background,
    outputCursor: terminal ? undefined : outputCursor,
    outputTail,
    artifactPath: detectedArtifactPath,
    logPath,
    logSnapshot: logPath === existing?.logPath ? existing?.logSnapshot : undefined,
  };
  if (deps.trackedJobs) setBounded(deps.trackedJobs, item.id, job, MAX_TRACKED_JOBS);

  if (terminal) {
    if (deps.onJobTerminated) yield* deps.onJobTerminated(item.id);
    yield* reportTrackedBuild(
      item.id,
      job,
      succeeded ? "succeeded" : "failed",
      deps,
      failed ? formatFailureReason(item) : undefined,
    );
  } else {
    yield* reportTrackedBuild(item.id, job, "running", deps);
    if (logPath && deps.onLogPathDetected) yield* deps.onLogPathDetected(item.id, logPath);
  }
  return true;
});

function formatRunTerminalError(status: OrchestrationV2Run["status"]): string {
  switch (status) {
    case "cancelled":
      return "构建已取消";
    case "interrupted":
      return "构建已中断";
    case "failed":
      return "编译失败（回合异常结束）";
    default:
      return "构建已结束";
  }
}

const settleTrackedJobsForRunTerminal = Effect.fn(
  "BuildCommandObserver.settleTrackedJobsForRunTerminal",
)(function* (
  input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly status: OrchestrationV2Run["status"];
  },
  deps: Pick<ObserveCommandExecutionDeps, "buildProgress" | "trackedJobs" | "onJobTerminated">,
): Effect.fn.Return<void> {
  if (input.status === "completed" || !deps.trackedJobs) return;

  for (const [itemId, job] of deps.trackedJobs) {
    if (job.terminal || job.threadId !== input.threadId || job.runId !== input.runId) continue;
    // A turn can fail while the provider process and its background commands stay alive.
    if (job.background && input.status === "failed") continue;

    deps.trackedJobs.set(itemId, { ...job, terminal: true, outputCursor: undefined });
    if (deps.onJobTerminated) yield* deps.onJobTerminated(itemId);

    if (input.status === "rolled_back") {
      yield* deps.buildProgress.removeRunning(clampText(`cmd:${itemId}`, "cmd:unknown", 200));
    } else {
      yield* reportTrackedBuild(itemId, job, "failed", deps, formatRunTerminalError(input.status));
    }
  }
});

const startBuildCommandObserver = Effect.fn("BuildCommandObserver.start")(function* (options?: {
  readonly logPollIntervalMs?: number;
}) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const buildProgress = yield* BuildProgressService.BuildProgressService;
  const hostPlatform = yield* HostProcess.Platform;
  const observerScope = yield* Effect.scope;
  const pollIntervalMs = Math.max(
    200,
    options?.logPollIntervalMs ?? BACKGROUND_LOG_POLL_INTERVAL_MS,
  );

  const projectMetaCache = new Map<
    ThreadId,
    { readonly projectName: string; readonly workspaceRoot: string | null }
  >();
  const resolveWorkspaceMetadata = createWorkspaceBuildMetadataResolver();
  const trackedJobs = new Map<string, TrackedBuildCommand>();
  const logPollFibers = new Map<string, Fiber.Fiber<void, never>>();

  const stopLogPoller = (itemId: string): Effect.Effect<void> => {
    const fiber = logPollFibers.get(itemId);
    if (fiber === undefined) return Effect.void;
    logPollFibers.delete(itemId);
    return Fiber.interrupt(fiber).pipe(Effect.asVoid);
  };

  const resolveProjectMeta = Effect.fn("BuildCommandObserver.resolveProjectMeta")(function* (
    threadId: ThreadId,
  ) {
    const cached = projectMetaCache.get(threadId);
    if (cached !== undefined) return cached;

    const thread = yield* projections.findThread(threadId).pipe(Effect.orElseSucceed(() => null));
    if (thread === null) return { projectName: DEFAULT_PROJECT_NAME, workspaceRoot: null };

    const project = yield* projects.get(thread.projectId, { includeDeleted: true }).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );
    const projectTitle = project?.title.trim();
    const workspaceRoot = thread.worktreePath?.trim() || project?.workspaceRoot?.trim() || null;
    if (projectTitle) {
      const meta = { projectName: projectTitle, workspaceRoot };
      setBounded(projectMetaCache, threadId, meta, MAX_PROJECT_CACHE_SIZE);
      return meta;
    }

    return {
      projectName: thread.title.trim() || DEFAULT_PROJECT_NAME,
      workspaceRoot,
    };
  });

  const startLogPoller = Effect.fn("BuildCommandObserver.startLogPoller")(function* (
    itemId: string,
  ) {
    if (logPollFibers.has(itemId)) return;
    const job = trackedJobs.get(itemId);
    if (!job || job.terminal || !job.logPath) return;

    // Perform an immediate poll first so progress advances without waiting for the first tick.
    const initial = yield* pollTrackedBuildLog(itemId, deps).pipe(Effect.orElseSucceed(() => true));
    if (!initial) return;

    const poller = yield* Effect.gen(function* () {
      for (let iteration = 0; iteration < MAX_LOG_POLL_ITERATIONS; iteration += 1) {
        yield* Effect.sleep(Duration.millis(pollIntervalMs));
        const current = trackedJobs.get(itemId);
        if (!current || current.terminal || !current.logPath) break;
        const step = yield* pollTrackedBuildLog(itemId, deps).pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!step) break;
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          logPollFibers.delete(itemId);
        }),
      ),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Background build log poller failed.", { itemId, cause }),
      ),
      Effect.forkIn(observerScope),
    );
    logPollFibers.set(itemId, poller);
  });

  const deps: ObserveCommandExecutionDeps = {
    buildProgress,
    resolveProjectName: (threadId) =>
      resolveProjectMeta(threadId).pipe(Effect.map((meta) => meta.projectName)),
    resolveWorkspaceRoot: (threadId) =>
      resolveProjectMeta(threadId).pipe(Effect.map((meta) => meta.workspaceRoot)),
    resolveWorkspaceMetadata,
    trackedJobs,
    hostPlatform,
    onJobTerminated: stopLogPoller,
    onLogPathDetected: (itemId) => startLogPoller(itemId),
  };

  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
      if (event.type === "thread.deleted" || event.type === "thread.archived") {
        projectMetaCache.delete(event.threadId);
        return Effect.forEach(
          trackedJobs,
          ([itemId, job]) => {
            if (job.threadId !== event.threadId || job.terminal) return Effect.void;
            trackedJobs.set(itemId, { ...job, terminal: true, outputCursor: undefined });
            return stopLogPoller(itemId).pipe(
              Effect.andThen(
                buildProgress.removeRunning(clampText(`cmd:${itemId}`, "cmd:unknown", 200)),
              ),
            );
          },
          { discard: true },
        );
      }
      if (event.type === "run.updated" && TERMINAL_RUN_STATUSES.has(event.payload.status)) {
        return settleTrackedJobsForRunTerminal(
          {
            threadId: event.threadId,
            runId: event.payload.id,
            status: event.payload.status,
          },
          deps,
        ).pipe(
          Effect.asVoid,
          Effect.catchCause((cause) =>
            Cause.hasInterrupts(cause)
              ? Effect.interrupt
              : Effect.logWarning("Failed to settle tracked build jobs on run completion.", {
                  runId: event.payload.id,
                  threadId: event.threadId,
                  cause,
                }),
          ),
        );
      }
      if (event.type !== "turn-item.updated" || event.payload.type !== "command_execution") {
        return Effect.void;
      }
      return observeCommandExecutionItem(event.payload, deps).pipe(
        Effect.asVoid,
        Effect.catchCause((cause) =>
          Cause.hasInterrupts(cause)
            ? Effect.interrupt
            : Effect.logWarning("Failed to observe command execution for build progress.", {
                itemId: event.payload.id,
                threadId: event.payload.threadId,
                cause,
              }),
        ),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Build command observer stream stopped unexpectedly.", { cause }),
      ),
    ),
  );
});

export function createBuildCommandObserverLayer(options?: { readonly logPollIntervalMs?: number }) {
  return Layer.effectDiscard(startBuildCommandObserver(options));
}

export const layer = createBuildCommandObserverLayer();
