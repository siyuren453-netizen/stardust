import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { clearEnteringMessageId, nextEnteringMessageState } from "./timelineMessageEnter";

function messageRow(id: string, role: "user" | "assistant" | "system" = "assistant") {
  return {
    id,
    kind: "message",
    message: { role },
  } as unknown as MessagesTimelineRow;
}

function workRow(id: string) {
  return {
    id,
    kind: "work",
  } as unknown as MessagesTimelineRow;
}

describe("timelineMessageEnter", () => {
  it("does not animate the initial batch of messages when opening a thread", () => {
    const initial = nextEnteringMessageState(null, "thread-1", [
      messageRow("m1", "user"),
      messageRow("m2", "assistant"),
    ]);
    expect(initial.enteringIds.size).toBe(0);
    expect([...initial.knownIds]).toEqual(["m1", "m2"]);
  });

  it("animates newly appended user and assistant messages and clears after animation ends", () => {
    const initial = nextEnteringMessageState(null, "thread-1", [
      messageRow("m1", "user"),
      messageRow("m2", "assistant"),
    ]);
    const afterSend = nextEnteringMessageState(initial, "thread-1", [
      messageRow("m1", "user"),
      messageRow("m2", "assistant"),
      workRow("w1"),
      messageRow("m3", "user"),
    ]);
    expect([...afterSend.enteringIds]).toEqual(["m3"]);

    const afterReply = nextEnteringMessageState(afterSend, "thread-1", [
      messageRow("m1", "user"),
      messageRow("m2", "assistant"),
      workRow("w1"),
      messageRow("m3", "user"),
      messageRow("m4", "assistant"),
    ]);
    expect([...afterReply.enteringIds]).toEqual(["m3", "m4"]);

    const settled = clearEnteringMessageId(afterReply, "m3");
    expect([...settled.enteringIds]).toEqual(["m4"]);
    expect(clearEnteringMessageId(settled, "m3")).toBe(settled);
  });

  it("skips animations for bulk history loads and resets when switching threads", () => {
    const initial = nextEnteringMessageState(null, "thread-1", [messageRow("m5", "assistant")]);
    const afterHistory = nextEnteringMessageState(initial, "thread-1", [
      messageRow("m1", "user"),
      messageRow("m2", "assistant"),
      messageRow("m3", "user"),
      messageRow("m4", "assistant"),
      messageRow("m5", "assistant"),
    ]);
    expect(afterHistory.enteringIds.size).toBe(0);

    const switched = nextEnteringMessageState(afterHistory, "thread-2", [
      messageRow("t2-m1", "user"),
    ]);
    expect(switched.identity).toBe("thread-2");
    expect(switched.enteringIds.size).toBe(0);
  });
});
