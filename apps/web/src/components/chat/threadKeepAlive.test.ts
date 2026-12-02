import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { DraftId } from "../../composerDraftStore";
import {
  MAX_KEPT_ALIVE_TIMELINES,
  reconcileKeepAliveTimelines,
  resolveParkedThreadTarget,
  threadRouteTargetKey,
  type KeepAliveTimelineSlot,
} from "./threadKeepAlive";

const ENV_ID = EnvironmentId.make("env-local");

function serverRef(id: string): ScopedThreadRef {
  return {
    environmentId: ENV_ID,
    threadId: ThreadId.make(id),
  };
}

describe("threadKeepAlive", () => {
  it("formats stable keys for server and draft targets", () => {
    expect(threadRouteTargetKey(null)).toBeNull();
    expect(threadRouteTargetKey({ kind: "server", threadRef: serverRef("t-1") })).toBe(
      "env-local:t-1",
    );
    expect(threadRouteTargetKey({ kind: "draft", draftId: "draft-1" as DraftId })).toBe(
      "draft:draft-1",
    );
  });

  it("retains the last shown thread while navigating to utility pages and evicts deleted or dead targets", () => {
    const threadA = { kind: "server" as const, threadRef: serverRef("thread-a") };
    const threadB = { kind: "server" as const, threadRef: serverRef("thread-b") };
    const draft = { kind: "draft" as const, draftId: "draft-a" as DraftId };

    expect(resolveParkedThreadTarget({ currentParked: null, shownTarget: threadA })).toEqual(
      threadA,
    );
    expect(resolveParkedThreadTarget({ currentParked: threadA, shownTarget: null })).toEqual(
      threadA,
    );
    expect(resolveParkedThreadTarget({ currentParked: threadA, shownTarget: threadB })).toEqual(
      threadB,
    );
    expect(
      resolveParkedThreadTarget({
        currentParked: threadA,
        shownTarget: null,
        isServerThreadEvicted: (ref) => ref.threadId === threadA.threadRef.threadId,
      }),
    ).toBeNull();

    // Draft promotion upgrades parked draft to its live server target.
    expect(
      resolveParkedThreadTarget({
        currentParked: draft,
        shownTarget: null,
        getPromotedDraftRedirect: () => threadB.threadRef,
      }),
    ).toEqual(threadB);
    expect(
      resolveParkedThreadTarget({
        currentParked: draft,
        shownTarget: null,
        getPromotedDraftRedirect: () => threadB.threadRef,
        isServerThreadEvicted: () => true,
      }),
    ).toBeNull();
    expect(
      resolveParkedThreadTarget({
        currentParked: draft,
        shownTarget: null,
        isDraftAlive: () => false,
      }),
    ).toBeNull();
  });

  it("caps server timeline slots with LRU eviction while preserving DOM slot order", () => {
    let slots: ReadonlyArray<KeepAliveTimelineSlot> = [];

    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/a",
      activeIsDraft: false,
      nextSeq: 1,
    });
    // Referential identity is preserved when nothing changes.
    expect(
      reconcileKeepAliveTimelines({
        currentSlots: slots,
        activeThreadKey: "env-local/a",
        activeIsDraft: false,
        nextSeq: 1,
      }),
    ).toBe(slots);

    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/b",
      activeIsDraft: false,
      nextSeq: 2,
    });
    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/c",
      activeIsDraft: false,
      nextSeq: 3,
    });
    expect(slots.map((slot) => slot.threadKey)).toEqual([
      "env-local/a",
      "env-local/b",
      "env-local/c",
    ]);

    // Revisiting A refreshes its recency without reordering existing DOM slots.
    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/a",
      activeIsDraft: false,
      nextSeq: 4,
    });
    expect(slots.map((slot) => slot.threadKey)).toEqual([
      "env-local/a",
      "env-local/b",
      "env-local/c",
    ]);

    // Visiting D evicts the least-recently-used slot (B), keeping count <= MAX_KEPT_ALIVE_TIMELINES.
    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/d",
      activeIsDraft: false,
      nextSeq: 5,
    });
    expect(slots).toHaveLength(MAX_KEPT_ALIVE_TIMELINES);
    expect(slots.map((slot) => slot.threadKey)).toEqual([
      "env-local/a",
      "env-local/c",
      "env-local/d",
    ]);
  });

  it("evicts inactive drafts and deleted/archived/hidden server timelines", () => {
    let slots: ReadonlyArray<KeepAliveTimelineSlot> = reconcileKeepAliveTimelines({
      currentSlots: [],
      activeThreadKey: "draft:1",
      activeIsDraft: true,
      nextSeq: 1,
    });
    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/a",
      activeIsDraft: false,
      nextSeq: 2,
    });
    expect(slots.map((slot) => slot.threadKey)).toEqual(["env-local/a"]);

    slots = reconcileKeepAliveTimelines({
      currentSlots: slots,
      activeThreadKey: "env-local/b",
      activeIsDraft: false,
      nextSeq: 3,
      isThreadEvicted: (key) => key === "env-local/a",
    });
    expect(slots.map((slot) => slot.threadKey)).toEqual(["env-local/b"]);
  });
});
