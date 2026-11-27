import type { RunAttemptId, RunId } from "@t3tools/contracts";
import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";
import type { TimelineMinimapItem } from "../components/chat/timelineMinimapItems";
import { isEditableFocused } from "../lib/editableFocus";

export const OUTLINE_MIN_TURNS = 2;

const OUTLINE_MAX_SOURCE_CHARS = 1_500;
const OUTLINE_MAX_SUMMARY_CHARS = 160;
const WORK_GROUP_DETAILS_SUFFIX = ":details";
const SUBAGENT_GROUP_PREFIX = "subagent-group:";

const TERMINAL_SELECTOR = ".xterm, [data-terminal-surface]";
const BLOCKING_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-slot="popover-popup"].dropdown-glass',
].join(",");

export interface ConversationOutlineItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly turnIndex: number;
  readonly turnNumber: number;
  readonly summary: string;
  readonly searchText: string;
}

type OutlineTurnDirection = "previous" | "next";

interface OutlineShortcutEventLike {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented?: boolean;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly target?: EventTarget | null;
}

interface StepsDisclosureState<TRunId extends string = string, TAttemptId extends string = string> {
  readonly runIds: ReadonlySet<TRunId>;
  readonly workGroupIds: ReadonlySet<string>;
  readonly attemptIds: ReadonlySet<TAttemptId>;
  readonly entryIds: ReadonlySet<string>;
}

export interface StepsDisclosureSnapshot<
  TRunId extends string = string,
  TAttemptId extends string = string,
> {
  readonly threadKey: string;
  readonly runIds: ReadonlyArray<TRunId>;
  readonly workGroupIds: ReadonlyArray<string>;
  readonly attemptIds: ReadonlyArray<TAttemptId>;
  readonly entryIds: ReadonlyArray<string>;
}

interface StepsDisclosureExclusions<
  TRunId extends string = string,
  TAttemptId extends string = string,
> {
  readonly runIds?: ReadonlySet<TRunId>;
  readonly workGroupIds?: ReadonlySet<string>;
  readonly attemptIds?: ReadonlySet<TAttemptId>;
  readonly entryIds?: ReadonlySet<string>;
}

export type StepsToggleMode = "hidden" | "collapse" | "restore";

function safeSlice(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const end = splitsSurrogatePair(text, maxChars) ? maxChars - 1 : maxChars;
  return text.slice(0, end);
}

function cleanPromptText(rawText: string | null): string {
  if (rawText === null) return "";
  const bounded = safeSlice(rawText, OUTLINE_MAX_SOURCE_CHARS);
  const expanded = assistantCitationsToPlainText(
    replaceComposerContextReferences(bounded, (reference) => reference.label),
  );
  return expanded
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateSummary(text: string): string {
  if (text.length <= OUTLINE_MAX_SUMMARY_CHARS) return text;
  return `${safeSlice(text, OUTLINE_MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}

export function buildConversationOutlineItems(
  items: ReadonlyArray<TimelineMinimapItem>,
): ReadonlyArray<ConversationOutlineItem> {
  return items.map((item, turnIndex) => {
    const turnNumber = turnIndex + 1;
    const cleaned = cleanPromptText(item.userText);
    const summary = truncateSummary(cleaned);
    return {
      id: item.id,
      rowIndex: item.rowIndex,
      turnIndex,
      turnNumber,
      summary,
      searchText: `#${turnNumber} ${cleaned}`.toLowerCase(),
    };
  });
}

export function filterConversationOutlineItems(
  items: ReadonlyArray<ConversationOutlineItem>,
  query: string,
): ReadonlyArray<ConversationOutlineItem> {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return items;
  const tokens = normalized.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) return items;
  return items.filter((item) => tokens.every((token) => item.searchText.includes(token)));
}

