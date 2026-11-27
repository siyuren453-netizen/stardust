import type { MessageId, RunAttemptId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";
import type { TimelineMinimapItem } from "../components/chat/timelineMinimapItems";
import {
  buildConversationOutlineItems,
  collapseHistoricalSteps,
  collectAffectedDisclosureRowIds,
  deriveTimelineStepsScope,
  filterConversationOutlineItems,
  isOutlineRailVisibleAndActive,
  ownsOutlineShortcutScope,
  resolveAdjacentOutlineTurnIndex,
  resolveOutlineShortcutAction,
  resolveStableCollapseAnchorKey,
  resolveStepsToggleMode,
  restoreCollapsedSteps,
  type OutlineClosestLike,
  type OutlineElementLike,
} from "./conversationOutline.logic";

const SAMPLE_MINIMAP_ITEMS: ReadonlyArray<TimelineMinimapItem> = [
  {
    id: "user-1",
    rowIndex: 0,
    userText: "# Fix WebSocket reconnect\nCheck `apps/server/src/ws.ts` timeout handling.",
    assistantText: "Checked.",
  },
  {
    id: "user-2",
    rowIndex: 4,
    userText: "给长会话加上提示词大纲和 Alt+方向键 跳转",
    assistantText: "好的。",
  },
  {
    id: "user-3",
    rowIndex: 9,
    userText: "   ",
    assistantText: "Attached image analyzed.",
  },
];

describe("conversationOutline prompt summary and filtering", () => {
  it("builds numbered plain-text summaries and handles blank attachment prompts", () => {
    const items = buildConversationOutlineItems(SAMPLE_MINIMAP_ITEMS);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      id: "user-1",
      rowIndex: 0,
      turnIndex: 0,
      turnNumber: 1,
      summary: "Fix WebSocket reconnect Check apps/server/src/ws.ts timeout handling.",
    });
    expect(items[1]).toMatchObject({
      turnIndex: 1,
      turnNumber: 2,
      summary: "给长会话加上提示词大纲和 Alt+方向键 跳转",
    });
    expect(items[2]).toMatchObject({
      turnIndex: 2,
      turnNumber: 3,
      summary: "",
    });
  });

  it("filters case-insensitively across English, Chinese, multi-token, and turn number queries", () => {
    const items = buildConversationOutlineItems(SAMPLE_MINIMAP_ITEMS);

    expect(filterConversationOutlineItems(items, "").map((item) => item.id)).toEqual([
      "user-1",
      "user-2",
      "user-3",
    ]);
    expect(
      filterConversationOutlineItems(items, "websocket TIMEOUT").map((item) => item.id),
    ).toEqual(["user-1"]);
    expect(filterConversationOutlineItems(items, "大纲 alt").map((item) => item.id)).toEqual([
      "user-2",
    ]);
    expect(filterConversationOutlineItems(items, "#3").map((item) => item.id)).toEqual(["user-3"]);
    expect(filterConversationOutlineItems(items, "nonexistent")).toEqual([]);
  });
});

describe("resolveAdjacentOutlineTurnIndex", () => {
  it("guards against fewer than 2 turns and clamps at boundaries", () => {
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 0, currentIndex: null, direction: "next" }),
    ).toBeNull();
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 1, currentIndex: 0, direction: "next" }),
    ).toBeNull();
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 1, currentIndex: 0, direction: "previous" }),
    ).toBeNull();

    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 3, currentIndex: 0, direction: "previous" }),
    ).toBeNull();
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 3, currentIndex: 0, direction: "next" }),
    ).toBe(1);
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 3, currentIndex: 1, direction: "previous" }),
    ).toBe(0);
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 3, currentIndex: 1, direction: "next" }),
    ).toBe(2);
    expect(
      resolveAdjacentOutlineTurnIndex({ itemCount: 3, currentIndex: 2, direction: "next" }),
    ).toBeNull();
    expect(
      resolveAdjacentOutlineTurnIndex({
        itemCount: 3,
        currentIndex: 1,
        direction: "next",
        atEnd: true,
      }),
    ).toBeNull();
  });

  it("handles null or out-of-range currentIndex cleanly", () => {
    expect(
      resolveAdjacentOutlineTurnIndex({
        itemCount: 3,
        currentIndex: null,
        direction: "next",
        atEnd: false,
      }),
    ).toBe(0);
    expect(
      resolveAdjacentOutlineTurnIndex({
        itemCount: 3,
        currentIndex: null,
        direction: "previous",
        atEnd: false,
      }),
    ).toBeNull();
    expect(
      resolveAdjacentOutlineTurnIndex({
        itemCount: 3,
        currentIndex: null,
        direction: "previous",
        atEnd: true,
      }),
    ).toBe(2);
    expect(
      resolveAdjacentOutlineTurnIndex({
        itemCount: 3,
        currentIndex: 99,
        direction: "previous",
        atEnd: true,
      }),
    ).toBe(2);
  });
});

