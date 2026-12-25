import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";

import {
  type CpuTimesSample,
  type GpuProbeResult,
  type HostBasicInfoSample,
  type OsProbeSampleResult,
  type SystemDiskMetrics,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type SystemMetricsRuntimeOptions,
  type SystemMetricsRuntimeState,
  type SystemMetricsSnapshot,
  type SystemNetworkMetrics,
  type SystemProcessMetrics,
} from "./systemMetricsTypes.ts";
import {
  clampPercent,
  computeCpuUsagePercent,
  computeNetworkSpeed,
  defaultReadHostBasicInfo,
  IDLE_RESET_THRESHOLD_MS,
  probePosixOsMetrics,
  readDisksViaStatfs,
  SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS,
} from "./systemMetricsHostProbe.ts";
import {
  createNvidiaGpuStreamWorker,
  DEFAULT_GPU_TIMEOUT_MS,
  SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS,
} from "./systemMetricsNvidiaProbe.ts";
import {
  createWindowsProbeWorker,
  DEFAULT_OS_PROBE_TIMEOUT_MS,
  makeOshTemperatureReader,
} from "./systemMetricsWindowsProbe.ts";

export {
  type CpuTimesSample,
  type GpuProbeResult,
  type HostBasicInfoSample,
  type LinuxTemperatureReading,
  type NvidiaGpuChildProcessLike,
  type OsProbeSampleResult,
  type OsProcessSampleRaw,
  type ParsedCpuTemperature,
  type StatfsFn,
  type StatfsLikeResult,
  type SystemCpuMetrics,
  type SystemCpuTemperatureSource,
  type SystemDiskMetrics,
  type SystemGpuMetrics,
  type SystemMemoryMetrics,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type SystemMetricsRuntimeOptions,
  type SystemMetricsRuntimeState,
  type SystemMetricsSnapshot,
  type SystemNetworkMetrics,
  type SystemProcessMetrics,
  type WindowsProbeChildProcessLike,
} from "./systemMetricsTypes.ts";
export {
  classifyLinuxHwmonChip,
  computeCpuUsagePercent,
  computeNetworkSpeed,
  isGlimmerProcess,
  parseLinuxProcNetDev,
  parseLinuxTemperatureReadings,
  parsePosixPsOutput,
  readDisksViaStatfs,
} from "./systemMetricsHostProbe.ts";
export {
  buildWindowsPersistentProbeScript,
  createWindowsProbeWorker,
  makeOshTemperatureReader,
  parseWindowsProbeOutput,
  parseWindowsWorkerOutputLine,
  WINDOWS_PROBE_LINE_PREFIX,
} from "./systemMetricsWindowsProbe.ts";
export {
  buildNvidiaSmiStreamArgs,
  createNvidiaGpuStreamWorker,
  type NvidiaGpuStreamWorker,
  parseNvidiaSmiOutput,
  SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS,
} from "./systemMetricsNvidiaProbe.ts";

export const SYSTEM_METRICS_SAMPLE_INTERVAL_MS = 2_000;

// Keep warm probe workers alive past the 15s summary cadence without running a 2s background loop.
export const SYSTEM_METRICS_POLL_LEASE_MS = 25_000;

export const SYSTEM_METRICS_HISTORY_LIMIT = 30;

const SYSTEM_METRICS_DISK_CACHE_TTL_MS = 60_000;

const SYSTEM_METRICS_TOP_PROCESS_LIMIT = 8;

const DEFAULT_GPU_MISSING_COOLDOWN_MS = 5 * 60_000;

const DEFAULT_GPU_ERROR_BASE_COOLDOWN_MS = 30_000;

const MAX_GPU_ERROR_COOLDOWN_MS = 5 * 60_000;

const HISTORY_STALE_WINDOW_MS = 90_000;

function notifyMetricsListenerSafely(
  listener: (payload: SystemMetricsPayload) => void,
  payload: SystemMetricsPayload,
): void {
  try {
    listener(payload);
  } catch {
    // Listener errors must never disrupt sampling for other subscribers.
  }
}

