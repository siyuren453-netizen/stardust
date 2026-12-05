import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckIcon,
  Columns2Icon,
  ListIcon,
  MessagesSquareIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import {
  AgentStatusMark,
  AgentStatusRing,
  type AgentStatus,
} from "../components/shell/AgentStatusMark";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { useUiText } from "~/i18n/useUiText";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { useOverviewText } from "./i18n/overviewText";
import {
  buildOrthogonalEdgePath,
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
  readonly effortLabel?: string | null | undefined;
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

const GLIMMER_WARN_DOT_CLASS = "inline-block size-[7px] shrink-0 rounded-full bg-(--glimmer-warn)";

const GLIMMER_WARN_PILL_CLASS =
  "inline-flex h-4.5 shrink-0 items-center rounded-full border border-(--glimmer-warn)/30 bg-(--glimmer-warn-soft) px-1.5 text-2xs leading-4.5 font-semibold whitespace-nowrap text-(--glimmer-warn)";

function formatElapsedSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

const sharedSecondTickListeners = new Set<(nowMs: number) => void>();
let sharedSecondTickTimer: number | null = null;
let sharedSecondTickVisibilityBound = false;

function isPanoramicDocumentHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.hidden === true || document.visibilityState === "hidden";
}

function stopSharedSecondTickTimer(): void {
  if (sharedSecondTickTimer !== null) {
    window.clearInterval(sharedSecondTickTimer);
    sharedSecondTickTimer = null;
  }
}

function notifySharedSecondTickListeners(): void {
  const now = Date.now();
  for (const listener of sharedSecondTickListeners) {
    listener(now);
  }
}

function syncSharedSecondTickTimer(): void {
  if (typeof window === "undefined") return;
  if (sharedSecondTickListeners.size === 0 || isPanoramicDocumentHidden()) {
    stopSharedSecondTickTimer();
    return;
  }
  if (sharedSecondTickTimer === null) {
    sharedSecondTickTimer = window.setInterval(notifySharedSecondTickListeners, 1000);
  }
}

function handleSharedSecondTickVisibilityChange(): void {
  if (isPanoramicDocumentHidden()) {
    stopSharedSecondTickTimer();
    return;
  }
  notifySharedSecondTickListeners();
  syncSharedSecondTickTimer();
}

function subscribeSharedSecondTick(listener: (nowMs: number) => void): () => void {
  sharedSecondTickListeners.add(listener);
  if (!sharedSecondTickVisibilityBound && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleSharedSecondTickVisibilityChange);
    sharedSecondTickVisibilityBound = true;
  }
  syncSharedSecondTickTimer();
  return () => {
    sharedSecondTickListeners.delete(listener);
    if (sharedSecondTickListeners.size === 0) {
      stopSharedSecondTickTimer();
      if (sharedSecondTickVisibilityBound && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleSharedSecondTickVisibilityChange);
        sharedSecondTickVisibilityBound = false;
      }
    }
  };
}

function RunningElapsedText({
  startedAt,
  fallbackNowMs,
  fallbackLabel,
  className,
}: {
  readonly startedAt: string | null;
  readonly fallbackNowMs: number;
  readonly fallbackLabel: string;
  readonly className?: string | undefined;
}) {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const startedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const hasValidStart = Number.isFinite(startedMs);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Math.max(Date.now(), fallbackNowMs));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Share one visibility-aware 1s clock across all running cards and pause when hidden.
  useEffect(() => {
    if (!hasValidStart || keepAliveHidden) return;
    return subscribeSharedSecondTick(setTickNowMs);
  }, [hasValidStart, keepAliveHidden]);

  if (!hasValidStart) {
    return (
      <span className={cn("font-medium whitespace-nowrap text-(--glimmer-lamp-text)", className)}>
        {fallbackLabel}
      </span>
    );
  }

  const effectiveNow = Math.max(tickNowMs, fallbackNowMs);
  const elapsedSec = Math.max(0, Math.floor((effectiveNow - startedMs) / 1000));
  return (
    <span
      className={cn(
        "glimmer-num tabular-nums font-medium whitespace-nowrap text-(--glimmer-lamp-text)",
        className,
      )}
    >
      {formatElapsedSeconds(elapsedSec)}
    </span>
  );
}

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

function toAgentStatus(column: PanoramicColumnId): AgentStatus {
  if (column === "running") return "running";
  if (column === "needs_you") return "waiting";
  if (column === "error") return "error";
  return "idle";
}

