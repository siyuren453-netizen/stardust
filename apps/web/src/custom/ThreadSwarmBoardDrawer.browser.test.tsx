import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, fakeTimers, render } from "../../test/render";
import { overviewText } from "./i18n/overviewText";
import type { SwarmBoardSummaryData, SwarmBoardsPayload } from "./SwarmBoardView";
import { ThreadSwarmBoardDrawer, resolveThreadSwarmBoard } from "./ThreadSwarmBoardDrawer";

function makeBoard(overrides: Partial<SwarmBoardSummaryData> = {}): SwarmBoardSummaryData {
  return {
    swarmId: "swarm-1",
    conversationId: "conv-coord-1",
    status: "active",
    title: "Mobile polish swarm",
    backend: "local",
    createdAt: "2026-11-29T08:00:00.000Z",
    updatedAt: "2026-11-29T08:10:00.000Z",
    goal: { title: "Ship mobile and web upgrades", line: "Parallel execution across 4 workers" },
    tasks: [{ id: "T1", description: "Animate running panoramic edges" }],
    threads: [
      {
        id: "group-web",
        title: "Web upgrades",
        goal: "Panoramic flow + in-thread Swarm drawer",
        tasks: ["T1"],
      },
    ],
    members: [
      {
        name: "coordinator",
        conversationId: "conv-coord-1",
        role: "coordinator",
        model: "claude-opus-4-6",
        phase: "WAITING",
        desiredState: "WAITING",
        killed: false,
        lastReadSeq: 14,
      },
      {
        name: "web-swarm-dev",
        conversationId: "conv-worker-web",
        role: "worker",
        model: "gemini-pro-orchestrator-neon",
        phase: "RUNNING",
        desiredState: "RUNNING",
        killed: false,
        lastReadSeq: 14,
      },
      {
        name: "chat-dev",
        conversationId: "conv-worker-chat",
        role: "worker",
        model: "gpt-6.2-sol",
        phase: "RUNNING",
        desiredState: "RUNNING",
        killed: false,
        lastReadSeq: 14,
      },
    ],
    messages: [
      {
        seq: 13,
        agent: "coordinator",
        text: "Build live running edges and in-thread swarm drawer",
        time: "2026-11-29 17:24:24",
        kind: "brief",
      },
    ],
    counts: {
      totalMembers: 3,
      activeMembers: 3,
      runningMembers: 2,
      waitingMembers: 1,
      killedMembers: 0,
      messageCount: 1,
      lastSeq: 14,
    },
    truncatedBoard: false,
    hasPlan: true,
    nativeAvailable: false,
    ...overrides,
  };
}

function stubBoardsFetch(responder: (url: string) => SwarmBoardsPayload) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/api/custom/swarm-boards")) {
        return new Response(null, { status: 404 });
      }
      calls.push(url);
      return Response.json(responder(url));
    }),
  );
  return {
    calls,
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
    },
  };
}

