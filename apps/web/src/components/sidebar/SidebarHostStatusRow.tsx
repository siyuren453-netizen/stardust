import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { fetchSystemMetrics, type SystemMetricsSnapshot } from "../../custom/systemMetricsClient";
import { cn } from "../../lib/utils";
import { useUiText } from "../../i18n/useUiText";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useSidebar } from "../ui/sidebar";

const HOST_STATUS_POLL_INTERVAL_MS = 15_000;

interface HostMetricsReading {
  readonly environmentId: EnvironmentId;
  readonly snapshot: SystemMetricsSnapshot;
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host telemetry via fetchSystemMetrics while connected and visible, tearing down timers and abort controllers on hide/unmount
  useEffect(() => {
    if (!isOnline || !canReadMetrics || targetEnvironmentId === null) {
      return;
    }

    let disposed = false;
    let authBlocked = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;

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

    const scheduleNext = () => {
      if (disposed || authBlocked || isHidden()) return;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void pollOnce();
      }, HOST_STATUS_POLL_INTERVAL_MS);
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
      if (disposed || controller.signal.aborted) return;
      if (result.ok) {
        setReading({ environmentId: targetEnvironmentId, snapshot: result.data.snapshot });
        scheduleNext();
        return;
      }
      setReading(null);
      if (result.status === 401 || result.status === 403) {
        authBlocked = true;
        return;
      }
      scheduleNext();
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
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

    if (!isHidden()) {
      void pollOnce();
    }

    return () => {
      disposed = true;
      clearTimer();
      abortInFlight();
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
