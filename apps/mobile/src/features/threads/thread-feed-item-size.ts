import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";
import type { ThreadFeedEntry } from "../../lib/threadActivity";

// Content-driven rows must be measured by LegendList: returning a fixed size
// makes the list skip native measurement entirely.
const TURN_FOLD_HEIGHT = 42;
const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

export function hasVariableRunFoldContent(
  entry: Pick<
    Extract<ThreadFeedEntry, { type: "run-fold" }>,
    "expanded" | "preview" | "deferredWorkItemIds"
  >,
): boolean {
  return (
    (!entry.expanded && Boolean(entry.preview)) ||
    (entry.expanded && (entry.deferredWorkItemIds?.length ?? 0) > 0)
  );
}

export function resolveThreadFeedFixedItemSize(
  entryType: ThreadFeedEntry["type"],
  options?: { readonly hasVariableContent?: boolean },
): number | undefined {
  if (options?.hasVariableContent) {
    return undefined;
  }
  switch (entryType) {
    case "run-fold":
      return TURN_FOLD_HEIGHT;
    case "work-toggle":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "activity-group":
    case "message":
      return undefined;
  }
}
