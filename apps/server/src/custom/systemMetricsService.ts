// @effect-diagnostics nodeBuiltinImport:off -- Host CPU, memory, statfs disk inspection, and bounded OS metric probes require Node built-in modules.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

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

export const SYSTEM_METRICS_SAMPLE_INTERVAL_MS = 2_000;
export const SYSTEM_METRICS_POLL_LEASE_MS = 12_000;
export const SYSTEM_METRICS_HISTORY_LIMIT = 30;
const SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS = 1_500;
export const SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS = 25_000;
const SYSTEM_METRICS_DISK_CACHE_TTL_MS = 10_000;
const SYSTEM_METRICS_TOP_PROCESS_LIMIT = 8;

const DEFAULT_GPU_TIMEOUT_MS = 2_500;
const DEFAULT_OS_PROBE_TIMEOUT_MS = 4_500;
const OSH_REDISCOVERY_MS = 5 * 60_000;
const OSH_MAX_SAMPLE_AGE_MS = 30_000;
const WINDOWS_TEMP_REDISCOVER_INTERVAL_MS = 60_000;
const WINDOWS_WORKER_GRACEFUL_EXIT_MS = 500;
const WINDOWS_WORKER_MAX_BUFFER_CHARS = 2 * 1024 * 1024;
const NVIDIA_WORKER_GRACEFUL_EXIT_MS = 500;
const NVIDIA_WORKER_MAX_BUFFER_CHARS = 256 * 1024;
export const WINDOWS_PROBE_LINE_PREFIX = "__GLIMMER_METRICS__:";
const DEFAULT_GPU_MISSING_COOLDOWN_MS = 5 * 60_000;
const DEFAULT_GPU_ERROR_BASE_COOLDOWN_MS = 30_000;
const MAX_GPU_ERROR_COOLDOWN_MS = 5 * 60_000;
const IDLE_RESET_THRESHOLD_MS = 15_000;
const HISTORY_STALE_WINDOW_MS = 90_000;
const WINDOWS_FALLBACK_DRIVES = [
  "C:",
  "D:",
  "E:",
  "F:",
  "G:",
  "H:",
  "I:",
  "J:",
  "K:",
  "L:",
  "M:",
  "N:",
  "O:",
  "P:",
  "Q:",
  "R:",
  "S:",
  "T:",
  "U:",
  "V:",
  "W:",
  "X:",
  "Y:",
  "Z:",
] as const;

const GLIMMER_PROCESS_NAME_PATTERN = /^(?:glimmer|t3|t3[-_\s]?code|stardust|electron)(?:\.exe)?$/iu;

export interface CpuTimesSample {
  readonly user: number;
  readonly nice: number;
  readonly sys: number;
  readonly idle: number;
  readonly irq: number;
}

export type SystemCpuTemperatureSource = "cpu_sensor" | "thermal_zone";

export interface LinuxTemperatureReading {
  readonly raw: string;
  readonly source?: SystemCpuTemperatureSource | undefined;
}

export interface ParsedCpuTemperature {
  readonly temperatureC: number;
  readonly source: SystemCpuTemperatureSource;
}

export interface SystemCpuMetrics {
  readonly model: string;
  readonly logicalCores: number;
  readonly physicalCores: number | null;
  readonly usagePercent: number;
  readonly temperatureC: number | null;
  readonly temperatureSource: SystemCpuTemperatureSource | null;
}

export interface SystemMemoryMetrics {
  readonly totalBytes: number;
  readonly usedBytes: number;
  readonly freeBytes: number;
  readonly usagePercent: number;
  readonly glimmerBytes: number;
  readonly glimmerProcessCount: number;
}

export interface SystemGpuMetrics {
  readonly name: string;
  readonly utilizationPercent: number;
  readonly memoryUsedBytes: number;
  readonly memoryTotalBytes: number;
  readonly memoryUsagePercent: number;
  readonly temperatureC: number | null;
}

export interface SystemDiskMetrics {
  readonly mount: string;
  readonly label: string;
  readonly totalBytes: number;
  readonly usedBytes: number;
  readonly freeBytes: number;
  readonly usagePercent: number;
}

export interface SystemNetworkMetrics {
  readonly rxBytesPerSec: number;
  readonly txBytesPerSec: number;
  readonly totalRxBytes: number;
  readonly totalTxBytes: number;
}

export interface SystemProcessMetrics {
  readonly pid: number;
  readonly name: string;
  readonly cpuPercent: number;
  readonly memoryBytes: number;
  readonly isGlimmer: boolean;
}

export interface SystemMetricsSnapshot {
  readonly sampledAt: string;
  readonly hostname: string;
  readonly platform: string;
  readonly uptimeSec: number;
  readonly cpu: SystemCpuMetrics;
  readonly memory: SystemMemoryMetrics;
  readonly gpu: SystemGpuMetrics | null;
  readonly disks: ReadonlyArray<SystemDiskMetrics>;
  readonly network: SystemNetworkMetrics;
  readonly topProcesses: ReadonlyArray<SystemProcessMetrics>;
}

export interface SystemMetricsHistoryPoint {
  readonly ts: number;
  readonly cpuPercent: number;
  readonly memoryPercent: number;
  readonly gpuPercent: number | null;
  readonly rxBytesPerSec: number;
  readonly txBytesPerSec: number;
  readonly cpuTempC: number | null;
  readonly gpuTempC: number | null;
}

export interface SystemMetricsPayload {
  readonly snapshot: SystemMetricsSnapshot;
  readonly history: ReadonlyArray<SystemMetricsHistoryPoint>;
}

export interface SystemMetricsRuntimeState {
  readonly samplingActive: boolean;
  readonly subscriberCount: number;
  readonly pollLeaseActive: boolean;
  readonly pollLeaseExpiresAtMs: number | null;
  readonly sampleCount: number;
  readonly historyLength: number;
  readonly gpuAvailable: boolean | null;
}

export interface OsProcessSampleRaw {
  readonly pid: number;
  readonly name: string;
  readonly memoryBytes: number;
  readonly cpuSeconds?: number | undefined;
  readonly cpuPercent?: number | undefined;
  readonly isGlimmer: boolean;
}

export interface OsProbeSampleResult {
  readonly totalRxBytes: number;
  readonly totalTxBytes: number;
  readonly glimmerBytes: number;
  readonly glimmerProcessCount: number;
  readonly processes: ReadonlyArray<OsProcessSampleRaw>;
  readonly physicalCores?: number | null | undefined;
  readonly driveLabels?: Readonly<Record<string, string>> | undefined;
  readonly cpuTemperatureC?: number | null | undefined;
  readonly cpuTemperatureSource?: SystemCpuTemperatureSource | null | undefined;
}

