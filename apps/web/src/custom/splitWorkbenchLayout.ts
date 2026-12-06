import {
  collectSecondaryPaneIds,
  computeSplitLayoutGeometry,
  createPresetTree,
  DEFAULT_SPLIT_RATIO,
  dockPaneInTree,
  findAdjacentPaneInDirection,
  hasSplitPane,
  PRIMARY_PANE_ID,
  splitLeafPane,
  updateSplitBranchRatio,
  type SplitDirection,
  type SplitDropZone,
  type SplitFocusDirection,
  type SplitPresetLayout,
} from "./splitTree";
import { commitState, getSplitWorkbenchSnapshot, openTabInPane } from "./splitWorkbenchStore";
import {
  type SplitPaneTarget,
  type SplitPaneTabGroup,
  type SplitWorkbenchState,
  EMPTY_TABS,
  getPaneTabGroup,
  getActivePaneTab,
  getVisibleSecondaryPanes,
  isSameSplitPaneTarget,
  sanitizeTarget,
  makeTabGroup,
  clonePaneTabsMap,
  removeTargetFromOtherGroups,
  normalizeMaximizedPane,
} from "./splitWorkbenchModel";
import { closeSplitWorkbench, moveTabToPane } from "./splitWorkbenchTabs";

export function setSplitLayout(layout: SplitPresetLayout): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === layout) {
    return current;
  }

  if (layout === "single") {
    return closeSplitWorkbench();
  }

  const orderedGroups: Array<SplitPaneTabGroup | null> = [];
  const visibleSlots = getVisibleSecondaryPanes(current);
  const usedIds = new Set<string>();
  for (const slot of visibleSlots) {
    usedIds.add(slot.id);
    orderedGroups.push(getPaneTabGroup(current, slot.id));
  }
  for (const slot of current.secondaryPanes) {
    if (!usedIds.has(slot.id) && slot.target !== null) {
      orderedGroups.push(getPaneTabGroup(current, slot.id));
    }
  }

  const nextTree = createPresetTree(layout);
  const nextSecondaryIds = collectSecondaryPaneIds(nextTree);
  const nextGroups: SplitPaneTabGroup[] = [];
  const primaryGroup = current.paneTabs.find((group) => group.id === PRIMARY_PANE_ID);
  if (primaryGroup) {
    nextGroups.push(primaryGroup);
  }
  nextSecondaryIds.forEach((id, index) => {
    const source = orderedGroups[index];
    nextGroups.push(
      source
        ? makeTabGroup(id, source.tabs, source.activeTabIndex)
        : makeTabGroup(id, EMPTY_TABS, 0),
    );
  });

  return commitState({
    ...current,
    tree: nextTree,
    lastSplitTree: nextTree,
    paneTabs: nextGroups,
    maximizedPane: null,
  });
}

export function reopenSplitWorkbench(): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout !== "single" || current.lastSplitTree === null) {
    return current;
  }
  return commitState({
    ...current,
    tree: current.lastSplitTree,
    maximizedPane: null,
  });
}

export function setSplitBranchRatio(splitId: string, ratio: number): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const nextTree = updateSplitBranchRatio(current.tree, splitId, ratio);
  if (nextTree === current.tree) {
    return current;
  }
  return commitState(
    {
      ...current,
      tree: nextTree,
    },
    { debounceStorage: true },
  );
}

export function resetSplitBranchRatio(splitId: string): SplitWorkbenchState {
  return setSplitBranchRatio(splitId, DEFAULT_SPLIT_RATIO);
}

export function splitPane(
  targetPaneId: string,
  direction: SplitDirection,
  initialTarget?: SplitPaneTarget | null,
): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const result = splitLeafPane(current.tree, targetPaneId, direction);
  if (result === null) {
    return current;
  }

  const sanitizedTarget = sanitizeTarget(initialTarget);
  if (isSameSplitPaneTarget(getActivePaneTab(current, PRIMARY_PANE_ID), sanitizedTarget)) {
    return current;
  }
  const groupMap = clonePaneTabsMap(current);
  if (sanitizedTarget !== null) {
    removeTargetFromOtherGroups(groupMap, sanitizedTarget, result.newPaneId);
  }
  groupMap.set(
    result.newPaneId,
    makeTabGroup(result.newPaneId, sanitizedTarget ? [sanitizedTarget] : EMPTY_TABS, 0),
  );

  return commitState({
    ...current,
    tree: result.tree,
    lastSplitTree: result.tree,
    paneTabs: [...groupMap.values()],
    activePaneId: result.newPaneId,
    maximizedPane: null,
  });
}

