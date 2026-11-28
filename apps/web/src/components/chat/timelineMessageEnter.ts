import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export interface EnteringMessageState {
  readonly identity: string;
  readonly knownIds: ReadonlySet<string>;
  readonly enteringIds: ReadonlySet<string>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

function isAnimatableMessageRow(row: MessagesTimelineRow): boolean {
  return (row.kind === "message" && row.message.role !== "system") || row.kind === "sent-message";
}

/**
 * Tracks newly appended user/assistant message rows in the active thread so only fresh messages
 * animate in, while initial loads, history paging, and virtualized scroll recycling stay static.
 */
export function nextEnteringMessageState(
  previous: EnteringMessageState | null,
  identity: string,
  rows: ReadonlyArray<MessagesTimelineRow>,
): EnteringMessageState {
  const currentIds = rows.filter(isAnimatableMessageRow).map((row) => row.id);
  if (previous === null || previous.identity !== identity) {
    return {
      identity,
      knownIds: new Set(currentIds),
      enteringIds: EMPTY_IDS,
    };
  }
  const added = currentIds.filter((id) => !previous.knownIds.has(id));
  if (added.length === 0) {
    return previous;
  }
  const nextKnown = new Set(previous.knownIds);
  for (const id of added) {
    nextKnown.add(id);
  }
  const shouldAnimate = added.length <= 3 && (previous.knownIds.size > 0 || added.length <= 2);
  if (!shouldAnimate) {
    return {
      identity,
      knownIds: nextKnown,
      enteringIds: previous.enteringIds,
    };
  }
  const nextEntering = new Set(previous.enteringIds);
  for (const id of added) {
    nextEntering.add(id);
  }
  return {
    identity,
    knownIds: nextKnown,
    enteringIds: nextEntering,
  };
}

export function clearEnteringMessageId(
  previous: EnteringMessageState,
  rowId: string,
): EnteringMessageState {
  if (!previous.enteringIds.has(rowId)) {
    return previous;
  }
  const nextEntering = new Set(previous.enteringIds);
  nextEntering.delete(rowId);
  return {
    ...previous,
    enteringIds: nextEntering,
  };
}
