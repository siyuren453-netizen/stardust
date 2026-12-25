import { act, use, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vite-plus/test";
import { AiGuardTool } from "./AiGuardTool";
import { WorkspaceExtraTab } from "../features/layout/workspace/WorkspaceExtraTab";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import * as Option from "effect/Option";
const probe = vi.hoisted(() => ({
  listen: vi.fn(),
  scroll: vi.fn(),
  call: vi.fn(),
  copy: vi.fn(),
  pick: vi.fn(),
  read: vi.fn(),
  clean: vi.fn(),
  preparedAvailable: true,
  connection: { id: "mac", httpBaseUrl: "https://mac.example.org" },
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const { gtFallback, decodeOptions } = await importOriginal<typeof import("gt-react-native")>();
  const { default: en } = await import("../i18n/translations/en.json");
  const { default: zh } = await import("../i18n/translations/zh.json");
  const translations = new Map(
    Object.entries(en).map(([key, source]) => [source, zh[key as keyof typeof zh]]),
  );
  return {
    useLocale: () => "zh-CN",
    useMessages: () => (message: string) => {
      const options = decodeOptions(message);
      const key = options?.$_hash;
      const translation = key ? zh[key as keyof typeof zh] : translations.get(message);
      return gtFallback(typeof translation === "string" ? translation : message, {
        ...options,
        $locale: "zh",
      });
    },
    useGT: () => (message: string, values: Record<string, string | number>) => {
      const translated = translations.get(message);
      return gtFallback(typeof translated === "string" ? translated : message, {
        ...values,
        $locale: "zh",
      });
    },
  };
});
vi.mock("../components/ui/useBarInset", () => ({
  useBarOverlap: () => 145,
  useContentTopInset: () => 101,
  useContentBottomInset: () => 90,
}));
vi.mock("../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../features/transfer/FileTransferRouteScreen", () => ({ FileTransferTool: () => null }));
vi.mock("../features/metrics/SystemMetricsRouteScreen", () => ({ SystemMetricsTool: () => null }));
vi.mock("../features/assistants/AssistantHubWorkspaceView", () => ({
  AssistantHubWorkspaceView: () => null,
}));
vi.mock("../features/usage/UsageRouteScreen", () => ({ UsageRouteScreen: () => null }));
vi.mock("../features/mail/MailRouteScreen", () => ({
  MailRouteScreen: () => null,
  MailTool: () => null,
}));
vi.mock("../features/workflows/WorkflowsScreen", () => ({ WorkflowsScreen: () => null }));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: true, type: "WIFI" }),
  addNetworkStateListener: (fn: unknown) => {
    probe.listen(fn);
    return { remove: vi.fn() };
  },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: probe.copy }));
vi.mock("../lib/contextChipIcons.generated", () => ({
  PROVIDER_CHIP_ICONS: { antigravity: { source: "antigravity" } },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: probe.pick }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    constructor(readonly uri: string) {}
    size = 120;
    text = probe.read;
    delete = probe.clean;
  },
}));
vi.mock("react-native", () => ({
  Image: ({ source }: { source: string }) => <i data-brand={source} />,
  View: ({
    children,
    style,
  }: {
    children: ReactNode;
    style?: { paddingTop?: number; paddingBottom?: number };
  }) => (
    <div style={{ paddingTop: style?.paddingTop, paddingBottom: style?.paddingBottom }}>
      {children}
    </div>
  ),
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    disabled,
    accessibilityState,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
    accessibilityState?: { selected?: boolean; expanded?: boolean };
  }) => (
    <button
      onClick={onPress}
      aria-label={accessibilityLabel}
      disabled={disabled}
      aria-pressed={accessibilityState?.selected}
      aria-expanded={accessibilityState?.expanded}
    >
      {children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 101, bottom: 34 }),
}));
vi.mock("../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { provider: string }) => <i data-brand={provider} />,
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    autoComplete,
    autoFocus,
    secureTextEntry,
    value,
    onChangeText,
    testID,
    placeholder,
    accessibilityLabel,
  }: {
    autoComplete?: string;
    autoFocus?: boolean;
    secureTextEntry?: boolean;
    value: string;
    onChangeText: (s: string) => void;
    testID?: string;
    placeholder?: string;
    accessibilityLabel?: string;
  }) => (
    <input
      data-testid={testID}
      placeholder={placeholder}
      aria-label={accessibilityLabel}
      autoComplete={autoComplete}
      data-focused={autoFocus}
      type={secureTextEntry ? "password" : "text"}
      value={value}
      onChange={(e) => onChangeText(e.currentTarget.value)}
      onInput={(e) => onChangeText(e.currentTarget.value)}
    />
  ),
}));
vi.mock("../native/NativeScrollViewMarker", () => ({
  NativeScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: <T,>(props: {
    data: readonly T[];
    renderItem: (info: { item: T; index: number }) => ReactNode;
    keyExtractor?: (item: T, index: number) => string;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    testID?: string;
  }) => (
    <div data-testid={props.testID}>
      {props.ListHeaderComponent}
      {props.data.length === 0
        ? props.ListEmptyComponent
        : props.data.map((item, index) => (
            <div key={props.keyExtractor ? props.keyExtractor(item, index) : String(index)}>
              {props.renderItem({ item, index })}
            </div>
          ))}
      {props.ListFooterComponent}
    </div>
  ),
}));
vi.mock("../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../components/ui/Sheet", () => ({
  Sheet: ({ title, children }: { title: string; children: ReactNode }) => (
    <aside>
      {title}
      {children}
    </aside>
  ),
}));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: (p: { children: ReactNode }) => {
    probe.scroll(p);
    return <main>{p.children}</main>;
  },
}));
vi.mock("../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: { value: string; label: string }[];
    onSelect: (key: string) => void;
  }) => (
    <nav>
      {options.map((o) => (
        <button key={o.value} onClick={() => onSelect(o.value)}>
          {o.label}
        </button>
      ))}
    </nav>
  ),
}));
vi.mock("../components/ui/AppBar", () => ({
  AppBar: ({ iosTitleContent }: { iosTitleContent: ReactNode }) => (
    <header>{iosTitleContent}</header>
  ),
}));
vi.mock("../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
    children,
  }: {
    actions: { id: string; title: string; attributes?: { disabled?: boolean } }[];
    onPressAction: (e: { nativeEvent: { event: string } }) => void;
    children: ReactNode;
  }) => (
    <div>
      {children}
      {actions.map((a) => (
        <button
          key={a.id}
          disabled={a.attributes?.disabled}
          onClick={() => onPressAction({ nativeEvent: { event: a.id } })}
        >
          {a.title}
        </button>
      ))}
    </div>
  ),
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
vi.mock("../state/session", () => ({
  usePreparedConnection: () =>
    probe.preparedAvailable ? Option.some(probe.connection) : Option.none(),
}));
vi.mock("./customApiClient", () => ({
  resolveMobileCustomApiConnection: (prepared: unknown) => (prepared ? probe.connection : null),
}));
vi.mock("./customHttp", () => ({ fetchCustomApi: probe.call }));