describe("resolveOutlineShortcutAction safety guards", () => {
  const baseEvent = {
    key: "ArrowUp",
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
    isComposing: false,
    keyCode: 38,
    target: null,
  };

  it("navigates only on bare Alt+ArrowUp / Alt+ArrowDown when focus and overlays are clear", () => {
    expect(
      resolveOutlineShortcutAction({
        event: baseEvent,
        itemCount: 4,
        currentIndex: 2,
        activeElement: null,
        hasBlockingOverlay: false,
        isEditable: () => false,
        isTerminal: () => false,
      }),
    ).toEqual({ direction: "previous", targetIndex: 1 });

    expect(
      resolveOutlineShortcutAction({
        event: { ...baseEvent, key: "ArrowDown", keyCode: 40 },
        itemCount: 4,
        currentIndex: 2,
        activeElement: null,
        hasBlockingOverlay: false,
        isEditable: () => false,
        isTerminal: () => false,
      }),
    ).toEqual({ direction: "next", targetIndex: 3 });
  });

  it("blocks extra modifiers, IME composition, editable focus, terminal focus, overlays, and short threads", () => {
    const cases = [
      { label: "missing alt", event: { ...baseEvent, altKey: false } },
      { label: "with ctrl", event: { ...baseEvent, ctrlKey: true } },
      { label: "with meta", event: { ...baseEvent, metaKey: true } },
      { label: "with shift", event: { ...baseEvent, shiftKey: true } },
      { label: "other key", event: { ...baseEvent, key: "ArrowLeft" } },
      { label: "defaultPrevented", event: { ...baseEvent, defaultPrevented: true } },
      { label: "IME isComposing", event: { ...baseEvent, isComposing: true } },
      { label: "IME keyCode 229", event: { ...baseEvent, keyCode: 229 } },
    ];
    for (const testCase of cases) {
      expect(
        resolveOutlineShortcutAction({
          event: testCase.event,
          itemCount: 4,
          currentIndex: 2,
          activeElement: null,
          hasBlockingOverlay: false,
          isEditable: () => false,
          isTerminal: () => false,
        }),
        testCase.label,
      ).toBeNull();
    }

    const fakeInputTarget = {} as EventTarget;
    expect(
      resolveOutlineShortcutAction({
        event: { ...baseEvent, target: fakeInputTarget },
        itemCount: 4,
        currentIndex: 2,
        activeElement: null,
        hasBlockingOverlay: false,
        isEditable: (node) => node === fakeInputTarget,
        isTerminal: () => false,
      }),
    ).toBeNull();

    const fakeActiveTerminal = {} as EventTarget;
    expect(
      resolveOutlineShortcutAction({
        event: baseEvent,
        itemCount: 4,
        currentIndex: 2,
        activeElement: fakeActiveTerminal,
        hasBlockingOverlay: false,
        isEditable: () => false,
        isTerminal: (node) => node === fakeActiveTerminal,
      }),
    ).toBeNull();

    expect(
      resolveOutlineShortcutAction({
        event: baseEvent,
        itemCount: 4,
        currentIndex: 2,
        activeElement: null,
        hasBlockingOverlay: true,
        isEditable: () => false,
        isTerminal: () => false,
      }),
    ).toBeNull();

    expect(
      resolveOutlineShortcutAction({
        event: baseEvent,
        itemCount: 1,
        currentIndex: 0,
        activeElement: null,
        hasBlockingOverlay: false,
        isEditable: () => false,
        isTerminal: () => false,
      }),
    ).toBeNull();
  });
});

