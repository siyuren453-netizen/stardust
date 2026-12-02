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
  it("shows all 5 labeled mode buttons (chat, overview, bots, transfer, metrics) across desktop wide, desktop narrow, and mobile", async () => {
    for (const locale of ["zh-CN", "en"] as const) {
      using _locale = testUiLocale(locale);
      const expectedLabels =
        locale === "zh-CN"
          ? { chat: "对话", overview: "看板", bots: "助手", transfer: "互传", metrics: "性能" }
          : { chat: "Chat", overview: "Board", bots: "Bots", transfer: "Files", metrics: "Stats" };

      for (const scenario of [
        { name: "desktop-wide", viewport: [1280, 800] as const, width: 256 },
        { name: "desktop-narrow", viewport: [1280, 800] as const, width: 208 },
        { name: "mobile", viewport: [390, 844] as const, width: 288 },
      ]) {
        await page.viewport(scenario.viewport[0], scenario.viewport[1]);
        await using screen = await render(
          <SidebarProvider>
            <div className="w-full bg-sidebar p-2 text-foreground" data-app-sidebar="">
              <AssistantSidebarEntry />
            </div>
          </SidebarProvider>,
          { container: frame(scenario.width), router: "/overview" },
        );

        const dock = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-mode-dock"]');
        expect(dock, `${locale}:${scenario.name}`).not.toBeNull();

        const items = Array.from(dock!.querySelectorAll<HTMLElement>("[data-mode-dock-item]")).map(
          (el) => el.dataset.modeDockItem,
        );
        expect(items, `${locale}:${scenario.name} order`).toEqual([
          "chat",
          "overview",
          "bots",
          "transfer",
          "metrics",
        ]);

        for (const item of ["chat", "overview", "bots", "transfer", "metrics"] as const) {
          const el = dock!.querySelector<HTMLElement>(`[data-mode-dock-item="${item}"]`)!;
          const rect = el.getBoundingClientRect();
          expect(rect.width, `${locale}:${scenario.name}:${item} width`).toBeGreaterThan(24);
          expect(rect.height, `${locale}:${scenario.name}:${item} height`).toBeGreaterThan(24);
          const labelSpan = el.querySelector<HTMLElement>("span");
          expect(labelSpan, `${locale}:${scenario.name}:${item} label`).not.toBeNull();
          expect(getComputedStyle(labelSpan!).display).not.toBe("none");
          expect(labelSpan!.textContent).toBe(expectedLabels[item]);
        }

        const chatButton = dock!.querySelector<HTMLElement>('[data-mode-dock-item="chat"]')!;
        const overviewLink = dock!.querySelector<HTMLAnchorElement>(
          '[data-mode-dock-item="overview"]',
        )!;
        const transferLink = dock!.querySelector<HTMLAnchorElement>(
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
    }
  });
});
