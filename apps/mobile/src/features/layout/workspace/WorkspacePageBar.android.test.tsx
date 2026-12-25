import * as NodeVM from "node:vm";
import { MailScreen } from "../../../custom/MailScreen";
import { clearMailButlerCache } from "../../../custom/mailButlerHelpers";
import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { NavigationContext } from "@react-navigation/native";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const probe = vi.hoisted(() => ({
  action: vi.fn(),
  copy: vi.fn(),
  detail: vi.fn(),
  messages: vi.fn(),
  translate: vi.fn(),
  locale: "zh-CN",
  hardware: undefined as (() => boolean) | undefined,
  web: undefined as
    | {
        injectedJavaScript: string;
        onMessage: (event: { nativeEvent: { data: string } }) => void;
        style: { height: number }[];
      }
    | undefined,
}));
vi.mock("gt-react-native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("gt-react-native")>()),
  useLocale: () => probe.locale,
}));
vi.mock("../../../components/ui/Pane", () => ({ usePaneRole: () => null }));
vi.mock("../../../custom/useMailButlerBadge", () => ({ publishMailButlerUnread: vi.fn() }));
vi.mock("../../../custom/mailButlerClient", () => ({
  getMailButlerStatus: async () => ({ installed: true, accounts: [], folders: [], totalUnread: 0 }),
  getMailButlerMessages: probe.messages,
  getMailButlerDetail: probe.detail,
  downloadMailButlerAttachment: vi.fn(),
  translateMailDetail: probe.translate,
  readableTextFromDetail: () => "Original text",
  syncMailButler: vi.fn(),
  applyMailButlerAction: probe.action,
  maskEmailAddress: (email: string) => `${email.slice(0, 2)}•••`,
  formatMailReference: (detail: { subject: string; uid: string }) =>
    `[${detail.subject}] UID ${detail.uid}`,
}));
vi.mock("../../../custom/fileTransferScreenPlatform", () => ({
  openOrShareTransferLocalFileAsync: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: vi.fn() }));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: probe.copy }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: <T,>(props: {
    readonly data?: readonly T[];
    readonly renderItem: (info: { readonly item: T; readonly index: number }) => ReactNode;
    readonly keyExtractor?: (item: T, index: number) => string;
    readonly ListHeaderComponent?: ReactNode;
    readonly ListEmptyComponent?: ReactNode;
    readonly ListFooterComponent?: ReactNode;
  }) => {
    const items = props.data ?? [];
    return (
      <section>
        {props.ListHeaderComponent}
        {items.length === 0
          ? props.ListEmptyComponent
          : items.map((item, index) => (
              <div key={props.keyExtractor ? props.keyExtractor(item, index) : String(index)}>
                {props.renderItem({ item, index })}
              </div>
            ))}
        {props.ListFooterComponent}
      </section>
    );
  },
}));
vi.mock("../../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock("react-native-webview", () => ({
  WebView: (props: typeof probe.web) => {
    probe.web = props;
    return null;
  },
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock("../../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../../components/ui/AppBar", () => ({
  AppBar: (props: AppBarProps) => (
    <header>
      {props.onBack && (
        <button data-testid={props.guardBack ? "back" : "exit"} onClick={props.onBack}>
          {props.title}
        </button>
      )}
      <button
        data-testid="action"
        disabled={props.actions?.[0]?.loading}
        onClick={props.actions?.[0]?.onPress}
      >
        {props.actions?.[0]?.accessibilityLabel}
      </button>
    </header>
  ),
}));
vi.mock("./useWorkspaceScrollInsets", () => ({
  useWorkspaceScrollInsets: () => ({ marginTop: 0, marginBottom: 0 }),
}));

vi.mock("@react-navigation/native", async () => {
  const { createContext } = await import("react");
  return {
    useIsFocused: () => true,
    NavigationContext: createContext<{ canGoBack: () => boolean; goBack: () => void } | undefined>(
      undefined,
    ),
  };
});
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => <svg>{props.children}</svg>,
  Path: () => <path />,
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      probe.hardware = handler;
      return {
        remove: () => {
          probe.hardware = undefined;
        },
      };
    },
  },
  Platform: { OS: "android" },
  ScrollView: ({ children }: { children: ReactNode }) => <section>{children}</section>,

  Pressable: (props: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      disabled={props.disabled}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1, create: (styles: unknown) => styles },
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppTextInput: (props: { onChangeText: (v: string) => void }) => (
    <input onInput={(e) => props.onChangeText(e.currentTarget.value)} />
  ),
  AppText: (props: { children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../../components/ui/AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AndroidAnchoredMenu.android", async () => {
  const { useState } = await import("react");
  return {
    AndroidAnchoredMenu: (props: {
      children: (open: () => void) => ReactNode;
      actions: ReadonlyArray<{ id: string; title: string; attributes?: { disabled?: boolean } }>;
      onPressAction: (event: { nativeEvent: { event: string } }) => void;
    }) => {
      const [open, setOpen] = useState(false);
      return (
        <>
          {props.children(() => setOpen(true))}
          {open ? (
            <div role="menu">
              {props.actions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.attributes?.disabled}
                  onClick={() => {
                    setOpen(false);
                    props.onPressAction({ nativeEvent: { event: item.id } });
                  }}
                >
                  {item.title}
                </button>
              ))}
            </div>
          ) : null}
        </>
      );
    },
  };
});
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" as const }),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: false },
    togglePrimarySidebar: vi.fn(),
  }),
  useWorkspacePaneState: () => ({ sidebarToggleable: false }),
}));
vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));

