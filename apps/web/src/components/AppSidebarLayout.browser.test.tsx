import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render, stubGlobal } from "../../test/render";

import "../index.css";

vi.mock(import("../env"), () => ({ isElectron: true }));

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
    { key: "t", command: "usage.tokens", when: "usagePageOpen" },
    { key: "l", command: "usage.limits", when: "usagePageOpen" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("./LegacySidebar"), () => ({ default: (() => null) as never }));

import { UsagePage } from "./usage/UsagePage";
import { AppSidebarLayout } from "./AppSidebarLayout";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { WorkspaceTitlebarControls } from "./chat/PanelLayoutControls";
import { SidebarInset } from "./ui/sidebar";
import { useRightPanelStore } from "../rightPanelStore";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus and opens the floating drawer outside", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    window.localStorage.removeItem("chat_thread_sidebar_pinned");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(wrapper.getAttribute("data-sidebar-presentation")).toBe("floating");

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

describe("native fullscreen layout", () => {
  it.each([
    {
      platform: "MacIntel",
      fullscreenTop: 32,
      windowedControlsLeft: "90px",
      fullscreenControlsLeft: "calc(0px + 0.75rem)",
    },
    {
      platform: "Win32",
      fullscreenTop: 0,
      windowedControlsLeft: "calc(0px + 0.75rem)",
      fullscreenControlsLeft: "calc(0px + 0.75rem)",
    },
  ])(
    "keeps the top controls clear on $platform",
    async ({ platform, fullscreenTop, windowedControlsLeft, fullscreenControlsLeft }) => {
      await page.viewport(1280, 800);
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      let notifyFullscreen: ((fullscreen: boolean) => void) | undefined;
      using _bridge = stubGlobal("desktopBridge", {
        getWindowFullscreenState: () => false,
        onMenuAction: () => () => {},
        onTrackpadScrollBegin: () => () => {},
        onTrackpadScrollEnd: () => () => {},
        onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => {
          notifyFullscreen = listener;
          return () => {
            notifyFullscreen = undefined;
          };
        },
      });
      window.localStorage.removeItem("chat_thread_sidebar_open");
      window.localStorage.removeItem("chat_thread_sidebar_pinned");
      await using screen = await render(
        <AppSidebarLayout>
          <SidebarInset className="h-dvh">
            <header>Workspace</header>
            <WorkspaceTitlebarControls
              showMaximizeControl={false}
              rightPanelOpen={false}
              animationsActive={false}
              maximized={false}
              onToggleMaximized={() => {}}
            >
              <button type="button">Right panel</button>
            </WorkspaceTitlebarControls>
          </SidebarInset>
        </AppSidebarLayout>,
      );
      const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
      const container = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
      const floatingNavHost = wrapper.querySelector<HTMLElement>("[data-shell-floating-nav-host]")!;
      const assertLayout = (top: number) => {
        expect(container.getBoundingClientRect().top).toBe(top);
        expect(container.getBoundingClientRect().bottom).toBe(800);
        expect(floatingNavHost.getBoundingClientRect().top).toBe(top);
        expect(wrapper.querySelector(".shell-status-bar")).toBeNull();
        expect(
          wrapper.querySelector("[data-workspace-titlebar-controls]")!.getBoundingClientRect().top,
        ).toBe(top);
      };
      assertLayout(0);
      expect(getComputedStyle(wrapper).getPropertyValue("--workspace-controls-left")).toBe(
        windowedControlsLeft,
      );
      expect(notifyFullscreen !== undefined).toBe(true);
      await act(() => notifyFullscreen?.(true));
      assertLayout(fullscreenTop);
      expect(getComputedStyle(wrapper).getPropertyValue("--workspace-controls-left")).toBe(
        fullscreenControlsLeft,
      );
      await act(() => notifyFullscreen?.(false));
      assertLayout(0);
      expect(getComputedStyle(wrapper).getPropertyValue("--workspace-controls-left")).toBe(
        windowedControlsLeft,
      );
    },
  );

  it("applies rounded window frame corners when unmaximized on Windows and stays flat on macOS", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    let notifyMaximized: ((maximized: boolean) => void) | undefined;
    let notifyFullscreen: ((fullscreen: boolean) => void) | undefined;
    using _bridge = stubGlobal("desktopBridge", {
      getWindowFullscreenState: () => false,
      getWindowMaximizedState: () => false,
      onMenuAction: () => () => {},
      onTrackpadScrollBegin: () => () => {},
      onTrackpadScrollEnd: () => () => {},
      onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => {
        notifyFullscreen = listener;
        return () => {
          notifyFullscreen = undefined;
        };
      },
      onWindowMaximizedStateChange: (listener: (maximized: boolean) => void) => {
        notifyMaximized = listener;
        return () => {
          notifyMaximized = undefined;
        };
      },
    });
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh" />
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const main = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!;

    expect(wrapper.getAttribute("data-window-frame")).toBe("rounded");
    expect(getComputedStyle(wrapper).borderRadius).toBe("10px");
    expect(getComputedStyle(main).borderRadius).toBe("0px");

    await act(() => notifyMaximized?.(true));
    expect(wrapper.getAttribute("data-window-frame")).toBe("flat");
    expect(getComputedStyle(wrapper).borderRadius).toBe("0px");

    await act(() => notifyMaximized?.(false));
    expect(wrapper.getAttribute("data-window-frame")).toBe("rounded");
    expect(getComputedStyle(wrapper).borderRadius).toBe("10px");

    await act(() => notifyFullscreen?.(true));
    expect(wrapper.getAttribute("data-window-frame")).toBe("flat");
    expect(getComputedStyle(wrapper).borderRadius).toBe("0px");
  });

  it("keeps the web shell flat on macOS so native window corners are not double-bordered", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    using _bridge = stubGlobal("desktopBridge", {
      getWindowFullscreenState: () => false,
      getWindowMaximizedState: () => false,
      onMenuAction: () => () => {},
      onTrackpadScrollBegin: () => () => {},
      onTrackpadScrollEnd: () => () => {},
      onWindowFullscreenStateChange: () => () => {},
      onWindowMaximizedStateChange: () => () => {},
    });
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh" />
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;

    expect(wrapper.getAttribute("data-window-frame")).toBe("flat");
    expect(getComputedStyle(wrapper).borderRadius).toBe("0px");
  });
});

