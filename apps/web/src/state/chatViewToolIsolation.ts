import type {
  EnvironmentThreadStructure,
  ThreadStructure,
  ThreadStructureTurnItem,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";

const ISOLATED_TOOL_CALL_ITEM_TYPES: ReadonlySet<string> = new Set([
  "file_change",
  "command_execution",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

const LIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

function isIsolatedToolCallItem(item: ThreadStructureTurnItem): boolean {
  return ISOLATED_TOOL_CALL_ITEM_TYPES.has(item.type);
}

function isBackgroundRelevantToolItem(
  item: ThreadStructureTurnItem,
  liveRunIds: ReadonlySet<string>,
  providerPendingTaskIds: ReadonlySet<string>,
): boolean {
  if (item.runId === null || !liveRunIds.has(item.runId)) {
    return true;
  }
  if (
    item.type === "command_execution" &&
    (item.monitor === true || item.completionWake === "always")
  ) {
    return true;
  }
  const nativeId = item.nativeItemRef?.nativeId;
  return typeof nativeId === "string" && providerPendingTaskIds.has(nativeId);
}

function sameFilteredItems<T>(
  previous: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  include: (item: T) => boolean,
  same: (left: T, right: T) => boolean,
): boolean {
  let prevIndex = 0;
  let nextIndex = 0;
  while (true) {
    while (prevIndex < previous.length && !include(previous[prevIndex]!)) {
      prevIndex += 1;
    }
    while (nextIndex < next.length && !include(next[nextIndex]!)) {
      nextIndex += 1;
    }
    const prevDone = prevIndex >= previous.length;
    const nextDone = nextIndex >= next.length;
    if (prevDone || nextDone) {
      return prevDone && nextDone;
    }
    if (!same(previous[prevIndex]!, next[nextIndex]!)) {
      return false;
    }
    prevIndex += 1;
    nextIndex += 1;
  }
}

function sameVisibleRow(
  left: ThreadStructureVisibleTurnItem,
  right: ThreadStructureVisibleTurnItem,
): boolean {
  return (
    left === right ||
    (left.position === right.position &&
      left.visibility === right.visibility &&
      left.sourceThreadId === right.sourceThreadId &&
      left.sourceItemId === right.sourceItemId &&
      left.item === right.item)
  );
}

function liveRunToolPresenceSignature(
  projection: ThreadStructure,
  liveRunIds: ReadonlySet<string>,
): string {
  if (liveRunIds.size === 0) return "";
  const activeWithTool = new Set<string>();
  for (const row of projection.visibleTurnItems) {
    if (
      row.item.runId !== null &&
      liveRunIds.has(row.item.runId) &&
      isIsolatedToolCallItem(row.item)
    ) {
      activeWithTool.add(row.item.runId);
    }
  }
  if (activeWithTool.size === 0) return "";
  return [...activeWithTool].toSorted().join(",");
}

/**
 * Whether `previous` and `next` differ only in live tool-call turn items that
 * `ThreadTimeline` and `TaskTrailHost` read directly, so `ChatView` and
 * `ChatComposer` can skip re-rendering during tool bursts.
 */
export function sameChatViewProjectionApartFromToolCalls(
  previous: EnvironmentThreadStructure,
  next: EnvironmentThreadStructure,
): boolean {
  if (previous === next) return true;
  if (previous.environmentId !== next.environmentId) return false;

  const prevProj = previous.projection;
  const nextProj = next.projection;
  if (prevProj === nextProj) return true;

  for (const key of Object.keys(nextProj) as Array<keyof ThreadStructure>) {
    if (key === "turnItems" || key === "visibleTurnItems") continue;
    if (prevProj[key] !== nextProj[key]) return false;
  }
  for (const key of Object.keys(prevProj) as Array<keyof ThreadStructure>) {
    if (key === "turnItems" || key === "visibleTurnItems") continue;
    if (prevProj[key] !== nextProj[key]) return false;
  }

  if ((prevProj.turnItems.length === 0) !== (nextProj.turnItems.length === 0)) {
    return false;
  }
  if ((prevProj.visibleTurnItems.length === 0) !== (nextProj.visibleTurnItems.length === 0)) {
    return false;
  }

  if (
    deriveWorkspaceMutationId(prevProj.visibleTurnItems, null) !==
    deriveWorkspaceMutationId(nextProj.visibleTurnItems, null)
  ) {
    return false;
  }

  const liveRunIds = new Set(
    nextProj.runs.filter((run) => LIVE_RUN_STATUSES.has(run.status)).map((run) => run.id),
  );
  if (
    liveRunToolPresenceSignature(prevProj, liveRunIds) !==
    liveRunToolPresenceSignature(nextProj, liveRunIds)
  ) {
    return false;
  }

  const providerPendingTaskIds = new Set<string>();
  for (const providerThread of nextProj.providerThreads) {
    for (const task of providerThread.pendingBackgroundTasks ?? []) {
      providerPendingTaskIds.add(task.taskId);
    }
  }

  const keepTurnItem = (item: ThreadStructureTurnItem): boolean =>
    !isIsolatedToolCallItem(item) ||
    isBackgroundRelevantToolItem(item, liveRunIds, providerPendingTaskIds);

  const keepVisibleTurnItem = (row: ThreadStructureVisibleTurnItem): boolean =>
    keepTurnItem(row.item);

  return (
    sameFilteredItems(prevProj.turnItems, nextProj.turnItems, keepTurnItem, Object.is) &&
    sameFilteredItems(
      prevProj.visibleTurnItems,
      nextProj.visibleTurnItems,
      keepVisibleTurnItem,
      sameVisibleRow,
    )
  );
}
