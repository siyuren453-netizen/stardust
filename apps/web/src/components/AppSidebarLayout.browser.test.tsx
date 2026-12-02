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

import { AppRouteModal } from "./AppRouteModal";
import { AppSidebarLayout } from "./AppSidebarLayout";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { WorkspaceTitlebarControls } from "./chat/PanelLayoutControls";
import { SidebarInset } from "./ui/sidebar";
import { PULL_REQUESTS_PANEL_REF, useRightPanelStore } from "../rightPanelStore";
import { useLocation } from "@tanstack/react-router";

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
      const topElements = [
        screen.getByText("Workspace").element(),
        wrapper.querySelector('[data-slot="sidebar-container"]')!,
        wrapper.querySelector("[data-sidebar-control]")!,
        wrapper.querySelector("[data-workspace-titlebar-controls]")!,
      ];
      const positions = () => topElements.map((element) => element.getBoundingClientRect().top);
      const sheetInset =
        document.documentElement.getAttribute("data-theme-id") === "stardust" ? 6 : 0;
      const assertLayout = (top: number) => {
        expect(positions()).toEqual([top + sheetInset, top, top, top]);
        expect(wrapper.querySelector("main")!.getBoundingClientRect().bottom).toBe(
          800 - sheetInset,
        );
        expect(topElements[1]!.getBoundingClientRect().bottom).toBe(800);
      };

      assertLayout(0);
      expect(notifyFullscreen !== undefined).toBe(platform === "MacIntel");
      await act(() => notifyFullscreen?.(true));
      assertLayout(fullscreenTop);
      expect(getComputedStyle(wrapper).getPropertyValue("--workspace-controls-left")).toBe(
        controlsLeft,
      );
      await act(() => notifyFullscreen?.(false));
      assertLayout(0);
    },
  );
});

describe("unified single sidebar layout", () => {
  it("omits the 48px activity rail, aligns the sidebar flush left, and keeps the collapsed trigger reachable on Win32", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <header>Workspace</header>
          <button type="button">Focus target</button>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const sidebarContainer = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-container"]',
    )!;
    const fixedTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-sidebar-control] [data-sidebar="trigger"]',
    )!;

    expect(screen.container.querySelector('[data-slot="app-activity-rail"]')).toBeNull();
    expect(screen.container.querySelector('[data-slot="glimmer-window-sky"]')).toBeNull();
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(sidebarContainer.getBoundingClientRect().left).toBe(0);
    expect(fixedTrigger).not.toBeNull();

    // Collapse via Mod+B; fixed desktop trigger becomes visible and re-expands the sidebar.
    await userEvent.click(screen.getByRole("button", { name: "Focus target" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    expect(sidebarContainer.getBoundingClientRect().right).toBe(0);
    expect(fixedTrigger.getBoundingClientRect().width).toBeGreaterThan(0);

    await userEvent.click(fixedTrigger);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    expect(sidebarContainer.getBoundingClientRect().left).toBe(0);
  });

  it("keeps the sidebar steady on utility pages without mounting UtilityQuickNavBar, and respects manual toggles symmetrically", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <header data-testid="page-header">Workspace</header>
          <button type="button">Focus target</button>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const router = screen.router!;
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(screen.container.querySelector("[data-utility-quick-nav]")).toBeNull();
    expect(wrapper.getAttribute("data-utility-topbar")).toBeNull();

    // Modal pages opened from a session keep the sidebar steady behind the modal.
    for (const modalPath of ["/usage", "/settings"]) {
      await act(async () => {
        await router.navigate({ to: modalPath as never });
      });
      await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
      expect(screen.container.querySelector("[data-utility-quick-nav]")).toBeNull();
    }

    // Utility pages keep the user's sidebar state untouched with zero UtilityQuickNavBar jump.
    for (const utilityPath of ["/overview", "/bots", "/transfer", "/metrics"]) {
      await act(async () => {
        await router.navigate({ to: utilityPath as never });
      });
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(utilityPath));
      expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
      expect(wrapper.getAttribute("data-utility-topbar")).toBeNull();
      expect(screen.container.querySelector("[data-utility-quick-nav]")).toBeNull();
    }

    // Manual collapse via Mod+B on a utility page works symmetrically and keeps the floating trigger reachable.
    await userEvent.click(screen.getByRole("button", { name: "Focus target" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    const fixedTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-sidebar-control] [data-sidebar="trigger"]',
    )!;
    expect(fixedTrigger.getBoundingClientRect().width).toBeGreaterThan(0);

    // Returning to main route preserves the user's collapsed choice until manually re-expanded.
    await act(async () => {
      await router.navigate({ to: "/" });
    });
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    await userEvent.click(fixedTrigger);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
  });

  it("auto-collapses the sidebar once when the right panel opens on narrow desktop viewports", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    useRightPanelStore.getState().close(PULL_REQUESTS_PANEL_REF);
    await page.viewport(1024, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <header>Workspace</header>
        </SidebarInset>
      </AppSidebarLayout>,
      { router: "/pull-requests" },
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const fixedTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-sidebar-control] [data-sidebar="trigger"]',
    )!;
    // Utility pages now honor the expanded sidebar until the right panel opens on a narrow viewport.
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await act(() => {
      useRightPanelStore.getState().open(PULL_REQUESTS_PANEL_REF, "pull-requests");
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    // User can still manually reopen the sidebar via the fixed floating trigger while the right panel stays open.
    await userEvent.click(fixedTrigger);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));

    await act(() => {
      useRightPanelStore.getState().close(PULL_REQUESTS_PANEL_REF);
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
      return (
        <>
          <SidebarInset className="h-dvh">
            <WorkspacePageHeader electron data-testid="utility-header">
              <span>{pathname}</span>
            </WorkspacePageHeader>
          </SidebarInset>
          {pathname === "/usage" ? (
            <AppRouteModal label="Usage">
              <p>Usage modal body</p>
            </AppRouteModal>
          ) : null}
        </>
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

    // Enter /bots: children must NOT unmount/remount, sidebar stays expanded, stardust sheet stays rounded, and header keeps drag-region.
    await act(async () => {
      await router.navigate({ to: "/bots" as never });
    });
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect(getComputedStyle(main).borderRadius).toBe("12px");

    const pageHeader = screen.getByTestId("utility-header").element();
    expect(pageHeader.getAttribute("data-utility-page-header")).toBeNull();
    expect(pageHeader.className).toContain("drag-region");
    expect(screen.container.querySelector("[data-utility-quick-nav]")).toBeNull();

    // Open /usage modal from /bots and navigate to /metrics, then back to /: subtree never remounts.
    await act(async () => {
      await router.navigate({ to: "/usage" as never });
    });
    await expect.element(page.getByRole("dialog", { name: "Usage" })).toBeVisible();
    await act(async () => {
      await router.navigate({ to: "/metrics" as never });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/metrics"));
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    await act(async () => {
      await router.navigate({ to: "/" });
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect(getComputedStyle(main).borderRadius).toBe("12px");
  });
});
