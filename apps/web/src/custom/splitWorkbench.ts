import { useSyncExternalStore } from "react";

import {
  collectSecondaryPaneIds,
  collectSplitPaneIds,
  computeSplitLayoutGeometry,
  countSplitLeaves,
  createPresetTree,
  DEFAULT_SPLIT_RATIO,
  detectSplitLayout,
  dockPaneInTree,
  extractAxisPercents,
  findAdjacentPaneInDirection,
  hasSplitPane,
  makeSinglePaneTree,
  MAX_SPLIT_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  promoteSiblingAndRemovePrimary,
  removeLeafPane,
  sanitizeSplitTree,
  splitLeafPane,
  updateSplitBranchRatio,
  type SplitBranchNode,
  type SplitDirection,
  type SplitDropZone,
  type SplitFocusDirection,
  type SplitLeafNode,
  type SplitPresetLayout,
  type SplitTreeNode,
  type SplitWorkbenchLayout,
} from "./splitTree";

export {
  DEFAULT_SPLIT_RATIO,
  MAX_SPLIT_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  type SplitBranchNode,
  type SplitDirection,
  type SplitDropZone,
  type SplitFocusDirection,
  type SplitLeafNode,
  type SplitPresetLayout,
  type SplitTreeNode,
  type SplitWorkbenchLayout,
};

export const SPLIT_WORKBENCH_STORAGE_KEY = "stardust.custom.splitWorkbench.v1";
export const OPEN_IN_SPLIT_EVENT_NAME = "stardust:open-in-split";

export interface SplitPaneTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title?: string | undefined;
  readonly draftId?: string | undefined;
}

export interface SplitPaneSlot {
  readonly id: string;
  readonly target: SplitPaneTarget | null;
}

export interface SplitPaneTabGroup {
  readonly id: string;
  readonly tabs: readonly SplitPaneTarget[];
  readonly activeTabIndex: number;
}

export type SplitMaximizedPane = "primary" | string | null;
export type SplitResizeAxis = "columns" | "rows";
export const MIN_SPLIT_PERCENT = 15;
export const MAX_SPLIT_PERCENT = 85;

export interface SplitWorkbenchState {
  readonly layout: SplitWorkbenchLayout;
  readonly lastSplitLayout: Exclude<SplitWorkbenchLayout, "single"> | null;
  readonly tree: SplitTreeNode;
  readonly lastSplitTree: SplitTreeNode | null;
  readonly splitPercent: Readonly<Record<SplitResizeAxis, number>>;
  readonly secondaryPanes: readonly SplitPaneSlot[];
  readonly paneTabs: readonly SplitPaneTabGroup[];
  readonly activePaneId: string | null;
  readonly maximizedPane: SplitMaximizedPane;
  readonly edgeGlowEnabled: boolean;
  readonly showCrossModelFooter: boolean;
}

export interface SplitNavigationOutcome {
  readonly state: SplitWorkbenchState;
  readonly navigatePrimaryTo: SplitPaneTarget | null;
}

export type SidebarThreadClickOutcome =
  | { readonly handledInPane: true; readonly paneId: string; readonly state: SplitWorkbenchState }
  | {
      readonly handledInPane: false;
      readonly navigateTo: SplitPaneTarget;
      readonly state: SplitWorkbenchState;
    };

const VALID_PRESET_LAYOUTS = new Set<SplitPresetLayout>([
  "single",
  "two-col",
  "two-row",
  "three-col",
  "three-pane",
  "grid-2x2",
]);

const SINGLE_TREE = makeSinglePaneTree();
const EMPTY_TABS: readonly SplitPaneTarget[] = Object.freeze([]);

export const DEFAULT_SPLIT_WORKBENCH_STATE: SplitWorkbenchState = Object.freeze({
  layout: "single",
  lastSplitLayout: null,
  tree: SINGLE_TREE,
  lastSplitTree: null,
  splitPercent: Object.freeze({ columns: 50, rows: 50 }),
  secondaryPanes: Object.freeze([]),
  paneTabs: Object.freeze([]),
  activePaneId: null,
  maximizedPane: null,
  edgeGlowEnabled: true,
  showCrossModelFooter: true,
});

