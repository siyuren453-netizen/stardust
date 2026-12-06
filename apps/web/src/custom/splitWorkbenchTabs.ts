import {
  collectSecondaryPaneIds,
  collectSplitPaneIds,
  countSplitLeaves,
  dockPaneInTree,
  hasSplitPane,
  PRIMARY_PANE_ID,
  promoteSiblingAndRemovePrimary,
  removeLeafPane,
  splitLeafPane,
  type SplitDirection,
  type SplitDropZone,
} from "./splitTree";
import { commitState, getSplitWorkbenchSnapshot, openTabInPane } from "./splitWorkbenchStore";
import {
  SINGLE_TREE,
  type SplitPaneTarget,
  type SplitPaneTabGroup,
  type SplitWorkbenchState,
  type SplitNavigationOutcome,
  type SidebarThreadClickOutcome,
  getPaneTabGroup,
  isSameSplitPaneTarget,
  sanitizeTarget,
  mergeTargetTitle,
  clampTabIndex,
  makeTabGroup,
  clonePaneTabsMap,
  removeTargetFromOtherGroups,
  normalizeActivePaneId,
} from "./splitWorkbenchModel";

/** Keeps PRIMARY_PANE_ID's active tab aligned with the active TanStack Router thread. */
export function syncPrimaryRouteTarget(rawTarget: SplitPaneTarget | null): SplitWorkbenchState {
  const target = sanitizeTarget(rawTarget);
  const current = getSplitWorkbenchSnapshot();
  if (target === null) {
    return current;
  }

  const groupMap = clonePaneTabsMap(current);
  const primary = groupMap.get(PRIMARY_PANE_ID) ?? makeTabGroup(PRIMARY_PANE_ID, [], 0);
  const existingIdx = primary.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));

  let nextPrimary: SplitPaneTabGroup;
  if (existingIdx >= 0) {
    const merged = mergeTargetTitle(primary.tabs[existingIdx]!, target);
    const nextTabs = primary.tabs.map((tab, i) => (i === existingIdx ? merged : tab));
    nextPrimary = makeTabGroup(PRIMARY_PANE_ID, nextTabs, existingIdx);
  } else if (primary.tabs.length === 0) {
    nextPrimary = makeTabGroup(PRIMARY_PANE_ID, [target], 0);
  } else {
    const nextTabs = primary.tabs.map((tab, i) => (i === primary.activeTabIndex ? target : tab));
    nextPrimary = makeTabGroup(PRIMARY_PANE_ID, nextTabs, primary.activeTabIndex);
  }

  removeTargetFromOtherGroups(groupMap, target, PRIMARY_PANE_ID);
  groupMap.set(PRIMARY_PANE_ID, nextPrimary);

  return commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });
}

export function activatePaneTab(paneId: string, tabIndex: number): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, paneId)) {
    return { state: current, navigatePrimaryTo: null };
  }
  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId);
  if (!group || group.tabs.length === 0) {
    return { state: current, navigatePrimaryTo: null };
  }
  const clamped = clampTabIndex(tabIndex, group.tabs.length);
  groupMap.set(paneId, makeTabGroup(paneId, group.tabs, clamped));
  const nextState = commitState({
    ...current,
    paneTabs: [...groupMap.values()],
    activePaneId: paneId === PRIMARY_PANE_ID ? null : paneId,
  });
  return {
    state: nextState,
    navigatePrimaryTo: paneId === PRIMARY_PANE_ID ? (group.tabs[clamped] ?? null) : null,
  };
}

export function reorderPaneTab(
  paneId: string,
  fromIndex: number,
  toIndex: number,
): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, paneId)) return current;
  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId);
  if (!group || group.tabs.length < 2) return current;
  if (fromIndex < 0 || fromIndex >= group.tabs.length) return current;

  const clampedTarget = Math.max(0, Math.min(group.tabs.length - 1, toIndex));
  if (fromIndex === clampedTarget) return current;

  const nextTabs = [...group.tabs];
  const [moved] = nextTabs.splice(fromIndex, 1);
  if (!moved) return current;
  nextTabs.splice(clampedTarget, 0, moved);

  const activeTab = group.tabs[group.activeTabIndex];
  const nextActive = activeTab
    ? Math.max(
        0,
        nextTabs.findIndex((tab) => isSameSplitPaneTarget(tab, activeTab)),
      )
    : 0;
  groupMap.set(paneId, makeTabGroup(paneId, nextTabs, nextActive));

  return commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });
}

