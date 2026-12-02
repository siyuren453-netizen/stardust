import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import {
  deriveTimelineEntriesFromVisibleTurnItemsWithState,
  type TimelineEntriesInput,
  type TimelineEntriesProjection,
} from "../session-logic";

const MAX_CACHED_ENTRY_PROJECTIONS = 16;
const cachedEntryProjections = new Map<string, TimelineEntriesProjection>();

function sameInput(left: TimelineEntriesInput, right: TimelineEntriesInput): boolean {
  return (
    left.visibleTurnItems === right.visibleTurnItems &&
    left.optimisticMessages === right.optimisticMessages &&
    left.anchoredMessages === right.anchoredMessages &&
    left.attachmentUrlById === right.attachmentUrlById &&
    left.attempts === right.attempts &&
    left.nodes === right.nodes &&
    left.plans === right.plans
  );
}

function readCachedProjection(
  cacheKey: string,
  input: TimelineEntriesInput,
): TimelineEntriesProjection | null {
  const cached = cachedEntryProjections.get(cacheKey);
  if (!cached || !sameInput(cached.input, input)) return null;
  cachedEntryProjections.delete(cacheKey);
  cachedEntryProjections.set(cacheKey, cached);
  return cached;
}

function writeCachedProjection(cacheKey: string, projection: TimelineEntriesProjection): void {
  cachedEntryProjections.delete(cacheKey);
  cachedEntryProjections.set(cacheKey, projection);
  if (cachedEntryProjections.size > MAX_CACHED_ENTRY_PROJECTIONS) {
    const oldest = cachedEntryProjections.keys().next().value;
    if (oldest !== undefined) cachedEntryProjections.delete(oldest);
  }
}

export function useIncrementalTimelineEntries(
  threadKey: string | null,
  timelineInput: TimelineEntriesInput,
): TimelineEntriesProjection["entries"] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const input = { ...timelineInput, resolve: timelineInput.resolve ?? resolve };
  const cacheKey = threadKey === null ? null : `${threadKey}\u0000${locale}`;
  const [state, setState] = useState(() => {
    const reused = cacheKey === null ? null : readCachedProjection(cacheKey, input);
    const projection = reused ?? deriveTimelineEntriesFromVisibleTurnItemsWithState(input);
    if (cacheKey !== null && reused === null) writeCachedProjection(cacheKey, projection);
    return { threadKey, locale, projection };
  });
  const reusable = state.threadKey === threadKey && state.locale === locale;
  if (reusable && sameInput(state.projection.input, input)) {
    return state.projection.entries;
  }
  const shared = cacheKey === null ? null : readCachedProjection(cacheKey, input);
  const projection =
    shared ??
    deriveTimelineEntriesFromVisibleTurnItemsWithState(input, reusable ? state.projection : null);
  if (cacheKey !== null && shared === null) {
    writeCachedProjection(cacheKey, projection);
  }
  setState({ threadKey, locale, projection });
  return projection.entries;
}
