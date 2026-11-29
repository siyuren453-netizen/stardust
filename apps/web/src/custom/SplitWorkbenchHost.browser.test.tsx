import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { use } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "../index.css";

const navigateSpy = vi.hoisted(() => vi.fn());
const newThreadCounter = vi.hoisted(() => ({ current: 0 }));
const secondaryMountCounter = vi.hoisted(() => ({ current: 0 }));
const useVisibleThreadShellsSpy = vi.hoisted(() => vi.fn());
const handleNewThreadSpy = vi.hoisted(() =>
  vi.fn(async (projectRef: { environmentId: string; projectId: string }, _options?: unknown) => {
    newThreadCounter.current += 1;
    const draftId = `draft-new-${newThreadCounter.current}`;
    const threadId = `thread-new-${newThreadCounter.current}`;
    mockDraftSessions.set(draftId, {
      draftId,
      environmentId: projectRef.environmentId,
      projectId: projectRef.projectId,
      threadId,
    });
    return { draftId, threadId };
  }),
);
const mockDraftSessions = vi.hoisted(
  () =>
    new Map<
      string,
      { draftId: string; environmentId: string; projectId: string; threadId: string }
    >(),
);
const mockThreads = vi.hoisted(() => [
  {
    id: "thread-1",
    environmentId: "env-local",
    projectId: "proj-1",
    title: "主对话一",
    updatedAt: "2026-11-28T10:00:00.000Z",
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
    lastVisitedAt: "2026-11-28T10:00:00.000Z",
  },
  {
    id: "thread-2",
    environmentId: "env-local",
    projectId: "proj-1",
    title: "副对话二",
    updatedAt: "2026-11-28T09:55:00.000Z",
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
    lastVisitedAt: "2026-11-28T09:55:00.000Z",
  },
  {
    id: "thread-3",
    environmentId: "env-local",
    projectId: "proj-1",
    title: "标签对话三",
    updatedAt: "2026-11-28T09:50:00.000Z",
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
    lastVisitedAt: "2026-11-28T09:50:00.000Z",
  },
]);

vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useRouter: () => ({ navigate: navigateSpy }) as never,
}));

vi.mock(import("../components/ChatView"), async () => {
  const [
    { use: useContextValue, useState: useReactState },
    { createPortal: renderPortal },
    { scopeThreadRef: makeRef },
  ] = await Promise.all([
    import("react"),
    import("react-dom"),
    import("@t3tools/client-runtime/environment"),
  ]);
  const [
    { SplitManagedHeaderContext: ManagedHeaderCtx },
    { PanelLayoutControls: Controls },
    { selectThreadPanelOpen, selectThreadRightPanelState, useRightPanelStore },
    { selectThreadTerminalUiState, useTerminalUiStateStore },
    { useSplitPaneToolbarTarget: useToolbarTarget },
  ] = await Promise.all([
    import("../components/chat/backgroundThread"),
    import("../components/chat/PanelLayoutControls"),
    import("../rightPanelStore"),
    import("../terminalUiStateStore"),
    import("./splitPaneControlsPortal"),
  ]);

  function MockSecondaryChatView({
    environmentId,
    threadId,
    routeKind,
    draftId,
    embedded,
  }: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly routeKind?: "server" | "draft";
    readonly draftId?: string;
    readonly embedded?: unknown;
  }) {
    const [mountId] = useReactState(() => {
      secondaryMountCounter.current += 1;
      return secondaryMountCounter.current;
    });
    const managedHeader = useContextValue(ManagedHeaderCtx);
    const toolbarTarget = useToolbarTarget();
    const threadRef = makeRef(environmentId, threadId);
    const rightPanelOpen = useRightPanelStore(
      (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).isOpen,
    );
    const threadPanelOpen = useRightPanelStore((state) =>
      selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "inline"),
    );
    const terminalOpen = useTerminalUiStateStore(
      (state) =>
        selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef).terminalOpen,
    );

    return (
      <>
        {toolbarTarget
          ? renderPortal(
              <Controls
                compact
                showThreadPanelControl
                showTerminalControl
                showRightPanelControl
                showSplitWorkbenchControl={embedded !== "split"}
                terminalAvailable
                terminalOpen={terminalOpen}
                terminalShortcutLabel={null}
                threadPanelOpen={threadPanelOpen}
                threadPanelPresentation="inline"
                threadPanelShortcutLabel={null}
                rightPanelAvailable
                rightPanelOpen={rightPanelOpen}
                rightPanelShortcutLabel={null}
                onToggleTerminal={() =>
                  useTerminalUiStateStore.getState().setTerminalOpen(threadRef, !terminalOpen)
                }
                onToggleThreadPanel={() =>
                  useRightPanelStore.getState().toggleThreadPanel(threadRef, "inline")
                }
                onToggleRightPanel={() => useRightPanelStore.getState().toggleVisibility(threadRef)}
              />,
              toolbarTarget,
            )
          : null}
        <div
          data-testid={`mock-secondary-chat-${threadId}`}
          data-environment-id={environmentId}
          data-mount-id={String(mountId)}
          data-managed-header={managedHeader ? "true" : "false"}
          data-route-kind={routeKind ?? "server"}
          data-draft-id={draftId ?? ""}
          className="flex-1 p-2"
        >
          Secondary {threadId}
        </div>
      </>
    );
  }

  return { default: MockSecondaryChatView as never };
});