export function closeAnyPane(paneId: string): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  const paneCount = countSplitLeaves(current.tree);
  if (paneCount <= 1) {
    return { state: current, navigatePrimaryTo: null };
  }

  if (paneId !== PRIMARY_PANE_ID) {
    return {
      state: closeSecondaryPane(paneId),
      navigatePrimaryTo: null,
    };
  }

  // Promote the best surviving sibling pane into PRIMARY_PANE_ID so closing the primary pane
  // closes ONLY this pane instead of tearing down the whole split layout.
  const secondaryIds = collectSecondaryPaneIds(current.tree);
  const promotedId =
    secondaryIds.find((id) => getPaneTabGroup(current, id).tabs.length > 0) ?? secondaryIds[0];
  if (!promotedId) {
    return { state: closeSplitWorkbench(), navigatePrimaryTo: null };
  }

  const nextTree = promoteSiblingAndRemovePrimary(current.tree, promotedId);
  if (nextTree === null) {
    return { state: closeSplitWorkbench(), navigatePrimaryTo: null };
  }

  const groupMap = clonePaneTabsMap(current);
  const promotedGroup = groupMap.get(promotedId) ?? makeTabGroup(promotedId, [], 0);
  const previousPrimaryGroup =
    groupMap.get(PRIMARY_PANE_ID) ?? makeTabGroup(PRIMARY_PANE_ID, [], 0);
  const nextPrimaryGroup =
    promotedGroup.tabs.length > 0
      ? makeTabGroup(PRIMARY_PANE_ID, promotedGroup.tabs, promotedGroup.activeTabIndex)
      : previousPrimaryGroup;

  groupMap.delete(promotedId);
  groupMap.set(PRIMARY_PANE_ID, nextPrimaryGroup);

  const backToSingle = countSplitLeaves(nextTree) <= 1;
  const nextActivePaneId =
    backToSingle || current.activePaneId === promotedId || current.activePaneId === PRIMARY_PANE_ID
      ? null
      : current.activePaneId;
  const nextMaximized =
    current.maximizedPane === PRIMARY_PANE_ID
      ? null
      : current.maximizedPane === promotedId
        ? PRIMARY_PANE_ID
        : current.maximizedPane;

  const nextState = commitState({
    ...current,
    tree: nextTree,
    lastSplitTree: backToSingle ? null : nextTree,
    paneTabs: [...groupMap.values()],
    activePaneId: backToSingle ? null : nextActivePaneId,
    maximizedPane: backToSingle ? null : nextMaximized,
  });

  const navigatePrimaryTo =
    promotedGroup.tabs.length > 0
      ? (promotedGroup.tabs[promotedGroup.activeTabIndex] ?? promotedGroup.tabs[0] ?? null)
      : null;

  return { state: nextState, navigatePrimaryTo };
}

export function closePaneTab(paneId: string, tabIndex: number): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, paneId)) {
    return { state: current, navigatePrimaryTo: null };
  }
  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId) ?? makeTabGroup(paneId, [], 0);
  if (tabIndex < 0 || tabIndex >= group.tabs.length) {
    return { state: current, navigatePrimaryTo: null };
  }

  const nextTabs = group.tabs.filter((_, i) => i !== tabIndex);
  if (nextTabs.length === 0) {
    if (countSplitLeaves(current.tree) > 1) {
      return closeAnyPane(paneId);
    }
    return { state: current, navigatePrimaryTo: null };
  }

  const nextActive =
    tabIndex < group.activeTabIndex
      ? group.activeTabIndex - 1
      : Math.min(group.activeTabIndex, nextTabs.length - 1);
  groupMap.set(paneId, makeTabGroup(paneId, nextTabs, nextActive));

  const nextState = commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });

  return {
    state: nextState,
    navigatePrimaryTo:
      paneId === PRIMARY_PANE_ID && tabIndex === group.activeTabIndex
        ? (nextTabs[nextActive] ?? null)
        : null,
  };
}

