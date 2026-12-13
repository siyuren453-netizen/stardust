import { act, use, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vite-plus/test";
import { AiGuardTool } from "./AiGuardTool";
import { WorkspaceExtraTab } from "../features/layout/workspace/WorkspaceExtraTab";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import * as Option from "effect/Option";
const probe = vi.hoisted(() => ({
  scroll: vi.fn(),
  call: vi.fn(),
  connection: { id: "mac" },
}));
vi.mock("../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../features/transfer/FileTransferRouteScreen", () => ({ FileTransferTool: () => null }));
vi.mock("../features/metrics/SystemMetricsRouteScreen", () => ({ SystemMetricsTool: () => null }));
vi.mock("../features/assistants/AssistantHubWorkspaceView", () => ({
  AssistantHubWorkspaceView: () => null,
}));
vi.mock("../features/usage/UsageRouteScreen", () => ({ UsageRouteScreen: () => null }));
vi.mock("../features/workflows/WorkflowsScreen", () => ({ WorkflowsScreen: () => null }));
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
  ToolHost: ({ children }: { children: (x: unknown) => ReactNode }) => {
    use(NativeWorkspaceTabActivityContext);
    return children({ environmentId: probe.connection.id, label: "Mac Mini", environments: [] });
  },
}));
vi.mock("../lib/useTabScreenActive", () => ({
  useTabScreenActive: () => use(NativeWorkspaceTabActivityContext)?.isActive() ?? true,
}));
vi.mock("../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
vi.mock("../state/session", () => ({ usePreparedConnection: () => Option.some(probe.connection) }));
vi.mock("./customApiClient", () => ({ resolveMobileCustomApiConnection: () => probe.connection }));
vi.mock("./customHttp", () => ({ fetchCustomApi: probe.call }));

function status(used: number, code = "") {
  return {
    ok: true,
    json: async () => ({
      guards: [],
      gateway: true,
      codes: code ? [{ id: "test", code, account: "test", left: 15 }] : [],
      notes: {},
      accounts: [
        {
          provider: "codex",
          id: "test",
          ref: "test",
          name: "sample",
          state: "运行中",
          week: { used },
        },
      ],
    }),
  };
}

it.each(["tab", "foreground"])(
  "keeps the same account list during %s resume and refreshes it in place",
  async (reason) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const el = document.createElement("div");
    const root = createRoot(el);
    const render = async (active: boolean) => {
      const visible = reason !== "tab" || active;
      await act(async () =>
        root.render(
          <NativeWorkspaceTabActivityContext value={{ active: visible, isActive: () => active }}>
            <WorkspaceExtraTab tab="aiGuard" />
          </NativeWorkspaceTabActivityContext>,
        ),
      );
    };
    const next = Promise.withResolvers<ReturnType<typeof status>>();
    probe.call
      .mockReset()
      .mockResolvedValueOnce(status(33, "old-code"))
      .mockReturnValueOnce(next.promise);
    try {
      await render(true);
      const list = el.querySelector("main");
      expect(list?.textContent).toContain("old-code");
      await act(async () =>
        Array.from(el.querySelectorAll("button"))
          .find((b) => b.textContent?.startsWith("sample"))
          ?.click(),
      );
      expect(el.textContent).toContain("7 天重置");
      await render(false);
      expect(probe.call.mock.calls[0]?.[0].signal.aborted).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31000);
      });
      expect(probe.call).toHaveBeenCalledTimes(1);
      await render(true);
      expect(probe.call).toHaveBeenCalledTimes(2);
      expect(el.textContent).toContain("67%");
      expect(el.textContent).toContain("7 天重置");
      expect(el.textContent).not.toContain("old-code");
      expect(el.querySelector("main")).toBe(list);
      await act(async () => next.resolve(status(50, "fresh-code")));
      expect(el.textContent).toContain("50%");
      expect(el.textContent).toContain("fresh-code");
      const other = Promise.withResolvers<ReturnType<typeof status>>();
      probe.call.mockReturnValueOnce(other.promise);
      probe.connection = { id: "other" };
      await render(true);
      expect(el.textContent).not.toContain("50%");
      expect(el.textContent).not.toContain("fresh-code");
      await act(async () => other.resolve(status(20)));
      expect(el.textContent).toContain("80%");
    } finally {
      await act(async () => root.unmount());
      probe.connection = { id: "mac" };
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it("does not fetch the entire overview again on quick switches or postpone the next refresh", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const render = async (active: boolean) => {
    await act(async () =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active, isActive: () => active }}>
          <WorkspaceExtraTab tab="aiGuard" />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
  };
  probe.call.mockReset().mockResolvedValueOnce(status(33)).mockResolvedValueOnce(status(18));
  try {
    await render(true);
    await render(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14000);
    });
    await render(true);
    expect(probe.call).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("67%");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16000);
    });
    expect(probe.call).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain("82%");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("does not show full quota for stale, unread or reset windows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  probe.call.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...data,
      accounts: [
        { ...data.accounts[0], five: { used: 0, stale: true } },
        {
          ...data.accounts[0],
          id: "expired",
          five: { used: 12, resetsAt: "2020-01-01T00:00:00Z" },
          week: { used: null },
        },
      ],
    }),
  });
  try {
    await act(async () => root.render(<AiGuardTool />));
    expect(el.textContent).toContain("67%");
    expect(el.textContent?.match(/待刷新/g)).toHaveLength(3);
    expect(el.textContent).not.toMatch(/100%|88%|NaN%/);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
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