export class SystemMetricsService extends Context.Service<
  SystemMetricsService,
  {
    readonly summaries: Stream.Stream<SystemMetricsPayload>;
    readonly getMetrics: (options?: {
      readonly forceRefresh?: boolean | undefined;
      readonly summary?: boolean | undefined;
    }) => Effect.Effect<SystemMetricsPayload>;
    readonly subscribe: (
      listener: (payload: SystemMetricsPayload) => void,
    ) => Effect.Effect<Effect.Effect<void>>;
    readonly getRuntimeState: Effect.Effect<SystemMetricsRuntimeState>;
  }
>()("t3/custom/systemMetricsService") {}

// The sidebar polls every 15s after each reply lands, so gaps run just past 15s.
const SUMMARY_CPU_REUSE_MS = 60_000;

export const makeSystemMetricsService = Effect.fn("SystemMetricsService.make")(function* (
  options: SystemMetricsRuntimeOptions = {},
) {
  const serviceScope = yield* Effect.scope;
  const sampleIntervalMs = Math.max(
    100,
    Math.trunc(options.sampleIntervalMs ?? SYSTEM_METRICS_SAMPLE_INTERVAL_MS),
  );
  const pollLeaseMs = Math.max(
    sampleIntervalMs,
    Math.trunc(options.pollLeaseMs ?? SYSTEM_METRICS_POLL_LEASE_MS),
  );
  const historyLimit = Math.max(
    1,
    Math.trunc(options.historyLimit ?? SYSTEM_METRICS_HISTORY_LIMIT),
  );
  const diskCacheTtlMs = Math.max(
    0,
    Math.trunc(options.diskCacheTtlMs ?? SYSTEM_METRICS_DISK_CACHE_TTL_MS),
  );
  const diskStatTimeoutMs = Math.max(
    0,
    Math.trunc(options.diskStatTimeoutMs ?? SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS),
  );
  const gpuTimeoutMs = Math.max(200, Math.trunc(options.gpuTimeoutMs ?? DEFAULT_GPU_TIMEOUT_MS));
  const gpuIdleShutdownMs = Math.max(
    0,
    Math.trunc(options.gpuIdleShutdownMs ?? SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS),
  );
  const osProbeTimeoutMs = Math.max(
    200,
    Math.trunc(options.osProbeTimeoutMs ?? DEFAULT_OS_PROBE_TIMEOUT_MS),
  );
  const gpuMissingCooldownMs = Math.max(
    1_000,
    Math.trunc(options.gpuMissingCooldownMs ?? DEFAULT_GPU_MISSING_COOLDOWN_MS),
  );
  const gpuErrorBaseCooldownMs = Math.max(
    1_000,
    Math.trunc(options.gpuErrorBaseCooldownMs ?? DEFAULT_GPU_ERROR_BASE_COOLDOWN_MS),
  );

  const hostPlatform = yield* HostProcess.Platform;
  const readHostBasicInfo =
    options.readHostBasicInfo ?? (() => defaultReadHostBasicInfo(hostPlatform));
  const nvidiaGpuWorker =
    options.probeGpuMetrics === undefined
      ? createNvidiaGpuStreamWorker({
          intervalSeconds: Math.max(1, Math.round(sampleIntervalMs / 1000)),
          firstSampleTimeoutMs: gpuTimeoutMs,
          // Service manages idle shutdown on Effect Clock so TestClock and real runtime stay consistent.
          idleShutdownMs: null,
          spawnChild: options.spawnNvidiaGpuChild,
        })
      : null;
  const probeGpuMetrics = options.probeGpuMetrics ?? (() => nvidiaGpuWorker!.probe());

  const sampleLock = yield* Semaphore.make(1);
  const subscribers = new Set<(payload: SystemMetricsPayload) => void>();
  const windowsProbeWorker = createWindowsProbeWorker({
    timeoutMs: osProbeTimeoutMs,
    startupTimeoutMs: options.osProbeTimeoutMs === undefined ? 12_000 : osProbeTimeoutMs,
    spawnChild: options.spawnWindowsProbeChild,
  });

  let samplingActive = false;
  let activeFiber: Fiber.Fiber<void, never> | null = null;
  let samplerGeneration = 0;
  let pollLeaseExpiresAtMs: number | null = null;
  let pollLeaseExpiryFiber: Fiber.Fiber<void, never> | null = null;
  let pollLeaseExpiryGeneration = 0;
  let gpuIdleShutdownFiber: Fiber.Fiber<void, never> | null = null;
  let gpuIdleShutdownGeneration = 0;

  let sampleCount = 0;
  let lastSampledAtMs: number | null = null;
  let latestPayload: SystemMetricsPayload | null = null;
  let history: SystemMetricsHistoryPoint[] = [];

  let previousSummaryCpu: {
    readonly atMs: number;
    readonly times: ReadonlyArray<CpuTimesSample>;
    readonly usagePercent: number;
  } | null = null;
  let prevCpuTimes: ReadonlyArray<CpuTimesSample> | null = null;
  let prevNetwork: {
    readonly totalRxBytes: number;
    readonly totalTxBytes: number;
    readonly tsMs: number;
  } | null = null;
  let prevProcessCpuByPid = new Map<
    number,
    { readonly cpuSeconds: number; readonly tsMs: number }
  >();

  let staticMetadataLoaded = false;
  let cachedPhysicalCores: number | null = null;
  let cachedDriveLabels: Record<string, string> = {};
  let cachedDisks: ReadonlyArray<SystemDiskMetrics> = [];
  let cachedDisksAtMs: number | null = null;

  let gpuAvailable: boolean | null = null;
  let gpuProbeBlockedUntilMs = 0;
  let gpuConsecutiveFailures = 0;

  const isPollLeaseActiveAt = (nowMs: number): boolean =>
    pollLeaseExpiresAtMs !== null && nowMs < pollLeaseExpiresAtMs;

  const hasActiveDemandAt = (nowMs: number): boolean =>
    subscribers.size > 0 || isPollLeaseActiveAt(nowMs);

  const cancelGpuIdleShutdown = Effect.gen(function* () {
    gpuIdleShutdownGeneration += 1;
    const fiber = gpuIdleShutdownFiber;
    gpuIdleShutdownFiber = null;
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
  });

  const cancelPollLeaseExpiry = Effect.gen(function* () {
    pollLeaseExpiryGeneration += 1;
    const fiber = pollLeaseExpiryFiber;
    pollLeaseExpiryFiber = null;
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
  });

  const scheduleGpuIdleShutdown = Effect.fn("SystemMetricsService.scheduleGpuIdleShutdown")(
    function* (delayMs: number = gpuIdleShutdownMs) {
      if (nvidiaGpuWorker === null || !nvidiaGpuWorker.isRunning()) {
        return;
      }
      if (delayMs <= 0) {
        nvidiaGpuWorker.stopForIdle();
        return;
      }
      yield* cancelGpuIdleShutdown;
      const generation = gpuIdleShutdownGeneration;
      const fiber = yield* Effect.sleep(Duration.millis(delayMs)).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            if (generation !== gpuIdleShutdownGeneration) {
              return;
            }
            const nowMs = yield* Clock.currentTimeMillis;
            if (!hasActiveDemandAt(nowMs)) {
              nvidiaGpuWorker.stopForIdle();
            }
            if (generation === gpuIdleShutdownGeneration) {
              gpuIdleShutdownFiber = null;
            }
          }),
        ),
        Effect.forkIn(serviceScope),
      );
      gpuIdleShutdownFiber = fiber;
    },
  );

  const schedulePollLeaseExpiry = Effect.gen(function* () {
    if (subscribers.size > 0) {
      return;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    const expiresAt = pollLeaseExpiresAtMs;
    if (expiresAt === null || nowMs >= expiresAt) {
      pollLeaseExpiresAtMs = null;
      windowsProbeWorker.dispose();
      const gpuRemainingMs =
        lastSampledAtMs === null ? 0 : Math.max(0, gpuIdleShutdownMs - (nowMs - lastSampledAtMs));
      yield* scheduleGpuIdleShutdown(gpuRemainingMs);
      return;
    }
    yield* cancelPollLeaseExpiry;
    const generation = pollLeaseExpiryGeneration;
    const remainingMs = Math.max(0, expiresAt - nowMs);
    const fiber = yield* Effect.sleep(Duration.millis(remainingMs)).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if (generation !== pollLeaseExpiryGeneration) {
            return;
          }
          const wakeNowMs = yield* Clock.currentTimeMillis;
          if (subscribers.size > 0 || isPollLeaseActiveAt(wakeNowMs)) {
            return;
          }
          pollLeaseExpiresAtMs = null;
          windowsProbeWorker.dispose();
          const gpuRemainingMs =
            lastSampledAtMs === null
              ? 0
              : Math.max(0, gpuIdleShutdownMs - (wakeNowMs - lastSampledAtMs));
          yield* scheduleGpuIdleShutdown(gpuRemainingMs);
          if (generation === pollLeaseExpiryGeneration) {
            pollLeaseExpiryFiber = null;
          }
        }),
      ),
      Effect.forkIn(serviceScope),
    );
    pollLeaseExpiryFiber = fiber;
  });

  const stopSamplerForIdle = Effect.gen(function* () {
    samplingActive = false;
    samplerGeneration += 1;
    const fiber = activeFiber;
    activeFiber = null;
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
    const nowMs = yield* Clock.currentTimeMillis;
    if (isPollLeaseActiveAt(nowMs)) {
      yield* schedulePollLeaseExpiry;
      return;
    }
    pollLeaseExpiresAtMs = null;
    yield* cancelPollLeaseExpiry;
    windowsProbeWorker.dispose();
    yield* scheduleGpuIdleShutdown();
  });

  const shutdownServiceNow = Effect.gen(function* () {
    samplingActive = false;
    pollLeaseExpiresAtMs = null;
    samplerGeneration += 1;
    const fiber = activeFiber;
    activeFiber = null;
    windowsProbeWorker.dispose();
    yield* cancelPollLeaseExpiry;
    yield* cancelGpuIdleShutdown;
    nvidiaGpuWorker?.dispose();
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
  });

  yield* Effect.addFinalizer(() => shutdownServiceNow);

  const readOshTemperature = makeOshTemperatureReader();
  const resolveOsProbe = (
    basicInfo: HostBasicInfoSample,
    includeMetadata: boolean,
  ): Promise<OsProbeSampleResult | null> => {
    if (options.probeOsMetrics !== undefined) {
      return options.probeOsMetrics({ includeMetadata });
    }
    if (basicInfo.platform === "win32") {
      return windowsProbeWorker.probe({
        serverPid: basicInfo.serverPid,
        serverPpid: basicInfo.serverPpid,
        includeMetadata,
      });
    }
    return probePosixOsMetrics(
      basicInfo.platform,
      basicInfo.serverPid,
      basicInfo.serverPpid,
      includeMetadata,
      osProbeTimeoutMs,
    );
  };

  const resolveDisks = (
    platform: string,
    driveLabels: Readonly<Record<string, string>>,
  ): Promise<ReadonlyArray<SystemDiskMetrics>> => {
    if (options.readDisks !== undefined) {
      return Promise.resolve(options.readDisks(driveLabels));
    }
    return readDisksViaStatfs({
      platform,
      driveLabels,
      timeoutMs: diskStatTimeoutMs,
    });
  };

  const collect = sampleLock.withPermits(1)(
    Effect.gen(function* () {
      const startNowMs = yield* Clock.currentTimeMillis;
      if (lastSampledAtMs !== null && startNowMs - lastSampledAtMs > IDLE_RESET_THRESHOLD_MS) {
        prevCpuTimes = null;
        prevNetwork = null;
        prevProcessCpuByPid.clear();
      }

      const startInfo = readHostBasicInfo();
      const shouldProbeGpu = startNowMs >= gpuProbeBlockedUntilMs;
      const includeMetadata = !staticMetadataLoaded;

      const [osProbe, gpuResult] = yield* Effect.promise(() =>
        Promise.all([
          resolveOsProbe(startInfo, includeMetadata).catch(() => null),
          shouldProbeGpu
            ? probeGpuMetrics().catch((): GpuProbeResult => ({ status: "error", gpu: null }))
            : Promise.resolve<GpuProbeResult | null>(null),
        ]),
      );

      const endNowMs = yield* Clock.currentTimeMillis;
      const endInfo = readHostBasicInfo();
      const logicalCores = Math.max(1, endInfo.cpuTimes.length);

      if (includeMetadata && osProbe !== null) {
        staticMetadataLoaded = true;
        if (osProbe.physicalCores !== undefined) {
          cachedPhysicalCores = osProbe.physicalCores;
        }
        if (osProbe.driveLabels !== undefined) {
          cachedDriveLabels = { ...osProbe.driveLabels };
        }
      }

      if (gpuResult !== null) {
        if (gpuResult.status === "ok" && gpuResult.gpu !== null) {
          gpuAvailable = true;
          gpuConsecutiveFailures = 0;
          gpuProbeBlockedUntilMs = 0;
        } else if (gpuResult.status === "missing") {
          gpuAvailable = false;
          gpuConsecutiveFailures += 1;
          gpuProbeBlockedUntilMs = endNowMs + gpuMissingCooldownMs;
        } else {
          gpuAvailable = false;
          gpuConsecutiveFailures += 1;
          const backoff = Math.min(
            MAX_GPU_ERROR_COOLDOWN_MS,
            gpuErrorBaseCooldownMs * 2 ** Math.min(4, gpuConsecutiveFailures - 1),
          );
          gpuProbeBlockedUntilMs = endNowMs + backoff;
        }
      }

      const cpuUsagePercent =
        prevCpuTimes !== null
          ? computeCpuUsagePercent(prevCpuTimes, endInfo.cpuTimes)
          : computeCpuUsagePercent(startInfo.cpuTimes, endInfo.cpuTimes);
      prevCpuTimes = endInfo.cpuTimes;

      const totalMemBytes = endInfo.totalMemBytes;
      const freeMemBytes = Math.min(totalMemBytes, endInfo.freeMemBytes);
      const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
      const memoryUsagePercent =
        totalMemBytes > 0 ? clampPercent((usedMemBytes / totalMemBytes) * 100) : 0;

      const glimmerBytes =
        osProbe !== null && osProbe.glimmerBytes > 0
          ? Math.max(osProbe.glimmerBytes, endInfo.selfRssBytes)
          : endInfo.selfRssBytes;
      const glimmerProcessCount =
        osProbe !== null && osProbe.glimmerProcessCount > 0 ? osProbe.glimmerProcessCount : 1;

      if (cachedDisksAtMs === null || endNowMs - cachedDisksAtMs >= diskCacheTtlMs) {
        cachedDisks = yield* Effect.promise(() =>
          resolveDisks(endInfo.platform, cachedDriveLabels).catch(() => cachedDisks),
        );
        cachedDisksAtMs = endNowMs;
      }

      const network: SystemNetworkMetrics =
        osProbe !== null
          ? computeNetworkSpeed(prevNetwork, {
              totalRxBytes: osProbe.totalRxBytes,
              totalTxBytes: osProbe.totalTxBytes,
              tsMs: endNowMs,
            })
          : {
              rxBytesPerSec: 0,
              txBytesPerSec: 0,
              totalRxBytes: prevNetwork?.totalRxBytes ?? 0,
              totalTxBytes: prevNetwork?.totalTxBytes ?? 0,
            };
      if (osProbe !== null) {
        prevNetwork = {
          totalRxBytes: network.totalRxBytes,
          totalTxBytes: network.totalTxBytes,
          tsMs: endNowMs,
        };
      }

      const nextProcessCpuByPid = new Map<
        number,
        { readonly cpuSeconds: number; readonly tsMs: number }
      >();
      const computedProcesses: SystemProcessMetrics[] = [];
      if (osProbe !== null) {
        for (const proc of osProbe.processes) {
          let cpuPercent = 0;
          if (proc.cpuPercent !== undefined) {
            cpuPercent = clampPercent(proc.cpuPercent);
          } else if (proc.cpuSeconds !== undefined) {
            const prevProc = prevProcessCpuByPid.get(proc.pid);
            if (prevProc) {
              const elapsedSec = (endNowMs - prevProc.tsMs) / 1000;
              if (elapsedSec > 0 && elapsedSec <= IDLE_RESET_THRESHOLD_MS / 1000) {
                const deltaCpuSec = Math.max(0, proc.cpuSeconds - prevProc.cpuSeconds);
                cpuPercent = clampPercent((deltaCpuSec / (elapsedSec * logicalCores)) * 100);
              }
            }
            nextProcessCpuByPid.set(proc.pid, {
              cpuSeconds: proc.cpuSeconds,
              tsMs: endNowMs,
            });
          }
          computedProcesses.push({
            pid: proc.pid,
            name: proc.name,
            cpuPercent,
            memoryBytes: proc.memoryBytes,
            isGlimmer: proc.isGlimmer,
          });
        }
      }
      prevProcessCpuByPid = nextProcessCpuByPid;
      computedProcesses.sort(
        (left, right) => right.memoryBytes - left.memoryBytes || right.cpuPercent - left.cpuPercent,
      );
      const topProcesses = computedProcesses.slice(0, SYSTEM_METRICS_TOP_PROCESS_LIMIT);

      const gpu = gpuResult?.status === "ok" ? gpuResult.gpu : null;
      const oshTemperatureC =
        endInfo.platform === "win32" &&
        options.probeOsMetrics === undefined &&
        (osProbe?.cpuTemperatureC ?? null) === null
          ? yield* Effect.promise(() => readOshTemperature(endNowMs))
          : null;
      const cpuTemperatureC = osProbe?.cpuTemperatureC ?? oshTemperatureC;
      const cpuTemperatureSource =
        oshTemperatureC !== null ? "cpu_sensor" : (osProbe?.cpuTemperatureSource ?? null);

      const snapshot: SystemMetricsSnapshot = {
        sampledAt: DateTime.formatIso(DateTime.makeUnsafe(endNowMs)),
        hostname: endInfo.hostname,
        platform: endInfo.platform,
        uptimeSec: endInfo.uptimeSec,
        cpu: {
          model: endInfo.cpuModel,
          logicalCores,
          physicalCores: cachedPhysicalCores,
          usagePercent: cpuUsagePercent,
          temperatureC: cpuTemperatureC,
          temperatureSource: cpuTemperatureSource,
        },
        memory: {
          totalBytes: totalMemBytes,
          usedBytes: usedMemBytes,
          freeBytes: freeMemBytes,
          usagePercent: memoryUsagePercent,
          glimmerBytes,
          glimmerProcessCount,
        },
        gpu,
        disks: cachedDisks,
        network,
        topProcesses,
      };

      const point: SystemMetricsHistoryPoint = {
        ts: endNowMs,
        cpuPercent: snapshot.cpu.usagePercent,
        memoryPercent: snapshot.memory.usagePercent,
        gpuPercent: gpu ? gpu.utilizationPercent : null,
        rxBytesPerSec: network.rxBytesPerSec,
        txBytesPerSec: network.txBytesPerSec,
        cpuTempC: snapshot.cpu.temperatureC,
        gpuTempC: gpu?.temperatureC ?? null,
      };

      const minHistoryTs = endNowMs - HISTORY_STALE_WINDOW_MS;
      const pruned = history.filter((entry) => entry.ts >= minHistoryTs);
      pruned.push(point);
      if (pruned.length > historyLimit) {
        history = pruned.slice(pruned.length - historyLimit);
      } else {
        history = pruned;
      }

      sampleCount += 1;
      lastSampledAtMs = endNowMs;
      const payload: SystemMetricsPayload = {
        snapshot,
        history: [...history],
      };
      latestPayload = payload;

      for (const listener of subscribers) {
        notifyMetricsListenerSafely(listener, payload);
      }

      return payload;
    }),
  );

  let sampling: Effect.Effect<SystemMetricsPayload> | undefined;
  const collectAndPublish = Effect.suspend(() => {
    if (sampling !== undefined) return sampling;
    const current = collect.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          sampling = undefined;
        }),
      ),
    );
    sampling = current;
    return current;
  });

  const runSamplerLoop = Effect.fn("SystemMetricsService.runSamplerLoop")(function* (
    generation: number,
    runImmediate: boolean,
  ) {
    let immediate = runImmediate;
    for (;;) {
      if (generation !== samplerGeneration) {
        return;
      }
      const beforeSleepNow = yield* Clock.currentTimeMillis;
      if (subscribers.size === 0) {
        if (generation === samplerGeneration) {
          samplingActive = false;
          activeFiber = null;
          if (isPollLeaseActiveAt(beforeSleepNow)) {
            yield* schedulePollLeaseExpiry;
          } else {
            pollLeaseExpiresAtMs = null;
            windowsProbeWorker.dispose();
            yield* scheduleGpuIdleShutdown();
          }
        }
        return;
      }

      if (!immediate) {
        yield* Effect.sleep(Duration.millis(sampleIntervalMs));
        if (generation !== samplerGeneration) {
          return;
        }
        const afterSleepNow = yield* Clock.currentTimeMillis;
        if (subscribers.size === 0) {
          if (generation === samplerGeneration) {
            samplingActive = false;
            activeFiber = null;
            if (isPollLeaseActiveAt(afterSleepNow)) {
              yield* schedulePollLeaseExpiry;
            } else {
              pollLeaseExpiresAtMs = null;
              windowsProbeWorker.dispose();
              yield* scheduleGpuIdleShutdown();
            }
          }
          return;
        }
      }

      immediate = false;
      yield* collectAndPublish;
    }
  });

  const ensureSamplerRunning = Effect.fn("SystemMetricsService.ensureSamplerRunning")(function* (
    runImmediate: boolean,
  ) {
    if (samplingActive && activeFiber !== null) {
      return;
    }
    samplingActive = true;
    samplerGeneration += 1;
    const generation = samplerGeneration;
    const fiber = yield* runSamplerLoop(generation, runImmediate).pipe(Effect.forkIn(serviceScope));
    activeFiber = fiber;
  });

  const stopSamplerIfIdle = Effect.gen(function* () {
    if (subscribers.size > 0) {
      return;
    }
    yield* stopSamplerForIdle;
  });

  const getMetrics: SystemMetricsService["Service"]["getMetrics"] = Effect.fn(
    "SystemMetricsService.getMetrics",
  )(function* (getOptions) {
    const nowMs = yield* Clock.currentTimeMillis;
    if (getOptions?.summary === true) {
      let info = readHostBasicInfo();
      if (
        latestPayload !== null &&
        lastSampledAtMs !== null &&
        nowMs - lastSampledAtMs < sampleIntervalMs
      ) {
        return { snapshot: latestPayload.snapshot, history: [] };
      }
      const previous = previousSummaryCpu;
      let sampledAtMs = nowMs;
      let usagePercent: number;
      if (
        previous === null ||
        nowMs < previous.atMs ||
        nowMs - previous.atMs > SUMMARY_CPU_REUSE_MS ||
        previous.times.length !== info.cpuTimes.length
      ) {
        const baseline = info.cpuTimes;
        yield* Effect.sleep("100 millis");
        info = readHostBasicInfo();
        sampledAtMs = yield* Clock.currentTimeMillis;
        usagePercent = computeCpuUsagePercent(baseline, info.cpuTimes);
        previousSummaryCpu = { atMs: sampledAtMs, times: info.cpuTimes, usagePercent };
      } else if (nowMs - previous.atMs < 100) {
        usagePercent = previous.usagePercent;
      } else {
        usagePercent = computeCpuUsagePercent(previous.times, info.cpuTimes);
        previousSummaryCpu = { atMs: sampledAtMs, times: info.cpuTimes, usagePercent };
      }
      const sampledAt = DateTime.makeUnsafe(sampledAtMs);
      const freeBytes = Math.min(info.totalMemBytes, info.freeMemBytes);
      const usedBytes = info.totalMemBytes - freeBytes;
      return {
        snapshot: {
          sampledAt: DateTime.formatIso(sampledAt),
          hostname: info.hostname,
          platform: info.platform,
          uptimeSec: info.uptimeSec,
          cpu: {
            model: info.cpuModel,
            logicalCores: Math.max(1, info.cpuTimes.length),
            physicalCores: null,
            usagePercent,
            temperatureC: null,
            temperatureSource: null,
          },
          memory: {
            totalBytes: info.totalMemBytes,
            usedBytes,
            freeBytes,
            usagePercent: info.totalMemBytes > 0 ? (usedBytes / info.totalMemBytes) * 100 : 0,
            glimmerBytes: info.selfRssBytes,
            glimmerProcessCount: 1,
          },
          gpu: null,
          disks: [],
          network: {
            rxBytesPerSec: 0,
            txBytesPerSec: 0,
            totalRxBytes: 0,
            totalTxBytes: 0,
          },
          topProcesses: [],
        },
        history: [],
      };
    }
    pollLeaseExpiresAtMs = Math.max(pollLeaseExpiresAtMs ?? 0, nowMs + pollLeaseMs);
    yield* cancelPollLeaseExpiry;
    yield* cancelGpuIdleShutdown;

    const payload =
      latestPayload === null ||
      getOptions?.forceRefresh === true ||
      lastSampledAtMs === null ||
      nowMs - lastSampledAtMs >= sampleIntervalMs
        ? yield* collectAndPublish
        : latestPayload;
    if (subscribers.size === 0) {
      yield* schedulePollLeaseExpiry;
    }
    return payload;
  });

  const subscribe: SystemMetricsService["Service"]["subscribe"] = Effect.fn(
    "SystemMetricsService.subscribe",
  )(function* (listener) {
    const nowMs = yield* Clock.currentTimeMillis;
    subscribers.add(listener);
    yield* cancelPollLeaseExpiry;
    yield* cancelGpuIdleShutdown;

    const hasFreshPayload =
      latestPayload !== null &&
      lastSampledAtMs !== null &&
      nowMs - lastSampledAtMs < sampleIntervalMs;

    if (hasFreshPayload && latestPayload !== null) {
      notifyMetricsListenerSafely(listener, latestPayload);
      yield* ensureSamplerRunning(false);
    } else if (samplingActive && activeFiber !== null) {
      if (latestPayload !== null) {
        notifyMetricsListenerSafely(listener, latestPayload);
      }
    } else {
      yield* ensureSamplerRunning(true);
    }

    let unsubscribed = false;
    return Effect.gen(function* () {
      if (unsubscribed) return;
      unsubscribed = true;
      subscribers.delete(listener);
      yield* stopSamplerIfIdle;
    });
  });

  const getRuntimeState: SystemMetricsService["Service"]["getRuntimeState"] = Effect.gen(
    function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      const pollLeaseActive = isPollLeaseActiveAt(nowMs);
      return {
        samplingActive,
        subscriberCount: subscribers.size,
        pollLeaseActive,
        pollLeaseExpiresAtMs: pollLeaseActive ? pollLeaseExpiresAtMs : null,
        sampleCount,
        historyLength: history.length,
        gpuAvailable,
      };
    },
  );

  const summaries = yield* Stream.tick("15 seconds").pipe(
    Stream.mapEffect(() => getMetrics({ summary: true })),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1, idleTimeToLive: "30 seconds" }),
  );
  return SystemMetricsService.of({
    summaries,
    getMetrics,
    subscribe,
    getRuntimeState,
  });
});

export const layer = Layer.effect(SystemMetricsService, makeSystemMetricsService());
