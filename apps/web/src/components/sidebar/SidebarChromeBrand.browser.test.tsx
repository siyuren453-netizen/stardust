import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { SidebarProvider } from "../ui/sidebar";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { AssistantSidebarEntry } from "../../custom/AssistantSidebarEntry";
import { PrimaryActivityRail } from "../../custom/PrimaryActivityRail";
import { SidebarChromeHeader } from "./SidebarChrome";

// A stable release has no dev/nightly artwork behind the brand.
vi.mock("../SidebarStageBackdrop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../SidebarStageBackdrop")>()),
  useEnvironmentStageLabel: () => "",
}));

function frame(width: number) {
  const el = document.createElement("div");
  el.style.cssText = `width:${width}px;background:var(--color-background, transparent);padding:0;`;
  el.setAttribute("data-testid", "sidebar-frame");
  return el;
}

const CASES = (["zh-CN", "en"] as const).flatMap((locale) =>
  (["light", "dark"] as const).flatMap((theme) =>
    (
      [
        ["expanded", 256],
        ["narrow", 96],
      ] as const
    ).map(([mode, width]) => ({ locale, theme, mode, width })),
  ),
);

describe("sidebar brand", () => {
  it.for(CASES)(
    "shows the star mark and the name only when wide ($locale, $theme, $mode)",
    async ({ locale, theme, mode, width }) => {
      await page.viewport(1280, 800);
      using _locale = testUiLocale(locale);
      document.documentElement.classList.toggle("dark", theme === "dark");
      try {
        await using screen = await render(
          <SidebarProvider>
            <div className="w-full bg-sidebar text-foreground" data-app-sidebar="">
              <SidebarChromeHeader isElectron={false} />
            </div>
          </SidebarProvider>,
          { container: frame(width) },
        );
        const link = screen.container.querySelector<HTMLElement>("a[href='/']");
        expect(link).not.toBeNull();
        // The accessible name uses the same product brand as the visible label.
        expect(link!.getAttribute("aria-label")).toBe(
          locale === "zh-CN" ? "微光首页" : "Stardust home",
        );
        expect(link!.querySelector("[data-stardust-mark]")).not.toBeNull();
        const label = link!.querySelector<HTMLElement>("[data-stardust-label]");
        expect(label).not.toBeNull();
        expect(getComputedStyle(label!).display === "none").toBe(mode === "narrow");
        if (mode === "expanded") {
          expect(label!.textContent).toBe(locale === "zh-CN" ? "微光" : "Stardust");
          expect(link!.textContent).not.toContain("T3");
          // Desktop keeps search & collapse in the sidebar header, deferring settings/quick-prompts to the 48px rail.
          const searchAction = screen.container.querySelector<HTMLElement>(
            '[data-sidebar-header-action="search"]',
          );
          const settingsAction = screen.container.querySelector<HTMLElement>(
            '[data-sidebar-header-action="settings"]',
          );
          const quickPromptsAction = screen.container.querySelector<HTMLElement>(
            '[data-sidebar-header-action="quick-prompts"]',
          );
          expect(searchAction!.getBoundingClientRect().width).toBeGreaterThan(0);
          expect(settingsAction!.getBoundingClientRect().width).toBe(0);
          expect(quickPromptsAction!.getBoundingClientRect().width).toBe(0);
        }
        // Static: nothing in the brand animates.
        for (const node of link!.querySelectorAll("*")) {
          expect(getComputedStyle(node).animationName).toBe("none");
        }
      } finally {
        document.documentElement.classList.remove("dark");
      }
    },
  );
});