export function closeOtherPaneTabs(paneId: string, keepIndex: number): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, paneId)) {
    return { state: current, navigatePrimaryTo: null };
  }
  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId);
  if (!group || group.tabs.length <= 1 || keepIndex < 0 || keepIndex >= group.tabs.length) {
    return { state: current, navigatePrimaryTo: null };
  }
  const kept = group.tabs[keepIndex]!;
  groupMap.set(paneId, makeTabGroup(paneId, [kept], 0));
  const nextState = commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });
  return {
    state: nextState,
    navigatePrimaryTo:
      paneId === PRIMARY_PANE_ID && keepIndex !== group.activeTabIndex ? kept : null,
  };
}

export function closeTabsToRight(paneId: string, fromIndex: number): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, paneId)) {
    return { state: current, navigatePrimaryTo: null };
  }
  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId);
  if (!group || fromIndex < 0 || fromIndex >= group.tabs.length - 1) {
    return { state: current, navigatePrimaryTo: null };
  }
  const nextTabs = group.tabs.slice(0, fromIndex + 1);
  const activeChanged = group.activeTabIndex > fromIndex;
  const nextActive = Math.min(group.activeTabIndex, nextTabs.length - 1);
  groupMap.set(paneId, makeTabGroup(paneId, nextTabs, nextActive));
  const nextState = commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });
  return {
    state: nextState,
    navigatePrimaryTo:
      paneId === PRIMARY_PANE_ID && activeChanged ? (nextTabs[nextActive] ?? null) : null,
  };
}

/**
 * Moves a single tab from sourcePaneId onto targetPaneId:
 * - zone === "center": stacks/merges the tab into targetPaneId's tab strip (optionally at insertIndex).
 * - zone === "left"|"right"|"top"|"bottom": splits targetPaneId in that direction and places the tab there.
 * Automatically collapses sourcePaneId if its last tab was moved out.
 */