function status(used: number, label = "") {
  return {
    ok: true,
    json: async () => ({
      guards: [],
      gateway: true,
      config: {},
      busy: false,
      history: [],
      codes: label
        ? [
            {
              id: "record",
              label,
              account: "test",
              loginHint: "sa•••",
              hasOtp: true,
              hasPassword: true,
            },
          ]
        : [],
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

it("opens warm-up from the account menu and respects the next tab selection", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  probe.call.mockReset().mockResolvedValue(status(22));
  try {
    await act(async () => root.render(<AiGuardTool initialTab="warm" />));
    expect(el.textContent).toContain("全部预热");
    await act(async () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>("nav button"))
        .find((button) => button.textContent === "账号")
        ?.click(),
    );
    await act(async () => root.render(<AiGuardTool initialTab="warm" />));
    expect(el.textContent).toContain("剩余额度");
    expect(el.textContent).not.toContain("全部预热");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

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
      .mockResolvedValueOnce(status(33, "saved"))
      .mockReturnValueOnce(next.promise);
    try {
      await render(true);
      const list = el.querySelector("main");
      expect(list?.textContent).toContain("67%");
      expect(el.textContent).toContain("sample");
      expect(el.textContent).not.toContain("编辑登录信息");
      await act(async () =>
        Array.from(el.querySelectorAll("button"))
          .find((b) => b.textContent?.includes("sample"))
          ?.click(),
      );
      expect(el.textContent).toContain("编辑登录信息");
      await render(false);
      expect(probe.call.mock.calls[0]?.[0].signal.aborted).toBe(reason === "tab");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31000);
      });
      expect(probe.call).toHaveBeenCalledTimes(1);
      await render(true);
      expect(probe.call).toHaveBeenCalledTimes(2);
      expect(el.textContent).toContain("67%");
      expect(el.textContent).toContain("编辑登录信息");
      expect(el.querySelector("main")).toBe(list);
      await act(async () => next.resolve(status(50, "saved")));
      expect(el.textContent).toContain("50%");
      expect(el.textContent).toContain("编辑登录信息");
      const other = Promise.withResolvers<ReturnType<typeof status>>();
      probe.call.mockReturnValueOnce(other.promise);
      probe.connection = { id: "other", httpBaseUrl: "https://other.example.org" };
      await render(true);
      expect(probe.call.mock.calls[0]?.[0].signal.aborted).toBe(true);
      expect(el.textContent).not.toContain("50%");
      expect(el.textContent).not.toContain("编辑登录信息");
      const empty = await status(20).json();
      await act(async () =>
        other.resolve({ ok: true, json: async () => ({ ...empty, accounts: [] }) }),
      );
      expect(el.textContent).toContain("暂无账号");
      probe.call.mockResolvedValueOnce(status(20));
      await act(async () =>
        el.querySelector<HTMLButtonElement>('button[aria-label="刷新额度"]')?.click(),
      );
      expect(el.textContent).toContain("80%");
      expect(el.textContent).toContain("sample");
      expect(el.textContent).not.toContain("暂无账号");
    } finally {
      await act(async () => root.unmount());
      probe.connection = { id: "mac", httpBaseUrl: "https://mac.example.org" };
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

it("refreshes real quotas from the visible button and pull gesture without blanking or closing accounts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const refresh = () => el.querySelector<HTMLButtonElement>('button[aria-label="刷新额度"]');
  const pull = () => probe.scroll.mock.lastCall?.[0].refreshControl.props.onRefresh();
  const pending = Promise.withResolvers<ReturnType<typeof status>>();
  probe.call.mockReset().mockResolvedValueOnce(status(33)).mockReturnValueOnce(pending.promise);
  try {
    await act(async () => root.render(<AiGuardTool />));
    expect(probe.call.mock.calls[0]?.[0].pathname).toMatch(/\/status$/);
    const provider = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith("Codex"),
    );
    expect(refresh()?.textContent).toBe("刷新");
    await act(async () => refresh()?.click());
    expect(refresh()?.disabled).toBe(true);
    expect(el.textContent).toContain("67%");
    await act(async () => {
      pull();
      await vi.advanceTimersByTimeAsync(31000);
    });
    expect(probe.call).toHaveBeenCalledTimes(2);
    expect(probe.call.mock.lastCall?.[0].pathname).toMatch(/\/refreshQuotas$/);
    const updated = status(12);
    await act(async () =>
      pending.resolve({
        ...updated,
        json: async () => ({ ...(await updated.json()), quotaFailures: ["claude", "devin"] }),
      }),
    );
    expect(el.textContent).toContain("88%");
    expect(el.textContent).toContain("Claude、Devin 额度未完全更新");
    expect(provider?.getAttribute("aria-expanded")).toBe("true");
    expect(refresh()?.disabled).toBe(false);
    probe.call.mockResolvedValueOnce(status(15));
    await act(async () => pull());
    expect(probe.call.mock.lastCall?.[0].pathname).toMatch(/\/refreshQuotas$/);
    expect(el.textContent).toContain("85%");
    expect(el.textContent).not.toContain("未完全更新");
    probe.call.mockResolvedValueOnce({ ok: false, status: 404 });
    await act(async () => refresh()?.click());
    expect(el.textContent).toContain("更新并重启微光");
    expect(el.textContent).toContain("85%");
    expect(refresh()?.disabled).toBe(false);
    await act(async () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>("nav button"))
        .find((b) => b.textContent === "预热")
        ?.click(),
    );
    probe.call.mockResolvedValueOnce(status(18));
    await act(async () => pull());
    expect(probe.call.mock.lastCall?.[0].pathname).toMatch(/\/status$/);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("lists every account, searches across providers and keeps only the selected details after refresh", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  const el = document.createElement("div");
  const root = createRoot(el);
  const button = (name: string) =>
    Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.startsWith(name));
  const tap = (name: string) =>
    act(async () => {
      expect(button(name)).toBeDefined();
      button(name)?.click();
    });
  const data = await status(33).json();
  const rows = Array.from({ length: 7 }, (_, i) => ({
    id: `codex/${i}`,
    ref: String(i),
    name: `${i}-fixture@example.org`,
    provider: "codex",
    plan: i === 4 ? "Pro" : i === 3 ? "plus" : "Plus",
    tickets: i + 11,
    ready: true,
    state: i === 2 ? "5h 限流" : i === 5 ? "守卫未就绪" : "运行中",
    five: { used: i === 2 ? 100 : 18, resetsAt: "2026-01-01T03:12:00Z" },
    week: { used: 36, resetsAt: "2026-01-05T06:00:00Z" },
  }));
  const overview = {
    ...data,
    notes: { "codex/1": "我的备注" },
    accounts: [
      {
        ...rows[0],
        provider: "claude",
        id: "claude/test",
        ref: "claude",
        name: "claude-fixture@example.org",
        five: { used: 0, stale: true },
      },
      ...rows.slice(0, 6),
      {
        ...rows[0],
        provider: "devin",
        id: "devin/test",
        ref: "devin",
        name: "devin-fixture@example.org",
        ready: false,
        five: undefined,
      },
    ],
  };
  probe.call.mockReset().mockResolvedValue({ ok: true, json: async () => overview });
  try {
    await act(async () => root.render(<AiGuardTool />));
    expect(el.textContent).toContain("剩余额度");
    expect(el.textContent).not.toContain("/ 100%");
    expect(button("Codex")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("Codex")?.textContent).toMatch(
      /6 个, 可用 4, 5 小时用完 1, 异常 1.*5 小时剩 68%.*最早.*重置.*本周剩 64%/,
    );
    expect(button("Claude")?.textContent).toContain("额度待更新");
    expect(button("Devin")?.textContent).toContain("本周剩 64%");
    expect(button("Devin")?.textContent).not.toContain("5 小时");
    for (const account of ["0-fix•••@", "我的备注", "5-fix•••@", "claud•••", "devin•••"]) {
      expect(button(account)?.getAttribute("aria-expanded")).toBe("false");
    }
    expect(el.textContent).not.toContain("重置券16");
    expect(el.textContent).not.toContain("1-fixture@example.org");
    expect(button("0-fix•••@")?.textContent).toMatch(/5 小时剩 82%.*本周剩 64%/);
    expect(el.textContent).not.toContain("运行中");
    expect(button("2-fix•••@")?.textContent).toContain("5 小时用完");
    expect(button("2-fix•••@")?.textContent).not.toContain("已用完");
    expect(button("0-fix•••@")?.textContent).not.toContain("Plus");
    expect(button("3-fix•••@")?.textContent).not.toContain("plus");
    expect(button("4-fix•••@")?.textContent).toContain("Pro");
    expect(button("5-fix•••@")?.textContent).toContain("守卫没连上");
    expect(button("2-fix•••@")?.textContent).not.toContain("0%");
    expect(el.querySelector("aside")).toBeNull();
    const search = el.querySelector("input")!;
    const filter = (query: string) =>
      act(async () => {
        search.value = query;
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await filter("4-fixture@");
    expect(button("4-fix•••@")?.textContent).toContain("Pro");
    await filter("1-fixture@");
    expect(button("我的备注")).toBeDefined();
    expect(button("0-fix•••@")).toBeUndefined();
    expect(button("Codex")?.textContent).toContain("68%");
    await filter("没有这个账号");
    expect(el.textContent).toContain("没有匹配的账号");
    await filter("我的");
    expect(button("我的备注")).toBeDefined();
    await filter("");
    await tap("5-fix•••@");
    expect(el.textContent).toContain("套餐Plus");
    expect(el.textContent).toContain("重置券16");
    expect(el.textContent).toContain("5-fixture@example.org");
    await tap("我的备注");
    expect(el.textContent).not.toContain("重置券16");
    expect(el.textContent).toContain("1-fixture@example.org");
    expect(el.textContent).toContain("3 小时 12 分后重置");
    expect(el.textContent).toContain("4 天 6 小时后重置");
    expect(button("5-fix•••@")?.getAttribute("aria-expanded")).toBe("false");
    await tap("Codex");
    expect(el.textContent).not.toContain("我的备注");
    expect(button("claud•••")?.getAttribute("aria-expanded")).toBe("false");
    expect(button("devin•••")?.getAttribute("aria-expanded")).toBe("false");
    await tap("Codex");
    expect(button("我的备注")?.getAttribute("aria-expanded")).toBe("true");
    expect(probe.call).toHaveBeenCalledTimes(1);
    probe.call.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ...overview, accounts: [...overview.accounts, rows[6]] }),
    });
    await act(async () =>
      el.querySelector<HTMLButtonElement>('button[aria-label="刷新额度"]')?.click(),
    );
    expect(button("我的备注")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("6-fix•••@")?.getAttribute("aria-expanded")).toBe("false");
    expect(el.textContent).not.toContain("重置券17");
    expect(el.textContent).toContain("1-fixture@example.org");
    expect(probe.call.mock.calls.map(([request]) => request.pathname)).toEqual([
      "/api/custom/ai-guard/status",
      "/api/custom/ai-guard/refreshQuotas",
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(el.textContent).toContain("3 小时 11 分后重置");
    await tap("我的备注");
    expect(button("我的备注")?.getAttribute("aria-expanded")).toBe("false");
    await tap("预热");
    expect(el.textContent).toContain("全部预热");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
it("groups problems before available accounts and orders each group by its tighter quota", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(20).json();
  const accounts = [
    { name: "unused", state: "冷号", five: { used: 0 } },
    {
      name: "recovered",
      five: { used: 81 },
      stats: { count: 100, errors: 42, success: 58, limited: 0, recent: { count: 10, errors: 0 } },
    },
    {
      name: "busy",
      stats: { count: 100, errors: 42, success: 58, limited: 0, recent: { count: 10, errors: 1 } },
    },
    { name: "empty", state: "周额度用完", week: { used: 100 } },
    { name: "login", state: "登录失效", week: { used: 95 } },
    { name: "unknown", week: { used: 0, stale: true } },
  ].map((a) => ({ ...data.accounts[0], ready: true, five: { used: 25 }, id: a.name, ...a }));
  probe.call.mockReset().mockResolvedValue({ ok: true, json: async () => ({ ...data, accounts }) });
  try {
    await act(async () => root.render(<AiGuardTool />));
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"));
    expect(buttons[0]?.textContent).toContain("6 个, 可用 2, 本周用完 1, 异常 1, 繁忙 1, 待更新 1");
    expect(buttons.slice(1).map((b) => b.textContent?.match(/^[a-z]+/)?.[0])).toEqual([
      "login",
      "busy",
      "empty",
      "unknown",
      "recovered",
      "unused",
    ]);
    expect(buttons[1]?.textContent).toContain("请重新登录");
    expect(buttons[3]?.textContent).toContain("本周用完");
    expect(buttons[3]?.textContent).not.toContain("已用完");
    expect(buttons[5]?.textContent).not.toContain("服务繁忙");
    expect(buttons[6]?.textContent).not.toContain("本轮未使用");
    await act(async () => buttons[6]?.click());
    expect(buttons[6]?.textContent).toContain("本轮未使用");
    expect(buttons[2]?.textContent).toContain("服务繁忙");
    await act(async () => buttons[2]?.click());
    expect(el.textContent).toMatch(/近 24 小时.*因服务繁忙失败42\.0%/);
    expect(el.textContent).not.toMatch(/冷号|529|待刷新|429 限流/);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("invalidates a provider total as soon as any account window resets without a network refresh", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:05Z"));
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  probe.call.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...data,
      accounts: [6, 7, 8, 9].map((second, i) => ({
        ...data.accounts[0],
        id: `devin/${i}`,
        ref: String(i),
        ready: false,
        provider: "devin",
        week: { used: 33, resetsAt: `2026-01-01T00:00:0${second}Z` },
      })),
    }),
  });
  try {
    await act(async () => root.render(<AiGuardTool />));
    const provider = () =>
      Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.startsWith("Devin"));
    expect(provider()?.textContent).toContain("67%");
    expect(el.textContent?.match(/67%/g)).toHaveLength(5);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(provider()?.textContent).toContain("可用 3, 待更新 1");
    expect(provider()?.textContent).toContain("已重置，待更新");
    expect(el.textContent?.match(/67%/g)).toHaveLength(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(el.textContent).not.toContain("67%");
    expect(provider()?.textContent).toContain("可用 0, 待更新 4");
    expect(provider()?.textContent).toContain("已重置，待更新");
    expect(probe.call).toHaveBeenCalledTimes(1);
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
    const provider = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith("Codex"),
    );
    expect(provider?.textContent).not.toMatch(/67%|100%|88%|NaN%/);
    expect(provider?.textContent?.match(/额度待更新/g)).toHaveLength(2);
    expect(el.textContent?.match(/已重置，待更新/g)).toHaveLength(1);
    expect(el.textContent).toContain("67%");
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
        contentInsetAdjustmentBehavior: "never",
        contentContainerStyle: expect.objectContaining({ paddingTop: 4, paddingBottom: 12 }),
      }),
    );
    const viewport = el.querySelector("main")?.parentElement;
    expect(viewport?.style.paddingTop).toBe("101px");
    expect(viewport?.style.paddingBottom).toBe("98px");
    expect(el.querySelector("main")?.firstElementChild?.tagName).toBe("NAV");
    expect(Array.from(el.querySelectorAll("i"), (e) => e.getAttribute("data-brand"))).toEqual([
      "codex",
      "claudeAgent",
      "devin",
    ]);
    expect(el.textContent).toContain("67%");
    expect(el.textContent).not.toContain("出口重复");
    expect(el.textContent).not.toContain("隔离浏览器");
    for (const id of ["codex", "claude"]) {
      await act(async () =>
        Array.from(el.querySelectorAll("button"))
          .find((b) => b.textContent?.startsWith(id))
          ?.click(),
      );
      expect(
        Array.from(el.querySelectorAll("button:disabled")).filter(
          (b) => b.textContent === "隔离浏览器",
        ),
      ).toHaveLength(1);
    }
    expect(el.textContent).toContain("保存登录信息");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it("saves the first login from a masked account and reopens it without filling secrets", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.endsWith(label),
      );
      expect(button).toBeDefined();
      button?.click();
    });
  const type = (input: HTMLInputElement, text: string) =>
    act(async () => {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  probe.call
    .mockReset()
    .mockResolvedValueOnce(status(33))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "record" }) })
    .mockResolvedValueOnce(status(33, "笔记"))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ login: "sample", label: "笔记" }) });
  try {
    await act(async () => root.render(<AiGuardTool />));
    await click("密码库");
    expect(el.textContent).not.toContain("sample");
    await click("添加");
    const fields = el.querySelectorAll("aside input");
    expect(fields[1]).toHaveProperty("value", "sample");
    expect(fields[1]?.getAttribute("autocomplete")).toBe("username");
    const secrets = el.querySelectorAll<HTMLInputElement>("aside input[type=password]");
    expect(secrets).toHaveLength(2);
    expect(secrets[0]?.getAttribute("autocomplete")).toBe("current-password");
    expect(secrets[1]?.getAttribute("autocomplete")).toBe("off");
    await type(secrets[0]!, "fixture password");
    await type(secrets[1]!, "fixture input");
    await click("保存");
    const request = probe.call.mock.calls[1]?.[0];
    expect(request.pathname).toBe("/api/custom/ai-guard/saveLogin");
    expect(JSON.parse(request.body)).toMatchObject({
      account: "test",
      login: "sample",
      password: "fixture password",
      secret: "fixture input",
    });
    expect(el.querySelector("aside")).toBeNull();
    expect(el.textContent).not.toContain("未保存登录信息");
    await click("编辑登录信息");
    expect(el.querySelector("aside")?.textContent).toContain("编辑登录信息");
    expect(
      Array.from(el.querySelectorAll<HTMLInputElement>("aside input"), (f) => f.value),
    ).toEqual(["笔记", "sample", "", ""]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it("matches a local password export before confirming, cleans up its temporary copy and drops late reads", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === label);
      expect(button).toBeDefined();
      button?.click();
    });
  const csv =
    "name,url,username,password,note\nNote,https://chatgpt.com,sample,fixture-value,ignore\nOther,https://example.org,sample,private-other,";
  const delayed = Promise.withResolvers<string>();
  probe.pick.mockReset().mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file:///cache/DocumentPicker/fixture.csv", name: "fixture.csv" }],
  });
  probe.read.mockReset().mockResolvedValueOnce(csv).mockReturnValueOnce(delayed.promise);
  probe.clean.mockClear();
  probe.call
    .mockReset()
    .mockResolvedValueOnce(status(33))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ updated: 1, skipped: 0 }) })
    .mockResolvedValueOnce(status(33, "已导入"));
  try {
    await act(async () => root.render(<AiGuardTool />));
    await click("密码库");
    await click("导入密码");
    expect(el.querySelector("aside")?.textContent).toContain("Mac Mini");
    await click("选择 CSV 文件");
    expect(probe.clean).toHaveBeenCalledOnce();
    expect(el.textContent).toContain("匹配到 1 个账号");
    expect(el.textContent).not.toContain("fixture-value");
    expect(probe.call).toHaveBeenCalledTimes(1);
    await click("确认导入");
    const request = probe.call.mock.calls[1]?.[0];
    expect(request.pathname).toBe("/api/custom/ai-guard/importLogins");
    expect(JSON.parse(request.body)).toEqual({
      items: [{ account: "test", site: "chatgpt.com", login: "sample", password: "fixture-value" }],
    });
    expect(el.textContent).toContain("已补全 1 个账号");
    expect(el.textContent).toContain("复制密码");
    await click("导入密码");
    await click("选择 CSV 文件");
    await click("账号");
    await act(async () => delayed.resolve(csv));
    expect(el.querySelector("aside")).toBeNull();
    expect(probe.clean).toHaveBeenCalledTimes(2);
    expect(probe.call).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it("only reads a requested login field on tap and discards a late response after switching tabs", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const click = (label: string) =>
    act(async () => {
      const target = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === label);
      expect(target).toBeDefined();
      target?.click();
    });
  probe.call.mockReset().mockResolvedValueOnce(status(33, "笔记"));
  probe.copy.mockReset().mockResolvedValue(true);
  try {
    await act(async () => root.render(<AiGuardTool />));
    await click("密码库");
    expect(el.textContent).toContain("笔记");
    const actions = Array.from(el.querySelectorAll("button"))
      .map((button) => button.textContent)
      .filter((value) => value?.startsWith("复制"));
    expect(actions).toEqual(["复制密码", "复制账号", "复制验证码"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(probe.call).toHaveBeenCalledTimes(1);
    for (const [label, field] of [
      ["复制账号", "login"],
      ["复制密码", "password"],
      ["复制验证码", "otp"],
    ] as const) {
      probe.call.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: `fixture-${field}` }),
      });
      await click(label);
      expect(probe.call).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pathname: "/api/custom/ai-guard/loginDetail",
          body: JSON.stringify({ id: "record", field }),
        }),
      );
      expect(probe.copy).toHaveBeenLastCalledWith(`fixture-${field}`);
      expect(el.textContent).toContain("已复制");
      expect(el.textContent).not.toContain(`fixture-${field}`);
    }
    probe.call.mockResolvedValueOnce({ ok: true, json: async () => ({ value: "private" }) });
    probe.copy.mockResolvedValueOnce(false);
    await click("复制密码");
    expect(el.textContent).toContain("复制失败");
    expect(el.textContent).not.toContain("已复制");
    expect(el.textContent).not.toContain("private");
    const pending = Promise.withResolvers<{
      ok: boolean;
      json: () => Promise<{ value: string }>;
    }>();
    probe.call.mockReturnValueOnce(pending.promise);
    await click("复制密码");
    await click("账号");
    await act(async () => pending.resolve({ ok: true, json: async () => ({ value: "late" }) }));
    expect(probe.copy).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("weights Codex plans without omitting exhausted accounts, and never presents partial data as a total", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  probe.call.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...data,
      accounts: [
        {
          ...data.accounts[0],
          id: "a",
          plan: "ChatGPT Plus Subscription",
          five: { used: 0 },
          week: undefined,
        },
        {
          ...data.accounts[0],
          id: "b",
          plan: "ChatGPT Pro 100 Subscription",
          five: { used: 100 },
          week: { used: 0 },
        },
        {
          ...data.accounts[0],
          id: "c",
          plan: "Plus",
          until: "2020-01-01T00:00:00Z",
          five: { used: 0 },
          week: { used: 0 },
        },
        { ...data.accounts[0], id: "d", provider: "claude", week: { used: 100 } },
      ],
    }),
  });
  try {
    await act(async () => root.render(<WorkspaceExtraTab tab="aiGuard" />));
    const find = (name: string) =>
      Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.startsWith(name));
    expect(find("Codex")?.textContent).toMatch(/5 小时剩 17%.*本周数据不全/);
    expect(find("Claude")?.textContent).toContain("本周已用完");
    expect(find("Claude")?.textContent).not.toContain("5 小时");
    expect(find("Claude")?.textContent).toContain("可用 0, 本周用完 1");
    expect(probe.call).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("leaves a used-up week's 5h quota out of the total until that week resets, like Magpie", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  const fiveReset = "2099-01-01T05:00:00Z";
  probe.call.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...data,
      accounts: [
        {
          ...data.accounts[0],
          id: "open",
          five: { used: 20, resetsAt: fiveReset },
          week: { used: 40, resetsAt: "2099-01-05T00:00:00Z" },
        },
        {
          ...data.accounts[0],
          id: "blocked",
          five: { used: 0, resetsAt: fiveReset },
          week: { used: 100, resetsAt: "2099-01-03T00:00:00Z" },
        },
        {
          ...data.accounts[0],
          id: "week-first",
          five: { used: 50, resetsAt: fiveReset },
          week: { used: 100, resetsAt: "2099-01-01T02:00:00Z" },
        },
      ],
    }),
  });
  try {
    await act(async () => root.render(<WorkspaceExtraTab tab="aiGuard" />));
    const codex = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith("Codex"),
    );
    expect(codex?.textContent).toContain("3 个, 可用 1, 本周用完 2");
    expect(codex?.textContent).toMatch(/5 小时剩 43%.*本周剩 20%/);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("opens live guards from the summary, keeps real slots and logs, and never fabricates blocked counts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  const tap = (label: string) =>
    act(async () => {
      const target = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes(label),
      );
      expect(target).toBeDefined();
      target?.click();
    });
  probe.call
    .mockReset()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...data,
        guards: [
          {
            id: "claude1",
            name: "Claude 1",
            online: true,
            blocked: 2,
            slots: [
              {
                id: 1,
                guard: "claude1",
                ready: true,
                verified: Date.now() - 29_000,
                node: "work",
                country: "KR",
                ip: "192.0.2.1",
              },
            ],
          },
          {
            id: "codex",
            name: "Codex",
            online: true,
            blocked: null,
            slots: [{ id: 2, guard: "codex", ready: false, standby: true, node: "spare" }],
          },
        ],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => [
        { at: "2026-01-01T01:02:03Z", slot: 1, ms: 142, result: "success", target: "fixture.test" },
      ],
    })
    .mockResolvedValue({ ok: true, json: async () => [] });
  try {
    await act(async () => root.render(<WorkspaceExtraTab tab="aiGuard" />));
    expect(el.querySelector("header")?.textContent).toContain("Mac Mini");
    await tap("正常");
    expect(el.textContent).toContain("2 个守卫在线");
    expect(el.textContent).toContain("当前可用");
    expect(el.textContent).toContain("29 秒前核验");
    expect(el.textContent).toContain("KR · work");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(el.textContent).toContain("核验已过期");
    expect(el.textContent).not.toContain("当前可用");
    expect(el.textContent).toContain("累计阻断2");
    expect(el.textContent).toContain("fixture.test");
    expect(el.textContent).toContain("已连接");
    expect(el.textContent).toContain("142 ms");
    expect(el.textContent).toContain("192.0.2.1");
    await tap("work");
    expect(el.textContent).toContain("编辑策略");
    await tap("Codex");
    expect(el.textContent).not.toContain("spare");
    await tap("备用槽位");
    expect(el.textContent).toContain("spare");
    expect(el.textContent).toContain("按需启用");
    expect(el.textContent).toContain("备用");
    expect(el.textContent).not.toMatch(/已阻断 0|142 ms|192\.0\.2\.1/);
    await tap("事件");
    expect(JSON.parse(probe.call.mock.calls.at(-1)?.[0].body)).toEqual({
      id: "codex",
      action: "logs",
      channel: "events",
    });
    await tap("账号");
    expect(el.textContent).toContain("67%");
    const network = probe.listen.mock.calls.at(-1)?.[0];
    const before = probe.call.mock.calls.length;
    await act(async () => network({ isConnected: true, type: "WIFI" }));
    expect(probe.call).toHaveBeenCalledTimes(before);
    probe.call.mockResolvedValue({ ok: true, json: async () => data });
    await act(async () => network({ isConnected: true, type: "CELLULAR" }));
    expect(probe.call).toHaveBeenCalledTimes(before + 1);
    await act(async () => network({ isConnected: false }));
    expect(el.textContent).toContain("待核验");
    await act(async () => network({ isConnected: true, type: "WIFI" }));
    expect(probe.call).toHaveBeenCalledTimes(before + 2);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("keeps the overall result when switching to an offline guard and hides cached actions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const data = await status(33).json();
  const verified = 1_700_000_000_000;
  vi.useFakeTimers();
  vi.setSystemTime(verified);
  const slot = { id: 1, ready: true, verified, node: "fixture" };
  probe.call
    .mockReset()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...data,
        guards: [
          {
            id: "claude1",
            name: "Claude 1",
            online: false,
            slots: [{ ...slot, guard: "claude1" }],
          },
          {
            id: "codex",
            name: "Codex",
            online: true,
            slots: [
              {
                ...slot,
                guard: "codex",
                ready: false,
                reason: "出口核验失败：国家不符",
                risk: 7,
                changes: 0,
              },
              { ...slot, guard: "codex", id: 2 },
            ],
          },
        ],
      }),
    })
    .mockResolvedValue({ ok: true, json: async () => [] });
  const tap = (label: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === label);
      expect(button).toBeDefined();
      button?.click();
    });
  try {
    await act(async () => root.render(<AiGuardTool />));
    await tap("部分阻断");
    expect(el.textContent).toContain("部分阻断");
    expect(el.textContent).toContain("守卫离线");
    expect(el.textContent).not.toContain("当前可用");
    await tap("Codex");
    expect(el.textContent).toContain("部分阻断");
    expect(el.textContent).toContain("国家不符");
    expect(el.textContent).toContain("请检查出口和上游节点");
    expect(el.textContent).toContain("风险分 7 · 24 小时换址 0 次");
    expect(el.textContent).toContain("当前可用");
    await act(async () => probe.listen.mock.calls.at(-1)?.[0]({ isConnected: false }));
    expect(el.textContent).not.toContain("当前可用");
    expect(el.textContent).not.toContain("部分阻断");
    expect(el.textContent).toContain("等待恢复连接");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("shows one quota and one login name, and lets a saved two-step entry add its missing password", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div"),
    root = createRoot(el);
  const click = (name: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes(name),
      );
      expect(button).toBeDefined();
      button?.click();
    });
  const data = await status(43, "sa••• · Plus").json();
  probe.call
    .mockReset()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...data,
        accounts: [{ ...data.accounts[0], plan: "Plus" }],
        codes: [{ ...data.codes[0], hasPassword: false }],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ login: "sample", label: "sample · Plus" }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "record" }) })
    .mockResolvedValueOnce(status(43, "sa••• · Plus"));
  try {
    await act(async () => root.render(<AiGuardTool />));
    expect(el.textContent?.match(/57%/g)).toHaveLength(1);
    expect(el.textContent?.match(/Plus/g)).toHaveLength(1);
    expect(el.textContent?.match(/sample/g)).toHaveLength(1);
    expect(el.textContent).not.toContain("未提供");
    await click("密码库");
    expect(el.textContent?.match(/sa•••/g)).toHaveLength(1);
    expect(el.textContent).not.toContain("复制密码");
    expect(el.textContent).toContain("未存密码");
    expect(el.textContent).toContain("复制验证码");
    await click("补填密码");
    expect(el.querySelector("aside")?.textContent).toContain("补填密码");
    expect(JSON.parse(probe.call.mock.lastCall?.[0].body)).toEqual({
      id: "record",
      field: "details",
    });
    const fields = el.querySelectorAll<HTMLInputElement>("aside input");
    expect(fields).toHaveLength(2);
    expect(fields[0]?.value).toBe("sample");
    expect(fields[1]?.getAttribute("autocomplete")).toBe("current-password");
    expect(fields[1]?.dataset.focused).toBe("true");
    const submit = () =>
      act(async () => el.querySelector<HTMLButtonElement>("aside button")?.click());
    await submit();
    expect(el.textContent).toContain("请填写密码");
    await act(async () => {
      fields[1]!.value = "fixture password";
      fields[1]!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(JSON.parse(probe.call.mock.calls[2]![0].body)).toEqual({
      id: "record",
      password: "fixture password",
    });
    expect(el.textContent).toContain("复制密码");
    expect(el.textContent).toContain("复制验证码");
    expect(el.textContent).not.toContain("未存密码");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("uses service brands for saved and unsaved entries while keeping the vault masked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div"),
    root = createRoot(el);
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes(label),
      );
      expect(button).toBeDefined();
      button?.click();
    });
  const data = await status(42, "示例登录").json();
  probe.call.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...data,
      accounts: [
        ...data.accounts,
        { ...data.accounts[0], id: "other", ref: "ref-other", name: "unlinked", provider: "devin" },
      ],
      codes: [
        ...data.codes,
        { ...data.codes[0], id: "other-login", account: "", label: "Antigravity · 备用" },
      ],
    }),
  });
  try {
    await act(async () => root.render(<AiGuardTool />));
    await click("密码库");
    const brands = () => Array.from(el.querySelectorAll("i"), (e) => e.getAttribute("data-brand"));
    expect(brands()).toEqual(["codex", "antigravity", "devin"]);
    expect(el.textContent).toContain("un•••ed");
    expect(el.textContent).not.toContain("unlinked");
    const copies = () =>
      Array.from(el.querySelectorAll("button")).filter((b) => b.textContent === "复制密码");
    expect(copies()).toHaveLength(2);
    await click("示例登录");
    expect(copies()).toHaveLength(1);
    await click("未保存登录信息");
    expect(brands()).toEqual(["codex", "antigravity"]);
    expect(el.textContent).not.toContain("un•••ed");
    await click("未保存登录信息");
    expect(el.textContent).toContain("un•••ed");
    expect(copies()).toHaveLength(1);
    await click("示例登录");
    expect(copies()).toHaveLength(2);
    await click("还原备份");
    expect(el.querySelector("aside")?.textContent).toContain("选择加密备份");
    expect(el.querySelector("aside")?.textContent).not.toContain("选择 CSV 文件");
    expect(probe.call).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("does not send chosen credentials to a cleartext remote or a newly selected computer", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div"),
    root = createRoot(el);
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === label);
      expect(button).toBeDefined();
      button?.click();
    });
  const initial = probe.connection;
  const selected = {
    canceled: false,
    assets: [{ uri: "file:///cache/DocumentPicker/example.csv" }],
  };
  const csv = "URL,Username,Password\nhttps://chatgpt.com,sample,fixture";
  const next = Promise.withResolvers<string>();
  probe.pick.mockReset().mockResolvedValue(selected);
  probe.read.mockReset().mockResolvedValueOnce(csv).mockReturnValueOnce(next.promise);
  probe.call.mockReset().mockResolvedValue(status(33));
  probe.clean.mockClear();
  try {
    const renderGuard = () =>
      act(async () =>
        root.render(
          <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
            <AiGuardTool />
          </NativeWorkspaceTabActivityContext>,
        ),
      );
    probe.connection = { id: "first", httpBaseUrl: "http://192.0.2.1" };
    await renderGuard();
    await click("密码库");
    await click("导入密码");
    await click("选择 CSV 文件");
    await click("确认导入");
    expect(el.textContent).toContain("使用加密连接");
    expect(probe.call).toHaveBeenCalledTimes(1);
    await click("选择 CSV 文件");
    probe.connection = { id: "second", httpBaseUrl: "https://other.example.org" };
    await renderGuard();
    await act(async () => next.resolve(csv));
    expect(el.querySelector("aside")).toBeNull();
    expect(probe.clean).toHaveBeenCalledTimes(2);
    expect(probe.call.mock.calls.map((call) => call[0].pathname)).toEqual([
      "/api/custom/ai-guard/status",
      "/api/custom/ai-guard/status",
    ]);
  } finally {
    await act(async () => root.unmount());
    probe.connection = initial;
    vi.unstubAllGlobals();
  }
});

