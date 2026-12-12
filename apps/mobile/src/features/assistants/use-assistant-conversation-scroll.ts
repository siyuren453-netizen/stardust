import type { LegendListRef } from "@legendapp/list/react-native";
import { useRef } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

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

export function useAssistantConversationScroll(enabled: boolean) {
  const scrollRef = useRef<LegendListRef>(null);
  const pendingScrollFrameRef = useRef<number | null>(null);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  const stickToBottom = useRef(true);
  const readingHistory = useRef(false);
  const isDragging = useRef(false);
  const lastOffsetY = useRef(0);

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
    stickToBottom.current = resolveAssistantStickToBottom({
      currentStick: stickToBottom.current,
      nearBottom,
      userDragging: isDragging.current,
      contentOffsetY: contentOffset.y,
      previousOffsetY: lastOffsetY.current,
    });
    lastOffsetY.current = contentOffset.y;
  };

  return {
    scrollRef,
    pendingScrollFrameRef,
    handleLayout(event: LayoutChangeEvent) {
      viewportHeight.current = event.nativeEvent.layout.height;
      scheduleScrollToBottom(false);
    },
    handleContentSizeChange(_width: number, height: number) {
      contentHeight.current = height;
      scheduleScrollToBottom(false);
    },
    handleScrollBeginDrag() {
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
      stickToBottom.current = true;
      scheduleScrollToBottom(true);
    },
    preserveReadingPosition() {
      readingHistory.current = true;
      stickToBottom.current = false;
    },
  };
}
