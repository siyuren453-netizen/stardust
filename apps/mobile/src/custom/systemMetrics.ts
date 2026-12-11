import { consumeMobileEventStream } from "./customEventsClient";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";

import {
  buildCustomApiUrl,
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import { attachMobileDpopRefresher } from "./fileTransfer";

import {
  isCustomApiRecord as isRecord,
  readCustomServerError,
} from "@t3tools/shared/custom/http-payload";
import {
  SYSTEM_METRICS_API_PATH as MOBILE_SYSTEM_METRICS_PATH,
  parseSystemMetricsPayload as parseMobileSystemMetricsPayload,
} from "@t3tools/shared/custom/system-metrics-protocol";
export { MOBILE_SYSTEM_METRICS_PATH, parseMobileSystemMetricsPayload };
export const MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS = 2_000;
const STREAM_RETRY_MS = 1_000;
const MAX_STREAM_RETRY_MS = 30_000;

import {
  SYSTEM_METRICS_EVENTS_PATH,
  normalizeSystemPlatform,
  parseSystemMetricsFrame,
  systemMetricsPath,
  splitUptime,
  type SystemMetricsPayload,
} from "@t3tools/shared/custom/system-metrics-protocol";
export {
  buildSparklinePaths,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatSampleClockTime,
  formatTemperature,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
  type DiskSeverity,
  type SparklineGeometry,
  type SystemCpuMetrics,
  type SystemCpuTemperatureSource,
  type SystemDiskMetrics,
  type SystemGpuMetrics,
  type SystemMemoryMetrics,
  type SystemMetricsHistoryPoint,
  type SystemMetricsSnapshot,
  type SystemNetworkMetrics,
  type SystemProcessMetrics,
  type TemperatureSeverity,
} from "@t3tools/shared/custom/system-metrics-protocol";
export { type SystemMetricsPayload };
export type MobileSystemMetricsResult =
  | { readonly ok: true; readonly data: SystemMetricsPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly statusCode?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface MobileSystemMetricsPoller {
  readonly start: () => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly refreshNow: () => Promise<void>;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === "AbortError";
}

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile host metrics module intentionally uses concise Chinese status copy */
function readServerErrorMessage(payload: Record<string, unknown> | null, status: number): string {
  const error = readCustomServerError(payload);
  if (error) return error;
  if (status === 401 || status === 403) {
    return "鉴权已过期或无权限，请检查主机连接状态。";
  }
  return `读取主机性能失败（HTTP ${status}）。`;
}

export function resolveMobileSystemMetricsConnection(
  prepared:
    | (Pick<PreparedConnection, "httpBaseUrl" | "httpAuthorization"> &
        Partial<Pick<PreparedConnection, "environmentId" | "target">>)
    | null
    | undefined,
): CustomServerConnection | null {
  return attachMobileDpopRefresher(resolveCustomServerConnectionFromPrepared(prepared));
}

export function formatHostUptime(uptimeSec: number): string {
  const { days, hours, minutes } = splitUptime(uptimeSec);
  if (days === 0 && hours === 0 && minutes === 0) return "不足 1 分钟";
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟`;
}

export function formatPlatformLabel(platform: string): string {
  return normalizeSystemPlatform(platform) || "主机";
}

export async function fetchMobileSystemMetrics(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly forceRefresh?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<MobileSystemMetricsResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_SYSTEM_METRICS_PATH)
  ) {
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const pathname = systemMetricsPath(input);
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      signal: input.signal,
      fetchImpl: input.fetchImpl,
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || raw.ok !== true) {
      return {
        ok: false,
        statusCode: response.status,
        error: readServerErrorMessage(raw, response.status),
      };
    }
    const parsed = parseMobileSystemMetricsPayload(raw);
    if (!parsed) {
      return {
        ok: false,
        statusCode: response.status,
        error: "主机性能数据格式异常。",
      };
    }
    return { ok: true, data: parsed };
  } catch (error) {
    if (isAbortLikeError(error, input.signal)) {
      return { ok: false, error: "aborted", aborted: true };
    }
    return { ok: false, error: "无法连接到环境，请检查网络。" };
  }
}

export function createMobileSystemMetricsPoller(input: {
  readonly connection: CustomServerConnection;
  readonly intervalMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onData: (payload: SystemMetricsPayload) => void;
  readonly onError?: ((message: string) => void) | undefined;
}): MobileSystemMetricsPoller {
  const intervalMs = Math.max(
    200,
    Math.trunc(input.intervalMs ?? MOBILE_SYSTEM_METRICS_POLL_INTERVAL_MS),
  );
  let disposed = false;
  let authBlocked = false;
  let pollingFallback = false;
  let lifecycle: AbortController | undefined;
  let releaseAppState: (() => void) | undefined;
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let manual: AbortController | undefined;

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    active?.abort();
    active = undefined;
    manual?.abort();
    manual = undefined;
  };
  const handleLoad = (result: MobileSystemMetricsResult) => {
    if (result.ok) {
      input.onData(result.data);
    } else if (!result.aborted) {
      if (result.statusCode === 401 || result.statusCode === 403) {
        authBlocked = true;
        stop();
      }
      input.onError?.(result.error);
    }
  };
  const run = (signal: AbortSignal) => {
    let retryDelay = STREAM_RETRY_MS;
    const schedule = (next: () => Promise<void>, delay: number) => {
      if (!signal.aborted) {
        timer = setTimeout(() => void next(), delay);
      }
    };
    const poll = async () => {
      const result = await fetchMobileSystemMetrics({ ...input, signal });
      if (signal.aborted) return;
      handleLoad(result);
      schedule(poll, intervalMs);
    };
    const connect = async () => {
      try {
        await consumeMobileEventStream({
          connection: input.connection,
          pathname: SYSTEM_METRICS_EVENTS_PATH,
          signal,
          fetchImpl: input.fetchImpl,
          onFrame(event, data) {
            const payload = parseSystemMetricsFrame(event, data);
            if (!payload) return;
            retryDelay = STREAM_RETRY_MS;
            input.onData(payload);
          },
        });
      } catch (error) {
        if (signal.aborted) return;
        const status = isRecord(error) ? error.status : undefined;
        if (status === 401 || status === 403) {
          handleLoad({
            ok: false,
            statusCode: status,
            error: readServerErrorMessage(null, status),
          });
          return;
        }
        if (status === 404 || status === 405 || status === 415) {
          pollingFallback = true;
          void poll();
          return;
        }
        input.onError?.("无法连接到环境，请检查网络。");
      }
      schedule(connect, retryDelay);
      retryDelay = Math.min(MAX_STREAM_RETRY_MS, retryDelay * 2);
    };
    void (pollingFallback ? poll() : connect());
  };

  const start = () => {
    if (disposed || lifecycle) return;
    const session = new AbortController();
    lifecycle = session;
    void import("../lib/appState").then(({ isAppActive, subscribeAppState }) => {
      if (session.signal.aborted) return;
      const reconcile = () => {
        if (!isAppActive()) {
          stop();
        } else if (!active && !authBlocked) {
          active = new AbortController();
          run(active.signal);
        }
      };
      releaseAppState = subscribeAppState(reconcile);
      reconcile();
    });
  };
  const pause = () => {
    lifecycle?.abort();
    lifecycle = undefined;
    releaseAppState?.();
    releaseAppState = undefined;
    stop();
  };
  return {
    start,
    pause,
    resume: start,
    dispose: () => {
      disposed = true;
      pause();
    },
    isRunning: () => Boolean(lifecycle),
    refreshNow: async () => {
      if (disposed) return;
      manual?.abort();
      const request = new AbortController();
      manual = request;
      const { isAppActive, subscribeAppState } = await import("../lib/appState");
      if (request.signal.aborted || !isAppActive()) {
        if (manual === request) manual = undefined;
        return;
      }
      const release = subscribeAppState(() => {
        if (!isAppActive()) request.abort();
      });
      try {
        const result = await fetchMobileSystemMetrics({
          ...input,
          signal: request.signal,
          forceRefresh: true,
        });
        if (!request.signal.aborted) handleLoad(result);
      } finally {
        release();
        if (manual === request) manual = undefined;
      }
    },
  };
}
