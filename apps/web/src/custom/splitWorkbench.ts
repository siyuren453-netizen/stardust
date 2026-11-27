import { useSyncExternalStore } from "react";

export const SPLIT_WORKBENCH_STORAGE_KEY = "stardust.custom.splitWorkbench.v1";
export const OPEN_IN_SPLIT_EVENT_NAME = "stardust:open-in-split";

export type SplitWorkbenchLayout = "single" | "two-col" | "two-row" | "three-pane" | "grid-2x2";

export interface SplitPaneTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title?: string | undefined;
}

export interface SplitPaneSlot {
  readonly id: string;
  readonly target: SplitPaneTarget | null;
}

export type SplitMaximizedPane = "primary" | string | null;
export type SplitResizeAxis = "columns" | "rows";
export const MIN_SPLIT_PERCENT = 30;
export const MAX_SPLIT_PERCENT = 70;

interface SplitWorkbenchState {
  readonly layout: SplitWorkbenchLayout;
  readonly lastSplitLayout: Exclude<SplitWorkbenchLayout, "single"> | null;
  readonly splitPercent: Readonly<Record<SplitResizeAxis, number>>;
  readonly secondaryPanes: readonly SplitPaneSlot[];
  readonly activePaneId: string | null;
  readonly maximizedPane: SplitMaximizedPane;
  readonly edgeGlowEnabled: boolean;
  readonly showCrossModelFooter: boolean;
}

const SECONDARY_SLOT_IDS = ["pane-1", "pane-2", "pane-3"] as const;

const VALID_LAYOUTS = new Set<SplitWorkbenchLayout>([
  "single",
  "two-col",
  "two-row",
  "three-pane",
  "grid-2x2",
]);

function makeEmptySlots(): readonly SplitPaneSlot[] {
  return Object.freeze(
    SECONDARY_SLOT_IDS.map((id) =>
      Object.freeze({
        id,
        target: null,
      }),
    ),
  );
}

export const DEFAULT_SPLIT_WORKBENCH_STATE: SplitWorkbenchState = Object.freeze({
  layout: "single",
  lastSplitLayout: null,
  splitPercent: Object.freeze({ columns: 50, rows: 50 }),
  secondaryPanes: makeEmptySlots(),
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
    case "three-pane":
      return 2;
    case "grid-2x2":
      return 3;
  }
}

export function getTotalPaneCount(layout: SplitWorkbenchLayout): number {
  return 1 + getSecondarySlotCount(layout);
}

export function getVisibleSecondaryPanes(state: SplitWorkbenchState): readonly SplitPaneSlot[] {
  const count = getSecondarySlotCount(state.layout);
  return count === 0 ? [] : state.secondaryPanes.slice(0, count);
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
  return title.length > 0
    ? Object.freeze({ environmentId, threadId, title })
    : Object.freeze({ environmentId, threadId });
}

function normalizeLayout(raw: unknown): SplitWorkbenchLayout {
  if (typeof raw === "string" && VALID_LAYOUTS.has(raw as SplitWorkbenchLayout)) {
    return raw as SplitWorkbenchLayout;
  }
  return DEFAULT_SPLIT_WORKBENCH_STATE.layout;
}

function normalizeSplitPercent(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.round(Math.max(MIN_SPLIT_PERCENT, Math.min(MAX_SPLIT_PERCENT, raw)))
    : 50;
}

function normalizeSlots(raw: unknown): readonly SplitPaneSlot[] {
  const entries = Array.isArray(raw) ? raw : [];
  const seenKeys = new Set<string>();
  const targetByIndex = new Map<number, SplitPaneTarget | null>();

  for (let index = 0; index < SECONDARY_SLOT_IDS.length; index += 1) {
    const slotId = SECONDARY_SLOT_IDS[index]!;
    const matching =
      entries.find(
        (candidate) =>
          typeof candidate === "object" &&
          candidate !== null &&
          (candidate as Record<string, unknown>).id === slotId,
      ) ?? entries[index];

    const candidateTarget =
      typeof matching === "object" && matching !== null && "target" in matching
        ? sanitizeTarget((matching as Record<string, unknown>).target)
        : sanitizeTarget(matching);

    if (candidateTarget !== null) {
      const key = `${candidateTarget.environmentId}\u0000${candidateTarget.threadId}`;
      if (seenKeys.has(key)) {
        targetByIndex.set(index, null);
      } else {
        seenKeys.add(key);
        targetByIndex.set(index, candidateTarget);
      }
    } else {
      targetByIndex.set(index, null);
    }
  }

  return Object.freeze(
    SECONDARY_SLOT_IDS.map((id, index) =>
      Object.freeze({
        id,
        target: targetByIndex.get(index) ?? null,
      }),
    ),
  );
}

