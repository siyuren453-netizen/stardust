import { EnvironmentId } from "@t3tools/contracts";
import type { CustomEventTopic } from "@t3tools/shared/custom/custom-streams";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { consumeCustomEvents } from "./customEventsClient";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({ fetchWebCustomApi: vi.fn() }));

const fetchEvents = vi.mocked(fetchWebCustomApi);
const controllers: AbortController[] = [];

function subscribe(topic: CustomEventTopic, environmentId = EnvironmentId.make("combined")) {
  const controller = new AbortController();
  controllers.push(controller);
  const onMessage = vi.fn();
  const onReconnect = vi.fn();
  const finished = consumeCustomEvents({
    topic,
    environmentId,
    signal: controller.signal,
    onMessage,
    onReconnect,
  });
  return { controller, onMessage, onReconnect, finished };
}

function stream() {
  const encoder = new TextEncoder();
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        writer = controller;
      },
      cancel,
    }),
  );
  return {
    response,
    cancel,
    close: () => writer.close(),
    send: (text: string) => writer.enqueue(encoder.encode(text)),
  };
}

function event(topic: CustomEventTopic, kind: "snapshot" | "update", payload: unknown) {
  return `event: ${topic}\ndata: ${JSON.stringify({ topic, kind, payload, timestamp: 1 })}\n\n`;
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchEvents.mockReset();
});

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("combines topics and reopens only when the active topic set changes", async () => {
  const combined = stream();
  const remaining = stream();
  fetchEvents.mockResolvedValueOnce(combined.response).mockResolvedValueOnce(remaining.response);
  const files = subscribe("file-transfer");
  const rooms = subscribe("group-rooms");
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents.mock.calls.map(([path]) => path)).toEqual([
    "/api/custom/events?topics=file-transfer,group-rooms",
  ]);

  combined.send(event("file-transfer", "snapshot", { version: 1 }));
  combined.send(event("file-transfer", "update", { version: 2 }));
  combined.send(event("group-rooms", "snapshot", { version: 3 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(files.onMessage.mock.calls).toEqual([
    [{ version: 1 }, "snapshot", true],
    [{ version: 2 }, "update", true],
  ]);
  expect(rooms.onMessage.mock.calls).toEqual([[{ version: 3 }, "snapshot", true]]);
  const secondRooms = subscribe("group-rooms");
  expect(secondRooms.onMessage).toHaveBeenCalledWith({ version: 3 }, "snapshot", true);
  expect(fetchEvents).toHaveBeenCalledTimes(1);

  files.controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(combined.cancel).toHaveBeenCalledOnce();
  expect(fetchEvents.mock.calls[1]?.[0]).toBe("/api/custom/events?topics=group-rooms");
  secondRooms.controller.abort();
  expect(remaining.cancel).not.toHaveBeenCalled();
  rooms.controller.abort();
  await expect(rooms.finished).resolves.toBe(0);
  expect(remaining.cancel).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
});

it.each([404, 405])(
  "remembers unsupported multiplexing after HTTP %s and reads legacy frames",
  async (status) => {
    const environmentId = EnvironmentId.make(`legacy-${status}`);
    const legacy = stream();
    const peerLegacy = stream();
    fetchEvents
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(legacy.response)
      .mockResolvedValueOnce(peerLegacy.response);
    const files = subscribe("file-transfer", environmentId);
    await vi.advanceTimersByTimeAsync(0);
    legacy.send('event: ready\ndata: {"version":1}\n\nevent: change\ndata: {"version":2}\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(files.onMessage.mock.calls).toEqual([
      [{ version: 1 }, "snapshot", false],
      [{ version: 2 }, "update", false],
    ]);
    const peers = subscribe("peer-dispatch", environmentId);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents.mock.calls.map(([path]) => path)).toEqual([
      "/api/custom/events?topics=file-transfer",
      "/api/custom/file-transfer/events",
      "/api/custom/peer-dispatch/events",
    ]);
    peerLegacy.send('event: snapshot\ndata: {"waits":[]}\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(peers.onMessage).toHaveBeenCalledWith({ waits: [] }, "snapshot", false);
  },
);

it("reconnects with exponential backoff and resets it after a valid snapshot", async () => {
  const first = stream();
  const third = stream();
  const fourth = stream();
  fetchEvents
    .mockResolvedValueOnce(first.response)
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(third.response)
    .mockResolvedValueOnce(fourth.response);
  const rooms = subscribe("group-rooms");
  await vi.advanceTimersByTimeAsync(0);
  first.close();

  await vi.advanceTimersByTimeAsync(1_499);
  expect(fetchEvents).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2_999);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchEvents).toHaveBeenCalledTimes(3);

  third.send(event("group-rooms", "snapshot", { version: 4 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(rooms.onMessage).toHaveBeenCalledWith({ version: 4 }, "snapshot", true);
  third.close();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(fetchEvents).toHaveBeenCalledTimes(4);
  expect(rooms.onReconnect).toHaveBeenCalledTimes(3);
});

it("backs off and reconnects on transient HTTP 502/503 responses instead of terminating", async () => {
  const recovered = stream();
  fetchEvents
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(recovered.response);

  const files = subscribe("file-transfer", EnvironmentId.make("transient-5xx"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents).toHaveBeenCalledTimes(1);
  expect(files.onReconnect).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(1_499);
  expect(fetchEvents).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
  expect(files.onReconnect).toHaveBeenCalledTimes(2);

  await vi.advanceTimersByTimeAsync(2_999);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchEvents).toHaveBeenCalledTimes(3);

  recovered.send(event("file-transfer", "snapshot", { version: 9 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(files.onMessage).toHaveBeenCalledWith({ version: 9 }, "snapshot", true);
});

it("still terminates permanently on HTTP 401 without scheduling reconnects", async () => {
  fetchEvents.mockResolvedValueOnce(new Response(null, { status: 401 }));
  const files = subscribe("file-transfer", EnvironmentId.make("unauthorized-401"));
  await vi.advanceTimersByTimeAsync(0);
  await expect(files.finished).resolves.toBe(401);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetchEvents).toHaveBeenCalledTimes(1);
  expect(files.onReconnect).not.toHaveBeenCalled();
});

it("pauses hidden pages and reconnects to the current topics when visible", async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  vi.stubGlobal("document", doc);
  const first = stream();
  const second = stream();
  fetchEvents.mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response);
  subscribe("build-progress");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetchEvents).not.toHaveBeenCalled();

  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents).toHaveBeenCalledOnce();

  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(first.cancel).toHaveBeenCalledOnce();
  subscribe("system-metrics");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetchEvents).toHaveBeenCalledOnce();

  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(fetchEvents.mock.calls[1]?.[0]).toBe(
    "/api/custom/events?topics=build-progress,system-metrics",
  );
});