export function resolveAdjacentOutlineTurnIndex(input: {
  readonly itemCount: number;
  readonly currentIndex: number | null;
  readonly direction: OutlineTurnDirection;
  readonly atEnd?: boolean;
}): number | null {
  if (input.itemCount < OUTLINE_MIN_TURNS) return null;
  const resolvedCurrent =
    input.currentIndex !== null && input.currentIndex >= 0 && input.currentIndex < input.itemCount
      ? input.currentIndex
      : null;

  if (resolvedCurrent === null) {
    if (input.direction === "previous") {
      return input.atEnd ? input.itemCount - 1 : null;
    }
    return input.atEnd ? null : 0;
  }

  if (input.direction === "previous") {
    return resolvedCurrent > 0 ? resolvedCurrent - 1 : null;
  }
  if (input.atEnd || resolvedCurrent >= input.itemCount - 1) {
    return null;
  }
  return resolvedCurrent + 1;
}

function isTerminalTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined") return false;
  let element = target instanceof Element ? target : null;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element !== null && element.closest(TERMINAL_SELECTOR) !== null;
}

function defaultIsEditableTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined") return false;
  return isEditableFocused(target);
}

export interface OutlineClosestLike {
  readonly closest: (selector: string) => OutlineClosestLike | null;
}

export interface OutlineElementLike extends OutlineClosestLike {
  readonly isConnected?: boolean;
  readonly offsetParent?: unknown;
}

const INACTIVE_OUTLINE_ANCESTOR_SELECTOR = '[inert], [hidden], [aria-hidden="true"]';

export function isOutlineRailVisibleAndActive(
  railElement: OutlineElementLike | null | undefined,
): boolean {
  if (!railElement) return false;
  if (railElement.isConnected === false) return false;
  if (railElement.offsetParent === null) return false;
  if (railElement.closest(INACTIVE_OUTLINE_ANCESTOR_SELECTOR) !== null) return false;
  return true;
}

export function ownsOutlineShortcutScope(input: {
  readonly railElement: OutlineElementLike | null | undefined;
  readonly viewportElement: unknown;
  readonly focusedElement: OutlineClosestLike | null;
  readonly allRails: Iterable<OutlineElementLike>;
}): boolean {
  if (!isOutlineRailVisibleAndActive(input.railElement)) return false;
  const focusedViewport =
    input.focusedElement?.closest('[data-assistant-citation-viewport="true"]') ?? null;
  if (
    focusedViewport !== null &&
    focusedViewport.closest(INACTIVE_OUTLINE_ANCESTOR_SELECTOR) === null &&
    (!("offsetParent" in focusedViewport) ||
      (focusedViewport as OutlineElementLike).offsetParent !== null)
  ) {
    return input.viewportElement !== null && focusedViewport === input.viewportElement;
  }
  for (const rail of input.allRails) {
    if (!isOutlineRailVisibleAndActive(rail)) continue;
    return rail === input.railElement;
  }
  return false;
}

export function hasOpenBlockingOverlay(doc: Document | null | undefined): boolean {
  if (!doc) return false;
  const overlays = doc.querySelectorAll<HTMLElement>(BLOCKING_OVERLAY_SELECTOR);
  for (const overlay of overlays) {
    if (
      overlay.hasAttribute("hidden") ||
      overlay.getAttribute("aria-hidden") === "true" ||
      overlay.hasAttribute("data-closed") ||
      overlay.closest("[inert]") !== null
    ) {
      continue;
    }
    return true;
  }
  return false;
}

function resolveShortcutDirection(event: OutlineShortcutEventLike): OutlineTurnDirection | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }
  if (event.key === "ArrowUp") return "previous";
  if (event.key === "ArrowDown") return "next";
  return null;
}

export function resolveOutlineShortcutAction(input: {
  readonly event: OutlineShortcutEventLike;
  readonly itemCount: number;
  readonly currentIndex: number | null;
  readonly atEnd?: boolean;
  readonly activeElement: EventTarget | null;
  readonly hasBlockingOverlay: boolean;
  readonly isEditable?: (target: EventTarget | null) => boolean;
  readonly isTerminal?: (target: EventTarget | null) => boolean;
}): { readonly direction: OutlineTurnDirection; readonly targetIndex: number } | null {
  if (input.itemCount < OUTLINE_MIN_TURNS || input.hasBlockingOverlay) return null;
  const direction = resolveShortcutDirection(input.event);
  if (direction === null) return null;

  const checkEditable = input.isEditable ?? defaultIsEditableTarget;
  const checkTerminal = input.isTerminal ?? isTerminalTarget;
  const target = input.event.target ?? null;
  if (
    checkEditable(target) ||
    checkEditable(input.activeElement) ||
    checkTerminal(target) ||
    checkTerminal(input.activeElement)
  ) {
    return null;
  }

  const targetIndex = resolveAdjacentOutlineTurnIndex({
    itemCount: input.itemCount,
    currentIndex: input.currentIndex,
    direction,
    ...(input.atEnd !== undefined ? { atEnd: input.atEnd } : {}),
  });
  return targetIndex === null ? null : { direction, targetIndex };
}