export interface GpuProbeResult {
  readonly status: "ok" | "missing" | "error";
  readonly gpu: SystemGpuMetrics | null;
}

export interface HostBasicInfoSample {
  readonly hostname: string;
  readonly platform: string;
  readonly uptimeSec: number;
  readonly cpuModel: string;
  readonly cpuTimes: ReadonlyArray<CpuTimesSample>;
  readonly totalMemBytes: number;
  readonly freeMemBytes: number;
  readonly selfRssBytes: number;
  readonly serverPid: number;
  readonly serverPpid: number;
}

export interface WindowsProbeChildProcessLike {
  readonly stdin: {
    readonly destroyed?: boolean | undefined;
    write(chunk: string): boolean;
    end(): unknown;
  } | null;
  readonly stdout: {
    setEncoding?(encoding: BufferEncoding): unknown;
    on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
    on(event: "end", listener: () => void): unknown;
    on(event: "error", listener: (error: Error) => void): unknown;
    off(event: "data", listener: (chunk: string | Buffer) => void): unknown;
    off(event: "end", listener: () => void): unknown;
    off(event: "error", listener: (error: Error) => void): unknown;
  } | null;
  readonly killed: boolean;
  readonly exitCode: number | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  once(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  off(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  off(event: "error", listener: (error: Error) => void): unknown;
}

export interface NvidiaGpuChildProcessLike {
  readonly stdout: {
    setEncoding?(encoding: BufferEncoding): unknown;
    on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
    on(event: "end", listener: () => void): unknown;
    on(event: "error", listener: (error: Error) => void): unknown;
    off(event: "data", listener: (chunk: string | Buffer) => void): unknown;
    off(event: "end", listener: () => void): unknown;
    off(event: "error", listener: (error: Error) => void): unknown;
  } | null;
  readonly killed: boolean;
  readonly exitCode: number | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  once(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  off(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  off(event: "error", listener: (error: Error) => void): unknown;
}

export interface StatfsLikeResult {
  readonly bsize: number | bigint;
  readonly blocks: number | bigint;
  readonly bavail: number | bigint;
}

export type StatfsFn = (mountPath: string) => Promise<StatfsLikeResult>;

export interface SystemMetricsRuntimeOptions {
  readonly sampleIntervalMs?: number | undefined;
  readonly pollLeaseMs?: number | undefined;
  readonly historyLimit?: number | undefined;
  readonly diskCacheTtlMs?: number | undefined;
  readonly diskStatTimeoutMs?: number | undefined;
  readonly gpuTimeoutMs?: number | undefined;
  readonly gpuIdleShutdownMs?: number | undefined;
  readonly osProbeTimeoutMs?: number | undefined;
  readonly gpuMissingCooldownMs?: number | undefined;
  readonly gpuErrorBaseCooldownMs?: number | undefined;
  readonly readHostBasicInfo?: (() => HostBasicInfoSample) | undefined;
  readonly probeOsMetrics?:
    | ((input: { readonly includeMetadata: boolean }) => Promise<OsProbeSampleResult | null>)
    | undefined;
  readonly spawnWindowsProbeChild?:
    | ((encodedScript: string) => WindowsProbeChildProcessLike)
    | undefined;
  readonly spawnNvidiaGpuChild?:
    | ((args: readonly string[]) => NvidiaGpuChildProcessLike)
    | undefined;
  readonly probeGpuMetrics?: (() => Promise<GpuProbeResult>) | undefined;
  readonly readDisks?:
    | ((
        driveLabels: Readonly<Record<string, string>>,
      ) => ReadonlyArray<SystemDiskMetrics> | Promise<ReadonlyArray<SystemDiskMetrics>>)
    | undefined;
}

interface ExecResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly missing: boolean;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * 10) / 10;
}

function nonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

export function isGlimmerProcess(
  name: string,
  pid: number,
  serverPid: number,
  serverPpid: number,
): boolean {
  if (pid === serverPid || (serverPpid > 1 && pid === serverPpid)) {
    return true;
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) return false;
  return GLIMMER_PROCESS_NAME_PATTERN.test(trimmed);
}

export function computeCpuUsagePercent(
  previous: ReadonlyArray<CpuTimesSample> | null,
  current: ReadonlyArray<CpuTimesSample>,
): number {
  if (!previous || previous.length === 0 || current.length === 0) {
    return 0;
  }
  const coreCount = Math.min(previous.length, current.length);
  let totalDelta = 0;
  let idleDelta = 0;
  for (let index = 0; index < coreCount; index += 1) {
    const prev = previous[index]!;
    const curr = current[index]!;
    const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
    const currTotal = curr.user + curr.nice + curr.sys + curr.idle + curr.irq;
    const dTotal = currTotal - prevTotal;
    const dIdle = curr.idle - prev.idle;
    if (dTotal > 0) {
      totalDelta += dTotal;
      idleDelta += Math.max(0, Math.min(dTotal, dIdle));
    }
  }
  if (totalDelta <= 0) {
    return 0;
  }
  return clampPercent(((totalDelta - idleDelta) / totalDelta) * 100);
}

export function computeNetworkSpeed(
  previous: {
    readonly totalRxBytes: number;
    readonly totalTxBytes: number;
    readonly tsMs: number;
  } | null,
  current: { readonly totalRxBytes: number; readonly totalTxBytes: number; readonly tsMs: number },
): SystemNetworkMetrics {
  const totalRxBytes = nonNegativeInt(current.totalRxBytes);
  const totalTxBytes = nonNegativeInt(current.totalTxBytes);
  if (!previous) {
    return { rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes, totalTxBytes };
  }
  const elapsedMs = current.tsMs - previous.tsMs;
  if (elapsedMs <= 0 || elapsedMs > IDLE_RESET_THRESHOLD_MS) {
    return { rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes, totalTxBytes };
  }
  const deltaRx = Math.max(0, totalRxBytes - previous.totalRxBytes);
  const deltaTx = Math.max(0, totalTxBytes - previous.totalTxBytes);
  return {
    rxBytesPerSec: Math.round((deltaRx * 1000) / elapsedMs),
    txBytesPerSec: Math.round((deltaTx * 1000) / elapsedMs),
    totalRxBytes,
    totalTxBytes,
  };
}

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

export function parseLinuxProcNetDev(raw: string): {
  readonly totalRxBytes: number;
  readonly totalTxBytes: number;
} {
  let totalRxBytes = 0;
  let totalTxBytes = 0;
  const lines = raw.split(/\r?\n/u);
  for (const line of lines) {
    const colonIndex = line.indexOf(":");
    if (colonIndex === -1) continue;
    const iface = line.slice(0, colonIndex).trim();
    if (iface.length === 0 || iface === "lo") continue;
    const fields = line
      .slice(colonIndex + 1)
      .trim()
      .split(/\s+/u);
    if (fields.length < 10) continue;
    const rx = Number.parseFloat(fields[0] ?? "");
    const tx = Number.parseFloat(fields[8] ?? "");
    if (Number.isFinite(rx) && rx > 0) totalRxBytes += rx;
    if (Number.isFinite(tx) && tx > 0) totalTxBytes += tx;
  }
  return {
    totalRxBytes: nonNegativeInt(totalRxBytes),
    totalTxBytes: nonNegativeInt(totalTxBytes),
  };
}

const LINUX_CPU_HWMON_CHIP_PATTERN = /(?:coretemp|k10temp|zenpower|cpu[_-]?thermal|x86_pkg_temp)/iu;
const LINUX_THERMAL_HWMON_CHIP_PATTERN = /acpitz/iu;

export function classifyLinuxHwmonChip(chipName: string): SystemCpuTemperatureSource | null {
  const trimmed = chipName.trim();
  if (trimmed.length === 0) return null;
  if (LINUX_CPU_HWMON_CHIP_PATTERN.test(trimmed)) return "cpu_sensor";
  if (LINUX_THERMAL_HWMON_CHIP_PATTERN.test(trimmed)) return "thermal_zone";
  return null;
}

export function parseLinuxTemperatureReadings(
  readings: ReadonlyArray<LinuxTemperatureReading>,
): ParsedCpuTemperature | null {
  let maxCpuSensor: number | null = null;
  let maxThermalZone: number | null = null;

  for (const reading of readings) {
    const parsed = Number.parseFloat(reading.raw.trim()) / 1000;
    if (!Number.isFinite(parsed) || parsed < 10 || parsed > 125) continue;
    const source = reading.source ?? "thermal_zone";
    if (source === "cpu_sensor") {
      if (maxCpuSensor === null || parsed > maxCpuSensor) {
        maxCpuSensor = parsed;
      }
    } else if (maxThermalZone === null || parsed > maxThermalZone) {
      maxThermalZone = parsed;
    }
  }

  if (maxCpuSensor !== null) {
    return {
      temperatureC: Math.round(maxCpuSensor * 10) / 10,
      source: "cpu_sensor",
    };
  }
  if (maxThermalZone !== null) {
    return {
      temperatureC: Math.round(maxThermalZone * 10) / 10,
      source: "thermal_zone",
    };
  }
  return null;
}

export function parsePosixPsOutput(
  raw: string,
  serverPid: number,
  serverPpid: number,
): {
  readonly glimmerBytes: number;
  readonly glimmerProcessCount: number;
  readonly processes: ReadonlyArray<OsProcessSampleRaw>;
} {
  let glimmerBytes = 0;
  let glimmerProcessCount = 0;
  const parsed: OsProcessSampleRaw[] = [];
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const match = /^(\d+)\s+([0-9.,]+)\s+(\d+)\s+(.+)$/u.exec(trimmed);
    if (!match) continue;
    const pid = Number.parseInt(match[1]!, 10);
    const cpuPercent = clampPercent(Number.parseFloat(match[2]!.replace(",", ".")));
    const rssKiB = Number.parseInt(match[3]!, 10);
    const name = match[4]!.trim();
    if (!Number.isFinite(pid) || !Number.isFinite(rssKiB) || name.length === 0) continue;
    const memoryBytes = nonNegativeInt(rssKiB * 1024);
    const isGlimmer = isGlimmerProcess(name, pid, serverPid, serverPpid);
    if (isGlimmer) {
      glimmerBytes += memoryBytes;
      glimmerProcessCount += 1;
    }
    parsed.push({
      pid,
      name,
      memoryBytes,
      cpuPercent,
      isGlimmer,
    });
  }
  parsed.sort(
    (left, right) => right.memoryBytes - left.memoryBytes || right.cpuPercent! - left.cpuPercent!,
  );
  return {
    glimmerBytes,
    glimmerProcessCount,
    processes: parsed.slice(0, 16),
  };
}

export function parseWindowsProbeOutput(
  stdout: string,
  serverPid: number,
  serverPpid: number,
): OsProbeSampleResult | null {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return null;
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(jsonStart));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const root = parsed as Record<string, unknown>;
  const totalRxBytes = nonNegativeInt(typeof root.rx === "number" ? root.rx : 0);
  const totalTxBytes = nonNegativeInt(typeof root.tx === "number" ? root.tx : 0);
  const glimmerBytes = nonNegativeInt(typeof root.gMem === "number" ? root.gMem : 0);
  const glimmerProcessCount = nonNegativeInt(typeof root.gCnt === "number" ? root.gCnt : 0);
  // Windows ACPI/Perf thermal zones frequently report hardcoded BIOS dummy constants (e.g. 301K = 27.85°C);
  // only accept genuine hardware CPU sensors on Windows.
  const hasRealCpuSensor = root.cTempSrc === "cpu_sensor";
  const cpuTemperatureC =
    hasRealCpuSensor &&
    typeof root.cTemp === "number" &&
    Number.isFinite(root.cTemp) &&
    root.cTemp >= 15 &&
    root.cTemp <= 125
      ? Math.round(root.cTemp * 10) / 10
      : null;
  const cpuTemperatureSource: SystemCpuTemperatureSource | null =
    cpuTemperatureC !== null ? "cpu_sensor" : null;

