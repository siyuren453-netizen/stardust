import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const { capturedButtonPress } = vi.hoisted(() => ({
  capturedButtonPress: vi.fn<(onPress: () => void) => void>(),
}));

vi.mock("@legendapp/list/react-native", () => ({ useViewabilityAmount: vi.fn() }));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    ScrollView: () => null,
  },
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    capturedButtonPress(onPress);
    return <button>{label}</button>;
  },
}));
vi.mock("../../../native/NativeScrollViewMarker", () => ({
  NativeScrollViewMarker: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../ThreadMarkdownVideo", () => ({
  ThreadMediaRetainContext: ({ children }: { children?: ReactNode }) => children,
  ThreadMediaVisibleContext: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./threadFeedDerivations", () => ({ feedContentEnd: () => 0 }));
vi.mock("../thread-work-log", () => ({ THREAD_DISCLOSURE_TRANSITION_MS: 0 }));
vi.mock("./types", () => ({ DISCLOSURE_DETAIL_DELAY_MS: 0, DISCLOSURE_DETAIL_FADE_MS: 0 }));

import { ThreadFeedPlaceholder } from "./FeedChrome";

describe("ThreadFeedPlaceholder", () => {
  it("renders a Reconnect now button when offline on an uncached thread", () => {
    capturedButtonPress.mockClear();
    const onReconnect = vi.fn();
    const html = renderToStaticMarkup(
      <ThreadFeedPlaceholder
        title="Messages not cached"
        detail="Reconnect this environment to load the conversation."
        topInset={0}
        bottomInset={0}
        horizontalPadding={16}
        onReconnect={onReconnect}
      />,
    );
    expect(html).toContain("Reconnect now");
    expect(capturedButtonPress).toHaveBeenCalledOnce();
    capturedButtonPress.mock.calls[0]?.[0]?.();
    expect(onReconnect).toHaveBeenCalledOnce();
  });

  it("omits the reconnect button when no reconnect callback is provided", () => {
    capturedButtonPress.mockClear();
    const html = renderToStaticMarkup(
      <ThreadFeedPlaceholder
        title="Loading messages"
        detail="Syncing history…"
        topInset={0}
        bottomInset={0}
        horizontalPadding={16}
      />,
    );
    expect(html).not.toContain("Reconnect now");
    expect(capturedButtonPress).not.toHaveBeenCalled();
  });
});
