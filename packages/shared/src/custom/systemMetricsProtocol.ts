import { isCustomApiRecord, parseCustomEventJson } from "./httpPayload.ts";

export const SYSTEM_METRICS_API_PATH = "/api/custom/system-metrics";
export const SYSTEM_METRICS_EVENTS_PATH = `${SYSTEM_METRICS_API_PATH}/events`;

export function systemMetricsPath(input?: {
  readonly forceRefresh?: boolean | undefined;
  readonly summary?: boolean | undefined;
}): string {
  if (input?.forceRefresh) return `${SYSTEM_METRICS_API_PATH}?refresh=1`;
  if (input?.summary) return `${SYSTEM_METRICS_API_PATH}?summary=1`;
  return SYSTEM_METRICS_API_PATH;
}

export function parseSystemMetricsFrame(event: string, data: string): SystemMetricsPayload | null {
  return event === "snapshot" ? parseCustomEventJson(data, parseSystemMetricsPayload) : null;
}

export type SystemCpuTemperatureSource = "cpu_sensor" | "thermal_zone";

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
  readonly disks: readonly SystemDiskMetrics[];
  readonly network: SystemNetworkMetrics;
  readonly topProcesses: readonly SystemProcessMetrics[];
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
  readonly history: readonly SystemMetricsHistoryPoint[];
}

export type DiskSeverity = "normal" | "warning" | "critical";
export type TemperatureSeverity = "normal" | "warning" | "critical";

export interface SparklineGeometry {
  readonly linePath: string;
  readonly areaPath: string;
  readonly lastPoint: { readonly x: number; readonly y: number } | null;
}