function normalizeMaximizedPane(raw: unknown, layout: SplitWorkbenchLayout): SplitMaximizedPane {
  if (layout === "single") return null;
  if (raw === "primary") return "primary";
  if (typeof raw !== "string") return null;
  const visibleIds = SECONDARY_SLOT_IDS.slice(0, getSecondarySlotCount(layout));
  return visibleIds.includes(raw as (typeof SECONDARY_SLOT_IDS)[number]) ? raw : null;
}

function normalizeActivePaneId(raw: unknown, layout: SplitWorkbenchLayout): string | null {
  if (layout === "single" || typeof raw !== "string") return null;
  const visibleIds = SECONDARY_SLOT_IDS.slice(0, getSecondarySlotCount(layout));
  return visibleIds.includes(raw as (typeof SECONDARY_SLOT_IDS)[number]) ? raw : null;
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
    const layout = normalizeLayout(record.layout);
    const lastSplitLayout = normalizeLayout(record.lastSplitLayout);
    const splitPercent =
      typeof record.splitPercent === "object" && record.splitPercent !== null
        ? (record.splitPercent as Record<string, unknown>)
        : {};
    const secondaryPanes = normalizeSlots(record.secondaryPanes);
    const maximizedPane = normalizeMaximizedPane(record.maximizedPane, layout);
    const activePaneId = normalizeActivePaneId(record.activePaneId, layout);
    const edgeGlowEnabled =
      typeof record.edgeGlowEnabled === "boolean"
        ? record.edgeGlowEnabled
        : DEFAULT_SPLIT_WORKBENCH_STATE.edgeGlowEnabled;
    const showCrossModelFooter =
      typeof record.showCrossModelFooter === "boolean"
        ? record.showCrossModelFooter
        : DEFAULT_SPLIT_WORKBENCH_STATE.showCrossModelFooter;

    return Object.freeze({
      layout,
      lastSplitLayout:
        layout !== "single" ? layout : lastSplitLayout !== "single" ? lastSplitLayout : null,
      splitPercent: Object.freeze({
        columns: normalizeSplitPercent(splitPercent.columns),
        rows: normalizeSplitPercent(splitPercent.rows),
      }),
      secondaryPanes,
      activePaneId,
      maximizedPane,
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

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function commitState(next: SplitWorkbenchState): SplitWorkbenchState {
  const normalized: SplitWorkbenchState = Object.freeze({
    ...next,
    lastSplitLayout: next.layout === "single" ? next.lastSplitLayout : next.layout,
    activePaneId: normalizeActivePaneId(next.activePaneId, next.layout),
    maximizedPane: normalizeMaximizedPane(next.maximizedPane, next.layout),
  });
  const serialized = JSON.stringify(normalized);
  if (cachedState !== null && serialized === JSON.stringify(cachedState)) {
    return cachedState;
  }
  cachedState = normalized;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitChange();
  return normalized;
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== SPLIT_WORKBENCH_STORAGE_KEY) {
    return;
  }
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  if (nextRaw === cachedStorageRaw && cachedState !== null) {
    return;
  }
  cachedStorageRaw = nextRaw;
  cachedState = parseSplitWorkbenchState(nextRaw);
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

export function setSplitLayout(layout: SplitWorkbenchLayout): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === layout) {
    return current;
  }
  return commitState({
    ...current,
    layout,
    maximizedPane: null,
  });
}

export function reopenSplitWorkbench(): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  return current.layout === "single" && current.lastSplitLayout !== null
    ? setSplitLayout(current.lastSplitLayout)
    : current;
}

