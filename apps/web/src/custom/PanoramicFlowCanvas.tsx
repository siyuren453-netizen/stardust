import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  Columns2Icon,
  ListIcon,
  MessagesSquareIcon,
  MonitorIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { useUiText } from "~/i18n/useUiText";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { useOverviewText } from "./i18n/overviewText";
import {
  buildOrthogonalEdgePath,
  extractModelEffort,
  formatCanvasTimestamp,
  resolveHoverChain,
  shortModelName,
  type AssistantsPanoramicResult,
  type PanoramicAssistantSessionItem,
  type PanoramicColumnId,
  type PanoramicFlowEdge,
  type PanoramicInitiatorNode,
  type PanoramicSessionChildItem,
  type PanoramicSessionGroup,
  type PanoramicSessionGroupBy,
  type PanoramicSessionItem,
  type PanoramicSubagentSummary,
  type PanoramicThreadStatus,
  type SessionsPanoramicResult,
} from "./panoramicDashboard.logic";

export interface PanoramicProviderDisplay {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly modelDisplayName: string | null;
}

interface MeasuredEdge {
  readonly id: string;
  readonly d: string;
}

interface MeasuredGraphState {
  readonly width: number;
  readonly height: number;
  readonly edges: readonly MeasuredEdge[];
}

const SUBAGENT_COLLAPSE_LIMIT = 6;
const COMPACT_CANVAS_BREAKPOINT_PX = 768;

const EMPTY_MEASURED_GRAPH: MeasuredGraphState = {
  width: 0,
  height: 0,
  edges: [],
};

function useNarrowCanvasContainer(containerRef: { current: HTMLDivElement | null }): boolean {
  const [isNarrow, setIsNarrow] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track canvas container width via ResizeObserver so phone viewports and narrow panes render the stacked card layout while wide containers keep the 3-column flow graph.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const sync = (width: number) => {
      if (width <= 0) return;
      const next = width < COMPACT_CANVAS_BREAKPOINT_PX;
      setIsNarrow((previous) => (previous === next ? previous : next));
    };
    sync(element.clientWidth);
    return observeResize(element, (entries) => {
      const entry = entries[0];
      if (entry) sync(entry.contentRect.width);
    });
  }, [containerRef]);

  return isNarrow;
}

function readFlowMotionEnabled(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return true;
  }
  const root = document.documentElement;
  if (root.dataset.stardustPerf === "quiet" || root.dataset.windowBlurred === "true") {
    return false;
  }
  if (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return false;
  }
  return true;
}

function useFlowMotionEnabled(): boolean {
  const [enabled, setEnabled] = useState(readFlowMotionEnabled);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to root perf/blur attributes and prefers-reduced-motion so SVG SMIL pulse dots stop when quiet, blurred, or reduced-motion is active.
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const sync = () => {
      const next = readFlowMotionEnabled();
      setEnabled((previous) => (previous === next ? previous : next));
    };
    const rootObserver =
      typeof MutationObserver !== "undefined" ? new MutationObserver(sync) : null;
    rootObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-stardust-perf", "data-window-blurred"],
    });
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    media?.addEventListener("change", sync);
    return () => {
      rootObserver?.disconnect();
      media?.removeEventListener("change", sync);
    };
  }, []);

  return enabled;
}

function statusDotClassName(
  column: PanoramicColumnId,
  labelKey?: PanoramicThreadStatus["labelKey"],
): string {
  if (column === "running") return "bg-success";
  if (column === "needs_you") return "bg-warning animate-pulse";
  if (column === "error") return "bg-destructive";
  if (labelKey === "Phase WAITING") return "bg-info";
  return "bg-muted-foreground/55";
}