export function moveTabToPane(
  sourcePaneId: string,
  sourceTabIndex: number,
  targetPaneId: string,
  zone: SplitDropZone,
  insertIndex?: number,
): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  if (!hasSplitPane(current.tree, sourcePaneId) || !hasSplitPane(current.tree, targetPaneId)) {
    return { state: current, navigatePrimaryTo: null };
  }

  const groupMap = clonePaneTabsMap(current);
  const sourceGroup = groupMap.get(sourcePaneId);
  if (!sourceGroup || sourceTabIndex < 0 || sourceTabIndex >= sourceGroup.tabs.length) {
    return { state: current, navigatePrimaryTo: null };
  }

  const movingTab = sourceGroup.tabs[sourceTabIndex]!;
  const sourceRemaining = sourceGroup.tabs.filter((_, i) => i !== sourceTabIndex);
  const sourceNextActive =
    sourceRemaining.length === 0
      ? 0
      : sourceTabIndex < sourceGroup.activeTabIndex
        ? sourceGroup.activeTabIndex - 1
        : Math.min(sourceGroup.activeTabIndex, sourceRemaining.length - 1);

  // Reorder inside the same pane when dropped on center/tab strip.
  if (sourcePaneId === targetPaneId && zone === "center") {
    if (insertIndex === undefined) {
      return { state: current, navigatePrimaryTo: null };
    }
    const adjusted = insertIndex > sourceTabIndex ? insertIndex - 1 : insertIndex;
    return {
      state: reorderPaneTab(sourcePaneId, sourceTabIndex, adjusted),
      navigatePrimaryTo: null,
    };
  }

  // Merge / stack into another pane's tab strip.
  if (zone === "center") {
    const targetGroup = groupMap.get(targetPaneId) ?? makeTabGroup(targetPaneId, [], 0);
    const nextTargetTabs = [...targetGroup.tabs];
    const insertAt =
      insertIndex !== undefined
        ? Math.max(0, Math.min(nextTargetTabs.length, insertIndex))
        : nextTargetTabs.length;
    nextTargetTabs.splice(insertAt, 0, movingTab);

    let nextTree = current.tree;
    let navigatePrimaryTo: SplitPaneTarget | null = null;
    let nextActivePaneId: string | null = targetPaneId === PRIMARY_PANE_ID ? null : targetPaneId;

    if (sourceRemaining.length === 0 && countSplitLeaves(current.tree) > 1) {
      if (sourcePaneId === PRIMARY_PANE_ID) {
        const promoted = promoteSiblingAndRemovePrimary(current.tree, targetPaneId);
        if (promoted === null) {
          return { state: current, navigatePrimaryTo: null };
        }
        nextTree = promoted;
        groupMap.delete(targetPaneId);
        groupMap.set(PRIMARY_PANE_ID, makeTabGroup(PRIMARY_PANE_ID, nextTargetTabs, insertAt));
        navigatePrimaryTo = movingTab;
        nextActivePaneId = null;
      } else {
        const pruned = removeLeafPane(current.tree, sourcePaneId);
        if (pruned === null) {
          return { state: current, navigatePrimaryTo: null };
        }
        nextTree = pruned;
        groupMap.delete(sourcePaneId);
        groupMap.set(targetPaneId, makeTabGroup(targetPaneId, nextTargetTabs, insertAt));
        if (targetPaneId === PRIMARY_PANE_ID) {
          navigatePrimaryTo = movingTab;
        }
      }
    } else {
      groupMap.set(sourcePaneId, makeTabGroup(sourcePaneId, sourceRemaining, sourceNextActive));
      groupMap.set(targetPaneId, makeTabGroup(targetPaneId, nextTargetTabs, insertAt));
      if (sourcePaneId === PRIMARY_PANE_ID && sourceTabIndex === sourceGroup.activeTabIndex) {
        navigatePrimaryTo = sourceRemaining[sourceNextActive] ?? null;
      } else if (targetPaneId === PRIMARY_PANE_ID) {
        navigatePrimaryTo = movingTab;
      }
    }

    const backToSingle = countSplitLeaves(nextTree) <= 1;
    const nextState = commitState({
      ...current,
      tree: nextTree,
      lastSplitTree: backToSingle ? null : nextTree,
      paneTabs: [...groupMap.values()],
      activePaneId: backToSingle ? null : nextActivePaneId,
      maximizedPane: null,
    });
    return { state: nextState, navigatePrimaryTo };
  }

  // Edge drop: tear tab out into a new split (or move the whole single-tab pane).
  if (sourceRemaining.length === 0) {
    if (sourcePaneId === targetPaneId) {
      return { state: current, navigatePrimaryTo: null };
    }
    const dockedTree = dockPaneInTree(current.tree, sourcePaneId, targetPaneId, zone);
    if (dockedTree === null) {
      return { state: current, navigatePrimaryTo: null };
    }
    const nextState = commitState({
      ...current,
      tree: dockedTree,
      lastSplitTree: dockedTree,
      activePaneId: sourcePaneId === PRIMARY_PANE_ID ? null : sourcePaneId,
      maximizedPane: null,
    });
    return { state: nextState, navigatePrimaryTo: null };
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const position: "before" | "after" = zone === "left" || zone === "top" ? "before" : "after";
  const splitResult = splitLeafPane(current.tree, targetPaneId, direction, undefined, position);
  if (splitResult === null) {
    return { state: current, navigatePrimaryTo: null };
  }

  groupMap.set(sourcePaneId, makeTabGroup(sourcePaneId, sourceRemaining, sourceNextActive));
  groupMap.set(splitResult.newPaneId, makeTabGroup(splitResult.newPaneId, [movingTab], 0));

  const nextState = commitState({
    ...current,
    tree: splitResult.tree,
    lastSplitTree: splitResult.tree,
    paneTabs: [...groupMap.values()],
    activePaneId: splitResult.newPaneId,
    maximizedPane: null,
  });

  const navigatePrimaryTo =
    sourcePaneId === PRIMARY_PANE_ID && sourceTabIndex === sourceGroup.activeTabIndex
      ? (sourceRemaining[sourceNextActive] ?? null)
      : null;
  return { state: nextState, navigatePrimaryTo };
}

/**
 * Orca/Mirasim-style sidebar click router:
 * - Already open in any pane/tab -> focuses that pane and activates its tab (no duplicates).
 * - Focused pane is a secondary pane -> opens the clicked thread in that focused pane.
 * - Otherwise -> updates primary pane and signals router navigation.
 */
