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
vi.mock("../components/ui/Sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => <div>details{children}</div>,
}));
vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
it("tapping context opens details and only the explicit compact button submits once", async () => {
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
    expect(submit).not.toHaveBeenCalled();
    expect(host.textContent).toContain("details");
    const compact = host.querySelectorAll("button")[1]!;
    expect(compact.textContent).toContain("Compact context");
    await act(async () => {
      compact.click();
      compact.click();
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("details");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("embeds context details in the quota sheet without a second modal or an automatic action", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const submit = vi.fn(async () => "ok");
  const state = {
    ...computeMobileContextLiquidState(null),
    hasData: true,
    compactLabel: "27%",
    usedPercent: 27,
  };
  try {
    await act(async () =>
      root.render(<ContextUsagePill state={state} appearance="dark" onlyWhenHigh />),
    );
    expect(host.textContent).toBe("");
    await act(async () =>
      root.render(
        <ContextUsagePill
          embedded
          state={state}
          appearance="dark"
          onCompact={submit}
          canCompact={false}
        />,
      ),
    );
    expect(host.textContent).toContain("Context usage");
    expect(host.textContent).toContain("27%");
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).not.toContain("details");
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
