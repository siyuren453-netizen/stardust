import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";
import type { ThreadFeedEntry } from "../../lib/threadActivity";

// Content-driven rows must be measured by LegendList: returning a fixed size
// makes the list skip native measurement entirely.
export const TURN_FOLD_ROW_MIN_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;
export const TURN_FOLD_PADDING_TOP = 2;
export const TURN_FOLD_PADDING_BOTTOM = 4;
export const TURN_FOLD_HEIGHT =
  TURN_FOLD_ROW_MIN_HEIGHT + TURN_FOLD_PADDING_TOP + TURN_FOLD_PADDING_BOTTOM;
const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

export const STEPS_BUTTON_BOTTOM_GAP = 8;
// Steps pill is min-h-9 (36pt) sitting 8pt above the composer, plus 8pt clearance above it.
export const STEPS_BUTTON_COVERAGE = 36 + STEPS_BUTTON_BOTTOM_GAP * 2;

export function hasVariableRunFoldContent(
  entry: Pick<
    Extract<ThreadFeedEntry, { type: "run-fold" }>,
    "expanded" | "preview" | "deferredWorkItemIds" | "workingSince"
  >,
  options?: {
    readonly loading?: boolean;
    readonly hasError?: boolean;
  },
): boolean {
  return (
    entry.expanded ||
    Boolean(options?.loading) ||
    Boolean(options?.hasError) ||
    (entry.expanded && (entry.deferredWorkItemIds?.length ?? 0) > 0)
  );
}

export function resolveThreadFeedOverlayCoverage(input: {
  readonly showFloatingStatus: boolean;
  readonly floatingStatusCoverage: number;
  readonly showStepsButton: boolean;
}): number {
  if (input.showFloatingStatus) {
    return input.floatingStatusCoverage;
  }
  if (input.showStepsButton) {
    return STEPS_BUTTON_COVERAGE;
  }
  return 0;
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