describe("ThreadSwarmBoardDrawer", () => {
  it("prioritizes thread-matched Swarm boards over unrelated running boards and returns null when idle", () => {
    const otherRunning = makeBoard({
      swarmId: "swarm-other",
      conversationId: "conv-other",
      updatedAt: "2026-11-29T08:20:00.000Z",
      counts: {
        totalMembers: 2,
        activeMembers: 2,
        runningMembers: 2,
        waitingMembers: 0,
        killedMembers: 0,
        messageCount: 1,
        lastSeq: 5,
      },
    });
    const matchedWaiting = makeBoard({
      swarmId: "swarm-mine",
      conversationId: "conv-mine",
      members: [
        {
          name: "web-swarm-dev",
          conversationId: "conv-worker-mine",
          role: "worker",
          model: "gemini",
          phase: "WAITING",
          desiredState: "WAITING",
          killed: false,
          lastReadSeq: 4,
        },
      ],
      counts: {
        totalMembers: 1,
        activeMembers: 1,
        runningMembers: 0,
        waitingMembers: 1,
        killedMembers: 0,
        messageCount: 1,
        lastSeq: 4,
      },
    });

    // Direct match by member conversationId wins even when another swarm has running members.
    expect(resolveThreadSwarmBoard([otherRunning, matchedWaiting], ["conv-worker-mine"])).toEqual({
      board: matchedWaiting,
      matchKind: "thread",
    });

    // Unrelated thread falls back to actively running Swarm.
    expect(resolveThreadSwarmBoard([otherRunning, matchedWaiting], ["conv-unrelated"])).toEqual({
      board: otherRunning,
      matchKind: "active",
    });

    // No direct match and no running members -> hides cleanly.
    expect(resolveThreadSwarmBoard([matchedWaiting], ["conv-unrelated"])).toBeNull();

    // Completed board matching the current thread must NOT show in the header pill.
    const completedMatched = makeBoard({
      swarmId: "swarm-done-mine",
      conversationId: "conv-mine",
      status: "completed",
      counts: {
        totalMembers: 3,
        activeMembers: 0,
        runningMembers: 0,
        waitingMembers: 0,
        killedMembers: 3,
        totalWorkers: 2,
        activeWorkers: 0,
        runningWorkers: 0,
        messageCount: 10,
        lastSeq: 10,
      },
    });
    expect(resolveThreadSwarmBoard([completedMatched], ["conv-mine"])).toBeNull();

    // Legacy zombie board (all workers killed, residual unkilled coordinator, no status field) must also hide.
    const legacyZombie = makeBoard({
      swarmId: "swarm-zombie",
      conversationId: "conv-zombie",
      status: undefined,
      members: [
        {
          name: "coordinator",
          conversationId: "conv-zombie",
          role: "coordinator",
          model: "claude",
          phase: "WAITING",
          desiredState: "WAITING",
          killed: false,
          lastReadSeq: 9,
        },
        {
          name: "worker-1",
          conversationId: "conv-w1",
          role: "worker",
          model: "gpt",
          phase: "KILLED",
          desiredState: "KILLED",
          killed: true,
          lastReadSeq: 9,
        },
      ],
      counts: {
        totalMembers: 2,
        activeMembers: 1,
        runningMembers: 0,
        waitingMembers: 1,
        killedMembers: 1,
        messageCount: 9,
        lastSeq: 9,
      },
    });
    expect(resolveThreadSwarmBoard([legacyZombie], ["conv-zombie"])).toBeNull();
  });

  it("hides the header pill when only completed swarms match the thread", async () => {
    const completedBoard = makeBoard({
      swarmId: "swarm-completed",
      conversationId: "conv-history-thread",
      status: "completed",
      counts: {
        totalMembers: 4,
        activeMembers: 0,
        runningMembers: 0,
        waitingMembers: 0,
        killedMembers: 4,
        totalWorkers: 3,
        activeWorkers: 0,
        runningWorkers: 0,
        messageCount: 8,
        lastSeq: 8,
      },
    });
    using fetchStub = stubBoardsFetch(() => ({
      scannedAt: "2026-11-29T08:15:00.000Z",
      boards: [completedBoard],
    }));

    await using screen = await render(
      <ThreadSwarmBoardDrawer
        environmentId={EnvironmentId.make("env-local")}
        candidateIds={["conv-history-thread"]}
      />,
    );

    await vi.waitFor(() => {
      expect(fetchStub.calls.length).toBeGreaterThanOrEqual(1);
    });
    expect(fetchStub.calls[0]).toContain("activeOnly=1");
    expect(screen.container.querySelector('[data-slot="thread-swarm-trigger"]')).toBeNull();
  });

  it("hides quietly when no Swarm matches or runs", async () => {
    using _fetch = stubBoardsFetch(() => ({
      scannedAt: "2026-11-29T08:15:00.000Z",
      boards: [],
    }));

    await using screen = await render(
      <ThreadSwarmBoardDrawer
        environmentId={EnvironmentId.make("env-local")}
        candidateIds={["thread-idle"]}
      />,
    );

    await vi.waitFor(() => {
      expect(_fetch.calls.length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.container.querySelector('[data-slot="thread-swarm-trigger"]')).toBeNull();
  });

  it("shows a live running pill and opens the embedded SwarmBoardView locked to the current thread's Swarm", async () => {
    const unrelatedBoard = makeBoard({
      swarmId: "swarm-unrelated",
      conversationId: "conv-other",
      title: "Unrelated room",
      goal: { title: "Unrelated goal", line: "" },
    });
    const currentThreadBoard = makeBoard({
      swarmId: "swarm-current",
      conversationId: "conv-current-thread",
      title: "Current thread swarm",
      goal: { title: "Upgrade web panoramic canvas and drawer", line: "Live team progress" },
    });
    using fetchStub = stubBoardsFetch(() => ({
      scannedAt: "2026-11-29T08:15:00.000Z",
      boards: [unrelatedBoard, currentThreadBoard],
    }));

    await using screen = await render(
      <ThreadSwarmBoardDrawer
        environmentId={EnvironmentId.make("env-local")}
        candidateIds={["thread-app-id", "conv-current-thread"]}
      />,
    );

    const expectedPillText = overviewText("Swarm drawer pill running {count}", { count: 2 });
    await vi.waitFor(() => {
      const trigger = screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="thread-swarm-trigger"]',
      );
      expect(trigger).not.toBeNull();
      expect(trigger?.dataset.swarmId).toBe("swarm-current");
      expect(trigger?.dataset.swarmMatch).toBe("thread");
      expect(trigger?.dataset.swarmRunning).toBe("true");
      expect(trigger?.textContent).toContain(expectedPillText);
      expect(trigger?.querySelector(".panoramic-dot-ping")).not.toBeNull();
    });

    // Clicking opens the slide-out drawer locked onto the matched Swarm board and fetches full tail.
    const countBeforeOpen = fetchStub.calls.length;
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-slot="thread-swarm-trigger"]')!,
    );

    await vi.waitFor(() => {
      const drawer = document.querySelector('[data-slot="thread-swarm-drawer"]');
      expect(drawer).not.toBeNull();
      expect(drawer?.textContent).toContain("Current thread swarm");
      expect(drawer?.textContent).toContain("Upgrade web panoramic canvas and drawer");
      expect(drawer?.textContent).toContain("web-swarm-dev");
      expect(drawer?.textContent).not.toContain("Unrelated goal");
      expect(fetchStub.calls.length).toBeGreaterThan(countBeforeOpen);
      expect(fetchStub.calls.at(-1)).toContain("boardTail=60");
    });

    // Closing returns cleanly to the conversation without removing the trigger pill.
    const closeButton = document.querySelector<HTMLButtonElement>(
      `[aria-label="${overviewText("Close thread swarm board")}"]`,
    )!;
    await userEvent.click(closeButton);

    await vi.waitFor(() => {
      expect(document.querySelector('[data-slot="thread-swarm-drawer"]')).toBeNull();
    });
    expect(screen.container.querySelector('[data-slot="thread-swarm-trigger"]')).not.toBeNull();
  });

  it("pauses polling while document is hidden and fetches once visible again", async () => {
    let visibility: DocumentVisibilityState = "hidden";
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "visibilityState",
    );
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });

    using fetchStub = stubBoardsFetch(() => ({
      scannedAt: "2026-11-29T08:15:00.000Z",
      boards: [makeBoard()],
    }));

    try {
      let screen: Awaited<ReturnType<typeof render>> | null = null;
      try {
        {
          using _timers = fakeTimers();
          screen = await render(
            <ThreadSwarmBoardDrawer
              environmentId={EnvironmentId.make("env-local")}
              candidateIds={["conv-coord-1"]}
            />,
          );

          // Should stay silent across a full poll cycle while page is hidden.
          await act(async () => {
            await vi.advanceTimersByTimeAsync(15_000);
          });
          expect(fetchStub.calls).toHaveLength(0);
          expect(screen.container.querySelector('[data-slot="thread-swarm-trigger"]')).toBeNull();
        }

        // Returning to visible triggers fetch and reveals the capsule button.
        visibility = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.waitFor(() => {
          expect(fetchStub.calls).toHaveLength(1);
          expect(
            screen?.container.querySelector('[data-slot="thread-swarm-trigger"]'),
          ).not.toBeNull();
        });
      } finally {
        await screen?.[Symbol.asyncDispose]();
      }
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document, "visibilityState", originalDescriptor);
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  it("shares a single poller per environment across multiple mounted panes and backs off to 30s when idle", async () => {
    let returnActiveBoard = true;
    using fetchStub = stubBoardsFetch(() => ({
      scannedAt: "2026-11-29T08:15:00.000Z",
      boards: returnActiveBoard ? [makeBoard()] : [],
    }));

    using _timers = fakeTimers();
    const envId = EnvironmentId.make("env-shared-test");
    await using screen = await render(
      <div>
        <ThreadSwarmBoardDrawer environmentId={envId} candidateIds={["conv-coord-1"]} />
        <ThreadSwarmBoardDrawer environmentId={envId} candidateIds={["conv-worker-web"]} />
        <ThreadSwarmBoardDrawer environmentId={envId} candidateIds={["conv-unrelated"]} />
      </div>,
    );

    // Flush initial shared fetch across all three mounted drawers.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchStub.calls).toEqual([expect.stringContaining("/api/custom/swarm-boards")]);
    expect(screen.container.querySelectorAll('[data-slot="thread-swarm-trigger"]')).toHaveLength(3);

    // Active closed polling stays at 12s and sends only 1 request for all 3 drawers.
    returnActiveBoard = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_500);
    });
    expect(fetchStub.calls).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(fetchStub.calls).toHaveLength(2);
    expect(screen.container.querySelectorAll('[data-slot="thread-swarm-trigger"]')).toHaveLength(0);

    // With no active Swarm, polling automatically backs off to 30s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(fetchStub.calls).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
    });
    expect(fetchStub.calls).toHaveLength(3);
  });
});
