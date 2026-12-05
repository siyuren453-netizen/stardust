import { describe, expect, it, vi } from "vite-plus/test";
import { createCustomEventsClient } from "./customEventsClient";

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
});
