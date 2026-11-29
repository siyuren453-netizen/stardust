import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
import {
  SwarmBoardView,
  collectSwarmNativeTheme,
  type SwarmBoardSummaryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";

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
      totalMembers: 0,
      activeMembers: 0,
      runningMembers: 0,
      waitingMembers: 0,
      killedMembers: 0,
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
});
