import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { readUiLocale, type UiLocale } from "../i18n";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";
import { buildWebCustomApiUrl, fetchWebCustomApi } from "./customHttpClient";
import { parseSseFrames } from "./fileTransferClient";
import { systemMetricsText } from "./i18n/systemMetricsText";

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

export type SystemMetricsFetchResult =
  | { readonly ok: true; readonly data: SystemMetricsPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export type SystemMetricsConnectionState =
  | "connecting"
  | "live"
  | "polling"
  | "reconnecting"
  | "paused"
  | "hidden";

export type DiskSeverity = "normal" | "warning" | "critical";
export type TemperatureSeverity = "normal" | "warning" | "critical";

export interface SparklineGeometry {
  readonly linePath: string;
  readonly areaPath: string;
  readonly lastPoint: { readonly x: number; readonly y: number } | null;
}

const SYSTEM_METRICS_API_BASE = "/api/custom/system-metrics";
const FALLBACK_POLL_INTERVAL_MS = 2_000;
const SSE_RETRY_FROM_POLLING_MS = 10_000;
const SSE_INITIAL_RETRY_MS = 1_500;
const SSE_MAX_RETRY_MS = 20_000;

interface ActiveMetricsSubscriptionRecovery {
  readonly environmentId: EnvironmentId | null;
  readonly recoverIfAuthBlocked: () => void;
}

const activeMetricsSubscriptions = new Set<ActiveMetricsSubscriptionRecovery>();

function isAuthFailureStatus(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === "AbortError";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

export function buildSystemMetricsUrl(
  pathname: string,
  httpBaseUrl?: string | null,
  fallbackOrigin?: string,
): string {
  return buildWebCustomApiUrl(pathname, httpBaseUrl, fallbackOrigin);
}

export function parseSystemMetricsPayload(raw: unknown): SystemMetricsPayload | null {
  if (!isRecord(raw) || !isRecord(raw.snapshot)) return null;
  const s = raw.snapshot;
  const cpuRaw = isRecord(s.cpu) ? s.cpu : null;
  const memRaw = isRecord(s.memory) ? s.memory : null;
  const netRaw = isRecord(s.network) ? s.network : null;
  if (!cpuRaw || !memRaw || !netRaw) return null;

  const gpuRaw = isRecord(s.gpu) ? s.gpu : null;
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
      if (!isRecord(item)) continue;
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
      if (!isRecord(item)) continue;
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
      if (!isRecord(item)) continue;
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

export function formatHostUptime(uptimeSec: number, locale: UiLocale = readUiLocale()): string {
  const safe = Number.isFinite(uptimeSec) && uptimeSec > 0 ? Math.floor(uptimeSec) : 0;
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 1) {
    return systemMetricsText("Uptime under minute", undefined, locale);
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return systemMetricsText("Uptime days hours", { days, hours }, locale);
  }
  if (hours > 0) {
    return systemMetricsText("Uptime hours minutes", { hours, minutes }, locale);
  }
  return systemMetricsText("Uptime minutes", { minutes }, locale);
}

export function formatPlatformLabel(platform: string, locale: UiLocale = readUiLocale()): string {
  switch (platform) {
    case "win32":
      return "Windows";
    case "darwin":
      return "macOS";
    case "linux":
      return "Linux";
    default:
      return platform || systemMetricsText("Host fallback", undefined, locale);
  }
}

export function formatSampleClockTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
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

function resolveEnvironmentMatchKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const keys = new Set<string>();
  const primaryEnvId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    keys.add("__primary__");
    if (primaryEnvId !== null) {
      keys.add(String(primaryEnvId));
    }
  } else {
    keys.add(String(environmentId));
    if (primaryEnvId !== null && environmentId === primaryEnvId) {
      keys.add("__primary__");
    }
  }
  return keys;
}

function notifyAuthRecoveredSubscriptions(environmentId: EnvironmentId | null): void {
  if (activeMetricsSubscriptions.size === 0) return;
  const targetKeys = resolveEnvironmentMatchKeys(environmentId);
  for (const subscription of Array.from(activeMetricsSubscriptions)) {
    const subKeys = resolveEnvironmentMatchKeys(subscription.environmentId);
    for (const key of subKeys) {
      if (targetKeys.has(key)) {
        subscription.recoverIfAuthBlocked();
        break;
      }
    }
  }
}

function readPreparedConnectionFingerprint(prepared: PreparedConnection | null): string {
  if (!prepared) return "none";
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return `${prepared.httpBaseUrl}|bearer:${auth.token}`;
  }
  if (auth?._tag === "Dpop") {
    return `${prepared.httpBaseUrl}|dpop:${auth.accessToken}`;
  }
  return `${prepared.httpBaseUrl}|target:${prepared.target._tag}`;
}

