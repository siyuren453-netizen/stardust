import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import {
  SwarmBoardView,
  collectSwarmNativeTheme,
  type SwarmBoardSummaryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";

vi.mock("../state/entities", { spy: true });

const clipboardWrites = vi.hoisted(() => [] as string[]);

vi.mock("../hooks/useCopyToClipboard", () => ({
  writeTextToClipboard: async (value: string) => {
    clipboardWrites.push(value);
    return true;
  },
}));

const ROOT_KEY = "0123456789abcdef";

function makeBoard(overrides: Partial<SwarmBoardSummaryData> = {}): SwarmBoardSummaryData {
  return {
    swarmId: "swarm-1",
    conversationId: "brain-1",
    status: "active",
    title: "Native swarm room",
    backend: "local",
    createdAt: null,
    updatedAt: "2026-11-28T10:00:00.000Z",
    goal: { title: "Classic goal banner title", line: "" },
    tasks: [],
    threads: [],
    members: [],
    messages: [],
    counts: {
      totalMembers: 2,
      activeMembers: 2,
      runningMembers: 1,
      waitingMembers: 1,
      killedMembers: 0,
      totalWorkers: 1,
      activeWorkers: 1,
      runningWorkers: 1,
      messageCount: 0,
      lastSeq: 0,
    },
    truncatedBoard: false,
    hasPlan: false,
    rootKey: ROOT_KEY,
    nativeAvailable: true,
    ...overrides,
  };
}

function payloadOf(...boards: SwarmBoardSummaryData[]): SwarmBoardsPayload {
  return { scannedAt: "2026-11-28T10:00:00.000Z", boards };
}

function stubNativeFetch(ticketStatus: () => number) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/api/custom/swarm-native/ticket")) {
        const status = ticketStatus();
        return status === 200
          ? Response.json({ ticket: "tick-1", expiresAt: "2026-11-28T12:00:00.000Z" })
          : Response.json({ error: "Native board missing" }, { status });
      }
      return Response.json({ swarm: "brain-1" });
    }),
  );
  return {
    calls,
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      clipboardWrites.length = 0;
    },
  };
}

function renderView(payload: SwarmBoardsPayload) {
  return render(
    <div className="flex h-[640px] flex-col">
      <SwarmBoardView
        payload={payload}
        loading={false}
        error={null}
        autoRefresh={false}
        onAutoRefreshChange={() => undefined}
        onRefresh={() => undefined}
        nowMs={Date.parse("2026-11-28T10:01:00.000Z")}
      />
    </div>,
  );
}