function workGroupIdFromDetailsRowId(rowId: string): string | null {
  return rowId.endsWith(WORK_GROUP_DETAILS_SUFFIX)
    ? rowId.slice(0, -WORK_GROUP_DETAILS_SUFFIX.length)
    : null;
}

function isActiveSubagentEventRow(row: Extract<MessagesTimelineRow, { kind: "event" }>): boolean {
  const members = row.subagents ?? [row.projectedItem];
  return members.some(
    ({ item }) =>
      item.type === "subagent" && (item.status === "running" || item.status === "waiting"),
  );
}

export function deriveTimelineStepsScope(input: {
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly isWorking: boolean;
  readonly runningRunId: RunId | null;
  readonly expandedEntries: ReadonlySet<string>;
  readonly activeFindRunId?: RunId | undefined;
  readonly activeFindAttemptId?: RunAttemptId | undefined;
  /** Bumped when expandedEntries is mutated in place so callers recompute cleanly. */
  readonly disclosureVersion?: number;
}): {
  readonly hasVisibleExpanded: boolean;
  readonly liveExclusions: {
    readonly runIds: ReadonlySet<RunId>;
    readonly workGroupIds: ReadonlySet<string>;
    readonly attemptIds: ReadonlySet<RunAttemptId>;
    readonly entryIds: ReadonlySet<string>;
  };
} {
  void input.disclosureVersion;
  const runIds = new Set<RunId>();
  const workGroupIds = new Set<string>();
  const attemptIds = new Set<RunAttemptId>();
  const entryIds = new Set<string>();

  if (input.isWorking && input.runningRunId !== null) {
    runIds.add(input.runningRunId);
  }
  if (input.activeFindRunId !== undefined) {
    runIds.add(input.activeFindRunId);
  }
  if (input.activeFindAttemptId !== undefined) {
    attemptIds.add(input.activeFindAttemptId);
  }

  if (input.isWorking) {
    for (const row of input.rows) {
      if (row.kind === "work-live") {
        workGroupIds.add(row.groupId);
        for (const entry of row.groupedEntries) {
          entryIds.add(entry.id);
        }
      } else if (row.kind === "thinking" && row.groupId !== undefined) {
        workGroupIds.add(row.groupId);
      }
    }
    for (const row of input.rows) {
      if (row.kind === "work" && row.isExpandedToolGroup) {
        const groupId = workGroupIdFromDetailsRowId(row.id);
        if (groupId !== null && workGroupIds.has(groupId)) {
          for (const entry of row.groupedEntries) {
            entryIds.add(entry.id);
          }
        }
      }
    }
  }

  for (const row of input.rows) {
    if (
      row.kind === "event" &&
      row.projectedItem.item.type === "subagent" &&
      isActiveSubagentEventRow(row)
    ) {
      entryIds.add(`${SUBAGENT_GROUP_PREFIX}${row.id}`);
    }
  }

  let hasVisibleExpanded = false;
  for (const row of input.rows) {
    if (row.kind === "turn-fold" && row.expanded && !runIds.has(row.runId)) {
      hasVisibleExpanded = true;
      break;
    }
    if (row.kind === "attempt-fold" && row.expanded && !attemptIds.has(row.attemptId)) {
      hasVisibleExpanded = true;
      break;
    }
    if (row.kind === "work-toggle" && row.expanded && !workGroupIds.has(row.groupId)) {
      hasVisibleExpanded = true;
      break;
    }
    if (row.kind === "work" && row.isExpandedToolGroup) {
      const groupId = workGroupIdFromDetailsRowId(row.id);
      if (
        (groupId === null || !workGroupIds.has(groupId)) &&
        row.groupedEntries.some(
          (entry) => input.expandedEntries.has(entry.id) && !entryIds.has(entry.id),
        )
      ) {
        hasVisibleExpanded = true;
        break;
      }
    }
    if (row.kind === "event" && row.projectedItem.item.type === "subagent") {
      const subagentGroupKey = `${SUBAGENT_GROUP_PREFIX}${row.id}`;
      if (input.expandedEntries.has(subagentGroupKey) && !entryIds.has(subagentGroupKey)) {
        hasVisibleExpanded = true;
        break;
      }
    }
  }

  return {
    hasVisibleExpanded,
    liveExclusions: {
      runIds,
      workGroupIds,
      attemptIds,
      entryIds,
    },
  };
}

