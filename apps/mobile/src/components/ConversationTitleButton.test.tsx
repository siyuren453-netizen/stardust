import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ConversationTitleButton } from "./ConversationTitleButton";

vi.mock("../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: { children: ReactNode; accessibilityLabel: string; onPress: () => void }) => (
    <button aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./ui/AppSymbol", () => ({ SymbolView: () => null }));

it("keeps the title separate, exposes usage from the entire header and avoids empty placeholders", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const onOpen = vi.fn();
  const render = (connected: boolean, name: string | null, status?: string) =>
    act(async () =>
      root.render(
        <ConversationTitleButton
          title="My conversation"
          host={name}
          status={status}
          connected={connected}
          onOpen={onOpen}
        />,
      ),
    );
  try {
    await render(true, "Studio");
    expect(Array.from(host.querySelectorAll("span"), (node) => node.textContent)).toEqual([
      "My conversation",
      "Studio",
    ]);
    host.querySelector("button")!.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    await render(false, "Studio", "Reconnecting");
    expect(host.textContent).toContain("Studio · Reconnecting");
    await render(false, null);
    expect(host.textContent).toContain("Disconnected");
    await render(true, null);
    expect(host.textContent).toBe("My conversation");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
