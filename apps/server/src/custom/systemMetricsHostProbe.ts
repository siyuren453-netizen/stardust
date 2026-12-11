// @effect-diagnostics nodeBuiltinImport:off -- Host sampling uses Node OS, filesystem and child process APIs.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  type CpuTimesSample,
  type HostBasicInfoSample,
  type LinuxTemperatureReading,
  type OsProbeSampleResult,
  type OsProcessSampleRaw,
  type ParsedCpuTemperature,
  type StatfsFn,
  type StatfsLikeResult,
  type SystemCpuTemperatureSource,
  type SystemDiskMetrics,
  type SystemNetworkMetrics,
} from "./systemMetricsTypes.ts";
// Summary-driven monitoring polls land roughly every 15s plus probe latency; keep deltas intact across them.
export const IDLE_RESET_THRESHOLD_MS = 35_000;

export const SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS = 1_500;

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

interface ExecResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly missing: boolean;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * 10) / 10;
}

export function nonNegativeInt(value: number): number {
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

export function parseDarwinNetstat(raw: string) {
  const [header, ...lines] = raw.trim().split(/\r?\n/u);
  const columns = header?.split(/\s+/u) ?? [];
  // Address is empty for some link rows, so count from the end of the row.
  const rxFromEnd = columns.length - columns.indexOf("Ibytes");
  const txFromEnd = columns.length - columns.indexOf("Obytes");
  let totalRxBytes = 0;
  let totalTxBytes = 0;
  if (rxFromEnd > columns.length || txFromEnd > columns.length) {
    return { totalRxBytes, totalTxBytes };
  }
  for (const line of lines) {
    const fields = line.trim().split(/\s+/u);
    if (fields[0]?.startsWith("lo") || !/^<Link#\d+>$/u.test(fields[2] ?? "")) continue;
    totalRxBytes += nonNegativeInt(Number(fields.at(-rxFromEnd)));
    totalTxBytes += nonNegativeInt(Number(fields.at(-txFromEnd)));
  }
  return { totalRxBytes, totalTxBytes };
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

export function execFileBounded(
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

export async function probePosixOsMetrics(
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

  const [psExec, physicalCores, cpuTemp, netstat] = await Promise.all([
    execFileBounded("ps", ["-axo", "pid=,pcpu=,rss=,comm="], timeoutMs),
    includeMetadata ? detectPosixPhysicalCores(platform, timeoutMs) : Promise.resolve(undefined),
    platform === "linux" ? probeLinuxCpuTemperature() : Promise.resolve(null),
    platform === "darwin" ? execFileBounded("/usr/sbin/netstat", ["-ibn"], timeoutMs) : null,
  ]);

  if (netstat?.ok) ({ totalRxBytes, totalTxBytes } = parseDarwinNetstat(netstat.stdout));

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

  const mounts = new Map([["/", ""]]);
  if (input.platform === "darwin") {
    const result = await execFileBounded(
      "/sbin/mount",
      [],
      statOptions.timeoutMs ?? SYSTEM_METRICS_DISK_STAT_TIMEOUT_MS,
    );
    if (result.ok) {
      for (const line of result.stdout.split("\n")) {
        const mount = / on (\/Volumes\/([^/]+)) \(.*\)$/u.exec(line);
        if (mount?.[1] && mount[2]) mounts.set(mount[1], mount[2]);
      }
    }
  }
  const disks = await Promise.all(
    [...mounts].map(([mount, label]) => readDiskMetricViaStatfs(mount, mount, label, statOptions)),
  );
  return disks.filter((metric) => metric !== null);
}

export function defaultReadHostBasicInfo(platform: NodeJS.Platform): HostBasicInfoSample {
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
