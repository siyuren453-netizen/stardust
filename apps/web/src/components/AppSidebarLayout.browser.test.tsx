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
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("./Sidebar"), () => ({ default: (() => null) as never }));

vi.mock(import("./LegacySidebar"), () => ({ default: (() => null) as never }));

import { UsagePage } from "./usage/UsagePage";
import { AppSidebarLayout } from "./AppSidebarLayout";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { WorkspaceTitlebarControls } from "./chat/PanelLayoutControls";
import { SidebarInset } from "./ui/sidebar";
import { useRightPanelStore } from "../rightPanelStore";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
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

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

describe("native fullscreen layout", () => {
  it.each([
    { platform: "MacIntel", fullscreenTop: 32, controlsLeft: "90px" },
    { platform: "Win32", fullscreenTop: 0, controlsLeft: "calc(0px + 0.75rem)" },
  ])(
    "keeps the top controls clear on $platform",
    async ({ platform, fullscreenTop, controlsLeft }) => {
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
      const rail = wrapper.querySelector("[data-primary-activity-rail]")!;
      const topElements = [
        screen.getByText("Workspace").element(),
        wrapper.querySelector('[data-slot="sidebar-container"]')!,
        wrapper.querySelector("[data-sidebar-control]")!,
        wrapper.querySelector("[data-workspace-titlebar-controls]")!,
        rail,
      ];
      const positions = () => topElements.map((element) => element.getBoundingClientRect().top);
      const sheetInset =
        document.documentElement.getAttribute("data-theme-id") === "stardust" ? 6 : 0;
      const assertLayout = (top: number) => {
        expect(positions()).toEqual([top + sheetInset, top, top, top, top]);
        expect(wrapper.querySelector("main")!.getBoundingClientRect().bottom).toBe(
          800 - sheetInset,
        );
        expect(topElements[1]!.getBoundingClientRect().bottom).toBe(800);
        expect(rail.getBoundingClientRect().bottom).toBe(800);
      };

      assertLayout(0);
      if (platform === "MacIntel") {
        expect(rail.querySelector("[data-activity-rail-macos-spacer]")).not.toBeNull();
        expect(rail.querySelector("[data-activity-rail-brand]")).toBeNull();
      } else {
        expect(rail.querySelector("[data-activity-rail-brand]")).not.toBeNull();
      }
      expect(notifyFullscreen !== undefined).toBe(platform === "MacIntel");
      await act(() => notifyFullscreen?.(true));
      assertLayout(fullscreenTop);
      if (platform === "MacIntel") {
        expect(rail.querySelector("[data-activity-rail-brand]")).not.toBeNull();
      }
      expect(getComputedStyle(wrapper).getPropertyValue("--workspace-controls-left")).toBe(
        controlsLeft,
      );
      await act(() => notifyFullscreen?.(false));
      assertLayout(0);
    },
  );
});

