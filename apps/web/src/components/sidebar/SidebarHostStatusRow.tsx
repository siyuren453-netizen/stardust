import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { consumeCustomEvents } from "../../custom/customEventsClient";
import {
  fetchSystemMetrics,
  parseSystemMetricsPayload,
  type SystemMetricsSnapshot,
} from "../../custom/systemMetricsClient";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { subscribeAtomChanges } from "../../rpc/atomRegistry";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
  useEnvironmentScope,
} from "../../state/session";
import { useSidebar } from "../ui/sidebar";

const HOST_STATUS_POLL_INTERVAL_MS = 15_000;
const SSE_INITIAL_RETRY_MS = 1_500;
const SSE_MAX_RETRY_MS = 30_000;
const AUTH_RETRY_INITIAL_MS = 2_000;
const AUTH_RETRY_MAX_MS = 60_000;
const AUTH_RECOVERY_DEBOUNCE_MS = 250;

interface HostMetricsReading {
  readonly environmentId: EnvironmentId;
  readonly snapshot: SystemMetricsSnapshot;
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

export function SidebarHostStatusRow() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const text = useUiText();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const targetEnvironmentId = primaryEnvironmentId ?? connectedEnvironmentIds[0] ?? null;
  const isOnline =
    targetEnvironmentId !== null && connectedEnvironmentIds.includes(targetEnvironmentId);
  const canReadMetrics = useEnvironmentScope(targetEnvironmentId, AuthOrchestrationReadScope);
  const [reading, setReading] = useState<HostMetricsReading | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host system-metrics SSE stream with credential-recovery retries and legacy polling fallback
  useEffect(() => {
    if (!isOnline || !canReadMetrics || targetEnvironmentId === null) {
      return;
    }

    let disposed = false;
    let usePollingFallback = false;
    let authBlocked = false;
    let authFailureCount = 0;
    let lastAuthFailureAtMs: number | null = null;
    let retryDelayMs = SSE_INITIAL_RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;
    let lastPreparedFingerprint = readPreparedConnectionFingerprint(
      readPreparedConnection(targetEnvironmentId),
    );

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const abortInFlight = () => {
      if (activeController !== null) {
        activeController.abort();
        activeController = null;
      }
    };

    const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

    const resetAuthState = () => {
      authBlocked = false;
      authFailureCount = 0;
      lastAuthFailureAtMs = null;
    };

    const markAuthBlocked = () => {
      authBlocked = true;
      authFailureCount += 1;
      lastAuthFailureAtMs = Date.now();
      clearTimer();
      abortInFlight();
      setReading(null);
    };

    const scheduleRun = (delayMs: number) => {
      if (disposed || authBlocked || (usePollingFallback && isHidden())) return;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (usePollingFallback) {
          void pollOnce();
        } else {
          void connectStream();
        }
      }, delayMs);
    };

    const recoverFromAuthFailure = () => {
      if (disposed || !authBlocked) return;
      const backoffMs = Math.min(
        AUTH_RETRY_MAX_MS,
        AUTH_RETRY_INITIAL_MS * 2 ** Math.max(0, authFailureCount - 1),
      );
      const elapsedMs = lastAuthFailureAtMs === null ? backoffMs : Date.now() - lastAuthFailureAtMs;
      const delayMs =
        authFailureCount === 1
          ? AUTH_RECOVERY_DEBOUNCE_MS
          : Math.max(AUTH_RECOVERY_DEBOUNCE_MS, backoffMs - elapsedMs);
      authBlocked = false;
      scheduleRun(delayMs);
    };

    const pollOnce = async () => {
      if (disposed || authBlocked || isHidden()) return;
      abortInFlight();
      const controller = new AbortController();
      activeController = controller;
      const result = await fetchSystemMetrics({
        environmentId: targetEnvironmentId,
        summary: true,
        signal: controller.signal,
      });
      if (activeController === controller) {
        activeController = null;
      }
      if (disposed || controller.signal.aborted || authBlocked) return;
      if (result.ok) {
        resetAuthState();
        setReading({ environmentId: targetEnvironmentId, snapshot: result.data.snapshot });
        scheduleRun(HOST_STATUS_POLL_INTERVAL_MS);
        return;
      }
      if (result.status === 401 || result.status === 403) {
        markAuthBlocked();
        return;
      }
      setReading(null);
      scheduleRun(HOST_STATUS_POLL_INTERVAL_MS);
    };

