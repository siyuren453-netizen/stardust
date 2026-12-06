import { useSyncExternalStore } from "react";
import { hasSplitPane, PRIMARY_PANE_ID, splitLeafPane } from "./splitTree";
import {
  type SplitPaneTarget,
  type SplitPaneTabGroup,
  type SplitWorkbenchState,
  type SplitNavigationOutcome,
  SINGLE_TREE,
  DEFAULT_SPLIT_WORKBENCH_STATE,
  getPaneTabGroup,
  getActivePaneTab,
  getVisibleSecondaryPanes,
  isSameSplitPaneTarget,
  sanitizeTarget,
  mergeTargetTitle,
  makeTabGroup,
  clonePaneTabsMap,
  removeTargetFromOtherGroups,
  normalizeState,
  parseSplitWorkbenchState,
} from "./splitWorkbenchModel";

export const SPLIT_WORKBENCH_STORAGE_KEY = "stardust.custom.splitWorkbench.v1";
export const OPEN_IN_SPLIT_EVENT_NAME = "stardust:open-in-split";

const listeners = new Set<() => void>();
let cachedState: SplitWorkbenchState | null = null;
let cachedStorageRaw: string | null | undefined;
let windowListenersAttached = false;

function readStorageRaw(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(SPLIT_WORKBENCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(SPLIT_WORKBENCH_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

const SPLIT_WORKBENCH_PERSIST_DEBOUNCE_MS = 300;
let pendingStorageWriteTimer: ReturnType<typeof setTimeout> | null = null;
let pendingStorageWritePayload: string | null = null;

function flushPendingSplitWorkbenchWrite(): void {
  if (pendingStorageWriteTimer !== null) {
    clearTimeout(pendingStorageWriteTimer);
    pendingStorageWriteTimer = null;
  }
  if (pendingStorageWritePayload === null) {
    return;
  }
  const payload = pendingStorageWritePayload;
  pendingStorageWritePayload = null;
  if (writeStorageRaw(payload)) {
    cachedStorageRaw = payload;
  }
}

function cancelPendingSplitWorkbenchWrite(): void {
  if (pendingStorageWriteTimer !== null) {
    clearTimeout(pendingStorageWriteTimer);
    pendingStorageWriteTimer = null;
  }
  pendingStorageWritePayload = null;
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function commitState(
  next: SplitWorkbenchState,
  options?: { readonly debounceStorage?: boolean | undefined },
): SplitWorkbenchState {
  const normalized = normalizeState(next);
  const serialized = JSON.stringify(normalized);
  const activeSerialized = pendingStorageWritePayload ?? cachedStorageRaw;
  if (cachedState !== null && serialized === activeSerialized) {
    return cachedState;
  }
  cachedState = normalized;
  if (options?.debounceStorage) {
    ensureWindowListeners();
    pendingStorageWritePayload = serialized;
    if (pendingStorageWriteTimer !== null) {
      clearTimeout(pendingStorageWriteTimer);
    }
    pendingStorageWriteTimer = setTimeout(
      flushPendingSplitWorkbenchWrite,
      SPLIT_WORKBENCH_PERSIST_DEBOUNCE_MS,
    );
  } else {
    cancelPendingSplitWorkbenchWrite();
    if (writeStorageRaw(serialized)) {
      cachedStorageRaw = serialized;
    }
  }
  emitChange();
  return normalized;
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== SPLIT_WORKBENCH_STORAGE_KEY) {
    return;
  }
  cancelPendingSplitWorkbenchWrite();
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  if (nextRaw === cachedStorageRaw && cachedState !== null) {
    return;
  }
  cachedStorageRaw = nextRaw;
  const incoming = parseSplitWorkbenchState(nextRaw);
  // The primary pane follows this window's route, so another window must not replace its tabs.
  const localPrimary = cachedState?.paneTabs.find((group) => group.id === PRIMARY_PANE_ID);
  cachedState = normalizeState({
    ...incoming,
    paneTabs: [
      ...(localPrimary ? [localPrimary] : []),
      ...incoming.paneTabs.filter((group) => group.id !== PRIMARY_PANE_ID),
    ],
  });
  emitChange();
}

function handleOpenInSplitEvent(event: Event): void {
  const detail = (event as CustomEvent<unknown>).detail;
  const target = sanitizeTarget(detail);
  if (target === null) {
    return;
  }
  openInSplitPane(target);
}

function ensureWindowListeners(): void {
  if (windowListenersAttached || typeof window === "undefined") {
    return;
  }
  if (typeof window.addEventListener !== "function") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  window.addEventListener(OPEN_IN_SPLIT_EVENT_NAME, handleOpenInSplitEvent);
  window.addEventListener("beforeunload", flushPendingSplitWorkbenchWrite);
  window.addEventListener("pagehide", flushPendingSplitWorkbenchWrite);
  window.addEventListener("t3:prepare-shutdown", flushPendingSplitWorkbenchWrite);
  windowListenersAttached = true;
}

export function getSplitWorkbenchSnapshot(): SplitWorkbenchState {
  if (cachedState !== null) {
    return cachedState;
  }
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedState = parseSplitWorkbenchState(raw);
  return cachedState;
}

export function reloadSplitWorkbenchFromStorage(): SplitWorkbenchState {
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedState = parseSplitWorkbenchState(raw);
  emitChange();
  return cachedState;
}

export function subscribeSplitWorkbench(listener: () => void): () => void {
  ensureWindowListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSplitWorkbench(): SplitWorkbenchState {
  return useSyncExternalStore(
    subscribeSplitWorkbench,
    getSplitWorkbenchSnapshot,
    () => DEFAULT_SPLIT_WORKBENCH_STATE,
  );
}

export function openTabInPane(
  paneId: string,
  rawTarget: SplitPaneTarget,
  options?: { readonly newTab?: boolean; readonly insertIndex?: number },
): SplitNavigationOutcome {
  const current = getSplitWorkbenchSnapshot();
  const target = sanitizeTarget(rawTarget);
  if (target === null || !hasSplitPane(current.tree, paneId)) {
    return { state: current, navigatePrimaryTo: null };
  }

  const groupMap = clonePaneTabsMap(current);
  const group = groupMap.get(paneId) ?? makeTabGroup(paneId, [], 0);
  const existingIdx = group.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));

  let nextGroup: SplitPaneTabGroup;
  if (existingIdx >= 0) {
    const merged = mergeTargetTitle(group.tabs[existingIdx]!, target);
    const nextTabs = group.tabs.map((tab, i) => (i === existingIdx ? merged : tab));
    nextGroup = makeTabGroup(paneId, nextTabs, existingIdx);
  } else if (options?.newTab === true || group.tabs.length === 0) {
    const nextTabs = [...group.tabs];
    const insertAt =
      options?.insertIndex !== undefined
        ? Math.max(0, Math.min(nextTabs.length, options.insertIndex))
        : nextTabs.length;
    nextTabs.splice(insertAt, 0, target);
    nextGroup = makeTabGroup(paneId, nextTabs, insertAt);
  } else {
    const nextTabs = group.tabs.map((tab, i) => (i === group.activeTabIndex ? target : tab));
    nextGroup = makeTabGroup(paneId, nextTabs, group.activeTabIndex);
  }

  removeTargetFromOtherGroups(groupMap, target, paneId);
  groupMap.set(paneId, nextGroup);

  const nextState = commitState({
    ...current,
    paneTabs: [...groupMap.values()],
    activePaneId: paneId === PRIMARY_PANE_ID ? null : paneId,
    maximizedPane:
      current.maximizedPane !== null && current.maximizedPane !== paneId
        ? null
        : current.maximizedPane,
  });

  return {
    state: nextState,
    navigatePrimaryTo: paneId === PRIMARY_PANE_ID ? target : null,
  };
}

export function openInSplitPane(
  rawTarget: SplitPaneTarget,
  explicitSlotId?: string,
): SplitWorkbenchState {
  const target = sanitizeTarget(rawTarget);
  if (target === null) {
    return getSplitWorkbenchSnapshot();
  }

  const current = getSplitWorkbenchSnapshot();
  if (isSameSplitPaneTarget(getActivePaneTab(current, PRIMARY_PANE_ID), target)) {
    return current;
  }
  if (current.layout === "single") {
    const splitResult = splitLeafPane(SINGLE_TREE, PRIMARY_PANE_ID, "horizontal", "pane-1");
    if (splitResult === null) return current;
    const groupMap = clonePaneTabsMap(current);
    removeTargetFromOtherGroups(groupMap, target, splitResult.newPaneId);
    groupMap.set(splitResult.newPaneId, makeTabGroup(splitResult.newPaneId, [target], 0));
    return commitState({
      ...current,
      tree: splitResult.tree,
      lastSplitTree: splitResult.tree,
      paneTabs: [...groupMap.values()],
      activePaneId: splitResult.newPaneId,
      maximizedPane: null,
    });
  }

  const visibleSlots = getVisibleSecondaryPanes(current);
  const visibleIds = new Set(visibleSlots.map((slot) => slot.id));
  const groupMap = clonePaneTabsMap(current);

  const existingVisibleSlot = visibleSlots.find((slot) => {
    const group = getPaneTabGroup(current, slot.id);
    return group.tabs.some((tab) => isSameSplitPaneTarget(tab, target));
  });

  let destinationId: string | null = null;
  if (explicitSlotId !== undefined && visibleIds.has(explicitSlotId)) {
    destinationId = explicitSlotId;
  }

  if (destinationId === null) {
    if (existingVisibleSlot !== undefined) {
      const group = getPaneTabGroup(current, existingVisibleSlot.id);
      const tabIdx = group.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));
      const nextTabs = group.tabs.map((tab, i) =>
        i === tabIdx ? mergeTargetTitle(tab, target) : tab,
      );
      groupMap.set(existingVisibleSlot.id, makeTabGroup(existingVisibleSlot.id, nextTabs, tabIdx));
      return commitState({
        ...current,
        paneTabs: [...groupMap.values()],
        activePaneId: existingVisibleSlot.id,
        maximizedPane:
          current.maximizedPane !== null && current.maximizedPane !== existingVisibleSlot.id
            ? null
            : current.maximizedPane,
      });
    }

    const firstEmpty = visibleSlots.find((slot) => slot.target === null);
    destinationId = firstEmpty?.id ?? visibleSlots[visibleSlots.length - 1]?.id ?? null;
  }

  if (destinationId === null) {
    return current;
  }

  return openTabInPane(destinationId, target, { newTab: false }).state;
}

export function __resetSplitWorkbenchForTests(): void {
  cancelPendingSplitWorkbenchWrite();
  cachedState = null;
  cachedStorageRaw = undefined;
  listeners.clear();
  if (windowListenersAttached && typeof window !== "undefined") {
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", handleStorageEvent);
      window.removeEventListener(OPEN_IN_SPLIT_EVENT_NAME, handleOpenInSplitEvent);
    }
  }
  windowListenersAttached = false;
}