describe("shared desktop shell", () => {
  it("keeps the usage title and refresh action in the top bar without a back button", async () => {
    await using screen = await render(<UsagePage />, { router: "/usage" });
    const title = screen.getByRole("heading", { name: "Quota" });
    await expect.element(title).toBeVisible();
    const bar = title.element().closest("[data-page-top-bar]")!;
    expect(bar).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back", exact: true }).query()).toBeNull();
    const refresh = screen.getByRole("button", { name: "Refresh limits" });
    await expect.element(refresh).toBeVisible();
    expect(bar.querySelector("[data-page-top-bar-actions]")?.contains(refresh.element())).toBe(
      true,
    );
  });

  it("defaults to zero persistent sidebar with top floating glass nav, floating drawer auto-close, and explicit pin/unpin", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    window.localStorage.removeItem("chat_thread_sidebar_pinned");
    await page.viewport(1280, 812);
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset />
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    expect(wrapper.querySelector("[data-primary-activity-rail]")).toBeNull();
    expect(wrapper.querySelector(".shell-status-bar")).toBeNull();
    const sidebar = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const gap = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-gap"]')!;
    const floatingNav = wrapper.querySelector<HTMLElement>('[data-shell-floating-nav="true"]')!;
    const router = screen.router!;

    await act(() => router.navigate({ to: "/" }));
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(wrapper.getAttribute("data-sidebar-pinned")).toBe("false");
    expect(wrapper.getAttribute("data-sidebar-presentation")).toBe("floating");
    expect(gap.getBoundingClientRect().width).toBe(0);

    // Floating top nav pill exposes the 5 primary modules + More popover + Command palette trigger.
    const floatingItems = Array.from(
      floatingNav.querySelectorAll<HTMLElement>("[data-floating-nav-item]"),
      (el) => el.getAttribute("data-floating-nav-item"),
    );
    expect(floatingItems).toEqual([
      "chat",
      "overview",
      "mail",
      "transfer",
      "usage",
      "more",
      "command",
    ]);

    // Open floating drawer from top-left trigger: it overlays without claiming layout gap.
    await userEvent.click(
      wrapper.querySelector<HTMLButtonElement>("[data-sidebar-control] button")!,
    );
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    expect(gap.getBoundingClientRect().width).toBe(0);
    expect(sidebar.getAttribute("data-floating-drawer")).toBe("true");

    // Navigating while unpinned automatically closes the floating drawer.
    await act(() => router.navigate({ to: "/overview" as never }));
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    // Pinning the sidebar turns it into a docked persistent rail that stays open across routes.
    await userEvent.click(
      wrapper.querySelector<HTMLButtonElement>("[data-sidebar-control] button")!,
    );
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    await userEvent.click(
      sidebar.querySelector<HTMLButtonElement>('[data-slot="sidebar-pin-toggle"]')!,
    );
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-pinned")).toBe("true"));
    expect(wrapper.getAttribute("data-sidebar-presentation")).toBe("docked");
    expect(sidebar.getBoundingClientRect().left).toBe(0);
    expect(sidebar.getBoundingClientRect().width).toBe(300);

    for (const path of [
      "/overview",
      "/transfer",
      "/mail",
      "/metrics",
      "/usage",
      "/bots",
      "/settings",
    ]) {
      await act(() => router.navigate({ to: path as never }));
      expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    }

    // Unpinning returns to floating mode and releases persistent gap width.
    await userEvent.click(
      sidebar.querySelector<HTMLButtonElement>('[data-slot="sidebar-pin-toggle"]')!,
    );
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-pinned")).toBe("false"));
    expect(gap.getBoundingClientRect().width).toBe(0);

    await userEvent.click(
      sidebar.querySelector<HTMLButtonElement>('[data-slot="sidebar-header-collapse"]')!,
    );
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    // Mobile viewport keeps full sheet navigation available.
    await page.viewport(905, 812);
    await vi.waitFor(() =>
      expect(wrapper.querySelector('[data-slot="sidebar-container"]')).toBeNull(),
    );
    await userEvent.click(
      wrapper.querySelector<HTMLButtonElement>("[data-sidebar-control] button")!,
    );
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect
      .element(page.getByRole("link", { name: /File transfer|File exchange|互传|文件互传/i }))
      .toBeVisible();
  });

  it("auto-collapses a pinned sidebar once when the right panel opens on narrow desktop viewports in chat", async () => {
    window.localStorage.setItem("chat_thread_sidebar_pinned", "true");
    window.localStorage.setItem("chat_thread_sidebar_open", "true");
    using _cleanupStorage = {
      [Symbol.dispose]: () => {
        window.localStorage.removeItem("chat_thread_sidebar_pinned");
        window.localStorage.removeItem("chat_thread_sidebar_open");
      },
    };
    const envId = EnvironmentId.make("env-narrow");
    const threadId = ThreadId.make("thread-narrow");
    const threadRef = scopeThreadRef(envId, threadId);
    useRightPanelStore.getState().close(threadRef);
    await page.viewport(1024, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");

    const rootRoute = createRootRoute({
      component: () => (
        <AppSidebarLayout>
          <Outlet />
        </AppSidebarLayout>
      ),
    });
    const threadRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/$environmentId/$threadId",
      component: () => (
        <SidebarInset className="h-dvh">
          <header>Workspace</header>
        </SidebarInset>
      ),
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([threadRoute]),
      history: createMemoryHistory({ initialEntries: [`/${envId}/${threadId}`] }),
      disableGlobalCatchBoundary: true,
    });

    await using screen = await render(<RouterProvider router={router} />, { router: false });
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await act(() => {
      useRightPanelStore.getState().open(threadRef, "files");
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    const expandButton = wrapper.querySelector<HTMLButtonElement>("[data-sidebar-control] button")!;
    await userEvent.click(expandButton);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));

    await act(() => {
      useRightPanelStore.getState().close(threadRef);
    });
  });

  it("never unmounts children when switching across utility pages and modals, releases full width by default, and keeps single-layer drag headers", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    window.localStorage.removeItem("chat_thread_sidebar_pinned");
    const previousThemeId = document.documentElement.getAttribute("data-theme-id");
    document.documentElement.setAttribute("data-theme-id", "stardust");
    using _restoreTheme = {
      [Symbol.dispose]: () => {
        if (previousThemeId === null) {
          document.documentElement.removeAttribute("data-theme-id");
        } else {
          document.documentElement.setAttribute("data-theme-id", previousThemeId);
        }
      },
    };

    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");

    let mountCount = 0;
    let unmountCount = 0;
    function SubtreeProbe() {
      const pathname = useLocation({ select: (location) => location.pathname });
      useEffect(() => {
        mountCount += 1;
        return () => {
          unmountCount += 1;
        };
      }, []);
      if (pathname === "/usage") return <UsagePage />;
      return (
        <SidebarInset className="h-dvh">
          <WorkspacePageHeader electron data-testid="utility-header">
            <span>{pathname}</span>
          </WorkspacePageHeader>
        </SidebarInset>
      );
    }

    await using screen = await render(
      <AppSidebarLayout>
        <SubtreeProbe />
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const router = screen.router!;
    const main = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!;
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect(getComputedStyle(main).borderRadius).toBe("0px");

    await act(async () => {
      await router.navigate({ to: "/bots" as never });
    });
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect(getComputedStyle(main).borderRadius).toBe("0px");

    const pageHeader = screen.getByTestId("utility-header").element();
    expect(pageHeader.getAttribute("data-utility-page-header")).toBeNull();
    expect(pageHeader.className).toContain("drag-region");

    await page.viewport(906, 812);
    await act(async () => {
      await router.navigate({ to: "/usage" as never });
    });
    await expect.element(page.getByRole("heading", { name: "Quota" })).toBeVisible();
    await expect.element(page.getByRole("dialog", { name: "Usage" })).not.toBeInTheDocument();
    const usagePage = wrapper.querySelector<HTMLElement>("[data-usage-page]")!;
    expect(usagePage.textContent).toContain("Quota");
    await expect.element(page.getByRole("button", { name: "Refresh limits" })).toBeVisible();
    await userEvent.keyboard("t");
    await expect.element(page.getByRole("button", { name: "Refresh usage" })).toBeVisible();
    await userEvent.keyboard("l");
    await expect.element(page.getByRole("button", { name: "Refresh limits" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/usage");
    expect(usagePage.getBoundingClientRect().width).toBe(906);
    expect(usagePage.getBoundingClientRect().height).toBeGreaterThanOrEqual(810);
    await act(async () => {
      await router.navigate({ to: "/metrics" as never });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/metrics"));
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    await act(async () => {
      await router.navigate({ to: "/" });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    const returnedMain = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!;
    expect(getComputedStyle(returnedMain).borderRadius).toBe("0px");
  });
});

describe("narrow window caption clearance", () => {
  it.each(["light", "dark"] as const)(
    "keeps mobile sidebar drawer header buttons clear of Windows caption buttons (%s)",
    async (theme) => {
      window.localStorage.removeItem("chat_thread_sidebar_open");
      const root = document.documentElement;
      const previousThemeId = root.getAttribute("data-theme-id");
      const hadWco = root.classList.contains("wco");
      const hadDark = root.classList.contains("dark");
      const previousCaptionRight = root.style.getPropertyValue("--wco-caption-right");
      root.setAttribute("data-theme-id", "stardust");
      root.classList.add("wco");
      root.classList.toggle("dark", theme === "dark");
      root.style.setProperty("--wco-caption-right", "138px");
      using _restoreRoot = {
        [Symbol.dispose]: () => {
          if (previousThemeId === null) root.removeAttribute("data-theme-id");
          else root.setAttribute("data-theme-id", previousThemeId);
          root.classList.toggle("wco", hadWco);
          root.classList.toggle("dark", hadDark);
          if (previousCaptionRight) {
            root.style.setProperty("--wco-caption-right", previousCaptionRight);
          } else {
            root.style.removeProperty("--wco-caption-right");
          }
        },
      };

      await page.viewport(640, 840);
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
      await using screen = await render(
        <AppSidebarLayout>
          <SidebarInset className="h-dvh" />
        </AppSidebarLayout>,
      );

      const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
      await vi.waitFor(() =>
        expect(wrapper.querySelector('[data-slot="sidebar-container"]')).toBeNull(),
      );
      await userEvent.click(
        wrapper.querySelector<HTMLButtonElement>("[data-sidebar-control] button")!,
      );

      const mobileSidebar = document.querySelector<HTMLElement>(
        '[data-sidebar="sidebar"][data-mobile="true"]',
      )!;
      const brand = mobileSidebar.querySelector<HTMLElement>(".shell-brand")!;
      await expect
        .element(brand.querySelector<HTMLButtonElement>('[data-slot="sidebar-header-collapse"]')!)
        .toBeVisible();
      for (const animation of document.getAnimations()) animation.finish();

      const headerButtons = Array.from(brand.querySelectorAll<HTMLButtonElement>("button"));
      expect(headerButtons.length).toBeGreaterThanOrEqual(4);
      for (const button of headerButtons) {
        expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth - 138);
      }

      // Desktop wide sidebar sits on the left and keeps its normal right padding.
      await page.viewport(1280, 800);
      await vi.waitFor(() =>
        expect(
          wrapper.querySelector('[data-slot="sidebar-container"] .shell-brand'),
        ).not.toBeNull(),
      );
      const desktopBrand = wrapper.querySelector<HTMLElement>(
        '[data-slot="sidebar-container"] .shell-brand',
      )!;
      expect(getComputedStyle(desktopBrand).paddingRight).toBe("12px");
    },
  );
});