export function setSplitPercent(axis: SplitResizeAxis, percent: number): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const nextPercent = normalizeSplitPercent(percent);
  if (current.splitPercent[axis] === nextPercent) return current;
  return commitState({
    ...current,
    splitPercent: Object.freeze({ ...current.splitPercent, [axis]: nextPercent }),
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
  const nextLayout: SplitWorkbenchLayout = current.layout === "single" ? "two-col" : current.layout;
  const visibleCount = getSecondarySlotCount(nextLayout);
  const nextSlots = current.secondaryPanes.map((slot) => ({ ...slot }));

  const existingIndex = nextSlots.findIndex((slot) => isSameSplitPaneTarget(slot.target, target));

  let destinationIndex = -1;
  if (explicitSlotId !== undefined) {
    const requestedIndex = nextSlots.findIndex((slot) => slot.id === explicitSlotId);
    if (requestedIndex >= 0 && requestedIndex < visibleCount) {
      destinationIndex = requestedIndex;
    }
  }

  if (destinationIndex === -1) {
    if (existingIndex >= 0 && existingIndex < visibleCount) {
      // Already visible: focus and refresh title if provided.
      const existingSlot = nextSlots[existingIndex]!;
      nextSlots[existingIndex] = {
        id: existingSlot.id,
        target: target.title ? target : (existingSlot.target ?? target),
      };
      return commitState({
        ...current,
        layout: nextLayout,
        secondaryPanes: Object.freeze(nextSlots.map((slot) => Object.freeze(slot))),
        activePaneId: existingSlot.id,
        maximizedPane:
          current.maximizedPane !== null && current.maximizedPane !== existingSlot.id
            ? null
            : current.maximizedPane,
      });
    }

    const firstEmptyIndex = nextSlots.findIndex(
      (slot, index) => index < visibleCount && slot.target === null,
    );
    destinationIndex = firstEmptyIndex >= 0 ? firstEmptyIndex : visibleCount - 1;
  }

  // Deduplicate if the same thread was kept in another slot.
  if (existingIndex >= 0 && existingIndex !== destinationIndex) {
    nextSlots[existingIndex] = {
      id: nextSlots[existingIndex]!.id,
      target: null,
    };
  }

  const destinationSlot = nextSlots[destinationIndex]!;
  nextSlots[destinationIndex] = {
    id: destinationSlot.id,
    target,
  };

  return commitState({
    ...current,
    layout: nextLayout,
    secondaryPanes: Object.freeze(nextSlots.map((slot) => Object.freeze(slot))),
    activePaneId: destinationSlot.id,
    maximizedPane:
      current.maximizedPane !== null && current.maximizedPane !== destinationSlot.id
        ? null
        : current.maximizedPane,
  });
}

function stepDownLayout(layout: SplitWorkbenchLayout): SplitWorkbenchLayout {
  switch (layout) {
    case "grid-2x2":
      return "three-pane";
    case "three-pane":
      return "two-col";
    case "two-col":
    case "two-row":
    case "single":
      return "single";
  }
}

export function closeSecondaryPane(slotId: string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const visibleCount = getSecondarySlotCount(current.layout);
  if (visibleCount === 0) {
    return current;
  }
  const slotIndex = current.secondaryPanes.findIndex((slot) => slot.id === slotId);
  if (slotIndex < 0 || slotIndex >= visibleCount) {
    return current;
  }

  const nextLayout = stepDownLayout(current.layout);
  const remainingTargets = current.secondaryPanes
    .filter((_, index) => index !== slotIndex)
    .map((slot) => slot.target);
  remainingTargets.push(null);

  const nextSlots = Object.freeze(
    SECONDARY_SLOT_IDS.map((id, index) =>
      Object.freeze({
        id,
        target: remainingTargets[index] ?? null,
      }),
    ),
  );

  const remapPane = (id: string | null): string | null => {
    if (id === null) return null;
    const index = current.secondaryPanes.findIndex((slot) => slot.id === id);
    if (index === slotIndex) return null;
    return index > slotIndex ? (SECONDARY_SLOT_IDS[index - 1] ?? null) : id;
  };

  return commitState({
    ...current,
    layout: nextLayout,
    lastSplitLayout: nextLayout === "single" ? null : nextLayout,
    secondaryPanes: nextSlots,
    activePaneId: remapPane(current.activePaneId),
    maximizedPane: remapPane(current.maximizedPane),
  });
}

export function clearSecondaryPane(slotId: string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const slotIndex = current.secondaryPanes.findIndex((slot) => slot.id === slotId);
  if (slotIndex < 0 || current.secondaryPanes[slotIndex]?.target === null) {
    return current;
  }
  const nextSlots = Object.freeze(
    current.secondaryPanes.map((slot, index) =>
      index === slotIndex ? Object.freeze({ id: slot.id, target: null }) : slot,
    ),
  );
  return commitState({
    ...current,
    secondaryPanes: nextSlots,
  });
}

export function promoteSecondaryPaneToPrimary(
  slotId: string,
  currentPrimary: SplitPaneTarget | null,
  options?: { readonly swap?: boolean },
): SplitPaneTarget | null {
  const current = getSplitWorkbenchSnapshot();
  const slotIndex = current.secondaryPanes.findIndex((slot) => slot.id === slotId);
  if (slotIndex < 0) {
    return null;
  }
  const promoted = current.secondaryPanes[slotIndex]?.target ?? null;
  if (promoted === null) {
    return null;
  }

  const normalizedPrimary = sanitizeTarget(currentPrimary);
  const shouldSwap =
    options?.swap === true &&
    normalizedPrimary !== null &&
    !isSameSplitPaneTarget(normalizedPrimary, promoted);

  const nextSlots = Object.freeze(
    current.secondaryPanes.map((slot, index) => {
      if (index === slotIndex) {
        return Object.freeze({
          id: slot.id,
          target: shouldSwap ? normalizedPrimary : null,
        });
      }
      if (shouldSwap && isSameSplitPaneTarget(slot.target, normalizedPrimary)) {
        return Object.freeze({
          id: slot.id,
          target: null,
        });
      }
      return slot;
    }),
  );

  commitState({
    ...current,
    secondaryPanes: nextSlots,
    maximizedPane: current.maximizedPane === slotId ? null : current.maximizedPane,
  });

  return promoted;
}

export function swapSecondaryPanes(slotIdA: string, slotIdB: string): SplitWorkbenchState {
  if (slotIdA === slotIdB) {
    return getSplitWorkbenchSnapshot();
  }
  const current = getSplitWorkbenchSnapshot();
  const indexA = current.secondaryPanes.findIndex((slot) => slot.id === slotIdA);
  const indexB = current.secondaryPanes.findIndex((slot) => slot.id === slotIdB);
  if (indexA < 0 || indexB < 0) {
    return current;
  }
  const slotA = current.secondaryPanes[indexA]!;
  const slotB = current.secondaryPanes[indexB]!;
  if (isSameSplitPaneTarget(slotA.target, slotB.target)) {
    return current;
  }

  const nextSlots = Object.freeze(
    current.secondaryPanes.map((slot, index) => {
      if (index === indexA) return Object.freeze({ id: slot.id, target: slotB.target });
      if (index === indexB) return Object.freeze({ id: slot.id, target: slotA.target });
      return slot;
    }),
  );

  return commitState({
    ...current,
    secondaryPanes: nextSlots,
    activePaneId: slotIdB,
  });
}

export function toggleMaximizePane(paneId: "primary" | string): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  if (current.layout === "single") {
    return current;
  }
  const nextMaximized =
    current.maximizedPane === paneId ? null : normalizeMaximizedPane(paneId, current.layout);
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
  if (
    current.layout === "single" &&
    current.maximizedPane === null &&
    current.activePaneId === null
  ) {
    return current;
  }
  return commitState({
    ...current,
    layout: "single",
    maximizedPane: null,
    activePaneId: null,
  });
}

export function setActiveSplitPane(paneId: string | null): SplitWorkbenchState {
  const current = getSplitWorkbenchSnapshot();
  const normalized = normalizeActivePaneId(paneId, current.layout);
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