vi.mock(import("../hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: () => handleNewThreadSpy as never,
  readLastUsedProjectKey: () => null,
  resolveDefaultProjectRef: ((projects: ReadonlyArray<{ environmentId: string; id: string }>) =>
    projects[0]
      ? { environmentId: projects[0].environmentId, projectId: projects[0].id }
      : null) as never,
}));

vi.mock(import("../composerDraftStore"), () => {
  const storeState = {
    getDraftSession: (draftId: string) => mockDraftSessions.get(draftId) ?? null,
    getPromotedDraftRedirect: () => null,
    getDraftIdByRef: () => null,
  };
  const useComposerDraftStore = Object.assign(
    (selector?: (state: typeof storeState) => unknown) =>
      selector ? selector(storeState) : storeState,
    { getState: () => storeState },
  );
  return { useComposerDraftStore: useComposerDraftStore as never };
});

vi.mock(import("../components/ui/sidebar"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSidebarVisibility: () => true,
}));

vi.mock(import("../hooks/useMediaQuery"), () => ({
  useIsMobile: () => false,
}));

vi.mock(import("../state/entities"), () => ({
  useVisibleThreadShells: () => {
    useVisibleThreadShellsSpy();
    return mockThreads as never;
  },
  useProjects: () => [{ id: "proj-1", environmentId: "env-local", title: "Stardust" }] as never,
  useQuietThreadShell: (
    ref: { readonly environmentId: string; readonly threadId: string } | null,
  ) =>
    (ref
      ? (mockThreads.find((t) => t.environmentId === ref.environmentId && t.id === ref.threadId) ??
        null)
      : null) as never,
  readThreadShell: (ref: { readonly environmentId: string; readonly threadId: string }) =>
    (mockThreads.find((t) => t.environmentId === ref.environmentId && t.id === ref.threadId) ??
      null) as never,
}));

vi.mock(import("../state/environments"), () => ({
  useConnectedEnvironmentIds: () => ["env-local" as EnvironmentId],
}));

vi.mock(import("../state/presentation"), () => ({
  environmentUnreachableAtom: () => "environment-unreachable-atom" as never,
  useEnvironmentPresentation: () =>
    ({
      isReady: true,
      presentation: { connection: { phase: "connected" } },
    }) as never,
}));

vi.mock(import("../state/threads"), () => ({
  environmentThreadShells: { hiddenThreadKeysAtom: {} } as never,
  useEnvironmentThread: (_envId: EnvironmentId | null, threadId: ThreadId | null) =>
    ({
      status: "loaded",
      data: threadId ? Option.some({ id: threadId }) : Option.none(),
      error: Option.none(),
    }) as never,
}));

vi.mock(import("@effect/atom-react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomValue: (atom: unknown) => {
    if (atom && typeof atom === "object") {
      return new Set();
    }
    return false;
  },
}));

import { render } from "../../test/render";
import { SplitManagedHeaderContext } from "../components/chat/backgroundThread";
import { PanelLayoutControls } from "../components/chat/PanelLayoutControls";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag,
} from "../components/chat/threadContextDrag";
import {
  selectThreadPanelOpen,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../rightPanelStore";
import { THREAD_PLACEMENT_DRAG_TYPE } from "../sidebarThreadPlacement";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useSplitPaneToolbarTarget } from "./splitPaneControlsPortal";
import { SplitWorkbenchHost } from "./SplitWorkbenchHost";
import {
  __resetSplitWorkbenchForTests,
  DEFAULT_SPLIT_RATIO,
  getPaneTabGroup,
  getSplitPaneCount,
  getSplitWorkbenchSnapshot,
  openInSplitPane,
  openTabInPane,
  PRIMARY_PANE_ID,
  setSplitBranchRatio,
} from "./splitWorkbench";

