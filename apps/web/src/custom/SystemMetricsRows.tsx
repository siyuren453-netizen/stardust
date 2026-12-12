import { cn } from "../lib/utils";
import {
  formatMetricBytes,
  formatPercent,
  resolveDiskSeverity,
  type SystemDiskMetrics,
  type SystemProcessMetrics,
} from "./systemMetricsClient";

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

export function DiskRow({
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

export function ProcessRow({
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