export function collectAffectedDisclosureRowIds(input: {
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly changedEntryIds: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  if (input.changedEntryIds.length === 0) return [];
  const changed = new Set(input.changedEntryIds);
  const affected: string[] = [];
  for (const row of input.rows) {
    if (
      row.kind === "event" &&
      row.projectedItem.item.type === "subagent" &&
      (row.subagents?.length ?? 1) > 1 &&
      changed.has(`${SUBAGENT_GROUP_PREFIX}${row.id}`)
    ) {
      affected.push(row.id);
    } else if (
      row.kind === "work" &&
      row.isExpandedToolGroup &&
      row.groupedEntries.some((entry) => changed.has(entry.id))
    ) {
      affected.push(row.id);
    }
  }
  return affected;
}

function partitionSet<T extends string>(
  source: ReadonlySet<T>,
  excluded?: ReadonlySet<T>,
): { readonly retained: Set<T>; readonly removed: T[] } {
  const retained = new Set<T>();
  const removed: T[] = [];
  for (const item of source) {
    if (excluded?.has(item)) {
      retained.add(item);
    } else {
      removed.push(item);
    }
  }
  return { retained, removed };
}

function snapshotHasItems(snapshot: StepsDisclosureSnapshot<string, string>): boolean {
  return (
    snapshot.runIds.length > 0 ||
    snapshot.workGroupIds.length > 0 ||
    snapshot.attemptIds.length > 0 ||
    snapshot.entryIds.length > 0
  );
}

export function collapseHistoricalSteps<
  TRunId extends string = string,
  TAttemptId extends string = string,
>(
  threadKey: string,
  current: StepsDisclosureState<TRunId, TAttemptId>,
  exclusions?: StepsDisclosureExclusions<TRunId, TAttemptId>,
): {
  readonly changed: boolean;
  readonly next: {
    readonly runIds: Set<TRunId>;
    readonly workGroupIds: Set<string>;
    readonly attemptIds: Set<TAttemptId>;
    readonly entryIds: Set<string>;
  };
  readonly snapshot: StepsDisclosureSnapshot<TRunId, TAttemptId> | null;
} {
  const runs = partitionSet(current.runIds, exclusions?.runIds);
  const workGroups = partitionSet(current.workGroupIds, exclusions?.workGroupIds);
  const attempts = partitionSet(current.attemptIds, exclusions?.attemptIds);
  const entries = partitionSet(current.entryIds, exclusions?.entryIds);

  const snapshot: StepsDisclosureSnapshot<TRunId, TAttemptId> = {
    threadKey,
    runIds: runs.removed,
    workGroupIds: workGroups.removed,
    attemptIds: attempts.removed,
    entryIds: entries.removed,
  };
  const changed = snapshotHasItems(snapshot);
  return {
    changed,
    next: {
      runIds: runs.retained,
      workGroupIds: workGroups.retained,
      attemptIds: attempts.retained,
      entryIds: entries.retained,
    },
    snapshot: changed ? snapshot : null,
  };
}

export function restoreCollapsedSteps<
  TRunId extends string = string,
  TAttemptId extends string = string,
>(
  threadKey: string,
  current: StepsDisclosureState<TRunId, TAttemptId>,
  snapshot: StepsDisclosureSnapshot<TRunId, TAttemptId> | null,
): {
  readonly changed: boolean;
  readonly next: {
    readonly runIds: Set<TRunId>;
    readonly workGroupIds: Set<string>;
    readonly attemptIds: Set<TAttemptId>;
    readonly entryIds: Set<string>;
  };
  readonly snapshot: null;
} {
  if (snapshot === null || snapshot.threadKey !== threadKey || !snapshotHasItems(snapshot)) {
    return {
      changed: false,
      next: {
        runIds: new Set(current.runIds),
        workGroupIds: new Set(current.workGroupIds),
        attemptIds: new Set(current.attemptIds),
        entryIds: new Set(current.entryIds),
      },
      snapshot: null,
    };
  }

  const runIds = new Set(current.runIds);
  for (const id of snapshot.runIds) runIds.add(id);

  const workGroupIds = new Set(current.workGroupIds);
  for (const id of snapshot.workGroupIds) workGroupIds.add(id);

  const attemptIds = new Set(current.attemptIds);
  for (const id of snapshot.attemptIds) attemptIds.add(id);

  const entryIds = new Set(current.entryIds);
  for (const id of snapshot.entryIds) entryIds.add(id);

  return {
    changed: true,
    next: {
      runIds,
      workGroupIds,
      attemptIds,
      entryIds,
    },
    snapshot: null,
  };
}

export function resolveStepsToggleMode<
  TRunId extends string = string,
  TAttemptId extends string = string,
>(input: {
  readonly threadKey: string;
  readonly hasVisibleExpanded: boolean;
  readonly snapshot: StepsDisclosureSnapshot<TRunId, TAttemptId> | null;
}): StepsToggleMode {
  if (input.hasVisibleExpanded) return "collapse";
  if (
    input.snapshot !== null &&
    input.snapshot.threadKey === input.threadKey &&
    snapshotHasItems(input.snapshot)
  ) {
    return "restore";
  }
  return "hidden";
}

function isRowStableAcrossCollapse(
  row: MessagesTimelineRow,
  collapsingRunIds: ReadonlySet<string>,
  collapsingAttemptIds: ReadonlySet<string>,
  collapsingWorkGroupIds: ReadonlySet<string>,
): boolean {
  if (row.kind === "message" && row.message.role === "user") return true;
  if (row.kind === "turn-fold") return true;
  if (row.kind === "work" && row.isExpandedToolGroup) {
    const groupId = workGroupIdFromDetailsRowId(row.id);
    if (groupId !== null && collapsingWorkGroupIds.has(groupId)) return false;
    return collapsingRunIds.size === 0 && collapsingAttemptIds.size === 0;
  }
  if (collapsingRunIds.size === 0 && collapsingAttemptIds.size === 0) {
    return true;
  }
  if (row.kind === "attempt-fold") {
    return !collapsingRunIds.has(row.runId);
  }
  if (row.kind === "work-toggle") {
    return row.runId == null || !collapsingRunIds.has(row.runId);
  }
  if (row.kind === "message" && row.message.role === "assistant") {
    return (
      collapsingAttemptIds.size === 0 &&
      (row.message.runId === null || !collapsingRunIds.has(row.message.runId))
    );
  }
  return false;
}

export function resolveStableCollapseAnchorKey(input: {
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly currentRowId: string | null;
  readonly collapsingRunIds: ReadonlySet<string>;
  readonly collapsingAttemptIds: ReadonlySet<string>;
  readonly collapsingWorkGroupIds: ReadonlySet<string>;
}): string | null {
  if (input.rows.length === 0 || input.currentRowId === null) return null;
  const currentIndex = input.rows.findIndex((row) => row.id === input.currentRowId);
  if (currentIndex < 0) return null;

  const isStable = (row: MessagesTimelineRow) =>
    isRowStableAcrossCollapse(
      row,
      input.collapsingRunIds,
      input.collapsingAttemptIds,
      input.collapsingWorkGroupIds,
    );

  const currentRow = input.rows[currentIndex];
  if (currentRow && isStable(currentRow)) {
    return currentRow.id;
  }

  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    const candidate = input.rows[index];
    if (candidate && isStable(candidate)) {
      return candidate.id;
    }
  }

  for (let index = currentIndex + 1; index < input.rows.length; index += 1) {
    const candidate = input.rows[index];
    if (candidate && isStable(candidate)) {
      return candidate.id;
    }
  }

  return null;
}
