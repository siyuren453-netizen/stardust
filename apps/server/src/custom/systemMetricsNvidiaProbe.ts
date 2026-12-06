// @effect-diagnostics nodeBuiltinImport:off -- GPU sampling streams metrics from an nvidia-smi child process.
import * as NodeChildProcess from "node:child_process";

import {
  type GpuProbeResult,
  type NvidiaGpuChildProcessLike,
  type SystemGpuMetrics,
} from "./systemMetricsTypes.ts";
import { clampPercent, nonNegativeInt } from "./systemMetricsHostProbe.ts";
export const SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS = 25_000;

export const DEFAULT_GPU_TIMEOUT_MS = 2_500;

const NVIDIA_WORKER_GRACEFUL_EXIT_MS = 500;

const NVIDIA_WORKER_MAX_BUFFER_CHARS = 256 * 1024;

function parseOptionalMetricNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /^\[?(?:n\/a|not supported)\]?$/iu.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseNvidiaSmiOutput(stdout: string): SystemGpuMetrics | null {
  const lines = stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    const parts = line.split(",").map((part) => part.trim());
    if (parts.length < 5) continue;
    const name = parts[0] ?? "";
    const utilization = parseOptionalMetricNumber(parts[1]);
    const memoryUsedMiB = parseOptionalMetricNumber(parts[2]);
    const memoryTotalMiB = parseOptionalMetricNumber(parts[3]);
    const temperature = parseOptionalMetricNumber(parts[4]);
    if (name.length === 0 || memoryTotalMiB === null || memoryTotalMiB <= 0) {
      continue;
    }
    const memoryUsedBytes = nonNegativeInt((memoryUsedMiB ?? 0) * 1024 * 1024);
    const memoryTotalBytes = nonNegativeInt(memoryTotalMiB * 1024 * 1024);
    const memoryUsagePercent =
      memoryTotalBytes > 0 ? clampPercent((memoryUsedBytes / memoryTotalBytes) * 100) : 0;
    return {
      name,
      utilizationPercent: clampPercent(utilization ?? 0),
      memoryUsedBytes,
      memoryTotalBytes,
      memoryUsagePercent,
      temperatureC: temperature === null ? null : Math.round(temperature),
    };
  }
  return null;
}

export function buildNvidiaSmiStreamArgs(intervalSeconds: number): readonly string[] {
  const safeIntervalSec = Math.max(1, Math.round(intervalSeconds));
  return [
    "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
    "--format=csv,noheader,nounits",
    "-l",
    String(safeIntervalSec),
  ];
}

