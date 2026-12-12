import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { readUiLocale, type UiLocale } from "../i18n";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";
import {
  buildWebCustomApiUrl,
  fetchWebCustomApi,
  resolveWebCustomApiTarget,
  type FetchWebCustomApiOptions,
} from "./customHttpClient";
import { consumeSseStream, SseStatusError } from "@t3tools/shared/custom/sse-client";
import { systemMetricsText } from "./i18n/systemMetricsText";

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
import { parseSystemMetricsPayload } from "@t3tools/shared/custom/system-metrics-protocol";
export { parseSystemMetricsPayload };
import { readCustomServerError } from "@t3tools/shared/custom/http-payload";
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

const FALLBACK_POLL_INTERVAL_MS = 2_000;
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

export function buildSystemMetricsUrl(
  pathname: string,
  httpBaseUrl?: string | null,
  fallbackOrigin?: string,
): string {
  return buildWebCustomApiUrl(pathname, httpBaseUrl, fallbackOrigin);
}

export function formatHostUptime(uptimeSec: number, locale: UiLocale = readUiLocale()): string {
  const { days, hours, minutes } = splitUptime(uptimeSec);
  if (days === 0 && hours === 0 && minutes === 0) {
    return systemMetricsText("Uptime under minute", undefined, locale);
  }
  if (days > 0) {
    return systemMetricsText("Uptime days hours", { days, hours }, locale);
  }
  if (hours > 0) {
    return systemMetricsText("Uptime hours minutes", { hours, minutes }, locale);
  }
  return systemMetricsText("Uptime minutes", { minutes }, locale);
}

export function formatPlatformLabel(platform: string, locale: UiLocale = readUiLocale()): string {
  return normalizeSystemPlatform(platform) || systemMetricsText("Host fallback", undefined, locale);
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
  return readCustomServerError(payload) ?? systemMetricsText("Load error");
}

async function fetchMetricsApi(path: string, options: FetchWebCustomApiOptions) {
  options.signal?.throwIfAborted();
  const target = resolveWebCustomApiTarget(options.environmentId);
  if (!target.isPrimaryTarget && !target.httpBaseUrl?.trim()) {
    throw new Error("Remote metrics endpoint unavailable");
  }
  return fetchWebCustomApi(path, { ...options, target });
}

export async function fetchSystemMetrics(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly forceRefresh?: boolean | undefined;
  readonly summary?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<SystemMetricsFetchResult> {
  try {
    const pathname = systemMetricsPath(options);
    const response = await fetchMetricsApi(pathname, {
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
  };

  const connectSse = async () => {
    if (disposed || authBlocked) return;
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
    if (currentState !== "reconnecting") {
      emitState("connecting");
    }

    const { signal } = controller;
    try {
      const status = await consumeSseStream({
        signal,
        requireEventStream: true,
        allowLoneCarriageReturn: true,
        open: (signal) =>
          fetchMetricsApi(SYSTEM_METRICS_EVENTS_PATH, {
            environmentId: input.environmentId,
            signal,
            timeoutMs: 0,
            cache: "no-store",
            headers: { Accept: "text/event-stream" },
          }),
        onOpen: () => emitState("live"),
        onFrame(event, data) {
          const payload = parseSystemMetricsFrame(event, data);
          if (!payload) return;
          retryDelayMs = SSE_INITIAL_RETRY_MS;
          input.onSnapshot(payload);
        },
      });
      if (signal.aborted) return;
      if (isAuthFailureStatus(status)) {
        stopForAuthFailure(systemMetricsText("Auth error"));
        return;
      }
      if (status === 404 || status === 405) {
        activeController = null;
        startPollingFallback();
        return;
      }
      if (status < 200 || status >= 300) input.onError?.(systemMetricsText("Load error"));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof SseStatusError && error.status === 415) {
        activeController = null;
        startPollingFallback();
        return;
      }
      input.onError?.(systemMetricsText("Network error"));
    }
    if (signal.aborted) return;
    activeController = null;
    emitState("reconnecting");
    if (disposed || isDocumentHidden()) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connectSse();
    }, retryDelayMs);
    retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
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
    if (currentState !== "hidden") return;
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