  const rawProcs = Array.isArray(root.procs)
    ? root.procs
    : root.procs && typeof root.procs === "object"
      ? [root.procs]
      : [];
  const processes: OsProcessSampleRaw[] = [];
  for (const item of rawProcs) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const pid = typeof entry.p === "number" && Number.isFinite(entry.p) ? Math.trunc(entry.p) : -1;
    const name = typeof entry.n === "string" ? entry.n.trim() : "";
    const memoryBytes = nonNegativeInt(typeof entry.m === "number" ? entry.m : 0);
    const cpuSeconds =
      typeof entry.c === "number" && Number.isFinite(entry.c) && entry.c >= 0 ? entry.c : 0;
    if (pid < 0 || name.length === 0) continue;
    const isGlimmer = entry.g === true || isGlimmerProcess(name, pid, serverPid, serverPpid);
    processes.push({
      pid,
      name,
      memoryBytes,
      cpuSeconds,
      isGlimmer,
    });
  }

  let physicalCores: number | null | undefined;
  if (typeof root.pCores === "number" && Number.isFinite(root.pCores) && root.pCores > 0) {
    physicalCores = Math.trunc(root.pCores);
  }

  let driveLabels: Record<string, string> | undefined;
  if (Array.isArray(root.drives) || (root.drives && typeof root.drives === "object")) {
    const rawDrives = Array.isArray(root.drives) ? root.drives : [root.drives];
    driveLabels = {};
    for (const entry of rawDrives) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const mount =
        typeof record.d === "string"
          ? record.d
              .trim()
              .replace(/[\\/]+$/u, "")
              .toUpperCase()
          : "";
      const label = typeof record.l === "string" ? record.l.trim() : "";
      if (mount.length >= 2) {
        driveLabels[mount] = label;
      }
    }
  }

  return {
    totalRxBytes,
    totalTxBytes,
    glimmerBytes,
    glimmerProcessCount,
    processes,
    ...(physicalCores !== undefined ? { physicalCores } : {}),
    ...(driveLabels !== undefined ? { driveLabels } : {}),
    cpuTemperatureC,
    cpuTemperatureSource,
  };
}