export function getSecondarySlotCount(layout: SplitWorkbenchLayout): number {
  switch (layout) {
    case "single":
      return 0;
    case "two-col":
    case "two-row":
      return 1;
    case "three-col":
    case "three-pane":
      return 2;
    case "grid-2x2":
      return 3;
    case "custom":
      return 0;
  }
}

export function getTotalPaneCount(layout: SplitWorkbenchLayout): number {
  return 1 + getSecondarySlotCount(layout);
}

export function getSplitPaneCount(state: SplitWorkbenchState): number {
  return countSplitLeaves(state.tree);
}

export function getPaneTabGroup(state: SplitWorkbenchState, paneId: string): SplitPaneTabGroup {
  const existing = state.paneTabs.find((group) => group.id === paneId);
  if (existing) return existing;
  if (paneId !== PRIMARY_PANE_ID) {
    const slot = state.secondaryPanes.find((entry) => entry.id === paneId);
    if (slot?.target) {
      return Object.freeze({
        id: paneId,
        tabs: Object.freeze([slot.target]),
        activeTabIndex: 0,
      });
    }
  }
  return Object.freeze({ id: paneId, tabs: EMPTY_TABS, activeTabIndex: 0 });
}

export function getActivePaneTab(
  state: SplitWorkbenchState,
  paneId: string,
): SplitPaneTarget | null {
  const group = getPaneTabGroup(state, paneId);
  if (group.tabs.length === 0) return null;
  return group.tabs[group.activeTabIndex] ?? group.tabs[0] ?? null;
}

/** True whenever multi-pane split is active OR the primary pane has 2+ open tabs. */
export function isSplitWorkbenchChromeVisible(state: SplitWorkbenchState): boolean {
  if (countSplitLeaves(state.tree) > 1) return true;
  const primaryGroup = getPaneTabGroup(state, PRIMARY_PANE_ID);
  return primaryGroup.tabs.length > 1;
}

export function getAllOpenSplitTargets(state: SplitWorkbenchState): readonly SplitPaneTarget[] {
  const visibleIds = new Set(collectSplitPaneIds(state.tree));
  const result: SplitPaneTarget[] = [];
  for (const group of state.paneTabs) {
    if (!visibleIds.has(group.id)) continue;
    for (const tab of group.tabs) {
      result.push(tab);
    }
  }
  return result;
}

export function getVisibleSecondaryPanes(state: SplitWorkbenchState): readonly SplitPaneSlot[] {
  const visibleIds = collectSecondaryPaneIds(state.tree);
  if (visibleIds.length === 0) return [];
  const slotById = new Map(state.secondaryPanes.map((slot) => [slot.id, slot] as const));
  return visibleIds.map((id) => slotById.get(id) ?? Object.freeze({ id, target: null }));
}

export function isSameSplitPaneTarget(
  left: SplitPaneTarget | null | undefined,
  right: SplitPaneTarget | null | undefined,
): boolean {
  if (!left || !right) return false;
  return left.environmentId === right.environmentId && left.threadId === right.threadId;
}

function sanitizeTarget(raw: unknown): SplitPaneTarget | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const environmentId = typeof record.environmentId === "string" ? record.environmentId.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  if (environmentId.length === 0 || threadId.length === 0) {
    return null;
  }
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const draftId = typeof record.draftId === "string" ? record.draftId.trim() : "";
  return Object.freeze({
    environmentId,
    threadId,
    ...(title.length > 0 ? { title } : {}),
    ...(draftId.length > 0 ? { draftId } : {}),
  });
}

function mergeTargetTitle(existing: SplitPaneTarget, incoming: SplitPaneTarget): SplitPaneTarget {
  const title = incoming.title && incoming.title.length > 0 ? incoming.title : existing.title;
  const draftId = incoming.draftId && incoming.draftId.length > 0 ? incoming.draftId : undefined;
  return Object.freeze({
    environmentId: incoming.environmentId,
    threadId: incoming.threadId,
    ...(title ? { title } : {}),
    ...(draftId ? { draftId } : {}),
  });
}

function normalizePresetLayout(raw: unknown): SplitPresetLayout {
  if (typeof raw === "string" && VALID_PRESET_LAYOUTS.has(raw as SplitPresetLayout)) {
    return raw as SplitPresetLayout;
  }
  return "single";
}

function normalizeSplitPercent(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.round(Math.max(MIN_SPLIT_PERCENT, Math.min(MAX_SPLIT_PERCENT, raw)))
    : 50;
}

