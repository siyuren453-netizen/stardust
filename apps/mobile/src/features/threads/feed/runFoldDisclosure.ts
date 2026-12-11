import type { RunId } from "@t3tools/contracts";

import type { ThreadFeedInteractionState } from "./types";

export function createInitialInteractionState(): ThreadFeedInteractionState {
  return {
    copiedRowId: null,
    expandedWorkGroups: {},
    expandedWorkRows: {},
    expandedTurnIds: new Set(),
    collapsedRunIds: new Set(),
    revealedMessageId: null,
  };
}

export function toggleRunFold(
  current: ThreadFeedInteractionState,
  runId: RunId,
  expandProcessByDefault: boolean,
): ThreadFeedInteractionState {
  const next = new Set(current.expandedTurnIds);
  if (expandProcessByDefault) {
    const collapsed = new Set(current.collapsedRunIds);
    if (next.delete(runId) || !collapsed.has(runId)) collapsed.add(runId);
    else collapsed.delete(runId);
    return { ...current, expandedTurnIds: next, collapsedRunIds: collapsed };
  }
  if (next.has(runId)) next.delete(runId);
  else next.add(runId);
  return { ...current, expandedTurnIds: next };
}