function execFileBounded(
  command: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const child = NodeChildProcess.execFile(
      command,
      [...args],
      {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          finish({
            ok: false,
            stdout: typeof stdout === "string" ? stdout : "",
            missing: code === "ENOENT",
          });
          return;
        }
        finish({
          ok: true,
          stdout: typeof stdout === "string" ? stdout : "",
          missing: false,
        });
      },
    );

    child.once("error", (error: NodeJS.ErrnoException) => {
      finish({ ok: false, stdout: "", missing: error.code === "ENOENT" });
    });
  });
}

export function parseWindowsWorkerOutputLine(
  line: string,
  serverPid: number,
  serverPpid: number,
): { readonly seq: number; readonly result: OsProbeSampleResult | null } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(WINDOWS_PROBE_LINE_PREFIX)) {
    return null;
  }
  const rest = trimmed.slice(WINDOWS_PROBE_LINE_PREFIX.length);
  const sepIndex = rest.indexOf(":");
  if (sepIndex <= 0) {
    return null;
  }
  const seqText = rest.slice(0, sepIndex);
  if (!/^\d+$/u.test(seqText)) {
    return null;
  }
  const seq = Number.parseInt(seqText, 10);
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    return null;
  }
  const payload = rest.slice(sepIndex + 1).trim();
  if (payload.length === 0 || payload === "null") {
    return { seq, result: null };
  }
  return {
    seq,
    result: parseWindowsProbeOutput(payload, serverPid, serverPpid),
  };
}

