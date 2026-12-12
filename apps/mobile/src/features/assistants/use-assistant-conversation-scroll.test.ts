import type { LegendListRef } from "@legendapp/list/react-native";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { expect, it, vi } from "vite-plus/test";

import { useAssistantConversationScroll } from "./use-assistant-conversation-scroll";

it("keeps short content at the top and only follows overflowing messages at the end", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const flushFrame = () => {
    for (const [id, callback] of frames) {
      frames.delete(id);
      callback(0);
    }
  };
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const scrollToEnd = vi.fn();
  const probe: { scroll?: ReturnType<typeof useAssistantConversationScroll> } = {};
  function Conversation() {
    probe.scroll = useAssistantConversationScroll(true);
    return null;
  }
  renderToStaticMarkup(createElement(Conversation));
  const scroll = probe.scroll!;
  scroll.scrollRef.current = { scrollToEnd } as unknown as LegendListRef;
  const resize = (height: number) =>
    scroll.handleLayout({ nativeEvent: { layout: { height } } } as LayoutChangeEvent);

  // Content size includes the 104pt header clearance and all padding.
  scroll.handleContentSizeChange(300, 250);
  flushFrame();
  resize(500);
  flushFrame();
  scroll.followLatestMessage();
  flushFrame();
  expect(scrollToEnd).not.toHaveBeenCalled();

  scroll.handleContentSizeChange(300, 800);
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledOnce();

  resize(400);
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(2);

  scroll.handleContentSizeChange(300, 810);
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(3);

  scroll.handleContentSizeChange(300, 820);
  scroll.preserveReadingPosition();
  scroll.handleScroll({
    nativeEvent: {
      contentOffset: { y: 420 },
      layoutMeasurement: { height: 400 },
      contentSize: { height: 820 },
    },
  } as NativeSyntheticEvent<NativeScrollEvent>);
  scroll.handleContentSizeChange(300, 1_500);
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(3);

  scroll.followLatestMessage();
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(4);

  scroll.handleScrollBeginDrag();
  scroll.handleScrollEndDrag({
    nativeEvent: {
      contentOffset: { y: 20 },
      layoutMeasurement: { height: 400 },
      contentSize: { height: 1_500 },
    },
  } as NativeSyntheticEvent<NativeScrollEvent>);
  scroll.handleContentSizeChange(300, 1_510);
  flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(4);
});
