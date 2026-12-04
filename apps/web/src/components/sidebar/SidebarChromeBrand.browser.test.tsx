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
          expect(collapseAction!.getBoundingClientRect().width).toBeGreaterThan(0);
          expect(settingsAction).toBeNull();
          expect(quickPromptsAction).not.toBeNull();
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

describe("shell navigation", () => {
  it.for([390, 905, 906, 1440])(
    "uses the same four labeled destinations at %i px",
    async (width) => {
      await page.viewport(width, 812);
      using _locale = testUiLocale("zh-CN");
      await using screen = await render(
        <SidebarProvider>
          <PrimaryActivityRail />
        </SidebarProvider>,
        { router: "/overview" },
      );
      const links = Array.from(screen.container.querySelectorAll("nav a"));
      expect(links.map((link) => link.textContent)).toEqual(["总览", "助手", "互传", "定时"]);
      expect(links.map((link) => link.getAttribute("href")?.split("?")[0])).toEqual([
        "/overview",
        "/bots",
        "/transfer",
        "/settings/scheduled-tasks",
      ]);
      expect(links[0]?.getAttribute("aria-current")).toBe("page");
      expect(links.every((link) => link.getBoundingClientRect().height === 32)).toBe(true);
    },
  );
});
