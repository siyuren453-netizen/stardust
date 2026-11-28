import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { splitWorkbenchText } from "./i18n/splitWorkbenchText";
import { resolveSemanticEdgeGlowTone, type SemanticEdgeGlowThreadInput } from "./SemanticEdgeGlow";
import { findSplitBranch } from "./splitTree";
import {
  __resetSplitWorkbenchForTests,
  activatePaneTab,
  clearActivePaneTab,
  closeAnyPane,
  closeOtherPaneTabs,
  closePaneTab,
  closeSecondaryPane,
  closeSplitWorkbench,
  closeTabsToRight,
  DEFAULT_SPLIT_RATIO,
  DEFAULT_SPLIT_WORKBENCH_STATE,
  dockSplitPane,
  dockThreadIntoSplitPane,
  focusAdjacentSplitPane,
  getActivePaneTab,
  getAllOpenSplitTargets,
  getPaneTabGroup,
  getSecondarySlotCount,
  getSplitPaneCount,
  getSplitWorkbenchSnapshot,
  getTotalPaneCount,
  getVisibleSecondaryPanes,
  isSplitWorkbenchChromeVisible,
  MAX_SPLIT_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  moveTabToPane,
  OPEN_IN_SPLIT_EVENT_NAME,
  openInSplitPane,
  openTabInPane,
  openThreadFromSidebar,
  PRIMARY_PANE_ID,
  reloadSplitWorkbenchFromStorage,
  reopenSplitWorkbench,
  reorderPaneTab,
  resetSplitBranchRatio,
  restoreSplitLayout,
  setActiveSplitPane,
  setEdgeGlowEnabled,
  setShowCrossModelFooter,
  setSplitBranchRatio,
  setSplitLayout,
  SPLIT_WORKBENCH_STORAGE_KEY,
  splitPane,
  subscribeSplitWorkbench,
  syncPrimaryRouteTarget,
  toggleMaximizePane,
} from "./splitWorkbench";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

function createThreadInput(
  overrides: Partial<SemanticEdgeGlowThreadInput> = {},
): SemanticEdgeGlowThreadInput {
  return {
    id: ThreadId.make("thread-1"),
    environmentId: EnvironmentId.make("env-local"),
    projectId: ProjectId.make("proj-1"),
    title: "测试会话",
    updatedAt: "2026-11-27T12:00:00.000Z",
    deletedAt: null,
    archivedAt: null,
    settledOverride: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    interactionMode: "default",
    blockedOnThreadWait: false,
    pendingBackgroundTasks: [],
    latestRun: null,
    runtime: null,
    lastVisitedAt: "2026-11-27T11:55:00.000Z",
    ...overrides,
  };
}