describe("SwarmBoardView native board", () => {
  it("embeds the sandboxed native board with a ticket and forwards conversation requests", async () => {
    using fetchStub = stubNativeFetch(() => 200);
    const calls = fetchStub.calls;
    await using screen = await renderView(payloadOf(makeBoard()));

    await vi.waitFor(() => {
      expect(screen.container.querySelector("iframe")).not.toBeNull();
    });
    const iframe = screen.container.querySelector("iframe")!;
    const src = new URL(iframe.src);
    expect(src.pathname).toBe(`/api/custom/swarm-native/${ROOT_KEY}/`);
    expect(src.searchParams.get("conversationId")).toBe("brain-1");
    expect(src.searchParams.get("token")).toBe("tick-1");
    expect(iframe.getAttribute("sandbox")).toContain("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(calls[0]).toBe("POST /api/custom/swarm-native/ticket");
    expect(calls[1]).toContain(`/api/custom/swarm-native/${ROOT_KEY}/api/swarm?`);
    expect(calls[1]).toContain("token=tick-1");
    expect(screen.container.textContent).not.toContain("Classic goal banner title");
    expect(screen.container.textContent).toContain("Native swarm room");

    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "glimmer-swarm-toggle-conversation", conversationId: "ignored" },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "glimmer-swarm-toggle-conversation", conversationId: "worker-conv" },
        source: iframe.contentWindow,
      }),
    );
    await vi.waitFor(() => {
      expect(clipboardWrites).toEqual(["worker-conv"]);
    });

    await screen.getByRole("button", { name: "Classic view" }).click();
    await expect.element(screen.getByText("Classic goal banner title")).toBeVisible();
    expect(screen.container.querySelector("iframe")).toBeNull();
    await screen.getByRole("button", { name: "Native board" }).click();
    await vi.waitFor(() => {
      expect(screen.container.querySelector("iframe")).not.toBeNull();
    });
  });

  it("falls back to the classic view when the native board cannot open and retries on demand", async () => {
    let ticketStatus = 404;
    using _fetchStub = stubNativeFetch(() => ticketStatus);
    await using screen = await renderView(payloadOf(makeBoard()));

    await expect.element(screen.getByText("Classic goal banner title")).toBeVisible();
    await expect.element(screen.getByText(/Native board missing/)).toBeVisible();
    expect(screen.container.querySelector("iframe")).toBeNull();

    ticketStatus = 200;
    await screen.getByRole("button", { name: "Retry native board" }).click();
    await vi.waitFor(() => {
      expect(screen.container.querySelector("iframe")).not.toBeNull();
    });
  });

  it("keeps the classic view without requesting a ticket when no native board is installed", async () => {
    using fetchStub = stubNativeFetch(() => 200);
    await using screen = await renderView(
      payloadOf(makeBoard({ nativeAvailable: false }), makeBoard({ swarmId: "swarm-2" })),
    );

    await expect.element(screen.getByText("Classic goal banner title")).toBeVisible();
    expect(screen.container.querySelector("iframe")).toBeNull();
    expect(screen.container.textContent).not.toContain("Native board");
    expect(fetchStub.calls).toEqual([]);
  });

  it("locks initial selection onto preferredSwarmId when provided", async () => {
    using _fetchStub = stubNativeFetch(() => 200);
    await using screen = await render(
      <div className="flex h-[640px] flex-col">
        <SwarmBoardView
          preferredSwarmId="swarm-target"
          payload={payloadOf(
            makeBoard({
              swarmId: "swarm-first",
              title: "First swarm",
              goal: { title: "First goal title", line: "" },
              nativeAvailable: false,
            }),
            makeBoard({
              swarmId: "swarm-target",
              title: "Target swarm",
              goal: { title: "Locked target goal", line: "" },
              nativeAvailable: false,
            }),
          )}
          loading={false}
          error={null}
          autoRefresh={false}
          onAutoRefreshChange={() => undefined}
          onRefresh={() => undefined}
          nowMs={Date.parse("2026-11-28T10:01:00.000Z")}
        />
      </div>,
    );

    await expect.element(screen.getByText("Locked target goal")).toBeVisible();
    expect(screen.container.textContent).not.toContain("First goal title");
  });

  it("resolves host theme tokens to sRGB for the native board", () => {
    const { theme, cssVariables } = collectSwarmNativeTheme();
    expect(theme).toBe(document.documentElement.classList.contains("dark") ? "dark" : "light");
    expect(cssVariables["--background"]).toMatch(/^rgba?\(\d+, \d+, \d+/);
    expect(cssVariables["--foreground"]).toMatch(/^rgba?\(\d+, \d+, \d+/);
    expect(cssVariables["--primary"]).toMatch(/^rgba?\(\d+, \d+, \d+/);
    expect(cssVariables["--font-family"]?.length).toBeGreaterThan(0);
  });

  it("shows a clean empty active state and collapses completed swarms into History by default", async () => {
    using fetchStub = stubNativeFetch(() => 200);
    const completedBoard = makeBoard({
      swarmId: "swarm-old-1",
      status: "completed",
      title: "Finished historical swarm",
      goal: { title: "Old completed goal", line: "" },
      nativeAvailable: true,
      counts: {
        totalMembers: 4,
        activeMembers: 0,
        runningMembers: 0,
        waitingMembers: 0,
        killedMembers: 4,
        totalWorkers: 3,
        activeWorkers: 0,
        runningWorkers: 0,
        messageCount: 12,
        lastSeq: 12,
      },
    });
    // Also verify legacy payload without status field where all workers are killed and only coordinator remains waiting.
    const legacyZombieBoard = makeBoard({
      swarmId: "swarm-zombie-2",
      status: undefined,
      title: "Legacy zombie swarm",
      goal: { title: "Zombie goal", line: "" },
      nativeAvailable: false,
      members: [
        {
          name: "coordinator",
          conversationId: "c-coord",
          role: "coordinator",
          model: null,
          phase: "WAITING",
          desiredState: "WAITING",
          killed: false,
          lastReadSeq: 5,
        },
        {
          name: "worker-1",
          conversationId: "c-w1",
          role: "worker",
          model: null,
          phase: "KILLED",
          desiredState: "KILLED",
          killed: true,
          lastReadSeq: 5,
        },
      ],
      counts: {
        totalMembers: 2,
        activeMembers: 1,
        runningMembers: 0,
        waitingMembers: 1,
        killedMembers: 1,
        messageCount: 5,
        lastSeq: 5,
      },
    });

    await using screen = await renderView(payloadOf(completedBoard, legacyZombieBoard));

    expect(screen.container.querySelector('[data-slot="swarm-no-active-empty"]')).not.toBeNull();
    expect(screen.container.querySelector("iframe")).toBeNull();
    expect(fetchStub.calls).toEqual([]);
    expect(screen.container.textContent).not.toContain("Old completed goal");

    const toggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="swarm-history-toggle"]',
    )!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.container.querySelectorAll('[data-slot="swarm-history-item"]')).toHaveLength(0);

    await toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const items = screen.container.querySelectorAll<HTMLButtonElement>(
      '[data-slot="swarm-history-item"]',
    );
    expect(items).toHaveLength(2);

    // Clicking the legacy zombie history item opens its details on demand.
    await items[1]!.click();
    await expect.element(screen.getByText("Zombie goal")).toBeVisible();
    expect(
      screen.container.querySelector('[data-slot="swarm-history-detail-banner"]'),
    ).not.toBeNull();
  });

  it("displays active swarms immediately while keeping completed swarms collapsed in History", async () => {
    using _fetchStub = stubNativeFetch(() => 200);
    const liveBoard = makeBoard({
      swarmId: "swarm-live",
      status: "active",
      title: "Live active swarm",
      goal: { title: "Live goal title", line: "" },
      nativeAvailable: false,
    });
    const completedBoard = makeBoard({
      swarmId: "swarm-done",
      status: "completed",
      title: "Completed swarm",
      goal: { title: "Completed goal title", line: "" },
      nativeAvailable: false,
      counts: {
        totalMembers: 3,
        activeMembers: 0,
        runningMembers: 0,
        waitingMembers: 0,
        killedMembers: 3,
        totalWorkers: 2,
        activeWorkers: 0,
        runningWorkers: 0,
        messageCount: 9,
        lastSeq: 9,
      },
    });

    await using screen = await renderView(payloadOf(liveBoard, completedBoard));

    await expect.element(screen.getByText("Live goal title")).toBeVisible();
    expect(screen.container.querySelectorAll('[data-slot="swarm-active-item"]')).toHaveLength(1);
    const historyToggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="swarm-history-toggle"]',
    )!;
    expect(historyToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.container.querySelectorAll('[data-slot="swarm-history-item"]')).toHaveLength(0);

    await historyToggle.click();
    const historyItems = screen.container.querySelectorAll<HTMLButtonElement>(
      '[data-slot="swarm-history-item"]',
    );
    expect(historyItems).toHaveLength(1);
    await historyItems[0]!.click();
    await expect.element(screen.getByText("Completed goal title")).toBeVisible();
  });

  it("displays owning project names in active and historical swarm lists", async () => {
    using _fetchStub = stubNativeFetch(() => 200);
    const envId = EnvironmentId.make("local");
    const alphaProject: Project = {
      id: ProjectId.make("proj-alpha"),
      environmentId: envId,
      title: "Alpha Core",
      workspaceRoot: "/work/alpha",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    const betaProject: Project = {
      id: ProjectId.make("proj-beta"),
      environmentId: envId,
      title: "Beta Web",
      workspaceRoot: "/work/beta",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    using _restore = {
      [Symbol.dispose]: () => {
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    vi.mocked(useProjects).mockReturnValue([alphaProject, betaProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: envId,
        projectId: alphaProject.id,
        id: ThreadId.make("conv-alpha-live"),
        title: "Alpha swarm host",
      }),
      makeThreadFixture({
        environmentId: envId,
        projectId: betaProject.id,
        id: ThreadId.make("conv-beta-done"),
        title: "Beta swarm host",
      }),
    ]);

    const liveBoard = makeBoard({
      environmentId: envId,
      swarmId: "swarm-alpha",
      conversationId: "conv-alpha-live",
      status: "active",
      title: "Alpha live swarm",
      nativeAvailable: false,
    });
    const completedBoard = makeBoard({
      environmentId: envId,
      swarmId: "swarm-beta",
      conversationId: "conv-beta-done",
      status: "completed",
      title: "Beta completed swarm",
      nativeAvailable: false,
      counts: {
        totalMembers: 3,
        activeMembers: 0,
        runningMembers: 0,
        waitingMembers: 0,
        killedMembers: 3,
        totalWorkers: 2,
        activeWorkers: 0,
        runningWorkers: 0,
        messageCount: 6,
        lastSeq: 6,
      },
    });

    await using screen = await renderView(payloadOf(liveBoard, completedBoard));
    const activeItem = screen.container.querySelector('[data-slot="swarm-active-item"]')!;
    expect(activeItem.querySelector('[data-slot="swarm-item-project"]')?.textContent).toBe(
      "Alpha Core",
    );

    const historyToggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="swarm-history-toggle"]',
    )!;
    await historyToggle.click();
    const historyItem = screen.container.querySelector('[data-slot="swarm-history-item"]')!;
    expect(historyItem.querySelector('[data-slot="swarm-item-project"]')?.textContent).toBe(
      "Beta Web",
    );
  });
});
