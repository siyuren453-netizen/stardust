import { RelayConnectionTarget, type PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readCustomLocale, syncCustomLocale } from "../i18n/customLocale";
import type { SwarmBoardSummaryData, SwarmBoardsPayload } from "./SwarmBoardView";
import type { FetchWebCustomApiOptions, WebCustomApiTarget } from "./customHttpClient";

const customApiHarness = vi.hoisted(() => ({
  overrides: null as Partial<FetchWebCustomApiOptions> | null,
  calls: [] as Array<{
    readonly path: string;
    readonly options: FetchWebCustomApiOptions | undefined;
  }>,
}));

vi.mock("./customHttpClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./customHttpClient")>();
  return {
    ...actual,
    fetchWebCustomApi: vi.fn((path: string, options?: FetchWebCustomApiOptions) => {
      customApiHarness.calls.push({ path, options });
      return actual.fetchWebCustomApi(path, {
        ...options,
        ...customApiHarness.overrides,
      });
    }),
  };
});

import {
  subscribeSharedSwarmBoards,
  type SharedSwarmBoardSnapshot,
} from "./ThreadSwarmBoardDrawer";

const ENV_PRIMARY = EnvironmentId.make("env-swarm-primary");

function makeRelayConnection(
  environmentId: EnvironmentId,
  accessToken = "dpop-swarm-token-1",
): PreparedConnection {
  return {
    environmentId,
    label: "Remote Swarm Host",
    httpBaseUrl: `https://${String(environmentId)}.connect.t3.codes`,
    socketUrl: `wss://${String(environmentId)}.connect.t3.codes/ws`,
    httpAuthorization: {
      _tag: "Dpop",
      accessToken,
      expiresAtEpochMs: Date.parse("2026-12-31T00:00:00.000Z"),
    },
    target: new RelayConnectionTarget({
      environmentId,
      label: "Remote Swarm Host",
    }),
  };
}

function makeActiveBoard(overrides: Partial<SwarmBoardSummaryData> = {}): SwarmBoardSummaryData {
  return {
    swarmId: "swarm-remote-1",
    conversationId: "conv-remote-1",
    status: "active",
    title: "Remote Wave 4 Swarm",
    backend: "local",
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:01:00.000Z",
    goal: { title: "Complete Wave 4", line: "Auth migration & storm guard" },
    tasks: [{ id: "T1", description: "Migrate Swarm drawer to fetchWebCustomApi" }],
    threads: [],
    members: [
      {
        name: "coordinator",
        conversationId: "conv-remote-1",
        role: "coordinator",
        model: "claude-opus-4-6",
        phase: "RUNNING",
        desiredState: "RUNNING",
        killed: false,
        lastReadSeq: 5,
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
      lastSeq: 5,
    },
    truncatedBoard: false,
    hasPlan: true,
    nativeAvailable: false,
    ...overrides,
  };
}

function makePayload(boards: readonly SwarmBoardSummaryData[]): SwarmBoardsPayload {
  return {
    scannedAt: "2026-11-30T00:01:00.000Z",
    boards,
  };
}

function installMockDocument(initialState: DocumentVisibilityState = "visible") {
  let visibilityState: DocumentVisibilityState = initialState;
  const listeners = new Set<() => void>();
  vi.stubGlobal("document", {
    get hidden() {
      return visibilityState === "hidden";
    },
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        listeners.add(listener);
      }
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        listeners.delete(listener);
      }
    },
  });
  return {
    setVisibilityState(next: DocumentVisibilityState) {
      visibilityState = next;
    },
    dispatchVisibilityChange() {
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
  };
}

