import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { Minimize2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { useSidebarVisibility } from "../components/ui/sidebar";
import { useIsMobile } from "../hooks/useMediaQuery";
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
  openInSplitPane,
  promoteSecondaryPaneToPrimary,
  restoreSplitLayout,
  setActiveSplitPane,
  swapSecondaryPanes,
  toggleMaximizePane,
  useSplitWorkbench,
  type SplitMaximizedPane,
  type SplitPaneTarget,
  type SplitWorkbenchLayout,
} from "./splitWorkbench";

function resolveHostGridClassName(
  layout: SplitWorkbenchLayout,
  maximizedPane: SplitMaximizedPane,
): string {
  if (layout === "single") {
    return "flex";
  }
  if (maximizedPane !== null) {
    return "grid grid-cols-1 grid-rows-1 bg-muted/20 p-1.5";
  }
  switch (layout) {
    case "two-col":
      return "grid grid-cols-2 grid-rows-1 gap-1.5 bg-muted/20 p-1.5";
    case "two-row":
      return "grid grid-cols-1 grid-rows-2 gap-1.5 bg-muted/20 p-1.5";
    case "three-pane":
      return "grid grid-cols-2 grid-rows-2 gap-1.5 bg-muted/20 p-1.5";
    case "grid-2x2":
      return "grid grid-cols-2 grid-rows-2 gap-1.5 bg-muted/20 p-1.5";
  }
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
  const visibleSecondaryPanes = isSplitActive
    ? getVisibleSecondaryPanes({ ...state, layout: effectiveLayout })
    : [];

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
        resolveHostGridClassName(effectiveLayout, maximizedPane),
      )}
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
            effectiveLayout === "three-pane" &&
            maximizedPane === null &&
            "row-span-2",
          primaryHiddenByMaximize && "hidden",
        )}
      >
        <div
          inert={primaryHiddenByMaximize}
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

      {isSplitActive
        ? visibleSecondaryPanes.map((slot, index) => {
            const hiddenByMaximize = maximizedPane !== null && maximizedPane !== slot.id;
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
                hidden={hiddenByMaximize}
                inert={hiddenByMaximize}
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
          })
        : null}
    </div>
  );
}
