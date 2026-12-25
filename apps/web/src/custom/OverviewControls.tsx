import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import { CalendarIcon, LayersIcon, SearchIcon, ServerIcon } from "lucide-react";
import type { ReactNode } from "react";

import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { cn } from "../lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import { useOverviewText } from "./i18n/overviewText";
import type { MultiHostEnvironmentTarget } from "./multiHostEnvironments";
import {
  dispatchOpenInSplitEvent,
  type PanoramicBucketCounts,
  type PanoramicBucketFilter,
  type PanoramicSessionGroupBy,
  type PanoramicTimeRange,
} from "./panoramicDashboard.logic";

export const ALL_HOSTS_VALUE = "__all__";

export function useOpenOverviewSplit() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  return (thread: EnvironmentThreadShell) => {
    dispatchOpenInSplitEvent({
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
    });
    const mainHref = getMainAppHref();
    if (mainHref !== null && mainHref !== "/") {
      void navigateToMainApp();
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };
}

export function OverviewMetrics({
  counts,
  value,
  onChange,
  tabs = false,
}: {
  counts: PanoramicBucketCounts;
  value: PanoramicBucketFilter;
  onChange: (value: PanoramicBucketFilter) => void;
  tabs?: boolean;
}) {
  const { t } = useOverviewText();
  const metrics = [
    ["all", t("All"), counts.total],
    ["running", t("KPI in progress"), counts.running],
    ["needs_you", t("KPI needs you"), counts.needsYou],
    ["error", t("KPI error"), counts.error],
    ["done", t("KPI completed"), counts.done],
  ] as const;
  return (
    <div className="@container/metrics shrink-0 border-b border-border bg-(--glimmer-raise)">
      <div
        role={tabs ? "tablist" : "group"}
        aria-label={t("Filter by status")}
        className="grid grid-cols-[repeat(4,minmax(0,1fr))_auto] items-stretch overflow-x-auto px-2 tabular-nums @xl/metrics:px-4"
      >
        {metrics.map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role={tabs ? "tab" : undefined}
            aria-selected={tabs ? value === id : undefined}
            aria-pressed={tabs ? undefined : value === id}
            data-kpi-filter={id}
            onClick={() => onChange(id)}
            className={cn(
              "flex min-w-0 cursor-pointer flex-col justify-center gap-1 border-b-2 px-1.5 py-2.5 text-start text-muted-foreground hover:bg-foreground/3 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @xl/metrics:px-4 @xl/metrics:py-3",
              value === id ? "border-(--glimmer-accent) text-foreground" : "border-transparent",
              id === "done" &&
                "max-w-20 @xl/metrics:max-w-none @xl/metrics:flex-row-reverse @xl/metrics:items-center @xl/metrics:gap-2",
            )}
          >
            <span
              className={cn(
                "font-semibold leading-none tracking-tight",
                id === "done"
                  ? "text-lg @xl/metrics:text-sm"
                  : "text-xl text-foreground @xl/metrics:text-2xl",
              )}
            >
              {count}
            </span>
            <span className="truncate text-2xs font-medium @xl/metrics:text-xs">{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function OverviewHostFilter({
  targets,
  host,
  onChange,
}: {
  targets: readonly MultiHostEnvironmentTarget[];
  host: string;
  onChange: (value: string) => void;
}) {
  const { t } = useOverviewText();
  return (
    <Select value={host} onValueChange={(value) => onChange(value ?? ALL_HOSTS_VALUE)}>
      <SelectTrigger size="xs" variant="ghost" aria-label={t("Filter by host")}>
        <ServerIcon className="size-3.5 shrink-0" aria-hidden />
        <SelectValue>
          <span className="block max-w-36 truncate">
            {targets.find((target) => target.environmentId === host)?.label ?? t("All hosts")}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={ALL_HOSTS_VALUE}>{t("All hosts")}</SelectItem>
        {targets.map((target) => (
          <SelectItem key={target.environmentId} value={target.environmentId}>
            {target.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function OverviewToolbar({
  query,
  onQuery,
  timeRange,
  onTimeRange,
  groupBy,
  onGroupBy,
  hostFilter,
  children,
  assistants,
}: {
  query: string;
  onQuery: (query: string) => void;
  timeRange: PanoramicTimeRange;
  onTimeRange: (range: PanoramicTimeRange) => void;
  groupBy?: PanoramicSessionGroupBy;
  onGroupBy?: (value: PanoramicSessionGroupBy) => void;
  hostFilter: ReactNode;
  children?: ReactNode;
  assistants?: boolean;
}) {
  const { t } = useOverviewText();
  const placeholder = assistants
    ? t("Search assistants placeholder")
    : t("Search sessions placeholder");
  const ranges = {
    all: t("Time all"),
    today: t("Time today"),
    "7d": t("Time 7d"),
    "30d": t("Time 30d"),
  };
  const grouping = { project: t("Group by project"), conversation: t("Group by conversation") };
  return (
    <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-(--glimmer-raise) px-4 py-2 whitespace-nowrap">
      <InputGroup className="me-auto min-w-36 max-w-80 flex-1">
        <InputGroupAddon align="inline-start">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          size="compact"
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
        />
      </InputGroup>
      <Select
        value={timeRange}
        onValueChange={(value) => {
          if (value) onTimeRange(value);
        }}
      >
        <SelectTrigger size="xs" variant="ghost" aria-label={t("Time range")}>
          <CalendarIcon className="size-3.5 shrink-0" aria-hidden />
          <SelectValue>{ranges[timeRange]}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {Object.entries(ranges).map(([key, label]) => (
            <SelectItem key={key} value={key}>
              {label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {groupBy && onGroupBy ? (
        <Select
          value={groupBy}
          onValueChange={(value) => {
            if (value) onGroupBy(value);
          }}
        >
          <SelectTrigger size="xs" variant="ghost" aria-label={t("Grouping mode")}>
            <LayersIcon className="size-3.5 shrink-0" aria-hidden />
            <SelectValue>{grouping[groupBy]}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {Object.entries(grouping).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {hostFilter}
      {children}
    </div>
  );
}
