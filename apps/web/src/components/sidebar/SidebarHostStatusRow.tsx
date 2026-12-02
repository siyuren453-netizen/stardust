import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { fetchSystemMetrics, type SystemMetricsSnapshot } from "../../custom/systemMetricsClient";
import { cn } from "../../lib/utils";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useSidebar, useSidebarVisibility } from "../ui/sidebar";

const HOST_STATUS_POLL_INTERVAL_MS = 15_000;

interface HostMetricsReading {
  readonly environmentId: EnvironmentId;
  readonly snapshot: SystemMetricsSnapshot;
}

function formatHostMetricsSummary(snapshot: SystemMetricsSnapshot): string {
  const cpuPercent = Math.max(0, Math.min(100, Math.round(snapshot.cpu.usagePercent)));
  if (snapshot.gpu !== null) {
    if (snapshot.gpu.temperatureC !== null && Number.isFinite(snapshot.gpu.temperatureC)) {
      return `CPU ${cpuPercent}% · GPU ${Math.round(snapshot.gpu.temperatureC)}°C`;
    }
    const gpuPercent = Math.max(0, Math.min(100, Math.round(snapshot.gpu.utilizationPercent)));
    return `CPU ${cpuPercent}% · GPU ${gpuPercent}%`;
  }
  const memoryPercent = Math.max(0, Math.min(100, Math.round(snapshot.memory.usagePercent)));
  return `CPU ${cpuPercent}% · RAM ${memoryPercent}%`;
}

export function SidebarHostStatusRow() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const isSidebarVisible = useSidebarVisibility();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const targetEnvironmentId = primaryEnvironmentId ?? connectedEnvironmentIds[0] ?? null;
  const isOnline = connectedEnvironmentIds.length > 0 && targetEnvironmentId !== null;
  const canReadMetrics = useEnvironmentScope(targetEnvironmentId, AuthOrchestrationReadScope);
  const [reading, setReading] = useState<HostMetricsReading | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host telemetry via fetchSystemMetrics while connected and visible, tearing down timers and abort controllers on hide/unmount
  useEffect(() => {
    if (!isSidebarVisible || !isOnline || !canReadMetrics || targetEnvironmentId === null) {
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
  }, [canReadMetrics, isOnline, isSidebarVisible, targetEnvironmentId]);

  const activeSnapshot =
    isOnline && reading !== null && reading.environmentId === targetEnvironmentId
      ? reading.snapshot
      : null;
  const metricsSummary = activeSnapshot !== null ? formatHostMetricsSummary(activeSnapshot) : null;
  const statusLabel = isOnline ? gt("Host online") : gt("Host offline");

  return (
    <Link
      to="/metrics"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      aria-label={
        metricsSummary
          ? gt("Open host performance ({summary})", { summary: metricsSummary })
          : gt("Open host performance")
      }
      data-slot="sidebar-host-status-row"
      data-host-online={isOnline ? "true" : "false"}
      className="flex h-6 w-full min-w-0 items-center justify-between gap-2 rounded-md px-1 text-2xs leading-none text-(--glimmer-t3) outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            isOnline ? "bg-(--glimmer-ok)" : "bg-(--glimmer-t4)",
          )}
        />
        <span className="truncate">{statusLabel}</span>
      </span>
      {metricsSummary ? (
        <span
          data-slot="sidebar-host-metrics"
          className="glimmer-num min-w-0 truncate text-right tabular-nums"
        >
          {metricsSummary}
        </span>
      ) : null}
    </Link>
  );
}