function defaultSpawnNvidiaGpuChild(args: readonly string[]): NvidiaGpuChildProcessLike {
  return NodeChildProcess.spawn("nvidia-smi", [...args], {
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
}

interface PendingNvidiaFirstSample {
  readonly promise: Promise<GpuProbeResult>;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (result: GpuProbeResult) => void;
}

export interface NvidiaGpuStreamWorker {
  readonly probe: () => Promise<GpuProbeResult>;
  readonly stopForIdle: () => void;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
  readonly getLatestCached: () => SystemGpuMetrics | null;
}

export function createNvidiaGpuStreamWorker(options?: {
  readonly intervalSeconds?: number | undefined;
  readonly firstSampleTimeoutMs?: number | undefined;
  readonly idleShutdownMs?: number | null | undefined;
  readonly gracefulExitMs?: number | undefined;
  readonly spawnChild?: ((args: readonly string[]) => NvidiaGpuChildProcessLike) | undefined;
}): NvidiaGpuStreamWorker {
  const intervalSeconds = Math.max(1, Math.round(options?.intervalSeconds ?? 2));
  const firstSampleTimeoutMs = Math.max(
    50,
    Math.trunc(options?.firstSampleTimeoutMs ?? DEFAULT_GPU_TIMEOUT_MS),
  );
  const idleShutdownMs =
    options?.idleShutdownMs === null
      ? null
      : Math.max(0, Math.trunc(options?.idleShutdownMs ?? SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS));
  const gracefulExitMs = Math.max(
    10,
    Math.trunc(options?.gracefulExitMs ?? NVIDIA_WORKER_GRACEFUL_EXIT_MS),
  );
  const spawnChild = options?.spawnChild ?? defaultSpawnNvidiaGpuChild;

  let activeChild: NvidiaGpuChildProcessLike | null = null;
  let detachListeners: (() => void) | null = null;
  let stdoutBuffer = "";
  let latestGpu: SystemGpuMetrics | null = null;
  let pendingFailure: "missing" | "error" | null = null;
  let firstSampleWaiter: PendingNvidiaFirstSample | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const settleFirstSample = (result: GpuProbeResult): boolean => {
    const pending = firstSampleWaiter;
    if (pending === null) return false;
    firstSampleWaiter = null;
    clearTimeout(pending.timer);
    pending.resolve(result);
    return true;
  };

  const terminateChildProcess = (child: NvidiaGpuChildProcessLike) => {
    if (child.killed || child.exitCode !== null) {
      return;
    }
    let exited = false;
    const onExit = () => {
      exited = true;
      clearTimeout(forceKillTimer);
    };
    child.once("exit", onExit);
    // @effect-diagnostics-next-line globalTimers:off -- Fallback SIGKILL timer guarantees a wedged nvidia-smi stream worker cannot outlive shutdown.
    const forceKillTimer = setTimeout(() => {
      child.off("exit", onExit);
      if (exited || child.killed || child.exitCode !== null) {
        return;
      }
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already-exited child errors.
      }
    }, gracefulExitMs);
    forceKillTimer.unref?.();

    try {
      child.kill();
    } catch {
      clearTimeout(forceKillTimer);
      child.off("exit", onExit);
    }
  };

  const tearDownChild = (reason: "idle" | "dispose" | "error" | "missing") => {
    const child = activeChild;
    const detach = detachListeners;
    activeChild = null;
    detachListeners = null;
    stdoutBuffer = "";
    latestGpu = null;
    clearIdleTimer();
    detach?.();

    const failureStatus: "missing" | "error" = reason === "missing" ? "missing" : "error";
    const settledWaiter = settleFirstSample({ status: failureStatus, gpu: null });
    if (reason === "idle" || reason === "dispose") {
      pendingFailure = null;
    } else if (!settledWaiter) {
      pendingFailure = failureStatus;
    }

    if (child !== null) {
      terminateChildProcess(child);
    }
  };

  const scheduleInternalIdleShutdown = () => {
    clearIdleTimer();
    if (idleShutdownMs === null || idleShutdownMs <= 0 || activeChild === null) {
      return;
    }
    // @effect-diagnostics-next-line globalTimers:off -- Idle shutdown timer stops nvidia-smi when unused so laptop dGPUs can sleep.
    idleTimer = setTimeout(() => {
      idleTimer = null;
      tearDownChild("idle");
    }, idleShutdownMs);
    idleTimer.unref?.();
  };

  const startChild = ():
    | { readonly ok: true; readonly child: NvidiaGpuChildProcessLike }
    | { readonly ok: false; readonly status: "missing" | "error" } => {
    const args = buildNvidiaSmiStreamArgs(intervalSeconds);
    let child: NvidiaGpuChildProcessLike;
    try {
      child = spawnChild(args);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as NodeJS.ErrnoException).code
          : undefined;
      return { ok: false, status: code === "ENOENT" ? "missing" : "error" };
    }

    if (!child.stdout) {
      terminateChildProcess(child);
      return { ok: false, status: "error" };
    }

    activeChild = child;
    stdoutBuffer = "";
    latestGpu = null;
    pendingFailure = null;

    const handleStdoutChunk = (chunk: string | Buffer) => {
      if (activeChild !== child) return;
      stdoutBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (stdoutBuffer.length > NVIDIA_WORKER_MAX_BUFFER_CHARS) {
        tearDownChild("error");
        return;
      }
      for (;;) {
        const newlineIndex = stdoutBuffer.indexOf("\n");
        if (newlineIndex === -1) break;
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        const parsed = parseNvidiaSmiOutput(line);
        if (parsed !== null) {
          latestGpu = parsed;
          settleFirstSample({ status: "ok", gpu: parsed });
        }
      }
    };

    const handleProcessError = (error: Error) => {
      if (activeChild !== child) return;
      const code = (error as NodeJS.ErrnoException).code;
      tearDownChild(code === "ENOENT" ? "missing" : "error");
    };

    const handleUnexpectedTermination = () => {
      if (activeChild !== child) return;
      tearDownChild("error");
    };

    child.stdout.setEncoding?.("utf8");
    child.stdout.on("data", handleStdoutChunk);
    child.stdout.on("end", handleUnexpectedTermination);
    child.stdout.on("error", handleUnexpectedTermination);
    child.once("exit", handleUnexpectedTermination);
    child.once("error", handleProcessError);

    detachListeners = () => {
      child.stdout?.off("data", handleStdoutChunk);
      child.stdout?.off("end", handleUnexpectedTermination);
      child.stdout?.off("error", handleUnexpectedTermination);
      child.off("exit", handleUnexpectedTermination);
      child.off("error", handleProcessError);
    };

    return { ok: true, child };
  };

  return {
    probe: () => {
      if (pendingFailure !== null) {
        const failure = pendingFailure;
        pendingFailure = null;
        return Promise.resolve({ status: failure, gpu: null });
      }

      if (activeChild !== null && !activeChild.killed && activeChild.exitCode === null) {
        scheduleInternalIdleShutdown();
        if (latestGpu !== null) {
          return Promise.resolve({ status: "ok", gpu: latestGpu });
        }
        if (firstSampleWaiter !== null) {
          return firstSampleWaiter.promise;
        }
      } else if (activeChild !== null) {
        tearDownChild("error");
        pendingFailure = null;
      }

      const started = startChild();
      if (!started.ok) {
        return Promise.resolve({ status: started.status, gpu: null });
      }
      if (latestGpu !== null) {
        scheduleInternalIdleShutdown();
        return Promise.resolve({ status: "ok", gpu: latestGpu });
      }
      if (activeChild === null) {
        const failure = pendingFailure ?? "error";
        pendingFailure = null;
        return Promise.resolve({ status: failure, gpu: null });
      }
      scheduleInternalIdleShutdown();

      let resolveWaiter!: (result: GpuProbeResult) => void;
      const promise = new Promise<GpuProbeResult>((resolve) => {
        resolveWaiter = resolve;
      });
      // @effect-diagnostics-next-line globalTimers:off -- Bounded startup timeout tears down a hung nvidia-smi worker so sampling degrades cleanly.
      const timer = setTimeout(() => {
        if (firstSampleWaiter?.promise !== promise) return;
        tearDownChild("error");
      }, firstSampleTimeoutMs);
      timer.unref?.();

      firstSampleWaiter = { promise, timer, resolve: resolveWaiter };
      return promise;
    },
    stopForIdle: () => {
      tearDownChild("idle");
    },
    dispose: () => {
      tearDownChild("dispose");
    },
    isRunning: () => activeChild !== null && !activeChild.killed && activeChild.exitCode === null,
    getLatestCached: () => latestGpu,
  };
}