describe("historical steps collapse & restore state machine", () => {
  const run1 = "run-1" as RunId;
  const runLive = "run-live" as RunId;
  const attempt1 = "attempt-1" as RunAttemptId;

  it("collapses only historical disclosures, preserves active live items, and restores completely", () => {
    const initial = {
      runIds: new Set<RunId>([run1, runLive]),
      workGroupIds: new Set(["work-group:hist", "work-group:live"]),
      attemptIds: new Set<RunAttemptId>([attempt1]),
      entryIds: new Set(["entry-hist", "entry-live", "subagent-group:row-1"]),
    };
    const exclusions = {
      runIds: new Set<RunId>([runLive]),
      workGroupIds: new Set(["work-group:live"]),
      attemptIds: new Set<RunAttemptId>(),
      entryIds: new Set(["entry-live"]),
    };

    const collapsed = collapseHistoricalSteps("thread-A", initial, exclusions);
    expect(collapsed.changed).toBe(true);
    expect([...collapsed.next.runIds]).toEqual([runLive]);
    expect([...collapsed.next.workGroupIds]).toEqual(["work-group:live"]);
    expect([...collapsed.next.attemptIds]).toEqual([]);
    expect([...collapsed.next.entryIds]).toEqual(["entry-live"]);
    expect(collapsed.snapshot).toEqual({
      threadKey: "thread-A",
      runIds: [run1],
      workGroupIds: ["work-group:hist"],
      attemptIds: [attempt1],
      entryIds: ["entry-hist", "subagent-group:row-1"],
    });

    expect(
      resolveStepsToggleMode({
        threadKey: "thread-A",
        hasVisibleExpanded: false,
        snapshot: collapsed.snapshot,
      }),
    ).toBe("restore");

    // Switching threads ignores the previous thread's snapshot.
    expect(
      resolveStepsToggleMode({
        threadKey: "thread-B",
        hasVisibleExpanded: false,
        snapshot: collapsed.snapshot,
      }),
    ).toBe("hidden");
    const wrongThreadRestore = restoreCollapsedSteps(
      "thread-B",
      collapsed.next,
      collapsed.snapshot,
    );
    expect(wrongThreadRestore.changed).toBe(false);

    // Restoring in the same thread brings back all collapsed items while preserving live items.
    const restored = restoreCollapsedSteps("thread-A", collapsed.next, collapsed.snapshot);
    expect(restored.changed).toBe(true);
    expect(restored.snapshot).toBeNull();
    expect(restored.next.runIds).toEqual(new Set([runLive, run1]));
    expect(restored.next.workGroupIds).toEqual(new Set(["work-group:live", "work-group:hist"]));
    expect(restored.next.attemptIds).toEqual(new Set([attempt1]));
    expect(restored.next.entryIds).toEqual(
      new Set(["entry-live", "entry-hist", "subagent-group:row-1"]),
    );
  });

  it("derives live exclusions from streaming rows and chooses stable collapse anchors", () => {
    const userRow: MessagesTimelineRow = {
      kind: "message",
      id: "msg-user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      message: {
        id: "msg-user-1" as MessageId,
        role: "user",
        text: "Hello",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        streaming: false,
        runId: null,
      },
      showAssistantMeta: false,
      showAssistantCopyButton: false,
      assistantCopyStreaming: false,
    };
    const turnFoldRow: MessagesTimelineRow = {
      kind: "turn-fold",
      id: `turn-fold:${run1}`,
      createdAt: "2026-01-01T00:00:01.000Z",
      runId: run1,
      label: "Worked for 3s",
      expanded: true,
    };
    const workToggleRow: MessagesTimelineRow = {
      kind: "work-toggle",
      id: "work-toggle:hist",
      createdAt: "2026-01-01T00:00:02.000Z",
      runId: run1,
      groupId: "work-group:hist",
      hiddenCount: 2,
      expanded: true,
      summary: "Ran 2 tools",
      summaryKind: "mixed",
      hasFailure: false,
    };
    const expandedDetailsRow: MessagesTimelineRow = {
      kind: "work",
      id: "work-group:hist:details",
      createdAt: "2026-01-01T00:00:02.000Z",
      groupedEntries: [],
      isExpandedToolGroup: true,
    };
    const liveRow: MessagesTimelineRow = {
      kind: "work-live",
      id: "live-activity-row",
      createdAt: "2026-01-01T00:01:00.000Z",
      entry: {
        id: "entry-live",
        createdAt: "2026-01-01T00:01:00.000Z",
        label: "Running",
        tone: "tool",
      },
      groupedEntries: [
        {
          id: "entry-live",
          createdAt: "2026-01-01T00:01:00.000Z",
          label: "Running",
          tone: "tool",
        },
      ],
      groupId: "work-group:live",
      expanded: true,
      active: true,
    };

    const rows = [userRow, turnFoldRow, workToggleRow, expandedDetailsRow, liveRow];

    const scope = deriveTimelineStepsScope({
      rows,
      isWorking: true,
      runningRunId: runLive,
      expandedEntries: new Set(["entry-live"]),
    });
    expect(scope.hasVisibleExpanded).toBe(true);
    expect(scope.liveExclusions.runIds.has(runLive)).toBe(true);
    expect(scope.liveExclusions.workGroupIds.has("work-group:live")).toBe(true);
    expect(scope.liveExclusions.entryIds.has("entry-live")).toBe(true);

    // When only live rows are expanded, no historical collapse button is shown.
    const liveOnlyScope = deriveTimelineStepsScope({
      rows: [userRow, liveRow],
      isWorking: true,
      runningRunId: runLive,
      expandedEntries: new Set(["entry-live"]),
    });
    expect(liveOnlyScope.hasVisibleExpanded).toBe(false);
    expect(
      resolveStepsToggleMode({
        threadKey: "thread-A",
        hasVisibleExpanded: liveOnlyScope.hasVisibleExpanded,
        snapshot: null,
      }),
    ).toBe("hidden");

    // Collapsing turn-fold + work-group while anchored on expanded details climbs to turn-fold.
    expect(
      resolveStableCollapseAnchorKey({
        rows,
        currentRowId: "work-group:hist:details",
        collapsingRunIds: new Set([run1]),
        collapsingAttemptIds: new Set(),
        collapsingWorkGroupIds: new Set(["work-group:hist"]),
      }),
    ).toBe(`turn-fold:${run1}`);

    // Collapsing only a work-group climbs to its work-toggle header.
    expect(
      resolveStableCollapseAnchorKey({
        rows,
        currentRowId: "work-group:hist:details",
        collapsingRunIds: new Set(),
        collapsingAttemptIds: new Set(),
        collapsingWorkGroupIds: new Set(["work-group:hist"]),
      }),
    ).toBe("work-toggle:hist");

    // A user message row remains anchored directly.
    expect(
      resolveStableCollapseAnchorKey({
        rows,
        currentRowId: "msg-user-1",
        collapsingRunIds: new Set([run1]),
        collapsingAttemptIds: new Set(),
        collapsingWorkGroupIds: new Set(["work-group:hist"]),
      }),
    ).toBe("msg-user-1");
  });

  it("targets only affected disclosure rows without remounting active or unaffected subagent rows", () => {
    const makeSubagentRow = (
      id: string,
      status: "running" | "completed",
      memberCount: number,
    ): MessagesTimelineRow => {
      const members = Array.from({ length: memberCount }, (_, index) => ({
        visibility: "visible" as const,
        item: {
          type: "subagent" as const,
          id: `${id}-m-${index}`,
          subagentId: `${id}-sub-${index}`,
          threadId: "thread-1",
          providerInstanceId: "claudeAgent",
          driver: "claudeAgent",
          remoteChild: false,
          status,
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: status === "completed" ? "2026-01-01T00:00:05.000Z" : null,
        },
      })) as unknown as Extract<MessagesTimelineRow, { kind: "event" }>["subagents"];
      return {
        kind: "event",
        id,
        createdAt: "2026-01-01T00:00:00.000Z",
        projectedItem: members![0]!,
        subagents: members,
        continuesWorkLog: false,
      } as MessagesTimelineRow;
    };

    const runningGroup = makeSubagentRow("event-running", "running", 2);
    const expandedHistoricalGroup = makeSubagentRow("event-hist-expanded", "completed", 2);
    const collapsedHistoricalGroup = makeSubagentRow("event-hist-collapsed", "completed", 2);
    const singleCompleted = makeSubagentRow("event-single", "completed", 1);
    const rows = [runningGroup, expandedHistoricalGroup, collapsedHistoricalGroup, singleCompleted];

    const scope = deriveTimelineStepsScope({
      rows,
      isWorking: true,
      runningRunId: runLive,
      expandedEntries: new Set([
        "subagent-group:event-running",
        "subagent-group:event-hist-expanded",
      ]),
    });
    const collapsed = collapseHistoricalSteps(
      "thread-A",
      {
        runIds: new Set<RunId>(),
        workGroupIds: new Set<string>(),
        attemptIds: new Set<RunAttemptId>(),
        entryIds: new Set(["subagent-group:event-running", "subagent-group:event-hist-expanded"]),
      },
      scope.liveExclusions,
    );

    expect(
      collectAffectedDisclosureRowIds({
        rows,
        changedEntryIds: collapsed.snapshot?.entryIds ?? [],
      }),
    ).toEqual(["event-hist-expanded"]);
  });
});