export function buildWindowsPersistentProbeScript(input: {
  readonly serverPid: number;
  readonly serverPpid: number;
  readonly tempRediscoverIntervalMs?: number | undefined;
}): string {
  const rediscoverMs = Math.max(
    5_000,
    Math.trunc(input.tempRediscoverIntervalMs ?? WINDOWS_TEMP_REDISCOVER_INTERVAL_MS),
  );
  const safeServerPid = Math.trunc(input.serverPid);
  const safeServerPpid = Math.trunc(input.serverPpid);

  return `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$serverPid = ${safeServerPid}
$serverPpid = ${safeServerPpid}
$tempClock = [System.Diagnostics.Stopwatch]::StartNew()
$tempSource = $null
$lastTempDiscoveryMs = -${rediscoverMs}L
$tempRediscoverMs = ${rediscoverMs}L
$sensorPriority = @('CPU Package', 'Core Max', 'Core Average', 'Tctl', 'Tdie', 'CPU')

function Read-HwMonitorTemp([string]$ns) {
  $searcher = $null
  $results = $null
  try {
    $searcher = New-Object System.Management.ManagementObjectSearcher($ns, "SELECT Name, Identifier, Value FROM Sensor WHERE SensorType = 'Temperature'")
    $results = $searcher.Get()
    $valid = New-Object System.Collections.Generic.List[object]
    foreach ($obj in $results) {
      try {
        $val = $obj['Value']
        if ($null -ne $val) {
          $v = [double]$val
          if ($v -ge 15 -and $v -le 125) {
            $valid.Add([pscustomobject]@{ Name=[string]$obj['Name']; Id=[string]$obj['Identifier']; Val=$v })
          }
        }
      } finally {
        try { $obj.Dispose() } catch {}
      }
    }
    if ($valid.Count -gt 0) {
      foreach ($pat in $sensorPriority) {
        $hit = $valid | Where-Object { $_.Name -match [regex]::Escape($pat) } | Select-Object -First 1
        if ($hit) { return [math]::Round($hit.Val, 1) }
      }
      $cpuVals = @($valid | Where-Object { $_.Id -match 'cpu' } | ForEach-Object { $_.Val })
      if ($cpuVals.Count -gt 0) {
        return [math]::Round(($cpuVals | Measure-Object -Maximum).Maximum, 1)
      }
    }
  } catch {} finally {
    if ($null -ne $results) { try { $results.Dispose() } catch {} }
    if ($null -ne $searcher) { try { $searcher.Dispose() } catch {} }
  }
  return $null
}

function Read-CachedCpuTemp {
  if ($script:tempSource -eq 'lhm') {
    $v = Read-HwMonitorTemp 'root\\LibreHardwareMonitor'
    if ($null -ne $v) { return @($v, 'cpu_sensor') }
    $script:tempSource = $null
  } elseif ($script:tempSource -eq 'ohm') {
    $v = Read-HwMonitorTemp 'root\\OpenHardwareMonitor'
    if ($null -ne $v) { return @($v, 'cpu_sensor') }
    $script:tempSource = $null
  } elseif ($script:tempSource -eq 'none') {
    $elapsed = $script:tempClock.ElapsedMilliseconds
    if (($elapsed - $script:lastTempDiscoveryMs) -lt $script:tempRediscoverMs) {
      return @($null, $null)
    }
  }

  $script:lastTempDiscoveryMs = $script:tempClock.ElapsedMilliseconds
  $v = Read-HwMonitorTemp 'root\\LibreHardwareMonitor'
  if ($null -ne $v) { $script:tempSource = 'lhm'; return @($v, 'cpu_sensor') }
  $v = Read-HwMonitorTemp 'root\\OpenHardwareMonitor'
  if ($null -ne $v) { $script:tempSource = 'ohm'; return @($v, 'cpu_sensor') }
  $script:tempSource = 'none'
  return @($null, $null)
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if ($trimmed.Length -eq 0) { continue }
  if ($trimmed -eq 'EXIT') { break }
  $parts = $trimmed -split '\\s+'
  if ($parts.Length -lt 2 -or $parts[0] -ne 'SAMPLE') { continue }
  $seq = $parts[1]
  $incMeta = ($parts.Length -ge 3 -and $parts[2] -eq '1')
  try {
    $rx = 0L; $tx = 0L
    foreach ($ni in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      try {
        if ($ni.OperationalStatus -eq 'Up' -and $ni.NetworkInterfaceType -ne 'Loopback' -and $ni.NetworkInterfaceType -ne 'Tunnel') {
          $st = $ni.GetIPStatistics()
          $rx += [int64]$st.BytesReceived
          $tx += [int64]$st.BytesSent
        }
      } catch {}
    }
    $gMem = 0L; $gCnt = 0
    $rows = New-Object System.Collections.Generic.List[object]
    $allProcs = [System.Diagnostics.Process]::GetProcesses()
    $top = @()
    try {
      foreach ($p in $allProcs) {
        try {
          $ws = [int64]$p.WorkingSet64
          $name = [string]$p.ProcessName
          $id = [int]$p.Id
          $isG = ($id -eq $serverPid) -or ($serverPpid -gt 1 -and $id -eq $serverPpid) -or ($name -match '^(Glimmer|t3|T3[-_\\s]?Code|Stardust|electron)$')
          if ($isG) { $gMem += $ws; $gCnt++ }
          $rows.Add([pscustomobject]@{ p=$id; n=$name; m=$ws; g=$isG; ref=$p })
        } catch {}
      }
      $top = @($rows | Sort-Object m -Descending | Select-Object -First 16 | ForEach-Object {
        $cpu = 0.0
        try { $cpu = [double]$_.ref.TotalProcessorTime.TotalSeconds } catch {}
        [pscustomobject]@{ p=$_.p; n=$_.n; m=$_.m; c=[math]::Round($cpu,3); g=$_.g }
      })
    } finally {
      foreach ($p in $allProcs) {
        try { $p.Dispose() } catch {}
      }
      $rows = $null
      $allProcs = $null
    }
    $tempPair = Read-CachedCpuTemp
    $result = [ordered]@{ rx=$rx; tx=$tx; gMem=$gMem; gCnt=$gCnt; procs=$top; cTemp=$tempPair[0]; cTempSrc=$tempPair[1] }
    if ($incMeta) {
      $pCores = $null
      $cpuSearcher = $null
      $cpuResults = $null
      try {
        $cpuSearcher = New-Object System.Management.ManagementObjectSearcher('root\\cimv2', 'SELECT NumberOfCores FROM Win32_Processor')
        $cpuResults = $cpuSearcher.Get()
        $coreSum = 0
        foreach ($cpuObj in $cpuResults) {
          try {
            $n = $cpuObj['NumberOfCores']
            if ($null -ne $n) { $coreSum += [int]$n }
          } finally {
            try { $cpuObj.Dispose() } catch {}
          }
        }
        if ($coreSum -gt 0) { $pCores = $coreSum }
      } catch {} finally {
        if ($null -ne $cpuResults) { try { $cpuResults.Dispose() } catch {} }
        if ($null -ne $cpuSearcher) { try { $cpuSearcher.Dispose() } catch {} }
      }
      $drives = New-Object System.Collections.Generic.List[object]
      foreach ($dr in [System.IO.DriveInfo]::GetDrives()) {
        try {
          if ($dr.IsReady -and ($dr.DriveType -eq 'Fixed' -or $dr.DriveType -eq 'Removable')) {
            $drives.Add([pscustomobject]@{ d=$dr.Name.TrimEnd('\\'); l=[string]$dr.VolumeLabel })
          }
        } catch {}
      }
      $result['pCores'] = $pCores
      $result['drives'] = $drives
    }
    $json = $result | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine("${WINDOWS_PROBE_LINE_PREFIX}\${seq}:\${json}")
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine("${WINDOWS_PROBE_LINE_PREFIX}\${seq}:null")
    [Console]::Out.Flush()
  }
}
`.trim();
}

function defaultSpawnWindowsProbeChild(encodedScript: string): WindowsProbeChildProcessLike {
  return NodeChildProcess.spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-InputFormat",
      "None",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      encodedScript,
    ],
    {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    },
  );
}

interface PendingWindowsProbeRequest {
  readonly seq: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (result: OsProbeSampleResult | null) => void;
}