function PanoramicStatusDot({
  column,
  labelKey,
  className,
}: {
  readonly column: PanoramicColumnId;
  readonly labelKey?: PanoramicThreadStatus["labelKey"] | undefined;
  readonly className?: string | undefined;
}) {
  if (column === "running") {
    return (
      <span
        aria-hidden
        data-status-dot="running"
        className={cn(
          "relative inline-flex size-2 shrink-0 items-center justify-center",
          className,
        )}
      >
        <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/65" />
        <span className="relative inline-flex size-2 rounded-full bg-success" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      data-status-dot={column}
      className={cn(
        "size-2 shrink-0 rounded-full",
        statusDotClassName(column, labelKey),
        className,
      )}
    />
  );
}

function statusTextClassName(
  column: PanoramicColumnId,
  labelKey?: PanoramicThreadStatus["labelKey"],
): string {
  if (column === "running") return "text-success-foreground";
  if (column === "needs_you") return "text-warning-foreground";
  if (column === "error") return "text-destructive-foreground";
  if (labelKey === "Phase WAITING") return "text-info-foreground";
  return "text-muted-foreground";
}

function subagentStatusPillClassName(status: PanoramicThreadStatus): string {
  if (status.column === "running") {
    return "border-success/35 bg-success/12 text-success-foreground";
  }
  if (status.column === "needs_you") {
    return "border-warning/40 bg-warning/15 text-warning-foreground";
  }
  if (status.column === "error") {
    return "border-destructive/40 bg-destructive/12 text-destructive-foreground";
  }
  if (status.labelKey === "Phase WAITING") {
    return "border-info/35 bg-info/12 text-info-foreground";
  }
  return "border-border/60 bg-muted/45 text-muted-foreground";
}

function subagentSurfaceAccentClassName(
  status: PanoramicThreadStatus,
  highlighted: boolean,
): string {
  if (highlighted) return "";
  if (status.column === "running") return "border-success/35 bg-success/5 dark:border-success/30";
  if (status.column === "needs_you") return "border-warning/40 bg-warning/5";
  if (status.column === "error") return "border-destructive/40 bg-destructive/5";
  if (status.labelKey === "Phase WAITING") return "border-info/30 bg-info/5";
  return "";
}

function deriveAssistantCardMood(
  status: PanoramicThreadStatus,
  hasActiveSessions: boolean,
): AssistantAvatarMood {
  if (!hasActiveSessions) return "idle";
  if (status.column === "running") return "working";
  if (status.column === "needs_you") return "waiting";
  if (status.column === "error") return "error";
  return "idle";
}

function cardSurfaceClassName(highlighted: boolean, dimmed: boolean): string {
  if (highlighted) {
    return "border-primary/80 bg-card shadow-xs ring-1 ring-primary/30 dark:border-info/75 dark:bg-card dark:ring-info/25";
  }
  return cn(
    "border-border/75 bg-card/85 hover:border-border dark:border-border/80 dark:bg-card/75 dark:hover:border-foreground/25",
    dimmed && "opacity-35",
  );
}

function estimateTurns(thread: EnvironmentThreadShell): number | null {
  if (thread.visibleItemCount > 0) {
    return Math.max(1, Math.ceil(thread.visibleItemCount / 2));
  }
  return null;
}

function useMeasuredFlowEdges(
  stageRef: { current: HTMLDivElement | null },
  edges: readonly PanoramicFlowEdge[],
  enabled: boolean,
): MeasuredGraphState {
  const [measured, setMeasured] = useState<MeasuredGraphState>(EMPTY_MEASURED_GRAPH);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure card DOM anchors relative to the flow canvas whenever edges, subagent collapse DOM, or container size change.
  useEffect(() => {
    if (!enabled) return;
    const stage = stageRef.current;
    if (!stage) return;

    let frameId: number | null = null;
    const measure = () => {
      frameId = null;
      const stageRect = stage.getBoundingClientRect();
      const anchors = new Map<string, DOMRect>();
      for (const element of stage.querySelectorAll<HTMLElement>("[data-flow-node-id]")) {
        const id = element.dataset.flowNodeId;
        if (id) {
          anchors.set(id, element.getBoundingClientRect());
        }
      }
      const nextWidth = Math.ceil(stage.offsetWidth);
      const nextHeight = Math.ceil(stage.offsetHeight);
      const nextEdges: MeasuredEdge[] = [];
      for (const edge of edges) {
        const fromRect = anchors.get(edge.fromNodeId);
        const toRect = anchors.get(edge.toNodeId);
        if (!fromRect || !toRect) continue;
        const d = buildOrthogonalEdgePath(
          {
            x: fromRect.right - stageRect.left,
            y: fromRect.top + fromRect.height / 2 - stageRect.top,
          },
          {
            x: toRect.left - stageRect.left,
            y: toRect.top + toRect.height / 2 - stageRect.top,
          },
        );
        nextEdges.push({ id: edge.id, d });
      }
      setMeasured((previous) => {
        if (
          previous.width === nextWidth &&
          previous.height === nextHeight &&
          previous.edges.length === nextEdges.length &&
          previous.edges.every(
            (item, index) => item.id === nextEdges[index]?.id && item.d === nextEdges[index]?.d,
          )
        ) {
          return previous;
        }
        return { width: nextWidth, height: nextHeight, edges: nextEdges };
      });
    };

    const scheduleMeasure = () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(measure);
    };

    scheduleMeasure();
    const stopObserving = observeResize(stage, measure);
    const contentEl = stage.querySelector<HTMLElement>("[data-slot='panoramic-flow-content']");
    const mutationObserver =
      contentEl && typeof MutationObserver !== "undefined"
        ? new MutationObserver(scheduleMeasure)
        : null;
    if (contentEl && mutationObserver) {
      mutationObserver.observe(contentEl, { childList: true, subtree: true });
    }
    return () => {
      stopObserving();
      mutationObserver?.disconnect();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [edges, enabled, stageRef]);

  return measured;
}

function FlowSvgOverlay({
  measured,
  hasHover,
  activeEdgeIds,
  runningEdgeIds,
  flowMotionEnabled,
}: {
  readonly measured: MeasuredGraphState;
  readonly hasHover: boolean;
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly runningEdgeIds: ReadonlySet<string>;
  readonly flowMotionEnabled: boolean;
}) {
  if (measured.edges.length === 0 || measured.width <= 0 || measured.height <= 0) {
    return null;
  }
  const idleStaticEdges: MeasuredEdge[] = [];
  const idleRunningEdges: MeasuredEdge[] = [];
  const activeStaticEdges: MeasuredEdge[] = [];
  const activeRunningEdges: MeasuredEdge[] = [];
  for (const edge of measured.edges) {
    const isActive = hasHover && activeEdgeIds.has(edge.id);
    const isRunning = runningEdgeIds.has(edge.id);
    if (isActive && isRunning) {
      activeRunningEdges.push(edge);
    } else if (isActive) {
      activeStaticEdges.push(edge);
    } else if (isRunning) {
      idleRunningEdges.push(edge);
    } else {
      idleStaticEdges.push(edge);
    }
  }

  const renderRunningEdge = (edge: MeasuredEdge, isActive: boolean) => (
    <Fragment key={edge.id}>
      <path
        data-edge-id={edge.id}
        data-edge-active={isActive ? "true" : "false"}
        data-edge-running="true"
        d={edge.d}
        fill="none"
        strokeWidth={isActive ? 2.5 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn(
          "transition-[stroke,opacity] duration-150",
          isActive
            ? "stroke-success/75"
            : hasHover
              ? "stroke-success/25 opacity-45"
              : "stroke-success/45",
        )}
      />
      <path
        data-edge-flow="true"
        data-edge-flow-for={edge.id}
        d={edge.d}
        fill="none"
        strokeWidth={isActive ? 2.25 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn(
          "panoramic-edge-flow transition-[stroke,opacity] duration-150",
          isActive
            ? "stroke-success"
            : hasHover
              ? "stroke-success/50 opacity-45"
              : "stroke-success/90",
        )}
      />
      {flowMotionEnabled ? (
        <circle
          key={`${edge.id}:${edge.d}`}
          r={isActive ? 2.8 : 2.3}
          data-edge-pulse="true"
          data-edge-pulse-for={edge.id}
          className={cn(
            "panoramic-edge-pulse-dot fill-success",
            hasHover && !isActive && "opacity-40",
          )}
        >
          <animateMotion dur="2.2s" repeatCount="indefinite" path={edge.d} />
        </circle>
      ) : null}
    </Fragment>
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <svg
        aria-hidden
        data-slot="panoramic-flow-edges"
        width={measured.width}
        height={measured.height}
        className="block"
      >
        {idleStaticEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="false"
            data-edge-running="false"
            d={edge.d}
            fill="none"
            strokeWidth={1.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "transition-[stroke,opacity] duration-150",
              hasHover ? "stroke-border/60 opacity-25" : "stroke-border",
            )}
          />
        ))}
        {idleRunningEdges.map((edge) => renderRunningEdge(edge, false))}
        {activeStaticEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="true"
            data-edge-running="false"
            d={edge.d}
            fill="none"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-primary transition-[stroke,opacity] duration-150 dark:stroke-info"
          />
        ))}
        {activeRunningEdges.map((edge) => renderRunningEdge(edge, true))}
      </svg>
    </div>
  );
}

