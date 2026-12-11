import { AuthPreviewOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";
import { useStore } from "zustand";
import { previewRuntimeTabId } from "../../../browser/previewRuntimeTabId";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { usePanelAnimationSettings, usePanelPresence } from "../../../panelAnimations";
import {
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../../../previewMiniPlayerStore";
import { isPreviewSupportedInRuntime, useThreadPreviewState } from "../../../previewStateStore";
import {
  selectActiveRightPanel,
  selectActiveRightPanelSurface,
  selectThreadPanelOpen,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../../rightPanelStore";
import { useEnvironmentSupportsServerBrowser } from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import { useWorkbenchMode } from "../../../workbenchMode";
import { shouldRenderPreviewMiniPlayer } from "../../ChatView.logic";
import {
  createChatCanvasStore,
  resolveChatCanvasModel,
  selectCanvasMeasurements,
} from "../canvasStore";
import { useThreadPreviewCanvasSource } from "../../preview/ThreadPreviewMiniPlayer";
import { PopoverCreateHandle } from "../../ui/popover";
import { EMPTY_PENDING_FILE_SURFACE_IDS } from "./chatViewHelpers";

export function useThreadPanelAndSurfacesState(input: {
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly activeProjectKey: string | null;
  readonly prefersPlanSidebarSheet: boolean;
  readonly paneToolbarTarget: HTMLElement | null;
  readonly isNarrowPaneForRightPanel: boolean;
  readonly splitPane: boolean;
  readonly hasParentPanel: boolean;
  readonly terminalOpen: boolean;
}) {
  const activeEnvironmentServerBrowser = useEnvironmentSupportsServerBrowser(
    input.activeThreadRef?.environmentId ?? null,
  );
  const browserAvailable = isPreviewSupportedInRuntime() || activeEnvironmentServerBrowser;
  const activeRightPanelKind = useRightPanelStore((state) =>
    selectActiveRightPanel(state.byThreadKey, input.activeThreadRef),
  );
  const diffOpen = activeRightPanelKind === "diff";
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, input.activeThreadRef),
  );
  const shouldUsePlanSidebarSheet =
    input.prefersPlanSidebarSheet &&
    input.paneToolbarTarget === null &&
    rightPanelState.maximized !== true;
  const activeRightPanelSurface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, input.activeThreadRef),
  );
  const activePreviewState = useThreadPreviewState(input.activeThreadRef);
  const activePreviewServerEpoch = activePreviewState.serverEpoch;
  const resolvePreviewRuntimeTabId = input.activeThreadRef
    ? (tabId: string) =>
        previewRuntimeTabId(input.activeThreadRef!, activePreviewServerEpoch, tabId)
    : undefined;
  const activePreviewMiniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, input.activeThreadRef),
  );
  const panelTerminalIds = new Set(
    rightPanelState.surfaces.flatMap((surface) =>
      surface.kind === "terminal" ? surface.terminalIds : [],
    ),
  );
  const previewPanelOpen = activeRightPanelKind === "preview" && browserAvailable;
  const workbenchMode = useWorkbenchMode((state) => state.mode);
  const rightPanelOpen = rightPanelState.isOpen && workbenchMode !== "focus";
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const rightPanelPresence = usePanelPresence(
    rightPanelOpen && input.activeThreadRef !== null,
    {
      activeSurface: activeRightPanelSurface,
      surfaces: rightPanelState.surfaces,
    },
    panelAnimationsActive,
    input.activeThreadKey,
    panelAnimationDurationMs,
  );
  const splitTerminalDrawerPresence = usePanelPresence(
    input.splitPane && input.activeThreadRef !== null && input.terminalOpen,
    true,
    panelAnimationsActive,
    input.activeThreadKey,
    panelAnimationDurationMs,
  );
  const rightPanelPresent = rightPanelPresence.present;
  const rightPanelControlsInPanel =
    shouldUsePlanSidebarSheet && rightPanelPresent && rightPanelOpen;
  const rightPanelControlsAtRoot = rightPanelPresent && !shouldUsePlanSidebarSheet;
  const renderedRightPanelSurface = rightPanelPresence.value?.activeSurface ?? null;
  const renderedRightPanelSurfaces = rightPanelPresence.value?.surfaces ?? [];
  const previewMiniPlayerVisible = shouldRenderPreviewMiniPlayer(
    activePreviewMiniPlayer?.source ?? null,
    renderedRightPanelSurface,
  );
  const canMaximizeRightPanel = rightPanelOpen;
  const rightPanelMaximized =
    !input.hasParentPanel && canMaximizeRightPanel && rightPanelState.maximized === true;
  const rightPanelFillsPane =
    input.paneToolbarTarget !== null &&
    !shouldUsePlanSidebarSheet &&
    input.isNarrowPaneForRightPanel &&
    rightPanelOpen;
  const effectiveRightPanelMaximized = rightPanelMaximized || rightPanelFillsPane;
  const inlineRightPanelOwnsTitleBar = rightPanelOpen && !shouldUsePlanSidebarSheet;
  const [threadPanelPopoverHandle] = useState(PopoverCreateHandle);
  const [chatCanvasStore] = useState(createChatCanvasStore);

  const [pendingFileSurfaceIdsByProject, setPendingFileSurfaceIdsByProject] = useState<
    ReadonlyMap<string, ReadonlySet<string>>
  >(() => new Map());
  const pendingFileSurfaceIds = input.activeProjectKey
    ? (pendingFileSurfaceIdsByProject.get(input.activeProjectKey) ?? EMPTY_PENDING_FILE_SURFACE_IDS)
    : EMPTY_PENDING_FILE_SURFACE_IDS;
  const handleFilePendingChange = (relativePath: string, pending: boolean) => {
    if (!input.activeProjectKey) return;
    const projectKey = input.activeProjectKey;
    setPendingFileSurfaceIdsByProject((currentByProject) => {
      const current = currentByProject.get(projectKey) ?? EMPTY_PENDING_FILE_SURFACE_IDS;
      const surfaceId = `file:${relativePath}`;
      if (current.has(surfaceId) === pending) return currentByProject;
      const next = new Set(current);
      if (pending) next.add(surfaceId);
      else next.delete(surfaceId);
      const nextByProject = new Map(currentByProject);
      if (next.size === 0) nextByProject.delete(projectKey);
      else nextByProject.set(projectKey, next);
      return nextByProject;
    });
  };
  const handleFilePendingChangeStable = useStableCallback(handleFilePendingChange);

  const canOperatePreview = useEnvironmentScope(
    input.activeThreadRef?.environmentId ?? null,
    AuthPreviewOperateScope,
  );
  const shownPreviewMiniPlayer =
    input.activeThreadRef &&
    activePreviewMiniPlayer &&
    previewMiniPlayerVisible &&
    (activePreviewMiniPlayer.source.kind === "device" || canOperatePreview)
      ? activePreviewMiniPlayer
      : null;
  const canvasPreview = useThreadPreviewCanvasSource(input.activeThreadRef, shownPreviewMiniPlayer);
  const threadPanelInlineOpen = useRightPanelStore(
    (state) =>
      workbenchMode !== "focus" &&
      selectThreadPanelOpen(
        state.threadPanelVisibilityByThreadKey,
        input.activeThreadRef,
        "inline",
      ),
  );
  const threadPanelPresentation = useStore(
    chatCanvasStore,
    (state) =>
      resolveChatCanvasModel({
        measurements: selectCanvasMeasurements(state, rightPanelOpen),
        detailsCardMeasurement: state.detailsCardMeasurement,
        threadRef: input.activeThreadRef,
        preview: canvasPreview,
        detailsCardInlineOpen: threadPanelInlineOpen,
      }).detailsCardMode,
  );
  const threadPanelOpen = useRightPanelStore(
    (state) =>
      workbenchMode !== "focus" &&
      selectThreadPanelOpen(
        state.threadPanelVisibilityByThreadKey,
        input.activeThreadRef,
        threadPanelPresentation,
      ),
  );

  return {
    activeEnvironmentServerBrowser,
    browserAvailable,
    diffOpen,
    shouldUsePlanSidebarSheet,
    activeRightPanelSurface,
    activePreviewState,
    resolvePreviewRuntimeTabId,
    panelTerminalIds,
    previewPanelOpen,
    rightPanelOpen,
    panelAnimationsActive,
    panelAnimationDurationMs,
    splitTerminalDrawerPresence,
    rightPanelPresent,
    rightPanelControlsInPanel,
    rightPanelControlsAtRoot,
    renderedRightPanelSurface,
    renderedRightPanelSurfaces,
    canMaximizeRightPanel,
    rightPanelMaximized,
    rightPanelFillsPane,
    effectiveRightPanelMaximized,
    inlineRightPanelOwnsTitleBar,
    threadPanelPopoverHandle,
    chatCanvasStore,
    pendingFileSurfaceIds,
    handleFilePendingChangeStable,
    canOperatePreview,
    shownPreviewMiniPlayer,
    canvasPreview,
    threadPanelPresentation,
    threadPanelOpen,
  };
}