interface WindowsProbeWorker {
  readonly probe: (input: {
    readonly serverPid: number;
    readonly serverPpid: number;
    readonly includeMetadata: boolean;
  }) => Promise<OsProbeSampleResult | null>;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

export function createWindowsProbeWorker(options: {
  readonly timeoutMs: number;
  readonly startupTimeoutMs?: number | undefined;
  readonly gracefulExitMs?: number | undefined;
  readonly spawnChild?: ((encodedScript: string) => WindowsProbeChildProcessLike) | undefined;
}): WindowsProbeWorker {
  const timeoutMs = Math.max(50, Math.trunc(options.timeoutMs));
  const gracefulExitMs = Math.max(
    10,
    Math.trunc(options.gracefulExitMs ?? WINDOWS_WORKER_GRACEFUL_EXIT_MS),
  );
  const spawnChild = options.spawnChild ?? defaultSpawnWindowsProbeChild;

  let activeChild: WindowsProbeChildProcessLike | null = null;
  let activeServerPid = 0;
  let activeServerPpid = 0;
  let stdoutBuffer = "";
  let nextSeq = 0;
  let inFlight: PendingWindowsProbeRequest | null = null;
  let detachListeners: (() => void) | null = null;

  const settleInFlight = (result: OsProbeSampleResult | null) => {
    const pending = inFlight;
    if (pending === null) return;
    inFlight = null;
    clearTimeout(pending.timer);
    pending.resolve(result);
  };

  const tearDownChild = (mode: "graceful" | "force") => {
    const child = activeChild;
    const detach = detachListeners;
    activeChild = null;
    detachListeners = null;
    stdoutBuffer = "";
    detach?.();
    settleInFlight(null);

    if (child === null || child.killed || child.exitCode !== null) {
      return;
    }

    if (mode === "force") {
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
      return;
    }

    let exited = false;
    const onExit = () => {
      exited = true;
      clearTimeout(killTimer);
    };
    child.once("exit", onExit);
    // @effect-diagnostics-next-line globalTimers:off -- Bounded fallback kill timer guarantees no orphan PowerShell worker survives graceful EXIT timeout.
    const killTimer = setTimeout(() => {
      child.off("exit", onExit);
      if (exited || child.killed || child.exitCode !== null) {
        return;
      }
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }, gracefulExitMs);
    killTimer.unref?.();

    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write("EXIT\n");
        child.stdin.end();
      } else {
        child.kill();
      }
    } catch {
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }
  };

  const ensureChildStarted = (
    serverPid: number,
    serverPpid: number,
  ): WindowsProbeChildProcessLike | null => {
    if (
      activeChild !== null &&
      !activeChild.killed &&
      activeChild.exitCode === null &&
      activeServerPid === serverPid &&
      activeServerPpid === serverPpid
    ) {
      return activeChild;
    }

    if (activeChild !== null) {
      tearDownChild("graceful");
    }

    const script = buildWindowsPersistentProbeScript({ serverPid, serverPpid });
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    let child: WindowsProbeChildProcessLike;
    try {
      child = spawnChild(encoded);
    } catch {
      return null;
    }

    if (!child.stdin || !child.stdout) {
      try {
        child.kill();
      } catch {
        // Ignore cleanup errors.
      }
      return null;
    }

    activeChild = child;
    activeServerPid = serverPid;
    activeServerPpid = serverPpid;
    stdoutBuffer = "";

    const handleStdoutChunk = (chunk: string | Buffer) => {
      if (activeChild !== child) return;
      stdoutBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (stdoutBuffer.length > WINDOWS_WORKER_MAX_BUFFER_CHARS) {
        tearDownChild("force");
        return;
      }
      for (;;) {
        const newlineIndex = stdoutBuffer.indexOf("\n");
        if (newlineIndex === -1) break;
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        const parsed = parseWindowsWorkerOutputLine(line, activeServerPid, activeServerPpid);
        if (parsed !== null && inFlight !== null && parsed.seq === inFlight.seq) {
          settleInFlight(parsed.result);
        }
      }
    };

    const handleTermination = () => {
      if (activeChild !== child) return;
      tearDownChild("force");
    };

    child.stdout.setEncoding?.("utf8");
    child.stdout.on("data", handleStdoutChunk);
    child.stdout.on("end", handleTermination);
    child.stdout.on("error", handleTermination);
    child.once("exit", handleTermination);
    child.once("error", handleTermination);

    detachListeners = () => {
      child.stdout?.off("data", handleStdoutChunk);
      child.stdout?.off("end", handleTermination);
      child.stdout?.off("error", handleTermination);
      child.off("exit", handleTermination);
      child.off("error", handleTermination);
    };

    return child;
  };

  return {
    probe: ({ serverPid, serverPpid, includeMetadata }) => {
      if (inFlight !== null) {
        return Promise.resolve(null);
      }
      const previousChild = activeChild;
      const child = ensureChildStarted(serverPid, serverPpid);
      if (child === null || child.stdin === null) {
        return Promise.resolve(null);
      }

      nextSeq += 1;
      const seq = nextSeq;
      const commandLine = `SAMPLE ${seq} ${includeMetadata ? 1 : 0}\n`;
      const sampleTimeoutMs =
        child === previousChild ? timeoutMs : (options.startupTimeoutMs ?? timeoutMs);

      return new Promise<OsProbeSampleResult | null>((resolve) => {
        // @effect-diagnostics-next-line globalTimers:off -- Per-sample timeout resets a hung PowerShell worker so sampling degrades cleanly and self-heals on the next tick.
        const timer = setTimeout(() => {
          if (inFlight?.seq !== seq) return;
          tearDownChild("force");
        }, sampleTimeoutMs);
        timer.unref?.();

        inFlight = { seq, timer, resolve };
        try {
          child.stdin!.write(commandLine);
        } catch {
          tearDownChild("force");
        }
      });
    },
    dispose: () => {
      tearDownChild("graceful");
    },
    isRunning: () => activeChild !== null && !activeChild.killed && activeChild.exitCode === null,
  };
}

async function discoverOshTaskDirectories(timeoutMs: number): Promise<string[]> {
  const task = await execFileBounded(
    "schtasks.exe",
    ["/Query", "/TN", "OmenSuperHub_Logon", "/XML"],
    timeoutMs,
  );
  const readPath = (tag: string) =>
    new RegExp(`<${tag}>([^<]+)</${tag}>`, "iu")
      .exec(task.stdout)?.[1]
      ?.trim()
      .replace(/&quot;/gu, '"')
      .replace(/&amp;/gu, "&")
      .replace(/^"|"$/gu, "")
      .replace(/%([^%]+)%/gu, (name, key: string) => process.env[key] ?? name);
  const command = readPath("Command");
  return [readPath("WorkingDirectory"), command && NodePath.win32.dirname(command)].filter(
    (dir): dir is string => dir !== undefined && NodePath.win32.isAbsolute(dir),
  );
}

export function makeOshTemperatureReader({
  overrideDir = process.env.GLIMMER_OSH_DIR?.trim(),
  defaultDir = "D:\\Tools\\OmenSuperHub",
  discoverTaskDirectories = () => discoverOshTaskDirectories(DEFAULT_OS_PROBE_TIMEOUT_MS),
}: {
  overrideDir?: string | undefined;
  defaultDir?: string;
  discoverTaskDirectories?: () => Promise<string[]>;
} = {}) {
  let cachedPaths: string[] = [];
  let nextDiscoveryMs = -Infinity;
  const readSample = async (path: string, nowMs: number) => {
    try {
      const stat = await NodeFSP.stat(path);
      const ageMs = nowMs - stat.mtimeMs;
      if (!stat.isFile() || stat.size > 64 || ageMs < -2_000 || ageMs > OSH_MAX_SAMPLE_AGE_MS) {
        return null;
      }
      const raw = (await NodeFSP.readFile(path, "utf8")).trim();
      const match = /^(\d+(?:[.,]\d+)?)\s*(?:°?C)?$/iu.exec(raw);
      const value = Number(match?.[1]?.replace(",", "."));
      return value >= 10 && value <= 120 ? Math.round(value * 10) / 10 : null;
    } catch {
      return null;
    }
  };

  return async (nowMs: number): Promise<number | null> => {
    if (!overrideDir?.trim()) return null;
    for (const dir of [overrideDir, defaultDir]) {
      if (!dir) continue;
      const temperature = await readSample(NodePath.join(dir, "cpu_temp.txt"), nowMs);
      if (temperature !== null) return temperature;
    }
    if (nowMs >= nextDiscoveryMs) {
      nextDiscoveryMs = nowMs + OSH_REDISCOVERY_MS;
      cachedPaths = (await discoverTaskDirectories().catch(() => [])).map((dir) =>
        NodePath.join(dir, "cpu_temp.txt"),
      );
    }
    for (const path of cachedPaths) {
      const temperature = await readSample(path, nowMs);
      if (temperature !== null) return temperature;
    }
    return null;
  };
}

