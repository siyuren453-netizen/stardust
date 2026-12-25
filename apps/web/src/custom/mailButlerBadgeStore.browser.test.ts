import { describe, expect, it, vi } from "vite-plus/test";
import { fakeTimers } from "../../test/render";
import type { MailStatus } from "./mailButlerClient";

const mocks = vi.hoisted(() => ({
  getMailButlerStatus: vi.fn<() => Promise<MailStatus>>(),
  consumeCustomEvents: vi.fn(),
}));

vi.mock("./mailButlerClient", () => ({
  getMailButlerStatus: mocks.getMailButlerStatus,
}));

vi.mock("./customEventsClient", () => ({
  consumeCustomEvents: mocks.consumeCustomEvents,
}));

import { publishMailButlerBadge, subscribeMailRefresh } from "./mailButlerBadgeStore";

function statusWithUnread(totalUnread: number): MailStatus {
  return {
    installed: true,
    daemonRunning: true,
    lastSyncAt: "2026-12-25T10:00:00Z",
    totalUnread,
    accounts: [],
    folders: [],
  };
}

describe("mailButlerBadgeStore", () => {
  it("refreshes on mail-butler SSE updates and 3-minute visible fallback even with only a refresh subscriber", async () => {
    using _timers = fakeTimers();
    using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.clearAllMocks();
    publishMailButlerBadge(0);

    let streamInput:
      | {
          readonly topic: string;
          readonly signal: AbortSignal;
          readonly onMessage: (payload: unknown, kind: string) => void;
          readonly onReconnect?: () => void;
        }
      | undefined;

    mocks.consumeCustomEvents.mockImplementation((input) => {
      streamInput = input;
      return new Promise<number>(() => undefined);
    });
    mocks.getMailButlerStatus
      .mockResolvedValueOnce(statusWithUnread(2))
      .mockResolvedValueOnce(statusWithUnread(5))
      .mockResolvedValueOnce(statusWithUnread(7));

    const received: number[] = [];
    const unsubscribe = subscribeMailRefresh((status) => {
      received.push(status.totalUnread);
    });

    try {
      await vi.waitFor(() => expect(received).toEqual([2]));
      expect(streamInput?.topic).toBe("mail-butler");

      // SSE update triggers immediate refresh while visible.
      streamInput?.onMessage({ unread: 5 }, "update");
      await vi.waitFor(() => expect(received).toEqual([2, 5]));

      // Hidden tab skips 3-minute fallback polling.
      visibility.mockReturnValue("hidden");
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(mocks.getMailButlerStatus).toHaveBeenCalledTimes(2);

      // Returning visible and hitting 3-minute interval triggers fallback refresh.
      visibility.mockReturnValue("visible");
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      await vi.waitFor(() => expect(received).toEqual([2, 5, 7]));
    } finally {
      unsubscribe();
    }

    expect(streamInput?.signal.aborted).toBe(true);
  });
});