describe("outline rail visibility and shortcut scope", () => {
  const createMockRail = (options: {
    readonly connected?: boolean;
    readonly visible?: boolean;
    readonly inert?: boolean;
  }): OutlineElementLike => ({
    isConnected: options.connected ?? true,
    offsetParent: options.visible === false ? null : {},
    closest: (selector: string) => {
      if (options.inert && selector.includes("[inert]")) {
        return { closest: () => null };
      }
      return null;
    },
  });

  const createMockViewport = (options?: {
    readonly visible?: boolean;
    readonly inert?: boolean;
  }): OutlineElementLike => ({
    isConnected: true,
    offsetParent: options?.visible === false ? null : {},
    closest: (selector: string) => {
      if (options?.inert && selector.includes("[inert]")) {
        return { closest: () => null };
      }
      return null;
    },
  });

  it("ignores hidden or inert primary pane rails and hands shortcuts to the visible maximized pane", () => {
    const hiddenPrimaryRail = createMockRail({ visible: false, inert: true });
    const hiddenOnlyRail = createMockRail({ visible: false, inert: false });
    const inertOnlyRail = createMockRail({ visible: true, inert: true });
    const visibleSecondaryRail = createMockRail({ visible: true, inert: false });
    const primaryViewport = createMockViewport({ visible: false, inert: true });
    const secondaryViewport = createMockViewport({ visible: true, inert: false });

    expect(isOutlineRailVisibleAndActive(null)).toBe(false);
    expect(isOutlineRailVisibleAndActive(createMockRail({ connected: false }))).toBe(false);
    expect(isOutlineRailVisibleAndActive(hiddenPrimaryRail)).toBe(false);
    expect(isOutlineRailVisibleAndActive(hiddenOnlyRail)).toBe(false);
    expect(isOutlineRailVisibleAndActive(inertOnlyRail)).toBe(false);
    expect(isOutlineRailVisibleAndActive(visibleSecondaryRail)).toBe(true);

    const allRails = [hiddenPrimaryRail, visibleSecondaryRail];
    expect(
      ownsOutlineShortcutScope({
        railElement: hiddenPrimaryRail,
        viewportElement: primaryViewport,
        focusedElement: null,
        allRails,
      }),
    ).toBe(false);
    expect(
      ownsOutlineShortcutScope({
        railElement: visibleSecondaryRail,
        viewportElement: secondaryViewport,
        focusedElement: null,
        allRails,
      }),
    ).toBe(true);

    // Even if a stale focused node sits inside an inert viewport, the visible maximized pane still handles Alt+Arrow.
    const staleFocusedInHidden: OutlineClosestLike = {
      closest: (selector: string) =>
        selector === '[data-assistant-citation-viewport="true"]' ? primaryViewport : null,
    };
    expect(
      ownsOutlineShortcutScope({
        railElement: visibleSecondaryRail,
        viewportElement: secondaryViewport,
        focusedElement: staleFocusedInHidden,
        allRails,
      }),
    ).toBe(true);
  });

  it("routes shortcuts to the focused pane when multiple panes are visible side by side", () => {
    const primaryRail = createMockRail({ visible: true });
    const secondaryRail = createMockRail({ visible: true });
    const primaryViewport = createMockViewport({ visible: true });
    const secondaryViewport = createMockViewport({ visible: true });
    const focusedInSecondary: OutlineClosestLike = {
      closest: (selector: string) =>
        selector === '[data-assistant-citation-viewport="true"]' ? secondaryViewport : null,
    };

    const allRails = [primaryRail, secondaryRail];
    expect(
      ownsOutlineShortcutScope({
        railElement: primaryRail,
        viewportElement: primaryViewport,
        focusedElement: focusedInSecondary,
        allRails,
      }),
    ).toBe(false);
    expect(
      ownsOutlineShortcutScope({
        railElement: secondaryRail,
        viewportElement: secondaryViewport,
        focusedElement: focusedInSecondary,
        allRails,
      }),
    ).toBe(true);
  });
});