function PanoramicStatusMark({
  column,
  labelKey,
  size = "md",
  providerDisplay,
  className,
}: {
  readonly column: PanoramicColumnId;
  readonly labelKey?: PanoramicThreadStatus["labelKey"] | undefined;
  readonly size?: "sm" | "md" | undefined;
  readonly providerDisplay?: PanoramicProviderDisplay | undefined;
  readonly className?: string | undefined;
}) {
  if (column === "running") {
    return (
      <span
        aria-hidden
        data-status-dot="running"
        className={cn(
          "inline-grid shrink-0 place-items-center",
          providerDisplay ? "size-5.5" : size === "sm" ? "size-3.5" : "size-4",
          className,
        )}
      >
        {providerDisplay ? (
          <AgentStatusMark
            driverKind={providerDisplay.driverKind}
            displayName={providerDisplay.displayName}
            status="running"
          />
        ) : (
          <span className="relative inline-block size-3.5 shrink-0">
            <AgentStatusRing status="running" />
          </span>
        )}
      </span>
    );
  }
  if (column === "needs_you") {
    return (
      <span
        aria-hidden
        data-status-dot="needs_you"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className={GLIMMER_WARN_DOT_CLASS} />
      </span>
    );
  }
  if (column === "error") {
    return (
      <span
        aria-hidden
        data-status-dot="error"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className="inline-block size-[7px] rounded-full bg-(--glimmer-bad)" />
      </span>
    );
  }
  if (labelKey === "Phase WAITING") {
    return (
      <span
        aria-hidden
        data-status-dot="waiting"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className="inline-block size-1.5 rounded-full border border-muted-foreground/65" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      data-status-dot={column}
      className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
    >
      <CheckIcon className="size-3.5 stroke-2 text-muted-foreground/75" />
    </span>
  );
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

function cardSurfaceClassName(
  highlighted: boolean,
  dimmed: boolean,
  running = false,
  column?: PanoramicColumnId,
): string {
  if (column === "needs_you" || column === "error") {
    return cn(
      column === "needs_you"
        ? "border-(--glimmer-warn)/45 bg-(--glimmer-warn-soft)/55"
        : "border-(--glimmer-bad)/50 bg-(--glimmer-bad)/8",
      dimmed && "opacity-35",
      highlighted && "ring-1 ring-current/20",
    );
  }
  if (highlighted) {
    return "border-(--glimmer-line-strong) bg-(--glimmer-pick-desk) ring-1 ring-(--glimmer-line-strong) shadow-sm";
  }
  if (dimmed) {
    return "border-(--glimmer-line) bg-(--glimmer-raise)/42 opacity-35";
  }
  if (running) {
    return "border-(--glimmer-lamp-ring) bg-(--glimmer-raise)/92 ring-1 ring-(--glimmer-lamp-ring)/55 shadow-xs hover:border-(--glimmer-lamp-text)/45 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-raise)/76";
  }
  return "border-(--glimmer-line) bg-(--glimmer-raise)/84 shadow-xs hover:border-(--glimmer-line-strong) hover:bg-(--glimmer-raise) [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-raise)/72";
}

function estimateTurns(thread: EnvironmentThreadShell): number | null {
  if (thread.visibleItemCount > 0) {
    return Math.max(1, Math.ceil(thread.visibleItemCount / 2));
  }
  return null;
}

interface FlowEdgeAnchor {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
}

function buildFlowTopologyKey(
  visibleNodeIds: Iterable<string>,
  edges: readonly PanoramicFlowEdge[],
): string {
  const nodePart = Array.from(visibleNodeIds).join("\u001f");
  const edgePart = edges
    .map((edge) => `${edge.id}\u001e${edge.fromNodeId}\u001e${edge.toNodeId}`)
    .join("\u001f");
  return `${nodePart}\u001d${edgePart}`;
}

function parseFlowEdgesFromTopologyKey(topologyKey: string): readonly FlowEdgeAnchor[] {
  const separatorIndex = topologyKey.indexOf("\u001d");
  if (separatorIndex === -1) return [];
  const edgePart = topologyKey.slice(separatorIndex + 1);
  if (edgePart.length === 0) return [];
  const result: FlowEdgeAnchor[] = [];
  for (const entry of edgePart.split("\u001f")) {
    const [id, fromNodeId, toNodeId] = entry.split("\u001e");
    if (id && fromNodeId && toNodeId) {
      result.push({ id, fromNodeId, toNodeId });
    }
  }
  return result;
}

function useMeasuredFlowEdges(
  stageRef: { current: HTMLDivElement | null },
  topologyKey: string,
  enabled: boolean,
): MeasuredGraphState {
  const [measured, setMeasured] = useState<MeasuredGraphState>(EMPTY_MEASURED_GRAPH);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure card DOM anchors relative to the flow canvas only when node topology or observed stage/card dimensions change.
  useEffect(() => {
    if (!enabled) return;
    const stage = stageRef.current;
    if (!stage) return;

    const edges = parseFlowEdgesFromTopologyKey(topologyKey);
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
        const fromAnchorY = fromRect.top + Math.min(fromRect.height / 2, 22) - stageRect.top;
        const toAnchorY = toRect.top + Math.min(toRect.height / 2, 22) - stageRect.top;
        const d = buildOrthogonalEdgePath(
          {
            x: fromRect.right - stageRect.left,
            y: fromAnchorY,
          },
          {
            x: toRect.left - stageRect.left,
            y: toAnchorY,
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

    const observedElements: Element[] = [stage];
    const contentEl = stage.querySelector<HTMLElement>("[data-slot='panoramic-flow-content']");
    if (contentEl && contentEl !== stage) {
      observedElements.push(contentEl);
    }
    for (const nodeEl of stage.querySelectorAll<HTMLElement>("[data-flow-node-id]")) {
      observedElements.push(nodeEl);
    }

    scheduleMeasure();
    const stopObserving = observeResize(observedElements, scheduleMeasure);
    return () => {
      stopObserving();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [enabled, stageRef, topologyKey]);

  return measured;
}

function FlowSvgOverlay({
  measured,
  hasHover,
  activeEdgeIds,
  runningEdgeIds,
}: {
  readonly measured: MeasuredGraphState;
  readonly hasHover: boolean;
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly runningEdgeIds: ReadonlySet<string>;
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
            strokeWidth={1}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "stroke-(--glimmer-line-strong) transition-[stroke,opacity] duration-150",
              hasHover && "opacity-30",
            )}
          />
        ))}
        {idleRunningEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="false"
            data-edge-running="true"
            d={edge.d}
            fill="none"
            strokeWidth={1.15}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "stroke-(--glimmer-lamp-text) transition-[stroke,opacity] duration-150",
              hasHover ? "opacity-30" : "opacity-75",
            )}
          />
        ))}
        {activeStaticEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="true"
            data-edge-running="false"
            d={edge.d}
            fill="none"
            strokeWidth={1.35}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-foreground/75 transition-[stroke,opacity] duration-150"
          />
        ))}
        {activeRunningEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="true"
            data-edge-running="true"
            d={edge.d}
            fill="none"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-(--glimmer-lamp) transition-[stroke,opacity] duration-150"
          />
        ))}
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
  const canvasLabel = t("Flow graph");

  return (
    <div
      data-slot="panoramic-mobile-mode-bar"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-(--glimmer-line) px-3.5 py-1.5"
    >
      <span className="glimmer-num tabular-nums min-w-0 truncate text-2xs font-medium text-muted-foreground">
        {summary}
      </span>
      <div
        role="group"
        aria-label={t("Panoramic board")}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-(--glimmer-seg) p-0.5"
      >
        <button
          type="button"
          aria-pressed={viewMode === "list"}
          onClick={() => onChange("list")}
          className={cn(
            "inline-flex h-5.5 min-w-0 cursor-pointer items-center gap-1 rounded-composer-control px-2 text-2xs leading-none font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "list"
              ? "bg-(--glimmer-seg-on) text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <ListIcon className="size-3 shrink-0" aria-hidden />
          <span>{listLabel}</span>
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "canvas"}
          onClick={() => onChange("canvas")}
          className={cn(
            "inline-flex h-5.5 min-w-0 cursor-pointer items-center gap-1 rounded-composer-control px-2 text-2xs leading-none font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "canvas"
              ? "bg-(--glimmer-seg-on) text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <WorkflowIcon className="size-3 shrink-0" aria-hidden />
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
  extraMetaLabel,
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
  readonly extraMetaLabel?: string | undefined;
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
  const title =
    thread.title === "New thread"
      ? t("New conversation title")
      : thread.title.trim() || t("Untitled thread");
  const modelText =
    providerDisplay.modelDisplayName ??
    shortModelName(thread.modelSelection?.model) ??
    providerDisplay.displayName;
  const text = useUiText();
  const effort = providerDisplay.effortLabel ? text(providerDisplay.effortLabel) : null;
  const turns = estimateTurns(thread);
  const startLabel = formatCanvasTimestamp(startedAt, nowMs);
  const recentLabel = formatCanvasTimestamp(updatedAt, nowMs);
  const isArchived = thread.archivedAt != null;
  const canArchive = isArchived || threadRuntimeCanArchive(thread.runtime);
  const isCardRunning = status.column === "running" || (subagentSummary?.running ?? 0) > 0;
  const statusLabel = t(status.labelKey);

  const renderStatusEnd = () => {
    if (status.column === "running") {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-lamp-ring) bg-(--glimmer-lamp-ring)/35 px-1.5 text-2xs leading-none">
          <RunningElapsedText
            startedAt={
              startedAt ?? thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? null
            }
            fallbackNowMs={nowMs}
            fallbackLabel={statusLabel}
            className="text-2xs leading-none"
          />
        </span>
      );
    }
    if (status.column === "needs_you") {
      return <span className={GLIMMER_WARN_PILL_CLASS}>{statusLabel}</span>;
    }
    if (status.column === "error") {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 text-2xs leading-none font-medium whitespace-nowrap text-(--glimmer-bad)">
          {statusLabel}
        </span>
      );
    }
    if (status.labelKey === "Phase WAITING" || isArchived) {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 text-2xs leading-none whitespace-nowrap text-muted-foreground">
          {statusLabel}
        </span>
      );
    }
    return (
      <span className="glimmer-num tabular-nums text-2xs whitespace-nowrap text-muted-foreground">
        {recentLabel ?? statusLabel}
      </span>
    );
  };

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
        "group/flow-card relative flex min-w-0 flex-col rounded-lg border px-2.5 py-2 transition-[border-color,background-color,opacity,box-shadow] duration-150",
        cardSurfaceClassName(highlighted, dimmed, isCardRunning, status.column),
      )}
    >
      <SharedTooltipTrigger
        label={title}
        render={
          <button
            type="button"
            aria-label={title}
            onClick={() => onOpenThread(thread)}
            className="absolute inset-0 z-0 cursor-pointer rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      />

      <div
        className={cn(
          "pointer-events-none grid min-w-0 items-center gap-x-1.5",
          status.column === "running"
            ? "grid-cols-[22px_minmax(0,1fr)_auto]"
            : "grid-cols-[14px_minmax(0,1fr)_auto]",
        )}
      >
        <PanoramicStatusMark
          column={status.column}
          labelKey={status.labelKey}
          providerDisplay={status.column === "running" ? providerDisplay : undefined}
        />

        <span
          className={cn(
            "min-w-0 text-left text-xs leading-snug font-medium text-foreground",
            compactMobile ? "line-clamp-2 min-h-0" : "truncate",
          )}
        >
          {title}
        </span>

        {/* Keep status badge and hover actions in adjacent flex slots so quick buttons never overlap status text. */}
        <div className="pointer-events-auto relative z-10 flex shrink-0 items-center gap-1.5">
          <div data-slot="session-status-slot" className="flex shrink-0 items-center">
            {renderStatusEnd()}
          </div>
          <div
            data-slot="session-hover-actions"
            className={cn(
              "flex shrink-0 items-center gap-0.5 transition-opacity duration-(--motion-hover)",
              compactMobile
                ? "opacity-100"
                : "opacity-0 group-focus-within/flow-card:opacity-100 group-hover/flow-card:opacity-100 pointer-coarse:opacity-100",
            )}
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
      </div>

      <div className="pointer-events-none mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-2xs leading-4 text-muted-foreground">
        <span className="inline-flex max-w-60 shrink-0 items-center gap-1 rounded-md border border-(--glimmer-line) bg-(--glimmer-seg)/80 px-1.5 py-0.5 text-2xs leading-none font-medium text-foreground/85">
          <ProviderInstanceIcon
            driverKind={providerDisplay.driverKind}
            displayName={providerDisplay.displayName}
            accentColor={providerDisplay.accentColor}
            acpRegistryAgentId={providerDisplay.acpRegistryAgentId}
            acpRegistryIconUrl={providerDisplay.acpRegistryIconUrl}
            size="compact"
            iconClassName="size-3"
          />
          <span className="min-w-0 truncate">{modelText}</span>
          {effort ? (
            <span className="shrink-0 font-mono text-2xs whitespace-nowrap text-muted-foreground/90">
              {effort}
            </span>
          ) : null}
        </span>

        <span className="max-w-32 truncate">{initiatorLabel}</span>
        {extraMetaLabel ? <span className="max-w-28 truncate">{extraMetaLabel}</span> : null}
        {turns !== null ? (
          <span className="glimmer-num tabular-nums text-muted-foreground/85">
            {t("{count} turns", { count: turns })}
          </span>
        ) : null}
        {startLabel ? (
          <span className="glimmer-num tabular-nums text-muted-foreground/80">
            {t("Started {time}", { time: startLabel })}
          </span>
        ) : null}
      </div>

      {subagentSummary && subagentSummary.total > 0 ? (
        <div
          data-slot="session-subagent-summary"
          className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-(--glimmer-line)/75 pt-1 pl-5 text-2xs leading-none"
        >
          <span className="glimmer-num tabular-nums font-medium text-muted-foreground">
            {t("Subagents badge {count}", { count: subagentSummary.total })}
          </span>
          {subagentSummary.running > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-lamp-ring) bg-(--glimmer-lamp-ring)/30 px-1.5 py-0.5 font-medium text-(--glimmer-lamp-text)">
              <span aria-hidden className="relative inline-block size-3 shrink-0">
                <AgentStatusRing status="running" />
              </span>
              {t("Subagent summary running", { count: subagentSummary.running })}
            </span>
          ) : null}
          {subagentSummary.needsYou > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-warn)/30 bg-(--glimmer-warn-soft) px-1.5 py-0.5 font-semibold text-(--glimmer-warn)">
              {t("Subagent summary attention", { count: subagentSummary.needsYou })}
            </span>
          ) : null}
          {subagentSummary.error > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 py-0.5 font-medium text-(--glimmer-bad)">
              {t("Subagent summary failed", { count: subagentSummary.error })}
            </span>
          ) : null}
          {subagentSummary.waiting > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 py-0.5 font-medium text-muted-foreground">
              {t("Subagent summary waiting", { count: subagentSummary.waiting })}
            </span>
          ) : null}
          {subagentSummary.done > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center rounded-full border border-(--glimmer-line) bg-(--glimmer-seg)/60 px-1.5 py-0.5 text-muted-foreground">
              {t("Subagent summary done", { count: subagentSummary.done })}
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function SubagentCapsuleCard({
  child,
  providerDisplay,
  nowMs,
  highlighted,
  dimmed,
  onHoverChange,
  onOpenThread,
  onOpenSplit,
}: {
  readonly child: PanoramicSessionChildItem;
  readonly providerDisplay: PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  const title = child.thread.title.trim() || t("Untitled thread");
  const statusLabel = t(child.status.labelKey);
  const tagLabel = child.kind === "subagent" ? t("Subagent tag") : t("Child session tag");
  const modelTag =
    providerDisplay.modelDisplayName ?? child.modelLabel ?? providerDisplay.displayName;
  const tooltipParts = [title, statusLabel, child.modelLabel ?? tagLabel].filter(Boolean);
  const isRunning = child.status.column === "running";

  return (
    <article
      data-flow-node-id={child.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      data-flow-running={isRunning ? "true" : undefined}
      data-subagent-status={child.status.column}
      aria-label={tooltipParts.join(" · ")}
      onMouseEnter={() => onHoverChange(child.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(child.nodeId)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHoverChange(null);
      }}
      className={cn(
        "group/subagent relative grid min-h-8 w-full min-w-0 grid-cols-[22px_minmax(0,1fr)_auto_auto] items-center gap-x-1.5 rounded-md border px-2 py-1 text-left text-2xs leading-snug outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150",
        cardSurfaceClassName(highlighted, dimmed, isRunning, child.status.column),
        isRunning ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <SharedTooltipTrigger
        label={title}
        render={
          <button
            type="button"
            aria-label={tooltipParts.join(" · ")}
            onClick={() => onOpenThread(child.thread)}
            className="absolute inset-0 z-0 cursor-pointer rounded-md text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      />
      <span
        aria-hidden
        data-status-dot={child.status.column}
        className="pointer-events-none inline-grid size-5.5 shrink-0 place-items-center"
      >
        <AgentStatusMark
          driverKind={providerDisplay.driverKind}
          displayName={providerDisplay.displayName}
          status={toAgentStatus(child.status.column)}
        />
      </span>
      <span
        className={cn(
          "pointer-events-none min-w-0 truncate text-start text-xs",
          isRunning ? "font-semibold text-foreground" : "font-medium text-foreground/85",
        )}
      >
        {title}
      </span>
      <span
        data-slot="subagent-status-pill"
        className="pointer-events-none min-w-0 max-w-24 truncate whitespace-nowrap"
      >
        {isRunning ? (
          <RunningElapsedText
            startedAt={
              child.thread.latestRun?.startedAt ??
              child.thread.runtime?.updatedAt ??
              child.thread.createdAt
            }
            fallbackNowMs={nowMs}
            fallbackLabel={statusLabel}
            className="text-2xs"
          />
        ) : child.status.column === "needs_you" ? (
          <span className={GLIMMER_WARN_PILL_CLASS}>{statusLabel}</span>
        ) : child.status.column === "error" ? (
          <span className="inline-flex rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 py-0.5 text-2xs leading-none font-medium text-(--glimmer-bad)">
            {statusLabel}
          </span>
        ) : (
          <SharedTooltipTrigger
            label={modelTag}
            render={
              <span className="pointer-events-auto relative z-10 block truncate rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 py-0.5 text-2xs leading-4 font-medium text-muted-foreground">
                {modelTag}
              </span>
            }
          />
        )}
      </span>
      <div className="pointer-events-auto relative z-10">
        <SharedTooltipTrigger
          label={t("Open in split")}
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={t("Open in split")}
              onClick={() => onOpenSplit(child.thread)}
            >
              <Columns2Icon />
            </Button>
          }
        />
      </div>
    </article>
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
        "flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--glimmer-line) bg-(--glimmer-seg) text-muted-foreground">
        {group.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4" />
        ) : group.kind === "assistant" && group.assistantThread ? (
          <AssistantAvatar
            preset={
              group.assistantThread.assistantProfile?.kind === "butler"
                ? "butler"
                : group.assistantThread.assistantProfile?.preset
            }
            seed={group.assistantThread.id}
            size="sm"
            hideStatusDot
            className="size-5"
          />
        ) : group.kind === "room" ? (
          <UsersIcon className="size-3.5" aria-hidden />
        ) : group.kind === "workflow" ? (
          <WorkflowIcon className="size-3.5" aria-hidden />
        ) : (
          <MessagesSquareIcon className="size-3.5" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs leading-4 font-medium text-foreground">
          {label}
        </span>
        <span className="glimmer-num tabular-nums block truncate text-2xs leading-4 text-muted-foreground">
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
        "flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--glimmer-line) bg-(--glimmer-seg) text-muted-foreground">
        {initiator.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4" />
        ) : (
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-(--glimmer-pick-desk) text-2xs font-semibold text-(--glimmer-lamp-text)">
            {Array.from(label)[0] ?? "•"}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs leading-4 font-medium text-foreground">
          {label}
        </span>
        <span className="glimmer-num tabular-nums block truncate text-2xs leading-4 text-muted-foreground">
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
  const effectiveHoveredId =
    hoveredNodeId !== null && allNodeIds.has(hoveredNodeId) ? hoveredNodeId : null;
  const hoverChain = resolveHoverChain(effectiveHoveredId, props.data.edges);
  const showMobileList = isMobile && mobileViewMode === "list";
  const topologyKey = buildFlowTopologyKey(allNodeIds, props.data.edges);
  const measured = useMeasuredFlowEdges(stageRef, topologyKey, !showMobileList);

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
    ? "grid grid-cols-[164px_minmax(0,1fr)_220px] gap-x-5 lg:grid-cols-[180px_minmax(0,1fr)_256px] lg:gap-x-6"
    : "grid grid-cols-[168px_minmax(0,1fr)] gap-x-6";

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
      {showMobileList ? (
        <div
          data-slot="panoramic-flow-canvas"
          data-mobile-view="list"
          className="flex min-w-0 flex-1 flex-col bg-transparent pb-safe"
        >
          <MobileCanvasModeBar
            summary={mobileSummary}
            viewMode={mobileViewMode}
            onChange={setMobileViewMode}
          />
          <div
            data-slot="panoramic-flow-content"
            className="flex min-w-0 flex-col gap-3.5 px-3.5 pt-2.5 pb-5"
          >
            {props.data.groups.map((group) => (
              <section key={group.key} className="flex min-w-0 flex-col gap-1.5">
                <SessionGroupCard
                  group={group}
                  projectsByKey={props.projectsByKey}
                  highlighted={isHighlighted(group.nodeId)}
                  dimmed={isDimmed(group.nodeId)}
                  onHoverChange={setHoveredNodeId}
                />
                <div className="ml-2.5 flex min-w-0 flex-col gap-1.5 border-l border-(--glimmer-line) pl-2.5">
                  {group.sessions.map((session) => {
                    const isExpanded = expandedSessions.has(session.threadKey);
                    const hasOverflow = session.subagents.length > SUBAGENT_COLLAPSE_LIMIT;
                    const visibleSubagents =
                      hasOverflow && !isExpanded
                        ? session.subagents.slice(0, SUBAGENT_COLLAPSE_LIMIT)
                        : session.subagents;
                    const hiddenCount = session.subagents.length - visibleSubagents.length;

                    return (
                      <div key={session.threadKey} className="flex min-w-0 flex-col gap-1">
                        {renderSessionCard(session, true)}
                        {session.subagents.length > 0 ? (
                          <div className="ml-2.5 flex min-w-0 flex-col gap-1 border-l border-(--glimmer-line-strong) pl-2.5 [&>[data-subagent-status]]:before:absolute [&>[data-subagent-status]]:before:top-1/2 [&>[data-subagent-status]]:before:-left-3 [&>[data-subagent-status]]:before:w-3 [&>[data-subagent-status]]:before:border-t [&>[data-subagent-status]]:before:border-(--glimmer-line-strong)">
                            {visibleSubagents.map((child) => (
                              <SubagentCapsuleCard
                                key={child.threadKey}
                                child={child}
                                providerDisplay={props.resolveProviderDisplay(child.thread)}
                                nowMs={props.nowMs}
                                highlighted={isHighlighted(child.nodeId)}
                                dimmed={isDimmed(child.nodeId)}
                                onHoverChange={setHoveredNodeId}
                                onOpenThread={props.onOpenThread}
                                onOpenSplit={props.onOpenSplit}
                              />
                            ))}
                            {hasOverflow ? (
                              <button
                                type="button"
                                data-slot="subagents-expand-toggle"
                                aria-expanded={isExpanded}
                                data-session-key={session.threadKey}
                                onClick={() => toggleSessionSubagents(session.threadKey)}
                                className="flex h-6.5 w-full cursor-pointer items-center justify-center rounded-md border border-dashed border-(--glimmer-line-strong) bg-(--glimmer-seg)/40 px-2 text-2xs font-medium text-muted-foreground outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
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
            "flex min-h-0 min-w-0 flex-1 flex-col bg-transparent",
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
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-transparent",
              isMobile &&
                "w-full max-w-full touch-pan-x touch-pan-y [-webkit-overflow-scrolling:touch]",
            )}
          >
            <div
              className={cn(
                "relative flex min-h-full w-full flex-1 flex-col",
                hasSubagents ? "min-w-[684px]" : "min-w-[472px]",
              )}
            >
              <div
                className={cn(
                  "sticky top-0 z-20 h-7 items-center border-b border-(--glimmer-line) bg-background/95 px-3.5 text-2xs font-semibold text-muted-foreground select-none sm:px-4 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/80",
                  outerGridClassName,
                )}
              >
                <span>
                  {props.groupBy === "project" ? t("Col project") : t("Col conversation")}
                </span>
                <span className="glimmer-num tabular-nums pl-0.5">
                  {t("Col sessions {count}", { count: props.data.totalSessions })}
                </span>
                {hasSubagents ? <span className="pl-0.5">{t("Col subagents")}</span> : null}
              </div>

              <div ref={stageRef} className="relative flex-1 px-3.5 py-3 sm:px-4">
                <FlowSvgOverlay
                  measured={measured}
                  hasHover={effectiveHoveredId !== null}
                  activeEdgeIds={hoverChain.activeEdgeIds}
                  runningEdgeIds={runningEdgeIds}
                />

                <div
                  data-slot="panoramic-flow-content"
                  className="relative z-10 flex flex-col gap-3.5"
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
                        <div className="col-span-2 flex min-w-0 flex-col gap-1.5">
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
                                className="grid min-w-0 grid-cols-[minmax(0,1fr)_220px] items-start gap-x-5 lg:grid-cols-[minmax(0,1fr)_256px] lg:gap-x-6"
                              >
                                {renderSessionCard(session)}
                                <div className="flex min-w-0 flex-col gap-1">
                                  {visibleSubagents.map((child) => (
                                    <SubagentCapsuleCard
                                      key={child.threadKey}
                                      child={child}
                                      providerDisplay={props.resolveProviderDisplay(child.thread)}
                                      nowMs={props.nowMs}
                                      highlighted={isHighlighted(child.nodeId)}
                                      dimmed={isDimmed(child.nodeId)}
                                      onHoverChange={setHoveredNodeId}
                                      onOpenThread={props.onOpenThread}
                                      onOpenSplit={props.onOpenSplit}
                                    />
                                  ))}
                                  {hasOverflow ? (
                                    <button
                                      type="button"
                                      data-slot="subagents-expand-toggle"
                                      aria-expanded={isExpanded}
                                      data-session-key={session.threadKey}
                                      onClick={() => toggleSessionSubagents(session.threadKey)}
                                      className="flex h-6.5 w-full cursor-pointer items-center justify-center rounded-md border border-dashed border-(--glimmer-line-strong) bg-(--glimmer-seg)/40 px-2 text-2xs font-medium text-muted-foreground outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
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
                        <div className="flex min-w-0 flex-col gap-1.5">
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
  const effectiveHoveredId =
    hoveredNodeId !== null && allNodeIds.has(hoveredNodeId) ? hoveredNodeId : null;
  const hoverChain = resolveHoverChain(effectiveHoveredId, props.data.edges);
  const showMobileList = isMobile && mobileViewMode === "list";
  const topologyKey = buildFlowTopologyKey(allNodeIds, props.data.edges);
  const measured = useMeasuredFlowEdges(stageRef, topologyKey, !showMobileList);

  const isHighlighted = (nodeId: string) =>
    effectiveHoveredId !== null && hoverChain.activeNodeIds.has(nodeId);
  const isDimmed = (nodeId: string) =>
    effectiveHoveredId !== null && !hoverChain.activeNodeIds.has(nodeId);

  const renderAssistantSession = (
    session: PanoramicAssistantSessionItem,
    compactMobile = false,
  ) => {
    const providerDisplay = props.resolveProviderDisplay(session.thread);
    const extraMetaLabel =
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
        extraMetaLabel={extraMetaLabel}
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
          "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          cardSurfaceClassName(highlighted, dimmed, isRunning),
        )}
      >
        <span className="relative shrink-0">
          <AssistantAvatar
            preset={isButler ? "butler" : row.assistant.assistantProfile?.preset}
            seed={row.assistant.id}
            size="sm"
            mood={mood}
            hideStatusDot
            className="size-7"
          />
          <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-(--glimmer-line-strong) bg-(--glimmer-desk) shadow-xs">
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
            {isRunning ? <PanoramicStatusMark column="running" size="sm" /> : null}
            <span className="min-w-0 truncate text-xs leading-4 font-medium text-foreground">
              {row.assistant.title}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1 text-2xs leading-4 text-muted-foreground">
            <span className="shrink-0">{statusLine}</span>
            <span aria-hidden className="shrink-0">
              ·
            </span>
            <span className="min-w-0 truncate">{modelText}</span>
          </span>
        </span>
      </button>
    );
  };

  const mobileSummary = t("Col sessions {count}", { count: props.data.visibleSessionCount });

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
      {showMobileList ? (
        <div
          data-slot="panoramic-flow-canvas"
          data-mobile-view="list"
          className="flex min-w-0 flex-1 flex-col bg-transparent pb-safe"
        >
          <MobileCanvasModeBar
            summary={mobileSummary}
            viewMode={mobileViewMode}
            onChange={setMobileViewMode}
          />
          <div
            data-slot="panoramic-flow-content"
            className="flex min-w-0 flex-col gap-3.5 px-3.5 pt-2.5 pb-5"
          >
            {props.data.initiators.length > 0 ? (
              <section className="flex min-w-0 flex-col gap-1.5">
                <span className="text-2xs font-medium text-muted-foreground">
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

            <div className="flex min-w-0 flex-col gap-2.5">
              {props.data.assistants.map((row) => (
                <section key={row.assistantKey} className="flex min-w-0 flex-col gap-1.5">
                  {renderAssistantHeaderButton(row)}
                  {row.sessions.length > 0 ? (
                    <div className="ml-2.5 flex min-w-0 flex-col gap-1.5 border-l border-(--glimmer-line) pl-2.5">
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
            "flex min-h-0 min-w-0 flex-1 flex-col bg-transparent",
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
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-transparent",
              isMobile &&
                "w-full max-w-full touch-pan-x touch-pan-y [-webkit-overflow-scrolling:touch]",
            )}
          >
            <div className="relative flex min-h-full w-full min-w-[660px] flex-1 flex-col">
              <div className="sticky top-0 z-20 grid h-7 grid-cols-[156px_204px_minmax(0,1fr)] items-center gap-x-5 border-b border-(--glimmer-line) bg-background/95 px-3.5 text-2xs font-semibold text-muted-foreground select-none sm:px-4 lg:grid-cols-[176px_232px_minmax(0,1fr)] lg:gap-x-6 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/80">
                <span>{t("Col initiator")}</span>
                <span className="pl-0.5">{t("Col assistants")}</span>
                <span className="glimmer-num tabular-nums pl-0.5">
                  {t("Col sessions {count}", { count: props.data.visibleSessionCount })}
                </span>
              </div>

              <div ref={stageRef} className="relative flex-1 px-3.5 py-3 sm:px-4">
                <FlowSvgOverlay
                  measured={measured}
                  hasHover={effectiveHoveredId !== null}
                  activeEdgeIds={hoverChain.activeEdgeIds}
                  runningEdgeIds={runningEdgeIds}
                />

                <div
                  data-slot="panoramic-flow-content"
                  className="relative z-10 grid grid-cols-[156px_204px_minmax(0,1fr)] items-start gap-x-5 lg:grid-cols-[176px_232px_minmax(0,1fr)] lg:gap-x-6"
                >
                  <div className="flex min-w-0 flex-col gap-2.5">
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

                  <div className="col-span-2 flex min-w-0 flex-col gap-2.5">
                    {props.data.assistants.map((row) => (
                      <div
                        key={row.assistantKey}
                        className="grid min-w-0 grid-cols-[204px_minmax(0,1fr)] items-start gap-x-5 lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-x-6"
                      >
                        {renderAssistantHeaderButton(row)}

                        <div className="flex min-w-0 flex-col gap-1.5">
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