function subscribeEnvironmentAuthRecovery(
  environmentId: EnvironmentId | null,
  onAuthReady: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let currentEnvId: EnvironmentId | null = environmentId ?? readPrimaryEnvironmentId();
  let lastFingerprint = readPreparedConnectionFingerprint(
    currentEnvId ? readPreparedConnection(currentEnvId) : null,
  );
  let unsubscribeEnvAtoms: (() => void) | null = null;

  const detachEnvAtoms = () => {
    unsubscribeEnvAtoms?.();
    unsubscribeEnvAtoms = null;
  };

  const attachEnvAtoms = (targetEnvId: EnvironmentId | null) => {
    detachEnvAtoms();
    if (!targetEnvId) return;

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastFingerprint = "none";
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const changed = nextFingerprint !== lastFingerprint;
        lastFingerprint = nextFingerprint;
        if (changed) {
          onAuthReady();
        }
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvId),
      (result) => {
        if (sessionHasScope(result, AuthOrchestrationReadScope)) {
          onAuthReady();
        }
      },
    );

    unsubscribeEnvAtoms = () => {
      unsubPrepared();
      unsubSession();
    };
  };

  attachEnvAtoms(currentEnvId);

  const unsubPrimary =
    environmentId === null
      ? subscribeAtomChanges(primaryEnvironmentIdAtom, (nextPrimaryEnvId) => {
          if (nextPrimaryEnvId === currentEnvId) return;
          currentEnvId = nextPrimaryEnvId;
          lastFingerprint = readPreparedConnectionFingerprint(
            currentEnvId ? readPreparedConnection(currentEnvId) : null,
          );
          attachEnvAtoms(currentEnvId);
          if (currentEnvId !== null) {
            onAuthReady();
          }
        })
      : () => {};

  return () => {
    unsubPrimary();
    detachEnvAtoms();
  };
}

function readServerError(payload: Record<string, unknown> | null, status: number): string {
  if (isAuthFailureStatus(status)) {
    return systemMetricsText("Auth error");
  }
  if (payload) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return systemMetricsText("Load error");
}

