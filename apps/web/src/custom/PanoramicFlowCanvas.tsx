import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts";
import { use, useEffect, useRef, useState } from "react";

import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { AssistantAvatar } from "./AssistantAvatar";
import { useOverviewText } from "./i18n/overviewText";
import {
  cardSurfaceClassName,
  deriveAssistantCardMood,
  InitiatorCard,
  PanoramicStatusMark,
  SessionFlowCard,
  SessionGroupCard,
  SubagentCapsuleCard,
  type PanoramicElapsedTextProps,
} from "./PanoramicFlowCards";
import { MobileCanvasModeBar } from "./PanoramicFlowModeBar";
import { FlowSvgOverlay, type MeasuredEdge, type MeasuredGraphState } from "./PanoramicFlowOverlay";
import {
  buildOrthogonalEdgePath,
  resolveHoverChain,
  shortModelName,
  type AssistantsPanoramicResult,
  type PanoramicAssistantSessionItem,
  type PanoramicSessionGroupBy,
  type PanoramicSessionItem,
  type SessionsPanoramicResult,
} from "./panoramicDashboard.logic";
import { buildFlowTopologyKey, parseFlowEdgesFromTopologyKey } from "./panoramicFlowTopology";

export interface PanoramicProviderDisplay {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly modelDisplayName: string | null;
  readonly effortLabel?: string | null | undefined;
}

const SUBAGENT_COLLAPSE_LIMIT = 6;
const COMPACT_CANVAS_BREAKPOINT_PX = 768;

const EMPTY_MEASURED_GRAPH: MeasuredGraphState = {
  width: 0,
  height: 0,
  edges: [],
};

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
}: PanoramicElapsedTextProps) {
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

function useNarrowCanvasContainer(
  containerRef: { current: HTMLDivElement | null },
  enabled = true,
): boolean {
  const [isNarrow, setIsNarrow] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track canvas container width via ResizeObserver so phone viewports and narrow panes render the stacked card layout while wide containers keep the 3-column flow graph.
  useEffect(() => {
    if (!enabled) return;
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
  }, [containerRef, enabled]);

  return isNarrow;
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
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useNarrowCanvasContainer(containerRef, !keepAliveHidden);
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
  const measured = useMeasuredFlowEdges(stageRef, topologyKey, !showMobileList && !keepAliveHidden);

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
        ElapsedText={RunningElapsedText}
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
                                ElapsedText={RunningElapsedText}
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
                                      ElapsedText={RunningElapsedText}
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
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useNarrowCanvasContainer(containerRef, !keepAliveHidden);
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
  const measured = useMeasuredFlowEdges(stageRef, topologyKey, !showMobileList && !keepAliveHidden);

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
        ElapsedText={RunningElapsedText}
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