export function openThreadFromSidebar(
  rawTarget: SplitPaneTarget,
  currentPrimaryTarget?: SplitPaneTarget | null,
): SidebarThreadClickOutcome {
  const current = getSplitWorkbenchSnapshot();
  const target = sanitizeTarget(rawTarget);
  if (target === null) {
    return { handledInPane: false, navigateTo: rawTarget, state: current };
  }

  const visibleIds = collectSplitPaneIds(current.tree);
  for (const paneId of visibleIds) {
    const group = getPaneTabGroup(current, paneId);
    const tabIdx = group.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));
    if (tabIdx >= 0) {
      const outcome = activatePaneTab(paneId, tabIdx);
      if (paneId === PRIMARY_PANE_ID) {
        return { handledInPane: false, navigateTo: target, state: outcome.state };
      }
      return { handledInPane: true, paneId, state: outcome.state };
    }
    if (paneId === PRIMARY_PANE_ID && isSameSplitPaneTarget(currentPrimaryTarget, target)) {
      const next = setActiveSplitPane(null);
      return { handledInPane: false, navigateTo: target, state: next };
    }
  }

  if (
    countSplitLeaves(current.tree) > 1 &&
    current.activePaneId !== null &&
    hasSplitPane(current.tree, current.activePaneId)
  ) {
    const outcome = openTabInPane(current.activePaneId, target, { newTab: false });
    return { handledInPane: true, paneId: current.activePaneId, state: outcome.state };
  }

  const outcome = openTabInPane(PRIMARY_PANE_ID, target, { newTab: false });
  return { handledInPane: false, navigateTo: target, state: outcome.state };
}

export function closeSecondaryPane(slotId: string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === "single") {
    return current;
  }
  const nextTree = removeLeafPane(current.tree, slotId);
  if (nextTree === null) {
    return current;
  }

  const remainingSecondaryIds = collectSecondaryPaneIds(nextTree);
  const backToSingle = remainingSecondaryIds.length === 0;
  const groupMap = clonePaneTabsMap(current);
  groupMap.delete(slotId);

  const nextActivePaneId =
    backToSingle || current.activePaneId === slotId
      ? (remainingSecondaryIds[0] ?? null)
      : current.activePaneId;

  return commitState({
    ...current,
    tree: nextTree,
    lastSplitTree: backToSingle ? null : nextTree,
    paneTabs: backToSingle
      ? [...groupMap.values()].filter((group) => group.id === PRIMARY_PANE_ID)
      : [...groupMap.values()],
    activePaneId: backToSingle ? null : nextActivePaneId,
    maximizedPane: current.maximizedPane === slotId ? null : current.maximizedPane,
  });
}

export function clearActivePaneTab(slotId: string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const group = getPaneTabGroup(current, slotId);
  if (group.tabs.length === 0) {
    return current;
  }
  const groupMap = clonePaneTabsMap(current);
  const nextTabs = group.tabs.filter((_, i) => i !== group.activeTabIndex);
  groupMap.set(slotId, makeTabGroup(slotId, nextTabs, group.activeTabIndex));
  return commitState({
    ...current,
    paneTabs: [...groupMap.values()],
  });
}

export function setActiveSplitPane(paneId: string | null): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const normalized = normalizeActivePaneId(paneId, current.tree);
  if (normalized === current.activePaneId) {
    return current;
  }
  return commitState({
    ...current,
    activePaneId: normalized,
  });
}

export function closeSplitWorkbench(): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const primaryGroup = getPaneTabGroup(current, PRIMARY_PANE_ID);
  if (
    current.layout === "single" &&
    current.maximizedPane === null &&
    current.activePaneId === null &&
    primaryGroup.tabs.length <= 1
  ) {
    return current;
  }
  const groupMap = clonePaneTabsMap(current);
  const activePrimary = primaryGroup.tabs[primaryGroup.activeTabIndex];
  if (activePrimary) {
    groupMap.set(PRIMARY_PANE_ID, makeTabGroup(PRIMARY_PANE_ID, [activePrimary], 0));
  }
  return commitState({
    ...current,
    tree: SINGLE_TREE,
    lastSplitTree: current.layout !== "single" ? current.tree : current.lastSplitTree,
    paneTabs: [...groupMap.values()],
    maximizedPane: null,
    activePaneId: null,
  });
}