it("cancels and reconnects when a stream goes silent for 45 seconds", async () => {
  const stalled = stream();
  const recovered = stream();
  fetchEvents.mockResolvedValueOnce(stalled.response).mockResolvedValueOnce(recovered.response);

  const files = subscribe("file-transfer", EnvironmentId.make("idle-timeout"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(44_999);
  expect(stalled.cancel).not.toHaveBeenCalled();
  expect(files.onReconnect).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(stalled.cancel).toHaveBeenCalledOnce();
  expect(fetchEvents.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(files.onReconnect).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(1_500);
  expect(fetchEvents).toHaveBeenCalledTimes(2);
  recovered.send(event("file-transfer", "snapshot", { version: 7 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(files.onMessage).toHaveBeenCalledWith({ version: 7 }, "snapshot", true);
});

it("resets the 45-second idle watchdog on comment heartbeat frames", async () => {
  const active = stream();
  fetchEvents.mockResolvedValueOnce(active.response);

  const metrics = subscribe("system-metrics", EnvironmentId.make("heartbeat-ping"));
  await vi.advanceTimersByTimeAsync(0);

  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(20_000);
    active.send(": ping\n\n");
    await vi.advanceTimersByTimeAsync(0);
  }

  expect(active.cancel).not.toHaveBeenCalled();
  expect(metrics.onReconnect).not.toHaveBeenCalled();
  expect(fetchEvents).toHaveBeenCalledTimes(1);
});

it("retries multiplexed events after the 60-second legacy host TTL expires", async () => {
  const environmentId = EnvironmentId.make("legacy-recovery");
  const legacyStream = stream();
  const secondLegacyStream = stream();
  const multiplexed = stream();
  fetchEvents
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(legacyStream.response)
    .mockResolvedValueOnce(secondLegacyStream.response)
    .mockResolvedValueOnce(multiplexed.response);

  const first = subscribe("file-transfer", environmentId);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents.mock.calls.map(([path]) => path)).toEqual([
    "/api/custom/events?topics=file-transfer",
    "/api/custom/file-transfer/events",
  ]);
  first.controller.abort();
  await expect(first.finished).resolves.toBe(200);

  await vi.advanceTimersByTimeAsync(59_000);
  const stillLegacy = subscribe("peer-dispatch", environmentId);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents.mock.calls[2]?.[0]).toBe("/api/custom/peer-dispatch/events");
  stillLegacy.controller.abort();
  await expect(stillLegacy.finished).resolves.toBe(200);

  await vi.advanceTimersByTimeAsync(1_000);
  const recovered = subscribe("file-transfer", environmentId);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchEvents.mock.calls[3]?.[0]).toBe("/api/custom/events?topics=file-transfer");
  multiplexed.send(event("file-transfer", "snapshot", { version: 12 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(recovered.onMessage).toHaveBeenCalledWith({ version: 12 }, "snapshot", true);
});