function MobileCanvasModeBar({
  summary,
  viewMode,
  onChange,
}: {
  readonly summary: string;
  readonly viewMode: "list" | "canvas";
  readonly onChange: (mode: "list" | "canvas") => void;
}) {
  const { t } = useOverviewText();
  const uiText = useUiText();
  const listLabel = uiText("Flat view");
  const canvasLabel = t("Panoramic board");

  return (
    <div
      data-slot="panoramic-mobile-mode-bar"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-background/90 px-3 py-2 backdrop-blur-xs"
    >
      <span className="min-w-0 truncate text-xs font-medium tabular-nums text-muted-foreground">
        {summary}
      </span>
      <div
        role="group"
        aria-label={t("Panoramic board")}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border/65 bg-muted/40 p-0.5"
      >
        <button
          type="button"
          aria-pressed={viewMode === "list"}
          onClick={() => onChange("list")}
          className={cn(
            "inline-flex h-7 min-h-7 min-w-0 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "list"
              ? "bg-background text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <ListIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{listLabel}</span>
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "canvas"}
          onClick={() => onChange("canvas")}
          className={cn(
            "inline-flex h-7 min-h-7 min-w-0 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "canvas"
              ? "bg-background text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <WorkflowIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{canvasLabel}</span>
        </button>
      </div>
    </div>
  );
}

function SessionFlowCard({
  nodeId,
  thread,
  status,
  subagentSummary,
  badgeText,
  initiatorLabel,
  startedAt,
  updatedAt,
  providerDisplay,
  nowMs,
  highlighted,
  dimmed,
  compactMobile = false,
  onHoverChange,
  onOpenThread,
  onOpenSplit,
  onToggleArchive,
}: {
  readonly nodeId: string;
  readonly thread: EnvironmentThreadShell;
  readonly status: PanoramicThreadStatus;
  readonly subagentSummary?: PanoramicSubagentSummary | undefined;
  readonly badgeText: string;
  readonly initiatorLabel: string;
  readonly startedAt: string | null;
  readonly updatedAt: string;
  readonly providerDisplay: PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly compactMobile?: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
  readonly onToggleArchive: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  const title = thread.title.trim() || t("Untitled thread");
  const modelText =
    providerDisplay.modelDisplayName ??
    shortModelName(thread.modelSelection?.model) ??
    providerDisplay.displayName;
  const effort = extractModelEffort(thread.modelSelection);
  const turns = estimateTurns(thread);
  const startLabel = formatCanvasTimestamp(startedAt, nowMs);
  const recentLabel = formatCanvasTimestamp(updatedAt, nowMs);
  const isArchived = thread.archivedAt != null;
  const canArchive = isArchived || threadRuntimeCanArchive(thread.runtime);
  const showStatusTag =
    status.column !== "done" || status.labelKey === "Phase WAITING" || isArchived;
  const isCardRunning = status.column === "running" || (subagentSummary?.running ?? 0) > 0;

  return (
    <article
      data-flow-node-id={nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      data-flow-running={isCardRunning ? "true" : undefined}
      onMouseEnter={() => onHoverChange(nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(nodeId)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onHoverChange(null);
        }
      }}
      className={cn(
        "group/flow-card relative flex min-w-0 flex-col rounded-xl border transition-[border-color,background-color,opacity,box-shadow] duration-150",
        compactMobile ? "px-3 py-2.5" : "px-3.5 py-2.5",
        cardSurfaceClassName(highlighted, dimmed),
        !highlighted && !dimmed && isCardRunning && "panoramic-card-running bg-success/[0.03]",
      )}
    >
      <div className={cn("flex min-w-0 gap-2", compactMobile ? "items-start" : "items-center")}>
        <PanoramicStatusDot
          column={status.column}
          labelKey={status.labelKey}
          className={compactMobile ? "mt-1.5" : undefined}
        />
        <button
          type="button"
          onClick={() => onOpenThread(thread)}
          className={cn(
            "min-w-0 flex-1 cursor-pointer text-left text-sm font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:underline",
            compactMobile ? "line-clamp-2 min-h-0 leading-snug" : "truncate",
          )}
        >
          {title}
        </button>

        {compactMobile ? (
          showStatusTag ? (
            <span
              className={cn(
                "mt-0.5 shrink-0 text-2xs font-medium",
                statusTextClassName(status.column, status.labelKey),
              )}
            >
              {t(status.labelKey)}
            </span>
          ) : null
        ) : (
          /* Keep provider badge and quick actions in adjacent flex slots so hover controls never overlap text. */
          <div className="relative z-10 flex shrink-0 items-center gap-1.5">
            <span
              data-slot="provider-account-badge"
              className="inline-flex max-w-32 shrink-0 items-center gap-1 truncate rounded-md border border-border/65 bg-muted/45 px-1.5 py-0.5 text-2xs leading-tight text-muted-foreground"
            >
              <MonitorIcon className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{badgeText}</span>
            </span>
            <div
              data-slot="session-hover-actions"
              className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within/flow-card:opacity-100 group-hover/flow-card:opacity-100 pointer-coarse:opacity-100"
            >
              <SharedTooltipTrigger
                label={t("Open in split")}
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={t("Open in split")}
                    onClick={() => onOpenSplit(thread)}
                  >
                    <Columns2Icon />
                  </Button>
                }
              />
              <SharedTooltipTrigger
                label={isArchived ? t("Unarchive thread") : t("Archive thread")}
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    disabled={!canArchive}
                    aria-label={isArchived ? t("Unarchive thread") : t("Archive thread")}
                    onClick={() => onToggleArchive(thread)}
                  >
                    {isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                  </Button>
                }
              />
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="inline-flex max-w-28 shrink-0 items-center gap-1 truncate">
            <span
              aria-hidden
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-success/15 text-3xs font-semibold text-success-foreground"
            >
              {Array.from(initiatorLabel)[0] ?? "•"}
            </span>
            <span className="truncate text-foreground/80">{initiatorLabel}</span>
          </span>

          <span className="inline-flex min-w-0 items-center gap-1">
            <ProviderInstanceIcon
              driverKind={providerDisplay.driverKind}
              displayName={providerDisplay.displayName}
              accentColor={providerDisplay.accentColor}
              acpRegistryAgentId={providerDisplay.acpRegistryAgentId}
              acpRegistryIconUrl={providerDisplay.acpRegistryIconUrl}
              size="compact"
              iconClassName="size-3.5"
            />
            <span className="max-w-36 truncate font-mono text-foreground/80">{modelText}</span>
          </span>

          {effort ? (
            <>
              <span aria-hidden className="text-muted-foreground/45">
                ·
              </span>
              <span className="font-mono text-muted-foreground/90">{effort}</span>
            </>
          ) : null}

          {turns !== null ? (
            <span className="tabular-nums text-muted-foreground/85">
              {t("{count} turns", { count: turns })}
            </span>
          ) : null}

          {startLabel ? (
            <span className="tabular-nums text-muted-foreground/80">
              {t("Started {time}", { time: startLabel })}
            </span>
          ) : null}

          {recentLabel ? (
            <>
              <span aria-hidden className="text-muted-foreground/45">
                ·
              </span>
              <span className="tabular-nums text-muted-foreground/80">
                {t("Recent {time}", { time: recentLabel })}
              </span>
            </>
          ) : null}
        </div>

        {!compactMobile && showStatusTag ? (
          <span
            className={cn(
              "shrink-0 font-medium",
              statusTextClassName(status.column, status.labelKey),
            )}
          >
            {t(status.labelKey)}
          </span>
        ) : null}
      </div>

      {subagentSummary && subagentSummary.total > 0 ? (
        <div
          data-slot="session-subagent-summary"
          className="mt-1.5 flex flex-wrap items-center gap-1.5 text-2xs"
        >
          <span className="font-medium text-muted-foreground tabular-nums">
            {t("Subagents badge {count}", { count: subagentSummary.total })}
          </span>
          {subagentSummary.running > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/12 px-1.5 py-0.5 font-medium tabular-nums text-success-foreground">
              <span
                aria-hidden
                className="relative inline-flex size-1.5 items-center justify-center"
              >
                <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/70" />
                <span className="relative inline-flex size-1.5 rounded-full bg-success" />
              </span>
              {t("Subagent summary running", { count: subagentSummary.running })}
            </span>
          ) : null}
          {subagentSummary.needsYou > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-1.5 py-0.5 font-medium tabular-nums text-warning-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-warning animate-pulse" />
              {t("Subagent summary attention", { count: subagentSummary.needsYou })}
            </span>
          ) : null}
          {subagentSummary.error > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive/12 px-1.5 py-0.5 font-medium tabular-nums text-destructive-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
              {t("Subagent summary failed", { count: subagentSummary.error })}
            </span>
          ) : null}
          {subagentSummary.waiting > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-info/35 bg-info/12 px-1.5 py-0.5 font-medium tabular-nums text-info-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-info" />
              {t("Subagent summary waiting", { count: subagentSummary.waiting })}
            </span>
          ) : null}
          {subagentSummary.done > 0 ? (
            <span className="inline-flex items-center rounded-full border border-border/60 bg-muted/45 px-1.5 py-0.5 tabular-nums text-muted-foreground">
              {t("Subagent summary done", { count: subagentSummary.done })}
            </span>
          ) : null}
        </div>
      ) : null}

      {compactMobile ? (
        <div className="relative z-10 mt-2 flex items-center justify-between gap-2 border-t border-border/45 pt-2">
          <span
            data-slot="provider-account-badge"
            className="inline-flex min-w-0 max-w-[60%] items-center gap-1 truncate rounded-md border border-border/65 bg-muted/45 px-1.5 py-0.5 text-2xs leading-tight text-muted-foreground"
          >
            <MonitorIcon className="size-3 shrink-0 opacity-75" aria-hidden />
            <span className="truncate">{badgeText}</span>
          </span>
          <div data-slot="session-hover-actions" className="flex shrink-0 items-center gap-1">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={t("Open in split")}
              onClick={() => onOpenSplit(thread)}
            >
              <Columns2Icon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!canArchive}
              aria-label={isArchived ? t("Unarchive thread") : t("Archive thread")}
              onClick={() => onToggleArchive(thread)}
            >
              {isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function SubagentCapsuleCard({
  child,
  providerDisplay,
  highlighted,
  dimmed,
  onHoverChange,
  onOpenThread,
}: {
  readonly child: PanoramicSessionChildItem;
  readonly providerDisplay: PanoramicProviderDisplay;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  const title = child.thread.title.trim() || t("Untitled thread");
  const statusLabel = t(child.status.labelKey);
  const tagLabel = child.kind === "subagent" ? t("Subagent tag") : t("Child session tag");
  const tooltipParts = [title, statusLabel, child.modelLabel ?? tagLabel].filter(Boolean);
  const isRunning = child.status.column === "running";

  return (
    <button
      type="button"
      data-flow-node-id={child.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      data-flow-running={isRunning ? "true" : undefined}
      data-subagent-status={child.status.column}
      aria-label={tooltipParts.join(" · ")}
      onClick={() => onOpenThread(child.thread)}
      onMouseEnter={() => onHoverChange(child.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(child.nodeId)}
      onBlur={() => onHoverChange(null)}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
        subagentSurfaceAccentClassName(child.status, highlighted),
        !highlighted && !dimmed && isRunning && "panoramic-card-running",
      )}
    >
      <PanoramicStatusDot column={child.status.column} labelKey={child.status.labelKey} />
      <ProviderInstanceIcon
        driverKind={providerDisplay.driverKind}
        displayName={providerDisplay.displayName}
        accentColor={providerDisplay.accentColor}
        acpRegistryAgentId={providerDisplay.acpRegistryAgentId}
        acpRegistryIconUrl={providerDisplay.acpRegistryIconUrl}
        size="compact"
        iconClassName="size-3.5"
      />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground/90">
        {title}
      </span>
      <span
        data-slot="subagent-status-pill"
        className={cn(
          "shrink-0 rounded-full border px-1.5 py-0.5 text-3xs font-medium leading-none whitespace-nowrap",
          subagentStatusPillClassName(child.status),
        )}
      >
        {statusLabel}
      </span>
    </button>
  );
}

function SessionGroupCard({
  group,
  projectsByKey,
  highlighted,
  dimmed,
  onHoverChange,
}: {
  readonly group: PanoramicSessionGroup;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
}) {
  const { t } = useOverviewText();
  const project = group.projectKey ? (projectsByKey.get(group.projectKey) ?? null) : null;
  const label =
    group.kind === "standalone"
      ? t("Not in conversation")
      : (group.title ?? project?.title ?? t("No project"));

  return (
    <div
      tabIndex={0}
      data-flow-node-id={group.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      onMouseEnter={() => onHoverChange(group.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(group.nodeId)}
      onBlur={() => onHoverChange(null)}
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/65 text-muted-foreground">
        {group.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4.5" />
        ) : group.kind === "assistant" && group.assistantThread ? (
          <AssistantAvatar
            preset={
              group.assistantThread.assistantProfile?.kind === "butler"
                ? "butler"
                : group.assistantThread.assistantProfile?.preset
            }
            seed={group.assistantThread.id}
            size="sm"
          />
        ) : group.kind === "room" ? (
          <UsersIcon className="size-4" aria-hidden />
        ) : group.kind === "workflow" ? (
          <WorkflowIcon className="size-4" aria-hidden />
        ) : (
          <MessagesSquareIcon className="size-4" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{label}</span>
        <span className="block truncate text-xs tabular-nums text-muted-foreground">
          {t("{count} sessions", { count: group.totalSessionCount })}
        </span>
      </span>
    </div>
  );
}

function InitiatorCard({
  initiator,
  projectsByKey,
  highlighted,
  dimmed,
  onHoverChange,
}: {
  readonly initiator: PanoramicInitiatorNode;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
}) {
  const { t } = useOverviewText();
  const project = initiator.projectKey ? (projectsByKey.get(initiator.projectKey) ?? null) : null;
  const label =
    initiator.kind === "user" ? t("Me") : (initiator.title ?? project?.title ?? t("No project"));

  return (
    <div
      tabIndex={0}
      data-flow-node-id={initiator.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      onMouseEnter={() => onHoverChange(initiator.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(initiator.nodeId)}
      onBlur={() => onHoverChange(null)}
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/65 text-muted-foreground">
        {initiator.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4.5" />
        ) : (
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-success/15 text-xs font-semibold text-success-foreground">
            {Array.from(label)[0] ?? "•"}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{label}</span>
        <span className="block truncate text-xs tabular-nums text-muted-foreground">
          {t("{count} sessions", { count: initiator.sessionCount })}
        </span>
      </span>
    </div>
  );
}

interface SessionsCanvasProps {
  readonly mode: "sessions";
  readonly data: SessionsPanoramicResult;
  readonly groupBy: PanoramicSessionGroupBy;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly resolveProviderDisplay: (thread: EnvironmentThreadShell) => PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
  readonly onToggleArchive: (thread: EnvironmentThreadShell) => void;
}

interface AssistantsCanvasProps {
  readonly mode: "assistants";
  readonly data: AssistantsPanoramicResult;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly resolveProviderDisplay: (thread: EnvironmentThreadShell) => PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenAssistant: (assistant: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
  readonly onToggleArchive: (thread: EnvironmentThreadShell) => void;
}

export type PanoramicFlowCanvasProps = SessionsCanvasProps | AssistantsCanvasProps;

function SessionsCanvasBody(props: SessionsCanvasProps) {
  const { t } = useOverviewText();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useNarrowCanvasContainer(containerRef);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(() => new Set());
  const [mobileViewMode, setMobileViewMode] = useState<"list" | "canvas">("list");

  const toggleSessionSubagents = (threadKey: string) => {
    setExpandedSessions((previous) => {
      const next = new Set(previous);
      if (next.has(threadKey)) {
        next.delete(threadKey);
      } else {
        next.add(threadKey);
      }
      return next;
    });
  };

  const hasSubagents = props.data.groups.some((group) =>
    group.sessions.some((session) => session.subagents.length > 0),
  );

  const allNodeIds = new Set<string>();
  const runningNodeIds = new Set<string>();
  const sessionHasRunningSubagentNodeIds = new Set<string>();
  for (const group of props.data.groups) {
    allNodeIds.add(group.nodeId);
    for (const session of group.sessions) {
      allNodeIds.add(session.nodeId);
      if (session.ownStatus.column === "running") {
        runningNodeIds.add(session.nodeId);
      }
      if (session.subagentSummary.running > 0) {
        sessionHasRunningSubagentNodeIds.add(session.nodeId);
      }
      const visibleChildren = expandedSessions.has(session.threadKey)
        ? session.subagents
        : session.subagents.slice(0, SUBAGENT_COLLAPSE_LIMIT);
      for (const child of visibleChildren) {
        allNodeIds.add(child.nodeId);
        if (child.status.column === "running") {
          runningNodeIds.add(child.nodeId);
        }
      }
    }
  }
  const runningEdgeIds = new Set<string>();
  for (const edge of props.data.edges) {
    const isEdgeRunning =
      edge.isRunning !== undefined
        ? edge.isRunning
        : edge.stage === "left-to-mid"
          ? runningNodeIds.has(edge.toNodeId) || sessionHasRunningSubagentNodeIds.has(edge.toNodeId)
          : runningNodeIds.has(edge.toNodeId);
    if (isEdgeRunning) {
      runningEdgeIds.add(edge.id);
    }
  }
  const flowMotionEnabled = useFlowMotionEnabled();
  const effectiveHoveredId =
    hoveredNodeId !== null && allNodeIds.has(hoveredNodeId) ? hoveredNodeId : null;
  const hoverChain = resolveHoverChain(effectiveHoveredId, props.data.edges);
  const showMobileList = isMobile && mobileViewMode === "list";
  const measured = useMeasuredFlowEdges(stageRef, props.data.edges, !showMobileList);

  const isHighlighted = (nodeId: string) =>
    effectiveHoveredId !== null && hoverChain.activeNodeIds.has(nodeId);
  const isDimmed = (nodeId: string) =>
    effectiveHoveredId !== null && !hoverChain.activeNodeIds.has(nodeId);

  const renderSessionCard = (session: PanoramicSessionItem, compactMobile = false) => {
    const providerDisplay = props.resolveProviderDisplay(session.thread);
    const initiatorLabel =
      props.groupBy === "conversation" && session.projectTitle ? session.projectTitle : t("Me");
    return (
      <SessionFlowCard
        nodeId={session.nodeId}
        thread={session.thread}
        status={session.ownStatus}
        subagentSummary={session.subagentSummary}
        badgeText={providerDisplay.displayName}
        initiatorLabel={initiatorLabel}
        startedAt={session.startedAt}
        updatedAt={session.updatedAt}
        providerDisplay={providerDisplay}
        nowMs={props.nowMs}
        highlighted={isHighlighted(session.nodeId)}
        dimmed={isDimmed(session.nodeId)}
        compactMobile={compactMobile}
        onHoverChange={setHoveredNodeId}
        onOpenThread={props.onOpenThread}
        onOpenSplit={props.onOpenSplit}
        onToggleArchive={props.onToggleArchive}
      />
    );
  };

  const mobileSummary = t("Col sessions {count}", { count: props.data.totalSessions });

  const outerGridClassName = hasSubagents
    ? "grid grid-cols-[196px_minmax(360px,560px)_248px] gap-x-12"
    : "grid grid-cols-[196px_minmax(360px,680px)] gap-x-12";

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {showMobileList ? (
        <div
          data-slot="panoramic-flow-canvas"
          data-mobile-view="list"
          className="panoramic-graph flex min-w-0 flex-1 flex-col bg-muted/15 pb-safe dark:bg-background"
        >
          <MobileCanvasModeBar
            summary={mobileSummary}
            viewMode={mobileViewMode}
            onChange={setMobileViewMode}
          />
          <div
            data-slot="panoramic-flow-content"
            className="flex min-w-0 flex-col gap-4 px-3 pt-3 pb-5"
          >
            {props.data.groups.map((group) => (
              <section key={group.key} className="flex min-w-0 flex-col gap-2">
                <SessionGroupCard
                  group={group}
                  projectsByKey={props.projectsByKey}
                  highlighted={isHighlighted(group.nodeId)}
                  dimmed={isDimmed(group.nodeId)}
                  onHoverChange={setHoveredNodeId}
                />
                <div className="flex min-w-0 flex-col gap-2 pl-2">
                  {group.sessions.map((session) => {
                    const isExpanded = expandedSessions.has(session.threadKey);
                    const hasOverflow = session.subagents.length > SUBAGENT_COLLAPSE_LIMIT;
                    const visibleSubagents =
                      hasOverflow && !isExpanded
                        ? session.subagents.slice(0, SUBAGENT_COLLAPSE_LIMIT)
                        : session.subagents;
                    const hiddenCount = session.subagents.length - visibleSubagents.length;

                    return (
                      <div key={session.threadKey} className="flex min-w-0 flex-col gap-1.5">
                        {renderSessionCard(session, true)}
                        {session.subagents.length > 0 ? (
                          <div className="ml-2.5 flex min-w-0 flex-col gap-1.5 border-l-2 border-border/60 pl-2.5">
                            {visibleSubagents.map((child) => (
                              <SubagentCapsuleCard
                                key={child.threadKey}
                                child={child}
                                providerDisplay={props.resolveProviderDisplay(child.thread)}
                                highlighted={isHighlighted(child.nodeId)}
                                dimmed={isDimmed(child.nodeId)}
                                onHoverChange={setHoveredNodeId}
                                onOpenThread={props.onOpenThread}
                              />
                            ))}
                            {hasOverflow ? (
                              <button
                                type="button"
                                data-slot="subagents-expand-toggle"
                                data-session-key={session.threadKey}
                                onClick={() => toggleSessionSubagents(session.threadKey)}
                                className="flex min-h-8 w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-border/80 bg-card/55 px-2.5 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-border hover:bg-card hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                              >
                                {isExpanded
                                  ? t("Show less")
                                  : t("Show {count} more", { count: hiddenCount })}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            isMobile && "min-h-[360px] pb-safe",
          )}
        >
          {isMobile ? (
            <MobileCanvasModeBar
              summary={mobileSummary}
              viewMode={mobileViewMode}
              onChange={setMobileViewMode}
            />
          ) : null}
          <div
            data-slot="panoramic-flow-canvas"
            className={cn(
              "panoramic-graph flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-muted/15 dark:bg-background",
              isMobile &&
                "w-full max-w-full touch-pan-x touch-pan-y [-webkit-overflow-scrolling:touch]",
            )}
          >
            <div
              className={cn(
                "relative flex min-h-full w-full flex-1 flex-col",
                hasSubagents ? "min-w-[940px]" : "min-w-[644px]",
              )}
            >
              <div
                className={cn(
                  "sticky top-0 z-20 border-b border-border/60 bg-background/90 px-5 py-2.5 text-xs font-medium text-muted-foreground/85 backdrop-blur-xs select-none",
                  outerGridClassName,
                )}
              >
                <span>
                  {props.groupBy === "project" ? t("Col project") : t("Col conversation")}
                </span>
                <span className="tabular-nums">
                  {t("Col sessions {count}", { count: props.data.totalSessions })}
                </span>
                {hasSubagents ? <span>{t("Col subagents")}</span> : null}
              </div>

              <div ref={stageRef} className="relative flex-1 px-5 py-5">
                <FlowSvgOverlay
                  measured={measured}
                  hasHover={effectiveHoveredId !== null}
                  activeEdgeIds={hoverChain.activeEdgeIds}
                  runningEdgeIds={runningEdgeIds}
                  flowMotionEnabled={flowMotionEnabled}
                />

                <div
                  data-slot="panoramic-flow-content"
                  className="relative z-10 flex flex-col gap-6"
                >
                  {props.data.groups.map((group) => (
                    <div key={group.key} className={cn(outerGridClassName, "items-start")}>
                      <SessionGroupCard
                        group={group}
                        projectsByKey={props.projectsByKey}
                        highlighted={isHighlighted(group.nodeId)}
                        dimmed={isDimmed(group.nodeId)}
                        onHoverChange={setHoveredNodeId}
                      />

                      {hasSubagents ? (
                        <div className="col-span-2 flex min-w-0 flex-col gap-2.5">
                          {group.sessions.map((session) => {
                            const isExpanded = expandedSessions.has(session.threadKey);
                            const hasOverflow = session.subagents.length > SUBAGENT_COLLAPSE_LIMIT;
                            const visibleSubagents =
                              hasOverflow && !isExpanded
                                ? session.subagents.slice(0, SUBAGENT_COLLAPSE_LIMIT)
                                : session.subagents;
                            const hiddenCount = session.subagents.length - visibleSubagents.length;

                            return (
                              <div
                                key={session.threadKey}
                                className="grid min-w-0 grid-cols-[minmax(0,1fr)_248px] items-start gap-x-12"
                              >
                                {renderSessionCard(session)}
                                <div className="flex min-w-0 flex-col gap-1.5">
                                  {visibleSubagents.map((child) => (
                                    <SubagentCapsuleCard
                                      key={child.threadKey}
                                      child={child}
                                      providerDisplay={props.resolveProviderDisplay(child.thread)}
                                      highlighted={isHighlighted(child.nodeId)}
                                      dimmed={isDimmed(child.nodeId)}
                                      onHoverChange={setHoveredNodeId}
                                      onOpenThread={props.onOpenThread}
                                    />
                                  ))}
                                  {hasOverflow ? (
                                    <button
                                      type="button"
                                      data-slot="subagents-expand-toggle"
                                      data-session-key={session.threadKey}
                                      onClick={() => toggleSessionSubagents(session.threadKey)}
                                      className="flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-border/80 bg-card/55 px-2.5 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-border hover:bg-card hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                                    >
                                      {isExpanded
                                        ? t("Show less")
                                        : t("Show {count} more", { count: hiddenCount })}
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex min-w-0 flex-col gap-2.5">
                          {group.sessions.map((session) => (
                            <div key={session.threadKey} className="min-w-0">
                              {renderSessionCard(session)}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AssistantsCanvasBody(props: AssistantsCanvasProps) {
  const { t } = useOverviewText();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useNarrowCanvasContainer(containerRef);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [mobileViewMode, setMobileViewMode] = useState<"list" | "canvas">("list");

  const allNodeIds = new Set<string>();
  const runningNodeIds = new Set<string>();
  for (const initiator of props.data.initiators) {
    allNodeIds.add(initiator.nodeId);
  }
  for (const row of props.data.assistants) {
    allNodeIds.add(row.nodeId);
    if (row.status.column === "running" && row.sessions.length > 0) {
      runningNodeIds.add(row.nodeId);
    }
    for (const session of row.sessions) {
      allNodeIds.add(session.nodeId);
      if (session.status.column === "running") {
        runningNodeIds.add(session.nodeId);
      }
    }
  }
  const runningEdgeIds = new Set<string>();
  for (const edge of props.data.edges) {
    const isEdgeRunning =
      edge.isRunning !== undefined ? edge.isRunning : runningNodeIds.has(edge.toNodeId);
    if (isEdgeRunning) {
      runningEdgeIds.add(edge.id);
    }
  }
  const flowMotionEnabled = useFlowMotionEnabled();
  const effectiveHoveredId =
    hoveredNodeId !== null && allNodeIds.has(hoveredNodeId) ? hoveredNodeId : null;
  const hoverChain = resolveHoverChain(effectiveHoveredId, props.data.edges);
  const showMobileList = isMobile && mobileViewMode === "list";
  const measured = useMeasuredFlowEdges(stageRef, props.data.edges, !showMobileList);

  const isHighlighted = (nodeId: string) =>
    effectiveHoveredId !== null && hoverChain.activeNodeIds.has(nodeId);
  const isDimmed = (nodeId: string) =>
    effectiveHoveredId !== null && !hoverChain.activeNodeIds.has(nodeId);

  const renderAssistantSession = (
    session: PanoramicAssistantSessionItem,
    compactMobile = false,
  ) => {
    const providerDisplay = props.resolveProviderDisplay(session.thread);
    const badgeText =
      session.kind === "assistant_chat" ? t("Assistant chat tag") : t("Delegated task tag");
    const initiatorLabel =
      session.kind === "delegated_task" && session.projectTitle
        ? session.projectTitle
        : t("Direct assistant chat");

    return (
      <SessionFlowCard
        key={session.nodeId}
        nodeId={session.nodeId}
        thread={session.thread}
        status={session.status}
        badgeText={badgeText}
        initiatorLabel={initiatorLabel}
        startedAt={session.startedAt}
        updatedAt={session.updatedAt}
        providerDisplay={providerDisplay}
        nowMs={props.nowMs}
        highlighted={isHighlighted(session.nodeId)}
        dimmed={isDimmed(session.nodeId)}
        compactMobile={compactMobile}
        onHoverChange={setHoveredNodeId}
        onOpenThread={props.onOpenThread}
        onOpenSplit={props.onOpenSplit}
        onToggleArchive={props.onToggleArchive}
      />
    );
  };

  const renderAssistantHeaderButton = (row: AssistantsPanoramicResult["assistants"][number]) => {
    const providerDisplay = props.resolveProviderDisplay(row.assistant);
    const isButler = row.assistant.assistantProfile?.kind === "butler";
    const modelText =
      providerDisplay.modelDisplayName ??
      shortModelName(row.assistant.modelSelection?.model) ??
      providerDisplay.displayName;
    const statusLine =
      row.sessions.length === 0
        ? t("No sessions in period")
        : t("Assistant active summary", {
            status: t(row.status.labelKey),
            count: row.sessions.length,
          });
    const mood = deriveAssistantCardMood(row.status, row.sessions.length > 0);
    const highlighted = isHighlighted(row.nodeId);
    const dimmed = isDimmed(row.nodeId);
    const isRunning = row.status.column === "running" && row.sessions.length > 0;

    return (
      <button
        type="button"
        data-flow-node-id={row.nodeId}
        data-flow-highlighted={highlighted ? "true" : undefined}
        data-flow-running={isRunning ? "true" : undefined}
        onClick={() => props.onOpenAssistant(row.assistant)}
        onMouseEnter={() => setHoveredNodeId(row.nodeId)}
        onMouseLeave={() => setHoveredNodeId(null)}
        onFocus={() => setHoveredNodeId(row.nodeId)}
        onBlur={() => setHoveredNodeId(null)}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          cardSurfaceClassName(highlighted, dimmed),
          !highlighted && !dimmed && isRunning && "panoramic-card-running bg-success/[0.03]",
        )}
      >
        <span className="relative shrink-0">
          <AssistantAvatar
            preset={isButler ? "butler" : row.assistant.assistantProfile?.preset}
            seed={row.assistant.id}
            size="md"
            mood={mood}
          />
          <span
            aria-hidden
            className="absolute -right-1 -bottom-1 flex size-4.5 items-center justify-center rounded-full border border-border/80 bg-card shadow-2xs"
          >
            <ProviderInstanceIcon
              driverKind={providerDisplay.driverKind}
              displayName={providerDisplay.displayName}
              accentColor={providerDisplay.accentColor}
              acpRegistryAgentId={providerDisplay.acpRegistryAgentId}
              acpRegistryIconUrl={providerDisplay.acpRegistryIconUrl}
              size="compact"
              iconClassName="size-2.5"
            />
          </span>
        </span>

        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            {isRunning ? <PanoramicStatusDot column="running" /> : null}
            <span className="min-w-0 truncate text-sm font-semibold leading-snug text-foreground">
              {row.assistant.title}
            </span>
          </span>
          <span className="block truncate text-xs leading-snug text-muted-foreground">
            {statusLine}
          </span>
          <span className="block truncate font-mono text-2xs leading-snug text-muted-foreground/80">
            {modelText}
          </span>
        </span>
      </button>
    );
  };

  const mobileSummary = t("Col sessions {count}", { count: props.data.visibleSessionCount });

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {showMobileList ? (
        <div
          data-slot="panoramic-flow-canvas"
          data-mobile-view="list"
          className="panoramic-graph flex min-w-0 flex-1 flex-col bg-muted/15 pb-safe dark:bg-background"
        >
          <MobileCanvasModeBar
            summary={mobileSummary}
            viewMode={mobileViewMode}
            onChange={setMobileViewMode}
          />
          <div
            data-slot="panoramic-flow-content"
            className="flex min-w-0 flex-col gap-4 px-3 pt-3 pb-5"
          >
            {props.data.initiators.length > 0 ? (
              <section className="flex min-w-0 flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("Col initiator")}
                </span>
                <div className="flex gap-2 overflow-x-auto pb-0.5 [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {props.data.initiators.map((initiator) => (
                    <div key={initiator.key} className="min-w-44 max-w-60 shrink-0">
                      <InitiatorCard
                        initiator={initiator}
                        projectsByKey={props.projectsByKey}
                        highlighted={isHighlighted(initiator.nodeId)}
                        dimmed={isDimmed(initiator.nodeId)}
                        onHoverChange={setHoveredNodeId}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <div className="flex min-w-0 flex-col gap-3">
              {props.data.assistants.map((row) => (
                <section key={row.assistantKey} className="flex min-w-0 flex-col gap-2">
                  {renderAssistantHeaderButton(row)}
                  {row.sessions.length > 0 ? (
                    <div className="ml-2.5 flex min-w-0 flex-col gap-2 border-l-2 border-border/60 pl-2.5">
                      {row.sessions.map((session) => renderAssistantSession(session, true))}
                    </div>
                  ) : null}
                </section>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            isMobile && "min-h-[360px] pb-safe",
          )}
        >
          {isMobile ? (
            <MobileCanvasModeBar
              summary={mobileSummary}
              viewMode={mobileViewMode}
              onChange={setMobileViewMode}
            />
          ) : null}
          <div
            data-slot="panoramic-flow-canvas"
            className={cn(
              "panoramic-graph flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-muted/15 dark:bg-background",
              isMobile &&
                "w-full max-w-full touch-pan-x touch-pan-y [-webkit-overflow-scrolling:touch]",
            )}
          >
            <div className="relative flex min-h-full w-full min-w-[940px] flex-1 flex-col">
              <div className="sticky top-0 z-20 grid grid-cols-[196px_248px_minmax(360px,560px)] gap-x-12 border-b border-border/60 bg-background/90 px-5 py-2.5 text-xs font-medium text-muted-foreground/85 backdrop-blur-xs select-none">
                <span>{t("Col initiator")}</span>
                <span>{t("Col assistants")}</span>
                <span className="tabular-nums">
                  {t("Col sessions {count}", { count: props.data.visibleSessionCount })}
                </span>
              </div>

              <div ref={stageRef} className="relative flex-1 px-5 py-5">
                <FlowSvgOverlay
                  measured={measured}
                  hasHover={effectiveHoveredId !== null}
                  activeEdgeIds={hoverChain.activeEdgeIds}
                  runningEdgeIds={runningEdgeIds}
                  flowMotionEnabled={flowMotionEnabled}
                />

                <div className="relative z-10 grid grid-cols-[196px_248px_minmax(360px,560px)] items-start gap-x-12">
                  <div className="flex min-w-0 flex-col gap-3">
                    {props.data.initiators.map((initiator) => (
                      <InitiatorCard
                        key={initiator.key}
                        initiator={initiator}
                        projectsByKey={props.projectsByKey}
                        highlighted={isHighlighted(initiator.nodeId)}
                        dimmed={isDimmed(initiator.nodeId)}
                        onHoverChange={setHoveredNodeId}
                      />
                    ))}
                  </div>

                  <div className="col-span-2 flex min-w-0 flex-col gap-3">
                    {props.data.assistants.map((row) => (
                      <div
                        key={row.assistantKey}
                        className="grid min-w-0 grid-cols-[248px_minmax(0,1fr)] items-start gap-x-12"
                      >
                        {renderAssistantHeaderButton(row)}

                        <div className="flex min-w-0 flex-col gap-2">
                          {row.sessions.map((session) => renderAssistantSession(session))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PanoramicFlowCanvas(props: PanoramicFlowCanvasProps) {
  if (props.mode === "sessions") {
    return <SessionsCanvasBody {...props} />;
  }
  return <AssistantsCanvasBody {...props} />;
}