const envId = EnvironmentId.make("env-local");
const _projectId = ProjectId.make("proj-1");
const t1 = ThreadId.make("thread-1");
const t2 = ThreadId.make("thread-2");
const t3 = ThreadId.make("thread-3");

function resetPanelStores() {
  for (const threadId of [t1, t2, t3]) {
    const ref = scopeThreadRef(envId, threadId);
    useRightPanelStore.getState().removeThread(ref);
    useTerminalUiStateStore.getState().removeTerminalUiState(ref);
  }
}

function setupSplitTest() {
  localStorage.clear();
  __resetSplitWorkbenchForTests();
  resetPanelStores();
  navigateSpy.mockReset();
  handleNewThreadSpy.mockClear();
  useVisibleThreadShellsSpy.mockClear();
  newThreadCounter.current = 0;
  secondaryMountCounter.current = 0;
  mockDraftSessions.clear();
  endThreadContextDrag();
  return {
    [Symbol.dispose]: () => {
      endThreadContextDrag();
      mockDraftSessions.clear();
      resetPanelStores();
      localStorage.clear();
      __resetSplitWorkbenchForTests();
    },
  };
}

function PrimaryProbe({ threadId }: { readonly threadId: ThreadId }) {
  const managedHeader = use(SplitManagedHeaderContext);
  const toolbarTarget = useSplitPaneToolbarTarget();
  const threadRef = scopeThreadRef(envId, threadId);
  const rightPanelOpen = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).isOpen,
  );
  const threadPanelOpen = useRightPanelStore((state) =>
    selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "inline"),
  );
  const terminalOpen = useTerminalUiStateStore(
    (state) =>
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef).terminalOpen,
  );

  return (
    <>
      {toolbarTarget
        ? createPortal(
            <PanelLayoutControls
              compact
              showThreadPanelControl
              showTerminalControl
              showRightPanelControl
              showSplitWorkbenchControl
              terminalAvailable
              terminalOpen={terminalOpen}
              terminalShortcutLabel={null}
              threadPanelOpen={threadPanelOpen}
              threadPanelPresentation="inline"
              threadPanelShortcutLabel={null}
              rightPanelAvailable
              rightPanelOpen={rightPanelOpen}
              rightPanelShortcutLabel={null}
              onToggleTerminal={() =>
                useTerminalUiStateStore.getState().setTerminalOpen(threadRef, !terminalOpen)
              }
              onToggleThreadPanel={() =>
                useRightPanelStore.getState().toggleThreadPanel(threadRef, "inline")
              }
              onToggleRightPanel={() => useRightPanelStore.getState().toggleVisibility(threadRef)}
            />,
            toolbarTarget,
          )
        : null}
      <div
        data-testid="primary-probe"
        data-managed-header={managedHeader ? "true" : "false"}
        data-thread-id={threadId}
        className="flex flex-1 items-center justify-center"
      >
        Primary {threadId}
      </div>
    </>
  );
}

function renderHost(threadId: ThreadId = t1) {
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <SplitWorkbenchHost
        primaryTarget={{
          kind: "server",
          threadRef: { environmentId: envId, threadId },
        }}
      >
        <PrimaryProbe threadId={threadId} />
      </SplitWorkbenchHost>
    </div>
  );
}

