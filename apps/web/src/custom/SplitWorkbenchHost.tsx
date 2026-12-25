import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { GripVerticalIcon } from "lucide-react";
import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { SplitManagedHeaderContext } from "../components/chat/backgroundThread";
import {
  subscribeThreadContextSplitDrag,
  subscribeThreadContextSplitDrop,
} from "../components/chat/threadContextDrag";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import {
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
  useNewThreadHandler,
} from "../hooks/useHandleNewThread";
import { useIsMobile } from "../hooks/useMediaQuery";
import { useResizeDrag } from "../hooks/useResizeDrag";
import { getClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { THREAD_PLACEMENT_DRAG_TYPE } from "../sidebarThreadPlacement";
import { readThreadShell, useProjects, useQuietThreadShell } from "../state/entities";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { useSplitWorkbenchText, type SplitWorkbenchCopyKey } from "./i18n/splitWorkbenchText";
import { SemanticEdgeGlow, resolveSemanticEdgeGlowTone } from "./SemanticEdgeGlow";
import { SplitPaneToolbarTargetContext } from "./splitPaneControlsPortal";
import { SplitPaneCard, SplitPaneTabBarWithShells } from "./SplitPaneCard";
import {
  compareStablePaneIds,
  computeSplitLayoutGeometry,
  DEFAULT_SPLIT_RATIO,
  dividerToCssPosition,
  isTopEdgeRect,
  isTopLeftRect,
  isTopRightRect,
  MAX_SPLIT_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  rectToCssInset,
  resolveSplitDropZone,
  type SplitDirection,
  type SplitDividerGeometry,
  type SplitDropZone,
  type SplitFocusDirection,
  type SplitPaneRect,
} from "./splitTree";
import {
  activatePaneTab,
  clearActivePaneTab,
  closeAnyPane,
  closeOtherPaneTabs,
  closePaneTab,
  closeTabsToRight,
  dockSplitPane,
  dockThreadIntoSplitPane,
  focusAdjacentSplitPane,
  getActivePaneTab,
  getPaneTabGroup,
  getSplitPaneCount,
  getSplitWorkbenchSnapshot,
  getVisibleSecondaryPanes,
  isSameSplitPaneTarget,
  isSplitWorkbenchChromeVisible,
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
  moveTabToPane,
  openTabInPane,
  resetSplitBranchRatio,
  setActiveSplitPane,
  setSplitBranchRatio,
  splitPane,
  syncPrimaryRouteTarget,
  toggleMaximizePane,
  useSplitWorkbench,
  type SplitNavigationOutcome,
  type SplitPaneTarget,
  type SplitWorkbenchLayout,
} from "./splitWorkbench";

const DIVIDER_HIT_PX = 8;
const DRAG_ACTIVATION_PX = 6;

function isEditableKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input, textarea, select") !== null;
}

type ResolvedStageDrop =
  | {
      readonly mode: "tabbar";
      readonly paneId: string;
      readonly insertIndex: number;
      readonly rect: SplitPaneRect;
    }
  | {
      readonly mode: "body";
      readonly paneId: string;
      readonly zone: SplitDropZone;
      readonly rect: SplitPaneRect;
    };

type InternalDragSession =
  | {
      readonly kind: "tab";
      readonly sourcePaneId: string;
      readonly sourceTabIndex: number;
      readonly sourceLabel: string;
      readonly startX: number;
      readonly startY: number;
      readonly pointerX: number;
      readonly pointerY: number;
      readonly active: boolean;
      readonly hover: ResolvedStageDrop | null;
    }
  | {
      readonly kind: "pane";
      readonly sourcePaneId: string;
      readonly sourceLabel: string;
      readonly startX: number;
      readonly startY: number;
      readonly pointerX: number;
      readonly pointerY: number;
      readonly active: boolean;
      readonly hover: ResolvedStageDrop | null;
    };

const SPLIT_DROP_LABEL_KEYS: Readonly<Record<SplitDropZone, SplitWorkbenchCopyKey>> = {
  center: "Drop merge tab",
  left: "Drop split left",
  right: "Drop split right",
  top: "Drop split top",
  bottom: "Drop split bottom",
};

const PANE_DROP_LABEL_KEYS: Readonly<Record<SplitDropZone, SplitWorkbenchCopyKey>> = {
  center: "Drop swap",
  left: "Drop dock left",
  right: "Drop dock right",
  top: "Drop dock top",
  bottom: "Drop dock bottom",
};

function computeTabInsertIndex(stripEl: HTMLElement, clientX: number): number {
  const tabEls = stripEl.querySelectorAll<HTMLElement>('[data-slot="split-pane-tab"]');
  for (let index = 0; index < tabEls.length; index += 1) {
    const tabRect = tabEls[index]!.getBoundingClientRect();
    if (clientX < (tabRect.left + tabRect.right) / 2) {
      return index;
    }
  }
  return tabEls.length;
}

function resolveTabbarHit(
  stage: HTMLElement | null,
  clientX: number,
  clientY: number,
  paneRects: ReadonlyMap<string, SplitPaneRect>,
): ResolvedStageDrop | null {
  if (!stage) return null;
  const strips = stage.querySelectorAll<HTMLElement>("[data-pane-tab-strip]");
  for (const strip of strips) {
    const paneId = strip.getAttribute("data-pane-tab-strip");
    if (!paneId) continue;
    const stripRect = strip.getBoundingClientRect();
    if (
      stripRect.width > 0 &&
      stripRect.height > 0 &&
      clientX >= stripRect.left &&
      clientX <= stripRect.right &&
      clientY >= stripRect.top &&
      clientY <= stripRect.bottom
    ) {
      const rect = paneRects.get(paneId) ?? { left: 0, top: 0, right: 1, bottom: 1 };
      return {
        mode: "tabbar",
        paneId,
        insertIndex: computeTabInsertIndex(strip, clientX),
        rect,
      };
    }
  }
  return null;
}