describe("primary activity rail and mobile mode dock", () => {
  it("shows the 5-item rail on desktop while hiding the sidebar mode dock, and keeps the 5-grid labeled dock visible on mobile", async () => {
    for (const locale of ["zh-CN", "en"] as const) {
      using _locale = testUiLocale(locale);
      const expectedLabels =
        locale === "zh-CN"
          ? { chat: "对话", overview: "看板", bots: "助手", transfer: "互传", metrics: "性能" }
          : { chat: "Chat", overview: "Board", bots: "Bots", transfer: "Files", metrics: "Stats" };

      // Desktop (>= 768px): PrimaryActivityRail renders all 5 nav buttons + bottom utilities,
      // while AssistantSidebarEntry hides inside the project sidebar to avoid duplication.
      await page.viewport(1280, 800);
      await using desktopScreen = await render(
        <SidebarProvider className="h-[800px] min-h-0!">
          <PrimaryActivityRail
            isElectron={false}
            isMacosDesktop={false}
            isWindowFullscreen={false}
            isUtilitySidebarHidden={false}
          />
          <div className="w-[256px] bg-sidebar p-2 text-foreground" data-app-sidebar="">
            <AssistantSidebarEntry />
          </div>
        </SidebarProvider>,
        { container: frame(360), router: "/overview" },
      );

      const rail = desktopScreen.container.querySelector<HTMLElement>(
        "[data-primary-activity-rail]",
      )!;
      expect(rail, `${locale}:desktop rail`).not.toBeNull();
      expect(rail.getBoundingClientRect().width).toBe(48);

      const railItems = Array.from(rail.querySelectorAll<HTMLElement>("[data-mode-dock-item]")).map(
        (el) => el.dataset.modeDockItem,
      );
      expect(railItems, `${locale}:desktop rail order`).toEqual([
        "chat",
        "overview",
        "bots",
        "transfer",
        "metrics",
      ]);

      for (const item of ["chat", "overview", "bots", "transfer", "metrics"] as const) {
        const el = rail.querySelector<HTMLElement>(`[data-activity-rail-item="${item}"]`)!;
        const rect = el.getBoundingClientRect();
        expect(rect.width, `${locale}:rail:${item} width`).toBe(36);
        expect(rect.height, `${locale}:rail:${item} height`).toBe(36);
      }

      const railOverview = rail.querySelector<HTMLAnchorElement>(
        '[data-activity-rail-item="overview"]',
      )!;
      const railTransfer = rail.querySelector<HTMLAnchorElement>(
        '[data-activity-rail-item="transfer"]',
      )!;
      expect(railOverview.getAttribute("href")).toBe("/overview");
      expect(railOverview.getAttribute("aria-current")).toBe("page");
      expect(railTransfer.getAttribute("href")).toBe("/transfer");
      expect(railTransfer.getAttribute("aria-label")).toContain(
        locale === "zh-CN" ? "文件互传" : "File transfer",
      );

      for (const utilItem of ["search", "quick-prompts", "usage", "settings"] as const) {
        const utilEl = rail.querySelector<HTMLElement>(`[data-activity-rail-item="${utilItem}"]`)!;
        expect(utilEl, `${locale}:rail util ${utilItem}`).not.toBeNull();
        expect(utilEl.getBoundingClientRect().width).toBeGreaterThan(24);
      }

      const desktopDockEntry = desktopScreen.container.querySelector<HTMLElement>(
        '[data-slot="assistant-sidebar-entry"]',
      )!;
      expect(getComputedStyle(desktopDockEntry).display).toBe("none");

      // Mobile (< 768px): PrimaryActivityRail hides, and AssistantSidebarEntry renders the 5-grid labeled dock.
      await page.viewport(390, 844);
      await using mobileScreen = await render(
        <SidebarProvider>
          <PrimaryActivityRail
            isElectron={false}
            isMacosDesktop={false}
            isWindowFullscreen={false}
            isUtilitySidebarHidden={false}
          />
          <div className="w-full bg-sidebar p-2 text-foreground" data-app-sidebar="">
            <AssistantSidebarEntry />
          </div>
        </SidebarProvider>,
        { container: frame(288), router: "/overview" },
      );

      const mobileRail = mobileScreen.container.querySelector<HTMLElement>(
        "[data-primary-activity-rail]",
      )!;
      expect(getComputedStyle(mobileRail).display).toBe("none");

      const dock = mobileScreen.container.querySelector<HTMLElement>(
        '[data-slot="sidebar-mode-dock"]',
      )!;
      expect(dock, `${locale}:mobile dock`).not.toBeNull();

      const items = Array.from(dock.querySelectorAll<HTMLElement>("[data-mode-dock-item]")).map(
        (el) => el.dataset.modeDockItem,
      );
      expect(items, `${locale}:mobile order`).toEqual([
        "chat",
        "overview",
        "bots",
        "transfer",
        "metrics",
      ]);

      for (const item of ["chat", "overview", "bots", "transfer", "metrics"] as const) {
        const el = dock.querySelector<HTMLElement>(`[data-mode-dock-item="${item}"]`)!;
        const rect = el.getBoundingClientRect();
        expect(rect.width, `${locale}:mobile:${item} width`).toBeGreaterThan(24);
        expect(rect.height, `${locale}:mobile:${item} height`).toBeGreaterThan(24);
        const labelSpan = el.querySelector<HTMLElement>("span");
        expect(labelSpan, `${locale}:mobile:${item} label`).not.toBeNull();
        expect(getComputedStyle(labelSpan!).display).not.toBe("none");
        expect(labelSpan!.textContent).toBe(expectedLabels[item]);
      }

      const chatButton = dock.querySelector<HTMLElement>('[data-mode-dock-item="chat"]')!;
      const overviewLink = dock.querySelector<HTMLAnchorElement>(
        '[data-mode-dock-item="overview"]',
      )!;
      const transferLink = dock.querySelector<HTMLAnchorElement>(
        '[data-mode-dock-item="transfer"]',
      )!;
      expect(overviewLink.getAttribute("href")).toBe("/overview");
      expect(overviewLink.getAttribute("aria-current")).toBe("page");
      expect(chatButton.getAttribute("aria-current")).toBeNull();
      expect(transferLink.getAttribute("href")).toBe("/transfer");
      expect(transferLink.getAttribute("aria-label")).toContain(
        locale === "zh-CN" ? "文件互传" : "File transfer",
      );
    }
  });
});