describe("SplitWorkbenchHost browser interactions", () => {
  it("renders unified tab bar chrome in single pane, suppresses primary chat header, and closes primary pane cleanly", async () => {
    using _cleanup = setupSplitTest();
    expect(_projectId).toBe("proj-1");
    await using screen = await render(renderHost(t1), { router: false });

    const probe = screen.getByTestId("primary-probe");
    await expect.element(probe).toHaveAttribute("data-managed-header", "true");
    expect(document.querySelectorAll('[data-slot="split-pane-tabbar"]')).toHaveLength(1);
    expect(document.querySelector('[data-pane-split-right="primary"]')).toBeNull();

    // Split open thread-2 in a second pane.
    openInSplitPane({ environmentId: envId, threadId: t2, title: "副对话二" });

    await expect.element(probe).toHaveAttribute("data-managed-header", "true");
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-slot="split-pane-tabbar"]')).toHaveLength(2);
      expect(document.querySelectorAll('[data-slot="split-tree-divider"]')).toHaveLength(1);
    });

    // Double-clicking the hairline divider after resizing resets the split ratio to 50%.
    setSplitBranchRatio("split-1", 0.3);
    const dividerLocator = screen.getByRole("separator");
    await expect.element(dividerLocator).toHaveAttribute("aria-valuenow", "30");
    await userEvent.dblClick(dividerLocator.element());
    await expect.element(dividerLocator).toHaveAttribute("aria-valuenow", "50");
    const afterResetTree = getSplitWorkbenchSnapshot().tree;
    expect(afterResetTree.kind).toBe("split");
    if (afterResetTree.kind === "split") {
      expect(afterResetTree.ratio).toBe(DEFAULT_SPLIT_RATIO);
    }

    // Closing the PRIMARY pane promotes pane-1's thread-2 into primary and navigates router there.
    const closePrimaryBtn = document.querySelector<HTMLButtonElement>(
      '[data-pane-close="primary"]',
    )!;
    await userEvent.click(closePrimaryBtn);
    await vi.waitFor(() => {
      expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(1);
    });
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy.mock.calls[0]?.[0]).toMatchObject({
      to: "/$environmentId/$threadId",
      params: expect.objectContaining({ threadId: t2 }),
    });
  });

  it("supports per-pane tabs, middle-click close, right-click tab context menu, and drag-to-merge/split", async () => {
    using _cleanup = setupSplitTest();
    await using screen = await render(renderHost(t1), { router: false });

    // Open two extra tabs in primary -> tab bar appears automatically.
    openTabInPane(
      PRIMARY_PANE_ID,
      { environmentId: envId, threadId: t2, title: "副对话二" },
      { newTab: true },
    );
    openTabInPane(
      PRIMARY_PANE_ID,
      { environmentId: envId, threadId: t3, title: "标签对话三" },
      { newTab: true },
    );

    await expect
      .element(screen.getByTestId("primary-probe"))
      .toHaveAttribute("data-managed-header", "true");
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-slot="split-pane-tab"]')).toHaveLength(3);
    });

    // Middle-click tab index 1 (t2) closes just that tab.
    const middleTab = document.querySelector<HTMLElement>(
      '[data-slot="split-pane-tab"][data-tab-index="1"]',
    )!;
    middleTab.dispatchEvent(
      new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(
        getPaneTabGroup(getSplitWorkbenchSnapshot(), PRIMARY_PANE_ID).tabs.map((t) => t.threadId),
      ).toEqual([t1, t3]);
      expect(document.querySelectorAll('[data-slot="split-pane-tab"]')).toHaveLength(2);
    });

    // Right-click tab index 1 (t3) and choose "Split tab right" to tear it into a new right pane.
    const secondTab = document.querySelector<HTMLElement>(
      '[data-slot="split-pane-tab"][data-tab-index="1"]',
    )!;
    secondTab.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 20 }),
    );
    const splitRightItem = await vi.waitFor(() => {
      const menu = document.querySelector<HTMLElement>('[data-slot="split-tab-context-menu"]');
      expect(menu).not.toBeNull();
      return menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[0]!;
    });
    await userEvent.click(splitRightItem);

    await vi.waitFor(() => {
      expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(2);
    });
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), PRIMARY_PANE_ID).tabs.map((t) => t.threadId),
    ).toEqual([t1]);
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((t) => t.threadId),
    ).toEqual([t3]);

    // Drag pane-1's tab onto primary's center to merge them back into a single tabbed pane.
    const stage = document.querySelector<HTMLElement>('[data-slot="split-workbench-stage"]')!;
    const stageRect = stage.getBoundingClientRect();
    const pane1Tab = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-slot="split-pane-tab"][data-pane-id="pane-1"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    const startRect = pane1Tab.getBoundingClientRect();
    pane1Tab.dispatchEvent(
      new PointerEvent("pointerdown", {
        button: 0,
        clientX: startRect.left + 12,
        clientY: startRect.top + 12,
        bubbles: true,
      }),
    );
    await vi.waitFor(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          clientX: stageRect.left + stageRect.width * 0.25,
          clientY: stageRect.top + stageRect.height * 0.5,
          bubbles: true,
        }),
      );
      const preview = document.querySelector<HTMLElement>('[data-slot="split-dock-preview"]');
      expect(preview?.getAttribute("data-drop-zone")).toBe("center");
    });
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));

    await vi.waitFor(() => {
      expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(1);
    });
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), PRIMARY_PANE_ID).tabs.map((t) => t.threadId),
    ).toEqual([t1, t3]);
  });

  it("handles external sidebar drag to split on edge and stack as tab on center", async () => {
    using _cleanup = setupSplitTest();
    await using _screen = await render(renderHost(t1), { router: false });
    const stage = document.querySelector<HTMLElement>('[data-slot="split-workbench-stage"]')!;
    const rect = stage.getBoundingClientRect();

    // Drag thread-2 from sidebar to right edge -> shows preview and splits right on drop.
    const rightEdgePoint = { x: rect.left + rect.width * 0.92, y: rect.top + rect.height * 0.5 };
    moveThreadContextDrag(rightEdgePoint, { title: "副对话二", count: 1 });
    await vi.waitFor(() => {
      const preview = document.querySelector<HTMLElement>(
        '[data-slot="split-external-dock-preview"]',
      );
      expect(preview?.getAttribute("data-drop-zone")).toBe("right");
    });

    dropThreadContext(rightEdgePoint, [{ environmentId: envId, threadId: t2 }]);
    endThreadContextDrag();
    await vi.waitFor(() => {
      expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(2);
    });
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((t) => t.threadId),
    ).toEqual([t2]);

    // Drag thread-3 from sidebar onto pane-1's center -> stacks as a 2nd tab inside pane-1.
    const pane1CenterPoint = { x: rect.left + rect.width * 0.75, y: rect.top + rect.height * 0.5 };
    moveThreadContextDrag(pane1CenterPoint, { title: "标签对话三", count: 1 });
    await vi.waitFor(() => {
      const preview = document.querySelector<HTMLElement>(
        '[data-slot="split-external-dock-preview"]',
      );
      expect(preview?.getAttribute("data-drop-zone")).toBe("center");
    });

    dropThreadContext(pane1CenterPoint, [{ environmentId: envId, threadId: t3 }]);
    endThreadContextDrag();
    await vi.waitFor(() => {
      expect(
        getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((t) => t.threadId),
      ).toEqual([t2, t3]);
    });
    expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(2);
  });

  it("handles LegacySidebar HTML5 native thread drag to split on edge and stack on center without blocking Files drops", async () => {
    using _cleanup = setupSplitTest();
    await using _screen = await render(renderHost(t1), { router: false });
    const stage = document.querySelector<HTMLElement>('[data-slot="split-workbench-stage"]')!;
    const rect = stage.getBoundingClientRect();

    // Native OS file drag must NOT show split preview.
    const fileTransfer = new DataTransfer();
    fileTransfer.items.add(new File(["hello"], "note.txt", { type: "text/plain" }));
    stage.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width * 0.92,
        clientY: rect.top + rect.height * 0.5,
        dataTransfer: fileTransfer,
      }),
    );
    expect(document.querySelector('[data-slot="split-external-dock-preview"]')).toBeNull();

    // Drag thread-2 from LegacySidebar onto right edge -> shows right split preview and splits on drop.
    const thread2Transfer = new DataTransfer();
    thread2Transfer.setData(THREAD_PLACEMENT_DRAG_TYPE, scopedThreadKey(scopeThreadRef(envId, t2)));
    thread2Transfer.setData("text/plain", "副对话二");
    const rightX = rect.left + rect.width * 0.92;
    const midY = rect.top + rect.height * 0.5;
    stage.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        clientX: rightX,
        clientY: midY,
        dataTransfer: thread2Transfer,
      }),
    );
    await vi.waitFor(() => {
      const preview = document.querySelector<HTMLElement>(
        '[data-slot="split-external-dock-preview"]',
      );
      expect(preview?.getAttribute("data-drop-zone")).toBe("right");
    });

    stage.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        clientX: rightX,
        clientY: midY,
        dataTransfer: thread2Transfer,
      }),
    );
    await vi.waitFor(() => {
      expect(getSplitPaneCount(getSplitWorkbenchSnapshot())).toBe(2);
    });
    expect(
      getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((t) => t.threadId),
    ).toEqual([t2]);

    // Drag thread-3 from LegacySidebar onto pane-1 center -> stacks as a 2nd tab inside pane-1.
    const thread3Transfer = new DataTransfer();
    thread3Transfer.setData(THREAD_PLACEMENT_DRAG_TYPE, scopedThreadKey(scopeThreadRef(envId, t3)));
    thread3Transfer.setData("text/plain", "标签对话三");
    const pane1CenterX = rect.left + rect.width * 0.75;
    stage.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        clientX: pane1CenterX,
        clientY: midY,
        dataTransfer: thread3Transfer,
      }),
    );
    await vi.waitFor(() => {
      const preview = document.querySelector<HTMLElement>(
        '[data-slot="split-external-dock-preview"]',
      );
      expect(preview?.getAttribute("data-drop-zone")).toBe("center");
    });
    stage.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        clientX: pane1CenterX,
        clientY: midY,
        dataTransfer: thread3Transfer,
      }),
    );
    await vi.waitFor(() => {
      expect(
        getPaneTabGroup(getSplitWorkbenchSnapshot(), "pane-1").tabs.map((t) => t.threadId),
      ).toEqual([t2, t3]);
    });
  });

  it("creates a new draft conversation directly in the clicked pane on '+' and from the Orca empty landing card", async () => {
    using _cleanup = setupSplitTest();
    await page.viewport(1280, 800);
    await using screen = await render(renderHost(t1), { router: false });

    // Split right -> opens an empty Orca landing pane with a "+ 新建会话" primary action.
    openInSplitPane({ environmentId: envId, threadId: t2, title: "副对话二" });
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-slot="split-pane-tabbar"]')).toHaveLength(2);
    });

    // Clicking '+' on pane-1 creates a new draft conversation right inside pane-1 without hijacking primary router.
    const pane1AddBtn = document.querySelector<HTMLButtonElement>('[data-pane-add-tab="pane-1"]')!;
    await userEvent.click(pane1AddBtn);

    await vi.waitFor(() => {
      expect(handleNewThreadSpy).toHaveBeenCalledTimes(1);
      expect(handleNewThreadSpy).toHaveBeenCalledWith(
        { environmentId: envId, projectId: "proj-1" },
        { forceNew: true, navigate: false },
      );
      const secondaryDraftChat = document.querySelector<HTMLElement>(
        '[data-testid="mock-secondary-chat-thread-new-1"]',
      );
      expect(secondaryDraftChat).not.toBeNull();
      expect(secondaryDraftChat?.getAttribute("data-route-kind")).toBe("draft");
      expect(secondaryDraftChat?.getAttribute("data-draft-id")).toBe("draft-new-1");
    });
    expect(navigateSpy).not.toHaveBeenCalled();

    // Clicking '+' on primary pane creates a new draft tab in primary AND navigates primary router to /draft/$draftId.
    const primaryAddBtn = document.querySelector<HTMLButtonElement>(
      '[data-pane-add-tab="primary"]',
    )!;
    await userEvent.click(primaryAddBtn);

    await vi.waitFor(() => {
      expect(handleNewThreadSpy).toHaveBeenCalledTimes(2);
      expect(navigateSpy).toHaveBeenCalledWith({
        to: "/draft/$draftId",
        params: { draftId: "draft-new-2" },
      });
    });

    // Split pane-1 again to open an empty landing pane and click "+ 新建会话" inside its Orca landing card.
    const splitRightBtn = document.querySelector<HTMLButtonElement>(
      '[data-pane-split-right="pane-1"]',
    )!;
    await userEvent.click(splitRightBtn);

    const landingNewBtn = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-slot="split-pane-new-thread"]');
      expect(btn).not.toBeNull();
      return btn!;
    });
    await userEvent.click(landingNewBtn);

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="mock-secondary-chat-thread-new-3"]'),
      ).not.toBeNull();
    });
  });

  it("leaves Alt+Shift+arrow to text fields instead of switching panes", async () => {
    using _cleanup = setupSplitTest();
    await using _screen = await render(renderHost(t1), { router: false });
    openInSplitPane({ environmentId: envId, threadId: t2, title: "副对话二" });
    await vi.waitFor(() => {
      expect(getSplitWorkbenchSnapshot().activePaneId).toBe("pane-1");
    });

    const input = document.createElement("textarea");
    document.body.append(input);
    input.focus();
    const pressAltShiftLeft = (target: EventTarget) => {
      const event = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        code: "ArrowLeft",
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event;
    };

    expect(pressAltShiftLeft(input).defaultPrevented).toBe(false);
    expect(getSplitWorkbenchSnapshot().activePaneId).toBe("pane-1");
    input.remove();

    expect(pressAltShiftLeft(document.body).defaultPrevented).toBe(true);
    expect(getSplitWorkbenchSnapshot().activePaneId).toBeNull();
  });

  it("renders per-pane PanelLayoutControls inside each pane's toolbar slot and toggles panels independently", async () => {
    using _cleanup = setupSplitTest();
    await page.viewport(1280, 800);
    await using _screen = await render(renderHost(t1), { router: false });

    const primaryRef = scopeThreadRef(envId, t1);
    const secondaryRef = scopeThreadRef(envId, t2);

    // Single pane: PanelLayoutControls mounts inside primary's toolbar slot.
    const primarySlot = await vi.waitFor(() => {
      const slot = document.querySelector<HTMLElement>('[data-pane-toolbar-slot="primary"]');
      expect(slot).not.toBeNull();
      expect(slot!.querySelector("[data-pane-layout-controls]")).not.toBeNull();
      return slot!;
    });
    expect(primarySlot.querySelector("[data-thread-panel-toggle] button")).not.toBeNull();
    expect(primarySlot.querySelector("[data-terminal-panel-toggle]")).not.toBeNull();
    expect(primarySlot.querySelector("[data-right-panel-toggle]")).not.toBeNull();
    expect(primarySlot.querySelector("[data-split-workbench-toggle]")).not.toBeNull();

    // Open thread-2 in a right split pane.
    openInSplitPane({ environmentId: envId, threadId: t2, title: "副对话二" });

    const secondarySlot = await vi.waitFor(() => {
      const slot = document.querySelector<HTMLElement>('[data-pane-toolbar-slot="pane-1"]');
      expect(slot).not.toBeNull();
      expect(slot!.querySelector("[data-pane-layout-controls]")).not.toBeNull();
      return slot!;
    });
    expect(document.querySelector('[data-testid="mock-secondary-chat-thread-2"]')).toHaveAttribute(
      "data-managed-header",
      "true",
    );
    expect(secondarySlot.querySelector("[data-thread-panel-toggle] button")).not.toBeNull();
    expect(secondarySlot.querySelector("[data-terminal-panel-toggle]")).not.toBeNull();
    expect(secondarySlot.querySelector("[data-right-panel-toggle]")).not.toBeNull();
    expect(secondarySlot.querySelector("[data-split-workbench-toggle]")).toBeNull();
    expect(document.querySelectorAll('[data-slot="split-pane-toolbar-divider"]')).toHaveLength(2);
    expect(
      document.querySelector('[data-pane-tabbar="pane-1"] [data-slot="split-pane-focus-bar"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-pane-tabbar="primary"] [data-slot="split-pane-focus-bar"]'),
    ).toBeNull();

    const readStates = (ref: typeof primaryRef) => ({
      threadPanelOpen: selectThreadPanelOpen(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        ref,
        "inline",
      ),
      rightPanelOpen: selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref)
        .isOpen,
      terminalOpen: selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        ref,
      ).terminalOpen,
    });

    const initialPrimary = readStates(primaryRef);
    const initialSecondary = readStates(secondaryRef);

    // Toggle thread details, terminal, and right panel on the RIGHT pane only.
    await userEvent.click(
      secondarySlot.querySelector<HTMLButtonElement>("[data-thread-panel-toggle] button")!,
    );
    await userEvent.click(
      secondarySlot.querySelector<HTMLButtonElement>("[data-terminal-panel-toggle]")!,
    );
    await userEvent.click(
      secondarySlot.querySelector<HTMLButtonElement>("[data-right-panel-toggle]")!,
    );

    await vi.waitFor(() => {
      expect(readStates(secondaryRef)).toEqual({
        threadPanelOpen: !initialSecondary.threadPanelOpen,
        terminalOpen: !initialSecondary.terminalOpen,
        rightPanelOpen: !initialSecondary.rightPanelOpen,
      });
    });
    // Left pane remains completely unaffected.
    expect(readStates(primaryRef)).toEqual(initialPrimary);

    // Toggle terminal on the LEFT pane: focuses left pane and leaves right pane untouched.
    await userEvent.click(
      primarySlot.querySelector<HTMLButtonElement>("[data-terminal-panel-toggle]")!,
    );
    await vi.waitFor(() => {
      expect(readStates(primaryRef).terminalOpen).toBe(!initialPrimary.terminalOpen);
      expect(
        document.querySelector('[data-pane-tabbar="primary"] [data-slot="split-pane-focus-bar"]'),
      ).not.toBeNull();
    });
    expect(readStates(secondaryRef)).toEqual({
      threadPanelOpen: !initialSecondary.threadPanelOpen,
      terminalOpen: !initialSecondary.terminalOpen,
      rightPanelOpen: !initialSecondary.rightPanelOpen,
    });
  });

  it("remounts SplitPaneThreadBody when switching environments or draftIds with the same threadId", async () => {
    using _cleanup = setupSplitTest();
    await page.viewport(1280, 800);
    await using _screen = await render(renderHost(t1), { router: false });

    const remoteEnvId = EnvironmentId.make("env-remote");
    const sharedThreadId = ThreadId.make("thread-shared");

    openInSplitPane({
      environmentId: envId,
      threadId: sharedThreadId,
      title: "Local shared",
    });

    const firstMountId = await vi.waitFor(() => {
      const chat = document.querySelector<HTMLElement>(
        `[data-testid="mock-secondary-chat-${sharedThreadId}"]`,
      );
      expect(chat).not.toBeNull();
      expect(chat?.getAttribute("data-environment-id")).toBe(envId);
      return chat!.getAttribute("data-mount-id")!;
    });

    // Switching to another environment with the exact same threadId must remount cleanly.
    openTabInPane(
      "pane-1",
      {
        environmentId: remoteEnvId,
        threadId: sharedThreadId,
        title: "Remote shared",
      },
      { newTab: false },
    );

    const secondMountId = await vi.waitFor(() => {
      const chat = document.querySelector<HTMLElement>(
        `[data-testid="mock-secondary-chat-${sharedThreadId}"]`,
      );
      expect(chat).not.toBeNull();
      expect(chat?.getAttribute("data-environment-id")).toBe(remoteEnvId);
      return chat!.getAttribute("data-mount-id")!;
    });
    expect(secondMountId).not.toBe(firstMountId);

    // Switching to a draft with the same environmentId + threadId but distinct draftId also remounts.
    mockDraftSessions.set("draft-shared-1", {
      draftId: "draft-shared-1",
      environmentId: remoteEnvId,
      projectId: "proj-1",
      threadId: sharedThreadId,
    });
    openTabInPane(
      "pane-1",
      {
        environmentId: remoteEnvId,
        threadId: sharedThreadId,
        draftId: "draft-shared-1",
        title: "Draft shared",
      },
      { newTab: false },
    );

    const thirdMountId = await vi.waitFor(() => {
      const chat = document.querySelector<HTMLElement>(
        `[data-testid="mock-secondary-chat-${sharedThreadId}"]`,
      );
      expect(chat).not.toBeNull();
      expect(chat?.getAttribute("data-draft-id")).toBe("draft-shared-1");
      return chat!.getAttribute("data-mount-id")!;
    });
    expect(thirdMountId).not.toBe(secondMountId);
  });

  it("avoids subscribing to useVisibleThreadShells on mounted active panes until an empty picker pane opens", async () => {
    using _cleanup = setupSplitTest();
    await page.viewport(1280, 800);
    await using _screen = await render(renderHost(t1), { router: false });

    // Single pane with active primary thread must not subscribe to the full thread list.
    expect(useVisibleThreadShellsSpy).not.toHaveBeenCalled();

    // Opening a secondary pane with an active thread also skips useVisibleThreadShells.
    openInSplitPane({ environmentId: envId, threadId: t2, title: "副对话二" });
    await vi.waitFor(() => {
      expect(
        document.querySelector<HTMLElement>('[data-testid="mock-secondary-chat-thread-2"]'),
      ).not.toBeNull();
    });
    expect(useVisibleThreadShellsSpy).not.toHaveBeenCalled();

    // Opening an empty landing pane mounts SplitThreadPickerList and subscribes on demand.
    const splitRightBtn = document.querySelector<HTMLButtonElement>(
      '[data-pane-split-right="pane-1"]',
    )!;
    await userEvent.click(splitRightBtn);

    await vi.waitFor(() => {
      expect(document.querySelector('[data-slot="split-pane-landing"]')).not.toBeNull();
      expect(useVisibleThreadShellsSpy).toHaveBeenCalled();
    });
  });
});
