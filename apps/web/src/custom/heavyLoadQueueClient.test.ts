import { RelayConnectionTarget, type PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
  cancelHeavyLoadQueueEntry,
  fetchHeavyLoadQueueStatus,
  isHeavyLoadQueueActiveThreadStatus,
  isHeavyLoadQueueTerminalThreadStatus,
  prioritizeHeavyLoadQueueEntry,
  subscribeSharedHeavyLoadQueue,
  updateHeavyLoadQueueConfig,
  type HeavyLoadQueueSnapshot,
} from "./heavyLoadQueueClient";

interface MockDocumentController {
  setVisibilityState: (next: DocumentVisibilityState) => void;
  dispatchVisibilityChange: () => void;
}

function installMockDocument(
  initialState: DocumentVisibilityState = "visible",
): MockDocumentController {
  let visibilityState: DocumentVisibilityState = initialState;
  const listeners = new Set<() => void>();
  const mockDocument = {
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
  };
  vi.stubGlobal("document", mockDocument);
  return {
    setVisibilityState(next) {
      visibilityState = next;
    },
    dispatchVisibilityChange() {
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
  };
}

function createSseResponse(
  events: readonly string[],
  options?: { readonly keepOpen?: boolean },
): {
  readonly response: Response;
  readonly close: () => void;
  readonly push: (frame: string) => void;
} {
  const encoder = new TextEncoder();
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      for (const frame of events) {
        controller.enqueue(encoder.encode(frame));
      }
      if (!options?.keepOpen) {
        closed = true;
        controller.close();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return {
    response: new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }),
    push(frame: string) {
      if (!closed) {
        streamController.enqueue(encoder.encode(frame));
      }
    },
    close() {
      if (!closed) {
        closed = true;
        streamController.close();
      }
    },
  };
}

function makeSnapshotPayload(overrides: Partial<HeavyLoadQueueSnapshot> = {}) {
  return {
    version: 1,
    enabled: true,
    maxConcurrent: 3,
    active: [],
    queued: [],
    updatedAt: "2026-11-30T00:00:00.000Z",
    ...overrides,
  };
}