function readNum(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readOptionalTemp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseSystemMetricsPayload(raw: unknown): SystemMetricsPayload | null {
  if (!isCustomApiRecord(raw) || !isCustomApiRecord(raw.snapshot)) return null;
  const s = raw.snapshot;
  const cpuRaw = isCustomApiRecord(s.cpu) ? s.cpu : null;
  const memRaw = isCustomApiRecord(s.memory) ? s.memory : null;
  const netRaw = isCustomApiRecord(s.network) ? s.network : null;
  if (!cpuRaw || !memRaw || !netRaw) return null;

  const gpuRaw = isCustomApiRecord(s.gpu) ? s.gpu : null;
  const gpu: SystemGpuMetrics | null = gpuRaw
    ? {
        name: readStr(gpuRaw.name),
        utilizationPercent: Math.max(0, Math.min(100, readNum(gpuRaw.utilizationPercent))),
        memoryUsedBytes: Math.max(0, readNum(gpuRaw.memoryUsedBytes)),
        memoryTotalBytes: Math.max(0, readNum(gpuRaw.memoryTotalBytes)),
        memoryUsagePercent: Math.max(0, Math.min(100, readNum(gpuRaw.memoryUsagePercent))),
        temperatureC: readOptionalTemp(gpuRaw.temperatureC),
      }
    : null;

  const disks: SystemDiskMetrics[] = [];
  if (Array.isArray(s.disks)) {
    for (const item of s.disks) {
      if (!isCustomApiRecord(item)) continue;
      const mount = readStr(item.mount).trim();
      if (!mount) continue;
      disks.push({
        mount,
        label: readStr(item.label).trim(),
        totalBytes: Math.max(0, readNum(item.totalBytes)),
        usedBytes: Math.max(0, readNum(item.usedBytes)),
        freeBytes: Math.max(0, readNum(item.freeBytes)),
        usagePercent: Math.max(0, Math.min(100, readNum(item.usagePercent))),
      });
    }
  }

  const topProcesses: SystemProcessMetrics[] = [];
  if (Array.isArray(s.topProcesses)) {
    for (const item of s.topProcesses) {
      if (!isCustomApiRecord(item)) continue;
      const name = readStr(item.name).trim();
      if (!name) continue;
      topProcesses.push({
        pid: Math.max(0, Math.trunc(readNum(item.pid))),
        name,
        cpuPercent: Math.max(0, Math.min(100, readNum(item.cpuPercent))),
        memoryBytes: Math.max(0, readNum(item.memoryBytes)),
        isGlimmer: item.isGlimmer === true,
      });
    }
  }

  const history: SystemMetricsHistoryPoint[] = [];
  if (Array.isArray(raw.history)) {
    for (const item of raw.history) {
      if (!isCustomApiRecord(item)) continue;
      history.push({
        ts: readNum(item.ts),
        cpuPercent: Math.max(0, Math.min(100, readNum(item.cpuPercent))),
        memoryPercent: Math.max(0, Math.min(100, readNum(item.memoryPercent))),
        gpuPercent:
          typeof item.gpuPercent === "number" && Number.isFinite(item.gpuPercent)
            ? Math.max(0, Math.min(100, item.gpuPercent))
            : null,
        rxBytesPerSec: Math.max(0, readNum(item.rxBytesPerSec)),
        txBytesPerSec: Math.max(0, readNum(item.txBytesPerSec)),
        cpuTempC: readOptionalTemp(item.cpuTempC),
        gpuTempC: readOptionalTemp(item.gpuTempC),
      });
    }
  }

  const cpuTemperatureC = readOptionalTemp(cpuRaw.temperatureC);
  const cpuTemperatureSource: SystemCpuTemperatureSource | null =
    cpuTemperatureC !== null &&
    (cpuRaw.temperatureSource === "cpu_sensor" || cpuRaw.temperatureSource === "thermal_zone")
      ? cpuRaw.temperatureSource
      : null;

  return {
    snapshot: {
      sampledAt: readStr(s.sampledAt),
      hostname: readStr(s.hostname),
      platform: readStr(s.platform),
      uptimeSec: Math.max(0, Math.floor(readNum(s.uptimeSec))),
      cpu: {
        model: readStr(cpuRaw.model, "Unknown CPU"),
        logicalCores: Math.max(1, Math.trunc(readNum(cpuRaw.logicalCores, 1))),
        physicalCores:
          typeof cpuRaw.physicalCores === "number" &&
          Number.isFinite(cpuRaw.physicalCores) &&
          cpuRaw.physicalCores > 0
            ? Math.trunc(cpuRaw.physicalCores)
            : null,
        usagePercent: Math.max(0, Math.min(100, readNum(cpuRaw.usagePercent))),
        temperatureC: cpuTemperatureC,
        temperatureSource: cpuTemperatureSource,
      },
      memory: {
        totalBytes: Math.max(0, readNum(memRaw.totalBytes)),
        usedBytes: Math.max(0, readNum(memRaw.usedBytes)),
        freeBytes: Math.max(0, readNum(memRaw.freeBytes)),
        usagePercent: Math.max(0, Math.min(100, readNum(memRaw.usagePercent))),
        glimmerBytes: Math.max(0, readNum(memRaw.glimmerBytes)),
        glimmerProcessCount: Math.max(0, Math.trunc(readNum(memRaw.glimmerProcessCount))),
      },
      gpu,
      disks,
      network: {
        rxBytesPerSec: Math.max(0, readNum(netRaw.rxBytesPerSec)),
        txBytesPerSec: Math.max(0, readNum(netRaw.txBytesPerSec)),
        totalRxBytes: Math.max(0, readNum(netRaw.totalRxBytes)),
        totalTxBytes: Math.max(0, readNum(netRaw.totalTxBytes)),
      },
      topProcesses,
    },
    history,
  };
}

export function formatMetricBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) return `${Math.round(value)} B`;
  const formatted =
    value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return `${formatted.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1")} ${units[unitIndex]}`;
}

