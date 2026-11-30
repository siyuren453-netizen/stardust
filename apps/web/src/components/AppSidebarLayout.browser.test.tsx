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

import { AppSidebarLayout } from "./AppSidebarLayout";
import { WorkspaceTitlebarControls } from "./chat/PanelLayoutControls";
import { SidebarInset } from "./ui/sidebar";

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
      const assertLayout = (top: number) => {
        expect(positions()).toEqual([top, top, top, top]);
        expect(wrapper.querySelector("main")!.getBoundingClientRect().bottom).toBe(800);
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

describe("activity rail layout", () => {
  it("keeps the 48px rail visible while toggling the sidebar on desktop and hides it on mobile", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <header>Workspace</header>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const sky = screen.container.querySelector<HTMLElement>('[data-slot="glimmer-window-sky"]')!;
    const rail = screen.container.querySelector<HTMLElement>('[data-slot="app-activity-rail"]')!;
    const sidebarContainer = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-container"]',
    )!;
    const toggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="activity-rail-sidebar-toggle"]',
    )!;

    expect(sky).not.toBeNull();
    expect(sky.getAttribute("data-glimmer-sky-state")).toBe("idle");
    expect(rail.getBoundingClientRect().width).toBe(48);
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");
    expect(sidebarContainer.getBoundingClientRect().left).toBe(48);

    await userEvent.click(toggle);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    expect(rail.getBoundingClientRect().width).toBe(48);
    expect(sidebarContainer.getBoundingClientRect().right).toBe(0);

    await userEvent.click(toggle);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    expect(sidebarContainer.getBoundingClientRect().left).toBe(48);

    await page.viewport(390, 800);
    await vi.waitFor(() => expect(rail.getBoundingClientRect().width).toBe(0));
  });

  it("auto-collapses the threads sidebar on dedicated rail pages and restores it on conversation routes", async () => {
    window.localStorage.removeItem("chat_thread_sidebar_open");
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await using screen = await render(
      <AppSidebarLayout>
        <SidebarInset className="h-dvh">
          <header>Workspace</header>
        </SidebarInset>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const toggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="activity-rail-sidebar-toggle"]',
    )!;

    const router = screen.router!;
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await act(async () => {
      await router.navigate({ to: "/overview" as never });
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    await userEvent.click(toggle);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));

    await userEvent.click(toggle);
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    await act(async () => {
      await router.navigate({ to: "/bots" as never });
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    await act(async () => {
      await router.navigate({ to: "/" as never });
    });
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
  });
});