function resolveStageDrop(input: {
  readonly stage: HTMLElement | null;
  readonly point: { readonly x: number; readonly y: number };
  readonly rect: DOMRect | null;
  readonly panes: ReadonlyArray<{ readonly paneId: string; readonly rect: SplitPaneRect }>;
  readonly maximizedPane: string | null;
  readonly canSplitMore: boolean;
  readonly kind: "external" | "tab" | "pane";
  readonly sourcePaneId?: string;
  readonly sourceTabCount?: number;
}): ResolvedStageDrop | null {
  const {
    stage,
    point,
    rect,
    panes,
    maximizedPane,
    canSplitMore,
    kind,
    sourcePaneId,
    sourceTabCount = 1,
  } = input;
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;

  const activePanes =
    maximizedPane !== null
      ? [{ paneId: maximizedPane, rect: { left: 0, top: 0, right: 1, bottom: 1 } }]
      : panes;
  const paneRectMap = new Map(activePanes.map((entry) => [entry.paneId, entry.rect] as const));

  if (kind !== "pane") {
    const tabHit = resolveTabbarHit(stage, point.x, point.y, paneRectMap);
    if (tabHit) {
      return tabHit;
    }
  }

  const x = (point.x - rect.left) / rect.width;
  const y = (point.y - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;

  const pane = activePanes.find(
    (candidate) =>
      x >= candidate.rect.left &&
      x <= candidate.rect.right &&
      y >= candidate.rect.top &&
      y <= candidate.rect.bottom,
  );
  if (!pane) return null;

  const localX = (x - pane.rect.left) / Math.max(1e-6, pane.rect.right - pane.rect.left);
  const localY = (y - pane.rect.top) / Math.max(1e-6, pane.rect.bottom - pane.rect.top);
  const rawZone = resolveSplitDropZone(localX, localY);

  if (kind === "pane") {
    if (pane.paneId === sourcePaneId) return null;
    return { mode: "body", paneId: pane.paneId, zone: rawZone, rect: pane.rect };
  }

  if (kind === "tab" && pane.paneId === sourcePaneId) {
    if (sourceTabCount <= 1 || rawZone === "center" || !canSplitMore) {
      return null;
    }
    return { mode: "body", paneId: pane.paneId, zone: rawZone, rect: pane.rect };
  }

  const allowSplitEdge = canSplitMore || (kind === "tab" && sourceTabCount <= 1);
  const zone: SplitDropZone = !allowSplitEdge ? "center" : rawZone;
  return { mode: "body", paneId: pane.paneId, zone, rect: pane.rect };
}

function computeDropPreviewRect(targetRect: SplitPaneRect, zone: SplitDropZone): SplitPaneRect {
  const midX = (targetRect.left + targetRect.right) / 2;
  const midY = (targetRect.top + targetRect.bottom) / 2;
  switch (zone) {
    case "center":
      return targetRect;
    case "left":
      return { left: targetRect.left, top: targetRect.top, right: midX, bottom: targetRect.bottom };
    case "right":
      return {
        left: midX,
        top: targetRect.top,
        right: targetRect.right,
        bottom: targetRect.bottom,
      };
    case "top":
      return { left: targetRect.left, top: targetRect.top, right: targetRect.right, bottom: midY };
    case "bottom":
      return {
        left: targetRect.left,
        top: midY,
        right: targetRect.right,
        bottom: targetRect.bottom,
      };
  }
}

function SplitTreeDivider({
  divider,
  onDragPreview,
  onDragEnd,
}: {
  readonly divider: SplitDividerGeometry;
  readonly onDragPreview: (splitId: string, ratio: number) => void;
  readonly onDragEnd: () => void;
}) {
  const { t } = useSplitWorkbenchText();
  const isHorizontalSplit = divider.direction === "horizontal";
  const percent = Math.round(divider.ratio * 100);
  const label = t(isHorizontalSplit ? "Resize split columns hint" : "Resize split rows hint");
  const lastTapRef = useRef<{
    readonly time: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const {
    ref: dragRef,
    onPointerDown: onDragPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
  } = useResizeDrag<HTMLDivElement>((event) => {
    const stage = event.currentTarget.parentElement;
    if (!stage) return null;
    const branchSpanPx = isHorizontalSplit
      ? (divider.branchRect.right - divider.branchRect.left) * stage.clientWidth
      : (divider.branchRect.bottom - divider.branchRect.top) * stage.clientHeight;
    if (branchSpanPx <= 0) return null;

    event.currentTarget.focus({ preventScroll: true });
    return {
      axis: isHorizontalSplit ? "x" : "y",
      width: divider.ratio * branchSpanPx,
      edge: "right",
      bounds: {
        min: MIN_SPLIT_RATIO * branchSpanPx,
        max: MAX_SPLIT_RATIO * branchSpanPx,
      },
      cancelOnInterrupt: true,
      resize(sizePx) {
        onDragPreview(divider.splitId, sizePx / branchSpanPx);
        return sizePx;
      },
      cleanup() {
        onDragEnd();
      },
      finish(sizePx, moved) {
        if (moved) {
          setSplitBranchRatio(divider.splitId, sizePx / branchSpanPx);
        }
      },
    };
  });

  const style: CSSProperties = dividerToCssPosition(divider, DIVIDER_HIT_PX, 0);

  return (
    <div
      role="separator"
      data-slot="split-tree-divider"
      data-split-id={divider.splitId}
      data-keybinding-capture=""
      aria-label={label}
      aria-orientation={isHorizontalSplit ? "vertical" : "horizontal"}
      aria-valuemin={MIN_SPLIT_PERCENT}
      aria-valuemax={MAX_SPLIT_PERCENT}
      aria-valuenow={percent}
      tabIndex={0}
      style={style}
      ref={dragRef}
      onPointerDown={(event) => {
        if (event.button === 0) {
          const now = Date.now();
          const prev = lastTapRef.current;
          if (
            prev !== null &&
            now - prev.time <= 350 &&
            Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 6
          ) {
            lastTapRef.current = null;
            event.preventDefault();
            event.stopPropagation();
            resetSplitBranchRatio(divider.splitId);
            return;
          }
          lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
        }
        onDragPointerDown(event);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        resetSplitBranchRatio(divider.splitId);
      }}
      onKeyDown={(event) => {
        const decreaseKey = isHorizontalSplit ? "ArrowLeft" : "ArrowUp";
        const increaseKey = isHorizontalSplit ? "ArrowRight" : "ArrowDown";
        let nextRatio: number | null = null;
        if (event.key === decreaseKey) nextRatio = divider.ratio - 0.05;
        else if (event.key === increaseKey) nextRatio = divider.ratio + 0.05;
        else if (event.key === "Home") nextRatio = MIN_SPLIT_RATIO;
        else if (event.key === "End") nextRatio = MAX_SPLIT_RATIO;
        else if (event.key === "Enter" || event.key === "0") nextRatio = DEFAULT_SPLIT_RATIO;
        if (nextRatio === null) return;
        event.preventDefault();
        event.stopPropagation();
        setSplitBranchRatio(divider.splitId, nextRatio);
      }}
      className={cn(
        "group absolute z-30 touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [-webkit-app-region:no-drag]",
        isHorizontalSplit ? "cursor-col-resize" : "cursor-row-resize",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bg-border/75 transition-colors duration-150 group-hover:bg-primary group-focus-visible:bg-primary group-active:bg-primary",
          isHorizontalSplit
            ? "inset-y-0 left-1/2 w-px -translate-x-1/2 group-hover:w-0.5 group-active:w-0.5"
            : "inset-x-0 top-1/2 h-px -translate-y-1/2 group-hover:h-0.5 group-active:h-0.5",
        )}
      />
    </div>
  );
}

export function SplitWorkbenchHost({
  primaryTarget,
  suspended = false,
  background = false,
  children,
}: {
  readonly primaryTarget: ThreadRouteTarget | null;
  readonly suspended?: boolean;
  readonly background?: boolean;
  readonly children: ReactNode;
}) {
  const interactionSuspended = suspended || background;
  const { t } = useSplitWorkbenchText();
  const state = useSplitWorkbench();
  const isMobile = useIsMobile();
  const router = useRouter();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [primaryToolbarSlotEl, setPrimaryToolbarSlotEl] = useState<HTMLDivElement | null>(null);
  const [rawExternalDrop, setRawExternalDrop] = useState<ResolvedStageDrop | null>(null);

  const projects = useProjects();
  const handleNewThreadCommand = useNewThreadHandler();

  const [dragRatio, setDragRatio] = useState<{
    readonly splitId: string;
    readonly ratio: number;
  } | null>(null);
  const [internalDrag, setInternalDrag] = useState<InternalDragSession | null>(null);

  const primaryDraftId = primaryTarget?.kind === "draft" ? primaryTarget.draftId : null;
  const primaryDraftSession = useComposerDraftStore((store) =>
    primaryDraftId === null ? null : store.getDraftSession(primaryDraftId),
  );
  const primaryRef = primaryTarget?.kind === "server" ? primaryTarget.threadRef : null;
  const primaryShell = useQuietThreadShell(primaryRef);

  const primarySplitTarget: SplitPaneTarget | null =
    primaryRef !== null
      ? {
          environmentId: primaryRef.environmentId,
          threadId: primaryRef.threadId,
          ...(primaryShell?.title ? { title: primaryShell.title } : {}),
        }
      : primaryDraftId !== null && primaryDraftSession !== null
        ? {
            environmentId: primaryDraftSession.environmentId,
            threadId: primaryDraftSession.threadId,
            draftId: primaryDraftId,
            title: t("New thread"),
          }
        : null;

  const primaryEnvId = primarySplitTarget?.environmentId ?? null;
  const primaryThreadId = primarySplitTarget?.threadId ?? null;
  const primaryTabDraftId = primarySplitTarget?.draftId;
  const primaryTitle = primarySplitTarget?.title;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs active router thread or draft into primary pane's tab strip
  useEffect(() => {
    if (interactionSuspended || primaryEnvId === null || primaryThreadId === null) return;
    syncPrimaryRouteTarget({
      environmentId: primaryEnvId,
      threadId: primaryThreadId,
      ...(primaryTitle ? { title: primaryTitle } : {}),
      ...(primaryTabDraftId ? { draftId: primaryTabDraftId } : {}),
    });
  }, [interactionSuspended, primaryEnvId, primaryTabDraftId, primaryThreadId, primaryTitle]);

  const effectiveLayout: SplitWorkbenchLayout = suspended || isMobile ? "single" : state.layout;
  const isSplitActive = effectiveLayout !== "single";
  const maximizedPane = isSplitActive ? state.maximizedPane : null;
  const visibleSecondaryPanes = isSplitActive ? getVisibleSecondaryPanes(state) : [];
  const totalPaneCount = isSplitActive ? getSplitPaneCount(state) : 1;
  const canSplitMore = totalPaneCount < MAX_SPLIT_PANES;
  const showDividers = isSplitActive && maximizedPane === null;

  const ratioOverrides =
    dragRatio !== null ? new Map([[dragRatio.splitId, dragRatio.ratio]]) : undefined;
  const geometry = computeSplitLayoutGeometry(state.tree, ratioOverrides);

  const primaryGlowTone = resolveSemanticEdgeGlowTone(primaryShell);
  const primaryGroup = getPaneTabGroup(state, PRIMARY_PANE_ID);
  const resolvedPrimaryTabs =
    primaryGroup.tabs.length > 0
      ? primaryGroup.tabs
      : primarySplitTarget !== null
        ? [primarySplitTarget]
        : [];
  const showWorkbenchChrome =
    !suspended && !isMobile && (isSplitActive || resolvedPrimaryTabs.length > 1);
  const resolvedPrimaryActiveIdx = primaryGroup.tabs.length > 0 ? primaryGroup.activeTabIndex : 0;

  const projectTitleByKey = new Map<string, string>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );

  const resolveProjectRefForPane = (paneId: string) => {
    const activeTab = getActivePaneTab(getSplitWorkbenchSnapshot(), paneId);
    if (activeTab) {
      const shell = readThreadShell(
        scopeThreadRef(activeTab.environmentId as EnvironmentId, activeTab.threadId as ThreadId),
      );
      if (shell) {
        return scopeProjectRef(shell.environmentId, shell.projectId);
      }
      if (activeTab.draftId) {
        const draftSession = useComposerDraftStore
          .getState()
          .getDraftSession(activeTab.draftId as DraftId);
        if (draftSession) {
          return scopeProjectRef(draftSession.environmentId, draftSession.projectId);
        }
      }
    }
    if (primaryShell) {
      return scopeProjectRef(primaryShell.environmentId, primaryShell.projectId);
    }
    if (primaryDraftSession) {
      return scopeProjectRef(primaryDraftSession.environmentId, primaryDraftSession.projectId);
    }
    const groupingSettings = selectProjectGroupingSettings(getClientSettings());
    const defaultRef = resolveDefaultProjectRef(
      projects,
      useUiStateStore.getState().projectOrder,
      readLastUsedProjectKey(),
      true,
      groupingSettings,
    );
    if (defaultRef) return defaultRef;
    const firstProject = projects.find((project) => project.archivedAt == null) ?? projects[0];
    return firstProject ? scopeProjectRef(firstProject.environmentId, firstProject.id) : null;
  };

  const defaultNewThreadProjectRef = primaryShell
    ? scopeProjectRef(primaryShell.environmentId, primaryShell.projectId)
    : primaryDraftSession
      ? scopeProjectRef(primaryDraftSession.environmentId, primaryDraftSession.projectId)
      : (() => {
          const firstProject =
            projects.find((project) => project.archivedAt == null) ?? projects[0];
          return firstProject ? scopeProjectRef(firstProject.environmentId, firstProject.id) : null;
        })();
  const defaultProjectTitle = defaultNewThreadProjectRef
    ? (projectTitleByKey.get(
        `${defaultNewThreadProjectRef.environmentId}:${defaultNewThreadProjectRef.projectId}`,
      ) ?? null)
    : null;
  const canCreateNewThread = defaultNewThreadProjectRef !== null;

  const applyPrimaryNavigation = useStableCallback((outcome: SplitNavigationOutcome) => {
    const next = outcome.navigatePrimaryTo;
    if (!next) return;
    if (
      next.draftId &&
      useComposerDraftStore.getState().getDraftSession(next.draftId as DraftId) !== null
    ) {
      void router.navigate({
        to: "/draft/$draftId",
        params: { draftId: next.draftId },
      });
      return;
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        scopeThreadRef(next.environmentId as EnvironmentId, next.threadId as ThreadId),
      ),
    });
  });

  const focusPaneElement = (paneId: string) => {
    const stage = stageRef.current;
    if (!stage) return;
    const focusTarget = stage.querySelector<HTMLElement>(
      `[data-pane-focus-root="${CSS.escape(paneId)}"]`,
    );
    focusTarget?.focus({ preventScroll: true });
  };

  const handleActivateTab = (paneId: string, tabIndex: number) => {
    applyPrimaryNavigation(activatePaneTab(paneId, tabIndex));
  };

  const handleNewThreadInPane = useStableCallback(async (paneId: string) => {
    const projectRef = resolveProjectRefForPane(paneId);
    if (!projectRef) return;
    const created = await handleNewThreadCommand(projectRef, {
      forceNew: true,
      navigate: false,
    });
    if (!created) return;
    applyPrimaryNavigation(
      openTabInPane(
        paneId,
        {
          environmentId: projectRef.environmentId,
          threadId: created.threadId,
          draftId: created.draftId,
          title: t("New thread"),
        },
        { newTab: true },
      ),
    );
  });

  const handleSelectThread = (paneId: string, target: SplitPaneTarget) => {
    applyPrimaryNavigation(openTabInPane(paneId, target, { newTab: false }));
  };

  const handleCloseTab = (paneId: string, tabIndex: number) => {
    applyPrimaryNavigation(closePaneTab(paneId, tabIndex));
  };

  const handleCloseOtherTabs = (paneId: string, keepIndex: number) => {
    applyPrimaryNavigation(closeOtherPaneTabs(paneId, keepIndex));
  };

  const handleCloseTabsToRight = (paneId: string, fromIndex: number) => {
    applyPrimaryNavigation(closeTabsToRight(paneId, fromIndex));
  };

  const handleSplitTab = (paneId: string, tabIndex: number, direction: SplitDirection) => {
    const group = getPaneTabGroup(state, paneId);
    if (group.tabs.length > 1) {
      applyPrimaryNavigation(
        moveTabToPane(paneId, tabIndex, paneId, direction === "horizontal" ? "right" : "bottom"),
      );
      return;
    }
    splitPane(paneId, direction);
  };

  const handleClosePane = (paneId: string) => {
    applyPrimaryNavigation(closeAnyPane(paneId));
  };

  const handleStartTabDrag = (
    sourcePaneId: string,
    sourceTabIndex: number,
    sourceLabel: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0 || maximizedPane !== null) return;
    setInternalDrag({
      kind: "tab",
      sourcePaneId,
      sourceTabIndex,
      sourceLabel,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      active: false,
      hover: null,
    });
  };

  const handleStartPaneDrag = (
    sourcePaneId: string,
    sourceLabel: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0 || !isSplitActive || maximizedPane !== null) return;
    event.preventDefault();
    setInternalDrag({
      kind: "pane",
      sourcePaneId,
      sourceLabel,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      active: false,
      hover: null,
    });
  };

  const updateInternalDragFromPointer = useStableCallback((clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const stageRect = stage?.getBoundingClientRect() ?? null;

    setInternalDrag((current) => {
      if (current === null) return null;
      const moved =
        current.active ||
        Math.hypot(clientX - current.startX, clientY - current.startY) >= DRAG_ACTIVATION_PX;
      if (!moved) {
        return { ...current, pointerX: clientX, pointerY: clientY };
      }

      const sourceTabCount =
        current.kind === "tab" ? getPaneTabGroup(state, current.sourcePaneId).tabs.length : 1;
      const hover = resolveStageDrop({
        stage,
        point: { x: clientX, y: clientY },
        rect: stageRect,
        panes: geometry.panes,
        maximizedPane,
        canSplitMore,
        kind: current.kind,
        sourcePaneId: current.sourcePaneId,
        sourceTabCount,
      });

      return {
        ...current,
        active: true,
        pointerX: clientX,
        pointerY: clientY,
        hover,
      };
    });
  });

  const finishInternalDrag = useStableCallback((commit: boolean) => {
    const current = internalDrag;
    setInternalDrag(null);
    if (!current || !commit || !current.active || !current.hover) return;

    if (current.kind === "pane") {
      if (current.hover.mode === "body") {
        dockSplitPane(current.sourcePaneId, current.hover.paneId, current.hover.zone);
      }
      return;
    }

    if (current.hover.mode === "tabbar") {
      applyPrimaryNavigation(
        moveTabToPane(
          current.sourcePaneId,
          current.sourceTabIndex,
          current.hover.paneId,
          "center",
          current.hover.insertIndex,
        ),
      );
      return;
    }

    applyPrimaryNavigation(
      moveTabToPane(
        current.sourcePaneId,
        current.sourceTabIndex,
        current.hover.paneId,
        current.hover.zone,
      ),
    );
  });

  const isDragActive = internalDrag !== null && internalDrag.active;
  const isDragPending = internalDrag !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes window pointer/escape/blur listeners while dragging a tab or pane
  useEffect(() => {
    if (!isDragPending) return;
    if (isDragActive) {
      document.body.style.userSelect = "none";
    }
    const onPointerMove = (event: PointerEvent) => {
      updateInternalDragFromPointer(event.clientX, event.clientY);
    };
    const onPointerUp = () => finishInternalDrag(true);
    const onPointerCancel = () => finishInternalDrag(false);
    const onBlur = () => finishInternalDrag(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finishInternalDrag(false);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.removeProperty("user-select");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isDragPending, isDragActive, updateInternalDragFromPointer, finishInternalDrag]);

  const handleGlobalSplitKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (
      interactionSuspended ||
      isMobile ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat
    ) {
      return;
    }
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (typeof event.getModifierState === "function" && event.getModifierState("AltGraph")) {
      return;
    }
    // macOS Option+Shift types characters and extends word selection inside editors.
    if (isEditableKeyTarget(event.target)) {
      return;
    }

    const activeTargetId = state.activePaneId ?? PRIMARY_PANE_ID;
    if (event.code === "Backslash" || event.key === "\\" || event.key === "|") {
      event.preventDefault();
      event.stopPropagation();
      const next = splitPane(activeTargetId, "horizontal");
      if (next.activePaneId) focusPaneElement(next.activePaneId);
      return;
    }
    if (event.code === "Minus" || event.key === "-" || event.key === "_") {
      event.preventDefault();
      event.stopPropagation();
      const next = splitPane(activeTargetId, "vertical");
      if (next.activePaneId) focusPaneElement(next.activePaneId);
      return;
    }
    if (event.code === "KeyW" || event.key.toLowerCase() === "w") {
      if (!isSplitWorkbenchChromeVisible(state)) return;
      event.preventDefault();
      event.stopPropagation();
      const activeGroup = getPaneTabGroup(state, activeTargetId);
      if (activeGroup.tabs.length > 0) {
        handleCloseTab(activeTargetId, activeGroup.activeTabIndex);
      } else {
        handleClosePane(activeTargetId);
      }
      return;
    }

    if (!isSplitActive) return;

    let focusDirection: SplitFocusDirection | null = null;
    if (event.key === "ArrowLeft") focusDirection = "left";
    else if (event.key === "ArrowRight") focusDirection = "right";
    else if (event.key === "ArrowUp") focusDirection = "up";
    else if (event.key === "ArrowDown") focusDirection = "down";

    if (focusDirection !== null) {
      event.preventDefault();
      event.stopPropagation();
      const next = focusAdjacentSplitPane(focusDirection);
      focusPaneElement(next.activePaneId ?? PRIMARY_PANE_ID);
      return;
    }

    if (event.code === "KeyM" || event.key.toLowerCase() === "m") {
      event.preventDefault();
      event.stopPropagation();
      toggleMaximizePane(activeTargetId);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes global window keydown listener for Alt+Shift split workbench shortcuts
  useEffect(() => {
    window.addEventListener("keydown", handleGlobalSplitKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalSplitKeyDown);
    };
  }, [handleGlobalSplitKeyDown]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes external sidebar drag movements to compute live drop preview from DOM rects
  useEffect(() => {
    return subscribeThreadContextSplitDrag((drag) => {
      if (drag === null || interactionSuspended || isMobile) {
        setRawExternalDrop(null);
        return;
      }
      const stage = stageRef.current;
      setRawExternalDrop(
        resolveStageDrop({
          stage,
          point: drag,
          rect: stage?.getBoundingClientRect() ?? null,
          panes: geometry.panes,
          maximizedPane,
          canSplitMore,
          kind: "external",
        }),
      );
    });
  }, [canSplitMore, geometry.panes, interactionSuspended, isMobile, maximizedPane]);

  const externalDrop = interactionSuspended || isMobile ? null : rawExternalDrop;

  const commitExternalThreadDrop = useStableCallback(
    (point: { readonly x: number; readonly y: number }, target: SplitPaneTarget) => {
      if (interactionSuspended || isMobile) return;
      const resolved = resolveStageDrop({
        stage: stageRef.current,
        point,
        rect: stageRef.current?.getBoundingClientRect() ?? null,
        panes: geometry.panes,
        maximizedPane,
        canSplitMore,
        kind: "external",
      });
      if (!resolved) return;
      const snapshot = getSplitWorkbenchSnapshot();
      for (const paneEntry of geometry.panes) {
        const existingGroup = getPaneTabGroup(snapshot, paneEntry.paneId);
        const existingIdx = existingGroup.tabs.findIndex((tab) =>
          isSameSplitPaneTarget(tab, target),
        );
        if (existingIdx >= 0) {
          applyPrimaryNavigation(
            moveTabToPane(
              paneEntry.paneId,
              existingIdx,
              resolved.paneId,
              resolved.mode === "tabbar" ? "center" : resolved.zone,
              resolved.mode === "tabbar" ? resolved.insertIndex : undefined,
            ),
          );
          return;
        }
      }
      if (resolved.mode === "tabbar") {
        applyPrimaryNavigation(
          openTabInPane(resolved.paneId, target, {
            newTab: true,
            insertIndex: resolved.insertIndex,
          }),
        );
        return;
      }
      if (resolved.zone === "center") {
        applyPrimaryNavigation(openTabInPane(resolved.paneId, target, { newTab: true }));
        return;
      }
      dockThreadIntoSplitPane(target, resolved.paneId, resolved.zone);
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes external sidebar drag drop registry until this host unmounts
  useEffect(() => {
    return subscribeThreadContextSplitDrop(({ point, threads: droppedThreads }) => {
      if (interactionSuspended || isMobile || droppedThreads.length === 0) return;
      const first = droppedThreads[0];
      if (!first) return;
      commitExternalThreadDrop(point, {
        environmentId: first.environmentId,
        threadId: first.threadId,
      });
    });
  }, [commitExternalThreadDrop, interactionSuspended, isMobile]);

  const isNativeSidebarThreadDrag = (event: ReactDragEvent<HTMLElement>) => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    return types.includes(THREAD_PLACEMENT_DRAG_TYPE) && !types.includes("Files");
  };

  const handleStageDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (interactionSuspended || isMobile || !isNativeSidebarThreadDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const stage = stageRef.current;
    setRawExternalDrop(
      resolveStageDrop({
        stage,
        point: { x: event.clientX, y: event.clientY },
        rect: stage?.getBoundingClientRect() ?? null,
        panes: geometry.panes,
        maximizedPane,
        canSplitMore,
        kind: "external",
      }),
    );
  };

  const handleStageDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!isNativeSidebarThreadDrag(event)) return;
    const related = event.relatedTarget as Node | null;
    if (related && stageRef.current?.contains(related)) return;
    setRawExternalDrop(null);
  };

  const handleStageDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (interactionSuspended || isMobile || !isNativeSidebarThreadDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setRawExternalDrop(null);
    const rawKey = event.dataTransfer.getData(THREAD_PLACEMENT_DRAG_TYPE);
    const parsed = rawKey ? parseScopedThreadKey(rawKey) : null;
    if (!parsed) return;
    const title = event.dataTransfer.getData("text/plain")?.trim();
    commitExternalThreadDrop(
      { x: event.clientX, y: event.clientY },
      {
        environmentId: parsed.environmentId,
        threadId: parsed.threadId,
        ...(title ? { title } : {}),
      },
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears HTML5 sidebar drag preview when a native drag ends outside the stage
  useEffect(() => {
    if (rawExternalDrop === null) return;
    const clear = () => setRawExternalDrop(null);
    window.addEventListener("dragend", clear);
    return () => {
      window.removeEventListener("dragend", clear);
    };
  }, [rawExternalDrop]);

  const primaryGeometry = geometry.paneById.get(PRIMARY_PANE_ID);
  const primaryHiddenByMaximize =
    isSplitActive && maximizedPane !== null && maximizedPane !== PRIMARY_PANE_ID;
  const isPrimaryActive = !isSplitActive || state.activePaneId === null;
  const isPrimaryMaximized = maximizedPane === PRIMARY_PANE_ID;
  const isPrimaryTopEdge =
    !isSplitActive ||
    isPrimaryMaximized ||
    (maximizedPane === null &&
      primaryGeometry !== undefined &&
      isTopEdgeRect(primaryGeometry.rect));
  const isPrimaryDragging =
    internalDrag !== null &&
    internalDrag.active &&
    internalDrag.kind === "pane" &&
    internalDrag.sourcePaneId === PRIMARY_PANE_ID;

  const primaryFrameStyle: CSSProperties | undefined = !isSplitActive
    ? undefined
    : isPrimaryMaximized
      ? { inset: 0 }
      : primaryGeometry
        ? rectToCssInset(primaryGeometry.rect, 0)
        : { inset: 0 };

  const primaryReserveTopRight =
    showWorkbenchChrome &&
    (!isSplitActive ||
      isPrimaryMaximized ||
      (maximizedPane === null &&
        primaryGeometry !== undefined &&
        isTopRightRect(primaryGeometry.rect)));
  const primaryReserveTopLeft =
    showWorkbenchChrome &&
    (!isSplitActive ||
      isPrimaryMaximized ||
      (maximizedPane === null &&
        primaryGeometry !== undefined &&
        isTopLeftRect(primaryGeometry.rect)));

  // Stable ID-sorted render order so tree re-docking never moves DOM nodes or remounts ChatView.
  const visualIndexByPaneId = new Map(
    visibleSecondaryPanes.map((slot, index) => [slot.id, index + 2] as const),
  );
  const stableSecondaryPanes = [...visibleSecondaryPanes].sort((left, right) =>
    compareStablePaneIds(left.id, right.id),
  );

  const activeTabbarDrop =
    internalDrag?.active && internalDrag.hover?.mode === "tabbar"
      ? internalDrag.hover
      : externalDrop?.mode === "tabbar"
        ? externalDrop
        : null;

  const activeBodyDrop =
    internalDrag?.active && internalDrag.hover?.mode === "body"
      ? { kind: internalDrag.kind, drop: internalDrag.hover }
      : externalDrop?.mode === "body"
        ? { kind: "external" as const, drop: externalDrop }
        : null;

  return (
    <div
      data-slot="split-workbench-host"
      data-split-layout={effectiveLayout}
      inert={background}
      className="relative flex h-svh min-h-0 min-w-0 flex-1 overflow-hidden bg-background md:h-dvh"
    >
      <div
        ref={stageRef}
        data-slot="split-workbench-stage"
        onDragOver={handleStageDragOver}
        onDragLeave={handleStageDragLeave}
        onDrop={handleStageDrop}
        className="relative flex min-h-0 min-w-0 flex-1"
      >
        {/* Keep primary route subtree at fixed slot 0 with identical wrapper hierarchy so ChatView never unmounts across splits, docks, or collapses. */}
        <div
          data-slot="split-pane-frame"
          data-pane-id={PRIMARY_PANE_ID}
          onPointerDownCapture={isSplitActive ? () => setActiveSplitPane(null) : undefined}
          className={cn(
            "flex min-h-0 min-w-0",
            isSplitActive ? "absolute" : "flex-1",
            primaryHiddenByMaximize && "hidden",
            isPrimaryDragging && "opacity-60",
          )}
          style={primaryFrameStyle}
        >
          <SemanticEdgeGlow
            tone={primaryGlowTone}
            enabled={isSplitActive && state.edgeGlowEnabled}
            framed={isSplitActive}
            edgeToEdge
            className="min-h-0 min-w-0 flex-1"
          >
            {showWorkbenchChrome ? (
              <SplitPaneTabBarWithShells
                paneId={PRIMARY_PANE_ID}
                tabs={resolvedPrimaryTabs}
                activeTabIndex={resolvedPrimaryActiveIdx}
                activeShellRef={primaryRef}
                activeShell={primaryShell}
                isActive={isPrimaryActive}
                isSplitActive={isSplitActive}
                isMaximized={isPrimaryMaximized}
                isTopEdge={isPrimaryTopEdge}
                disableWindowDrag={background}
                canSplit={canSplitMore}
                canCreateNewThread={canCreateNewThread}
                reserveTitlebarControlsRight={primaryReserveTopRight}
                reserveSidebarControlLeft={primaryReserveTopLeft}
                projectTitleByKey={projectTitleByKey}
                tabInsertIndex={
                  activeTabbarDrop?.paneId === PRIMARY_PANE_ID ? activeTabbarDrop.insertIndex : null
                }
                onToolbarSlotElement={setPrimaryToolbarSlotEl}
                onActivateTab={(index) => handleActivateTab(PRIMARY_PANE_ID, index)}
                onNewThread={() => void handleNewThreadInPane(PRIMARY_PANE_ID)}
                onCloseTab={(index) => handleCloseTab(PRIMARY_PANE_ID, index)}
                onCloseOtherTabs={(keepIndex) => handleCloseOtherTabs(PRIMARY_PANE_ID, keepIndex)}
                onCloseTabsToRight={(fromIndex) =>
                  handleCloseTabsToRight(PRIMARY_PANE_ID, fromIndex)
                }
                onSplitTab={(tabIndex, direction) =>
                  handleSplitTab(PRIMARY_PANE_ID, tabIndex, direction)
                }
                onSplitPane={(direction) => splitPane(PRIMARY_PANE_ID, direction)}
                onToggleMaximize={() => toggleMaximizePane(PRIMARY_PANE_ID)}
                onClosePane={() => handleClosePane(PRIMARY_PANE_ID)}
                onStartTabDrag={handleStartTabDrag}
                onStartPaneDrag={handleStartPaneDrag}
              />
            ) : null}
            <div
              key="primary-route-body"
              tabIndex={isSplitActive ? -1 : undefined}
              data-pane-focus-root={PRIMARY_PANE_ID}
              inert={primaryHiddenByMaximize}
              onFocusCapture={isSplitActive ? () => setActiveSplitPane(null) : undefined}
              className="relative flex min-h-0 min-w-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>[data-slot=sidebar-inset]]:h-full! md:[&>[data-slot=sidebar-inset]]:h-full!"
            >
              <SplitManagedHeaderContext value={showWorkbenchChrome}>
                <SplitPaneToolbarTargetContext
                  value={showWorkbenchChrome ? primaryToolbarSlotEl : null}
                >
                  {children}
                </SplitPaneToolbarTargetContext>
              </SplitManagedHeaderContext>
            </div>
          </SemanticEdgeGlow>
        </div>

        {stableSecondaryPanes.map((slot) => {
          const paneGeometry = geometry.paneById.get(slot.id);
          const group = getPaneTabGroup(state, slot.id);
          const hidden = maximizedPane !== null && maximizedPane !== slot.id;
          const isMaximized = maximizedPane === slot.id;
          const isTopEdge =
            isMaximized ||
            (maximizedPane === null &&
              paneGeometry !== undefined &&
              isTopEdgeRect(paneGeometry.rect));
          const isDragging =
            internalDrag !== null &&
            internalDrag.active &&
            internalDrag.kind === "pane" &&
            internalDrag.sourcePaneId === slot.id;
          const visualIndex = visualIndexByPaneId.get(slot.id) ?? 2;
          const frameStyle: CSSProperties = isMaximized
            ? { inset: 0 }
            : paneGeometry
              ? rectToCssInset(paneGeometry.rect, 0)
              : { inset: 0 };

          const reserveRight =
            isMaximized ||
            (maximizedPane === null &&
              paneGeometry !== undefined &&
              isTopRightRect(paneGeometry.rect));
          const reserveLeft =
            isMaximized ||
            (maximizedPane === null &&
              paneGeometry !== undefined &&
              isTopLeftRect(paneGeometry.rect));

          return (
            <div
              key={slot.id}
              data-slot="split-pane-frame"
              data-pane-id={slot.id}
              style={frameStyle}
              className={cn(
                "absolute flex min-h-0 min-w-0",
                hidden && "hidden",
                isDragging && "opacity-60",
              )}
            >
              <SplitPaneCard
                group={group}
                paneIndex={visualIndex}
                isActive={state.activePaneId === slot.id}
                isMaximized={isMaximized}
                isTopEdge={isTopEdge}
                canSplit={canSplitMore}
                canCreateNewThread={canCreateNewThread}
                defaultProjectTitle={defaultProjectTitle}
                hidden={hidden || background}
                edgeGlowEnabled={state.edgeGlowEnabled}
                primaryTarget={primarySplitTarget}
                allSecondarySlots={visibleSecondaryPanes}
                reserveTitlebarControlsRight={reserveRight}
                reserveSidebarControlLeft={reserveLeft}
                tabInsertIndex={
                  activeTabbarDrop?.paneId === slot.id ? activeTabbarDrop.insertIndex : null
                }
                onFocusPane={(paneId) => setActiveSplitPane(paneId)}
                onActivateTab={handleActivateTab}
                onNewThread={(paneId) => void handleNewThreadInPane(paneId)}
                onSelectThread={handleSelectThread}
                onCloseTab={handleCloseTab}
                onCloseOtherTabs={handleCloseOtherTabs}
                onCloseTabsToRight={handleCloseTabsToRight}
                onSplitTab={handleSplitTab}
                onClearPane={(paneId) => clearActivePaneTab(paneId)}
                onSplitPane={(paneId, direction) => splitPane(paneId, direction)}
                onToggleMaximize={(paneId) => toggleMaximizePane(paneId)}
                onClosePane={handleClosePane}
                onStartTabDrag={handleStartTabDrag}
                onStartPaneDrag={handleStartPaneDrag}
              />
            </div>
          );
        })}

        {showDividers
          ? geometry.dividers.map((divider) => (
              <SplitTreeDivider
                key={divider.splitId}
                divider={divider}
                onDragPreview={(splitId, ratio) => setDragRatio({ splitId, ratio })}
                onDragEnd={() => setDragRatio(null)}
              />
            ))
          : null}

        {internalDrag !== null && internalDrag.active ? (
          <div
            data-slot="split-dock-overlay"
            className="pointer-events-none fixed inset-0 z-50 select-none"
          >
            <div
              style={{
                left: `${internalDrag.pointerX + 12}px`,
                top: `${internalDrag.pointerY + 12}px`,
              }}
              className="fixed flex max-w-52 items-center gap-1.5 rounded-md border border-primary/40 bg-background/95 px-2.5 py-1 text-xs font-medium text-foreground shadow-md"
            >
              <GripVerticalIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">{internalDrag.sourceLabel}</span>
            </div>
          </div>
        ) : null}

        {activeBodyDrop !== null ? (
          <div
            data-slot={
              activeBodyDrop.kind === "external"
                ? "split-external-dock-preview"
                : "split-dock-preview"
            }
            data-drop-zone={activeBodyDrop.drop.zone}
            data-pane-id={activeBodyDrop.drop.paneId}
            style={rectToCssInset(
              computeDropPreviewRect(activeBodyDrop.drop.rect, activeBodyDrop.drop.zone),
              0,
            )}
            className={cn(
              "pointer-events-none absolute z-40 border-2 border-primary/80 transition-[left,right,top,bottom] duration-100 motion-reduce:transition-none",
              activeBodyDrop.drop.zone === "center" ? "bg-primary/10" : "bg-primary/15",
            )}
          >
            {activeBodyDrop.drop.zone === "center" && activeBodyDrop.kind !== "pane" ? (
              <div className="absolute inset-x-3 top-2 flex items-center justify-center">
                <span className="rounded-md border border-primary/50 bg-background/95 px-3 py-1 text-xs font-medium text-foreground shadow-sm">
                  {t("Drop merge tab")}
                </span>
              </div>
            ) : (
              <span className="absolute bottom-3 left-3 rounded-md border border-primary/40 bg-background/95 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm">
                {t(
                  activeBodyDrop.kind === "pane"
                    ? PANE_DROP_LABEL_KEYS[activeBodyDrop.drop.zone]
                    : SPLIT_DROP_LABEL_KEYS[activeBodyDrop.drop.zone],
                )}
              </span>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