import { WorkspaceDrawerProvider } from "./WorkspaceDrawerContext";
import { WorkspacePageBar } from "./WorkspacePageBar.android";

let activeContainer: HTMLDivElement | null = null;
let activeRoot: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  activeContainer?.remove();
  activeContainer = null;
});

function renderBar(element: ReactElement) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  activeContainer = document.createElement("div");
  document.body.appendChild(activeContainer);
  activeRoot = createRoot(activeContainer);
  act(() => {
    activeRoot?.render(<WorkspaceDrawerProvider>{element}</WorkspaceDrawerProvider>);
  });
  return activeContainer;
}

describe("WorkspacePageBar (Android)", () => {
  it("renders a visible back button when onBack is explicitly provided", () => {
    const onBack = vi.fn();
    const container = renderBar(<WorkspacePageBar title="File Transfer" onBack={onBack} />);
    const backBtn = container.querySelector('[data-testid="workspace-page-back-button"]');
    expect(backBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).toBeNull();
    act(() => {
      backBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("falls back to navigation.goBack when pushed on a stack without explicit onBack", () => {
    const goBack = vi.fn();
    const container = renderBar(
      <NavigationContext value={{ canGoBack: () => true, goBack } as never}>
        <WorkspacePageBar title="Discussion" />
      </NavigationContext>,
    );
    const backBtn = container.querySelector('[data-testid="workspace-page-back-button"]');
    expect(backBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).toBeNull();
    act(() => {
      backBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("keeps the drawer button on root screens that cannot go back", () => {
    const container = renderBar(
      <NavigationContext value={{ canGoBack: () => false, goBack: vi.fn() } as never}>
        <WorkspacePageBar title="Overview" />
      </NavigationContext>,
    );
    expect(container.querySelector('[data-testid="workspace-page-back-button"]')).toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).not.toBeNull();
  });

  it("runs toolbar actions and opens only the selected, enabled menu", () => {
    const refresh = vi.fn();
    const chooseFile = vi.fn();
    const deleteFile = vi.fn();
    const container = renderBar(
      <WorkspacePageBar
        title="File Transfer"
        actions={[{ accessibilityLabel: "Refresh", icon: "arrow.clockwise", onPress: refresh }]}
        menus={[
          {
            title: "Upload",
            icon: "square.and.arrow.up",
            items: [
              { id: "files", title: "Choose files", onPress: chooseFile },
              {
                id: "delete",
                title: "Delete",
                disabled: true,
                destructive: true,
                onPress: deleteFile,
              },
            ],
          },
          { title: "Offline upload", icon: "square.and.arrow.up", disabled: true, items: [] },
        ]}
      />,
    );

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Refresh"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Offline upload"]')!.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Upload"]')!.click());
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent)).toEqual(["Choose files", "Delete"]);
    act(() => items[1]!.click());
    expect(deleteFile).not.toHaveBeenCalled();
    act(() => items[0]!.click());
    expect(chooseFile).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("Mail workspace navigation and body", () => {
  const baseDetail = {
    accountId: "account-1",
    accountEmail: "dianu@example.com",
    accountLabel: "学校",
    uid: "42",
    folder: "inbox",
    folderLabel: "收件箱",
    fromName: "",
    fromEmail: "sender@example.com",
    subject: "Claude verification",
    date: "2026-12-21T02:00:00.000Z",
    isRead: false,
    isFlagged: false,
    attachments: [],
    to: ["dianu@example.com"],
    cc: [],
    textBody: "Please verify at claude.ai",
    htmlBody: null,
  };

  const page = { items: [{ ...baseDetail, snippet: "first" }], total: 3, hasMore: true };
  async function renderMail() {
    clearMailButlerCache();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    probe.messages.mockReset().mockResolvedValue(page);
    probe.detail.mockReset().mockResolvedValue(baseDetail);
    probe.translate.mockReset();
    probe.action.mockReset();
    probe.locale = "zh-CN";
    const exit = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    const connection = { httpBaseUrl: "http://mail.test" };
    const render = () =>
      root.render(
        <MailScreen
          selectedEnvironmentId={null}
          environments={[]}
          onSelectEnvironment={vi.fn()}
          onBack={exit}
          appearance="light"
          connection={connection}
        />,
      );
    await act(async () => render());
    const button = (id: string) =>
      container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
    const textButton = (text: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === text)!;
    return {
      container,
      button,
      textButton,
      exit,
      render,
      [Symbol.dispose]() {
        act(() => root.unmount());
        vi.unstubAllGlobals();
      },
    };
  }

  it("只加载一次，搜索去空格防抖，旧分类不能覆盖当前结果或报错", async () => {
    vi.useFakeTimers();
    try {
      using ui = await renderMail();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(probe.messages).toHaveBeenCalledTimes(1);
      const search = ui.container.querySelector("input")!;
      act(() => {
        search.value = "  abc ";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(probe.messages.mock.calls[1]?.[1].query).toBe("abc");
      const old = Promise.withResolvers<typeof page>();
      const stale = Promise.withResolvers<typeof page>();
      probe.messages
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce({ ...page, items: [] });
      act(() => ui.button("mail-folder-todo").click());
      act(() => ui.button("mail-folder-security").click());
      await act(async () => ui.button("mail-folder-bills").click());
      await act(async () => {
        old.resolve(page);
        stale.reject(new Error("stale"));
      });
      expect(ui.container.textContent).toContain("没有找到邮件");
      expect(ui.container.textContent).not.toContain("stale");
      probe.messages.mockRejectedValueOnce(new Error("failed"));
      await act(async () => ui.button("mail-folder-inbox").click());
      expect(ui.container.textContent).toContain("failed");
      await act(async () => ui.button("mail-folder-todo").click());
      expect(ui.container.textContent).not.toContain("failed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("分页连点只发一次，跨页和页内都去重，偏移按服务端行数推进", async () => {
    using ui = await renderMail();
    const more = Promise.withResolvers<typeof page>();
    probe.messages.mockReturnValueOnce(more.promise);
    const button = ui.button("mail-load-more");
    act(() => {
      button.click();
      button.click();
    });
    expect(button.disabled).toBe(true);
    expect(probe.messages).toHaveBeenCalledTimes(2);
    const item = { ...page.items[0]!, uid: "43" };
    await act(async () => more.resolve({ ...page, items: [page.items[0]!, item, item] }));
    expect(ui.container.querySelectorAll('[data-testid="mail-row"]')).toHaveLength(2);
    await act(async () => button.click());
    expect(probe.messages.mock.calls[2]?.[1].offset).toBe(4);
  });

  it("加载中按安卓返回键，迟到详情不会重开，详情左上角先回列表再退出", async () => {
    using ui = await renderMail();
    const pending = Promise.withResolvers<typeof baseDetail>();
    probe.detail.mockReturnValueOnce(pending.promise);
    act(() => ui.button("mail-row").click());
    expect(ui.button("back").textContent).toBe("返回列表");
    act(() => {
      expect(probe.hardware?.()).toBe(true);
    });
    await act(async () => pending.resolve(baseDetail));
    expect(probe.hardware).toBeUndefined();
    await act(async () => ui.button("mail-row").click());
    expect(probe.action).not.toHaveBeenCalled();
    act(() => ui.textButton("归档到标签").click());
    const panel = ui.textButton("取消").parentElement!;
    expect([...panel.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "待办",
      "账单订单",
      "安全",
      "构建通知",
      "推广简报",
      "取消",
    ]);
    act(() => ui.button("back").click());
    expect(ui.exit).not.toHaveBeenCalled();
    act(() => ui.button("exit").click());
    expect(ui.exit).toHaveBeenCalledOnce();
  });

  it("正文测高仅观察正文，忽略抖动和越界值，允许变矮", async () => {
    using ui = await renderMail();
    probe.detail.mockResolvedValueOnce({ ...baseDetail, htmlBody: "<p>test</p>" });
    await act(async () => ui.button("mail-row").click());
    let height = 456;
    const root = {
      get scrollHeight() {
        return height;
      },
      getBoundingClientRect: () => ({ height }),
    };
    const observe = vi.fn();
    let resize!: () => void;
    const report = (data: string) => probe.web!.onMessage({ nativeEvent: { data } });
    act(() => {
      NodeVM.runInNewContext(probe.web!.injectedJavaScript, {
        document: { getElementById: (id: string) => (id === "mail-root" ? root : null) },
        window: { ReactNativeWebView: { postMessage: report } },
        ResizeObserver: class {
          observe = observe;
          constructor(cb: () => void) {
            resize = cb;
          }
        },
      });
    });
    expect(observe).toHaveBeenCalledWith(root);
    for (const [value, expected] of [
      [456, 456],
      [458, 456],
      [99999, 456],
      [70, 70],
    ] as const) {
      height = value;
      act(() => resize());
      expect(probe.web!.style.at(-1)?.height).toBe(expected);
    }
  });

  it("翻译可取消和重试，切语言和返回会中止，旧结果不能替换正文", async () => {
    using ui = await renderMail();
    await act(async () => ui.button("mail-row").click());
    const pending = Promise.withResolvers<unknown>();
    probe.translate.mockReturnValue(pending.promise);
    act(() => ui.button("action").click());
    expect(ui.button("action").disabled).toBe(true);
    expect(probe.translate.mock.calls[0]?.[2]).toBe("zh-CN");
    act(() => ui.textButton("取消").click());
    expect(probe.translate.mock.calls[0]?.[3].aborted).toBe(true);
    probe.translate.mockRejectedValueOnce(new Error("translation failed"));
    await act(async () => ui.button("action").click());
    expect(ui.container.textContent).toContain("translation failed");
    act(() => ui.textButton("重试").click());
    expect(ui.container.textContent).not.toContain("translation failed");
    probe.locale = "en";
    await act(async () => ui.render());
    expect(probe.translate.mock.calls[2]?.[3].aborted).toBe(true);
    act(() => ui.button("action").click());
    expect(probe.translate.mock.calls[3]?.[2]).toBe("en");
    act(() => ui.button("back").click());
    expect(probe.translate.mock.calls[3]?.[3].aborted).toBe(true);
    await act(async () => pending.resolve({ fullTranslated: "old translation" }));
    expect(ui.container.textContent).not.toContain("old translation");
  });
});
