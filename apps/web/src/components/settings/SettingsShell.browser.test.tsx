import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

async function installChineseSettings() {
  const previous = getClientSettings();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh-CN",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  startI18n();
  await whenLocaleReady();
  return {
    async [Symbol.asyncDispose]() {
      __setClientSettingsForTests(previous);
      startI18n();
      await whenLocaleReady();
    },
  };
}

it("defaults /settings to general, renders Chinese grouped nav, breadcrumbs, unified width, theme cards, and closes back to prior thread", async () => {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };

  await page.viewport(1400, 900);
  using _locale = testUiLocale("zh-CN");
  await using _settings = await installChineseSettings();
  const thread = { ...threadWithHistory("settings-return", 1), title: "回到这条会话" };
  using _environment = installFakeEnvironment([thread]);
  localStorage.removeItem("t3code:theme");
  localStorage.removeItem("t3code:theme-halves:v1");

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText("Answer 0 for settings-return.")).toBeVisible();

  // Navigate to /settings and verify redirect to /settings/general.
  await act(() => router.navigate({ to: "/settings" }));
  await expect.poll(() => router.state.location.pathname).toBe("/settings/general");

  const breadcrumbNav = page.getByRole("navigation", { name: "设置导航" });
  await expect.element(breadcrumbNav).toHaveTextContent("设置/通用");

  // Every group is listed directly without "More settings", and search is persistent.
  await expect.element(page.getByRole("combobox", { name: "搜索设置" })).toBeVisible();
  expect(page.getByRole("button", { name: /更多设置/ }).query()).toBeNull();
  for (const groupName of ["偏好设置", "智能体", "代码", "连接", "系统"]) {
    await expect.element(page.getByRole("heading", { name: groupName, level: 3 })).toBeVisible();
  }

  // Measure content width on general page.
  const generalContent = document.querySelector<HTMLElement>("[data-settings-page-scroll] > div")!;
  const generalWidth = Math.round(generalContent.getBoundingClientRect().width);
  expect(generalWidth).toBeLessThanOrEqual(896);

  // Switch to accounts and verify breadcrumb, close button, and matching width.
  await act(() => router.navigate({ to: "/settings/accounts" }));
  await expect.element(breadcrumbNav).toHaveTextContent("设置/账号与额度");
  await expect.element(page.getByRole("button", { name: "关闭设置" })).toBeVisible();
  const accountsFirstSection = document.querySelector<HTMLElement>(
    "[data-settings-accounts-shell] [data-page-top-bar] + div > *",
  )!;
  expect(Math.round(accountsFirstSection.getBoundingClientRect().width)).toBe(generalWidth);

  // Switch to appearance and verify merged Appearance themes cards (no duplicate cards).
  await act(() => router.navigate({ to: "/settings/appearance" }));
  await expect.element(breadcrumbNav).toHaveTextContent("设置/外观");
  await expect.element(page.getByRole("heading", { name: "外观主题", level: 2 })).toBeVisible();
  expect(page.getByRole("heading", { name: "主题" }).query()).toBeNull();
  expect(document.querySelectorAll('[data-theme-library-card="stardust"]')).toHaveLength(1);
  const nightVoyageBtn = page.getByRole("button", { name: "夜航 中性石墨 · 默认" });
  const paperBtn = page.getByRole("button", { name: "书页 暖米纸面" });
  await expect.element(nightVoyageBtn).toHaveAttribute("aria-pressed", "true");
  await paperBtn.click();
  await expect.element(paperBtn).toHaveAttribute("aria-pressed", "true");
  expect(document.documentElement.dataset.themeId).toBe("glimmer-paper");

  // Verify diagnostics and open-source licenses breadcrumbs.
  await act(() => router.navigate({ to: "/settings/diagnostics" }));
  await expect.element(breadcrumbNav).toHaveTextContent("设置/诊断");
  await act(() => router.navigate({ to: "/settings/open-source-licenses" }));
  await expect.element(breadcrumbNav).toHaveTextContent("设置/开源许可");

  // Click close button returns to prior thread.
  await page.getByRole("button", { name: "关闭设置" }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);

  // Re-enter settings, move to another subpage, blur search, then press Esc to return.
  await act(() => router.navigate({ to: "/settings" }));
  await act(() => router.navigate({ to: "/settings/chat" }));
  await expect.element(breadcrumbNav).toHaveTextContent("设置/聊天");

  const searchBox = page.getByRole("combobox", { name: "搜索设置" });
  await searchBox.click();
  await userEvent.keyboard("{Escape}");
  // First Esc inside empty search box only blurs search without leaving settings.
  expect(router.state.location.pathname).toBe("/settings/chat");
  await expect.element(searchBox).not.toHaveFocus();

  // Pressing Esc outside inputs closes settings back to the thread.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);

  localStorage.removeItem("t3code:theme");
  localStorage.removeItem("t3code:theme-halves:v1");
});