function targetIdentityKey(target: SplitPaneTarget): string {
  return `${target.environmentId}\u0000${target.threadId}`;
}

function clampTabIndex(index: unknown, length: number): number {
  if (length <= 0) return 0;
  if (typeof index !== "number" || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(length - 1, Math.trunc(index)));
}

function makeTabGroup(
  id: string,
  tabs: readonly SplitPaneTarget[],
  activeTabIndex: number,
): SplitPaneTabGroup {
  const frozenTabs = Object.freeze([...tabs]);
  return Object.freeze({
    id,
    tabs: frozenTabs,
    activeTabIndex: clampTabIndex(activeTabIndex, frozenTabs.length),
  });
}

function parseRawSlotMap(raw: unknown): ReadonlyMap<string, SplitPaneTarget | null> {
  const result = new Map<string, SplitPaneTarget | null>();
  if (!Array.isArray(raw)) return result;

  const seenTargets = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    let id = `pane-${index + 1}`;
    let candidateTarget: SplitPaneTarget | null = null;
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const record = entry as Record<string, unknown>;
      if (typeof record.id === "string" && /^pane-[1-9]\d*$/.test(record.id.trim())) {
        id = record.id.trim();
      }
      candidateTarget = "target" in record ? sanitizeTarget(record.target) : sanitizeTarget(record);
    }
    if (candidateTarget !== null) {
      const key = targetIdentityKey(candidateTarget);
      if (seenTargets.has(key)) {
        candidateTarget = null;
      } else {
        seenTargets.add(key);
      }
    }
    if (!result.has(id)) {
      result.set(id, candidateTarget);
    }
  }
  return result;
}

function parseRawPaneTabsMap(
  raw: unknown,
  fallbackSlots: ReadonlyMap<string, SplitPaneTarget | null>,
): Map<string, SplitPaneTabGroup> {
  const result = new Map<string, SplitPaneTabGroup>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const rawId = typeof record.id === "string" ? record.id.trim() : "";
      if (rawId !== PRIMARY_PANE_ID && !/^pane-[1-9]\d*$/.test(rawId)) continue;
      if (result.has(rawId)) continue;
      const parsedTabs: SplitPaneTarget[] = [];
      const seenInGroup = new Set<string>();
      if (Array.isArray(record.tabs)) {
        for (const candidate of record.tabs) {
          const target = sanitizeTarget(candidate);
          if (!target) continue;
          const key = targetIdentityKey(target);
          if (seenInGroup.has(key)) continue;
          seenInGroup.add(key);
          parsedTabs.push(target);
        }
      }
      result.set(
        rawId,
        makeTabGroup(rawId, parsedTabs, clampTabIndex(record.activeTabIndex, parsedTabs.length)),
      );
    }
  }

  for (const [id, target] of fallbackSlots.entries()) {
    if (!result.has(id)) {
      result.set(id, makeTabGroup(id, target ? [target] : [], 0));
    }
  }
  return result;
}

function clonePaneTabsMap(state: SplitWorkbenchState): Map<string, SplitPaneTabGroup> {
  const map = new Map<string, SplitPaneTabGroup>();
  for (const group of state.paneTabs) {
    map.set(group.id, group);
  }
  for (const slot of state.secondaryPanes) {
    if (!map.has(slot.id)) {
      map.set(slot.id, makeTabGroup(slot.id, slot.target ? [slot.target] : [], 0));
    }
  }
  return map;
}

function removeTargetFromOtherGroups(
  map: Map<string, SplitPaneTabGroup>,
  target: SplitPaneTarget,
  keepPaneId: string | null,
): void {
  for (const [paneId, group] of map.entries()) {
    if (paneId === keepPaneId) continue;
    const idx = group.tabs.findIndex((tab) => isSameSplitPaneTarget(tab, target));
    if (idx < 0) continue;
    const nextTabs = group.tabs.filter((_, i) => i !== idx);
    const nextActive =
      nextTabs.length === 0
        ? 0
        : idx < group.activeTabIndex
          ? group.activeTabIndex - 1
          : Math.min(group.activeTabIndex, nextTabs.length - 1);
    map.set(paneId, makeTabGroup(paneId, nextTabs, nextActive));
  }
}

