import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vite-plus/test";
import { AiGuardTool } from "./AiGuardTool";
import * as Option from "effect/Option";
const probe = vi.hoisted(() => ({ scroll: vi.fn(), call: vi.fn(), connection: { id: "mac" } }));
vi.mock("expo-clipboard", () => ({}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({ File: vi.fn() }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 62, bottom: 34 }),
}));
vi.mock("../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { provider: string }) => <i data-brand={provider} />,
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../components/ui/Sheet", () => ({ Sheet: () => null }));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: (p: { children: ReactNode }) => {
    probe.scroll(p);
    return <main>{p.children}</main>;
  },
}));
vi.mock("../components/ui/SegmentedControl", () => ({ SegmentedControl: () => <nav>账号</nav> }));
vi.mock("../features/layout/workspace/WorkspacePageBar", () => ({
  WorkspacePageBar: () => <header>守卫</header>,
}));
vi.mock("../features/layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({ bottomClearance: 98 }),
}));
vi.mock("../features/layout/workspace/ToolHost", () => ({
  ToolHost: ({ children }: { children: (x: unknown) => ReactNode }) =>
    children({ environmentId: "mac", label: "Mac Mini", environments: [] }),
}));
vi.mock("../lib/useTabScreenActive", () => ({ useTabScreenActive: () => true }));
vi.mock("../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
vi.mock("../state/session", () => ({ usePreparedConnection: () => Option.some(probe.connection) }));
vi.mock("./customApiClient", () => ({ resolveMobileCustomApiConnection: () => probe.connection }));
vi.mock("./customHttp", () => ({ fetchCustomApi: probe.call }));
it("uses the overview scroll insets once and renders native account groups without loading HTML", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div"),
    root = createRoot(el);
  probe.call.mockResolvedValue({
    ok: true,
    json: async () => ({
      guards: [],
      gateway: true,
      codes: [],
      notes: {},
      accounts: ["codex", "claude", "devin"].map((provider) => ({
        provider,
        name: provider,
        id: provider,
        week: { used: 33 },
        state: "运行中",
        slot: provider === "devin" ? undefined : { ready: true, duplicate: true, ip: "192.0.2.1" },
      })),
    }),
  });
  try {
    await act(async () => root.render(<AiGuardTool />));
    expect(probe.call).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: "/api/custom/ai-guard/status" }),
    );
    expect(probe.scroll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contentInsetAdjustmentBehavior: "automatic",
        contentContainerStyle: expect.objectContaining({ paddingTop: 4, paddingBottom: 120 }),
      }),
    );
    expect(el.querySelector("main")?.firstElementChild?.tagName).toBe("NAV");
    expect(Array.from(el.querySelectorAll("i"), (e) => e.getAttribute("data-brand"))).toEqual([
      "codex",
      "claudeAgent",
      "devin",
    ]);
    expect(el.textContent).toContain("67%");
    expect(el.textContent).not.toContain("出口重复");
    expect(el.textContent).not.toContain("隔离浏览器");
    await act(async () => {
      Array.from(el.querySelectorAll("button"))
        .find((b) => b.textContent?.startsWith("codex"))
        ?.click();
    });
    expect(el.textContent).toContain("绑定验证码");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