describe("splitWorkbench", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    __resetSplitWorkbenchForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetSplitWorkbenchForTests();
  });

  it("returns default single-pane state with edge glow and cross-model footer enabled", () => {
    const snapshot = getSplitWorkbenchSnapshot();
    expect(snapshot).toEqual(DEFAULT_SPLIT_WORKBENCH_STATE);
    expect(snapshot.layout).toBe("single");
    expect(snapshot.edgeGlowEnabled).toBe(true);
    expect(snapshot.showCrossModelFooter).toBe(true);
    expect(getSecondarySlotCount("single")).toBe(0);
    expect(getSecondarySlotCount("two-col")).toBe(1);
    expect(getSecondarySlotCount("two-row")).toBe(1);
    expect(getSecondarySlotCount("three-col")).toBe(2);
    expect(getSecondarySlotCount("three-pane")).toBe(2);
    expect(getSecondarySlotCount("grid-2x2")).toBe(3);
    expect(getTotalPaneCount("grid-2x2")).toBe(4);
    expect(getSplitPaneCount(snapshot)).toBe(1);
  });

  it("migrates legacy v1 localStorage payloads smoothly into recursive split trees", () => {
    localStorage.setItem(
      SPLIT_WORKBENCH_STORAGE_KEY,
      JSON.stringify({
        layout: "three-pane",
        lastSplitLayout: "three-pane",
        splitPercent: { columns: 62, rows: 35 },
        secondaryPanes: [
          { id: "pane-1", target: { environmentId: "env-a", threadId: "t-1", title: "会话 A" } },
          { id: "pane-2", target: { environmentId: "env-a", threadId: "t-2", title: "会话 B" } },
          { id: "pane-3", target: null },
        ],
        activePaneId: "pane-2",
        maximizedPane: null,
        edgeGlowEnabled: false,
        showCrossModelFooter: true,
      }),
    );

    const migrated = reloadSplitWorkbenchFromStorage();
    expect(migrated.layout).toBe("three-pane");
    expect(getSplitPaneCount(migrated)).toBe(3);
    expect(findSplitBranch(migrated.tree, "split-1")?.ratio).toBeCloseTo(0.62, 3);
    expect(findSplitBranch(migrated.tree, "split-2")?.ratio).toBeCloseTo(0.35, 3);
    expect(migrated.splitPercent).toEqual({ columns: 62, rows: 35 });
    expect(migrated.activePaneId).toBe("pane-2");
    expect(migrated.edgeGlowEnabled).toBe(false);
    expect(getVisibleSecondaryPanes(migrated).map((slot) => slot.target?.threadId)).toEqual([
      "t-1",
      "t-2",
    ]);

    // Legacy single state with lastSplitLayout restores cleanly on reopen.
    localStorage.setItem(
      SPLIT_WORKBENCH_STORAGE_KEY,
      JSON.stringify({
        layout: "single",
        lastSplitLayout: "two-row",
        splitPercent: { columns: 50, rows: 72 },
        secondaryPanes: [
          { id: "pane-1", target: { environmentId: "env-b", threadId: "t-9", title: "恢复会话" } },
        ],
      }),
    );
    const closedLegacy = reloadSplitWorkbenchFromStorage();
    expect(closedLegacy.layout).toBe("single");
    const reopened = reopenSplitWorkbench();
    expect(reopened.layout).toBe("two-row");
    expect(findSplitBranch(reopened.tree, "split-1")?.ratio).toBeCloseTo(0.72, 3);
    expect(getVisibleSecondaryPanes(reopened)[0]?.target?.threadId).toBe("t-9");
  });

  it("persists state and reloads via reloadSplitWorkbenchFromStorage", () => {
    setSplitLayout("three-pane");
    openInSplitPane({ environmentId: "env-a", threadId: "t-1", title: "会话 1" });
    setEdgeGlowEnabled(false);
    setShowCrossModelFooter(false);

    const raw = localStorage.getItem(SPLIT_WORKBENCH_STORAGE_KEY);
    expect(raw).not.toBeNull();

    // Simulate config backup restore replacing localStorage directly.
    const listener = vi.fn();
    const unsubscribe = subscribeSplitWorkbench(listener);
    localStorage.setItem(
      SPLIT_WORKBENCH_STORAGE_KEY,
      JSON.stringify({
        layout: "grid-2x2",
        secondaryPanes: [
          { id: "pane-1", target: { environmentId: "env-b", threadId: "t-9", title: "恢复会话" } },
        ],
        edgeGlowEnabled: true,
        showCrossModelFooter: true,
      }),
    );

    const reloaded = reloadSplitWorkbenchFromStorage();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(reloaded.layout).toBe("grid-2x2");
    expect(reloaded.secondaryPanes[0]?.target).toEqual({
      environmentId: "env-b",
      threadId: "t-9",
      title: "恢复会话",
    });
    expect(reloaded.edgeGlowEnabled).toBe(true);
    expect(reloaded.showCrossModelFooter).toBe(true);
    unsubscribe();
  });

  it("handles corrupted storage payloads and quota failures gracefully", () => {
    localStorage.setItem(SPLIT_WORKBENCH_STORAGE_KEY, "{not-valid-json");
    expect(reloadSplitWorkbenchFromStorage()).toEqual(DEFAULT_SPLIT_WORKBENCH_STATE);

    const baseStorage = createMemoryStorage();
    const failingStorage: Storage = {
      ...baseStorage,
      get length() {
        return baseStorage.length;
      },
      getItem: (key) => baseStorage.getItem(key),
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    vi.stubGlobal("localStorage", failingStorage);
    __resetSplitWorkbenchForTests();

    setSplitLayout("two-col");
    expect(getSplitWorkbenchSnapshot().layout).toBe("two-col");
  });

  it("auto-switches from single to two-col on openInSplitPane and deduplicates targets", () => {
    const first = openInSplitPane({ environmentId: "env-1", threadId: "thread-a", title: "A" });
    expect(first.layout).toBe("two-col");
    expect(first.activePaneId).toBe("pane-1");
    expect(getVisibleSecondaryPanes(first)).toHaveLength(1);
    expect(first.secondaryPanes[0]?.target?.threadId).toBe("thread-a");

    setSplitLayout("three-pane");
    const second = openInSplitPane({ environmentId: "env-1", threadId: "thread-b", title: "B" });
    expect(second.activePaneId).toBe("pane-2");
    expect(second.secondaryPanes[1]?.target?.threadId).toBe("thread-b");

    // Re-opening thread-a focuses pane-1 without duplicating it.
    const refocused = openInSplitPane({
      environmentId: "env-1",
      threadId: "thread-a",
      title: "A 更新",
    });
    expect(refocused.activePaneId).toBe("pane-1");
    expect(refocused.secondaryPanes[0]?.target?.title).toBe("A 更新");
    expect(refocused.secondaryPanes[1]?.target?.threadId).toBe("thread-b");

    // When all visible slots are full, opening a third thread replaces the last visible slot.
    const replaced = openInSplitPane({ environmentId: "env-1", threadId: "thread-c", title: "C" });
    expect(replaced.secondaryPanes[0]?.target?.threadId).toBe("thread-a");
    expect(replaced.secondaryPanes[1]?.target?.threadId).toBe("thread-c");
  });

  it("supports recursive splitting up to 6 panes, parent collapse on close, and independent branch ratios", () => {
    const s1 = splitPane(PRIMARY_PANE_ID, "horizontal", {
      environmentId: "env-1",
      threadId: "t-1",
      title: "1",
    });
    expect(s1.layout).toBe("two-col");
    expect(s1.activePaneId).toBe("pane-1");

    const s2 = splitPane("pane-1", "vertical", {
      environmentId: "env-1",
      threadId: "t-2",
      title: "2",
    });
    expect(s2.layout).toBe("three-pane");
    expect(s2.activePaneId).toBe("pane-2");

    // Adjust each split divider independently and verify double-click 50% reset.
    const resized = setSplitBranchRatio("split-2", 0.78);
    expect(findSplitBranch(resized.tree, "split-1")?.ratio).toBe(0.5);
    expect(findSplitBranch(resized.tree, "split-2")?.ratio).toBe(0.78);

    const clamped = setSplitBranchRatio("split-2", 0.05);
    expect(findSplitBranch(clamped.tree, "split-2")?.ratio).toBe(MIN_SPLIT_RATIO);

    const reset = resetSplitBranchRatio("split-2");
    expect(findSplitBranch(reset.tree, "split-2")?.ratio).toBe(DEFAULT_SPLIT_RATIO);

    // Split up to 6 panes total, then verify 7th split is blocked.
    splitPane("pane-2", "horizontal");
    splitPane(PRIMARY_PANE_ID, "vertical");
    const sixPanes = splitPane("pane-3", "vertical");
    expect(getSplitPaneCount(sixPanes)).toBe(MAX_SPLIT_PANES);
    expect(sixPanes.layout).toBe("custom");
    expect(getSplitPaneCount(splitPane("pane-4", "horizontal"))).toBe(MAX_SPLIT_PANES);

    // Closing pane-1 collapses its parent while preserving surviving pane IDs and targets.
    const afterClose = closeSecondaryPane("pane-1");
    expect(getSplitPaneCount(afterClose)).toBe(5);
    const surviving = getVisibleSecondaryPanes(afterClose);
    expect(surviving.some((slot) => slot.id === "pane-1")).toBe(false);
    expect(surviving.find((slot) => slot.id === "pane-2")?.target?.threadId).toBe("t-2");
  });

  it("collapses surviving panes cleanly down to single pane while preserving maximized surviving pane", () => {
    setSplitLayout("grid-2x2");
    openInSplitPane({ environmentId: "env-1", threadId: "t-1", title: "1" }, "pane-1");
    openInSplitPane({ environmentId: "env-1", threadId: "t-2", title: "2" }, "pane-2");
    openInSplitPane({ environmentId: "env-1", threadId: "t-3", title: "3" }, "pane-3");
    toggleMaximizePane("pane-3");
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBe("pane-3");

    const afterCloseFirst = closeSecondaryPane("pane-1");
    expect(getSplitPaneCount(afterCloseFirst)).toBe(3);
    expect(afterCloseFirst.maximizedPane).toBe("pane-3");
    expect(getVisibleSecondaryPanes(afterCloseFirst).map((slot) => slot.target?.threadId)).toEqual([
      "t-2",
      "t-3",
    ]);

    const afterCloseMax = closeSecondaryPane("pane-3");
    expect(afterCloseMax.layout).toBe("two-row");
    expect(afterCloseMax.maximizedPane).toBeNull();
    expect(getVisibleSecondaryPanes(afterCloseMax)[0]?.target?.threadId).toBe("t-2");

    const backToSingle = closeSecondaryPane("pane-2");
    expect(backToSingle.layout).toBe("single");
    expect(reopenSplitWorkbench().layout).toBe("single");
  });

  it("supports four-way drag docking, spatial focus navigation, and three-col preset", () => {
    const threeCol = setSplitLayout("three-col");
    expect(threeCol.layout).toBe("three-col");
    expect(getSplitPaneCount(threeCol)).toBe(3);

    openInSplitPane({ environmentId: "env-1", threadId: "t-1", title: "列 1" }, "pane-1");
    openInSplitPane({ environmentId: "env-1", threadId: "t-2", title: "列 2" }, "pane-2");

    // Focus starts on pane-2; move left -> pane-1 -> primary.
    expect(getSplitWorkbenchSnapshot().activePaneId).toBe("pane-2");
    expect(focusAdjacentSplitPane("left").activePaneId).toBe("pane-1");
    expect(focusAdjacentSplitPane("left").activePaneId).toBeNull(); // primary
    expect(focusAdjacentSplitPane("right").activePaneId).toBe("pane-1");

    // Dock pane-2 onto bottom of pane-1 -> transforms three-col into three-pane!
    const docked = dockSplitPane("pane-2", "pane-1", "bottom");
    expect(docked.layout).toBe("three-pane");
    expect(docked.activePaneId).toBe("pane-2");
    expect(focusAdjacentSplitPane("up").activePaneId).toBe("pane-1");
    expect(focusAdjacentSplitPane("down").activePaneId).toBe("pane-2");
    expect(focusAdjacentSplitPane("left").activePaneId).toBeNull();

    // Dock pane-2 onto left of primary -> custom layout with pane-2 at far left.
    const dockedLeft = dockSplitPane("pane-2", PRIMARY_PANE_ID, "left");
    expect(dockedLeft.layout).toBe("custom");
    expect(focusAdjacentSplitPane("right").activePaneId).toBeNull(); // primary is now right of pane-2
  });

  it("docks an external thread from a single pane in all four directions and replaces secondary centers", () => {
    const target = { environmentId: "env-1", threadId: "external", title: "外部会话" };
    for (const zone of ["left", "right", "top", "bottom"] as const) {
      __resetSplitWorkbenchForTests();
      const next = dockThreadIntoSplitPane(target, PRIMARY_PANE_ID, zone);
      expect(getSplitPaneCount(next)).toBe(2);
      expect(next.tree.kind).toBe("split");
      expect(getVisibleSecondaryPanes(next).map((slot) => slot.target?.threadId)).toEqual([
        "external",
      ]);
    }

    __resetSplitWorkbenchForTests();
    setSplitLayout("two-col");
    openInSplitPane({ environmentId: "env-1", threadId: "old" }, "pane-1");
    const replaced = dockThreadIntoSplitPane(target, "pane-1", "center");
    expect(replaced.secondaryPanes.find((slot) => slot.id === "pane-1")?.target?.threadId).toBe(
      "external",
    );

    const moved = dockThreadIntoSplitPane(target, PRIMARY_PANE_ID, "bottom");
    expect(getSplitPaneCount(moved)).toBe(2);
    expect(
      getVisibleSecondaryPanes(moved).filter((slot) => slot.target?.threadId === "external"),
    ).toHaveLength(1);
  });

  it("reopens the saved custom tree, threads, and split ratios after exiting and reloading", () => {
    setSplitLayout("two-row");
    const target = { environmentId: "env-1", threadId: "t-1" };
    openInSplitPane(target);
    setSplitBranchRatio("split-1", 0.1);
    toggleMaximizePane("pane-1");
    expect(restoreSplitLayout().splitPercent).toEqual({ columns: 50, rows: 15 });
    closeSplitWorkbench();
    expect(reloadSplitWorkbenchFromStorage().layout).toBe("single");
    const reopened = reopenSplitWorkbench();
    expect(reopened).toMatchObject({
      layout: "two-row",
      maximizedPane: null,
      splitPercent: { columns: 50, rows: 15 },
      secondaryPanes: [{ id: "pane-1", target }],
    });
    expect(findSplitBranch(reopened.tree, "split-1")?.ratio).toBe(MIN_SPLIT_RATIO);

    // Custom nested ratios also survive closeSplitWorkbench + reload + reopenSplitWorkbench.
    const nested = splitPane("pane-1", "horizontal", { environmentId: "env-1", threadId: "t-2" });
    expect(nested.layout).toBe("custom");
    setSplitBranchRatio("split-2", 0.99);
    expect(findSplitBranch(getSplitWorkbenchSnapshot().tree, "split-2")?.ratio).toBe(
      MAX_SPLIT_RATIO,
    );
    closeSplitWorkbench();
    reloadSplitWorkbenchFromStorage();
    const reopenedCustom = reopenSplitWorkbench();
    expect(reopenedCustom.layout).toBe("custom");
    expect(findSplitBranch(reopenedCustom.tree, "split-2")?.ratio).toBe(MAX_SPLIT_RATIO);
    expect(getVisibleSecondaryPanes(reopenedCustom).map((slot) => slot.target?.threadId)).toEqual([
      "t-1",
      "t-2",
    ]);
  });

  it("switching thread clears only the active tab, then maximizes and closes in one click", () => {
    setSplitLayout("three-pane");
    openInSplitPane({ environmentId: "env-1", threadId: "t-1", title: "副格 1" }, "pane-1");
    openInSplitPane({ environmentId: "env-1", threadId: "t-2", title: "副格 2" }, "pane-2");
    openTabInPane("pane-1", { environmentId: "env-1", threadId: "t-3" }, { newTab: true });

    clearActivePaneTab("pane-1");
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((tab) => tab.threadId),
    ).toEqual(["t-1"]);

    setActiveSplitPane("pane-1");
    clearActivePaneTab("pane-1");
    expect(getSplitWorkbenchSnapshot().secondaryPanes[0]?.target).toBeNull();
    expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(3);

    toggleMaximizePane("primary");
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBe("primary");
    toggleMaximizePane("primary");
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBeNull();

    toggleMaximizePane("pane-1");
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBe("pane-1");
    restoreSplitLayout();
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBeNull();

    closeSplitWorkbench();
    expect(getSplitWorkbenchSnapshot().layout).toBe("single");
    expect(getSplitWorkbenchSnapshot().activePaneId).toBeNull();
  });

  it("keeps the primary pane's current thread in place when asked to open it in a split", () => {
    const main = { environmentId: "env-1", threadId: "t-main" };
    syncPrimaryRouteTarget(main);

    expect(splitPane(PRIMARY_PANE_ID, "horizontal", main).layout).toBe("single");
    expect(openInSplitPane(main).layout).toBe("single");
    expect(getActivePaneTab(getSplitWorkbenchSnapshot(), PRIMARY_PANE_ID)).toEqual(main);

    const other = splitPane(PRIMARY_PANE_ID, "horizontal", {
      environmentId: "env-1",
      threadId: "t-2",
    });
    expect(getSplitPaneCount(other)).toBe(2);
    expect(getActivePaneTab(other, PRIMARY_PANE_ID)).toEqual(main);
  });

  it("keeps this window's primary tabs when another window writes the split state", () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    vi.stubGlobal("window", {
      addEventListener(type: string, handler: (event: Event) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: (event: Event) => void) {
        listeners.get(type)?.delete(handler);
      },
    });
    __resetSplitWorkbenchForTests();
    const unsubscribe = subscribeSplitWorkbench(() => undefined);

    syncPrimaryRouteTarget({ environmentId: "env-1", threadId: "t-local" });
    openInSplitPane({ environmentId: "env-1", threadId: "t-side" });
    const remote = {
      ...getSplitWorkbenchSnapshot(),
      paneTabs: [
        {
          id: PRIMARY_PANE_ID,
          tabs: [{ environmentId: "env-1", threadId: "t-remote" }],
          activeTabIndex: 0,
        },
        {
          id: "pane-1",
          tabs: [{ environmentId: "env-1", threadId: "t-other" }],
          activeTabIndex: 0,
        },
      ],
    };
    for (const handler of listeners.get("storage") ?? []) {
      handler({
        key: SPLIT_WORKBENCH_STORAGE_KEY,
        newValue: JSON.stringify(remote),
      } as StorageEvent);
    }

    const next = getSplitWorkbenchSnapshot();
    expect(getPaneTabGroup(next, PRIMARY_PANE_ID).tabs.map((tab) => tab.threadId)).toEqual([
      "t-local",
    ]);
    expect(getActivePaneTab(next, "pane-1")?.threadId).toBe("t-other");
    unsubscribe();
  });

  it("opens a thread in split mode when receiving window CustomEvent stardust:open-in-split", () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const mockWindow = {
      addEventListener(type: string, handler: (event: Event) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: (event: Event) => void) {
        listeners.get(type)?.delete(handler);
      },
    };
    vi.stubGlobal("window", mockWindow);
    __resetSplitWorkbenchForTests();

    const subscriber = vi.fn();
    const unsubscribe = subscribeSplitWorkbench(subscriber);
    expect(getSplitWorkbenchSnapshot().layout).toBe("single");

    for (const handler of listeners.get(OPEN_IN_SPLIT_EVENT_NAME) ?? []) {
      handler({
        detail: { environmentId: "env-remote", threadId: "thread-42", title: "远程任务" },
      } as CustomEvent);
    }

    expect(subscriber).toHaveBeenCalledTimes(1);
    const snapshot = getSplitWorkbenchSnapshot();
    expect(snapshot.layout).toBe("two-col");
    expect(snapshot.secondaryPanes[0]?.target).toEqual({
      environmentId: "env-remote",
      threadId: "thread-42",
      title: "远程任务",
    });

    // Invalid payloads are safely ignored.
    for (const handler of listeners.get(OPEN_IN_SPLIT_EVENT_NAME) ?? []) {
      handler({ detail: { environmentId: "", threadId: "bad" } } as CustomEvent);
    }
    expect(subscriber).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("resolves 3-state semantic edge glow tones accurately", () => {
    expect(resolveSemanticEdgeGlowTone(null)).toBe("none");

    expect(resolveSemanticEdgeGlowTone(createThreadInput({ hasPendingApprovals: true }))).toBe(
      "attention",
    );

    expect(
      resolveSemanticEdgeGlowTone(
        createThreadInput({
          latestRun: {
            runId: RunId.make("run-fail"),
            status: "failed",
            requestedAt: "2026-11-27T11:58:00.000Z",
            startedAt: "2026-11-27T11:58:01.000Z",
            completedAt: "2026-11-27T11:59:00.000Z",
            assistantMessageId: null,
          },
        }),
      ),
    ).toBe("error");

    expect(
      resolveSemanticEdgeGlowTone(
        createThreadInput({
          latestRun: {
            runId: RunId.make("run-done"),
            status: "completed",
            requestedAt: "2026-11-27T11:56:00.000Z",
            startedAt: "2026-11-27T11:56:01.000Z",
            completedAt: "2026-11-27T12:00:00.000Z",
            assistantMessageId: null,
          },
          lastVisitedAt: "2026-11-27T11:55:00.000Z",
        }),
      ),
    ).toBe("done");

    // Already visited after completion -> no glow.
    expect(
      resolveSemanticEdgeGlowTone(
        createThreadInput({
          latestRun: {
            runId: RunId.make("run-seen"),
            status: "completed",
            requestedAt: "2026-11-27T11:50:00.000Z",
            startedAt: "2026-11-27T11:50:01.000Z",
            completedAt: "2026-11-27T11:52:00.000Z",
            assistantMessageId: null,
          },
          lastVisitedAt: "2026-11-27T11:55:00.000Z",
        }),
      ),
    ).toBe("none");

    // Running thread has no glow (0fps idle semantic rule).
    expect(
      resolveSemanticEdgeGlowTone(
        createThreadInput({
          runtime: {
            status: "running",
            activeRunId: RunId.make("run-active"),
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            providerName: "Claude",
            lastError: null,
            updatedAt: "2026-11-27T12:00:00.000Z",
          },
        }),
      ),
    ).toBe("none");

    // Settled override suppresses done glow.
    expect(
      resolveSemanticEdgeGlowTone(
        createThreadInput({
          settledOverride: "settled",
          latestRun: {
            runId: RunId.make("run-settled"),
            status: "completed",
            requestedAt: "2026-11-27T11:56:00.000Z",
            startedAt: "2026-11-27T11:56:01.000Z",
            completedAt: "2026-11-27T12:00:00.000Z",
            assistantMessageId: null,
          },
          lastVisitedAt: "2026-11-27T11:55:00.000Z",
        }),
      ),
    ).toBe("none");
  });

  it("formats bilingual split workbench UI copy", () => {
    expect(splitWorkbenchText("Split workbench", undefined, "zh-CN")).toBe("分屏工作台");
    expect(splitWorkbenchText("Split workbench", undefined, "en")).toBe("Split workbench");
    expect(splitWorkbenchText("Split pane count ({count})", { count: 4 }, "zh-CN")).toBe(
      "当前 4 格",
    );
    expect(splitWorkbenchText("Split pane count ({count})", { count: 4 }, "en")).toBe("4 panes");
    expect(splitWorkbenchText("Layout three-col", undefined, "zh-CN")).toBe("三列并排");
    expect(splitWorkbenchText("Layout three-col", undefined, "en")).toBe("3 Columns");
    expect(splitWorkbenchText("Split right", undefined, "zh-CN")).toBe("向右拆分");
    expect(splitWorkbenchText("Drop dock left", undefined, "zh-CN")).toBe("停靠到左侧");
    expect(splitWorkbenchText("Drop dock left", undefined, "en")).toBe("Dock left");
    expect(splitWorkbenchText("Drop merge tab", undefined, "zh-CN")).toBe("合并为标签页");
    expect(splitWorkbenchText("Open in split right", undefined, "zh-CN")).toBe("向右拆分打开");
  });

  it("manages per-pane tab strips, chrome visibility, reordering, and batch tab closes", () => {
    const tA = { environmentId: "env-1", threadId: "t-a", title: "会话 A" };
    const tB = { environmentId: "env-1", threadId: "t-b", title: "会话 B" };
    const tC = { environmentId: "env-1", threadId: "t-c", title: "会话 C" };

    syncPrimaryRouteTarget(tA);
    expect(isSplitWorkbenchChromeVisible(getSplitWorkbenchSnapshot())).toBe(false);

    // Adding a second tab to single primary pane reveals the tab bar chrome.
    const addedB = openTabInPane(PRIMARY_PANE_ID, tB, { newTab: true });
    expect(addedB.navigatePrimaryTo?.threadId).toBe("t-b");
    expect(isSplitWorkbenchChromeVisible(addedB.state)).toBe(true);
    expect(getPaneTabGroup(addedB.state, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual([
      "t-a",
      "t-b",
    ]);

    openTabInPane(PRIMARY_PANE_ID, tC, { newTab: true });
    expect(getActivePaneTab(getSplitWorkbenchSnapshot(), PRIMARY_PANE_ID)?.threadId).toBe("t-c");
    expect(getAllOpenSplitTargets(getSplitWorkbenchSnapshot()).map((t) => t.threadId)).toEqual([
      "t-a",
      "t-b",
      "t-c",
    ]);

    // Reorder t-c (index 2) to index 0 while keeping it active.
    const reordered = reorderPaneTab(PRIMARY_PANE_ID, 2, 0);
    expect(getPaneTabGroup(reordered, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual([
      "t-c",
      "t-a",
      "t-b",
    ]);
    expect(getPaneTabGroup(reordered, PRIMARY_PANE_ID).activeTabIndex).toBe(0);

    // Activate middle tab (t-a) and close tabs to its right (t-b).
    const activatedA = activatePaneTab(PRIMARY_PANE_ID, 1);
    expect(activatedA.navigatePrimaryTo?.threadId).toBe("t-a");
    const closedRight = closeTabsToRight(PRIMARY_PANE_ID, 1);
    expect(getPaneTabGroup(closedRight.state, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual(
      ["t-c", "t-a"],
    );

    // Close other tabs keeping t-c switches primary navigation to t-c and hides single-tab chrome.
    const keptC = closeOtherPaneTabs(PRIMARY_PANE_ID, 0);
    expect(keptC.navigatePrimaryTo?.threadId).toBe("t-c");
    expect(getPaneTabGroup(keptC.state, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual([
      "t-c",
    ]);
    expect(isSplitWorkbenchChromeVisible(keptC.state)).toBe(false);
  });

  it("closes primary pane in place by promoting a surviving sibling without tearing down other panes", () => {
    const tPrimary = { environmentId: "env-1", threadId: "t-main", title: "主会话" };
    const t1 = { environmentId: "env-1", threadId: "t-1", title: "会话 1" };
    const t2 = { environmentId: "env-1", threadId: "t-2", title: "会话 2" };

    syncPrimaryRouteTarget(tPrimary);
    setSplitLayout("three-pane");
    openInSplitPane(t1, "pane-1");
    openInSplitPane(t2, "pane-2");

    // Closing PRIMARY_PANE_ID promotes pane-1 into primary and preserves pane-2.
    const afterClosePrimary = closeAnyPane(PRIMARY_PANE_ID);
    expect(afterClosePrimary.navigatePrimaryTo?.threadId).toBe("t-1");
    expect(getSplitPaneCount(afterClosePrimary.state)).toBe(2);
    expect(afterClosePrimary.state.layout).toBe("two-row");
    expect(getActivePaneTab(afterClosePrimary.state, PRIMARY_PANE_ID)?.threadId).toBe("t-1");
    expect(getActivePaneTab(afterClosePrimary.state, "pane-2")?.threadId).toBe("t-2");

    // Closing the last tab in primary now closes primary again and promotes pane-2 down to single.
    const afterCloseLastPrimaryTab = closePaneTab(PRIMARY_PANE_ID, 0);
    expect(afterCloseLastPrimaryTab.navigatePrimaryTo?.threadId).toBe("t-2");
    expect(afterCloseLastPrimaryTab.state.layout).toBe("single");
    expect(getActivePaneTab(afterCloseLastPrimaryTab.state, PRIMARY_PANE_ID)?.threadId).toBe("t-2");
  });

  it("supports dragging tabs to reorder, merge across panes, collapse empty sources, and tear out to split", () => {
    const tA = { environmentId: "env-1", threadId: "t-a", title: "A" };
    const tB = { environmentId: "env-1", threadId: "t-b", title: "B" };
    const tC = { environmentId: "env-1", threadId: "t-c", title: "C" };

    syncPrimaryRouteTarget(tA);
    openTabInPane(PRIMARY_PANE_ID, tB, { newTab: true });

    // Tear active tab t-b out of primary onto primary's right edge -> splits into two panes and navigates primary back to t-a.
    const torn = moveTabToPane(PRIMARY_PANE_ID, 1, PRIMARY_PANE_ID, "right");
    expect(torn.navigatePrimaryTo?.threadId).toBe("t-a");
    expect(getSplitPaneCount(torn.state)).toBe(2);
    expect(getPaneTabGroup(torn.state, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual([
      "t-a",
    ]);
    expect(getPaneTabGroup(torn.state, "pane-1").tabs.map((t) => t.threadId)).toEqual(["t-b"]);

    // Stack t-c into pane-1 via dockThreadIntoSplitPane({ stack: true }).
    const stacked = dockThreadIntoSplitPane(tC, "pane-1", "center", { stack: true });
    expect(getPaneTabGroup(stacked, "pane-1").tabs.map((t) => t.threadId)).toEqual(["t-b", "t-c"]);

    // Drag t-a (only tab of primary) onto pane-1 center -> merges into pane-1, promotes pane-1 to primary, collapses to single.
    const mergedPrimaryIntoPane1 = moveTabToPane(PRIMARY_PANE_ID, 0, "pane-1", "center", 1);
    expect(mergedPrimaryIntoPane1.state.layout).toBe("single");
    expect(mergedPrimaryIntoPane1.navigatePrimaryTo?.threadId).toBe("t-a");
    expect(
      getPaneTabGroup(mergedPrimaryIntoPane1.state, PRIMARY_PANE_ID).tabs.map((t) => t.threadId),
    ).toEqual(["t-b", "t-a", "t-c"]);

    // Dragging the only primary tab from sidebar onto primary edge never empties primary.
    closeOtherPaneTabs(PRIMARY_PANE_ID, 0);
    const unchanged = dockThreadIntoSplitPane(tB, PRIMARY_PANE_ID, "right");
    expect(unchanged.layout).toBe("single");
    expect(getPaneTabGroup(unchanged, PRIMARY_PANE_ID).tabs.map((t) => t.threadId)).toEqual([
      "t-b",
    ]);
  });

  it("routes sidebar clicks to the focused pane and focuses existing tabs without duplicating", () => {
    const tA = { environmentId: "env-1", threadId: "t-a", title: "A" };
    const tB = { environmentId: "env-1", threadId: "t-b", title: "B" };
    const tC = { environmentId: "env-1", threadId: "t-c", title: "C" };

    syncPrimaryRouteTarget(tA);
    openInSplitPane(tB); // focuses pane-1

    // Clicking t-c while pane-1 is focused opens t-c inside pane-1 without navigating primary.
    const openedInPane1 = openThreadFromSidebar(tC, tA);
    expect(openedInPane1.handledInPane).toBe(true);
    if (openedInPane1.handledInPane) {
      expect(openedInPane1.paneId).toBe("pane-1");
    }
    expect(getActivePaneTab(openedInPane1.state, "pane-1")?.threadId).toBe("t-c");
    expect(getActivePaneTab(openedInPane1.state, PRIMARY_PANE_ID)?.threadId).toBe("t-a");

    // Clicking t-a (already in primary) switches focus back to primary instead of duplicating it in pane-1.
    const focusedPrimary = openThreadFromSidebar(tA, tA);
    expect(focusedPrimary.handledInPane).toBe(false);
    expect(focusedPrimary.state.activePaneId).toBeNull();
    expect(getActivePaneTab(focusedPrimary.state, "pane-1")?.threadId).toBe("t-c");

    // Clicking t-c while primary is focused focuses pane-1 without changing primary.
    const refocusedPane1 = openThreadFromSidebar(tC, tA);
    expect(refocusedPane1.handledInPane).toBe(true);
    expect(refocusedPane1.state.activePaneId).toBe("pane-1");
  });
});
