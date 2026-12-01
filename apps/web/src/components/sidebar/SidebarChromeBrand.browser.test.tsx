import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { SidebarProvider } from "../ui/sidebar";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { AssistantSidebarEntry } from "../../custom/AssistantSidebarEntry";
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

describe("sidebar segmented mode dock", () => {
  it("keeps all 4 mode buttons including file transfer visible across desktop wide, desktop narrow, and mobile", async () => {
    using _locale = testUiLocale("zh-CN");

    for (const scenario of [
      { name: "desktop-wide", viewport: [1280, 800] as const, width: 256, mobile: false },
      { name: "desktop-narrow", viewport: [1280, 800] as const, width: 208, mobile: false },
      { name: "mobile", viewport: [390, 844] as const, width: 288, mobile: true },
    ]) {
      await page.viewport(scenario.viewport[0], scenario.viewport[1]);
      await using screen = await render(
        <SidebarProvider>
          <div className="w-full bg-sidebar p-2 text-foreground" data-app-sidebar="">
            <AssistantSidebarEntry />
          </div>
        </SidebarProvider>,
        { container: frame(scenario.width), router: "/" },
      );

      const dock = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-mode-dock"]');
      expect(dock, scenario.name).not.toBeNull();

      for (const item of ["chat", "bots", "transfer", "metrics"] as const) {
        const el = screen.container.querySelector<HTMLElement>(`[data-mode-dock-item="${item}"]`);
        expect(el, `${scenario.name}:${item}`).not.toBeNull();
        const rect = el!.getBoundingClientRect();
        expect(rect.width, `${scenario.name}:${item} width`).toBeGreaterThan(24);
        expect(rect.height, `${scenario.name}:${item} height`).toBeGreaterThan(24);
      }

      const transferLink = screen.container.querySelector<HTMLAnchorElement>(
        '[data-mode-dock-item="transfer"]',
      )!;
      expect(transferLink.getAttribute("href")).toBe("/transfer");
      expect(transferLink.getAttribute("aria-label")).toContain("文件互传");
      if (scenario.mobile) {
        const mobileLabel = transferLink.querySelector("span");
        expect(mobileLabel).not.toBeNull();
        expect(getComputedStyle(mobileLabel!).display).not.toBe("none");
        expect(mobileLabel!.textContent).toBe("文件互传");
      }
    }
  });
});