async function detectPosixPhysicalCores(
  platform: string,
  timeoutMs: number,
): Promise<number | null> {
  if (platform === "linux") {
    try {
      const cpuInfo = await NodeFSP.readFile("/proc/cpuinfo", "utf8");
      const pairs = new Set<string>();
      let currentPhysicalId = "0";
      let fallbackCpuCores: number | null = null;
      for (const line of cpuInfo.split(/\r?\n/u)) {
        const physicalMatch = /^physical id\s*:\s*(\d+)/iu.exec(line);
        if (physicalMatch) {
          currentPhysicalId = physicalMatch[1]!;
          continue;
        }
        const coreMatch = /^core id\s*:\s*(\d+)/iu.exec(line);
        if (coreMatch) {
          pairs.add(`${currentPhysicalId}:${coreMatch[1]!}`);
          continue;
        }
        const coresMatch = /^cpu cores\s*:\s*(\d+)/iu.exec(line);
        if (coresMatch && fallbackCpuCores === null) {
          const parsed = Number.parseInt(coresMatch[1]!, 10);
          if (Number.isFinite(parsed) && parsed > 0) fallbackCpuCores = parsed;
        }
      }
      if (pairs.size > 0) return pairs.size;
      return fallbackCpuCores;
    } catch {
      return null;
    }
  }
  if (platform === "darwin") {
    const exec = await execFileBounded("sysctl", ["-n", "hw.physicalcpu"], timeoutMs);
    if (!exec.ok) return null;
    const parsed = Number.parseInt(exec.stdout.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

async function probeLinuxCpuTemperature(): Promise<ParsedCpuTemperature | null> {
  const hwmonReadings: LinuxTemperatureReading[] = [];
  try {
    const hwmonRoot = "/sys/class/hwmon";
    const entries = await NodeFSP.readdir(hwmonRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.name.startsWith("hwmon")) continue;
      let chip = "";
      try {
        chip = await NodeFSP.readFile(`${hwmonRoot}/${entry.name}/name`, "utf8");
      } catch {
        continue;
      }
      const source = classifyLinuxHwmonChip(chip);
      if (source === null) continue;
      let files: string[];
      try {
        files = await NodeFSP.readdir(`${hwmonRoot}/${entry.name}`);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!/^temp\d+_input$/u.test(file)) continue;
        try {
          const raw = await NodeFSP.readFile(`${hwmonRoot}/${entry.name}/${file}`, "utf8");
          hwmonReadings.push({ raw, source });
        } catch {
          // Ignore unreadable sensor files.
        }
      }
    }
  } catch {
    // Ignore when /sys/class/hwmon is absent.
  }

  const hwmonParsed = parseLinuxTemperatureReadings(hwmonReadings);
  if (hwmonParsed !== null) {
    return hwmonParsed;
  }

  const thermalReadings: LinuxTemperatureReading[] = [];
  try {
    const thermalRoot = "/sys/class/thermal";
    const entries = await NodeFSP.readdir(thermalRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.name.startsWith("thermal_zone")) continue;
      try {
        const raw = await NodeFSP.readFile(`${thermalRoot}/${entry.name}/temp`, "utf8");
        thermalReadings.push({ raw, source: "thermal_zone" });
      } catch {
        // Ignore unreadable thermal zones.
      }
    }
  } catch {
    // Ignore when /sys/class/thermal is absent.
  }

  return parseLinuxTemperatureReadings(thermalReadings);
}

async function probePosixOsMetrics(
  platform: string,
  serverPid: number,
  serverPpid: number,
  includeMetadata: boolean,
  timeoutMs: number,
): Promise<OsProbeSampleResult | null> {
  let totalRxBytes = 0;
  let totalTxBytes = 0;
  if (platform === "linux") {
    try {
      const raw = await NodeFSP.readFile("/proc/net/dev", "utf8");
      const net = parseLinuxProcNetDev(raw);
      totalRxBytes = net.totalRxBytes;
      totalTxBytes = net.totalTxBytes;
    } catch {
      // Leave network totals at 0 when /proc/net/dev is unavailable.
    }
  }

  const [psExec, physicalCores, cpuTemp] = await Promise.all([
    execFileBounded("ps", ["-axo", "pid=,pcpu=,rss=,comm="], timeoutMs),
    includeMetadata ? detectPosixPhysicalCores(platform, timeoutMs) : Promise.resolve(undefined),
    platform === "linux" ? probeLinuxCpuTemperature() : Promise.resolve(null),
  ]);

  const psParsed = psExec.ok
    ? parsePosixPsOutput(psExec.stdout, serverPid, serverPpid)
    : { glimmerBytes: 0, glimmerProcessCount: 0, processes: [] };

  return {
    totalRxBytes,
    totalTxBytes,
    glimmerBytes: psParsed.glimmerBytes,
    glimmerProcessCount: psParsed.glimmerProcessCount,
    processes: psParsed.processes,
    ...(physicalCores !== undefined ? { physicalCores } : {}),
    cpuTemperatureC: cpuTemp?.temperatureC ?? null,
    cpuTemperatureSource: cpuTemp?.source ?? null,
  };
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

function runPromiseWithTimeout<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  if (timeoutMs <= 0) {
    try {
      return Promise.resolve(work()).catch(() => fallback);
    } catch {
      return Promise.resolve(fallback);
    }
  }
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    // @effect-diagnostics-next-line globalTimers:off -- Per-drive statfs timeout isolation runs inside async disk probing outside Effect runtime.
    const timer = setTimeout(() => {
      finish(fallback);
    }, timeoutMs);
    timer.unref?.();
    try {
      Promise.resolve(work())
        .then((value) => finish(value))
        .catch(() => finish(fallback));
    } catch {
      finish(fallback);
    }
  });
}

