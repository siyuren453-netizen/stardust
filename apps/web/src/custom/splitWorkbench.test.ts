import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { splitWorkbenchText } from "./i18n/splitWorkbenchText";
import { resolveSemanticEdgeGlowTone, type SemanticEdgeGlowThreadInput } from "./SemanticEdgeGlow";
import {
  __resetSplitWorkbenchForTests,
  clearSecondaryPane,
  closeSecondaryPane,
  closeSplitWorkbench,
  DEFAULT_SPLIT_WORKBENCH_STATE,
  getSecondarySlotCount,
  getSplitWorkbenchSnapshot,
  getTotalPaneCount,
  getVisibleSecondaryPanes,
  OPEN_IN_SPLIT_EVENT_NAME,
  openInSplitPane,
  promoteSecondaryPaneToPrimary,
  reopenSplitWorkbench,
  reloadSplitWorkbenchFromStorage,
  restoreSplitLayout,
  setActiveSplitPane,
  setEdgeGlowEnabled,
  setShowCrossModelFooter,
  setSplitLayout,
  setSplitPercent,
  SPLIT_WORKBENCH_STORAGE_KEY,
  subscribeSplitWorkbench,
  swapSecondaryPanes,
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
    expect(getSecondarySlotCount("three-pane")).toBe(2);
    expect(getSecondarySlotCount("grid-2x2")).toBe(3);
    expect(getTotalPaneCount("grid-2x2")).toBe(4);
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

  it("steps down layout and compacts surviving panes when closing secondary panes", () => {
    setSplitLayout("grid-2x2");
    openInSplitPane({ environmentId: "env-1", threadId: "t-1", title: "1" }, "pane-1");
    openInSplitPane({ environmentId: "env-1", threadId: "t-2", title: "2" }, "pane-2");
    openInSplitPane({ environmentId: "env-1", threadId: "t-3", title: "3" }, "pane-3");
    toggleMaximizePane("pane-3");
    expect(getSplitWorkbenchSnapshot().maximizedPane).toBe("pane-3");

    const afterCloseFirst = closeSecondaryPane("pane-1");
    expect(afterCloseFirst.layout).toBe("three-pane");
    expect(afterCloseFirst.secondaryPanes[0]?.target?.threadId).toBe("t-2");
    expect(afterCloseFirst.secondaryPanes[1]?.target?.threadId).toBe("t-3");
    // Maximized pane shifted from pane-3 to pane-2.
    expect(afterCloseFirst.maximizedPane).toBe("pane-2");
    expect(afterCloseFirst.activePaneId).toBe("pane-2");

    const afterCloseMax = closeSecondaryPane("pane-2");
    expect(afterCloseMax.layout).toBe("two-col");
    expect(afterCloseMax.maximizedPane).toBeNull();
    expect(afterCloseMax.secondaryPanes[0]?.target?.threadId).toBe("t-2");

    const backToSingle = closeSecondaryPane("pane-1");
    expect(backToSingle.layout).toBe("single");
    expect(reopenSplitWorkbench().layout).toBe("single");
  });

  it("reopens the saved layout, threads, and split sizes after exiting and reloading", () => {
    setSplitLayout("two-row");
    const target = { environmentId: "env-1", threadId: "t-1" };
    openInSplitPane(target);
    setSplitPercent("columns", 68);
    setSplitPercent("rows", 10);
    toggleMaximizePane("pane-1");
    expect(restoreSplitLayout().splitPercent).toEqual({ columns: 68, rows: 30 });
    closeSplitWorkbench();
    expect(reloadSplitWorkbenchFromStorage().layout).toBe("single");
    expect(reopenSplitWorkbench()).toMatchObject({
      layout: "two-row",
      maximizedPane: null,
      splitPercent: { columns: 68, rows: 30 },
      secondaryPanes: [{ target }, { target: null }, { target: null }],
    });
  });

  it("supports promoting to primary (with and without swap), swapping panes, maximizing, and one-click close", () => {
    setSplitLayout("three-pane");
    openInSplitPane({ environmentId: "env-1", threadId: "t-1", title: "副格 1" }, "pane-1");
    openInSplitPane({ environmentId: "env-1", threadId: "t-2", title: "副格 2" }, "pane-2");

    const swapped = swapSecondaryPanes("pane-1", "pane-2");
    expect(swapped.secondaryPanes[0]?.target?.threadId).toBe("t-2");
    expect(swapped.secondaryPanes[1]?.target?.threadId).toBe("t-1");

    const promoted = promoteSecondaryPaneToPrimary(
      "pane-1",
      { environmentId: "env-1", threadId: "t-main", title: "主对话" },
      { swap: true },
    );
    expect(promoted?.threadId).toBe("t-2");
    expect(getSplitWorkbenchSnapshot().secondaryPanes[0]?.target?.threadId).toBe("t-main");

    const promotedNoSwap = promoteSecondaryPaneToPrimary(
      "pane-2",
      { environmentId: "env-1", threadId: "t-2" },
      { swap: false },
    );
    expect(promotedNoSwap?.threadId).toBe("t-1");
    expect(getSplitWorkbenchSnapshot().secondaryPanes[1]?.target).toBeNull();

    setActiveSplitPane("pane-1");
    clearSecondaryPane("pane-1");
    expect(getSplitWorkbenchSnapshot().secondaryPanes[0]?.target).toBeNull();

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
  });
});
