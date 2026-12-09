import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import type { MultiHostEnvironmentsResult } from "./multiHostEnvironments";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import {
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatSampleClockTime,
  formatTemperature,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
} from "./systemMetricsClient";

function splitPercent(value: number | null | undefined): { num: string; unit: string } {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { num: "--", unit: "" };
  }
  const formatted = formatPercent(value).trim();
  if (formatted.endsWith("%")) {
    return { num: formatted.slice(0, -1), unit: "%" };
  }
  return { num: formatted, unit: "" };
}

function buildPolylinePoints(
  values: ReadonlyArray<number | null>,
  x0: number,
  x1: number,
  yTop: number,
  yBottom: number,
  maxVal: number,
): {
  readonly points: string;
  readonly areaPath: string;
  readonly lastPoint: { readonly x: number; readonly y: number } | null;
} {
  const safeMax = Math.max(1, maxVal);
  const coords: Array<{ x: number; y: number }> = [];
  const count = values.length;
  if (count === 0) return { points: "", areaPath: "", lastPoint: null };
  for (let i = 0; i < count; i += 1) {
    const val = values[i];
    if (val === null || val === undefined || !Number.isFinite(val)) continue;
    const ratioX = count === 1 ? 1 : i / (count - 1);
    const x = Math.round((x0 + (x1 - x0) * ratioX) * 10) / 10;
    const clamped = Math.max(0, Math.min(safeMax, val));
    const y = Math.round((yBottom - (yBottom - yTop) * (clamped / safeMax)) * 10) / 10;
    coords.push({ x, y });
  }
  if (coords.length === 0) return { points: "", areaPath: "", lastPoint: null };
  const points = coords.map((p) => `${p.x},${p.y}`).join(" ");
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const areaPath =
    coords.length >= 2
      ? `M${first.x} ${first.y} ${coords
          .slice(1)
          .map((p) => `L${p.x} ${p.y}`)
          .join(" ")} L${last.x} ${yBottom} L${first.x} ${yBottom} Z`
      : "";
  return { points, areaPath, lastPoint: last };
}