async function flushMicrotasks(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("heavyLoadQueueClient SSE recovery and action broadcast", () => {
  const unsubscribers: Array<() => void> = [];

  beforeEach(() => {
    customApiHarness.overrides = null;
    customApiHarness.calls = [];
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00.000Z"));
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) {
      unsubscribe();
    }
    customApiHarness.overrides = null;
    customApiHarness.calls = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clears activeController after initial 401 and recovers when page becomes visible again", async () => {
    const doc = installMockDocument("visible");
    const envId = EnvironmentId.make("env-sse-401-visibility");
    const errors: string[] = [];
    const snapshots: HeavyLoadQueueSnapshot[] = [];
    const liveStreamRef: { current: ReturnType<typeof createSseResponse> | null } = {
      current: null,
    };
    let attempt = 0;

    const fetchMock = vi.fn<typeof fetch>(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      }
      const payload = makeSnapshotPayload({ version: 7, maxConcurrent: 4 });
      liveStreamRef.current = createSseResponse(
        [`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`],
        {
          keepOpen: true,
        },
      );
      return liveStreamRef.current.response;
    });

    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(
        envId,
        (snapshot) => {
          snapshots.push(snapshot);
        },
        {
          fetchImpl: fetchMock,
          onError: (error) => {
            errors.push(error);
          },
          subscribeEnvironmentReady: () => () => {},
        },
      ),
    );

    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(["HTTP 401"]);

    // Idle time alone must not auto-retry 401 in a background loop.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Returning to visibility recovers because activeController was cleaned up on 401.
    doc.setVisibilityState("visible");
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(250);
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(snapshots.at(-1)).toMatchObject({ version: 7, maxConcurrent: 4 });

    // While the recovered SSE stream is actively open, visibility events must not interrupt it.
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    liveStreamRef.current?.close();
  });

  it("recovers after initial 403 when environment connection becomes ready and applies backoff on repeated auth failures", async () => {
    installMockDocument("visible");
    const envId = EnvironmentId.make("env-sse-403-backoff");
    const errors: string[] = [];
    const snapshots: HeavyLoadQueueSnapshot[] = [];
    const readyEmitterRef: {
      current:
        | ((signal?: { readonly targetChanged?: boolean; readonly authChanged?: boolean }) => void)
        | null;
    } = { current: null };
    let attempt = 0;

    const fetchMock = vi.fn<typeof fetch>(async () => {
      attempt += 1;
      if (attempt <= 2) {
        return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
      }
      const payload = makeSnapshotPayload({ version: 12, enabled: false });
      return createSseResponse([`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`], {
        keepOpen: true,
      }).response;
    });

    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(
        envId,
        (snapshot) => {
          snapshots.push(snapshot);
        },
        {
          fetchImpl: fetchMock,
          onError: (error) => {
            errors.push(error);
          },
          subscribeEnvironmentReady: (onReady) => {
            readyEmitterRef.current = onReady;
            return () => {
              readyEmitterRef.current = null;
            };
          },
        },
      ),
    );

    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(["HTTP 403"]);

    // Rapid readiness events coalesce via debounce and attempt one recovery after 250ms.
    readyEmitterRef.current?.({ authChanged: true });
    readyEmitterRef.current?.({ authChanged: true });
    await vi.advanceTimersByTimeAsync(249);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(errors).toEqual(["HTTP 403", "HTTP 403"]);

    // Second consecutive auth failure enforces 4s exponential backoff even under repeated triggers.
    readyEmitterRef.current?.({ authChanged: true });
    await vi.advanceTimersByTimeAsync(1_000);
    readyEmitterRef.current?.({ authChanged: true });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(snapshots.at(-1)).toMatchObject({ version: 12, enabled: false });
  });

  it("enforces auth backoff on rapid visibility changes right after 401 and keeps 404 quiet until target changes", async () => {
    const doc = installMockDocument("visible");
    const envId = EnvironmentId.make("env-sse-401-visibility-backoff");
    const snapshots: HeavyLoadQueueSnapshot[] = [];
    const readyEmitterRef: {
      current:
        | ((signal?: { readonly targetChanged?: boolean; readonly authChanged?: boolean }) => void)
        | null;
    } = { current: null };
    let attempt = 0;

    const fetchMock = vi.fn<typeof fetch>(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      }
      if (attempt === 2) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      const payload = makeSnapshotPayload({ version: 33, maxConcurrent: 5 });
      return createSseResponse([`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`], {
        keepOpen: true,
      }).response;
    });

    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(
        envId,
        (snapshot) => {
          snapshots.push(snapshot);
        },
        {
          fetchImpl: fetchMock,
          subscribeEnvironmentReady: (onReady) => {
            readyEmitterRef.current = onReady;
            return () => {
              readyEmitterRef.current = null;
            };
          },
        },
      ),
    );

    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Rapid visibility bursts right after 401 are throttled to the 2s initial auth backoff.
    await vi.advanceTimersByTimeAsync(100);
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(200);
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(1_699);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After 404, visibility changes stay silent instead of looping against an older host.
    await vi.advanceTimersByTimeAsync(10_000);
    doc.dispatchVisibilityChange();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Switching to a new environment target clears the 404 guard and recovers the stream.
    readyEmitterRef.current?.({ targetChanged: true, authChanged: true });
    await vi.advanceTimersByTimeAsync(250);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(snapshots.at(-1)).toMatchObject({ version: 33, maxConcurrent: 5 });
  });

  it("broadcasts prioritize and cancel snapshots immediately to all shared subscribers even when SSE is disconnected", async () => {
    installMockDocument("visible");
    const envId = EnvironmentId.make("env-action-broadcast");
    const paneASnapshots: HeavyLoadQueueSnapshot[] = [];
    const paneBSnapshots: HeavyLoadQueueSnapshot[] = [];

    const sseFetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    });

    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(
        envId,
        (snapshot) => {
          paneASnapshots.push(snapshot);
        },
        {
          fetchImpl: sseFetchMock,
          subscribeEnvironmentReady: () => () => {},
        },
      ),
    );
    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(envId, (snapshot) => {
        paneBSnapshots.push(snapshot);
      }),
    );

    await flushMicrotasks();
    expect(sseFetchMock).toHaveBeenCalledTimes(1);

    const prioritizedPayload = {
      ok: true,
      found: true,
      ...makeSnapshotPayload({
        version: 21,
        active: [
          {
            queueId: "hlq_1",
            threadId: "thread-1",
            runId: "run-1",
            title: "Prioritized run",
            model: "claude-opus-4-6",
            effort: "high",
            reason: "high_effort",
            startedAt: "2026-11-30T00:00:05.000Z",
            startedAtMs: 1_795_996_805_000,
            bypassed: true,
          },
        ],
        queued: [],
      }),
    };

    const prioritizeResult = await prioritizeHeavyLoadQueueEntry({
      environmentId: envId,
      queueId: "hlq_1",
      threadId: "thread-1",
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response(JSON.stringify(prioritizedPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    });

    expect(prioritizeResult.ok).toBe(true);
    expect(paneASnapshots.at(-1)).toMatchObject({
      version: 21,
      active: [expect.objectContaining({ queueId: "hlq_1", bypassed: true })],
    });
    expect(paneBSnapshots.at(-1)).toEqual(paneASnapshots.at(-1));

    const cancelledPayload = {
      ok: true,
      cancelled: true,
      cancelledCount: 1,
      ...makeSnapshotPayload({
        version: 22,
        active: [],
        queued: [],
      }),
    };

    const cancelResult = await cancelHeavyLoadQueueEntry({
      environmentId: envId,
      queueId: "hlq_2",
      threadId: "thread-2",
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response(JSON.stringify(cancelledPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    });

    expect(cancelResult).toMatchObject({
      ok: true,
      cancelled: true,
      cancelledCount: 1,
    });
    expect(paneASnapshots.at(-1)).toMatchObject({ version: 22, active: [], queued: [] });
    expect(paneBSnapshots.at(-1)).toEqual(paneASnapshots.at(-1));

    // Failed prioritize/cancel calls must not overwrite the latest broadcast snapshot.
    const failedCancel = await cancelHeavyLoadQueueEntry({
      environmentId: envId,
      queueId: "hlq_3",
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response(JSON.stringify({ error: "server error" }), { status: 500 });
      }),
    });
    expect(failedCancel).toMatchObject({ ok: false, status: 500 });
    expect(paneASnapshots.at(-1)).toMatchObject({ version: 22 });
    expect(paneBSnapshots.at(-1)).toMatchObject({ version: 22 });
  });

  it("routes HTTP actions and SSE through fetchWebCustomApi with DPoP pre-expiry refresh, 401 retry, and HTTP-triggered SSE auth recovery", async () => {
    installMockDocument("visible");
    const envRelay = EnvironmentId.make("env-queue-relay");
    const relayConnection: PreparedConnection = {
      environmentId: envRelay,
      label: "Relay Queue Host",
      httpBaseUrl: "https://env-queue-relay.connect.t3.codes",
      socketUrl: "wss://env-queue-relay.connect.t3.codes/ws",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "dpop-queue-token-1",
        expiresAtEpochMs: Date.parse("2026-12-31T00:00:00.000Z"),
      },
      target: new RelayConnectionTarget({
        environmentId: envRelay,
        label: "Relay Queue Host",
      }),
    };

    const seenAuthHeaders: Array<{ readonly url: string; readonly auth: string | undefined }> = [];
    let allowAuthorized = false;
    const openStreams: Array<ReturnType<typeof createSseResponse>> = [];

    const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const url = String(input);
      seenAuthHeaders.push({ url, auth: headers.Authorization });
      if (!allowAuthorized) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      }
      if (url.endsWith("/events")) {
        const stream = createSseResponse(
          [`event: snapshot\ndata: ${JSON.stringify(makeSnapshotPayload({ version: 42 }))}\n\n`],
          { keepOpen: true },
        );
        openStreams.push(stream);
        return stream.response;
      }
      return new Response(
        JSON.stringify({
          ok: true,
          ...makeSnapshotPayload({ version: 41, maxConcurrent: 5 }),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const refreshSpy = vi.fn(
      async (target: WebCustomApiTarget, rejected?: string): Promise<WebCustomApiTarget | null> => {
        expect(rejected).toBe("dpop-queue-token-1");
        return {
          ...target,
          httpAuthorization: {
            _tag: "Dpop",
            accessToken: "dpop-queue-token-2",
            expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
          },
        };
      },
    );

    customApiHarness.overrides = {
      fetchImpl: fetchSpy,
      nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
      readPrimaryEnvId: () => envRelay,
      readConnection: (id) => (id === envRelay ? relayConnection : null),
      createDpopProof: async ({ method, url, accessToken }) => `${method}:${url}:${accessToken}`,
      refreshDpopTarget: refreshSpy,
    };

    const readyEmitterRef: {
      current:
        | ((signal?: { readonly targetChanged?: boolean; readonly authChanged?: boolean }) => void)
        | null;
    } = { current: null };
    const snapshots: HeavyLoadQueueSnapshot[] = [];

    unsubscribers.push(
      subscribeSharedHeavyLoadQueue(
        envRelay,
        (snapshot) => {
          snapshots.push(snapshot);
        },
        {
          subscribeEnvironmentReady: (onReady) => {
            readyEmitterRef.current = onReady;
            return () => {
              readyEmitterRef.current = null;
            };
          },
        },
      ),
    );

    await flushMicrotasks(20);
    // 1 initial SSE call + 1 DPoP refresh retry inside fetchWebCustomApi -> 2 fetches, then paused.
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(seenAuthHeaders[0]?.auth).toBe("DPoP dpop-queue-token-1");
    expect(seenAuthHeaders[1]?.auth).toBe("DPoP dpop-queue-token-2");

    // Non-auth readiness events (e.g. generic `online`) must NOT break auth pause.
    readyEmitterRef.current?.({});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Once auth recovers and a status/config HTTP call succeeds via fetchWebCustomApi, SSE auto-recovers.
    allowAuthorized = true;
    const statusResult = await fetchHeavyLoadQueueStatus({ environmentId: envRelay });
    expect(statusResult.ok).toBe(true);
    const configResult = await updateHeavyLoadQueueConfig({
      environmentId: envRelay,
      maxConcurrent: 5,
    });
    expect(configResult.ok).toBe(true);

    await vi.advanceTimersByTimeAsync(250);
    await flushMicrotasks(20);
    expect(snapshots.at(-1)).toMatchObject({ version: 42 });

    for (const stream of openStreams) {
      stream.close();
    }
  });

  it("classifies active and idle/terminal heavy-load queue thread statuses accurately", () => {
    expect(isHeavyLoadQueueActiveThreadStatus("preparing")).toBe(true);
    expect(isHeavyLoadQueueActiveThreadStatus("starting")).toBe(true);
    expect(isHeavyLoadQueueActiveThreadStatus("queued")).toBe(true);
    expect(isHeavyLoadQueueActiveThreadStatus("pending")).toBe(true);
    expect(isHeavyLoadQueueActiveThreadStatus("running")).toBe(true);
    expect(isHeavyLoadQueueActiveThreadStatus("completed")).toBe(false);
    expect(isHeavyLoadQueueActiveThreadStatus("idle")).toBe(false);
    expect(isHeavyLoadQueueActiveThreadStatus(null)).toBe(false);

    expect(isHeavyLoadQueueTerminalThreadStatus("idle")).toBe(true);
    expect(isHeavyLoadQueueTerminalThreadStatus("completed")).toBe(true);
    expect(isHeavyLoadQueueTerminalThreadStatus("failed")).toBe(true);
    expect(isHeavyLoadQueueTerminalThreadStatus("cancelled")).toBe(true);
    expect(isHeavyLoadQueueTerminalThreadStatus("starting")).toBe(false);
    expect(isHeavyLoadQueueTerminalThreadStatus(null)).toBe(false);
  });
});
