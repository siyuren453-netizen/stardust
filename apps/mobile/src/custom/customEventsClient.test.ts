import { describe, expect, it, vi } from "vite-plus/test";
import {
  consumeMobileEventStream,
  createCustomEventsClient,
  createIncrementalSseFrameParser,
  parseMobileCustomEventMessage,
} from "./customEventsClient";

describe("custom events coordinator", () => {
  it("reconnects the combined stream with backoff, then falls back once on a legacy host", async () => {
    vi.useFakeTimers();
    try {
      const open = vi
        .fn()
        .mockRejectedValueOnce(new Error("Disconnected"))
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(Object.assign(new Error("Not found"), { status: 404 }));
      const client = createCustomEventsClient({
        open,
        active: () => true,
        onActiveChange: () => () => {},
      });
      const connection = { httpBaseUrl: "https://host.test" };
      const poll = vi.fn(async () => null);
      const subscription = { poll, interval: () => 500, receive: vi.fn() };
      const releaseFiles = client(connection, "file-transfer", subscription);
      const releaseRooms = client(connection, "group-rooms", subscription);

      await vi.advanceTimersByTimeAsync(999);
      expect(open).toHaveBeenCalledExactlyOnceWith(
        connection,
        ["file-transfer", "group-rooms"],
        expect.anything(),
        expect.any(Function),
      );
      await vi.advanceTimersByTimeAsync(2_000);
      expect(open).toHaveBeenCalledTimes(2);
      expect(poll).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(open).toHaveBeenCalledTimes(3);
      expect(poll).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(500);
      expect(open).toHaveBeenCalledTimes(3);
      expect(poll).toHaveBeenCalledTimes(4);
      releaseFiles();
      releaseRooms();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces topic polling into one lifecycle and stops all work on release", async () => {
    vi.useFakeTimers();
    try {
      let active = true;
      let wake = () => {};
      const listen = (listener: () => void) => {
        wake = listener;
        return vi.fn();
      };
      const client = createCustomEventsClient({
        open: null,
        active: () => active,
        onActiveChange: listen,
      });
      const filePoll = vi.fn(async () => ({ items: ["file"] }));
      const buildPoll = vi.fn(async () => ({ jobs: ["build"] }));
      const changes = vi.fn();
      const releaseFile = client({ httpBaseUrl: "https://host.test" }, "file-transfer", {
        poll: filePoll,
        interval: () => 1000,
        receive: changes,
      });
      const releaseBuild = client({ httpBaseUrl: "https://host.test" }, "build-progress", {
        poll: buildPoll,
        interval: () => 1000,
        receive: changes,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(filePoll).toHaveBeenCalledOnce();
      expect(buildPoll).toHaveBeenCalledOnce();
      active = false;
      wake();
      await vi.advanceTimersByTimeAsync(2000);
      expect(filePoll).toHaveBeenCalledOnce();
      expect(buildPoll).toHaveBeenCalledOnce();
      active = true;
      wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(filePoll).toHaveBeenCalledTimes(2);
      releaseFile();
      releaseBuild();
      await vi.advanceTimersByTimeAsync(2000);
      expect(filePoll).toHaveBeenCalledTimes(2);
      expect(buildPoll).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("refreshes a topic once when an event marks its snapshot stale", async () => {
    const poll = vi.fn().mockResolvedValue({ version: 2 });
    const receive = vi.fn();
    const client = createCustomEventsClient({
      active: () => true,
      onActiveChange: () => () => {},
      open: async (_connection, _topics, _signal, deliver) => {
        deliver("group-rooms", { version: 1 });
      },
    });
    const release = client({ httpBaseUrl: "https://host.test" }, "group-rooms", {
      poll,
      interval: () => 1000,
      refreshOnEvent: () => true,
      receive,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(poll).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenCalledWith({ version: 2 }, expect.anything());
    release();
  });

  it("stops retrying on 401 unauthorized in SSE and fallback polling until credentials change", async () => {
    vi.useFakeTimers();
    try {
      let active = true;
      let wake = () => {};
      const open = vi.fn(
        async (connection: { readonly bearerToken?: string | null | undefined }) => {
          if (connection.bearerToken === "expired") {
            throw Object.assign(new Error("HTTP 401"), { status: 401 });
          }
        },
      );
      const client = createCustomEventsClient({
        open,
        active: () => active,
        onActiveChange: (listener) => {
          wake = listener;
          return vi.fn();
        },
      });
      const onError = vi.fn();
      const poll = vi.fn(async () => null);
      const releaseExpired = client(
        { httpBaseUrl: "https://host.test", bearerToken: "expired" },
        "file-transfer",
        { poll, interval: () => 500, receive: vi.fn(), onError },
      );

      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toMatchObject({
        status: 401,
        code: "unauthorized",
        requiresReauth: true,
      });

      // Must not retry after backoff or foreground wakeup while credentials remain expired.
      await vi.advanceTimersByTimeAsync(60_000);
      active = false;
      wake();
      active = true;
      wake();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(open).toHaveBeenCalledTimes(1);
      expect(poll).not.toHaveBeenCalled();

      // Reconnecting with fresh credentials creates a clean host entry.
      const releaseFresh = client(
        { httpBaseUrl: "https://host.test", bearerToken: "fresh" },
        "file-transfer",
        { poll, interval: () => 500, receive: vi.fn() },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledTimes(2);

      releaseExpired();
      releaseFresh();
      await vi.advanceTimersByTimeAsync(0);

      // Fallback polling also stops immediately when poll returns a 401 failure payload.
      const pollOnError = vi.fn();
      const failingPoll = vi.fn(async () => ({ ok: false, status: 401, error: "unauthorized" }));
      const pollClient = createCustomEventsClient({
        open: null,
        active: () => true,
        onActiveChange: () => () => {},
      });
      const releasePoll = pollClient(
        { httpBaseUrl: "https://host.test", bearerToken: "expired-poll" },
        "file-transfer",
        { poll: failingPoll, interval: () => 500, receive: vi.fn(), onError: pollOnError },
      );
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(failingPoll).toHaveBeenCalledTimes(1);
      expect(pollOnError).toHaveBeenCalledTimes(1);
      expect(pollOnError.mock.calls[0]?.[0]).toMatchObject({
        status: 401,
        code: "unauthorized",
        requiresReauth: true,
      });
      releasePoll();
    } finally {
      vi.useRealTimers();
    }
  });

  it("parses SSE frames incrementally across CRLF, LF, lone CR, and multi-line chunk boundaries", async () => {
    const frames: Array<{ readonly event: string; readonly data: string }> = [];
    const parser = createIncrementalSseFrameParser((event, data) => {
      frames.push({ event, data });
    });

    // Split CRLF and frame delimiters right across chunk edges, including a lone CR sequence.
    const pieces = [
      "event: load-queue\r",
      '\ndata: {"topic":"load-queue",',
      '"kind":"snapshot"}\r',
      "\n\r",
      "\nevent: file-transfer\n",
      "data: line1\r\n",
      "data: line2\n",
      "\n",
      "data: keep\r",
      "mid\r\n\r\n",
      "data: trail\r",
      "\r",
      "\n\n",
    ];
    for (const piece of pieces) {
      parser.push(piece);
    }

    expect(frames).toEqual([
      { event: "load-queue", data: '{"topic":"load-queue","kind":"snapshot"}' },
      { event: "file-transfer", data: "line1\nline2" },
      { event: "", data: "keep\rmid" },
      { event: "", data: "trail\r" },
    ]);

    // End-to-end streaming test through consumeMobileEventStream + load-queue topic parsing.
    const encoder = new TextEncoder();
    const payload = {
      version: 3,
      enabled: true,
      maxConcurrent: 3,
      active: [],
      queued: [],
      updatedAt: "2026-12-11T00:00:00.000Z",
    };
    const rawStreamText = [
      `: ping\r\n\r\n`,
      `event: load-queue\r\n`,
      `data: ${JSON.stringify({ topic: "load-queue", kind: "update", payload, timestamp: 1234 })}\r\n\r\n`,
    ].join("");
    const byteChunks = Array.from(rawStreamText, (ch) => encoder.encode(ch));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of byteChunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    });

    const receivedTopics: Array<{ readonly topic: string; readonly payload: unknown }> = [];
    await consumeMobileEventStream({
      connection: { httpBaseUrl: "https://host.test", bearerToken: "tok" },
      pathname: "/api/custom/events?topics=load-queue",
      signal: new AbortController().signal,
      fetchImpl,
      onFrame(event, data) {
        const parsed = parseMobileCustomEventMessage(event, data);
        if (parsed) {
          receivedTopics.push({ topic: parsed.topic, payload: parsed.payload });
        }
      },
    });

    expect(receivedTopics).toEqual([{ topic: "load-queue", payload }]);
  });
});
