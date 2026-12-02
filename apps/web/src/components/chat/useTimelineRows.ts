import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import {
  computeStableMessagesTimelineRows,
  handoffRunsSignature,
  type MessagesTimelineRowsInput,
  sameRowsInput,
  deriveMessagesTimelineRowsWithState,
  type StableMessagesTimelineRowsState,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { type HandoffTimelineRun } from "./V2LifecycleRow";

type MessagesTimelineRowsProjection = ReturnType<typeof deriveMessagesTimelineRowsWithState>;

const EMPTY_TIMELINE_RUNS: ReadonlyArray<HandoffTimelineRun> = [];
const MAX_CACHED_ROW_PROJECTIONS = 16;
const cachedRowProjections = new Map<string, MessagesTimelineRowsProjection>();

function readCachedRowProjection(
  cacheKey: string,
  input: MessagesTimelineRowsInput,
): MessagesTimelineRowsProjection | null {
  const cached = cachedRowProjections.get(cacheKey);
  if (!cached || !sameRowsInput(cached.input, input)) return null;
  cachedRowProjections.delete(cacheKey);
  cachedRowProjections.set(cacheKey, cached);
  return cached;
}

function writeCachedRowProjection(
  cacheKey: string,
  projection: MessagesTimelineRowsProjection,
): void {
  cachedRowProjections.delete(cacheKey);
  cachedRowProjections.set(cacheKey, projection);
  if (cachedRowProjections.size > MAX_CACHED_ROW_PROJECTIONS) {
    const oldest = cachedRowProjections.keys().next().value;
    if (oldest !== undefined) cachedRowProjections.delete(oldest);
  }
}

export function useStableHandoffRuns(
  runs: ReadonlyArray<HandoffTimelineRun>,
): ReadonlyArray<HandoffTimelineRun> {
  const [state, setState] = useState<{
    readonly source: ReadonlyArray<HandoffTimelineRun> | null;
    readonly signature: string;
    readonly value: ReadonlyArray<HandoffTimelineRun>;
  }>({ source: null, signature: "", value: EMPTY_TIMELINE_RUNS });
  if (state.source === runs) return state.value;
  const signature = handoffRunsSignature(runs);
  const value =
    signature === state.signature
      ? state.value
      : runs.map((run) => ({
          id: run.id,
          ordinal: run.ordinal,
          providerInstanceId: run.providerInstanceId,
          modelSelection: run.modelSelection,
          ...(run.respondingAssistant === undefined
            ? {}
            : { respondingAssistant: run.respondingAssistant }),
        }));
  setState({ source: runs, signature, value });
  return value;
}

/**
 * Rows derived from the previous projection of the same list, so a streamed
 * text update patches its message rows instead of deriving every row again.
 */
export function useIncrementalTimelineRows(
  identity: string,
  input: MessagesTimelineRowsInput,
): MessagesTimelineRow[] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const cacheKey = `${identity}\u0000${locale}`;
  const [state, setState] = useState(() => {
    const reused = readCachedRowProjection(cacheKey, input);
    const projection = reused ?? deriveMessagesTimelineRowsWithState(input, null, resolve);
    if (reused === null) writeCachedRowProjection(cacheKey, projection);
    return { identity, input, locale, projection };
  });
  const reusable = state.identity === identity && state.locale === locale;
  if (reusable && sameRowsInput(state.input, input)) {
    return state.projection.rows;
  }
  const shared = readCachedRowProjection(cacheKey, input);
  const projection =
    shared ??
    deriveMessagesTimelineRowsWithState(input, reusable ? state.projection : null, resolve);
  if (shared === null) {
    writeCachedRowProjection(cacheKey, projection);
  }
  setState({ identity, input, locale, projection });
  return projection.rows;
}

export function useStableRows(
  rows: MessagesTimelineRow[],
  identity: string,
): MessagesTimelineRow[] {
  const [state, setState] = useState<{
    readonly identity: string;
    readonly source: MessagesTimelineRow[] | null;
    readonly stable: StableMessagesTimelineRowsState;
  }>({ identity, source: null, stable: { byId: new Map(), result: [] } });
  if (state.identity === identity && state.source === rows) return state.stable.result;
  const stable = computeStableMessagesTimelineRows(
    rows,
    state.identity === identity ? state.stable : { byId: new Map(), result: [] },
  );
  setState({ identity, source: rows, stable });
  return stable.result;
}