async function readDiskMetricViaStatfs(
  mountPath: string,
  displayMount: string,
  label: string,
  options?: {
    readonly timeoutMs?: number | undefined;
    readonly statfs?: StatfsFn | undefined;
  },
): Promise<SystemDiskMetrics | null> {
  const timeoutMs =
    typeof options?.timeoutMs === "number" && Number.isFinite(options.timeoutMs)
      ? Math.max(0, Math.trunc(options.timeoutMs))
      : SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS;
  const statfsImpl = options?.statfs ?? ((target: string) => NodeFSP.statfs(target));
  const stat = await runPromiseWithTimeout<StatfsLikeResult | null>(
    () => statfsImpl(mountPath),
    timeoutMs,
    null,
  );
  if (stat === null) return null;
  const blockSize = Number(stat.bsize) || 4096;
  const totalBytes = nonNegativeInt(Number(stat.blocks) * blockSize);
  if (totalBytes <= 0) return null;
  const freeBytes = Math.min(totalBytes, nonNegativeInt(Number(stat.bavail) * blockSize));
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  return {
    mount: displayMount,
    label,
    totalBytes,
    usedBytes,
    freeBytes,
    usagePercent: clampPercent((usedBytes / totalBytes) * 100),
  };
}

export async function readDisksViaStatfs(input: {
  readonly platform: string;
  readonly driveLabels: Readonly<Record<string, string>>;
  readonly timeoutMs?: number | undefined;
  readonly statfs?: StatfsFn | undefined;
}): Promise<ReadonlyArray<SystemDiskMetrics>> {
  const statOptions = {
    timeoutMs: input.timeoutMs,
    statfs: input.statfs,
  };
  if (input.platform === "win32") {
    const knownDrives = Object.keys(input.driveLabels);
    const candidates = knownDrives.length > 0 ? knownDrives : WINDOWS_FALLBACK_DRIVES;
    const normalizedCandidates = Array.from(
      new Set(candidates.map((drive) => drive.toUpperCase().replace(/[\\/]+$/u, ""))),
    ).filter((drive) => drive.length > 0);
    const results = await Promise.all(
      normalizedCandidates.map((normalized) =>
        readDiskMetricViaStatfs(
          `${normalized}\\`,
          normalized,
          input.driveLabels[normalized] ?? "",
          statOptions,
        ),
      ),
    );
    const disks = results.filter((metric): metric is SystemDiskMetrics => metric !== null);
    disks.sort((left, right) => left.mount.localeCompare(right.mount));
    return disks;
  }

  const rootDisk = await readDiskMetricViaStatfs("/", "/", "", statOptions);
  return rootDisk ? [rootDisk] : [];
}

function defaultReadHostBasicInfo(platform: NodeJS.Platform): HostBasicInfoSample {
  const cpus = NodeOS.cpus();
  const rawModel = cpus[0]?.model ?? "Unknown CPU";
  const cpuModel = rawModel.replace(/\s+/gu, " ").trim() || "Unknown CPU";
  return {
    hostname: NodeOS.hostname(),
    platform,
    uptimeSec: Math.max(0, Math.floor(NodeOS.uptime())),
    cpuModel,
    cpuTimes: cpus.map((core) => ({
      user: core.times.user,
      nice: core.times.nice,
      sys: core.times.sys,
      idle: core.times.idle,
      irq: core.times.irq,
    })),
    totalMemBytes: nonNegativeInt(NodeOS.totalmem()),
    freeMemBytes: nonNegativeInt(NodeOS.freemem()),
    selfRssBytes: nonNegativeInt(process.memoryUsage().rss),
    serverPid: process.pid,
    serverPpid: process.ppid,
  };
}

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

  const scheduleGpuIdleShutdown = Effect.gen(function* () {
    if (nvidiaGpuWorker === null || !nvidiaGpuWorker.isRunning()) {
      return;
    }
    if (gpuIdleShutdownMs <= 0) {
      nvidiaGpuWorker.stopForIdle();
      return;
    }
    yield* cancelGpuIdleShutdown;
    const generation = gpuIdleShutdownGeneration;
    const fiber = yield* Effect.sleep(Duration.millis(gpuIdleShutdownMs)).pipe(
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
  });

  const stopSamplerForIdle = Effect.gen(function* () {
    samplingActive = false;
    pollLeaseExpiresAtMs = null;
    samplerGeneration += 1;
    const fiber = activeFiber;
    activeFiber = null;
    windowsProbeWorker.dispose();
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
    yield* scheduleGpuIdleShutdown;
  });

  const shutdownServiceNow = Effect.gen(function* () {
    samplingActive = false;
    pollLeaseExpiresAtMs = null;
    samplerGeneration += 1;
    const fiber = activeFiber;
    activeFiber = null;
    windowsProbeWorker.dispose();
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

  const collectAndPublish = sampleLock.withPermits(1)(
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
      if (!hasActiveDemandAt(beforeSleepNow)) {
        if (generation === samplerGeneration) {
          samplingActive = false;
          activeFiber = null;
          if (!isPollLeaseActiveAt(beforeSleepNow)) {
            pollLeaseExpiresAtMs = null;
          }
          windowsProbeWorker.dispose();
          yield* scheduleGpuIdleShutdown;
        }
        return;
      }

      if (!immediate) {
        const sleepMs =
          subscribers.size > 0
            ? sampleIntervalMs
            : Math.min(
                sampleIntervalMs,
                Math.max(0, (pollLeaseExpiresAtMs ?? beforeSleepNow) - beforeSleepNow),
              );
        if (sleepMs > 0) {
          yield* Effect.sleep(Duration.millis(sleepMs));
        }
        if (generation !== samplerGeneration) {
          return;
        }
        const afterSleepNow = yield* Clock.currentTimeMillis;
        if (!hasActiveDemandAt(afterSleepNow)) {
          if (generation === samplerGeneration) {
            samplingActive = false;
            activeFiber = null;
            if (!isPollLeaseActiveAt(afterSleepNow)) {
              pollLeaseExpiresAtMs = null;
            }
            windowsProbeWorker.dispose();
            yield* scheduleGpuIdleShutdown;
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
    const nowMs = yield* Clock.currentTimeMillis;
    if (hasActiveDemandAt(nowMs)) {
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
    yield* cancelGpuIdleShutdown;

    const payload =
      latestPayload === null ||
      getOptions?.forceRefresh === true ||
      lastSampledAtMs === null ||
      nowMs - lastSampledAtMs >= sampleIntervalMs
        ? yield* collectAndPublish
        : latestPayload;
    yield* ensureSamplerRunning(false);
    return payload;
  });

  const subscribe: SystemMetricsService["Service"]["subscribe"] = Effect.fn(
    "SystemMetricsService.subscribe",
  )(function* (listener) {
    const nowMs = yield* Clock.currentTimeMillis;
    subscribers.add(listener);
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
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );
  return SystemMetricsService.of({
    summaries,
    getMetrics,
    subscribe,
    getRuntimeState,
  });
});

export const layer = Layer.effect(SystemMetricsService, makeSystemMetricsService());
