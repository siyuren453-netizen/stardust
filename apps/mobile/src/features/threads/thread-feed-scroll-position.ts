import type { ThreadHistoryMeta } from "@t3tools/client-runtime/state/thread-history-merge";

export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function automaticHistoryCursor(
  history: Pick<ThreadHistoryMeta, "historyCursor" | "hasMoreHistory" | "loading" | "error">,
  ready: boolean,
) {
  return ready && history.hasMoreHistory && !history.loading && history.error === null
    ? history.historyCursor
    : null;
}

export function createShortFeedHistoryLoader() {
  const requested = new Set<string>();
  let stopped = false;
  return {
    stop() {
      stopped = true;
    },
    take(cursor: string, contentHeight: number, viewportHeight: number, followingEnd: boolean) {
      if (
        stopped ||
        !followingEnd ||
        viewportHeight <= 0 ||
        contentHeight <= 0 ||
        contentHeight > viewportHeight + 1 ||
        requested.size >= 3 ||
        requested.has(cursor)
      ) {
        return false;
      }
      requested.add(cursor);
      return true;
    },
  };
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}
