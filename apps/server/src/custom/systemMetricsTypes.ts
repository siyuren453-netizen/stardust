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