export function DirectionASystemMetricsView({
  payload,
  loading,
  refreshing,
  paused,
  errorMessage,
  allTargets,
  effectiveEnvironmentId,
  onSelectHost,
  onTogglePause,
  onRefresh,
}: {
  readonly payload: SystemMetricsPayload | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly paused: boolean;
  readonly errorMessage: string | null;
  readonly allTargets: MultiHostEnvironmentsResult["allTargets"];
  readonly effectiveEnvironmentId: EnvironmentId | null;
  readonly onSelectHost: (nextId: EnvironmentId) => void;
  readonly onTogglePause: () => void;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const { t, locale } = useSystemMetricsText();
  const snapshot = payload?.snapshot ?? null;
  const history: ReadonlyArray<SystemMetricsHistoryPoint> = payload?.history ?? [];

  const memPct = snapshot?.memory.usagePercent ?? null;
  const cpuPct = snapshot?.cpu.usagePercent ?? null;
  const gpuPct = snapshot?.gpu?.utilizationPercent ?? null;

  const memSplit = splitPercent(memPct);
  const cpuSplit = splitPercent(cpuPct);
  const gpuSplit = splitPercent(gpuPct);

  const memSeries = buildPolylinePoints(
    history.map((p) => p.memoryPercent),
    42,
    856,
    14,
    162,
    100,
  );
  const cpuSeries = buildPolylinePoints(
    history.map((p) => p.cpuPercent),
    42,
    856,
    14,
    162,
    100,
  );
  const hasGpu = snapshot?.gpu !== null || history.some((p) => p.gpuPercent !== null);
  const gpuSeries = hasGpu
    ? buildPolylinePoints(
        history.map((p) => p.gpuPercent),
        42,
        856,
        14,
        162,
        100,
      )
    : null;

  // Network throughput history
  const netPeakRaw = history.reduce(
    (peak, p) => Math.max(peak, p.rxBytesPerSec ?? 0, p.txBytesPerSec ?? 0),
    Math.max(snapshot?.network.rxBytesPerSec ?? 0, snapshot?.network.txBytesPerSec ?? 0, 1024),
  );
  const rxSeries = buildPolylinePoints(
    history.map((p) => p.rxBytesPerSec),
    10,
    404,
    14,
    92,
    netPeakRaw * 1.15,
  );
  const txSeries = buildPolylinePoints(
    history.map((p) => p.txBytesPerSec),
    10,
    404,
    14,
    92,
    netPeakRaw * 1.15,
  );

  // Temperature history (prefer GPU temp, fall back to CPU temp)
  const useGpuTemp =
    (snapshot?.gpu?.temperatureC ?? null) !== null || history.some((p) => p.gpuTempC !== null);
  const tempSeries = buildPolylinePoints(
    history.map((p) => (useGpuTemp ? p.gpuTempC : p.cpuTempC)),
    10,
    404,
    14,
    92,
    100,
  );

  const hostSummaryParts: string[] = [];
  if (snapshot) {
    hostSummaryParts.push(snapshot.hostname || t("Host fallback"));
    hostSummaryParts.push(formatPlatformLabel(snapshot.platform, locale));
    hostSummaryParts.push(
      t("Host uptime", { uptime: formatHostUptime(snapshot.uptimeSec, locale) }),
    );
  }

  const glimmerMemBytes = snapshot?.memory.glimmerBytes ?? null;
  const memSubParts: string[] = [];
  if (snapshot) {
    memSubParts.push(
      `${formatMetricBytes(snapshot.memory.usedBytes)} / ${formatMetricBytes(snapshot.memory.totalBytes)}`,
    );
    if (glimmerMemBytes !== null && glimmerMemBytes > 0) {
      memSubParts.push(`${gt("Glimmer")} ${formatMetricBytes(glimmerMemBytes)}`);
    }
  }

  const cpuSubParts: string[] = [];
  if (snapshot) {
    cpuSubParts.push(gt("{count} logical threads", { count: snapshot.cpu.logicalCores }));
    if (snapshot.cpu.model) {
      const compactModel = snapshot.cpu.model
        .replace(/\b(Intel|AMD|Core|Processor|CPU|\(R\)|\(TM\)|Gen)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      if (compactModel) cpuSubParts.push(compactModel);
    }
  }

  const gpuSubParts: string[] = [];
  if (snapshot?.gpu) {
    if (
      snapshot.gpu.memoryUsedBytes !== null &&
      snapshot.gpu.memoryTotalBytes !== null &&
      snapshot.gpu.memoryTotalBytes > 0
    ) {
      gpuSubParts.push(
        `${gt("VRAM")} ${formatMetricBytes(snapshot.gpu.memoryUsedBytes)} / ${formatMetricBytes(snapshot.gpu.memoryTotalBytes)}`,
      );
    } else if (snapshot.gpu.name) {
      gpuSubParts.push(snapshot.gpu.name);
    }
    if (snapshot.gpu.temperatureC !== null) {
      gpuSubParts.push(formatTemperature(snapshot.gpu.temperatureC));
    }
  }

  return (
    <SidebarInset className="overscroll-y-none">
      <div className="a-page-shell">
        <div className="a-page-scroll">
          <div className="a-page-inner">
            <header className="a-page-head">
              <div className="a-page-head-left">
                <h1 className="a-page-title">{gt("Computer performance")}</h1>
                {hostSummaryParts.length > 0 ? (
                  <span className="a-page-sub a-tnum">{hostSummaryParts.join(" · ")}</span>
                ) : null}
              </div>

              <div className="a-page-actions">
                {allTargets.length > 0 ? (
                  <div className="a-seg" role="group" aria-label={t("Select host")}>
                    {allTargets.map((target) => (
                      <button
                        key={target.environmentId}
                        type="button"
                        aria-pressed={target.environmentId === effectiveEnvironmentId}
                        className="a-seg-btn"
                        onClick={() => onSelectHost(target.environmentId)}
                      >
                        {target.presentation?.entry.target._tag === "PrimaryConnectionTarget" ||
                        target.isPrimary
                          ? gt("Local")
                          : target.label}
                      </button>
                    ))}
                  </div>
                ) : null}

                <button
                  type="button"
                  className="a-btn-secondary h-7.5 px-2.75 text-stardust-body"
                  onClick={onTogglePause}
                >
                  {paused ? t("Resume") : t("Pause")}
                </button>

                <button
                  type="button"
                  className="a-icon-btn"
                  disabled={refreshing}
                  aria-label={t("Refresh")}
                  onClick={onRefresh}
                >
                  {refreshing ? (
                    <Spinner size="xs" />
                  ) : (
                    <RefreshCwIcon aria-hidden="true" className="size-3.5" />
                  )}
                </button>
              </div>
            </header>

            {errorMessage ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-(--a-danger)/30 bg-(--a-danger)/8 px-3 py-2 text-xs text-(--a-danger)">
                <span>{errorMessage}</span>
                <button type="button" className="a-row-btn" onClick={onRefresh}>
                  {t("Retry")}
                </button>
              </div>
            ) : null}

            {loading && !snapshot ? (
              <div className="flex min-h-60 flex-col items-center justify-center gap-3 py-12 text-center text-(--a-t3)">
                <Spinner size="md" tone="muted" />
                <p className="text-sm">{t("Loading metrics")}</p>
              </div>
            ) : snapshot ? (
              <>
                <section className="a-metric-strip" aria-label={gt("Live core metrics")}>
                  <div className="a-metric-cell">
                    <div className="a-metric-label">
                      <span>{gt("Memory")}</span>
                    </div>
                    <div className="a-metric-val a-tnum">
                      {memSplit.num}
                      {memSplit.unit ? (
                        <span className="a-metric-unit">{memSplit.unit}</span>
                      ) : null}
                    </div>
                    <div
                      className="a-metric-bar"
                      role="progressbar"
                      aria-valuenow={Math.round(memPct ?? 0)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={gt("Memory usage {percent}", {
                        percent: formatPercent(memPct ?? 0),
                      })}
                    >
                      <div
                        className="a-metric-bar-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, memPct ?? 0))}%`,
                          background: "var(--a-chart-ram)",
                        }}
                      />
                    </div>
                    <div className="a-metric-sub a-tnum truncate">{memSubParts.join(" · ")}</div>
                  </div>

                  <div className="a-metric-cell">
                    <div className="a-metric-label">
                      <span>{gt("Processor")}</span>
                    </div>
                    <div className="a-metric-val a-tnum">
                      {cpuSplit.num}
                      {cpuSplit.unit ? (
                        <span className="a-metric-unit">{cpuSplit.unit}</span>
                      ) : null}
                    </div>
                    <div
                      className="a-metric-bar"
                      role="progressbar"
                      aria-valuenow={Math.round(cpuPct ?? 0)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={gt("Processor usage {percent}", {
                        percent: formatPercent(cpuPct ?? 0),
                      })}
                    >
                      <div
                        className="a-metric-bar-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, cpuPct ?? 0))}%`,
                          background: "var(--a-chart-cpu)",
                        }}
                      />
                    </div>
                    <div className="a-metric-sub a-tnum truncate">{cpuSubParts.join(" · ")}</div>
                  </div>

                  <div className="a-metric-cell">
                    <div className="a-metric-label">
                      <span>{gt("Graphics")}</span>
                    </div>
                    <div className="a-metric-val a-tnum">
                      {gpuSplit.num}
                      {gpuSplit.unit ? (
                        <span className="a-metric-unit">{gpuSplit.unit}</span>
                      ) : null}
                    </div>
                    <div
                      className="a-metric-bar"
                      role="progressbar"
                      aria-valuenow={Math.round(gpuPct ?? 0)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={gt("Graphics usage {percent}", {
                        percent: gpuPct !== null ? formatPercent(gpuPct) : "--",
                      })}
                    >
                      <div
                        className="a-metric-bar-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, gpuPct ?? 0))}%`,
                          background: "var(--a-chart-gpu)",
                        }}
                      />
                    </div>
                    <div className="a-metric-sub a-tnum truncate">
                      {gpuSubParts.length > 0 ? gpuSubParts.join(" · ") : gt("Not detected")}
                    </div>
                  </div>

                  <div className="a-metric-cell">
                    <div className="a-metric-label">
                      <span>{gt("Live network")}</span>
                      <span className="a-tnum text-xs text-(--a-t3)">
                        {t("Last updated", { time: formatSampleClockTime(snapshot.sampledAt) })}
                      </span>
                    </div>
                    <div className="a-net-rows a-tnum">
                      <div className="a-net-row">
                        <span className="a-net-k">{gt("Down")}</span>
                        <span className="a-net-v">
                          {formatNetworkSpeed(snapshot.network.rxBytesPerSec)}
                        </span>
                      </div>
                      <div className="a-net-row">
                        <span className="a-net-k">{gt("Up")}</span>
                        <span className="a-net-v">
                          {formatNetworkSpeed(snapshot.network.txBytesPerSec)}
                        </span>
                      </div>
                    </div>
                    <div className="a-metric-sub a-tnum truncate">
                      {gt("Total {rx} / {tx}", {
                        rx: formatMetricBytes(snapshot.network.totalRxBytes ?? 0),
                        tx: formatMetricBytes(snapshot.network.totalTxBytes ?? 0),
                      })}
                    </div>
                  </div>
                </section>

                <section className="a-chart-card" aria-label={gt("60s core load trend")}>
                  <div className="a-chart-head">
                    <span className="a-chart-title">{gt("60s core load trend")}</span>
                    <div className="a-chart-legend">
                      <span className="a-legend-item">
                        <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
                          <line
                            x1="1"
                            y1="5"
                            x2="18"
                            y2="5"
                            stroke="var(--a-chart-ram)"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                          />
                          <circle cx="19" cy="5" r="2.8" fill="var(--a-chart-ram)" />
                        </svg>
                        <span>{gt("Memory")}</span>
                      </span>
                      <span className="a-legend-item">
                        <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
                          <line
                            x1="1"
                            y1="5"
                            x2="18"
                            y2="5"
                            stroke="var(--a-chart-cpu)"
                            strokeWidth="2"
                            strokeDasharray="6 3"
                            strokeLinecap="round"
                          />
                          <circle
                            cx="19"
                            cy="5"
                            r="2.8"
                            fill="var(--a-bg-card)"
                            stroke="var(--a-chart-cpu)"
                            strokeWidth="1.8"
                          />
                        </svg>
                        <span>{gt("Processor")}</span>
                      </span>
                      {hasGpu ? (
                        <span className="a-legend-item">
                          <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
                            <line
                              x1="1"
                              y1="5"
                              x2="18"
                              y2="5"
                              stroke="var(--a-chart-gpu)"
                              strokeWidth="2"
                              strokeDasharray="2.2 3.2"
                              strokeLinecap="round"
                            />
                            <rect
                              x="16.5"
                              y="2.5"
                              width="5"
                              height="5"
                              transform="rotate(45 19 5)"
                              fill="var(--a-chart-gpu)"
                            />
                          </svg>
                          <span>{gt("Graphics")}</span>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <svg
                    className="a-chart-svg"
                    viewBox="0 0 880 184"
                    role="img"
                    aria-label={gt("60s core load trend")}
                  >
                    <line
                      x1="42"
                      y1="14"
                      x2="862"
                      y2="14"
                      stroke="var(--a-chart-grid)"
                      strokeWidth="1"
                    />
                    <line
                      x1="42"
                      y1="51"
                      x2="862"
                      y2="51"
                      stroke="var(--a-chart-grid)"
                      strokeWidth="1"
                      strokeDasharray="3 4"
                    />
                    <line
                      x1="42"
                      y1="88"
                      x2="862"
                      y2="88"
                      stroke="var(--a-chart-grid)"
                      strokeWidth="1"
                    />
                    <line
                      x1="42"
                      y1="125"
                      x2="862"
                      y2="125"
                      stroke="var(--a-chart-grid)"
                      strokeWidth="1"
                      strokeDasharray="3 4"
                    />
                    <line
                      x1="42"
                      y1="162"
                      x2="862"
                      y2="162"
                      stroke="var(--a-chart-grid)"
                      strokeWidth="1"
                    />

                    <text x="34" y="18" textAnchor="end" className="a-chart-axis-text">
                      100%
                    </text>
                    <text x="34" y="92" textAnchor="end" className="a-chart-axis-text">
                      50%
                    </text>
                    <text x="34" y="165" textAnchor="end" className="a-chart-axis-text">
                      0%
                    </text>

                    {memSeries.areaPath ? (
                      <path d={memSeries.areaPath} fill="var(--a-chart-ram-area)" />
                    ) : null}
                    {memSeries.points ? (
                      <polyline
                        fill="none"
                        stroke="var(--a-chart-ram)"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={memSeries.points}
                      />
                    ) : null}
                    {memSeries.lastPoint ? (
                      <circle
                        cx={memSeries.lastPoint.x}
                        cy={memSeries.lastPoint.y}
                        r="3.6"
                        fill="var(--a-chart-ram)"
                      />
                    ) : null}

                    {cpuSeries.points ? (
                      <polyline
                        fill="none"
                        stroke="var(--a-chart-cpu)"
                        strokeWidth="2"
                        strokeDasharray="7 4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={cpuSeries.points}
                      />
                    ) : null}
                    {cpuSeries.lastPoint ? (
                      <circle
                        cx={cpuSeries.lastPoint.x}
                        cy={cpuSeries.lastPoint.y}
                        r="3.6"
                        fill="var(--a-bg-card)"
                        stroke="var(--a-chart-cpu)"
                        strokeWidth="2"
                      />
                    ) : null}

                    {gpuSeries?.points ? (
                      <polyline
                        fill="none"
                        stroke="var(--a-chart-gpu)"
                        strokeWidth="2"
                        strokeDasharray="2.5 3.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={gpuSeries.points}
                      />
                    ) : null}
                    {gpuSeries?.lastPoint ? (
                      <rect
                        x={gpuSeries.lastPoint.x - 3.2}
                        y={gpuSeries.lastPoint.y - 3.2}
                        width="6.4"
                        height="6.4"
                        transform={`rotate(45 ${gpuSeries.lastPoint.x} ${gpuSeries.lastPoint.y})`}
                        fill="var(--a-chart-gpu)"
                      />
                    ) : null}

                    <text x="42" y="180" textAnchor="start" className="a-chart-axis-text">
                      {gt("60s ago")}
                    </text>
                    <text x="450" y="180" textAnchor="middle" className="a-chart-axis-text">
                      {gt("30s ago")}
                    </text>
                    <text x="862" y="180" textAnchor="end" className="a-chart-axis-text">
                      {gt("Now")}
                    </text>
                  </svg>
                </section>

                <div className="a-chart-split">
                  <section className="a-chart-plain" aria-label={gt("60s network throughput")}>
                    <div className="a-chart-head">
                      <span className="a-chart-title-group">
                        <span className="a-chart-title">{gt("60s network throughput")}</span>
                        <span className="a-page-sub a-tnum">
                          {gt("Peak {speed}", { speed: formatNetworkSpeed(netPeakRaw) })}
                        </span>
                      </span>
                      <div className="a-chart-legend">
                        <span className="a-legend-item">
                          <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
                            <line
                              x1="1"
                              y1="5"
                              x2="18"
                              y2="5"
                              stroke="var(--a-chart-cpu)"
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                            <circle cx="19" cy="5" r="2.6" fill="var(--a-chart-cpu)" />
                          </svg>
                          <span>{gt("Down")}</span>
                        </span>
                        <span className="a-legend-item">
                          <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
                            <line
                              x1="1"
                              y1="5"
                              x2="18"
                              y2="5"
                              stroke="var(--a-chart-ram)"
                              strokeWidth="1.8"
                              strokeDasharray="5 3"
                              strokeLinecap="round"
                            />
                            <circle
                              cx="19"
                              cy="5"
                              r="2.6"
                              fill="var(--a-bg-surface)"
                              stroke="var(--a-chart-ram)"
                              strokeWidth="1.6"
                            />
                          </svg>
                          <span>{gt("Up")}</span>
                        </span>
                      </div>
                    </div>
                    <svg
                      className="a-chart-svg a-chart-svg--compact"
                      viewBox="0 0 420 98"
                      preserveAspectRatio="none"
                      role="img"
                      aria-label={gt("60s network throughput")}
                    >
                      <line
                        x1="6"
                        y1="14"
                        x2="414"
                        y2="14"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                      />
                      <line
                        x1="6"
                        y1="54"
                        x2="414"
                        y2="54"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                        strokeDasharray="3 4"
                      />
                      <line
                        x1="6"
                        y1="92"
                        x2="414"
                        y2="92"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                      />
                      {rxSeries.points ? (
                        <polyline
                          fill="none"
                          stroke="var(--a-chart-cpu)"
                          strokeWidth="2"
                          vectorEffect="non-scaling-stroke"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={rxSeries.points}
                        />
                      ) : null}
                      {txSeries.points ? (
                        <polyline
                          fill="none"
                          stroke="var(--a-chart-ram)"
                          strokeWidth="1.6"
                          vectorEffect="non-scaling-stroke"
                          strokeDasharray="5 3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={txSeries.points}
                        />
                      ) : null}
                    </svg>
                    <div className="a-chart-axis-row a-tnum">
                      <span>{gt("60s ago")}</span>
                      <span>{gt("Now")}</span>
                    </div>
                  </section>

                  <section className="a-chart-plain" aria-label={gt("60s temperature trend")}>
                    <div className="a-chart-head">
                      <span className="a-chart-title">{gt("60s temperature trend")}</span>
                      <span className="a-page-sub a-tnum">
                        {useGpuTemp ? gt("GPU temp · 0–100°C") : gt("CPU temp · 0–100°C")}
                      </span>
                    </div>
                    <svg
                      className="a-chart-svg a-chart-svg--compact"
                      viewBox="0 0 420 98"
                      preserveAspectRatio="none"
                      role="img"
                      aria-label={gt("60s temperature trend")}
                    >
                      <line
                        x1="6"
                        y1="14"
                        x2="414"
                        y2="14"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                      />
                      <line
                        x1="6"
                        y1="54"
                        x2="414"
                        y2="54"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                        strokeDasharray="3 4"
                      />
                      <line
                        x1="6"
                        y1="92"
                        x2="414"
                        y2="92"
                        stroke="var(--a-chart-grid)"
                        strokeWidth="1"
                      />
                      {tempSeries.points ? (
                        <polyline
                          fill="none"
                          stroke="var(--a-chart-gpu)"
                          strokeWidth="2"
                          vectorEffect="non-scaling-stroke"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={tempSeries.points}
                        />
                      ) : null}
                    </svg>
                    <div className="a-chart-axis-row a-tnum">
                      <span>{gt("60s ago")}</span>
                      <span>{gt("Now")}</span>
                    </div>
                  </section>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
