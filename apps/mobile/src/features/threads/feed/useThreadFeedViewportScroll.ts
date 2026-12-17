import type { LegendListRef } from "@legendapp/list/react-native";
import type { MessageId } from "@t3tools/contracts";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import type { ThreadFeedRow } from "../pending-thread-feed";
import { createShortFeedHistoryLoader } from "../thread-feed-scroll-position";
import type { ThreadFeedHistoryControls } from "./types";

// A thread switch remounts the feed. Starting from the last split pane's size lays rows out once,
// instead of at width 0 and again when the new feed's own layout reports the same width.
let lastSplitViewport: { windowWidth: number; width: number; height: number } | null = null;

export function useThreadFeedViewportScroll(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  readonly feedThreadKey: string;
  readonly feedLength: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly splitLayout: boolean;
  readonly windowWidth: number;
  readonly settledPaneWidth: number | null;
  readonly usesNativeAutomaticInsets: boolean;
  readonly anchorTopInset: number;
  readonly jumpToMessageId?: MessageId | null;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
}) {
  const {
    listRef,
    feedThreadKey,
    splitLayout,
    windowWidth,
    settledPaneWidth,
    usesNativeAutomaticInsets,
    anchorTopInset,
    contentInsetEndAdjustment,
    onIsAtEndChange,
    onHeaderMaterialVisibilityChange,
  } = input;

  const [shortHistory] = useState(createShortFeedHistoryLoader);
  // The split layout can seed the list with another pane's height before its first layout.
  const measuredListHeight = useRef(0);
  const headerMaterialVisibleRef = useRef(false);
  const [initialSplitViewport] = useState(() =>
    splitLayout && lastSplitViewport?.windowWidth === windowWidth ? lastSplitViewport : null,
  );
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    splitLayout ? (initialSplitViewport?.width ?? 0) : windowWidth,
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(() => initialSplitViewport?.height ?? 0);

  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) {
      return;
    }
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };

  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const [landedListKey, setLandedListKey] = useState<string | null>(null);
  // LegendList reports ready, and shows its rows, while rows measured during its initial scroll can
  // still leave it hundreds of points short of the end; isAtEnd stays true through that.
  const settling = input.feedLength > 0 && landedListKey !== feedThreadKey;
  const landingFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportMetrics = (ready: boolean) => {
    const state = listRef.current?.getState();
    if (!state) return;
    if (
      settling &&
      ready &&
      (state.distanceFromEnd <= 2 || !state.isFollowingEnd || input.jumpToMessageId)
    ) {
      setLandedListKey(feedThreadKey);
    }
    // Offset 0 before the first positioning, and the gaps while rows measure in, are not the
    // user leaving the end; only a scroll away stops end following.
    const followingEnd = state.isAtEnd || state.isFollowingEnd;
    onIsAtEndChange?.(settling || followingEnd);
    const history = input.historyControls;
    if (
      ready &&
      history?.automaticCursor != null &&
      shortHistory.take(
        history.automaticCursor,
        state.contentLength + (usesNativeAutomaticInsets ? anchorTopInset : 0),
        measuredListHeight.current,
        followingEnd,
      )
    ) {
      history.onLoadEarlier();
    }
  };
  const handleMetricsChange = () => reportMetrics(loadedListKey === feedThreadKey);
  const handleListLayout = (event: LayoutChangeEvent) => {
    measuredListHeight.current = event.nativeEvent.layout.height;
    handleMetricsChange();
  };
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    reportHeaderMaterialVisibility(
      event.nativeEvent.contentOffset.y + (usesNativeAutomaticInsets ? anchorTopInset : 0) > 6,
    );
    handleMetricsChange();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the list's end state to report it to the parent
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
      state.listen("totalSize", handleMetricsChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleMetricsChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [listRef, handleMetricsChange]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the landing fallback timer when the feed unmounts
  useEffect(
    () => () => {
      if (landingFallback.current !== null) clearTimeout(landingFallback.current);
    },
    [],
  );

  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (splitLayout) lastSplitViewport = { windowWidth, width: nextWidth, height: nextHeight };
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const handleReady = () => {
    setLoadedListKey(feedThreadKey);
    reportMetrics(true);
    // Never leave the feed hidden if end following stalls short of the end.
    landingFallback.current = setTimeout(() => setLandedListKey(feedThreadKey), 1000);
  };

  return {
    viewportWidth,
    viewportHeight,
    loadedListKey,
    settling,
    handleViewportLayout,
    stopShortHistory: shortHistory.stop,
    handleScroll,
    handleListLayout,
    attachList,
    handleReady,
  };
}

export function useThreadFeedMessageJump(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  readonly jumpToMessageId?: MessageId | null;
  readonly jumpReady: boolean;
  readonly presentedFeed: ReadonlyArray<ThreadFeedRow>;
  readonly onJumpedToMessage?: () => void;
}) {
  const { listRef, jumpToMessageId, jumpReady, presentedFeed, onJumpedToMessage } = input;
  const jumpIndex = jumpReady
    ? presentedFeed.findIndex((entry) => entry.type === "message" && entry.id === jumpToMessageId)
    : null;
  const landJump = useEffectEvent((index: number) => {
    const list = listRef.current;
    if (!list) return;
    let cancelled = false;
    const positioning =
      index === -1 ? undefined : list.scrollToIndex({ index, viewPosition: 0.2, animated: false });
    void Promise.resolve(positioning).then(() => {
      if (!cancelled && listRef.current === list) onJumpedToMessage?.();
    });
    return () => {
      cancelled = true;
    };
  });
  // A jump can unfold a run; keep end maintenance off until its position settles.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the jump target after the commit that rendered its row
  useEffect(() => {
    if (jumpIndex !== null) return landJump(jumpIndex);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Jumping to a different message whose row index is unchanged must still land the jump.
  }, [jumpToMessageId, jumpIndex]);
}
