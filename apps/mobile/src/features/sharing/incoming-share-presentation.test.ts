import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  transitionIncomingSharePresentation,
  recentIncomingShareThreads,
} from "./incoming-share-presentation";

it("recommends the current open thread, then orders the remaining choices by last open", () => {
  const environmentId = EnvironmentId.make("env");
  const projectId = ProjectId.make("project");
  const thread = (id: string, openedAt: number) => ({
    id: ThreadId.make(id),
    environmentId,
    projectId,
    title: id,
    archivedAt: null,
    settledOverride: null,
    opens: { openedAt, score: 1, picks: [] },
    updatedAt: "2026-12-01T08:00:00.000Z",
  });
  const current = thread("current", 1);
  const recent = thread("recent", 3);
  const older = thread("older", 2);
  const settled = { ...thread("settled", 9), settledOverride: "settled" as const };
  const archived = { ...thread("archived", 10), archivedAt: "2026-12-01T08:00:00.000Z" };
  const threads = [older, archived, settled, recent, current];
  expect(recentIncomingShareThreads(threads, { environmentId, threadId: current.id })).toEqual([
    current,
    recent,
    older,
  ]);
  expect(recentIncomingShareThreads(threads, null)).toEqual([recent, older, current]);
  expect(
    recentIncomingShareThreads(threads, null, { environmentId, projectId, threadId: older.id }),
  ).toEqual([older]);
});

describe("incoming share presentation", () => {
  it("does not reopen a dismissed share when refresh returns a new object for the same id", () => {
    const presented = transitionIncomingSharePresentation(EMPTY_INCOMING_SHARE_PRESENTATION_STATE, {
      isShareSheetPresented: false,
      pendingShareId: "share-1",
    });
    expect(presented.shareIdToPresent).toBe("share-1");

    const whilePresented = transitionIncomingSharePresentation(presented.state, {
      isShareSheetPresented: true,
      pendingShareId: "share-1",
    });
    expect(whilePresented).toEqual({ state: presented.state, shareIdToPresent: null });

    const dismissed = transitionIncomingSharePresentation(whilePresented.state, {
      isShareSheetPresented: false,
      pendingShareId: "share-1",
    });
    expect(dismissed.state.dismissedShareId).toBe("share-1");

    expect(
      transitionIncomingSharePresentation(dismissed.state, {
        isShareSheetPresented: false,
        pendingShareId: "share-1",
      }),
    ).toEqual({ state: dismissed.state, shareIdToPresent: null });
  });

  it("forgets dismissal after consumption so a later handoff may reuse the id", () => {
    const dismissed = {
      presentedShareId: null,
      dismissedShareId: "share-1",
    };
    const consumed = transitionIncomingSharePresentation(dismissed, {
      isShareSheetPresented: false,
      pendingShareId: null,
    });
    expect(consumed.state).toEqual(EMPTY_INCOMING_SHARE_PRESENTATION_STATE);

    expect(
      transitionIncomingSharePresentation(consumed.state, {
        isShareSheetPresented: false,
        pendingShareId: "share-1",
      }).shareIdToPresent,
    ).toBe("share-1");
  });
});
