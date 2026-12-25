import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

vi.mock(import("../env"), () => ({ isElectron: true }));

import { SidebarProvider } from "../components/ui/sidebar";
import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { PrimaryActivityRail } from "./PrimaryActivityRail";

describe("primary activity rail", () => {
  it("keeps guard in the main navigation", async () => {
    await page.viewport(1280, 812);
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(
      <SidebarProvider>
        <PrimaryActivityRail />
      </SidebarProvider>,
      { router: "/guard" },
    );

    const main = screen.container.querySelector('[data-primary-nav-section="main"]')!;
    expect(main.scrollHeight).toBeLessThanOrEqual(main.clientHeight);
    const labels = Array.from(main.querySelectorAll("a, button"), (item) => item.textContent);
    expect(labels).toEqual(["会话", "助手", "互传", "额度", "邮箱", "守卫"]);
    expect(main.querySelector('[data-activity-rail-item="mail"]')).not.toBeNull();
    expect(
      main.querySelector('[data-activity-rail-item="guard"]')?.getAttribute("aria-current"),
    ).toBe("page");
    await screen.getByRole("button", { name: "更多" }).click();
    expect(
      document.querySelector('[data-primary-nav-section="more"] [data-activity-rail-item="guard"]'),
    ).toBeNull();
    expect(
      screen.container.querySelector(
        '[data-primary-nav-section="footer"] [data-activity-rail-item="guard"]',
      ),
    ).toBeNull();
  });
});
