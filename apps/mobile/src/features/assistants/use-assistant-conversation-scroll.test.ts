import type { LegendListRef } from "@legendapp/list/react-native";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { expect, it, vi } from "vite-plus/test";

import { useAssistantConversationScroll } from "./use-assistant-conversation-scroll";

function renderConversation(load: () => void) {
  const probe: { scroll?: ReturnType<typeof useAssistantConversationScroll> } = {};
  function Conversation() {
    probe.scroll = useAssistantConversationScroll(true, { cursor: "older", load });
    return null;
  }
  renderToStaticMarkup(createElement(Conversation));
  return probe.scroll!;
}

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
  const load = vi.fn();
  const scroll = renderConversation(load);
  scroll.scrollRef.current = { scrollToEnd } as unknown as LegendListRef;
  const resize = (height: number) =>
    scroll.handleLayout({ nativeEvent: { layout: { height } } } as LayoutChangeEvent);

  // Content size includes the 104pt header clearance and all padding.
  scroll.handleContentSizeChange(300, 250);
  flushFrame();
  expect(load).not.toHaveBeenCalled();
  resize(500);
  flushFrame();
  scroll.followLatestMessage();
  flushFrame();
  expect(scrollToEnd).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledOnce();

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

it.each(["drag", "manual load"] as const)(
  "keeps automatic paging off after a %s",
  (interaction) => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const load = vi.fn();
    const scroll = renderConversation(load);
    scroll.handleLayout({ nativeEvent: { layout: { height: 500 } } } as LayoutChangeEvent);
    if (interaction === "drag") {
      scroll.handleScrollBeginDrag();
      scroll.handleScrollEndDrag({
        nativeEvent: {
          contentOffset: { y: 0 },
          layoutMeasurement: { height: 500 },
          contentSize: { height: 300 },
        },
      } as NativeSyntheticEvent<NativeScrollEvent>);
    } else {
      scroll.preserveReadingPosition();
    }
    scroll.followLatestMessage();
    scroll.handleContentSizeChange(300, 300);
    expect(load).not.toHaveBeenCalled();
  },
);