describe("permanent primary activity rail & utility sidebar hiding", () => {
  it("renders the 48px primary activity rail flush left, offsets the project sidebar by 48px, and toggles cleanly on desktop", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <WorkspacePageHeader electron data-testid="chat-header">
            <span>Workspace</span>
          </WorkspacePageHeader>
          <button type="button">Focus target</button>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const rail = screen.container.querySelector<HTMLElement>("[data-primary-activity-rail]")!;
    const sidebarContainer = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-container"]',
    )!;
    const fixedTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-sidebar-control] [data-sidebar="trigger"]',
    )!;

    expect(wrapper.getAttribute("data-has-activity-rail")).toBe("true");
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(rail).not.toBeNull();
    expect(rail.getBoundingClientRect().left).toBe(0);
    expect(rail.getBoundingClientRect().width).toBe(48);
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(sidebarContainer.getBoundingClientRect().left).toBe(48);
    // Desktop hides the floating SidebarControl button because the 48px rail hosts sidebar controls.
    expect(fixedTrigger.getBoundingClientRect().width).toBe(0);
    expect(rail.querySelector('[data-activity-rail-item="expand-sidebar"]')).toBeNull();

    // Collapse via Mod+B: sidebar slides completely offscreen without overlapping the 48px rail,
    // and the rail's expand button appears.
    await userEvent.click(screen.getByRole("button", { name: "Focus target" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    expect(sidebarContainer.getBoundingClientRect().right).toBe(0);
    expect(getComputedStyle(sidebarContainer).visibility).toBe("hidden");
    expect(fixedTrigger.getBoundingClientRect().width).toBe(0);

    const expandButton = rail.querySelector<HTMLButtonElement>(
      '[data-activity-rail-item="expand-sidebar"]',
    )!;
    expect(expandButton).not.toBeNull();
    expect(expandButton.getBoundingClientRect().width).toBeGreaterThan(0);

    await userEvent.click(expandButton);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    expect(sidebarContainer.getBoundingClientRect().left).toBe(48);

    // Clicking the active Chat icon on the rail toggles the project sidebar cleanly.
    const chatButton = rail.querySelector<HTMLButtonElement>('[data-activity-rail-item="chat"]')!;
    await userEvent.click(chatButton);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    await userEvent.click(chatButton);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
  });

  it("hides the project sidebar instantly on utility pages, remembers modal origin, preserves chat sidebar state, and keeps mobile drawer accessible", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <WorkspacePageHeader electron data-testid="page-header">
            <span>Workspace</span>
          </WorkspacePageHeader>
          <button type="button">Focus target</button>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const rail = screen.container.querySelector<HTMLElement>("[data-primary-activity-rail]")!;
    const sidebarGap = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-gap"]')!;
    const sidebarContainer = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-container"]',
    )!;
    const pageHeader = screen.getByTestId("page-header").element() as HTMLElement;
    const router = screen.router!;

    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    const expandedDesktopHeaderPaddingLeft = getComputedStyle(pageHeader).paddingLeft;

    // Modal pages opened from chat keep the project sidebar visible behind the modal.
    for (const modalPath of ["/settings"]) {
      await act(async () => {
        await router.navigate({ to: modalPath as never });
      });
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(modalPath));
      expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
      expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    }

    // All non-chat utility pages hide the 250px project sidebar without mutating chat preference.
    for (const utilityPath of [
      "/overview",
      "/bots",
      "/transfer",
      "/metrics",
      "/pull-requests",
      "/issues",
      "/usage",
    ]) {
      await act(async () => {
        await router.navigate({ to: utilityPath as never });
      });
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(utilityPath));
      expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
      expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
      expect(sidebarGap.getBoundingClientRect().width).toBe(0);
      expect(getComputedStyle(sidebarGap).transitionProperty).toBe("none");
      expect(getComputedStyle(sidebarContainer).visibility).toBe("hidden");
      expect(rail.querySelector('[data-activity-rail-item="expand-sidebar"]')).toBeNull();
      // Desktop utility headers sit beside the 48px rail with no extra floating-trigger inset.
      expect(getComputedStyle(pageHeader).paddingLeft).toBe(expandedDesktopHeaderPaddingLeft);
    }

    // Mod+B on a desktop utility page does not alter the persisted chat sidebar open state.
    await userEvent.click(screen.getByRole("button", { name: "Focus target" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");

    // Modal pages opened from a utility page keep the project sidebar hidden.
    for (const modalPath of ["/settings"]) {
      await act(async () => {
        await router.navigate({ to: modalPath as never });
      });
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(modalPath));
      expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
      expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    }

    // Returning to chat via the rail restores the expanded chat sidebar immediately.
    await userEvent.click(
      rail.querySelector<HTMLButtonElement>('[data-activity-rail-item="chat"]')!,
    );
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    // Manual collapse in chat stays collapsed after visiting a utility page and returning.
    await userEvent.click(screen.getByRole("button", { name: "Focus target" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    await act(async () => {
      await router.navigate({ to: "/overview" as never });
    });
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
    await act(async () => {
      await router.navigate({ to: "/" });
    });
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");

    // On mobile (< 768px) utility pages, the rail hides and SidebarControl opens the mobile drawer.
    await act(async () => {
      await router.navigate({ to: "/overview" as never });
    });
    await page.viewport(390, 844);
    await vi.waitFor(() => expect(getComputedStyle(rail).display).toBe("none"));
    const mobileTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-sidebar-control] [data-sidebar="trigger"]',
    )!;
    expect(mobileTrigger.getBoundingClientRect().width).toBeGreaterThan(0);
    // Mobile still reserves left header inset for the floating SidebarControl trigger.
    expect(Number.parseFloat(getComputedStyle(pageHeader).paddingLeft)).toBeGreaterThanOrEqual(48);
    await userEvent.click(mobileTrigger);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
  });

  it("auto-collapses the sidebar once when the right panel opens on narrow desktop viewports in chat", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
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
    const rail = screen.container.querySelector<HTMLElement>("[data-primary-activity-rail]")!;
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await act(() => {
      useRightPanelStore.getState().open(threadRef, "files");
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    // User can still manually reopen the sidebar via the rail expand button while the right panel stays open.
    const expandButton = rail.querySelector<HTMLButtonElement>(
      '[data-activity-rail-item="expand-sidebar"]',
    )!;
    await userEvent.click(expandButton);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));

    await act(() => {
      useRightPanelStore.getState().close(threadRef);
    });
  });

  it("never unmounts children when switching across utility pages and modals, preserves stardust rounded sheet, and keeps single-layer drag headers", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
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
    expect(getComputedStyle(main).borderRadius).toBe("12px");

    // Enter /bots: children must NOT unmount/remount, project sidebar hides, stardust sheet stays rounded, and header keeps drag-region.
    await act(async () => {
      await router.navigate({ to: "/bots" as never });
    });
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect(getComputedStyle(main).borderRadius).toBe("12px");

    const pageHeader = screen.getByTestId("utility-header").element();
    expect(pageHeader.getAttribute("data-utility-page-header")).toBeNull();
    expect(pageHeader.className).toContain("drag-region");

    // Usage occupies the utility workspace at the half-screen desktop size.
    await page.viewport(906, 812);
    await act(async () => {
      await router.navigate({ to: "/usage" as never });
    });
    await expect.element(page.getByRole("heading", { name: "Usage" })).toBeVisible();
    await expect.element(page.getByRole("dialog", { name: "Usage" })).not.toBeInTheDocument();
    const usagePage = wrapper.querySelector<HTMLElement>("[data-usage-page]")!;
    expect(usagePage.getBoundingClientRect().width).toBeGreaterThanOrEqual(812);
    expect(usagePage.getBoundingClientRect().height).toBeGreaterThanOrEqual(780);
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
    await act(async () => {
      await router.navigate({ to: "/metrics" as never });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/metrics"));
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBe("true");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    await act(async () => {
      await router.navigate({ to: "/" });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(wrapper.getAttribute("data-utility-sidebar-hidden")).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    const returnedMain = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!;
    expect(getComputedStyle(returnedMain).borderRadius).toBe("12px");
  });
});