async function flushMicrotasks(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("ThreadSwarmBoardDrawer DPoP auth via fetchWebCustomApi & 401 storm protection", () => {
  const unsubscribers: Array<() => void> = [];
  let initialLocale = "en";

  beforeEach(() => {
    initialLocale = readCustomLocale();
    syncCustomLocale("zh-CN");
    customApiHarness.overrides = null;
    customApiHarness.calls = [];
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:01:00.000Z"));
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) {
      unsubscribe();
    }
    syncCustomLocale(initialLocale);
    customApiHarness.overrides = null;
    customApiHarness.calls = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses fetchWebCustomApi with multi-environment DPoP auth and replays once on 401 before succeeding", async () => {
    installMockDocument("visible");
    const envId = EnvironmentId.make("env-swarm-dpop-retry");
    const seenRequests: Array<{
      readonly url: string;
      readonly auth: string | undefined;
      readonly dpop: string | undefined;
    }> = [];
    const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({
        url: String(input),
        auth: headers.Authorization,
        dpop: headers.DPoP,
      });
      if (seenRequests.length === 1) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      }
      return Response.json(makePayload([makeActiveBoard()]));
    });
    const refreshSpy = vi.fn(
      async (target: WebCustomApiTarget, rejected?: string): Promise<WebCustomApiTarget | null> => {
        expect(rejected).toBe("dpop-swarm-token-1");
        return {
          ...target,
          httpAuthorization: {
            _tag: "Dpop",
            accessToken: "dpop-swarm-token-2",
            expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
          },
        };
      },
    );

    customApiHarness.overrides = {
      fetchImpl: fetchSpy,
      nowMs: () => Date.parse("2026-11-30T00:01:00.000Z"),
      readPrimaryEnvId: () => ENV_PRIMARY,
      readConnection: (id) => (id === envId ? makeRelayConnection(envId) : null),
      createDpopProof: async ({ method, url, accessToken }) => `${method}:${url}:${accessToken}`,
      refreshDpopTarget: refreshSpy,
    };

    const snapshots: SharedSwarmBoardSnapshot[] = [];
    const handle = subscribeSharedSwarmBoards(
      envId,
      { open: false, autoRefresh: true },
      (snapshot) => {
        snapshots.push(snapshot);
      },
    );
    unsubscribers.push(handle.unsubscribe);

    await flushMicrotasks();

    expect(customApiHarness.calls).toHaveLength(1);
    expect(customApiHarness.calls[0]?.options?.environmentId).toBe(envId);
    expect(customApiHarness.calls[0]?.options?.signal).toBeInstanceOf(AbortSignal);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(seenRequests).toEqual([
      {
        url: `https://${String(envId)}.connect.t3.codes/api/custom/swarm-boards?limit=12&boardTail=10&activeOnly=1`,
        auth: "DPoP dpop-swarm-token-1",
        dpop: `GET:https://${String(envId)}.connect.t3.codes/api/custom/swarm-boards?limit=12&boardTail=10&activeOnly=1:dpop-swarm-token-1`,
      },
      {
        url: `https://${String(envId)}.connect.t3.codes/api/custom/swarm-boards?limit=12&boardTail=10&activeOnly=1`,
        auth: "DPoP dpop-swarm-token-2",
        dpop: `GET:https://${String(envId)}.connect.t3.codes/api/custom/swarm-boards?limit=12&boardTail=10&activeOnly=1:dpop-swarm-token-2`,
      },
    ]);
    expect(snapshots.at(-1)).toMatchObject({
      loading: false,
      error: null,
      authBlocked: false,
      payload: expect.objectContaining({
        boards: [expect.objectContaining({ swarmId: "swarm-remote-1" })],
      }),
    });
  });

  it("pauses polling after persistent 401 to prevent a 401 storm, surfaces clear Chinese error, and recovers on manual refresh", async () => {
    installMockDocument("visible");
    const envId = EnvironmentId.make("env-swarm-401-manual");
    let authorized = false;

    const fetchSpy = vi.fn<typeof fetch>(async () => {
      if (!authorized) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      }
      return Response.json(makePayload([makeActiveBoard()]));
    });
    const refreshSpy = vi.fn(async (target: WebCustomApiTarget) => ({
      ...target,
      httpAuthorization: {
        _tag: "Dpop" as const,
        accessToken: "dpop-swarm-token-2",
        expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
      },
    }));

    customApiHarness.overrides = {
      fetchImpl: fetchSpy,
      nowMs: () => Date.parse("2026-11-30T00:01:00.000Z"),
      readPrimaryEnvId: () => ENV_PRIMARY,
      readConnection: (id) => (id === envId ? makeRelayConnection(envId) : null),
      createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
      refreshDpopTarget: refreshSpy,
    };

    const snapshots: SharedSwarmBoardSnapshot[] = [];
    const handle = subscribeSharedSwarmBoards(
      envId,
      { open: false, autoRefresh: true },
      (snapshot) => {
        snapshots.push(snapshot);
      },
    );
    unsubscribers.push(handle.unsubscribe);

    await flushMicrotasks();

    // 1 fetchWebCustomApi call -> 2 raw fetches (initial + 1 DPoP refresh retry) -> both 401 -> paused.
    expect(customApiHarness.calls).toHaveLength(1);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(snapshots.at(-1)?.authBlocked).toBe(true);
    expect(snapshots.at(-1)?.error).toContain("HTTP 401");
    expect(snapshots.at(-1)?.error).toContain("自动刷新已暂停");

    // Additional subscribers or opening the drawer while auth-blocked must NOT restart a 401 loop.
    const secondHandle = subscribeSharedSwarmBoards(
      envId,
      { open: true, autoRefresh: true },
      () => {},
    );
    unsubscribers.push(secondHandle.unsubscribe);
    handle.update({ open: true, autoRefresh: true });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(customApiHarness.calls).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // User clicks manual refresh -> clears auth block and fetches full board payload.
    authorized = true;
    handle.refresh();
    await flushMicrotasks();

    expect(customApiHarness.calls).toHaveLength(2);
    expect(customApiHarness.calls[1]?.path).toContain("boardTail=60");
    expect(snapshots.at(-1)?.authBlocked).toBe(false);
    expect(snapshots.at(-1)?.error).toBeNull();
    expect(snapshots.at(-1)?.payload?.boards).toHaveLength(1);

    // Normal open polling (8s) resumes after recovery.
    await vi.advanceTimersByTimeAsync(8_000);
    await flushMicrotasks();
    expect(customApiHarness.calls).toHaveLength(3);
  });

  it("recovers from 403 auth pause when page becomes visible again and stops idle closed polling until re-opened or active", async () => {
    const doc = installMockDocument("visible");
    const envId = EnvironmentId.make("env-swarm-403-visibility");
    let responseMode: "403" | "active" | "idle" = "403";

    const fetchSpy = vi.fn<typeof fetch>(async () => {
      if (responseMode === "403") {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
      }
      return Response.json(makePayload(responseMode === "active" ? [makeActiveBoard()] : []));
    });

    customApiHarness.overrides = {
      fetchImpl: fetchSpy,
      nowMs: () => Date.parse("2026-11-30T00:01:00.000Z"),
      readPrimaryEnvId: () => ENV_PRIMARY,
      readConnection: (id) => (id === envId ? makeRelayConnection(envId) : null),
      createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
    };

    const snapshotsA: SharedSwarmBoardSnapshot[] = [];
    const snapshotsB: SharedSwarmBoardSnapshot[] = [];
    const handleA = subscribeSharedSwarmBoards(
      envId,
      { open: false, autoRefresh: true },
      (snapshot) => snapshotsA.push(snapshot),
    );
    const handleB = subscribeSharedSwarmBoards(
      envId,
      { open: false, autoRefresh: true },
      (snapshot) => snapshotsB.push(snapshot),
    );
    unsubscribers.push(handleA.unsubscribe, handleB.unsubscribe);

    await flushMicrotasks();

    // Shared store sent only 1 request for both subscribers and paused on 403.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(snapshotsA.at(-1)?.authBlocked).toBe(true);
    expect(snapshotsB.at(-1)?.authBlocked).toBe(true);
    expect(snapshotsA.at(-1)?.error).toContain("\u6ca1\u6709\u6743\u9650\u67e5\u770b");

    // Stays quiet across 60s while auth is blocked.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Hide page, then return to visible -> triggers one recovery fetch.
    doc.setVisibilityState("hidden");
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    responseMode = "idle";
    doc.setVisibilityState("visible");
    doc.dispatchVisibilityChange();
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(snapshotsA.at(-1)?.authBlocked).toBe(false);
    expect(snapshotsA.at(-1)?.error).toBeNull();

    // Closed drawers with no active swarm stay completely silent (zero idle background timers).
    await vi.advanceTimersByTimeAsync(90_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Opening a drawer resumes idle polling at 30s (after immediate full fetch).
    handleA.update({ open: true, autoRefresh: true });
    await flushMicrotasks();
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(1_000);
    await flushMicrotasks();
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Going hidden pauses further polling until visible again.
    doc.setVisibilityState("hidden");
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});
