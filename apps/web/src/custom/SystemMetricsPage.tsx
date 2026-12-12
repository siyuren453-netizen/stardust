import type { EnvironmentId } from "@t3tools/contracts";
import { PauseIcon, PlayIcon, RefreshCwIcon, ServerIcon } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { isElectron } from "../env";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { HeavyLoadQueueMetricsCard } from "./HeavyLoadQueueSettingsCard";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import { useMultiHostEnvironments, type MultiHostEnvironmentTarget } from "./multiHostEnvironments";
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
} from "./systemMetricsClient";

const CHART_WIDTH = 460;
const CHART_HEIGHT = 124;
const CHART_PADDING = 4;

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- keeps compact chart scale and temperature prefix self-contained without touching shared i18n catalogs */
function formatScaleRangeCopy(locale: "zh-CN" | "en"): string {
  return locale === "zh-CN" ? "0 到 100%" : "0 to 100%";
}

function formatTemperatureDetailCopy(locale: "zh-CN" | "en", temp: string): string {
  return locale === "zh-CN" ? `温度 ${temp}` : `Temp ${temp}`;
}
/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

function ChartEndpointSvgDot({ x, y }: { readonly x: number; readonly y: number }) {
  const cx = `${(x / CHART_WIDTH) * 100}%`;
  const cy = `${(y / CHART_HEIGHT) * 100}%`;
  return (
    <svg
      aria-hidden="true"
      data-slot="chart-endpoint-dot"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      <circle cx={cx} cy={cy} r={6} className="fill-(--glimmer-lamp)/22" />
      <circle cx={cx} cy={cy} r={3.25} className="fill-(--glimmer-lamp)" />
    </svg>
  );
}

function splitNumberAndUnit(formatted: string): {
  readonly value: string;
  readonly unit: string;
} {
  const percentMatch = /^([0-9.]+)(%)$/.exec(formatted.trim());
  if (percentMatch) {
    return { value: percentMatch[1] ?? formatted, unit: percentMatch[2] ?? "" };
  }
  const spaceIndex = formatted.indexOf(" ");
  if (spaceIndex > 0) {
    return {
      value: formatted.slice(0, spaceIndex),
      unit: formatted.slice(spaceIndex + 1),
    };
  }
  return { value: formatted, unit: "" };
}

interface ChartEdgeTag {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly rawY: number;
}

function layoutChartTags(
  tags: readonly ChartEdgeTag[],
): readonly (ChartEdgeTag & { readonly y: number })[] {
  const minGap = 16;
  const minY = 10;
  const maxY = CHART_HEIGHT - 8;
  const sorted = [...tags]
    .sort((a, b) => a.rawY - b.rawY)
    .map((item) => ({
      ...item,
      y: Math.max(minY, Math.min(maxY, item.rawY)),
    }));

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const current = sorted[i]!;
    if (current.y - prev.y < minGap) {
      sorted[i] = { ...current, y: prev.y + minGap };
    }
  }
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const current = sorted[i]!;
    if (i === sorted.length - 1 && current.y > maxY) {
      sorted[i] = { ...current, y: maxY };
    } else if (i < sorted.length - 1) {
      const next = sorted[i + 1]!;
      if (next.y - current.y < minGap) {
        sorted[i] = { ...current, y: Math.max(minY, next.y - minGap) };
      }
    }
  }
  return sorted;
}

function SlimMeter({
  percent,
  hot = false,
}: {
  readonly percent: number;
  readonly hot?: boolean | undefined;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <span className="relative block h-[3px] w-full overflow-hidden rounded-full bg-foreground/12">
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-200 ease-out",
          hot ? "bg-(--glimmer-bad)" : "bg-foreground/82",
        )}
        style={{ width: `${clamped}%` }}
      />
    </span>
  );
}

