import type { LegendListRef } from "@legendapp/list/react-native";
import type { RunId } from "@t3tools/contracts";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import type { ThreadFeedLatestRun } from "../../../lib/threadActivity";
import type { GroupedThreadFeedRow } from "../pending-thread-feed";
import { feedContentEnd } from "./threadFeedDerivations";
import {
  DISCLOSURE_DETAIL_DELAY_MS,
  DISCLOSURE_DETAIL_FADE_MS,
  type DisclosureLayout,
  type ThreadFeedInteractionState,
} from "./types";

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

export function useThreadFeedDisclosure(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  readonly groupedFeed: ReadonlyArray<GroupedThreadFeedRow>;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly expandProcessByDefault?: boolean;
  readonly reduceMotion: boolean;
  readonly expandedTurnIds: ReadonlySet<RunId>;
  readonly expandedWorkRows: Record<string, boolean>;
  readonly setInteractionState: Dispatch<SetStateAction<ThreadFeedInteractionState>>;
}) {
  const { listRef, groupedFeed, expandedTurnIds, expandedWorkRows, setInteractionState } = input;
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [disclosureLayout, setDisclosureLayout] = useState<DisclosureLayout | null>(null);
  const disclosureMotionRef = useRef<DisclosureLayout | null>(null);
  const disclosureMotionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);

  // An interrupted run unfolds; a run that is no longer latest folds back.
  const [previousLatestRun, setPreviousLatestRun] = useState(input.latestRun);
  if (previousLatestRun !== input.latestRun) {
    setPreviousLatestRun(input.latestRun);
    const latest = input.latestRun;
    const previous = previousLatestRun;
    if (latest && previous) {
      if (latest.runId !== previous.runId) {
        if (expandedTurnIds.has(previous.runId)) {
          setInteractionState((current) => {
            const next = new Set(current.expandedTurnIds);
            next.delete(previous.runId);
            return { ...current, expandedTurnIds: next };
          });
        }
      } else if (previous.status === "running" && latest.status === "interrupted") {
        setInteractionState((current) => ({
          ...current,
          expandedTurnIds: new Set(current.expandedTurnIds).add(latest.runId),
        }));
      }
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears copy feedback and disclosure animation timers and frames on unmount
  useEffect(
    () => () => {
      if (copyFeedbackTimeoutRef.current) clearTimeout(copyFeedbackTimeoutRef.current);
      if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
    },
    [],
  );

  const settleDisclosureAfterLayout = () => {
    if (disclosureSettleFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleFrameRef.current);
    }
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(() => {
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        const motion = disclosureMotionRef.current;
        if (motion && !motion.playing) {
          const playing = { ...motion, playing: true };
          disclosureMotionRef.current = playing;
          setDisclosureLayout(playing);
          disclosureMotionTimer.current = setTimeout(
            () => {
              disclosureMotionRef.current = null;
              setDisclosureLayout(null);
              disclosureMotionTimer.current = null;
            },
            DISCLOSURE_DETAIL_DELAY_MS + DISCLOSURE_DETAIL_FADE_MS + 16,
          );
        }
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    });
  };

  const preserveDisclosurePosition = (anchorKey: string | null) => {
    const list = listRef.current;
    const working = input.activeWorkStartedAt !== null || input.runlessWorkActive === true;
    // An anchor ends end-follow until the reader scrolls, so a streaming turn keeps the live end.
    if (anchorKey !== null && list && !(working && list.getState().isFollowingEnd)) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    }
    if (list && anchorKey && !input.reduceMotion) {
      const state = list.getState();
      const anchorIndex = state.indexByKey(anchorKey);
      if (anchorIndex !== undefined) {
        const anchor = state.positionAtIndex(anchorIndex);
        const anchorTop = state.elementAtIndex(anchorIndex)?.getBoundingClientRect().top;
        const positions = new Map<string, number>();
        for (let i = state.startBuffered; i <= state.endBuffered; i++) {
          const item = groupedFeed[i];
          if (!item) continue;
          const displayed =
            disclosureMotionRef.current &&
            state.elementAtIndex(i)?.firstElementChild?.getBoundingClientRect().top;
          positions.set(
            item.id,
            displayed != null && anchorTop !== undefined
              ? displayed - anchorTop
              : state.positionAtIndex(i) - anchor,
          );
        }
        const motion = {
          positions,
          anchorIndex,
          anchorToEnd: (feedContentEnd(state) ?? anchor) - anchor,
          list,
          playing: false,
        };
        if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
        disclosureMotionRef.current = motion;
        setDisclosureLayout(motion);
        settleDisclosureAfterLayout();
      }
    }
  };

  const handleItemSizeChanged = () => {
    if (disclosureMotionRef.current && !disclosureMotionRef.current.playing) {
      settleDisclosureAfterLayout();
    }
  };

  const onCopyWorkRow = (rowId: string, value: string) => {
    copyTextWithHaptic(value, {
      target: "thread-work-row",
      feedback: "selection",
    });
    setInteractionState((current) => ({ ...current, copiedRowId: rowId }));
    if (copyFeedbackTimeoutRef.current) {
      clearTimeout(copyFeedbackTimeoutRef.current);
    }
    copyFeedbackTimeoutRef.current = setTimeout(() => {
      setInteractionState((current) =>
        current.copiedRowId === rowId ? { ...current, copiedRowId: null } : current,
      );
      copyFeedbackTimeoutRef.current = null;
    }, 1200);
  };

  const onToggleWorkGroup = (groupId: string, anchorKey?: string) => {
    preserveDisclosurePosition(anchorKey ?? `work-toggle:${groupId}`);
    setInteractionState((current) => ({
      ...current,
      expandedWorkGroups: {
        ...current.expandedWorkGroups,
        [groupId]: !(current.expandedWorkGroups[groupId] ?? false),
      },
    }));
  };

  // Lone rows share their group's disclosure state so opened details survive a second call joining.
  const onToggleWorkRow = (rowId: string, anchorKey?: string, groupId?: string) => {
    preserveDisclosurePosition(anchorKey ?? null);
    setInteractionState((current) => {
      const expanded = !(current.expandedWorkRows[rowId] ?? false);
      return {
        ...current,
        expandedWorkRows: { ...current.expandedWorkRows, [rowId]: expanded },
        ...(groupId === undefined
          ? {}
          : { expandedWorkGroups: { ...current.expandedWorkGroups, [groupId]: expanded } }),
      };
    });
  };

  const onToggleUserMessage = (rowId: string, anchorKey: string) => {
    const list = listRef.current;
    if (expandedWorkRows[rowId] && list) {
      const anchor = list.anchorVisibleContent({ key: anchorKey, hold: false });
      const nextKey = groupedFeed[groupedFeed.findIndex((item) => item.id === anchorKey) + 1]?.id;
      // Once the message top is scrolled away, collapse toward it like the web: what follows stays put.
      if (anchor && anchor.offset > 0 && nextKey) {
        onToggleWorkRow(rowId, nextKey);
        return;
      }
    }
    onToggleWorkRow(rowId, anchorKey);
  };

  const onToggleTurnFold = (runId: RunId) => {
    preserveDisclosurePosition(`run-fold:${runId}`);
    setInteractionState((current) => {
      const next = new Set(current.expandedTurnIds);
      if (input.expandProcessByDefault) {
        const collapsed = new Set(current.collapsedRunIds);
        if (next.delete(runId) || !collapsed.has(runId)) collapsed.add(runId);
        else collapsed.delete(runId);
        return { ...current, expandedTurnIds: next, collapsedRunIds: collapsed };
      }
      if (next.has(runId)) {
        next.delete(runId);
      } else {
        next.add(runId);
      }
      return { ...current, expandedTurnIds: next };
    });
  };

  return {
    disclosureLayout,
    handleItemSizeChanged,
    onCopyWorkRow,
    onToggleWorkGroup,
    onToggleWorkRow,
    onToggleUserMessage,
    onToggleTurnFold,
  };
}