export function formatNetworkSpeed(bytesPerSec: number): string {
  return `${formatMetricBytes(bytesPerSec)}/s`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  const clamped = Math.max(0, Math.min(100, value));
  if (clamped === 0) return "0%";
  if (clamped >= 99.95) return "100%";
  return `${clamped.toFixed(1).replace(/\.0$/, "")}%`;
}

export function formatSampleClockTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  // @effect-diagnostics-next-line globalDate:off -- Render the sample time in the viewer’s clock.
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function resolveDiskSeverity(usagePercent: number): DiskSeverity {
  if (usagePercent > 92) return "critical";
  if (usagePercent > 85) return "warning";
  return "normal";
}

export function formatTemperature(tempC: number | null): string {
  if (tempC === null || !Number.isFinite(tempC)) return "--";
  const rounded = Math.round(tempC);
  return `${rounded === 0 ? 0 : rounded}°C`;
}

export function resolveTemperatureSeverity(
  tempC: number | null,
  kind: "cpu" | "gpu",
): TemperatureSeverity {
  if (tempC === null || !Number.isFinite(tempC)) return "normal";
  if (kind === "gpu") {
    if (tempC >= 82) return "critical";
    if (tempC >= 70) return "warning";
    return "normal";
  }
  if (tempC >= 85) return "critical";
  if (tempC >= 70) return "warning";
  return "normal";
}

export function buildSparklinePaths(input: {
  readonly values: readonly (number | null)[];
  readonly width: number;
  readonly height: number;
  readonly padding?: number | undefined;
  readonly maxValue?: number | undefined;
}): SparklineGeometry {
  const padding = input.padding ?? 4;
  const innerWidth = Math.max(1, input.width - padding * 2);
  const innerHeight = Math.max(1, input.height - padding * 2);
  const maxVal = Math.max(1, input.maxValue ?? 100);
  const baselineY = Number((padding + innerHeight).toFixed(1));

  const count = input.values.length;
  if (count === 0) {
    return { linePath: "", areaPath: "", lastPoint: null };
  }

  const points: Array<{ readonly x: number; readonly y: number; readonly index: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const raw = input.values[index];
    if (raw === null || raw === undefined || !Number.isFinite(raw)) continue;
    const clamped = Math.max(0, Math.min(maxVal, raw));
    const ratioX = count === 1 ? 1 : index / (count - 1);
    const x = Number((padding + ratioX * innerWidth).toFixed(1));
    const y = Number((padding + (1 - clamped / maxVal) * innerHeight).toFixed(1));
    points.push({ x, y, index });
  }

  if (points.length === 0) {
    return { linePath: "", areaPath: "", lastPoint: null };
  }

  if (points.length === 1) {
    const only = points[0]!;
    const startX = Number(padding.toFixed(1));
    return {
      linePath: `M ${startX} ${only.y} L ${only.x} ${only.y}`,
      areaPath: `M ${startX} ${baselineY} L ${startX} ${only.y} L ${only.x} ${only.y} L ${only.x} ${baselineY} Z`,
      lastPoint: { x: only.x, y: only.y },
    };
  }

  const lineParts: string[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    lineParts.push(`${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`);
  }
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const linePath = lineParts.join(" ");
  const areaPath = `${linePath} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`;

  return {
    linePath,
    areaPath,
    lastPoint: { x: last.x, y: last.y },
  };
}

export function splitUptime(uptimeSec: number) {
  const safe = Number.isFinite(uptimeSec) && uptimeSec > 0 ? Math.floor(uptimeSec) : 0;
  const totalMinutes = Math.floor(safe / 60);
  return {
    days: Math.floor(totalMinutes / (60 * 24)),
    hours: Math.floor((totalMinutes % (60 * 24)) / 60),
    minutes: totalMinutes % 60,
  };
}

export function normalizeSystemPlatform(platform: string): string {
  switch (platform) {
    case "win32":
      return "Windows";
    case "darwin":
      return "macOS";
    case "linux":
      return "Linux";
    default:
      return platform;
  }
}
