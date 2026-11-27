import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { Minimize2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { RightPanelResizeHandle } from "../components/preview/RightPanelResizeHandle";
import { Button } from "../components/ui/button";
import { useSidebarVisibility } from "../components/ui/sidebar";
import { useIsMobile } from "../hooks/useMediaQuery";
import { useResizeDrag } from "../hooks/useResizeDrag";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import { useSplitWorkbenchText } from "./i18n/splitWorkbenchText";
import { SemanticEdgeGlow, resolveSemanticEdgeGlowTone } from "./SemanticEdgeGlow";
import { SplitPaneCard } from "./SplitPaneCard";
import {
  clearSecondaryPane,
  closeSecondaryPane,
  getVisibleSecondaryPanes,
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
  openInSplitPane,
  promoteSecondaryPaneToPrimary,
  restoreSplitLayout,
  setActiveSplitPane,
  setSplitPercent,
  swapSecondaryPanes,
  toggleMaximizePane,
  useSplitWorkbench,
  type SplitMaximizedPane,
  type SplitPaneTarget,
  type SplitResizeAxis,
  type SplitWorkbenchLayout,
} from "./splitWorkbench";

const SPLIT_PANE_POSITIONS = {
  single: [],
  "two-col": ["col-start-3 row-start-1"],
  "two-row": ["col-start-1 row-start-3"],
  "three-pane": ["col-start-3 row-start-1", "col-start-3 row-start-3"],
  "grid-2x2": ["col-start-3 row-start-1", "col-start-1 row-start-3", "col-start-3 row-start-3"],
} as const;

const SPLIT_GUTTER = 8;

function splitTracks(percent: number): string {
  return `minmax(0, ${percent}fr) ${SPLIT_GUTTER}px minmax(0, ${100 - percent}fr)`;
}

function WorkbenchResizeHandle({
  axis,
  percent,
  className,
}: {
  readonly axis: SplitResizeAxis;
  readonly percent: number;
  readonly className: string;
}) {
  const { t } = useSplitWorkbenchText();
  const columns = axis === "columns";
  const property = `--split-drag-${axis}`;
  const drag = useResizeDrag<HTMLElement>((event) => {
    const host = event.currentTarget.parentElement;
    if (!host) return null;
    const style = getComputedStyle(host);
    const padding = columns
      ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const size = (columns ? host.clientWidth : host.clientHeight) - SPLIT_GUTTER - padding;
    if (size <= 0) return null;
    event.currentTarget.focus({ preventScroll: true });
    return {
      axis: columns ? "x" : "y",
      width: (percent / 100) * size,
      edge: "right",
      bounds: { min: (MIN_SPLIT_PERCENT / 100) * size, max: (MAX_SPLIT_PERCENT / 100) * size },
      cancelOnInterrupt: true,
      resize(width) {
        host.style.setProperty(property, splitTracks((width / size) * 100));
        return width;
      },
      cleanup() {
        host.style.removeProperty(property);
      },
      finish(width, moved) {
        if (moved) setSplitPercent(axis, (width / size) * 100);
      },
    };
  });

  return (
    <RightPanelResizeHandle
      inGrid
      orientation={columns ? "vertical" : "horizontal"}
      label={t(columns ? "Resize split columns" : "Resize split rows")}
      className={className}
      tabIndex={0}
      aria-valuemin={MIN_SPLIT_PERCENT}
      aria-valuemax={MAX_SPLIT_PERCENT}
      aria-valuenow={percent}
      handlers={{
        ref: drag.ref,
        onPointerDown: drag.onPointerDown,
        onPointerMove: drag.onPointerMove,
        onPointerUp: drag.onPointerUp,
        onPointerCancel: drag.onPointerCancel,
        onLostPointerCapture: drag.onLostPointerCapture,
      }}
      onKeyDown={(event) => {
        const decreaseKey = columns ? "ArrowLeft" : "ArrowUp";
        const increaseKey = columns ? "ArrowRight" : "ArrowDown";
        const next =
          event.key === decreaseKey
            ? percent - 5
            : event.key === increaseKey
              ? percent + 5
              : event.key === "Home"
                ? MIN_SPLIT_PERCENT
                : event.key === "End"
                  ? MAX_SPLIT_PERCENT
                  : null;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        setSplitPercent(axis, next);
      }}
    />
  );
}

function secondaryPaneOccupiesTopRight(
  layout: SplitWorkbenchLayout,
  maximizedPane: SplitMaximizedPane,
  slotId: string,
  slotIndex: number,
): boolean {
  if (maximizedPane === slotId) {
    return true;
  }
  if (maximizedPane !== null) {
    return false;
  }
  if (slotIndex !== 0) {
    return false;
  }
  return layout === "two-col" || layout === "three-pane" || layout === "grid-2x2";
}

export function SplitWorkbenchHost({
  primaryTarget,
  suspended = false,
  children,
}: {
  readonly primaryTarget: ThreadRouteTarget | null;
  readonly suspended?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useSplitWorkbenchText();
  const state = useSplitWorkbench();
  const isMobile = useIsMobile();
  const router = useRouter();
  const sidebarVisible = useSidebarVisibility();

  const primaryRef = primaryTarget?.kind === "server" ? primaryTarget.threadRef : null;
  const primaryShell = useQuietThreadShell(primaryRef);

  const effectiveLayout: SplitWorkbenchLayout = suspended || isMobile ? "single" : state.layout;
  const isSplitActive = effectiveLayout !== "single";
  const maximizedPane = isSplitActive ? state.maximizedPane : null;
  const visibleSecondaryPanes = isSplitActive ? getVisibleSecondaryPanes(state) : [];
  const showDividers = isSplitActive && maximizedPane === null;
  const splitColumns = showDividers && effectiveLayout !== "two-row";
  const splitRows = showDividers && effectiveLayout !== "two-col";

  const primaryGlowTone = resolveSemanticEdgeGlowTone(primaryShell);
  const primarySplitTarget: SplitPaneTarget | null =
    primaryRef !== null
      ? {
          environmentId: primaryRef.environmentId,
          threadId: primaryRef.threadId,
          ...(primaryShell?.title ? { title: primaryShell.title } : {}),
        }
      : null;

  const handlePromoteToPrimary = (slotId: string) => {
    const promoted = promoteSecondaryPaneToPrimary(slotId, primarySplitTarget, { swap: true });
    if (!promoted) {
      return;
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        scopeThreadRef(promoted.environmentId as EnvironmentId, promoted.threadId as ThreadId),
      ),
    });
  };

  const primaryHiddenByMaximize =
    isSplitActive && maximizedPane !== null && maximizedPane !== "primary";

  return (
    <div
      data-slot="split-workbench-host"
      data-split-layout={effectiveLayout}
      className={cn(
        "relative h-svh min-h-0 min-w-0 flex-1 overflow-hidden md:h-dvh",
        isSplitActive ? "grid bg-muted/20 p-1.5" : "flex",
      )}
      style={
        isSplitActive
          ? {
              gridTemplateColumns: splitColumns
                ? `var(--split-drag-columns, ${splitTracks(state.splitPercent.columns)})`
                : "minmax(0, 1fr)",
              gridTemplateRows: splitRows
                ? `var(--split-drag-rows, ${splitTracks(state.splitPercent.rows)})`
                : "minmax(0, 1fr)",
            }
          : undefined
      }
    >
      {/* Keep primary route subtree in one stable tree slot so draft promotion and ChatView never unmount. */}
      <SemanticEdgeGlow
        tone={primaryGlowTone}
        enabled={isSplitActive && state.edgeGlowEnabled}
        framed={isSplitActive}
        className={cn(
          "min-h-0 min-w-0",
          !isSplitActive && "flex-1",
          isSplitActive &&
            state.activePaneId === null &&
            (!state.edgeGlowEnabled || primaryGlowTone === "none") &&
            "border-foreground/25",
          showDividers && "col-start-1 row-start-1",
          isSplitActive &&
            effectiveLayout === "three-pane" &&
            maximizedPane === null &&
            "row-span-3",
          primaryHiddenByMaximize && "hidden",
        )}
      >
        <div
          inert={primaryHiddenByMaximize}
          onPointerDownCapture={isSplitActive ? () => setActiveSplitPane(null) : undefined}
          onFocusCapture={isSplitActive ? () => setActiveSplitPane(null) : undefined}
          className="flex min-h-0 min-w-0 flex-1 flex-col [&>[data-slot=sidebar-inset]]:h-full"
        >
          {children}
        </div>
        {isSplitActive && maximizedPane === "primary" ? (
          <div className="pointer-events-auto absolute right-3 bottom-3 z-40">
            <Button size="xs" variant="outline" onClick={() => restoreSplitLayout()}>
              <Minimize2Icon aria-hidden />
              <span>{t("Restore split layout")}</span>
            </Button>
          </div>
        ) : null}
      </SemanticEdgeGlow>

      {visibleSecondaryPanes.map((slot, index) => {
        const hidden = maximizedPane !== null && maximizedPane !== slot.id;
        const siblingPanes = visibleSecondaryPanes
          .map((candidate, candidateIndex) => ({
            id: candidate.id,
            index: candidateIndex + 1,
            title: candidate.target?.title ?? null,
          }))
          .filter((candidate) => candidate.id !== slot.id);

        return (
          <SplitPaneCard
            key={slot.id}
            slot={slot}
            paneIndex={index + 1}
            isActive={state.activePaneId === slot.id}
            isMaximized={maximizedPane === slot.id}
            hidden={hidden}
            positionClassName={
              showDividers ? SPLIT_PANE_POSITIONS[effectiveLayout][index] : undefined
            }
            edgeGlowEnabled={state.edgeGlowEnabled}
            primaryTarget={primarySplitTarget}
            allSecondarySlots={visibleSecondaryPanes}
            siblingPanes={siblingPanes}
            reserveTitlebarControlsRight={secondaryPaneOccupiesTopRight(
              effectiveLayout,
              maximizedPane,
              slot.id,
              index,
            )}
            reserveSidebarControlLeft={maximizedPane === slot.id && !sidebarVisible}
            onFocusPane={(slotId) => setActiveSplitPane(slotId)}
            onSelectThread={(slotId, target) => openInSplitPane(target, slotId)}
            onClearPane={(slotId) => clearSecondaryPane(slotId)}
            onPromoteToPrimary={handlePromoteToPrimary}
            onSwapWithPane={(slotId, otherSlotId) => swapSecondaryPanes(slotId, otherSlotId)}
            onToggleMaximize={(slotId) => toggleMaximizePane(slotId)}
            onClosePane={(slotId) => closeSecondaryPane(slotId)}
          />
        );
      })}
      {splitColumns ? (
        <WorkbenchResizeHandle
          axis="columns"
          percent={state.splitPercent.columns}
          className={cn("col-start-2 row-start-1", splitRows && "row-span-3")}
        />
      ) : null}
      {splitRows ? (
        <WorkbenchResizeHandle
          axis="rows"
          percent={state.splitPercent.rows}
          className={cn(
            "row-start-2",
            effectiveLayout === "three-pane"
              ? "col-start-3"
              : splitColumns
                ? "col-span-3 col-start-1"
                : "col-start-1",
          )}
        />
      ) : null}
    </div>
  );
}
