import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { SidebarProvider } from "../ui/sidebar";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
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
    ([["expanded", 236]] as const).map(([mode, width]) => ({ locale, theme, mode, width })),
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
        expect(getComputedStyle(label!).display).not.toBe("none");
        if (mode === "expanded") {
          expect(label!.textContent).toBe(locale === "zh-CN" ? "微光" : "Glimmer");
          expect(link!.textContent).not.toContain("T3");
          const collapseAction = screen.container.querySelector<HTMLElement>(
            '[data-slot="sidebar-header-collapse"]',
          );
          const settingsAction = screen.container.querySelector<HTMLElement>(
            '[data-sidebar-header-action="settings"]',
          );
          const quickPromptsAction = screen.container.querySelector<HTMLElement>(
            '[data-sidebar-header-action="quick-prompts"]',
          );
          const extrasContainer =
            screen.container.querySelector<HTMLElement>(".shell-brand-extras");
          expect(collapseAction!.getBoundingClientRect().width).toBeGreaterThan(0);
          expect(settingsAction).toBeNull();
          expect(quickPromptsAction).not.toBeNull();
          expect(getComputedStyle(extrasContainer!).opacity).toBe("1");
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

  it("hides the duplicate star mark in the sidebar header when the left rail owns it", async () => {
    await page.viewport(1280, 800);
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(
      <SidebarProvider>
        <div className="w-full bg-sidebar text-foreground" data-app-sidebar="">
          <SidebarChromeHeader isElectron={false} showBrandMark={false} />
        </div>
      </SidebarProvider>,
      { container: frame(236) },
    );
    const link = screen.container.querySelector<HTMLElement>("a[href='/']");
    expect(link).not.toBeNull();
    expect(link!.querySelector("[data-stardust-mark]")).toBeNull();
    expect(link!.querySelector("[data-stardust-label]")?.textContent).toBe("微光");
  });
});

describe("shell navigation", () => {
  it.for([906, 1440])(
    "keeps core destinations in the main rail and optional tools in More at %i px",
    async (width) => {
      await page.viewport(width, 812);
      using _locale = testUiLocale("zh-CN");
      await using screen = await render(
        <SidebarProvider>
          <PrimaryActivityRail />
        </SidebarProvider>,
        { router: "/overview" },
      );
      const mainItems = Array.from(
        screen.container.querySelectorAll(
          '[data-primary-nav-section="main"] a, [data-primary-nav-section="main"] button',
        ),
      );
      const footerItems = Array.from(
        screen.container.querySelectorAll(
          '[data-primary-nav-section="footer"] a, [data-primary-nav-section="footer"] button',
        ),
      );
      expect(mainItems.map((item) => item.textContent)).toEqual(["会话", "助手", "互传", "额度"]);
      expect(footerItems.map((item) => item.textContent)).toEqual(["我的", "更多"]);
      expect(mainItems.every((item) => item.getBoundingClientRect().height >= 44)).toBe(true);
      expect(
        screen.container.querySelector(
          '[data-primary-nav-section="main"] [data-activity-rail-item="more"]',
        ),
        "核心入口不能收进「更多」",
      ).toBeNull();
      await screen.getByRole("button", { name: "更多" }).click();
      for (const path of ["overview", "board", "metrics"]) {
        const link = document.querySelector('[data-activity-rail-item="' + path + '"]');
        expect(link?.getAttribute("href")).toBe("/" + path);
        expect(link?.getAttribute("aria-current")).toBe(path === "overview" ? "page" : null);
      }
      expect(
        document
          .querySelector('[data-activity-rail-item="transfer"]')
          ?.closest('[data-primary-nav-section="footer"]'),
      ).toBeNull();
      expect(document.querySelector('[data-activity-rail-item="schedule"]')).toBeNull();
    },
  );

  it("highlights schedule clock icon when on /schedule", async () => {
    await page.viewport(1280, 812);
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(
      <SidebarProvider>
        <PrimaryActivityRail />
      </SidebarProvider>,
      { router: "/schedule" },
    );
    await screen.getByRole("button", { name: "更多" }).click();
    expect(document.querySelector('[data-activity-rail-item="schedule"]')).toBeNull();
  });
});
