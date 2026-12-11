import { expect, it, vi } from "vite-plus/test";
import { createPollingSseClient, type PollingSseConnection } from "./pollingSseClient.ts";
import { consumeSseStream, createIncrementalSseFrameParser, SseStatusError } from "./sseClient.ts";

it("reads UTF-8 frames split one byte at a time across CRLF delimiters", async () => {
  const bytes = new TextEncoder().encode(": heartbeat\r\n\r\nevent: snapshot\r\ndata: 🌙\r\n\r\n");
  const onFrame = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  await consumeSseStream({
    signal: new AbortController().signal,
    open: async () => new Response(body),
    onFrame,
  });
  expect(onFrame.mock.calls).toEqual([["snapshot", "🌙"]]);

  const onLegacyFrame = vi.fn();
  const parser = createIncrementalSseFrameParser(onLegacyFrame, undefined, {
    allowLoneCarriageReturn: true,
  });
  parser.push("data: first\r\r");
  parser.push("data:");
  parser.push(" second\r\r");
  parser.finish();
  expect(onLegacyFrame.mock.calls).toEqual([
    ["message", "first"],
    ["message", "second"],
  ]);
});

it("resumes a multiplexed connection when a subscribed host's polling fallback expires", async () => {
  vi.useFakeTimers();
  try {
    const open = vi.fn<PollingSseConnection<string, string>>();
    open
      .mockRejectedValueOnce(new SseStatusError(405))
      .mockImplementation(async (_key, _topics, _signal, deliver) => {
        deliver("group-rooms", { version: 2 });
      });
    const subscribe = createPollingSseClient({
      key: (key: string) => key,
      open,
      active: () => true,
      onActiveChange: () => () => {},
    });
    const poll = vi.fn(async () => ({ version: 1 }));
    const receive = vi.fn();
    const release = subscribe("host", "group-rooms", { poll, interval: () => 10_000, receive });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(open).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenLastCalledWith({ version: 1 }, expect.anything());
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenLastCalledWith({ version: 2 }, expect.anything());
    release();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
