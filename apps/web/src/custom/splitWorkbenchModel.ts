import {
  collectSecondaryPaneIds,
  collectSplitPaneIds,
  countSplitLeaves,
  createPresetTree,
  detectSplitLayout,
  extractAxisPercents,
  hasSplitPane,
  makeSinglePaneTree,
  PRIMARY_PANE_ID,
  sanitizeSplitTree,
  type SplitPresetLayout,
  type SplitTreeNode,
  type SplitWorkbenchLayout,
} from "./splitTree";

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

export const SINGLE_TREE = makeSinglePaneTree();
export const EMPTY_TABS: readonly SplitPaneTarget[] = Object.freeze([]);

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

export function sanitizeTarget(raw: unknown): SplitPaneTarget | null {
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

export function mergeTargetTitle(
  existing: SplitPaneTarget,
  incoming: SplitPaneTarget,
): SplitPaneTarget {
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

export function clampTabIndex(index: unknown, length: number): number {
  if (length <= 0) return 0;
  if (typeof index !== "number" || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(length - 1, Math.trunc(index)));
}

export function makeTabGroup(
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

export function clonePaneTabsMap(state: SplitWorkbenchState): Map<string, SplitPaneTabGroup> {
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

export function removeTargetFromOtherGroups(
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

export function normalizeMaximizedPane(raw: unknown, tree: SplitTreeNode): SplitMaximizedPane {
  if (countSplitLeaves(tree) <= 1) return null;
  if (raw === PRIMARY_PANE_ID) return PRIMARY_PANE_ID;
  if (typeof raw !== "string") return null;
  return hasSplitPane(tree, raw) ? raw : null;
}

export function normalizeActivePaneId(raw: unknown, tree: SplitTreeNode): string | null {
  if (countSplitLeaves(tree) <= 1 || typeof raw !== "string" || raw === PRIMARY_PANE_ID) {
    return null;
  }
  return hasSplitPane(tree, raw) ? raw : null;
}

export function normalizeState(candidate: SplitWorkbenchState): SplitWorkbenchState {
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

export function parseSplitWorkbenchState(raw: string | null): SplitWorkbenchState {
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
