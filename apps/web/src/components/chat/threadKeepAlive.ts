import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import type { DraftId } from "../../composerDraftStore";
import type { ThreadRouteTarget } from "../../threadRoutes";

export const MAX_KEPT_ALIVE_TIMELINES = 3;
export const IDLE_KEPT_ALIVE_TIMELINES = 1;
export const MAX_KEEP_ALIVE_UTILITY_PAGES = 2;
export const IDLE_KEEP_ALIVE_UTILITY_PAGES = 0;

export function reconcileKeepAliveUtilityPages<T extends string>(
  pages: readonly T[],
  activePage: T | null,
  maxPages: number = MAX_KEEP_ALIVE_UTILITY_PAGES,
): readonly T[] {
  const limit = Math.max(0, maxPages);
  if (limit === 0) {
    if (activePage === null) {
      return pages.length === 0 ? pages : [];
    }
    if (pages.length === 1 && pages[0] === activePage) {
      return pages;
    }
    return [activePage];
  }
  if (activePage === null) {
    return pages.length <= limit ? pages : pages.slice(-limit);
  }
  if (pages[pages.length - 1] === activePage && pages.length <= limit) {
    return pages;
  }
  const next = pages.filter((page) => page !== activePage);
  next.push(activePage);
  return next.slice(-limit);
}

export interface KeepAliveTimelineSlot {
  readonly threadKey: string;
  readonly isDraft: boolean;
  readonly lastActiveSeq: number;
}

export interface ReconcileKeepAliveTimelinesInput {
  readonly currentSlots: ReadonlyArray<KeepAliveTimelineSlot>;
  readonly activeThreadKey: string | null;
  readonly activeIsDraft: boolean;
  readonly nextSeq: number;
  readonly maxServerSlots?: number;
  readonly isThreadEvicted?: (threadKey: string) => boolean;
}

export function threadRouteTargetKey(target: ThreadRouteTarget | null): string | null {
  if (!target) return null;
  return target.kind === "server" ? scopedThreadKey(target.threadRef) : `draft:${target.draftId}`;
}

export function resolveParkedThreadTarget(input: {
  readonly currentParked: ThreadRouteTarget | null;
  readonly shownTarget: ThreadRouteTarget | null;
  readonly isDraftAlive?: (draftId: DraftId) => boolean;
  readonly getPromotedDraftRedirect?: (draftId: DraftId) => ScopedThreadRef | null;
  readonly isServerThreadEvicted?: (threadRef: ScopedThreadRef) => boolean;
}): ThreadRouteTarget | null {
  const {
    currentParked,
    shownTarget,
    isDraftAlive = () => true,
    getPromotedDraftRedirect,
    isServerThreadEvicted = () => false,
  } = input;

  if (shownTarget !== null) {
    return shownTarget;
  }
  if (currentParked === null) {
    return null;
  }
  if (currentParked.kind === "draft") {
    const promoted = getPromotedDraftRedirect?.(currentParked.draftId) ?? null;
    if (promoted !== null) {
      return isServerThreadEvicted(promoted) ? null : { kind: "server", threadRef: promoted };
    }
    return isDraftAlive(currentParked.draftId) ? currentParked : null;
  }
  return isServerThreadEvicted(currentParked.threadRef) ? null : currentParked;
}

/**
 * Reconciles the bounded LRU pool of mounted MessagesTimeline viewports while preserving array
 * order so surviving DOM subtrees never move (DOM reordering resets scrollTop in Chromium).
 */
export function reconcileKeepAliveTimelines(
  input: ReconcileKeepAliveTimelinesInput,
): ReadonlyArray<KeepAliveTimelineSlot> {
  const {
    currentSlots,
    activeThreadKey,
    activeIsDraft,
    nextSeq,
    maxServerSlots = MAX_KEPT_ALIVE_TIMELINES,
    isThreadEvicted = () => false,
  } = input;

  let nextSlots = [...currentSlots];
  let changed = false;

  if (activeThreadKey !== null) {
    const existingIndex = nextSlots.findIndex((slot) => slot.threadKey === activeThreadKey);
    if (existingIndex >= 0) {
      const existing = nextSlots[existingIndex]!;
      if (existing.isDraft !== activeIsDraft || existing.lastActiveSeq !== nextSeq) {
        nextSlots[existingIndex] = {
          ...existing,
          isDraft: activeIsDraft,
          lastActiveSeq: nextSeq,
        };
        changed = true;
      }
    } else {
      nextSlots.push({
        threadKey: activeThreadKey,
        isDraft: activeIsDraft,
        lastActiveSeq: nextSeq,
      });
      changed = true;
    }
  }

  // Evict inactive drafts and deleted/archived/hidden inactive server timelines.
  const pruned = nextSlots.filter((slot) => {
    if (slot.threadKey === activeThreadKey) return true;
    if (slot.isDraft) return false;
    return !isThreadEvicted(slot.threadKey);
  });
  if (pruned.length !== nextSlots.length) {
    nextSlots = pruned;
    changed = true;
  }

  // Enforce strict LRU capacity over server timelines without reordering surviving slots.
  const limit = Math.max(1, maxServerSlots);
  while (true) {
    let serverCount = 0;
    let oldestEvictableIndex = -1;
    let oldestSeq = Number.POSITIVE_INFINITY;
    for (let index = 0; index < nextSlots.length; index += 1) {
      const slot = nextSlots[index]!;
      if (slot.isDraft) continue;
      serverCount += 1;
      if (slot.threadKey !== activeThreadKey && slot.lastActiveSeq < oldestSeq) {
        oldestSeq = slot.lastActiveSeq;
        oldestEvictableIndex = index;
      }
    }
    if (serverCount <= limit || oldestEvictableIndex < 0) break;
    nextSlots.splice(oldestEvictableIndex, 1);
    changed = true;
  }

  return changed ? nextSlots : currentSlots;
}