function normalizeGroupsAndSlots(
  tree: SplitTreeNode,
  lastSplitTree: SplitTreeNode | null,
  rawGroups: readonly SplitPaneTabGroup[] | ReadonlyMap<string, SplitPaneTabGroup>,
  fallbackSlots?: readonly SplitPaneSlot[],
): {
  readonly paneTabs: readonly SplitPaneTabGroup[];
  readonly secondaryPanes: readonly SplitPaneSlot[];
} {
  const groupMap = new Map<string, SplitPaneTabGroup>();
  if (Array.isArray(rawGroups)) {
    for (const group of rawGroups) {
      groupMap.set(group.id, group);
    }
  } else {
    for (const [id, group] of (rawGroups as ReadonlyMap<string, SplitPaneTabGroup>).entries()) {
      groupMap.set(id, group);
    }
  }
  if (fallbackSlots) {
    for (const slot of fallbackSlots) {
      if (!groupMap.has(slot.id)) {
        groupMap.set(slot.id, makeTabGroup(slot.id, slot.target ? [slot.target] : [], 0));
      }
    }
  }

  const orderedPaneIds: string[] = [];
  const seenIds = new Set<string>();
  const appendIds = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (!seenIds.has(id)) {
        seenIds.add(id);
        orderedPaneIds.push(id);
      }
    }
  };
  appendIds(collectSplitPaneIds(tree));
  if (lastSplitTree !== null) {
    appendIds(collectSplitPaneIds(lastSplitTree));
  }

  const seenTargets = new Set<string>();
  const normalizedGroups: SplitPaneTabGroup[] = [];
  const normalizedSecondarySlots: SplitPaneSlot[] = [];

  for (const id of orderedPaneIds) {
    const rawGroup = groupMap.get(id);
    const rawTabs = rawGroup?.tabs ?? EMPTY_TABS;
    const rawActive = rawGroup?.activeTabIndex ?? 0;

    const dedupedTabs: SplitPaneTarget[] = [];
    let nextActive = 0;
    for (let i = 0; i < rawTabs.length; i += 1) {
      const tab = rawTabs[i]!;
      const key = targetIdentityKey(tab);
      if (seenTargets.has(key)) continue;
      seenTargets.add(key);
      if (i === rawActive) {
        nextActive = dedupedTabs.length;
      }
      dedupedTabs.push(tab);
    }
    if (dedupedTabs.length > 0 && nextActive >= dedupedTabs.length) {
      nextActive = Math.min(rawActive, dedupedTabs.length - 1);
    }

    const group = makeTabGroup(id, dedupedTabs, nextActive);
    const keepGroup = id !== PRIMARY_PANE_ID || group.tabs.length > 0 || orderedPaneIds.length > 1;
    if (
      keepGroup &&
      !(orderedPaneIds.length === 1 && id === PRIMARY_PANE_ID && group.tabs.length === 0)
    ) {
      normalizedGroups.push(group);
    }
    if (id !== PRIMARY_PANE_ID) {
      const activeTarget = group.tabs[group.activeTabIndex] ?? null;
      normalizedSecondarySlots.push(Object.freeze({ id, target: activeTarget }));
    }
  }

  return {
    paneTabs: Object.freeze(normalizedGroups),
    secondaryPanes: Object.freeze(normalizedSecondarySlots),
  };
}

function normalizeMaximizedPane(raw: unknown, tree: SplitTreeNode): SplitMaximizedPane {
  if (countSplitLeaves(tree) <= 1) return null;
  if (raw === PRIMARY_PANE_ID) return PRIMARY_PANE_ID;
  if (typeof raw !== "string") return null;
  return hasSplitPane(tree, raw) ? raw : null;
}

function normalizeActivePaneId(raw: unknown, tree: SplitTreeNode): string | null {
  if (countSplitLeaves(tree) <= 1 || typeof raw !== "string" || raw === PRIMARY_PANE_ID) {
    return null;
  }
  return hasSplitPane(tree, raw) ? raw : null;
}