export async function fetchSystemMetrics(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly forceRefresh?: boolean | undefined;
  readonly summary?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<SystemMetricsFetchResult> {
  try {
    const pathname = options?.forceRefresh
      ? `${SYSTEM_METRICS_API_BASE}?refresh=1`
      : options?.summary
        ? `${SYSTEM_METRICS_API_BASE}?summary=1`
        : SYSTEM_METRICS_API_BASE;
    const response = await fetchWebCustomApi(pathname, {
      method: "GET",
      environmentId: options?.environmentId,
      headers: { Accept: "application/json" },
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || raw.ok !== true) {
      return {
        ok: false,
        status: response.status,
        error: readServerError(raw, response.status),
      };
    }
    const parsed = parseSystemMetricsPayload(raw);
    if (!parsed) {
      return {
        ok: false,
        status: response.status,
        error: systemMetricsText("Load error"),
      };
    }
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return { ok: true, data: parsed };
  } catch (error) {
    if (isAbortLikeError(error, options?.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: systemMetricsText("Network error") };
  }
}

export function subscribeSystemMetrics(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly onSnapshot: (payload: SystemMetricsPayload) => void;
  readonly onStateChange?: ((state: SystemMetricsConnectionState) => void) | undefined;
  readonly onError?: ((message: string) => void) | undefined;
}): () => void {
  let disposed = false;
  let authBlocked = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollController: AbortController | null = null;
  let retryDelayMs = SSE_INITIAL_RETRY_MS;
  let currentState: SystemMetricsConnectionState = "connecting";

  const emitState = (next: SystemMetricsConnectionState) => {
    if (currentState === next) return;
    currentState = next;
    input.onStateChange?.(next);
  };

  const clearTimers = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const abortStreams = () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    if (pollController) {
      pollController.abort();
      pollController = null;
    }
  };

  const isDocumentHidden = () =>
    typeof document !== "undefined" && document.visibilityState === "hidden";

  const stopForAuthFailure = (message: string) => {
    authBlocked = true;
    clearTimers();
    abortStreams();
    emitState("paused");
    input.onError?.(message);
  };

  const startPollingFallback = () => {
    if (disposed || authBlocked || isDocumentHidden()) return;
    emitState("polling");

    const scheduleNextPoll = () => {
      if (disposed || authBlocked || isDocumentHidden()) return;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void runPoll();
      }, FALLBACK_POLL_INTERVAL_MS);
    };

    const runPoll = async () => {
      if (disposed || authBlocked || isDocumentHidden()) return;
      pollController?.abort();
      const controller = new AbortController();
      pollController = controller;
      const res = await fetchSystemMetrics({
        environmentId: input.environmentId,
        signal: controller.signal,
      });
      if (pollController === controller) {
        pollController = null;
      }
      if (disposed || controller.signal.aborted || authBlocked) return;
      if (res.ok) {
        input.onSnapshot(res.data);
        scheduleNextPoll();
        return;
      }
      if (!res.aborted) {
        if (isAuthFailureStatus(res.status)) {
          stopForAuthFailure(res.error);
          return;
        }
        input.onError?.(res.error);
      }
      scheduleNextPoll();
    };

    void runPoll();

    if (!disposed && !authBlocked && retryTimer === null) {
      const delay = Math.max(SSE_RETRY_FROM_POLLING_MS, retryDelayMs);
      retryDelayMs = Math.min(SSE_MAX_RETRY_MS, Math.round(retryDelayMs * 1.5));
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed && !authBlocked && !isDocumentHidden()) {
          void connectSse();
        }
      }, delay);
    }
  };

  const connectSse = async () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearTimers();
      abortStreams();
      emitState("hidden");
      return;
    }

    clearTimers();
    abortStreams();
    const controller = new AbortController();
    activeController = controller;
    if (currentState !== "polling") {
      emitState("connecting");
    }

    const response = await fetchWebCustomApi(`${SYSTEM_METRICS_API_BASE}/events`, {
      method: "GET",
      environmentId: input.environmentId,
      headers: {
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      signal: controller.signal,
    }).catch((error: unknown) => {
      if (!disposed && !controller.signal.aborted) {
        input.onError?.(
          error instanceof Error ? error.message : systemMetricsText("Network error"),
        );
      }
      return null;
    });

    if (disposed || controller.signal.aborted) {
      if (activeController === controller) {
        activeController = null;
      }
      void response?.body?.cancel().catch(() => undefined);
      return;
    }
    if (!response || !response.ok || !response.body) {
      if (activeController === controller) {
        activeController = null;
      }
      void response?.body?.cancel().catch(() => undefined);
      // Do not fall back to 2s polling on 401/403 after fetchWebCustomApi has exhausted DPoP retry.
      if (response && isAuthFailureStatus(response.status)) {
        stopForAuthFailure(systemMetricsText("Auth error"));
        return;
      }
      startPollingFallback();
      return;
    }

    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    emitState("live");

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let carry = "";

    const readLoop = async (): Promise<boolean> => {
      for (;;) {
        const chunk = await reader.read().catch(() => null);
        if (disposed || controller.signal.aborted) {
          return false;
        }
        if (chunk === null || chunk.done) {
          return true;
        }
        const text = decoder.decode(chunk.value, { stream: true });
        const parsedFrames = parseSseFrames(text, carry);
        carry = parsedFrames.rest;
        for (const frame of parsedFrames.events) {
          if (frame.event !== "snapshot") continue;
          try {
            const parsedJson = JSON.parse(frame.data) as unknown;
            const payload = parseSystemMetricsPayload(parsedJson);
            if (payload) {
              input.onSnapshot(payload);
            }
          } catch {
            // Skip malformed SSE frames safely.
          }
        }
      }
    };

    const endedUnexpectedly = await readLoop();
    if (activeController === controller) {
      activeController = null;
    }
    void reader.cancel().catch(() => {});
    if (endedUnexpectedly && !disposed && !controller.signal.aborted && !authBlocked) {
      emitState("reconnecting");
      startPollingFallback();
    }
  };

  const recoverIfAuthBlocked = () => {
    if (disposed || !authBlocked || isDocumentHidden() || activeController !== null) {
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    void connectSse();
  };

  const recoveryHandle: ActiveMetricsSubscriptionRecovery = {
    environmentId: input.environmentId ?? null,
    recoverIfAuthBlocked,
  };
  activeMetricsSubscriptions.add(recoveryHandle);

  const unsubscribeEnvRecovery = subscribeEnvironmentAuthRecovery(
    input.environmentId ?? null,
    recoverIfAuthBlocked,
  );

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearTimers();
      abortStreams();
      emitState("hidden");
      return;
    }
    if (activeController !== null && currentState === "live") {
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    void connectSse();
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  if (isDocumentHidden()) {
    emitState("hidden");
  } else {
    void connectSse();
  }

  return () => {
    if (disposed) return;
    disposed = true;
    activeMetricsSubscriptions.delete(recoveryHandle);
    unsubscribeEnvRecovery();
    clearTimers();
    abortStreams();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  };
}
