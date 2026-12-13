import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vite-plus/test";
import { ContextUsagePill } from "./ContextUsagePill";
import { computeMobileContextLiquidState } from "./contextLiquid";

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("gt-react-native", () => ({ useGT: () => (s: string) => s }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    onLongPress,
  }: {
    children: ReactNode;
    onPress: () => void;
    onLongPress: () => void;
  }) => (
    <button onClick={onPress} onContextMenu={onLongPress}>
      {children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock("react-native-svg", () => ({ default: () => null, Circle: () => null }));
vi.mock("../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../components/ui/Sheet", () => ({ Sheet: () => <div>details</div> }));
vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../components/ui/Button", () => ({ Button: () => null }));
it("keeps the ring without telemetry and compacts once on tap, without opening a second dialog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host),
    submit = vi.fn(async () => "queued");
  const state = computeMobileContextLiquidState(null);
  try {
    await act(async () =>
      root.render(<ContextUsagePill appearance="light" state={state} canCompact={false} />),
    );
    expect(host.textContent).toContain("–");
    await act(async () =>
      root.render(
        <ContextUsagePill
          appearance="light"
          state={{ ...state, hasData: true, compactLabel: "51%", usedPercent: 51 }}
          canCompact
          onCompact={submit}
        />,
      ),
    );
    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("51%");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("details");
    await act(async () => {
      button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
    expect(host.textContent).toContain("details");
    expect(submit).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