function normalizeState(candidate: SplitWorkbenchState): SplitWorkbenchState {
  const tree = candidate.tree;
  const layout = detectSplitLayout(tree);
  const lastSplitTree =
    layout !== "single"
      ? tree
      : candidate.lastSplitTree !== null && countSplitLeaves(candidate.lastSplitTree) > 1
        ? candidate.lastSplitTree
        : null;
  const lastSplitLayout =
    lastSplitTree !== null
      ? (detectSplitLayout(lastSplitTree) as Exclude<SplitWorkbenchLayout, "single">)
      : null;
  const splitPercent = extractAxisPercents(tree, candidate.splitPercent);
  const { paneTabs, secondaryPanes } = normalizeGroupsAndSlots(
    tree,
    lastSplitTree,
    candidate.paneTabs,
    candidate.secondaryPanes,
  );

  return Object.freeze({
    layout,
    lastSplitLayout,
    tree,
    lastSplitTree,
    splitPercent,
    secondaryPanes,
    paneTabs,
    activePaneId: normalizeActivePaneId(candidate.activePaneId, tree),
    maximizedPane: normalizeMaximizedPane(candidate.maximizedPane, tree),
    edgeGlowEnabled: candidate.edgeGlowEnabled,
    showCrossModelFooter: candidate.showCrossModelFooter,
  });
}

function parseSplitWorkbenchState(raw: string | null): SplitWorkbenchState {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_SPLIT_WORKBENCH_STATE;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_SPLIT_WORKBENCH_STATE;
    }
    const record = parsed as Record<string, unknown>;
    const rawSplitPercent =
      typeof record.splitPercent === "object" && record.splitPercent !== null
        ? (record.splitPercent as Record<string, unknown>)
        : {};
    const fallbackPercent = Object.freeze({
      columns: normalizeSplitPercent(rawSplitPercent.columns),
      rows: normalizeSplitPercent(rawSplitPercent.rows),
    });

    const parsedTree = sanitizeSplitTree(record.tree);
    let tree: SplitTreeNode;
    let lastSplitTree: SplitTreeNode | null;

    if (parsedTree !== null) {
      tree = parsedTree;
      const parsedLastTree = sanitizeSplitTree(record.lastSplitTree);
      if (countSplitLeaves(tree) > 1) {
        lastSplitTree = tree;
      } else if (parsedLastTree !== null && countSplitLeaves(parsedLastTree) > 1) {
        lastSplitTree = parsedLastTree;
      } else {
        const fallbackLastLayout = normalizePresetLayout(record.lastSplitLayout);
        lastSplitTree =
          fallbackLastLayout !== "single"
            ? createPresetTree(fallbackLastLayout, {
                colRatio: fallbackPercent.columns / 100,
                rowRatio: fallbackPercent.rows / 100,
              })
            : null;
      }
    } else {
      const legacyLayout = normalizePresetLayout(record.layout);
      const legacyLastLayout = normalizePresetLayout(record.lastSplitLayout);
      tree = createPresetTree(legacyLayout, {
        colRatio: fallbackPercent.columns / 100,
        rowRatio: fallbackPercent.rows / 100,
      });
      lastSplitTree =
        legacyLayout !== "single"
          ? tree
          : legacyLastLayout !== "single"
            ? createPresetTree(legacyLastLayout, {
                colRatio: fallbackPercent.columns / 100,
                rowRatio: fallbackPercent.rows / 100,
              })
            : null;
    }

    const slotMap = parseRawSlotMap(record.secondaryPanes);
    const groupMap = parseRawPaneTabsMap(record.paneTabs, slotMap);
    const { paneTabs, secondaryPanes } = normalizeGroupsAndSlots(tree, lastSplitTree, groupMap);

    const edgeGlowEnabled =
      typeof record.edgeGlowEnabled === "boolean"
        ? record.edgeGlowEnabled
        : DEFAULT_SPLIT_WORKBENCH_STATE.edgeGlowEnabled;
    const showCrossModelFooter =
      typeof record.showCrossModelFooter === "boolean"
        ? record.showCrossModelFooter
        : DEFAULT_SPLIT_WORKBENCH_STATE.showCrossModelFooter;

    return normalizeState({
      layout: detectSplitLayout(tree),
      lastSplitLayout: null,
      tree,
      lastSplitTree,
      splitPercent: fallbackPercent,
      secondaryPanes,
      paneTabs,
      activePaneId: typeof record.activePaneId === "string" ? record.activePaneId : null,
      maximizedPane: typeof record.maximizedPane === "string" ? record.maximizedPane : null,
      edgeGlowEnabled,
      showCrossModelFooter,
    });
  } catch {
    return DEFAULT_SPLIT_WORKBENCH_STATE;
  }
}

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

function commitState(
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
