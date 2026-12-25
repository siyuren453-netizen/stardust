import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { LegendListRef } from "@legendapp/list/react";
import {
  type ComponentProps,
  type CSSProperties,
  memo,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { TimelineEntriesInput, TimelineEntry } from "../../session-logic";
import { readThreadShells, useTimelineVisibleTurnItems } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import {
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resolveThreadSwitchTimeline,
  timelineHasEphemeralPreviewUrls,
} from "../ChatView.logic";
import { useIdleMemoryShrunk } from "../../lib/idleMemoryShrinker";
import { KeepAliveHiddenContext } from "./backgroundThread";
import { MessagesTimeline } from "./MessagesTimeline";
import {
  IDLE_KEPT_ALIVE_TIMELINES,
  MAX_KEPT_ALIVE_TIMELINES,
  reconcileKeepAliveTimelines,
  type KeepAliveTimelineSlot,
} from "./threadKeepAlive";
import type { TimelineViewport } from "./timelineViewport";

const HIDDEN_TIMELINE_STYLE: CSSProperties = {
  contentVisibility: "hidden",
};

type TimelineRenderProps = Omit<
  ComponentProps<typeof MessagesTimeline>,
  "listRef" | "onViewportAttach"
>;

const KeepAliveTimelineSlotView = memo(function KeepAliveTimelineSlotView({
  slotThreadKey,
  active,
  liveProps,
  parentListRef,
  parentOnViewportAttach,
}: {
  readonly slotThreadKey: string;
  readonly active: boolean;
  readonly liveProps: TimelineRenderProps | null;
  readonly parentListRef: React.RefObject<LegendListRef | null>;
  readonly parentOnViewportAttach: ((viewport: TimelineViewport) => () => void) | undefined;
}) {
  const outerKeepAliveHidden = use(KeepAliveHiddenContext);
  const slotListRef = useRef<LegendListRef | null>(null);
  const [attachedViewport, setAttachedViewport] = useState<TimelineViewport | null>(null);
  const [frozenProps, setFrozenProps] = useState<TimelineRenderProps | null>(liveProps);

  if (liveProps !== null && liveProps !== frozenProps) {
    setFrozenProps(liveProps);
  }

  const handleViewportAttach = useStableCallback((viewport: TimelineViewport) => {
    setAttachedViewport(viewport);
    return () => {
      setAttachedViewport((current) => (current === viewport ? null : current));
    };
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards the active timeline slot's LegendList ref and viewport handle to ChatView
  useLayoutEffect(() => {
    if (!active) return;
    parentListRef.current = slotListRef.current;
    const detach = attachedViewport ? parentOnViewportAttach?.(attachedViewport) : undefined;
    return () => {
      detach?.();
      if (parentListRef.current === slotListRef.current) {
        parentListRef.current = null;
      }
    };
  }, [active, attachedViewport, parentListRef, parentOnViewportAttach]);

  const effectiveProps = liveProps ?? frozenProps;
  if (effectiveProps === null) return null;

  return (
    <div
      data-timeline-keep-alive={active ? "active" : "hidden"}
      data-timeline-keep-alive-key={slotThreadKey}
      inert={!active}
      aria-hidden={!active || undefined}
      style={active ? undefined : HIDDEN_TIMELINE_STYLE}
      className={
        active
          ? "relative h-full min-h-0 flex-1"
          : "pointer-events-none invisible absolute inset-0 h-full min-h-0 overflow-hidden"
      }
    >
      <KeepAliveHiddenContext value={!active || outerKeepAliveHidden}>
        <MessagesTimeline
          {...effectiveProps}
          listRef={slotListRef}
          onViewportAttach={handleViewportAttach}
        />
      </KeepAliveHiddenContext>
    </div>
  );
});

/**
 * The timeline with the streamed text. ChatView reads the thread through its quiet
 * atoms, which hold through text deltas; this reads the live turn items, so a
 * reasoning delta re-renders the timeline without re-rendering ChatView. Streamed
 * assistant text reaches only its own row, through useAssistantMessageText.
 */
export function ThreadTimeline({
  threadDetailRef,
  entriesInput,
  draftEntries,
  activeThreadKey,
  syncing,
  detailLoading,
  keepAlivePoolEnabled = false,
  listRef,
  onViewportAttach,
  ...timelineProps
}: Omit<ComponentProps<typeof MessagesTimeline>, "timelineEntries"> & {
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  threadDetailRef: ScopedThreadRef | null;
  entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems">;
  /** A local draft's optimistic rows; null for a server thread. */
  draftEntries: ReadonlyArray<TimelineEntry> | null;
  activeThreadKey: string | null;
  syncing: boolean;
  detailLoading: boolean;
  /** Enables a bounded LRU pool of parked MessagesTimeline viewports for instant revisits. */
  keepAlivePoolEnabled?: boolean;
}) {
  const visibleTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const serverEntries = useIncrementalTimelineEntries(activeThreadKey, {
    ...entriesInput,
    visibleTurnItems,
  });
  const entries = draftEntries ?? serverEntries;
  const displayedEntries = resolveThreadSwitchTimeline({
    loading: entries.length === 0 && syncing,
    activeThreadKey,
    nextEntries: entries,
    rememberedForActive: peekRememberedThreadTimeline<typeof entries>(activeThreadKey),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the committed ready timeline in the module-level cache used during thread switches
  useLayoutEffect(() => {
    if (detailLoading || entries.length === 0 || timelineHasEphemeralPreviewUrls(entries)) {
      return;
    }
    rememberReadyThreadTimeline({ threadKey: activeThreadKey, entries });
  }, [activeThreadKey, detailLoading, entries]);

  // Singleton atoms avoid creating per-thread Atom.family entries (whose dev labels pin stack frames)
  // while still reacting immediately when a parked thread is deleted, archived, or tag-hidden.
  const liveThreadRefs = useAtomValue(environmentThreadShells.threadRefsAtom);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const idleMemoryShrunk = useIdleMemoryShrunk();
  const maxServerSlots = idleMemoryShrunk ? IDLE_KEPT_ALIVE_TIMELINES : MAX_KEPT_ALIVE_TIMELINES;
  const poolThreadKey = keepAlivePoolEnabled
    ? (activeThreadKey ?? timelineProps.routeThreadKey)
    : null;
  const activeIsDraft = draftEntries !== null;
  const [poolState, setPoolState] = useState<{
    readonly seq: number;
    readonly activeKey: string | null;
    readonly slots: ReadonlyArray<KeepAliveTimelineSlot>;
    readonly seenLiveKeys: ReadonlySet<string>;
  }>(() => ({
    seq: poolThreadKey !== null ? 1 : 0,
    activeKey: poolThreadKey,
    slots:
      poolThreadKey !== null
        ? [{ threadKey: poolThreadKey, isDraft: activeIsDraft, lastActiveSeq: 1 }]
        : [],
    seenLiveKeys: new Set(),
  }));

  const liveKeySet = new Set(liveThreadRefs.map(scopedThreadKey));
  const nextSeq =
    poolThreadKey !== null && poolThreadKey !== poolState.activeKey
      ? poolState.seq + 1
      : poolState.seq;
  let seenLiveKeys = poolState.seenLiveKeys;
  if (poolThreadKey !== null && liveKeySet.has(poolThreadKey) && !seenLiveKeys.has(poolThreadKey)) {
    const updated = new Set(seenLiveKeys);
    updated.add(poolThreadKey);
    seenLiveKeys = updated;
  }
  const hasInactiveServerSlot = poolState.slots.some(
    (slot) => !slot.isDraft && slot.threadKey !== poolThreadKey,
  );
  const shellsByKey = hasInactiveServerSlot
    ? new Map(
        readThreadShells().map((shell) => [
          scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id }),
          shell,
        ]),
      )
    : null;
  const reconciledSlots = keepAlivePoolEnabled
    ? reconcileKeepAliveTimelines({
        currentSlots: poolState.slots,
        activeThreadKey: poolThreadKey,
        activeIsDraft,
        nextSeq,
        maxServerSlots,
        isThreadEvicted: (key) => {
          if (seenLiveKeys.has(key) && !liveKeySet.has(key)) return true;
          const ref = parseScopedThreadKey(key);
          if (ref === null) return false;
          if (hiddenKeys.has(threadKey(ref))) return true;
          const shell = shellsByKey?.get(key);
          return shell?.deletedAt != null || shell?.archivedAt != null;
        },
      })
    : poolState.slots;

  if (
    keepAlivePoolEnabled &&
    (reconciledSlots !== poolState.slots ||
      poolThreadKey !== poolState.activeKey ||
      seenLiveKeys !== poolState.seenLiveKeys)
  ) {
    const activeSlotKeys = new Set(reconciledSlots.map((slot) => slot.threadKey));
    const prunedSeenLiveKeys = new Set<string>();
    for (const key of seenLiveKeys) {
      if (activeSlotKeys.has(key)) prunedSeenLiveKeys.add(key);
    }
    setPoolState({
      seq: nextSeq,
      activeKey: poolThreadKey,
      slots: reconciledSlots,
      seenLiveKeys: prunedSeenLiveKeys,
    });
  }

  if (!keepAlivePoolEnabled || poolThreadKey === null) {
    return (
      <MessagesTimeline
        {...timelineProps}
        listRef={listRef}
        {...(onViewportAttach !== undefined ? { onViewportAttach } : {})}
        syncing={syncing}
        timelineEntries={displayedEntries}
      />
    );
  }

  const activeLiveProps: TimelineRenderProps = {
    ...timelineProps,
    syncing,
    timelineEntries: displayedEntries,
  };

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      {reconciledSlots.map((slot) => {
        const isActive = slot.threadKey === poolThreadKey;
        return (
          <KeepAliveTimelineSlotView
            key={slot.threadKey}
            slotThreadKey={slot.threadKey}
            active={isActive}
            liveProps={isActive ? activeLiveProps : null}
            parentListRef={listRef}
            parentOnViewportAttach={onViewportAttach}
          />
        );
      })}
    </div>
  );
}
