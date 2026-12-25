import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { SharedTooltipProvider } from "../components/ui/shared-tooltip";

import { act, fakeTimers, render } from "../../test/render";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { overviewText } from "./i18n/overviewText";
import { PanoramicFlowView, PanoramicOverviewPage } from "./PanoramicOverviewPage";

const mockState = vi.hoisted(() => ({
  threads: [] as EnvironmentThreadShell[],
  projects: [] as EnvironmentProject[],
  archivedSnapshots: [] as {
    readonly environmentId: EnvironmentId;
    readonly snapshot: { readonly projects: readonly never[]; readonly threads: readonly never[] };
  }[],
  archivedLoads: [] as boolean[],
  archiveThread: vi.fn(async () => AsyncResult.success(undefined)),
  unarchiveThread: vi.fn(async () => AsyncResult.success(undefined)),
  navigateToMainApp: vi.fn(),
}));

vi.mock("../env", () => ({ isElectron: true }));

vi.mock("../state/entities", () => ({
  useQuietThreadShells: () => mockState.threads,
  useProjects: () => mockState.projects,
  useQuietThreadProjection: () => null,
  useServerConfigs: () => new Map(),
}));

vi.mock("../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/environments")>();
  const localEnv = {
    environmentId: EnvironmentId.make("env-local"),
    connectionState: "connected",
    label: "Local",
    serverConfig: null,
    entry: { target: { label: "Local" } },
  };
  return {
    ...actual,
    useConnectedEnvironmentIds: () => [EnvironmentId.make("env-local")],
    usePrimaryEnvironmentId: () => EnvironmentId.make("env-local"),
    useEnvironments: () => ({
      environments: [localEnv],
      presentationById: new Map([[localEnv.environmentId, localEnv]]),
    }),
    useEnvironmentProviders: () => new Map(),
    readPrimaryEnvironmentId: () => EnvironmentId.make("env-local"),
  };
});

vi.mock("../lib/archivedThreadsState", () => ({
  useArchivedThreadSnapshots: (_environmentIds: unknown, enabled: boolean) => {
    mockState.archivedLoads.push(enabled);
    return {
      snapshots: enabled ? mockState.archivedSnapshots : [],
      error: null,
      isLoading: false,
      refresh: () => undefined,
    };
  },
}));

vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({ defaultProjectRef: null, handleNewThread: vi.fn() }),
}));

vi.mock("../hooks/useThreadActions", () => ({
  useThreadActions: () => ({
    archiveThread: mockState.archiveThread,
    unarchiveThread: mockState.unarchiveThread,
  }),
}));

vi.mock("../components/sidebar/mainAppLocation", () => ({
  getMainAppHref: () => "/",
  useNavigateToMainApp: () => mockState.navigateToMainApp,
}));

const ENV_ID = EnvironmentId.make("env-local");
const PROJ_ALPHA = ProjectId.make("proj-alpha");

