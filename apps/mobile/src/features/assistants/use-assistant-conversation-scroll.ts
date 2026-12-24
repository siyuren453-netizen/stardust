import type { LegendListRef } from "@legendapp/list/react-native";
import { useRef, useState } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

import { createShortFeedHistoryLoader } from "../threads/thread-feed-scroll-position";

export const ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX = 72;

interface AssistantScrollMetrics {
  readonly contentOffsetY: number;
  readonly layoutHeight: number;
  readonly contentHeight: number;
  readonly thresholdPx?: number | undefined;
}

export function isAssistantScrollNearBottom(metrics: AssistantScrollMetrics): boolean {
  const threshold = metrics.thresholdPx ?? ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX;
  const distanceFromBottom =
    metrics.contentHeight - (metrics.contentOffsetY + metrics.layoutHeight);
  return distanceFromBottom <= threshold;
}

export function resolveAssistantStickToBottom(input: {
  readonly currentStick: boolean;
  readonly nearBottom: boolean;
  readonly userDragging: boolean;
  readonly contentOffsetY: number;
  readonly previousOffsetY: number;
}): boolean {
  if (input.nearBottom) return true;
  if (input.userDragging || input.contentOffsetY < input.previousOffsetY - 2) {
    return false;
  }
  return input.currentStick;
}

export function useAssistantConversationScroll(
  enabled: boolean,
  history: { readonly cursor: string | null; readonly load: () => void },
) {
  const [shortHistory] = useState(createShortFeedHistoryLoader);
  const scrollRef = useRef<LegendListRef>(null);
  const pendingScrollFrameRef = useRef<number | null>(null);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  const stickToBottom = useRef(true);
  const [showScrollToEnd, setShowScrollToEnd] = useState(false);
  const setFollowing = (following: boolean) => {
    if (stickToBottom.current === following) return;
    stickToBottom.current = following;
    setShowScrollToEnd(!following);
  };
  const readingHistory = useRef(false);
  const isDragging = useRef(false);
  const lastOffsetY = useRef(0);

  const cursor = enabled ? history.cursor : null;
  const checkHistory = (height: number) => {
    if (
      cursor !== null &&
      shortHistory.take(
        cursor,
        height,
        viewportHeight.current,
        stickToBottom.current && !readingHistory.current && !isDragging.current,
      )
    ) {
      history.load();
    }
  };
  const scheduleScrollToBottom = (animated: boolean) => {
    if (!enabled || pendingScrollFrameRef.current !== null) return;
    pendingScrollFrameRef.current = requestAnimationFrame(() => {
      pendingScrollFrameRef.current = null;
      if (
        stickToBottom.current &&
        !isDragging.current &&
        viewportHeight.current > 0 &&
        contentHeight.current > viewportHeight.current
      ) {
        void scrollRef.current?.scrollToEnd({ animated });
      }
    });
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    if (readingHistory.current) {
      lastOffsetY.current = contentOffset.y;
      return;
    }
    const nearBottom = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    setFollowing(
      resolveAssistantStickToBottom({
        currentStick: stickToBottom.current,
        nearBottom,
        userDragging: isDragging.current,
        contentOffsetY: contentOffset.y,
        previousOffsetY: lastOffsetY.current,
      }),
    );
    lastOffsetY.current = contentOffset.y;
  };

  return {
    scrollRef,
    showScrollToEnd,
    historyCursor: cursor,
    handleHistoryLayout() {
      const list = scrollRef.current;
      if (list && contentHeight.current > 0) checkHistory(list.getState().contentLength);
    },
    pendingScrollFrameRef,
    handleLayout(event: LayoutChangeEvent) {
      viewportHeight.current = event.nativeEvent.layout.height;
      checkHistory(contentHeight.current);
      scheduleScrollToBottom(false);
    },
    handleContentSizeChange(_width: number, height: number) {
      contentHeight.current = height;
      checkHistory(height);
      scheduleScrollToBottom(false);
    },
    handleScrollBeginDrag() {
      shortHistory.stop();
      readingHistory.current = false;
      isDragging.current = true;
    },
    handleScroll,
    handleScrollEndDrag(event: NativeSyntheticEvent<NativeScrollEvent>) {
      handleScroll(event);
      isDragging.current = false;
    },
    followLatestMessage() {
      readingHistory.current = false;
      setFollowing(true);
      scheduleScrollToBottom(true);
    },
    preserveReadingPosition() {
      shortHistory.stop();
      readingHistory.current = true;
      setFollowing(false);
    },
  };
}