/** Dock a thread from an external surface while keeping the primary route slot stable. */
export function dockThreadIntoSplitPane(
  rawTarget: SplitPaneTarget,
  targetPaneId: string,
  zone: SplitDropZone,
  options?: { readonly stack?: boolean; readonly insertIndex?: number },
): SplitWorkbenchState {
  const target = sanitizeTarget(rawTarget);
  const current = getSplitWorkbenchSnapshot();
  if (target === null || !hasSplitPane(current.tree, targetPaneId)) return current;

  const groupMap = clonePaneTabsMap(current);
  const primaryGroup = getPaneTabGroup(current, PRIMARY_PANE_ID);
  const primaryIdx = primaryGroup.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));
  const sourceSlot = getVisibleSecondaryPanes(current).find((slot) => {
    const group = getPaneTabGroup(current, slot.id);
    return group.tabs.some((tab) => isSameSplitPaneTarget(tab, target));
  });

  if (zone === "center") {
    if (options?.stack === true) {
      return openTabInPane(targetPaneId, target, {
        newTab: true,
        ...(options.insertIndex !== undefined ? { insertIndex: options.insertIndex } : {}),
      }).state;
    }
    if (targetPaneId === PRIMARY_PANE_ID) return current;
    removeTargetFromOtherGroups(groupMap, target, targetPaneId);
    groupMap.set(targetPaneId, makeTabGroup(targetPaneId, [target], 0));
    return commitState({
      ...current,
      paneTabs: [...groupMap.values()],
      activePaneId: targetPaneId,
      maximizedPane: null,
    });
  }

  if (primaryIdx >= 0) {
    if (primaryGroup.tabs.length > 1) {
      return moveTabToPane(PRIMARY_PANE_ID, primaryIdx, targetPaneId, zone).state;
    }
    if (targetPaneId === PRIMARY_PANE_ID) {
      return current;
    }
    const nextTree = dockPaneInTree(current.tree, PRIMARY_PANE_ID, targetPaneId, zone);
    if (nextTree === null) return current;
    return commitState({
      ...current,
      tree: nextTree,
      lastSplitTree: nextTree,
      activePaneId: null,
      maximizedPane: null,
    });
  }

  if (sourceSlot !== undefined) {
    const sourceGroup = getPaneTabGroup(current, sourceSlot.id);
    if (sourceGroup.tabs.length <= 1) {
      const nextTree = dockPaneInTree(current.tree, sourceSlot.id, targetPaneId, zone);
      if (nextTree === null) return current;
      return commitState({
        ...current,
        tree: nextTree,
        lastSplitTree: nextTree,
        activePaneId: sourceSlot.id,
        maximizedPane: null,
      });
    }
    const sourceIdx = sourceGroup.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));
    if (sourceIdx >= 0) {
      return moveTabToPane(sourceSlot.id, sourceIdx, targetPaneId, zone).state;
    }
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const position: "before" | "after" = zone === "left" || zone === "top" ? "before" : "after";
  const result = splitLeafPane(current.tree, targetPaneId, direction, undefined, position);
  if (result === null) return current;
  removeTargetFromOtherGroups(groupMap, target, result.newPaneId);
  groupMap.set(result.newPaneId, makeTabGroup(result.newPaneId, [target], 0));
  return commitState({
    ...current,
    tree: result.tree,
    lastSplitTree: result.tree,
    paneTabs: [...groupMap.values()],
    activePaneId: result.newPaneId,
    maximizedPane: null,
  });
}

export function dockSplitPane(
  sourcePaneId: string,
  targetPaneId: string,
  zone: SplitDropZone,
): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === "single") {
    return current;
  }
  const nextTree = dockPaneInTree(current.tree, sourcePaneId, targetPaneId, zone);
  if (nextTree === null || nextTree === current.tree) {
    return current;
  }
  return commitState({
    ...current,
    tree: nextTree,
    lastSplitTree: nextTree,
    activePaneId: sourcePaneId === PRIMARY_PANE_ID ? null : sourcePaneId,
    maximizedPane: null,
  });
}

export function focusAdjacentSplitPane(direction: SplitFocusDirection): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === "single" || current.maximizedPane !== null) {
    return current;
  }
  const geometry = computeSplitLayoutGeometry(current.tree);
  const fromPaneId = current.activePaneId ?? PRIMARY_PANE_ID;
  const nextPaneId = findAdjacentPaneInDirection(geometry, fromPaneId, direction);
  if (nextPaneId === null || nextPaneId === fromPaneId) {
    return current;
  }
  return commitState({
    ...current,
    activePaneId: nextPaneId === PRIMARY_PANE_ID ? null : nextPaneId,
  });
}

export function toggleMaximizePane(paneId: "primary" | string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === "single") {
    return current;
  }
  const nextMaximized =
    current.maximizedPane === paneId ? null : normalizeMaximizedPane(paneId, current.tree);
  return commitState({
    ...current,
    maximizedPane: nextMaximized,
  });
}

export function restoreSplitLayout(): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.maximizedPane === null) {
    return current;
  }
  return commitState({
    ...current,
    maximizedPane: null,
  });
}

export function setEdgeGlowEnabled(edgeGlowEnabled: boolean): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.edgeGlowEnabled === edgeGlowEnabled) {
    return current;
  }
  return commitState({
    ...current,
    edgeGlowEnabled,
  });
}

export function setShowCrossModelFooter(showCrossModelFooter: boolean): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.showCrossModelFooter === showCrossModelFooter) {
    return current;
  }
  return commitState({
    ...current,
    showCrossModelFooter,
  });
}