function makeProject(id: ProjectId, title: string): EnvironmentProject {
  return {
    environmentId: ENV_ID,
    id,
    title,
    workspaceRoot: `/workspace/${id}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-11-28T08:00:00.000Z",
    archivedAt: null,
    projectIcon: { kind: "monogram", text: title.slice(0, 1), color: "blue" },
  } as unknown as EnvironmentProject;
}

function makeThread(
  overrides: Partial<EnvironmentThreadShell> & { readonly id: ThreadId; readonly title: string },
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    projectId: PROJ_ALPHA,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
      options: [{ id: "effort", value: "xhigh" }],
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: overrides.id },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: {
      runId: RunId.make("run-1"),
      status: "completed",
      requestedAt: "2026-11-28T09:00:00.000Z",
      startedAt: "2026-11-28T09:00:01.000Z",
      completedAt: "2026-11-28T09:10:00.000Z",
      assistantMessageId: null,
    },
    runtime: null,
    blockedOnThreadWait: false,
    latestUserMessageAt: "2026-11-28T09:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 6,
    visibleItemCount: 6,
    createdAt: "2026-11-28T09:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

function setupScenario(
  projects: EnvironmentProject[],
  threads: EnvironmentThreadShell[],
): Disposable {
  mockState.projects = projects;
  mockState.threads = threads;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        scannedAt: "2026-11-28T10:00:00.000Z",
        boards: [],
      }),
    ),
  );
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      mockState.threads = [];
      mockState.projects = [];
      mockState.archiveThread.mockClear();
      mockState.unarchiveThread.mockClear();
      mockState.navigateToMainApp.mockClear();
    },
  };
}

describe("PanoramicOverviewPage", () => {
  it("keeps the board title, view tabs and refresh action in the top bar", async () => {
    using _scenario = setupScenario([], []);
    await using screen = await render(
      <div className="w-[640px]">
        <PanoramicFlowView />
      </div>,
    );
    const title = screen.getByRole("heading", { name: overviewText("Panoramic board") });
    await expect.element(title).toBeVisible();
    const bar = title.element().closest("[data-page-top-bar]")!;
    expect(bar).not.toBeNull();
    const refresh = screen.getByRole("button", { name: overviewText("Refresh board") });
    await expect.element(refresh).toBeVisible();
    const actions = bar.querySelector("[data-page-top-bar-actions]")!;
    expect(actions.contains(refresh.element())).toBe(true);
    expect(
      actions.contains(screen.getByRole("button", { name: overviewText("Filters") }).element()),
    ).toBe(true);
    const tabs = screen.getByRole("tablist", { name: overviewText("Panoramic board") }).element();
    expect(bar.contains(tabs)).toBe(true);
    expect(tabs.getBoundingClientRect().right).toBeLessThanOrEqual(
      actions.getBoundingClientRect().left,
    );
  });

  it("shows task counts once in the overview filters and keeps them when filtering", async () => {
    using _scenario = setupScenario(
      [],
      [
        makeThread({
          id: ThreadId.make("waiting"),
          title: "Review change",
          hasPendingUserInput: true,
        }),
        makeThread({ id: ThreadId.make("done-a"), title: "Build app" }),
        makeThread({ id: ThreadId.make("done-b"), title: "Run tests" }),
      ],
    );
    await using screen = await render(<PanoramicOverviewPage />);

    await expect.element(screen.getByText("Review change")).toBeVisible();
    await expect.element(screen.getByText("Build app")).toBeVisible();
    const tabs = screen.getByRole("tablist");
    expect(tabs.getByText("0", { exact: true }).all()).toHaveLength(2);
    for (const count of ["1", "2", "3"]) {
      expect(screen.getByText(count, { exact: true }).all()).toHaveLength(1);
      await expect.element(tabs.getByText(count, { exact: true })).toBeVisible();
    }

    await tabs.getByText("2", { exact: true }).click();
    await expect.element(screen.getByText("Review change")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Build app")).toBeVisible();
    expect(screen.getByText("2", { exact: true }).all()).toHaveLength(1);
    await tabs.getByText("3", { exact: true }).click();
    await expect.element(screen.getByText("Review change")).toBeVisible();
  });

  it("renders the 3-column card flow canvas with 1px orthogonal SVG connectors, static running lamp dots, highlights hover chains, and never overlaps hover actions over status text", async () => {
    const sessionA = makeThread({
      id: ThreadId.make("sess-a"),
      title: "Refactor panoramic flow canvas",
      updatedAt: "2026-11-28T11:30:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-live"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude Agent",
        lastError: null,
        updatedAt: "2026-11-28T11:30:00.000Z",
      },
    });
    const subagentA = makeThread({
      id: ThreadId.make("sub-a"),
      title: "Audit orthogonal SVG curve with a deliberately long title",
      hasPendingApprovals: true,
      updatedAt: "2026-11-28T11:32:00.000Z",
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: sessionA.id,
        rootThreadId: sessionA.id,
      },
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4-codex",
      },
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const sessionB = makeThread({
      id: ThreadId.make("sess-b"),
      title: "Verify hover focus isolation",
      updatedAt: "2026-11-28T10:15:00.000Z",
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Agent/Model Account",
        lastError: null,
        updatedAt: "2026-11-28T10:15:00.000Z",
      },
    });
    const idleAssistant = makeThread({
      id: ThreadId.make("bot-idle"),
      title: "Research Assistant",
      latestRun: null,
      latestUserMessageAt: null,
      visibleItemCount: 0,
      assistantProfile: {
        kind: "assistant",
        preset: "research",
        role: "Research",
      },
    });

    using _scenario = setupScenario(
      [makeProject(PROJ_ALPHA, "Glimmer Repo")],
      [sessionA, subagentA, sessionB, idleAssistant],
    );

    await using screen = await render(
      <SharedTooltipProvider>
        <div className="h-[720px] w-[1180px]">
          <PanoramicFlowView />
        </div>
      </SharedTooltipProvider>,
    );

    // Idle assistant stub must NOT pollute Sessions overview.
    await expect.element(screen.getByText("Refactor panoramic flow canvas")).toBeVisible();
    await expect.element(screen.getByText("Verify hover focus isolation")).toBeVisible();
    const childTitle = "Audit orthogonal SVG curve with a deliberately long title";
    const child = screen.getByRole("button", { name: new RegExp(childTitle) });
    await userEvent.hover(child.element());
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toBe(childTitle),
    );
    const childCard = child.element().closest<HTMLElement>("[data-subagent-status]")!;
    expect(childCard.dataset.subagentStatus).toBe("needs_you");
    expect(childCard.querySelector('[data-status-dot="needs_you"]')).not.toBeNull();
    expect(parseFloat(getComputedStyle(child.element()).fontSize)).toBeGreaterThanOrEqual(11);
    expect(child.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(20);
    const sessionCardButton = screen
      .getByRole("button", { name: "Refactor panoramic flow canvas" })
      .element();
    expect(sessionCardButton.getBoundingClientRect().height).toBeGreaterThanOrEqual(20);
    await vi.waitFor(() => {
      expect(
        screen.container.querySelectorAll(
          '[data-slot="panoramic-flow-edges"] [data-edge-active="true"]',
        ),
      ).toHaveLength(2);
    });
    await expect
      .element(
        page.elementLocator(childCard).getByRole("button", { name: overviewText("Open in split") }),
      )
      .toBeVisible();
    expect(screen.container.textContent).not.toContain("Research Assistant");

    // SVG orthogonal connectors are measured and rendered with static 1px edges (no SMIL/CSS infinite animation).
    await vi.waitFor(() => {
      const primaryPaths = screen.container.querySelectorAll(
        '[data-slot="panoramic-flow-edges"] path[data-edge-id]',
      );
      expect(primaryPaths.length).toBe(3);
      const runningPaths = screen.container.querySelectorAll(
        '[data-slot="panoramic-flow-edges"] path[data-edge-running="true"]',
      );
      expect(runningPaths.length).toBe(1);
      expect(window.getComputedStyle(runningPaths[0]!).animationName).toBe("none");
      expect(
        screen.container.querySelectorAll('[data-slot="panoramic-flow-edges"] animateMotion'),
      ).toHaveLength(0);
      expect(
        screen.container.querySelectorAll(
          '[data-slot="panoramic-flow-edges"] circle[data-edge-pulse="true"]',
        ),
      ).toHaveLength(0);
    });

    // Running session row displays a static lamp dot with zero infinite ping animation, while idle sessionB shows done check mark.
    const sessionANodeBeforeHover = screen.container.querySelector<HTMLElement>(
      `[data-flow-node-id="session:${ENV_ID}:${sessionA.id}"]`,
    )!;
    const sessionBNodeBeforeHover = screen.container.querySelector<HTMLElement>(
      `[data-flow-node-id="session:${ENV_ID}:${sessionB.id}"]`,
    )!;
    expect(sessionANodeBeforeHover.dataset.flowRunning).toBe("true");
    expect(
      Number.parseFloat(window.getComputedStyle(sessionANodeBeforeHover).borderTopWidth),
    ).toBeGreaterThan(0);
    const runningDot = sessionANodeBeforeHover.querySelector<HTMLElement>(
      '[data-status-dot="running"]',
    );
    expect(runningDot).not.toBeNull();
    expect(sessionANodeBeforeHover.querySelector(".panoramic-dot-ping")).toBeNull();
    expect(window.getComputedStyle(runningDot!).animationName).toBe("none");
    expect(sessionBNodeBeforeHover.dataset.flowRunning).toBeUndefined();
    expect(sessionBNodeBeforeHover.querySelector('[data-status-dot="running"]')).toBeNull();

    // Hovering sessionB highlights ONLY the left group <-> sessionB edge, not sessionA's subagent.
    const sessionBNode = screen.container.querySelector<HTMLElement>(
      `[data-flow-node-id="session:${ENV_ID}:${sessionB.id}"]`,
    )!;
    const sessionANode = screen.container.querySelector<HTMLElement>(
      `[data-flow-node-id="session:${ENV_ID}:${sessionA.id}"]`,
    )!;
    await userEvent.hover(sessionBNode);

    await vi.waitFor(() => {
      expect(sessionBNode.dataset.flowHighlighted).toBe("true");
      expect(sessionANode.dataset.flowHighlighted).toBeUndefined();
      const activePaths = screen.container.querySelectorAll(
        '[data-slot="panoramic-flow-edges"] path[data-edge-active="true"]',
      );
      expect(activePaths.length).toBe(1);
    });

    // Hover action buttons sit in a dedicated sibling slot and NEVER overlap the status/timestamp slot.
    const statusEl = sessionBNode.querySelector<HTMLElement>('[data-slot="session-status-slot"]')!;
    const actionsEl = sessionBNode.querySelector<HTMLElement>(
      '[data-slot="session-hover-actions"]',
    )!;
    const statusRect = statusEl.getBoundingClientRect();
    const actionsRect = actionsEl.getBoundingClientRect();
    expect(statusRect.width).toBeGreaterThan(0);
    expect(actionsRect.width).toBeGreaterThan(0);
    expect(statusRect.right).toBeLessThanOrEqual(actionsRect.left + 0.5);

    // Switching to "By conversation" groups standalone sessions under "Not in a conversation".
    await screen.getByRole("button", { name: overviewText("Group by conversation") }).click();
    await expect.element(screen.getByText(overviewText("Not in conversation"))).toBeVisible();

    // Switching to Assistants overview shows the idle assistant with "No sessions in period".
    await screen.getByRole("tab", { name: overviewText("Assistants overview") }).click();
    await expect.element(screen.getByText("Research Assistant")).toBeVisible();
    await expect.element(screen.getByText(overviewText("No sessions in period"))).toBeVisible();

    // Switching to Swarm tab mounts SwarmBoardView cleanly.
    await screen.getByRole("tab", { name: overviewText("Swarm collaboration") }).click();
    await expect.element(screen.getByText(overviewText("No swarm boards found"))).toBeVisible();

    // Top-right close button is intentionally removed (navigation returns via the left rail).
    expect(
      screen.container.querySelector(
        `button[aria-label="${overviewText("Close panoramic board")}"]`,
      ),
    ).toBeNull();
  });

  it("fills the available canvas width and collapses more than six subagents", async () => {
    const longSession = makeThread({
      id: ThreadId.make("sess-long"),
      title: `Long session title ${"A".repeat(220)}`,
      updatedAt: "2026-11-28T11:30:00.000Z",
    });
    const subagents = Array.from({ length: 12 }, (_, index) =>
      makeThread({
        id: ThreadId.make(`sub-${index + 1}`),
        title: `Subagent worker ${index + 1} with long description ${"B".repeat(90)}`,
        updatedAt: `2026-11-28T11:${String(10 + index).padStart(2, "0")}:00.000Z`,
        lineage: {
          relationshipToParent: "subagent",
          parentThreadId: longSession.id,
          rootThreadId: longSession.id,
        },
      }),
    );

    using _scenario = setupScenario(
      [makeProject(PROJ_ALPHA, "Glimmer Repo")],
      [longSession, ...subagents],
    );

    await using screen = await render(
      <div className="h-[760px] w-[1680px]">
        <PanoramicFlowView />
      </div>,
    );

    // Session card width is strictly capped (<= 580px) and canvas never stretches horizontally.
    const canvas = screen.container.querySelector<HTMLElement>(
      '[data-slot="panoramic-flow-canvas"]',
    )!;
    const sessionNode = screen.container.querySelector<HTMLElement>(
      `[data-flow-node-id="session:${ENV_ID}:${longSession.id}"]`,
    )!;
    expect(sessionNode.getBoundingClientRect().width).toBeGreaterThan(580);
    expect(canvas.scrollWidth).toBeLessThanOrEqual(canvas.clientWidth + 4);

    // Only 6 subagent capsules are rendered initially, plus the "还有 6 个" toggle button.
    const visibleCapsulesBefore = screen.container.querySelectorAll('[data-flow-node-id^="sub:"]');
    expect(visibleCapsulesBefore).toHaveLength(6);

    const toggleBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="subagents-expand-toggle"]',
    )!;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.textContent).toBe(overviewText("Show {count} more", { count: 6 }));

    // Edges reflect only the 1 group->session + 6 visible session->subagent links initially.
    await vi.waitFor(() => {
      expect(
        screen.container.querySelectorAll('[data-slot="panoramic-flow-edges"] path'),
      ).toHaveLength(7);
    });

    // Clicking the toggle expands all 12 subagents and updates SVG edges to 13.
    await userEvent.click(toggleBtn);
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll('[data-flow-node-id^="sub:"]')).toHaveLength(12);
      expect(toggleBtn.textContent).toBe(overviewText("Show less"));
      expect(
        screen.container.querySelectorAll('[data-slot="panoramic-flow-edges"] path'),
      ).toHaveLength(13);
    });

    // Clicking again collapses back to 6.
    await userEvent.click(toggleBtn);
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll('[data-flow-node-id^="sub:"]')).toHaveLength(6);
    });
  });

  it("highlights parent-to-running-subagent Swarm edges statically without SMIL animations or subtree text mutation reflows", async () => {
    const parentSession = makeThread({
      id: ThreadId.make("sess-parent"),
      title: "Coordinator session",
      updatedAt: "2026-11-28T11:30:00.000Z",
    });
    const runningWorker = makeThread({
      id: ThreadId.make("sub-chat-dev"),
      title: "@chat-dev",
      updatedAt: "2026-11-28T11:31:00.000Z",
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: parentSession.id,
        rootThreadId: parentSession.id,
      },
    });
    const waitingWorker = makeThread({
      id: ThreadId.make("sub-board-dev"),
      title: "@board-dev",
      updatedAt: "2026-11-28T11:31:00.000Z",
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: parentSession.id,
        rootThreadId: parentSession.id,
      },
    });

    mockState.projects = [makeProject(PROJ_ALPHA, "Glimmer Repo")];
    mockState.threads = [parentSession, runningWorker, waitingWorker];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/custom/swarm-boards")) {
          return Response.json({
            scannedAt: "2026-11-28T11:32:00.000Z",
            boards: [
              {
                swarmId: "swarm-live",
                conversationId: "coord-conv",
                title: "Live swarm",
                backend: "local",
                createdAt: null,
                updatedAt: "2026-11-28T11:32:00.000Z",
                goal: null,
                tasks: [],
                threads: [],
                members: [
                  {
                    name: "chat-dev",
                    conversationId: "conv-chat-dev",
                    role: "worker",
                    model: "gpt-6.2-sol",
                    phase: "RUNNING",
                    desiredState: "RUNNING",
                    killed: false,
                    lastReadSeq: 5,
                  },
                  {
                    name: "board-dev",
                    conversationId: "conv-board-dev",
                    role: "worker",
                    model: "gpt-6.2-sol",
                    phase: "WAITING",
                    desiredState: "WAITING",
                    killed: false,
                    lastReadSeq: 5,
                  },
                ],
                messages: [],
                counts: {
                  totalMembers: 2,
                  activeMembers: 2,
                  runningMembers: 1,
                  waitingMembers: 1,
                  killedMembers: 0,
                  messageCount: 0,
                  lastSeq: 5,
                },
                truncatedBoard: false,
                hasPlan: false,
                nativeAvailable: false,
              },
            ],
          });
        }
        return Response.json({
          scannedAt: "2026-11-28T11:32:00.000Z",
          subagents: [],
        });
      }),
    );

    try {
      await using screen = await render(
        <div className="h-[720px] w-[1180px]">
          <PanoramicFlowView />
        </div>,
      );

      const runningEdgeId = `session:${ENV_ID}:${parentSession.id}->sub:${ENV_ID}:${runningWorker.id}`;
      const waitingEdgeId = `session:${ENV_ID}:${parentSession.id}->sub:${ENV_ID}:${waitingWorker.id}`;
      const groupEdgeId = `group:project:${ENV_ID}:${PROJ_ALPHA}->session:${ENV_ID}:${parentSession.id}`;

      await vi.waitFor(() => {
        expect(
          screen.container
            .querySelector(`[data-edge-id="${runningEdgeId}"]`)
            ?.getAttribute("data-edge-running"),
        ).toBe("true");
        expect(
          screen.container
            .querySelector(`[data-edge-id="${groupEdgeId}"]`)
            ?.getAttribute("data-edge-running"),
        ).toBe("true");
        expect(
          screen.container
            .querySelector(`[data-edge-id="${waitingEdgeId}"]`)
            ?.getAttribute("data-edge-running"),
        ).toBe("false");
        const runningEdgePath = screen.container.querySelector<SVGPathElement>(
          `path[data-edge-id="${runningEdgeId}"]`,
        );
        expect(runningEdgePath).not.toBeNull();
        expect(window.getComputedStyle(runningEdgePath!).animationName).toBe("none");
        expect(
          screen.container.querySelectorAll('[data-slot="panoramic-flow-edges"] animateMotion'),
        ).toHaveLength(0);
      });

      // Mutating inner text/nodes inside a card without changing card size must NOT schedule edge measurement or getBoundingClientRect() reflows.
      const cardNode = screen.container.querySelector<HTMLElement>(
        `[data-flow-node-id="session:${ENV_ID}:${parentSession.id}"]`,
      )!;
      const getRectSpy = vi.spyOn(cardNode, "getBoundingClientRect");
      const rafSpy = vi.spyOn(window, "requestAnimationFrame");
      const transientSpan = document.createElement("span");
      transientSpan.textContent = "99";
      transientSpan.style.position = "absolute";
      transientSpan.style.visibility = "hidden";
      cardNode.append(transientSpan);
      transientSpan.textContent = "100";
      transientSpan.remove();

      await Promise.resolve();
      await Promise.resolve();
      expect(rafSpy).not.toHaveBeenCalled();
      expect(getRectSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      mockState.threads = [];
      mockState.projects = [];
    }
  });

  it("renders the compact 2-layer header with inline status pills, filter popover, and active-only swarm badge count", async () => {
    const runningSession = makeThread({
      id: ThreadId.make("sess-live"),
      title: "Live deployment task",
      updatedAt: "2026-11-29T13:55:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-live-2"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude Agent",
        lastError: null,
        updatedAt: "2026-11-29T13:55:00.000Z",
      },
    });
    const doneSession = makeThread({
      id: ThreadId.make("sess-done"),
      title: "Completed cleanup task",
      updatedAt: "2026-11-29T13:40:00.000Z",
    });

    mockState.projects = [makeProject(PROJ_ALPHA, "Glimmer Repo")];
    mockState.threads = [runningSession, doneSession];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/custom/swarm-boards")) {
          return Response.json({
            scannedAt: "2026-11-29T13:59:00.000Z",
            boards: [
              {
                swarmId: "swarm-active",
                conversationId: "conv-a",
                title: "Active team",
                status: "active",
                backend: "local",
                createdAt: null,
                updatedAt: "2026-11-29T13:59:00.000Z",
                goal: null,
                tasks: [],
                threads: [],
                members: [
                  {
                    name: "worker-1",
                    conversationId: "c1",
                    role: "worker",
                    model: "gpt-6.2-sol",
                    phase: "RUNNING",
                    desiredState: "RUNNING",
                    killed: false,
                    lastReadSeq: 1,
                  },
                ],
                messages: [],
                counts: {
                  totalMembers: 1,
                  activeMembers: 1,
                  runningMembers: 1,
                  waitingMembers: 0,
                  killedMembers: 0,
                  messageCount: 0,
                  lastSeq: 1,
                },
                truncatedBoard: false,
                hasPlan: false,
              },
              {
                swarmId: "swarm-done",
                conversationId: "conv-b",
                title: "Old finished team",
                status: "completed",
                backend: "local",
                createdAt: null,
                updatedAt: "2026-11-28T10:00:00.000Z",
                goal: null,
                tasks: [],
                threads: [],
                members: [
                  {
                    name: "coordinator",
                    conversationId: "c2",
                    role: "coordinator",
                    model: null,
                    phase: "WAITING",
                    desiredState: "WAITING",
                    killed: false,
                    lastReadSeq: 2,
                  },
                  {
                    name: "worker-old",
                    conversationId: "c3",
                    role: "worker",
                    model: null,
                    phase: "KILLED",
                    desiredState: "KILLED",
                    killed: true,
                    lastReadSeq: 2,
                  },
                ],
                messages: [],
                counts: {
                  totalMembers: 2,
                  activeMembers: 1,
                  runningMembers: 0,
                  waitingMembers: 1,
                  killedMembers: 1,
                  messageCount: 0,
                  lastSeq: 2,
                },
                truncatedBoard: false,
                hasPlan: false,
              },
            ],
          });
        }
        return Response.json({
          scannedAt: "2026-11-29T13:59:00.000Z",
          subagents: [],
        });
      }),
    );

    try {
      await using screen = await render(
        <div className="h-[720px] w-[1180px]">
          <PanoramicFlowView />
        </div>,
      );

      // Header displays page title, refresh action, and counts only the 1 active swarm (ignoring the completed one).
      await expect
        .element(screen.getByRole("heading", { name: overviewText("Panoramic board") }))
        .toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: overviewText("Refresh board") }))
        .toBeVisible();
      await vi.waitFor(() => {
        const swarmTab =
          screen.container.querySelector<HTMLButtonElement>('[role="tab"]:last-child');
        expect(swarmTab?.textContent).toContain("1");
        expect(swarmTab?.textContent).not.toContain("2");
      });

      // Clicking the inline "In progress" status pill filters down to only the running session.
      await screen
        .getByRole("button", { name: new RegExp(overviewText("KPI in progress")) })
        .click();
      await expect.element(screen.getByText("Live deployment task")).toBeVisible();
      expect(screen.container.textContent).not.toContain("Completed cleanup task");

      // Opening the compact Filters popover reveals agent and archived controls cleanly.
      await screen.getByRole("button", { name: overviewText("Filters") }).click();
      await expect.element(screen.getByText(overviewText("Include archived"))).toBeVisible();

      expect(screen.getByRole("searchbox").all()).toHaveLength(1);
      expect(screen.getByRole("button", { name: overviewText("Filters") }).all()).toHaveLength(1);

      // Archived sessions load only after the user opts in.
      expect(mockState.archivedLoads).not.toContain(true);
      await screen.getByText(overviewText("Include archived")).click();
      await vi.waitFor(() => expect(mockState.archivedLoads.at(-1)).toBe(true));
    } finally {
      vi.unstubAllGlobals();
      mockState.threads = [];
      mockState.projects = [];
    }
  });

  it("stops 8s swarm/subagent polling on non-swarm tabs after initial load and resumes only on the swarm tab", async () => {
    using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const swarmCalls: string[] = [];
    const subagentCalls: string[] = [];
    mockState.projects = [makeProject(PROJ_ALPHA, "Glimmer Repo")];
    mockState.threads = [
      makeThread({
        id: ThreadId.make("sess-quiet"),
        title: "Quiet session",
      }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/custom/swarm-boards")) {
          swarmCalls.push(url);
          return Response.json({
            scannedAt: "2026-11-29T14:00:00.000Z",
            boards: [],
          });
        }
        if (url.includes("/api/custom/subagent-statuses")) {
          subagentCalls.push(url);
          return Response.json({
            scannedAt: "2026-11-29T14:00:00.000Z",
            subagents: [],
          });
        }
        return Response.json({});
      }),
    );

    try {
      using _timers = fakeTimers();
      await using screen = await render(
        <KeepAliveHiddenContext value={false}>
          <div className="h-[720px] w-[1180px]">
            <PanoramicFlowView />
          </div>
        </KeepAliveHiddenContext>,
      );

      // Initial Swarm/subagent enrichment defers past synchronous mount until after requestAnimationFrame.
      expect(swarmCalls).toHaveLength(0);
      expect(subagentCalls).toHaveLength(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(swarmCalls).toHaveLength(1);
      expect(subagentCalls).toHaveLength(1);

      // Staying on the default Sessions tab must not fire 8s polls.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(32_000);
      });
      expect(swarmCalls).toHaveLength(1);
      expect(subagentCalls).toHaveLength(1);

      // Switching to Assistants tab also stays idle without polling.
      const assistantsTab =
        screen.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!;
      await act(async () => {
        assistantsTab.click();
        await vi.advanceTimersByTimeAsync(24_000);
      });
      expect(swarmCalls).toHaveLength(1);
      expect(subagentCalls).toHaveLength(1);

      // Switching to the Swarm tab triggers a fresh fetch (stale > 8s) and starts 8s polling.
      using setInterval = vi.spyOn(window, "setInterval");
      using clearInterval = vi.spyOn(window, "clearInterval");
      const swarmTab = screen.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!;
      await act(async () => {
        swarmTab.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(swarmCalls).toHaveLength(2);
      expect(subagentCalls).toHaveLength(1);
      const pollTimerIndex = setInterval.mock.calls.findIndex(([, delay]) => delay === 8_000);
      expect(pollTimerIndex).toBeGreaterThanOrEqual(0);
      const pollTimer = setInterval.mock.results[pollTimerIndex]?.value;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_100);
      });
      expect(swarmCalls).toHaveLength(3);
      expect(subagentCalls).toHaveLength(1);

      visibility.mockReturnValue("hidden");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(24_000);
      });
      expect(swarmCalls).toHaveLength(3);
      expect(subagentCalls).toHaveLength(1);
      expect(clearInterval).toHaveBeenCalledWith(pollTimer);

      visibility.mockReturnValue("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(swarmCalls).toHaveLength(4);
      expect(subagentCalls).toHaveLength(1);

      // Returning to Sessions stops active polling immediately.
      const sessionsTab = screen.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]!;
      await act(async () => {
        sessionsTab.click();
        await vi.advanceTimersByTimeAsync(24_000);
      });
      expect(swarmCalls).toHaveLength(4);
      expect(subagentCalls).toHaveLength(1);

      // Keep-alive hidden pauses Swarm polling immediately and resumes when shown again.
      await act(async () => {
        swarmTab.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(swarmCalls).toHaveLength(5);
      await screen.rerender(
        <KeepAliveHiddenContext value={true}>
          <div className="h-[720px] w-[1180px]">
            <PanoramicFlowView />
          </div>
        </KeepAliveHiddenContext>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(24_000);
      });
      expect(swarmCalls).toHaveLength(5);
      expect(subagentCalls).toHaveLength(1);

      await screen.rerender(
        <KeepAliveHiddenContext value={false}>
          <div className="h-[720px] w-[1180px]">
            <PanoramicFlowView />
          </div>
        </KeepAliveHiddenContext>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(swarmCalls).toHaveLength(6);
      expect(subagentCalls).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      mockState.threads = [];
      mockState.projects = [];
    }
  });

  it("keeps all header tabs and refresh button clickable with full-height no-drag hit targets in Electron mode across Sessions, Swarm, and Assistants", async () => {
    await page.viewport(1280, 800);
    const previousThemeId = document.documentElement.dataset.themeId;
    document.documentElement.dataset.themeId = "stardust";

    const session = makeThread({
      id: ThreadId.make("sess-electron-tabs"),
      title: "Electron header click target session",
      updatedAt: "2026-11-29T14:00:00.000Z",
    });
    const assistant = makeThread({
      id: ThreadId.make("bot-electron-tabs"),
      title: "Electron Header Assistant",
      latestRun: null,
      latestUserMessageAt: null,
      visibleItemCount: 0,
      assistantProfile: {
        kind: "assistant",
        preset: "research",
        role: "Research",
      },
    });

    using _scenario = setupScenario(
      [makeProject(PROJ_ALPHA, "Glimmer Repo")],
      [session, assistant],
    );

    try {
      await using screen = await render(
        <div className="h-[720px] w-[1180px]">
          <PanoramicFlowView />
        </div>,
      );

      const readAppRegion = (element: Element) =>
        window.getComputedStyle(element).getPropertyValue("-webkit-app-region").trim();

      const header = screen.container.querySelector<HTMLElement>("[data-page-top-bar]")!;
      expect(header).not.toBeNull();
      expect(header.classList.contains("drag-region")).toBe(true);
      expect(readAppRegion(header)).toBe("drag");

      const headerRect = header.getBoundingClientRect();
      const tablist = header.querySelector<HTMLElement>('[role="tablist"]')!;
      expect(tablist).not.toBeNull();
      expect(readAppRegion(tablist)).toBe("no-drag");
      const tablistRect = tablist.getBoundingClientRect();
      expect(tablistRect.top).toBeLessThanOrEqual(headerRect.top + 1);
      expect(tablistRect.bottom).toBeGreaterThanOrEqual(headerRect.bottom - 1);

      const sessionsTab = screen
        .getByRole("tab", {
          name: overviewText("Sessions overview"),
        })
        .element() as HTMLButtonElement;
      const assistantsTab = screen
        .getByRole("tab", {
          name: overviewText("Assistants overview"),
        })
        .element() as HTMLButtonElement;
      const swarmTab = screen
        .getByRole("tab", {
          name: new RegExp(overviewText("Swarm collaboration")),
        })
        .element() as HTMLButtonElement;
      const refreshButton = screen
        .getByRole("button", {
          name: overviewText("Refresh board"),
        })
        .element() as HTMLButtonElement;

      const rightActions = refreshButton.parentElement!;
      expect(readAppRegion(rightActions)).toBe("no-drag");
      const rightActionsRect = rightActions.getBoundingClientRect();
      expect(rightActionsRect.top).toBeLessThanOrEqual(headerRect.top + 1);
      expect(rightActionsRect.bottom).toBeGreaterThanOrEqual(headerRect.bottom - 1);

      const assertHitTargetAndNoDrag = (button: HTMLButtonElement) => {
        expect(readAppRegion(button)).toBe("no-drag");
        const rect = button.getBoundingClientRect();
        expect(rect.width).toBeGreaterThan(0);
        expect(rect.height).toBeGreaterThan(0);
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const hits = document.elementsFromPoint(cx, cy);
        expect(hits[0] === button || button.contains(hits[0]!)).toBe(true);
      };

      for (const tab of [sessionsTab, assistantsTab, swarmTab]) {
        assertHitTargetAndNoDrag(tab);
        // Verify top and bottom edges of the header above/below each tab remain no-drag (no HTCAPTION strip).
        const rect = tab.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        for (const edgeY of [headerRect.top + 2, headerRect.bottom - 2]) {
          const edgeHit = document.elementsFromPoint(cx, edgeY)[0];
          expect(edgeHit).not.toBeNull();
          expect(readAppRegion(edgeHit!)).toBe("no-drag");
        }
      }
      assertHitTargetAndNoDrag(refreshButton);

      // Walk Sessions -> Swarm -> Assistants -> Sessions and verify tabs remain unobstructed while Swarm is active.
      expect(sessionsTab.getAttribute("aria-selected")).toBe("true");
      await expect.element(screen.getByText("Electron header click target session")).toBeVisible();

      await userEvent.click(swarmTab);
      expect(swarmTab.getAttribute("aria-selected")).toBe("true");
      await expect.element(screen.getByText(overviewText("No swarm boards found"))).toBeVisible();
      assertHitTargetAndNoDrag(sessionsTab);
      assertHitTargetAndNoDrag(assistantsTab);
      assertHitTargetAndNoDrag(swarmTab);
      await expect
        .element(screen.getByRole("button", { name: overviewText("Swarm refresh"), exact: true }))
        .toBeVisible();
      expect(
        screen.container.querySelector('header button[aria-label="Refresh board"]'),
      ).toBeNull();

      await userEvent.click(assistantsTab);
      expect(assistantsTab.getAttribute("aria-selected")).toBe("true");
      await expect.element(screen.getByText("Electron Header Assistant")).toBeVisible();

      await userEvent.click(sessionsTab);
      expect(sessionsTab.getAttribute("aria-selected")).toBe("true");
      await expect.element(screen.getByText("Electron header click target session")).toBeVisible();
    } finally {
      if (previousThemeId === undefined) {
        delete document.documentElement.dataset.themeId;
      } else {
        document.documentElement.dataset.themeId = previousThemeId;
      }
    }
  });

  it("fits the 3-column sessions and assistants canvases inside a 956px desktop viewport at 17px root font-size without horizontal overflow and uses compact <=14px card titles", async () => {
    await page.viewport(956, 760);
    const previousRootFontSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "17px";

    const parentSession = makeThread({
      id: ThreadId.make("sess-compact-956"),
      title:
        "Audit panoramic flow density and responsive track widths across desktop windows without clipping subagents",
      updatedAt: "2026-11-29T14:20:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-compact-956"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude Agent",
        lastError: null,
        updatedAt: "2026-11-29T14:20:00.000Z",
      },
    });
    const subagentWorker = makeThread({
      id: ThreadId.make("sub-compact-956"),
      title: "Verify right-column subagent capsule stays inside 956px viewport",
      updatedAt: "2026-11-29T14:21:00.000Z",
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: parentSession.id,
        rootThreadId: parentSession.id,
      },
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
      },
    });
    const assistantStub = makeThread({
      id: ThreadId.make("bot-compact-956"),
      title: "Research Planner Assistant",
      updatedAt: "2026-11-29T14:10:00.000Z",
      assistantProfile: {
        kind: "assistant",
        preset: "research",
        role: "Research",
      },
    });
    const delegatedSession = makeThread({
      id: ThreadId.make("sess-assistant-956"),
      title: "Delegated architecture verification task",
      updatedAt: "2026-11-29T14:12:00.000Z",
      delegatedFrom: {
        assistantThreadId: assistantStub.id,
        environmentId: ENV_ID,
      } as unknown as EnvironmentThreadShell["delegatedFrom"],
    });

    using _scenario = setupScenario(
      [makeProject(PROJ_ALPHA, "Glimmer Repo")],
      [parentSession, subagentWorker, assistantStub, delegatedSession],
    );

    try {
      await using screen = await render(
        <div className="h-[760px] w-[956px]">
          <PanoramicFlowView />
        </div>,
      );

      await expect.element(screen.getByText(parentSession.title)).toBeVisible();
      await expect.element(screen.getByText(subagentWorker.title)).toBeVisible();

      const sessionsCanvas = screen.container.querySelector<HTMLElement>(
        '[data-slot="panoramic-flow-canvas"]',
      )!;
      expect(sessionsCanvas).not.toBeNull();
      expect(sessionsCanvas.dataset.mobileView).toBeUndefined();
      expect(sessionsCanvas.scrollWidth).toBeLessThanOrEqual(sessionsCanvas.clientWidth + 2);

      const canvasRect = sessionsCanvas.getBoundingClientRect();
      const subagentCard = screen.container.querySelector<HTMLElement>(
        `[data-flow-node-id="sub:${ENV_ID}:${subagentWorker.id}"]`,
      )!;
      expect(subagentCard).not.toBeNull();
      expect(subagentCard.getBoundingClientRect().right).toBeLessThanOrEqual(canvasRect.right + 2);

      const sessionTitleButton = screen.container.querySelector<HTMLButtonElement>(
        `[data-flow-node-id="session:${ENV_ID}:${parentSession.id}"] button`,
      )!;
      expect(
        Number.parseFloat(window.getComputedStyle(sessionTitleButton).fontSize),
      ).toBeLessThanOrEqual(14);

      const groupTitleEl = screen.getByText("Glimmer Repo").element();
      expect(Number.parseFloat(window.getComputedStyle(groupTitleEl).fontSize)).toBeLessThanOrEqual(
        14,
      );

      const pageHeading = screen.container.querySelector<HTMLElement>("h1")!;
      expect(Number.parseFloat(window.getComputedStyle(pageHeading).fontSize)).toBeLessThanOrEqual(
        14,
      );

      // Verify Assistants 3-column canvas also fits cleanly without horizontal overflow at 956px.
      await screen.getByRole("tab", { name: overviewText("Assistants overview") }).click();
      await expect.element(screen.getByText("Research Planner Assistant").first()).toBeVisible();

      const assistantsCanvas = screen.container.querySelector<HTMLElement>(
        '[data-slot="panoramic-flow-canvas"]',
      )!;
      expect(assistantsCanvas).not.toBeNull();
      expect(assistantsCanvas.dataset.mobileView).toBeUndefined();
      expect(assistantsCanvas.scrollWidth).toBeLessThanOrEqual(assistantsCanvas.clientWidth + 2);

      const assistantTitleEl = screen.getByText("Research Planner Assistant").first().element();
      expect(
        Number.parseFloat(window.getComputedStyle(assistantTitleEl).fontSize),
      ).toBeLessThanOrEqual(14);
    } finally {
      document.documentElement.style.fontSize = previousRootFontSize;
      await page.viewport(1280, 800);
    }
  });
});