it("keeps the last guard snapshot during a temporary reconnect drop and searches LoginVault", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const multiStatus = {
    ok: true,
    json: async () => ({
      guards: [],
      gateway: true,
      config: {},
      busy: false,
      history: [],
      codes: [
        {
          id: "rec-alpha",
          label: "Alpha Codex",
          account: "alpha",
          loginHint: "al•••@example.com",
          hasOtp: true,
          hasPassword: true,
        },
        {
          id: "rec-beta",
          label: "Beta Claude",
          account: "beta",
          loginHint: "be•••@example.com",
          hasOtp: false,
          hasPassword: true,
        },
      ],
      notes: {},
      accounts: [
        {
          provider: "codex",
          id: "alpha",
          ref: "alpha",
          name: "alpha",
          state: "运行中",
          week: { used: 25 },
        },
      ],
    }),
  };
  probe.preparedAvailable = true;
  probe.call.mockReset().mockResolvedValueOnce(multiStatus).mockResolvedValueOnce(status(10));
  const renderGuard = () =>
    act(async () =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <AiGuardTool />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
  try {
    await renderGuard();
    expect(el.textContent).toContain("75%");
    expect(el.textContent).toContain("alpha");

    // Simulate temporary disconnect while reconnecting: last snapshot must stay mounted.
    probe.preparedAvailable = false;
    await renderGuard();
    expect(el.textContent).toContain("75%");
    expect(el.textContent).toContain("alpha");

    // Search inside Password vault.
    await act(async () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>("nav button"))
        .find((button) => button.textContent === "密码库")
        ?.click(),
    );
    expect(el.textContent).toContain("Alpha Codex");
    expect(el.textContent).toContain("Beta Claude");
    const searchInput = el.querySelector<HTMLInputElement>('[data-testid="guard-login-search"]')!;
    expect(searchInput).toBeTruthy();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(searchInput, "beta");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(el.textContent).toContain("Beta Claude");
    expect(el.textContent).not.toContain("Alpha Codex");

    // Connection returns: refreshes in place without resetting state.
    probe.preparedAvailable = true;
    await renderGuard();
    expect(probe.call).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    probe.preparedAvailable = true;
    vi.unstubAllGlobals();
  }
});
