import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CpuIcon,
  GaugeIcon,
  HardDriveIcon,
  MemoryStickIcon,
  MonitorIcon,
  NetworkIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  ThermometerIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { isElectron } from "../env";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { HeavyLoadQueueMetricsCard } from "./HeavyLoadQueueSettingsCard";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import {
  buildSparklinePaths,
  fetchSystemMetrics,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatSampleClockTime,
  formatTemperature,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
  subscribeSystemMetrics,
  type SystemDiskMetrics,
  type SystemMetricsConnectionState,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type SystemProcessMetrics,
  type TemperatureSeverity,
} from "./systemMetricsClient";

const CHART_WIDTH = 360;
const CHART_HEIGHT = 128;
const CHART_PADDING = 6;

function resolveTemperatureBadgeVariant(
  severity: TemperatureSeverity,
): "success" | "warning" | "error" {
  if (severity === "critical") return "error";
  if (severity === "warning") return "warning";
  return "success";
}

function ProgressMeter({
  percent,
  tone = "primary",
}: {
  readonly percent: number;
  readonly tone?: "primary" | "info" | "warning" | "critical" | "success" | undefined;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const barClass =
    tone === "critical"
      ? "bg-destructive"
      : tone === "warning"
        ? "bg-warning"
        : tone === "info"
          ? "bg-info"
          : tone === "success"
            ? "bg-success"
            : "bg-primary";

  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/80">
      <div
        className={cn("h-full rounded-full transition-[width] duration-200 ease-out", barClass)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

function ComputeHistoryChart({
  history,
  hasGpu,
  title,
  waitingLabel,
  cpuLabel,
  memoryLabel,
  gpuLabel,
}: {
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly hasGpu: boolean;
  readonly title: string;
  readonly waitingLabel: string;
  readonly cpuLabel: string;
  readonly memoryLabel: string;
  readonly gpuLabel: string;
}) {
  const cpuSeries = buildSparklinePaths({
    values: history.map((point) => point.cpuPercent),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: 100,
  });
  const memSeries = buildSparklinePaths({
    values: history.map((point) => point.memoryPercent),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: 100,
  });
  const gpuSeries = hasGpu
    ? buildSparklinePaths({
        values: history.map((point) => point.gpuPercent),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: 100,
      })
    : null;

  const latest = history[history.length - 1];
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ActivityIcon aria-hidden className="size-4 shrink-0 text-primary" />
          <h2 className="text-xs font-semibold text-foreground sm:text-sm">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-primary" />
            <span>
              {cpuLabel} {latest ? formatPercent(latest.cpuPercent) : "--"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-info" />
            <span>
              {memoryLabel} {latest ? formatPercent(latest.memoryPercent) : "--"}
            </span>
          </span>
          {hasGpu ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-warning" />
              <span>
                {gpuLabel}{" "}
                {latest && latest.gpuPercent !== null ? formatPercent(latest.gpuPercent) : "--"}
              </span>
            </span>
          ) : null}
        </div>
      </div>

      {history.length === 0 ? (
        <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-border/60 bg-background/40 text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative h-32 w-full overflow-hidden rounded-lg border border-border/50 bg-background/55">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            className="size-full"
            role="img"
            aria-label={title}
          >
            <line
              x1={CHART_PADDING}
              y1={CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_PADDING}
              className="stroke-border/55"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={CHART_PADDING}
              y1={midY}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={midY}
              className="stroke-border/55"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              className="stroke-border/65"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />

            {memSeries.areaPath ? <path d={memSeries.areaPath} className="fill-info/10" /> : null}
            {cpuSeries.areaPath ? (
              <path d={cpuSeries.areaPath} className="fill-primary/14" />
            ) : null}
            {gpuSeries?.areaPath ? (
              <path d={gpuSeries.areaPath} className="fill-warning/10" />
            ) : null}

            {memSeries.linePath ? (
              <path
                d={memSeries.linePath}
                fill="none"
                className="stroke-info"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {gpuSeries?.linePath ? (
              <path
                d={gpuSeries.linePath}
                fill="none"
                className="stroke-warning"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {cpuSeries.linePath ? (
              <path
                d={cpuSeries.linePath}
                fill="none"
                className="stroke-primary"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          <div className="pointer-events-none absolute top-1.5 right-2 text-3xs text-muted-foreground/75 tabular-nums">
            100%
          </div>
          <div className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-3xs text-muted-foreground/65 tabular-nums">
            50%
          </div>
        </div>
      )}
    </section>
  );
}

function NetworkHistoryChart({
  history,
  title,
  waitingLabel,
  downLabel,
  upLabel,
  peakLabel,
}: {
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly title: string;
  readonly waitingLabel: string;
  readonly downLabel: string;
  readonly upLabel: string;
  readonly peakLabel: (peak: string) => string;
}) {
  let maxSpeed = 1024;
  for (const point of history) {
    if (point.rxBytesPerSec > maxSpeed) maxSpeed = point.rxBytesPerSec;
    if (point.txBytesPerSec > maxSpeed) maxSpeed = point.txBytesPerSec;
  }
  const scaleMax = Math.ceil(maxSpeed * 1.15);

  const rxSeries = buildSparklinePaths({
    values: history.map((point) => point.rxBytesPerSec),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: scaleMax,
  });
  const txSeries = buildSparklinePaths({
    values: history.map((point) => point.txBytesPerSec),
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
    padding: CHART_PADDING,
    maxValue: scaleMax,
  });

  const latest = history[history.length - 1];
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <NetworkIcon aria-hidden className="size-4 shrink-0 text-success" />
          <h2 className="text-xs font-semibold text-foreground sm:text-sm">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-success" />
            <span>
              {downLabel} {latest ? formatNetworkSpeed(latest.rxBytesPerSec) : "--"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-info" />
            <span>
              {upLabel} {latest ? formatNetworkSpeed(latest.txBytesPerSec) : "--"}
            </span>
          </span>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-border/60 bg-background/40 text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative h-32 w-full overflow-hidden rounded-lg border border-border/50 bg-background/55">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            className="size-full"
            role="img"
            aria-label={title}
          >
            <line
              x1={CHART_PADDING}
              y1={midY}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={midY}
              className="stroke-border/55"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              className="stroke-border/65"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />

            {rxSeries.areaPath ? <path d={rxSeries.areaPath} className="fill-success/14" /> : null}
            {txSeries.areaPath ? <path d={txSeries.areaPath} className="fill-info/12" /> : null}
            {txSeries.linePath ? (
              <path
                d={txSeries.linePath}
                fill="none"
                className="stroke-info"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {rxSeries.linePath ? (
              <path
                d={rxSeries.linePath}
                fill="none"
                className="stroke-success"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          <div className="pointer-events-none absolute top-1.5 right-2 text-3xs text-muted-foreground/75 tabular-nums">
            {peakLabel(formatNetworkSpeed(scaleMax))}
          </div>
        </div>
      )}
    </section>
  );
}

function TemperatureHistoryChart({
  history,
  hasCpuTemp,
  hasGpuTemp,
  title,
  waitingLabel,
  cpuLabel,
  gpuLabel,
}: {
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly hasCpuTemp: boolean;
  readonly hasGpuTemp: boolean;
  readonly title: string;
  readonly waitingLabel: string;
  readonly cpuLabel: string;
  readonly gpuLabel: string;
}) {
  let peakTemp = 100;
  for (const point of history) {
    if (point.cpuTempC !== null && point.cpuTempC > peakTemp) peakTemp = point.cpuTempC;
    if (point.gpuTempC !== null && point.gpuTempC > peakTemp) peakTemp = point.gpuTempC;
  }
  const scaleMax = peakTemp > 100 ? Math.ceil(peakTemp / 10) * 10 : 100;
  const scaleMid = Math.round(scaleMax / 2);

  const cpuSeries = hasCpuTemp
    ? buildSparklinePaths({
        values: history.map((point) => point.cpuTempC),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: scaleMax,
      })
    : null;
  const gpuSeries = hasGpuTemp
    ? buildSparklinePaths({
        values: history.map((point) => point.gpuTempC),
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        padding: CHART_PADDING,
        maxValue: scaleMax,
      })
    : null;

  const latest = history[history.length - 1];
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ThermometerIcon aria-hidden className="size-4 shrink-0 text-warning" />
          <h2 className="text-xs font-semibold text-foreground sm:text-sm">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground tabular-nums">
          {hasCpuTemp ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-primary" />
              <span>
                {cpuLabel} {formatTemperature(latest?.cpuTempC ?? null)}
              </span>
            </span>
          ) : null}
          {hasGpuTemp ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-warning" />
              <span>
                {gpuLabel} {formatTemperature(latest?.gpuTempC ?? null)}
              </span>
            </span>
          ) : null}
        </div>
      </div>

      {history.length === 0 ? (
        <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-border/60 bg-background/40 text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative h-32 w-full overflow-hidden rounded-lg border border-border/50 bg-background/55">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            className="size-full"
            role="img"
            aria-label={title}
          >
            <line
              x1={CHART_PADDING}
              y1={CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_PADDING}
              className="stroke-border/55"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={CHART_PADDING}
              y1={midY}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={midY}
              className="stroke-border/55"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={CHART_PADDING}
              y1={CHART_HEIGHT - CHART_PADDING}
              x2={CHART_WIDTH - CHART_PADDING}
              y2={CHART_HEIGHT - CHART_PADDING}
              className="stroke-border/65"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />

            {gpuSeries?.areaPath ? (
              <path d={gpuSeries.areaPath} className="fill-warning/12" />
            ) : null}
            {cpuSeries?.areaPath ? (
              <path d={cpuSeries.areaPath} className="fill-primary/14" />
            ) : null}

            {gpuSeries?.linePath ? (
              <path
                d={gpuSeries.linePath}
                fill="none"
                className="stroke-warning"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {cpuSeries?.linePath ? (
              <path
                d={cpuSeries.linePath}
                fill="none"
                className="stroke-primary"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          <div className="pointer-events-none absolute top-1.5 right-2 text-3xs text-muted-foreground/75 tabular-nums">
            {scaleMax}°C
          </div>
          <div className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-3xs text-muted-foreground/65 tabular-nums">
            {scaleMid}°C
          </div>
        </div>
      )}
    </section>
  );
}

function DiskRow({
  disk,
  freeLabel,
  usedLabel,
}: {
  readonly disk: SystemDiskMetrics;
  readonly freeLabel: string;
  readonly usedLabel: string;
}) {
  const severity = resolveDiskSeverity(disk.usagePercent);
  const meterTone =
    severity === "critical" ? "critical" : severity === "warning" ? "warning" : "primary";
  const badgeVariant =
    severity === "critical" ? "error" : severity === "warning" ? "warning" : "secondary";

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HardDriveIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="font-mono text-xs font-semibold text-foreground">{disk.mount}</span>
          {disk.label ? (
            <span className="truncate text-xs text-muted-foreground">{disk.label}</span>
          ) : null}
        </div>
        <Badge variant={badgeVariant} size="sm" className="shrink-0">
          <span className="tabular-nums">{formatPercent(disk.usagePercent)}</span>
        </Badge>
      </div>
      <ProgressMeter percent={disk.usagePercent} tone={meterTone} />
      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
        <span>{freeLabel}</span>
        <span>{usedLabel}</span>
      </div>
    </div>
  );
}

function ProcessRow({
  processItem,
  glimmerBadgeLabel,
}: {
  readonly processItem: SystemProcessMetrics;
  readonly glimmerBadgeLabel: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_4.5rem]",
        processItem.isGlimmer ? "bg-primary/6" : undefined,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium text-foreground">{processItem.name}</span>
        {processItem.isGlimmer ? (
          <Badge variant="info" size="sm" className="shrink-0">
            {glimmerBadgeLabel}
          </Badge>
        ) : null}
      </div>
      <span className="hidden text-right font-mono text-2xs text-muted-foreground tabular-nums sm:block">
        {processItem.pid}
      </span>
      <span className="text-right font-mono text-foreground tabular-nums">
        {formatMetricBytes(processItem.memoryBytes)}
      </span>
      <span className="text-right font-mono text-muted-foreground tabular-nums">
        {formatPercent(processItem.cpuPercent)}
      </span>
    </div>
  );
}

export function SystemMetricsPage() {
  const { locale, t } = useSystemMetricsText();
  const navigateToMainApp = useNavigateToMainApp();

  const [payload, setPayload] = useState<SystemMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionState, setConnectionState] =
    useState<SystemMetricsConnectionState>("connecting");

  const manualAbortRef = useRef<AbortController | null>(null);

  const handleManualRefresh = useStableCallback(async () => {
    manualAbortRef.current?.abort();
    const controller = new AbortController();
    manualAbortRef.current = controller;
    setRefreshing(true);

    const result = await fetchSystemMetrics({
      forceRefresh: true,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;

    if (result.ok) {
      setPayload(result.data);
      setErrorMessage(null);
      setLoading(false);
    } else if (!result.aborted) {
      setErrorMessage(result.error);
      setLoading(false);
    }
    if (manualAbortRef.current === controller) {
      setRefreshing(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to authenticated on-demand SSE metrics stream when active and tears down immediately when paused or unmounted so the server stops sampling.
  useEffect(() => {
    if (paused) {
      return;
    }

    const unsubscribe = subscribeSystemMetrics({
      onSnapshot: (next) => {
        setPayload(next);
        setErrorMessage(null);
        setLoading(false);
      },
      onStateChange: setConnectionState,
      onError: (message) => {
        setErrorMessage(message);
        setLoading(false);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [paused]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Aborts any pending manual refresh request when leaving the page.
  useEffect(() => {
    return () => {
      manualAbortRef.current?.abort();
    };
  }, []);

  const snapshot = payload?.snapshot ?? null;
  const history = payload?.history ?? [];
  const effectiveConnectionState: SystemMetricsConnectionState = paused
    ? "paused"
    : connectionState;

  const statusDotClass =
    effectiveConnectionState === "live"
      ? "bg-success"
      : effectiveConnectionState === "polling"
        ? "bg-info"
        : effectiveConnectionState === "reconnecting"
          ? "bg-warning"
          : "bg-muted-foreground/50";

  const statusLabel =
    effectiveConnectionState === "live"
      ? t("Status live")
      : effectiveConnectionState === "polling"
        ? t("Status polling")
        : effectiveConnectionState === "reconnecting"
          ? t("Status reconnecting")
          : effectiveConnectionState === "paused"
            ? t("Status paused")
            : effectiveConnectionState === "hidden"
              ? t("Status hidden")
              : t("Status connecting");

  const cpuTone =
    snapshot && snapshot.cpu.usagePercent > 90
      ? "critical"
      : snapshot && snapshot.cpu.usagePercent > 75
        ? "warning"
        : "primary";

  const memTone =
    snapshot && snapshot.memory.usagePercent > 90
      ? "critical"
      : snapshot && snapshot.memory.usagePercent > 80
        ? "warning"
        : "info";

  const gpuTone =
    snapshot?.gpu && snapshot.gpu.utilizationPercent > 90
      ? "critical"
      : snapshot?.gpu && snapshot.gpu.utilizationPercent > 75
        ? "warning"
        : "warning";

  const cpuTempSeverity = resolveTemperatureSeverity(snapshot?.cpu.temperatureC ?? null, "cpu");
  const gpuTempSeverity = resolveTemperatureSeverity(snapshot?.gpu?.temperatureC ?? null, "gpu");

  const hasGpuHistory =
    snapshot?.gpu !== null || history.some((point) => point.gpuPercent !== null);
  const hasCpuTemp =
    (snapshot !== null && snapshot.cpu.temperatureC !== null) ||
    history.some((point) => point.cpuTempC !== null);
  const hasGpuTemp =
    (snapshot?.gpu !== null && snapshot?.gpu !== undefined && snapshot.gpu.temperatureC !== null) ||
    history.some((point) => point.gpuTempC !== null);
  const hasTemperatureData = hasCpuTemp || hasGpuTemp;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="gap-2 border-b border-border/60 bg-card/45 sm:gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <GaugeIcon aria-hidden className="size-4 shrink-0 text-primary" />
              <h1 className="truncate text-sm font-semibold text-foreground">
                {t("System metrics")}
              </h1>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-2xs text-muted-foreground">
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)} />
              <span className="hidden sm:inline">{statusLabel}</span>
            </span>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <Button
              size="xs"
              variant={paused ? "default" : "ghost-muted"}
              aria-label={paused ? t("Resume") : t("Pause")}
              onClick={() => setPaused((current) => !current)}
            >
              {paused ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
              <span className="hidden sm:inline">{paused ? t("Resume") : t("Pause")}</span>
            </Button>

            <Button
              size="xs"
              variant="ghost-muted"
              disabled={refreshing}
              aria-label={t("Refresh")}
              onClick={() => void handleManualRefresh()}
            >
              {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon aria-hidden />}
              <span className="hidden sm:inline">{t("Refresh")}</span>
            </Button>

            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={t("Close system metrics")}
              onClick={() => void navigateToMainApp()}
            >
              <XIcon aria-hidden />
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 sm:px-5 sm:py-5">
            {paused ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/45 px-3.5 py-2.5 text-xs text-muted-foreground">
                <span>{t("Paused notice")}</span>
                <Button size="xs" variant="outline" onClick={() => setPaused(false)}>
                  <PlayIcon aria-hidden />
                  <span>{t("Resume")}</span>
                </Button>
              </div>
            ) : null}

            {errorMessage ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive-foreground">
                <span>{errorMessage}</span>
                <Button size="xs" variant="outline" onClick={() => void handleManualRefresh()}>
                  {t("Retry")}
                </Button>
              </div>
            ) : null}

            {loading && !snapshot ? (
              <div className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-xl border border-border/60 bg-card/45 p-8 text-center">
                <Spinner size="md" tone="muted" />
                <p className="text-sm text-muted-foreground">{t("Loading metrics")}</p>
              </div>
            ) : snapshot ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-2xs text-muted-foreground">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <MonitorIcon aria-hidden className="size-3.5 text-muted-foreground" />
                      <span>{snapshot.hostname || t("Host fallback")}</span>
                    </span>
                    <Badge variant="outline" size="sm">
                      {formatPlatformLabel(snapshot.platform, locale)}
                    </Badge>
                    <span>
                      {t("Host uptime", {
                        uptime: formatHostUptime(snapshot.uptimeSec, locale),
                      })}
                    </span>
                  </div>
                  <span className="tabular-nums">
                    {t("Last updated", { time: formatSampleClockTime(snapshot.sampledAt) })}
                  </span>
                </div>

                {/* Core KPI Grid: 2x2 on narrow mobile web, 4-col on wide screens */}
                <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {/* CPU Card */}
                  <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-muted-foreground">
                        {t("CPU title")}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {snapshot.cpu.temperatureC !== null ? (
                          <Badge
                            variant={resolveTemperatureBadgeVariant(cpuTempSeverity)}
                            size="sm"
                            className="shrink-0"
                          >
                            <ThermometerIcon aria-hidden />
                            <span className="tabular-nums">
                              {snapshot.cpu.temperatureSource === "thermal_zone"
                                ? t("Thermal zone temp", {
                                    temp: formatTemperature(snapshot.cpu.temperatureC),
                                  })
                                : formatTemperature(snapshot.cpu.temperatureC)}
                            </span>
                          </Badge>
                        ) : null}
                        <CpuIcon aria-hidden className="size-4 shrink-0 text-primary" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                        {formatPercent(snapshot.cpu.usagePercent)}
                      </p>
                      <ProgressMeter percent={snapshot.cpu.usagePercent} tone={cpuTone} />
                    </div>
                    <div className="space-y-0.5 text-2xs text-muted-foreground">
                      <p className="truncate text-foreground/85">{snapshot.cpu.model}</p>
                      <p className="tabular-nums">
                        {snapshot.cpu.physicalCores
                          ? t("CPU cores detail", {
                              physical: snapshot.cpu.physicalCores,
                              logical: snapshot.cpu.logicalCores,
                            })
                          : t("CPU logical only", { logical: snapshot.cpu.logicalCores })}
                      </p>
                    </div>
                  </div>

                  {/* Memory + Glimmer Footprint Card */}
                  <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-muted-foreground">
                        {t("Memory title")}
                      </span>
                      <MemoryStickIcon aria-hidden className="size-4 shrink-0 text-info" />
                    </div>
                    <div className="space-y-2">
                      <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                        {formatPercent(snapshot.memory.usagePercent)}
                      </p>
                      <ProgressMeter percent={snapshot.memory.usagePercent} tone={memTone} />
                    </div>
                    <div className="space-y-1 text-2xs text-muted-foreground">
                      <p className="truncate tabular-nums">
                        {t("Memory used detail", {
                          used: formatMetricBytes(snapshot.memory.usedBytes),
                          total: formatMetricBytes(snapshot.memory.totalBytes),
                        })}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="info" size="sm" className="max-w-full">
                          <span className="truncate tabular-nums">
                            {t("Glimmer footprint", {
                              size: formatMetricBytes(snapshot.memory.glimmerBytes),
                            })}
                          </span>
                        </Badge>
                        <span className="tabular-nums">
                          {t("Glimmer processes", {
                            count: snapshot.memory.glimmerProcessCount,
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* GPU Card */}
                  <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-muted-foreground">
                        {t("GPU title")}
                      </span>
                      {snapshot.gpu !== null && snapshot.gpu.temperatureC !== null ? (
                        <Badge
                          variant={resolveTemperatureBadgeVariant(gpuTempSeverity)}
                          size="sm"
                          className="shrink-0"
                        >
                          <ThermometerIcon aria-hidden />
                          <span className="tabular-nums">
                            {formatTemperature(snapshot.gpu.temperatureC)}
                          </span>
                        </Badge>
                      ) : (
                        <GaugeIcon aria-hidden className="size-4 shrink-0 text-warning" />
                      )}
                    </div>
                    {snapshot.gpu ? (
                      <>
                        <div className="space-y-2">
                          <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                            {formatPercent(snapshot.gpu.utilizationPercent)}
                          </p>
                          <ProgressMeter percent={snapshot.gpu.utilizationPercent} tone={gpuTone} />
                        </div>
                        <div className="space-y-0.5 text-2xs text-muted-foreground">
                          <p className="truncate text-foreground/85">{snapshot.gpu.name}</p>
                          <p className="truncate tabular-nums">
                            {t("GPU vram detail", {
                              used: formatMetricBytes(snapshot.gpu.memoryUsedBytes),
                              total: formatMetricBytes(snapshot.gpu.memoryTotalBytes),
                            })}{" "}
                            ({formatPercent(snapshot.gpu.memoryUsagePercent)})
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-1 flex-col justify-center gap-1 py-2">
                        <p className="text-xs font-medium text-foreground/85">
                          {t("GPU unavailable title")}
                        </p>
                        <p className="text-2xs text-muted-foreground">
                          {t("GPU unavailable hint")}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Live Network Card */}
                  <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-muted-foreground">
                        {t("Network title")}
                      </span>
                      <NetworkIcon aria-hidden className="size-4 shrink-0 text-success" />
                    </div>
                    <div className="space-y-1.5 tabular-nums">
                      <div className="flex items-baseline justify-between gap-1.5">
                        <span className="inline-flex min-w-0 items-center gap-1 text-2xs text-success">
                          <ArrowDownIcon aria-hidden className="size-3 shrink-0" />
                          <span className="truncate">{t("Network download")}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-sm font-semibold text-foreground sm:text-base">
                          {formatNetworkSpeed(snapshot.network.rxBytesPerSec)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1.5">
                        <span className="inline-flex min-w-0 items-center gap-1 text-2xs text-info">
                          <ArrowUpIcon aria-hidden className="size-3 shrink-0" />
                          <span className="truncate">{t("Network upload")}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-sm font-medium text-foreground/90 sm:text-base">
                          {formatNetworkSpeed(snapshot.network.txBytesPerSec)}
                        </span>
                      </div>
                    </div>
                    <p className="truncate text-2xs text-muted-foreground tabular-nums">
                      {t("Network totals", {
                        rx: formatMetricBytes(snapshot.network.totalRxBytes),
                        tx: formatMetricBytes(snapshot.network.totalTxBytes),
                      })}
                    </p>
                  </div>
                </section>

                <HeavyLoadQueueMetricsCard />

                {/* 60-Second Rolling History Charts */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <ComputeHistoryChart
                    history={history}
                    hasGpu={hasGpuHistory}
                    title={t("Compute chart title")}
                    waitingLabel={t("Chart waiting")}
                    cpuLabel={t("Chart legend CPU")}
                    memoryLabel={t("Chart legend Memory")}
                    gpuLabel={t("Chart legend GPU")}
                  />
                  <NetworkHistoryChart
                    history={history}
                    title={t("Network chart title")}
                    waitingLabel={t("Chart waiting")}
                    downLabel={t("Chart legend Down")}
                    upLabel={t("Chart legend Up")}
                    peakLabel={(value) => t("Chart peak", { value })}
                  />
                </div>

                {hasTemperatureData ? (
                  <TemperatureHistoryChart
                    history={history}
                    hasCpuTemp={hasCpuTemp}
                    hasGpuTemp={hasGpuTemp}
                    title={t("Temperature chart title")}
                    waitingLabel={t("Chart waiting")}
                    cpuLabel={t("Chart legend CPU")}
                    gpuLabel={t("Chart legend GPU")}
                  />
                ) : null}

                {/* Local Disks */}
                <section className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <HardDriveIcon aria-hidden className="size-4 shrink-0 text-primary" />
                      <h2 className="text-xs font-semibold text-foreground sm:text-sm">
                        {t("Disks title")}
                      </h2>
                    </div>
                    <span className="text-2xs text-muted-foreground tabular-nums">
                      {t("Disks count", { count: snapshot.disks.length })}
                    </span>
                  </div>
                  {snapshot.disks.length === 0 ? (
                    <p className="py-2 text-xs text-muted-foreground">{t("Disks empty")}</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {snapshot.disks.map((disk) => (
                        <DiskRow
                          key={disk.mount}
                          disk={disk}
                          freeLabel={t("Disk free detail", {
                            free: formatMetricBytes(disk.freeBytes),
                          })}
                          usedLabel={t("Disk used detail", {
                            used: formatMetricBytes(disk.usedBytes),
                            total: formatMetricBytes(disk.totalBytes),
                          })}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {/* Top 8 Processes */}
                <section className="flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card/55">
                  <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3.5 py-3 sm:px-4">
                    <h2 className="text-xs font-semibold text-foreground sm:text-sm">
                      {t("Top processes title")}
                    </h2>
                    <span className="text-2xs text-muted-foreground tabular-nums">
                      {t("Glimmer footprint", {
                        size: formatMetricBytes(snapshot.memory.glimmerBytes),
                      })}
                    </span>
                  </div>

                  {snapshot.topProcesses.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                      {t("Processes empty")}
                    </p>
                  ) : (
                    <div className="divide-y divide-border/50">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 bg-muted/35 px-3 py-1.5 text-2xs font-medium text-muted-foreground sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_4.5rem]">
                        <span>{t("Col process")}</span>
                        <span className="hidden text-right sm:block">{t("Col pid")}</span>
                        <span className="text-right">{t("Col memory")}</span>
                        <span className="text-right">{t("Col cpu")}</span>
                      </div>
                      {snapshot.topProcesses.map((proc) => (
                        <ProcessRow
                          key={`${proc.pid}-${proc.name}`}
                          processItem={proc}
                          glimmerBadgeLabel={t("Glimmer badge")}
                        />
                      ))}
                    </div>
                  )}
                </section>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