function ComputeHistoryChart({
  history,
  hasGpu,
  title,
  scaleLabel,
  waitingLabel,
  cpuLabel,
  memoryLabel,
  gpuLabel,
}: {
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly hasGpu: boolean;
  readonly title: string;
  readonly scaleLabel: string;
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
  const rawTags: ChartEdgeTag[] = [];
  if (latest) {
    if (memSeries.lastPoint) {
      rawTags.push({
        id: "mem",
        label: memoryLabel,
        value: formatPercent(latest.memoryPercent),
        rawY: memSeries.lastPoint.y,
      });
    }
    if (hasGpu && gpuSeries?.lastPoint && latest.gpuPercent !== null) {
      rawTags.push({
        id: "gpu",
        label: gpuLabel,
        value: formatPercent(latest.gpuPercent),
        rawY: gpuSeries.lastPoint.y,
      });
    }
    if (cpuSeries.lastPoint) {
      rawTags.push({
        id: "cpu",
        label: cpuLabel,
        value: formatPercent(latest.cpuPercent),
        rawY: cpuSeries.lastPoint.y,
      });
    }
  }
  const tags = layoutChartTags(rawTags);
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-stardust-body leading-4.5 font-medium text-foreground/75">{title}</h2>
        <span className="glimmer-num text-xs text-muted-foreground">{scaleLabel}</span>
      </div>

      {history.length === 0 ? (
        <div className="mt-2 flex h-[124px] items-center justify-center border-b border-(--glimmer-line) text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative mt-2 pr-22">
          <div className="relative">
            <svg
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              preserveAspectRatio="none"
              className="block h-[124px] w-full overflow-visible"
              role="img"
              aria-label={title}
            >
              <line
                x1={0}
                y1={CHART_HEIGHT - 0.5}
                x2={CHART_WIDTH}
                y2={CHART_HEIGHT - 0.5}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={midY}
                x2={CHART_WIDTH}
                y2={midY}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={0.5}
                x2={CHART_WIDTH}
                y2={0.5}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />

              {memSeries.linePath ? (
                <path
                  d={memSeries.linePath}
                  fill="none"
                  className="stroke-foreground/45"
                  strokeWidth={1.3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {gpuSeries?.linePath ? (
                <path
                  d={gpuSeries.linePath}
                  fill="none"
                  className="stroke-foreground/65"
                  strokeWidth={1.3}
                  strokeDasharray="2 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {cpuSeries.areaPath ? (
                <path d={cpuSeries.areaPath} className="fill-foreground/[0.05]" />
              ) : null}
              {cpuSeries.linePath ? (
                <path
                  d={cpuSeries.linePath}
                  fill="none"
                  className="stroke-foreground/85"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {cpuSeries.lastPoint ? (
              <ChartEndpointSvgDot x={cpuSeries.lastPoint.x} y={cpuSeries.lastPoint.y} />
            ) : null}
          </div>

          {tags.map((tag) => (
            <span
              key={tag.id}
              className="pointer-events-none absolute right-0 -translate-y-1/2 text-xs leading-3.5 whitespace-nowrap text-muted-foreground"
              style={{ top: `${tag.y}px` }}
            >
              <span>{tag.label}</span>
              <strong className="glimmer-num ml-1 text-xs font-semibold text-foreground">
                {tag.value}
              </strong>
            </span>
          ))}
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
  const rawTags: ChartEdgeTag[] = [];
  if (latest) {
    if (rxSeries.lastPoint) {
      rawTags.push({
        id: "rx",
        label: downLabel,
        value: splitNumberAndUnit(formatNetworkSpeed(latest.rxBytesPerSec)).value,
        rawY: rxSeries.lastPoint.y,
      });
    }
    if (txSeries.lastPoint) {
      rawTags.push({
        id: "tx",
        label: upLabel,
        value: splitNumberAndUnit(formatNetworkSpeed(latest.txBytesPerSec)).value,
        rawY: txSeries.lastPoint.y,
      });
    }
  }
  const tags = layoutChartTags(rawTags);
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-stardust-body leading-4.5 font-medium text-foreground/75">{title}</h2>
        <span className="glimmer-num text-xs text-muted-foreground">
          {peakLabel(formatNetworkSpeed(scaleMax))}
        </span>
      </div>

      {history.length === 0 ? (
        <div className="mt-2 flex h-[124px] items-center justify-center border-b border-(--glimmer-line) text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative mt-2 pr-22">
          <div className="relative">
            <svg
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              preserveAspectRatio="none"
              className="block h-[124px] w-full overflow-visible"
              role="img"
              aria-label={title}
            >
              <line
                x1={0}
                y1={CHART_HEIGHT - 0.5}
                x2={CHART_WIDTH}
                y2={CHART_HEIGHT - 0.5}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={midY}
                x2={CHART_WIDTH}
                y2={midY}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={0.5}
                x2={CHART_WIDTH}
                y2={0.5}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />

              {txSeries.linePath ? (
                <path
                  d={txSeries.linePath}
                  fill="none"
                  className="stroke-foreground/55"
                  strokeWidth={1.3}
                  strokeDasharray="2 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {rxSeries.areaPath ? (
                <path d={rxSeries.areaPath} className="fill-foreground/[0.05]" />
              ) : null}
              {rxSeries.linePath ? (
                <path
                  d={rxSeries.linePath}
                  fill="none"
                  className="stroke-foreground/85"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {rxSeries.lastPoint ? (
              <ChartEndpointSvgDot x={rxSeries.lastPoint.x} y={rxSeries.lastPoint.y} />
            ) : null}
          </div>

          {tags.map((tag) => (
            <span
              key={tag.id}
              className="pointer-events-none absolute right-0 -translate-y-1/2 text-xs leading-3.5 whitespace-nowrap text-muted-foreground"
              style={{ top: `${tag.y}px` }}
            >
              <span>{tag.label}</span>
              <strong className="glimmer-num ml-1 text-xs font-semibold text-foreground">
                {tag.value}
              </strong>
            </span>
          ))}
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
  const rawTags: ChartEdgeTag[] = [];
  if (latest) {
    if (hasCpuTemp && cpuSeries?.lastPoint) {
      rawTags.push({
        id: "cpu-temp",
        label: cpuLabel,
        value: formatTemperature(latest.cpuTempC),
        rawY: cpuSeries.lastPoint.y,
      });
    }
    if (hasGpuTemp && gpuSeries?.lastPoint) {
      rawTags.push({
        id: "gpu-temp",
        label: gpuLabel,
        value: formatTemperature(latest.gpuTempC),
        rawY: gpuSeries.lastPoint.y,
      });
    }
  }
  const tags = layoutChartTags(rawTags);
  const leadLastPoint = cpuSeries?.lastPoint ?? gpuSeries?.lastPoint ?? null;
  const midY = CHART_HEIGHT / 2;

  return (
    <section className="border-t border-(--glimmer-line) pt-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-stardust-body leading-4.5 font-medium text-foreground/75">{title}</h2>
        <span className="glimmer-num text-xs text-muted-foreground">0 – {scaleMax}°C</span>
      </div>

      {history.length === 0 ? (
        <div className="mt-2 flex h-[112px] items-center justify-center border-b border-(--glimmer-line) text-xs text-muted-foreground">
          {waitingLabel}
        </div>
      ) : (
        <div className="relative mt-2 pr-22">
          <div className="relative">
            <svg
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              preserveAspectRatio="none"
              className="block h-[112px] w-full overflow-visible"
              role="img"
              aria-label={title}
            >
              <line
                x1={0}
                y1={CHART_HEIGHT - 0.5}
                x2={CHART_WIDTH}
                y2={CHART_HEIGHT - 0.5}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={midY}
                x2={CHART_WIDTH}
                y2={midY}
                className="stroke-(--glimmer-line)"
                strokeWidth={1}
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />
              {gpuSeries?.linePath ? (
                <path
                  d={gpuSeries.linePath}
                  fill="none"
                  className="stroke-foreground/55"
                  strokeWidth={1.3}
                  strokeDasharray="2 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {cpuSeries?.areaPath ? (
                <path d={cpuSeries.areaPath} className="fill-foreground/[0.05]" />
              ) : null}
              {cpuSeries?.linePath ? (
                <path
                  d={cpuSeries.linePath}
                  fill="none"
                  className="stroke-foreground/85"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {leadLastPoint ? <ChartEndpointSvgDot x={leadLastPoint.x} y={leadLastPoint.y} /> : null}
          </div>

          {tags.map((tag) => (
            <span
              key={tag.id}
              className="pointer-events-none absolute right-0 -translate-y-1/2 text-xs leading-3.5 whitespace-nowrap text-muted-foreground"
              style={{ top: `${(tag.y / CHART_HEIGHT) * 112}px` }}
            >
              <span>{tag.label}</span>
              <strong className="glimmer-num ml-1 text-xs font-semibold text-foreground">
                {tag.value}
              </strong>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function DiskRow({
  disk,
  summaryLabel,
}: {
  readonly disk: SystemDiskMetrics;
  readonly summaryLabel: string;
}) {
  const severity = resolveDiskSeverity(disk.usagePercent);
  const isHot = severity === "critical";

  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3 text-stardust-body leading-4.5">
        <span className="min-w-0 truncate font-medium text-foreground">
          <span>{disk.mount}</span>
          {disk.label ? (
            <span className="ml-1.5 font-normal text-muted-foreground">{disk.label}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "glimmer-num shrink-0 text-xs whitespace-nowrap",
            isHot ? "text-(--glimmer-bad)" : "text-muted-foreground",
          )}
        >
          {summaryLabel}
        </span>
      </div>
      <div className="mt-[7px]">
        <SlimMeter percent={disk.usagePercent} hot={isHot} />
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
    <div className="grid h-7 grid-cols-[minmax(0,1fr)_76px_52px] items-center gap-x-3 text-stardust-body leading-4.5 sm:grid-cols-[minmax(0,1fr)_60px_76px_52px]">
      <span className="min-w-0 truncate text-foreground">
        <span>{processItem.name}</span>
        {processItem.isGlimmer ? (
          <small className="ml-2 text-xs font-normal text-muted-foreground">
            {glimmerBadgeLabel}
          </small>
        ) : null}
      </span>
      <span className="glimmer-num hidden text-right text-xs text-muted-foreground sm:block">
        {processItem.pid}
      </span>
      <span className="glimmer-num text-right text-xs text-foreground/80">
        {formatMetricBytes(processItem.memoryBytes)}
      </span>
      <span className="glimmer-num text-right text-xs text-foreground/80">
        {formatPercent(processItem.cpuPercent)}
      </span>
    </div>
  );
}

export function SystemMetricsPage() {
  const { allTargets, primaryEnvironmentId } = useMultiHostEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [paused, setPaused] = useState(false);

  const selectedHost = allTargets.find((target) => target.environmentId === selectedEnvironmentId);
  const environmentId =
    selectedHost?.environmentId ?? primaryEnvironmentId ?? allTargets[0]?.environmentId ?? null;
  const host = allTargets.find((target) => target.environmentId === environmentId);
  const hostAvailable = !host || host.isPrimary || host.connected;

  return (
    <SystemMetricsHost
      key={`${environmentId ?? ""}:${hostAvailable}`}
      effectiveEnvironmentId={environmentId}
      hostLabel={host?.label}
      hostAvailable={hostAvailable}
      allTargets={allTargets}
      selectHost={setSelectedEnvironmentId}
      paused={paused}
      setPaused={setPaused}
    />
  );
}

function SystemMetricsHost({
  effectiveEnvironmentId,
  hostLabel,
  hostAvailable,
  allTargets,
  selectHost,
  paused,
  setPaused,
}: {
  readonly effectiveEnvironmentId: EnvironmentId | null;
  readonly hostLabel: string | undefined;
  readonly hostAvailable: boolean;
  readonly allTargets: readonly MultiHostEnvironmentTarget[];
  readonly selectHost: (environmentId: EnvironmentId) => void;
  readonly paused: boolean;
  readonly setPaused: (paused: boolean) => void;
}) {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const { locale, t } = useSystemMetricsText();
  const [payload, setPayload] = useState<SystemMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionState, setConnectionState] =
    useState<SystemMetricsConnectionState>("connecting");

  const manualAbortRef = useRef<AbortController | null>(null);

  const handleManualRefresh = useStableCallback(async () => {
    if (!hostAvailable) return;
    manualAbortRef.current?.abort();
    const controller = new AbortController();
    manualAbortRef.current = controller;
    setRefreshing(true);

    const result = await fetchSystemMetrics({
      environmentId: effectiveEnvironmentId,
      forceRefresh: true,
      signal: controller.signal,
    });
    if (manualAbortRef.current !== controller) return;
    manualAbortRef.current = null;
    setRefreshing(false);
    if (controller.signal.aborted) return;

    if (result.ok) {
      setPayload(result.data);
      setErrorMessage(null);
      setLoading(false);
    } else if (!result.aborted) {
      setErrorMessage(result.error);
      setLoading(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to authenticated on-demand SSE metrics stream when active and tears down immediately when paused, keep-alive hidden, or unmounted so the server stops sampling.
  useEffect(() => {
    if (!hostAvailable || paused || keepAliveHidden) {
      manualAbortRef.current?.abort();
      return;
    }

    const unsubscribe = subscribeSystemMetrics({
      environmentId: effectiveEnvironmentId,
      onSnapshot: (next) => {
        setPayload(next);
        setErrorMessage(null);
        setLoading(false);
      },
      onStateChange: (next) => {
        setConnectionState(next);
        if (next === "reconnecting") setPayload(null);
      },
      onError: (message) => {
        setPayload(null);
        setErrorMessage(message);
        setLoading(false);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [paused, keepAliveHidden, effectiveEnvironmentId, hostAvailable]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Aborts any pending manual refresh request when leaving the page.
  useEffect(() => {
    return () => {
      manualAbortRef.current?.abort();
      manualAbortRef.current = null;
    };
  }, []);

  const snapshot = payload?.snapshot ?? null;
  const history = payload?.history ?? [];
  const effectiveConnectionState: SystemMetricsConnectionState = paused
    ? "paused"
    : keepAliveHidden
      ? "hidden"
      : hostAvailable
        ? connectionState
        : "reconnecting";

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

  const isLive = effectiveConnectionState === "live" || effectiveConnectionState === "polling";
  const cpuHot = (snapshot?.cpu.usagePercent ?? 0) > 90;
  const memHot = (snapshot?.memory.usagePercent ?? 0) > 90;
  const gpuHot = (snapshot?.gpu?.utilizationPercent ?? 0) > 90;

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

  const cpuParts = snapshot ? splitNumberAndUnit(formatPercent(snapshot.cpu.usagePercent)) : null;
  const memParts = snapshot
    ? splitNumberAndUnit(formatPercent(snapshot.memory.usagePercent))
    : null;
  const gpuParts =
    snapshot?.gpu !== null && snapshot?.gpu !== undefined
      ? splitNumberAndUnit(formatPercent(snapshot.gpu.utilizationPercent))
      : null;
  const rxParts = snapshot
    ? splitNumberAndUnit(formatNetworkSpeed(snapshot.network.rxBytesPerSec))
    : null;
  const txParts = snapshot
    ? splitNumberAndUnit(formatNetworkSpeed(snapshot.network.txBytesPerSec))
    : null;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="relative z-20 gap-2 border-b border-(--glimmer-line) bg-transparent sm:gap-3"
        >
          <div className="flex h-full min-w-0 flex-1 items-center gap-3">
            <h1 className="truncate text-sm leading-5 font-semibold text-foreground">
              {t("System metrics")}
            </h1>
            <span className="inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {isLive ? <span aria-hidden className="glimmer-lamp-sm" /> : null}
              <span>{statusLabel}</span>
            </span>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex h-full shrink-0 items-center gap-1">
            {allTargets.length > 1 && effectiveEnvironmentId ? (
              <Select
                value={effectiveEnvironmentId}
                onValueChange={(value) => {
                  if (value) selectHost(value as EnvironmentId);
                }}
              >
                <SelectTrigger size="compact" variant="ghost" aria-label={t("Select host")}>
                  <ServerIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  <SelectValue>{hostLabel ?? effectiveEnvironmentId}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {allTargets.map((target) => (
                    <SelectItem key={target.environmentId} value={target.environmentId}>
                      {target.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            <Button
              size="xs"
              variant={paused ? "secondary" : "ghost-muted"}
              aria-label={paused ? t("Resume") : t("Pause")}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
              <span className="hidden sm:inline">{paused ? t("Resume") : t("Pause")}</span>
            </Button>

            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={!hostAvailable || refreshing}
              aria-label={t("Refresh")}
              onClick={() => void handleManualRefresh()}
            >
              {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon aria-hidden />}
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-5 py-5 sm:px-8">
            {paused ? (
              <div className="flex items-center justify-between gap-2 border-b border-(--glimmer-line) pb-3 text-xs text-muted-foreground">
                <span>{t("Paused notice")}</span>
                <Button size="xs" variant="ghost-muted" onClick={() => setPaused(false)}>
                  <PlayIcon aria-hidden />
                  <span>{t("Resume")}</span>
                </Button>
              </div>
            ) : null}

            {errorMessage ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-3 text-xs text-(--glimmer-bad)">
                <span>{errorMessage}</span>
                <Button size="xs" variant="ghost-muted" onClick={() => void handleManualRefresh()}>
                  {t("Retry")}
                </Button>
              </div>
            ) : null}

            {hostAvailable && loading && !snapshot ? (
              <div className="flex min-h-60 flex-col items-center justify-center gap-3 py-12 text-center">
                <Spinner size="md" tone="muted" />
                <p className="text-sm text-muted-foreground">{t("Loading metrics")}</p>
              </div>
            ) : snapshot ? (
              <>
                {/* Single clean host info ribbon */}
                <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-xs leading-5 text-muted-foreground">
                  <strong className="text-stardust-card leading-5.5 font-semibold text-foreground">
                    {snapshot.hostname || t("Host fallback")}
                  </strong>
                  <span>{formatPlatformLabel(snapshot.platform, locale)}</span>
                  <span>
                    {t("Host uptime", {
                      uptime: formatHostUptime(snapshot.uptimeSec, locale),
                    })}
                  </span>
                  <span className="glimmer-num ml-auto">
                    {t("Last updated", { time: formatSampleClockTime(snapshot.sampledAt) })}
                  </span>
                </div>

                {/* 4-column frameless vital readouts (large semibold tabular-nums + 3px bar) */}
                <section className="grid grid-cols-2 gap-y-6 lg:grid-cols-4">
                  {/* CPU */}
                  <div className="min-w-0 pr-5 lg:pr-6">
                    <span className="block text-stardust-body leading-4.5 text-foreground/75">
                      {t("CPU title")}
                    </span>
                    <div
                      className={cn(
                        "glimmer-num mt-0.5 text-4xl leading-10 font-semibold tracking-tight",
                        cpuHot ? "text-(--glimmer-bad)" : "text-foreground",
                      )}
                    >
                      <span>{cpuParts?.value}</span>
                      <small className="ml-0.5 text-stardust-card leading-5 font-medium tracking-normal text-foreground/70">
                        {cpuParts?.unit}
                      </small>
                    </div>
                    <div className="mt-2">
                      <SlimMeter percent={snapshot.cpu.usagePercent} hot={cpuHot} />
                    </div>
                    <div className="mt-2 space-y-0.5 text-xs leading-4.25 text-muted-foreground">
                      <p className="glimmer-num">
                        {snapshot.cpu.physicalCores
                          ? t("CPU cores detail", {
                              physical: snapshot.cpu.physicalCores,
                              logical: snapshot.cpu.logicalCores,
                            })
                          : t("CPU logical only", { logical: snapshot.cpu.logicalCores })}
                      </p>
                      {snapshot.cpu.temperatureC !== null ? (
                        <p
                          className={cn(
                            "glimmer-num",
                            cpuTempSeverity === "critical" && "text-(--glimmer-bad)",
                          )}
                        >
                          {snapshot.cpu.temperatureSource === "thermal_zone"
                            ? t("Thermal zone temp", {
                                temp: formatTemperature(snapshot.cpu.temperatureC),
                              })
                            : formatTemperatureDetailCopy(
                                locale,
                                formatTemperature(snapshot.cpu.temperatureC),
                              )}
                        </p>
                      ) : (
                        <p className="truncate">{snapshot.cpu.model}</p>
                      )}
                    </div>
                  </div>

                  {/* Memory */}
                  <div className="min-w-0 border-l border-(--glimmer-line) pl-5 lg:px-6">
                    <span className="block text-stardust-body leading-4.5 text-foreground/75">
                      {t("Memory title")}
                    </span>
                    <div
                      className={cn(
                        "glimmer-num mt-0.5 text-4xl leading-10 font-semibold tracking-tight",
                        memHot ? "text-(--glimmer-bad)" : "text-foreground",
                      )}
                    >
                      <span>{memParts?.value}</span>
                      <small className="ml-0.5 text-stardust-card leading-5 font-medium tracking-normal text-foreground/70">
                        {memParts?.unit}
                      </small>
                    </div>
                    <div className="mt-2">
                      <SlimMeter percent={snapshot.memory.usagePercent} hot={memHot} />
                    </div>
                    <div className="mt-2 space-y-0.5 text-xs leading-4.25 text-muted-foreground">
                      <p className="glimmer-num truncate">
                        {t("Memory used detail", {
                          used: formatMetricBytes(snapshot.memory.usedBytes),
                          total: formatMetricBytes(snapshot.memory.totalBytes),
                        })}
                      </p>
                      <p className="glimmer-num truncate">
                        {t("Glimmer footprint", {
                          size: formatMetricBytes(snapshot.memory.glimmerBytes),
                        })}
                        {" · "}
                        {t("Glimmer processes", {
                          count: snapshot.memory.glimmerProcessCount,
                        })}
                      </p>
                    </div>
                  </div>

                  {/* GPU */}
                  <div className="min-w-0 border-(--glimmer-line) pr-5 lg:border-l lg:px-6">
                    <span className="block text-stardust-body leading-4.5 text-foreground/75">
                      {t("GPU title")}
                    </span>
                    {snapshot.gpu && gpuParts ? (
                      <>
                        <div
                          className={cn(
                            "glimmer-num mt-0.5 text-4xl leading-10 font-semibold tracking-tight",
                            gpuHot ? "text-(--glimmer-bad)" : "text-foreground",
                          )}
                        >
                          <span>{gpuParts.value}</span>
                          <small className="ml-0.5 text-stardust-card leading-5 font-medium tracking-normal text-foreground/70">
                            {gpuParts.unit}
                          </small>
                        </div>
                        <div className="mt-2">
                          <SlimMeter percent={snapshot.gpu.utilizationPercent} hot={gpuHot} />
                        </div>
                        <div className="mt-2 space-y-0.5 text-xs leading-4.25 text-muted-foreground">
                          <p className="glimmer-num truncate">
                            {t("GPU vram detail", {
                              used: formatMetricBytes(snapshot.gpu.memoryUsedBytes),
                              total: formatMetricBytes(snapshot.gpu.memoryTotalBytes),
                            })}
                          </p>
                          {snapshot.gpu.temperatureC !== null ? (
                            <p
                              className={cn(
                                "glimmer-num",
                                gpuTempSeverity === "critical" && "text-(--glimmer-bad)",
                              )}
                            >
                              {formatTemperatureDetailCopy(
                                locale,
                                formatTemperature(snapshot.gpu.temperatureC),
                              )}
                            </p>
                          ) : (
                            <p className="truncate">{snapshot.gpu.name}</p>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="mt-2 space-y-1">
                        <p className="text-stardust-body font-medium text-foreground/80">
                          {t("GPU unavailable title")}
                        </p>
                        <p className="text-xs leading-4.25 text-muted-foreground">
                          {t("GPU unavailable hint")}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Live Network */}
                  <div className="min-w-0 border-l border-(--glimmer-line) pl-5 lg:pl-6">
                    <span className="block text-stardust-body leading-4.5 text-foreground/75">
                      {t("Network title")}
                    </span>
                    <div className="mt-1 space-y-1">
                      <div className="flex items-baseline gap-2 text-xs leading-5 text-foreground/75">
                        <span>{t("Network download")}</span>
                        <strong className="glimmer-num ml-auto text-xl leading-5 font-semibold whitespace-nowrap text-foreground">
                          {rxParts?.value}
                          <small className="ml-0.5 text-xs font-medium text-muted-foreground">
                            {rxParts?.unit}
                          </small>
                        </strong>
                      </div>
                      <div className="flex items-baseline gap-2 text-xs leading-5 text-foreground/75">
                        <span>{t("Network upload")}</span>
                        <strong className="glimmer-num ml-auto text-xl leading-5 font-semibold whitespace-nowrap text-foreground">
                          {txParts?.value}
                          <small className="ml-0.5 text-xs font-medium text-muted-foreground">
                            {txParts?.unit}
                          </small>
                        </strong>
                      </div>
                    </div>
                    <p className="glimmer-num mt-3.5 truncate text-xs leading-4.25 text-muted-foreground">
                      {t("Network totals", {
                        rx: formatMetricBytes(snapshot.network.totalRxBytes),
                        tx: formatMetricBytes(snapshot.network.totalTxBytes),
                      })}
                    </p>
                  </div>
                </section>

                {/* Middle hairline-separated side-by-side 60s minimalist SVG charts */}
                <div className="grid grid-cols-1 gap-x-11 gap-y-6 border-t border-(--glimmer-line) pt-4 lg:grid-cols-2">
                  <ComputeHistoryChart
                    history={history}
                    hasGpu={hasGpuHistory}
                    title={t("Compute chart title")}
                    scaleLabel={formatScaleRangeCopy(locale)}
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

                {/* Bottom 2-column hairline-separated Disks (left) & Top Processes (right) */}
                <div className="grid grid-cols-1 gap-x-11 gap-y-6 border-t border-(--glimmer-line) pt-4 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)]">
                  {/* Local Disks */}
                  <section className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-stardust-body leading-4.5 font-medium text-foreground/75">
                        {t("Disks title")}
                      </h2>
                      <span className="glimmer-num text-xs text-muted-foreground">
                        {t("Disks count", { count: snapshot.disks.length })}
                      </span>
                    </div>
                    {snapshot.disks.length === 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">{t("Disks empty")}</p>
                    ) : (
                      <div>
                        {snapshot.disks.map((disk) => (
                          <DiskRow
                            key={disk.mount}
                            disk={disk}
                            summaryLabel={`${t("Disk free detail", {
                              free: formatMetricBytes(disk.freeBytes),
                            })} · ${formatMetricBytes(disk.totalBytes)}`}
                          />
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Top 8 Processes table (28px row height) */}
                  <section className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-stardust-body leading-4.5 font-medium text-foreground/75">
                        {t("Top processes title")}
                      </h2>
                      <span className="glimmer-num text-xs text-muted-foreground">
                        {t("Glimmer footprint", {
                          size: formatMetricBytes(snapshot.memory.glimmerBytes),
                        })}
                      </span>
                    </div>
                    {snapshot.topProcesses.length === 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">{t("Processes empty")}</p>
                    ) : (
                      <div className="mt-1.5">
                        <div className="grid h-[26px] grid-cols-[minmax(0,1fr)_76px_52px] items-center gap-x-3 border-b border-(--glimmer-line) text-xs font-medium text-muted-foreground select-none sm:grid-cols-[minmax(0,1fr)_60px_76px_52px]">
                          <span>{t("Col process")}</span>
                          <span className="hidden text-right sm:block">{t("Col pid")}</span>
                          <span className="text-right">{t("Col memory")}</span>
                          <span className="text-right">{t("Col cpu")}</span>
                        </div>
                        <div className="pt-0.5">
                          {snapshot.topProcesses.map((proc) => (
                            <ProcessRow
                              key={`${proc.pid}-${proc.name}`}
                              processItem={proc}
                              glimmerBadgeLabel={t("Glimmer badge")}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
                <div className="border-t border-(--glimmer-line) pt-4 pb-2">
                  <HeavyLoadQueueMetricsCard
                    environmentId={effectiveEnvironmentId}
                    paused={paused}
                  />
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