    const connectStream = async () => {
      if (disposed || authBlocked || usePollingFallback) return;
      clearTimer();
      abortInFlight();
      const controller = new AbortController();
      activeController = controller;
      try {
        const status = await consumeCustomEvents({
          environmentId: targetEnvironmentId,
          topic: "system-metrics",
          signal: controller.signal,
          onMessage(payload) {
            if (disposed || controller.signal.aborted) return;
            const parsed = parseSystemMetricsPayload(payload);
            if (!parsed) return;
            retryDelayMs = SSE_INITIAL_RETRY_MS;
            resetAuthState();
            setReading({ environmentId: targetEnvironmentId, snapshot: parsed.snapshot });
          },
        });
        if (activeController === controller) {
          activeController = null;
        }
        if (disposed || controller.signal.aborted) return;
        if (status === 401 || status === 403) {
          markAuthBlocked();
          return;
        }
        if (status === 404 || status === 405) {
          usePollingFallback = true;
          if (!isHidden()) {
            void pollOnce();
          }
          return;
        }
      } catch {
        if (activeController === controller) {
          activeController = null;
        }
        if (disposed || controller.signal.aborted || authBlocked) return;
      }
      const delay = retryDelayMs;
      retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
      scheduleRun(delay);
    };

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvironmentId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastPreparedFingerprint = "none";
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const changed = nextFingerprint !== lastPreparedFingerprint;
        lastPreparedFingerprint = nextFingerprint;
        if (changed) {
          recoverFromAuthFailure();
        }
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvironmentId),
      (session) => {
        if (sessionHasScope(session, AuthOrchestrationReadScope)) {
          recoverFromAuthFailure();
        }
      },
    );

    const handleVisibilityChange = () => {
      if (disposed || !usePollingFallback) return;
      if (isHidden()) {
        clearTimer();
        abortInFlight();
        return;
      }
      if (!authBlocked) {
        void pollOnce();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    void connectStream();

    return () => {
      disposed = true;
      clearTimer();
      abortInFlight();
      unsubPrepared();
      unsubSession();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [canReadMetrics, isOnline, targetEnvironmentId]);

  const activeSnapshot =
    isOnline && canReadMetrics && reading !== null && reading.environmentId === targetEnvironmentId
      ? reading.snapshot
      : null;
  const statusLabel = isOnline ? text("Host online") : text("Host offline");
  const metricsSummary = activeSnapshot
    ? [
        text("CPU {percent}%", { percent: Math.round(activeSnapshot.cpu.usagePercent) }),
        text("Memory {percent}%", { percent: Math.round(activeSnapshot.memory.usagePercent) }),
        ...(activeSnapshot.gpu
          ? [
              activeSnapshot.gpu.temperatureC !== null &&
              Number.isFinite(activeSnapshot.gpu.temperatureC)
                ? text("GPU {temperature}°C", {
                    temperature: Math.round(activeSnapshot.gpu.temperatureC),
                  })
                : text("GPU {percent}%", {
                    percent: Math.round(activeSnapshot.gpu.utilizationPercent),
                  }),
            ]
          : []),
      ].join(" · ")
    : null;
  return (
    <Link
      to="/metrics"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className="shell-host-cpu"
      data-host-online={isOnline ? "true" : "false"}
      aria-label={gt("Open host performance ({summary})", {
        summary: [statusLabel, metricsSummary].filter(Boolean).join(" · "),
      })}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          isOnline ? "bg-(--glimmer-ok)" : "bg-(--glimmer-t4)",
        )}
      />
      <span>{statusLabel}</span>
      {metricsSummary ? <span data-slot="sidebar-host-metrics">{metricsSummary}</span> : null}
    </Link>
  );
}
