import { describe, expect, it } from "vite-plus/test";
import {
  automaticHistoryCursor,
  createShortFeedHistoryLoader,
  resolveThreadFeedSubmissionAnchor,
  resolveThreadWorkGroupInitialScroll,
} from "./thread-feed-scroll-position";

describe("short feed history", () => {
  it("only offers a page while the thread and its history are ready", () => {
    const history = { hasMoreHistory: true, historyCursor: "page", error: null, loading: false };
    expect(automaticHistoryCursor(history, true)).toBe("page");
    expect(automaticHistoryCursor(history, false)).toBeNull();
    expect(automaticHistoryCursor({ ...history, loading: true }, true)).toBeNull();
    expect(automaticHistoryCursor({ ...history, hasMoreHistory: false }, true)).toBeNull();
    expect(automaticHistoryCursor({ ...history, error: "failed" }, true)).toBeNull();
  });

  it("requires a measured short list following the end and stops after interaction", () => {
    const loader = createShortFeedHistoryLoader();
    expect(loader.take("a", 480, 0, true)).toBe(false);
    expect(loader.take("a", 0, 600, true)).toBe(false);
    expect(loader.take("a", 610, 600, true)).toBe(false);
    expect(loader.take("a", 480, 600, false)).toBe(false);
    expect(loader.take("a", 480, 600, true)).toBe(true);
    loader.stop();
    expect(loader.take("b", 480, 600, true)).toBe(false);
  });

  it("loads at most three different pages per conversation", () => {
    const loader = createShortFeedHistoryLoader();
    const request = (cursor: string) => loader.take(cursor, 400, 600, true);
    expect(["a", "a", "b", "a", "c", "d"].map(request)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });
});

describe("tool-group scroll restoration", () => {
  const position = {
    rowId: "read-output",
    offsetWithinRow: 80,
    scrollOffset: 600,
  };

  it("restores the visible row and its detail offset rather than stale absolute pixels", () => {
    const before = [{ id: "first" }, { id: "read-output" }, { id: "last" }];
    const after = [{ id: "older" }, ...before];
    expect(resolveThreadWorkGroupInitialScroll(before, position)).toEqual({
      index: 1,
      viewOffset: -80,
    });
    expect(resolveThreadWorkGroupInitialScroll(after, position)).toEqual({
      index: 2,
      viewOffset: -80,
    });
  });
});

describe("resolveThreadFeedSubmissionAnchor", () => {
  it("keeps an offline first message at the end", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "offline-first",
        hasStartedTurn: false,
        hasUserMessage: false,
        queuedMessageCount: 0,
        deliveryDeferred: true,
      }),
    ).toBeNull();
  });

  it("anchors the first user message in a thread", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "first-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBe("first-message");
  });

  it("preserves the first-message anchor when another message is queued", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: "first-message",
        submittedMessageId: "second-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 1,
      }),
    ).toBe("first-message");
  });

  it("keeps the first message's anchor, not the follow-up's, after a user message appears", () => {
    const followUp = {
      submittedMessageId: "second-message",
      hasStartedTurn: true,
      hasUserMessage: true,
      deliveryDeferred: false,
      queuedMessageCount: 0,
    };
    expect(
      resolveThreadFeedSubmissionAnchor({ ...followUp, currentAnchorMessageId: "first-message" }),
    ).toBe("first-message");
    expect(
      resolveThreadFeedSubmissionAnchor({ ...followUp, currentAnchorMessageId: null }),
    ).toBeNull();
  });

  // regression: #7897 stop pushing follow-up messages to the top
  it("does not anchor a thread that has already started a turn", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "second-message",
        hasStartedTurn: true,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBeNull();
  });
});
