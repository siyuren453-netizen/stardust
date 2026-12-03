import { EnvironmentId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { GTProvider } from "gt-react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import zh from "../../i18n/translations/zh.json";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { SessionStatsBar } from "./SessionStatsBar";
import "~/index.css";
import { applyThemePalette } from "~/themePalette";

const start = DateTime.makeUnsafe(1_000);
const finish = DateTime.makeUnsafe(31_000);
const env = EnvironmentId.make("session-stats-fixture");

function projection(finished: boolean) {
  const fixture = makeThreadProjectionFixture();
  const id = RunId.make("run-1");
  return {
    ...fixture,
    runs: [
      {
        id,
        ordinal: 1,
        providerInstanceId: "codex",
        modelSelection: { model: "test-model" },
        status: finished ? "completed" : "running",
        startedAt: start,
        requestedAt: start,
        completedAt: finished ? finish : null,
      },
    ],
    providerTurns: finished
      ? [
          {
            startedAt: start,
            completedAt: finish,
            turnTokenUsage: {
              usageStatus: "complete",
              inputTokens: 500,
              cachedInputTokens: 400,
              outputTokens: 300,
            },
          },
        ]
      : [],
    turnItems: [{ type: "subagent", status: "running", runId: id }],
  } as unknown as ReturnType<typeof makeThreadProjectionFixture>;
}

function bar(data: ReturnType<typeof projection>, locale: "en" | "zh") {
  return (
    <GTProvider locale={locale} translations={{ zh, en: {} } as never}>
      <SessionStatsBar
        projection={data}
        environmentId={env}
        threadId={data.thread.id}
        disconnected={false}
      />
    </GTProvider>
  );
}

it("gives the active turn the whole composer area and restores completed statistics", async () => {
  await page.viewport(906, 812);
  await using screen = await render(bar(projection(false), "zh"));
  expect(screen.container.querySelector("[data-session-stats-dock]")).toBeNull();

  await screen.rerender(bar(projection(true), "zh"));
  await expect.element(screen.getByRole("button", { name: "已对话 1 轮" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "已用 800 令牌" })).toBeVisible();
});

it("exposes completed session and token details using English UI copy", async () => {
  await page.viewport(800, 600);
  await using screen = await render(bar(projection(true), "en"));
  await screen.getByRole("button", { name: "1 round" }).click();
  const stats = page.getByRole("dialog", { name: "Session overview" });
  await expect.element(stats).toBeVisible();
  expect(stats.element().textContent).not.toMatch(/\p{Script=Han}/u);
  await screen.getByRole("button", { name: "Used 800 tokens" }).click();
  const context = page.getByRole("dialog", { name: "Context & quota" });
  await expect.element(context).toBeVisible();
  const details = context.element().textContent;
  expect(details).toContain("Cache hit");
  expect(details).toContain("80%");
  expect(details).not.toMatch(/\p{Script=Han}/u);
});

it.each(["light", "dark"] as const)(
  "fits completed session stats in a single row in Stardust %s",
  async (mode) => {
    await page.viewport(906, 812);
    const root = document.documentElement;
    const beforeTheme = root.dataset.themeId ?? "default";
    const beforeAppearance = root.classList.contains("dark") ? "dark" : "light";
    using _theme = {
      [Symbol.dispose]: () => {
        root.classList.toggle("dark", beforeAppearance === "dark");
        applyThemePalette(beforeTheme, beforeAppearance);
      },
    };
    root.classList.toggle("dark", mode === "dark");
    applyThemePalette("stardust", mode);
    const view = (finished: boolean) => (
      <div data-slot="composer-shell" style={{ width: 580 }}>
        {bar(projection(finished), "zh")}
      </div>
    );
    await using screen = await render(view(true));
    const stats = screen.getByRole("button", { name: "已对话 1 轮" });
    const tokens = screen.getByRole("button", { name: "已用 800 令牌" });
    await expect.element(stats).toBeVisible();
    await expect.element(tokens).toBeVisible();
    expect(stats.element().getBoundingClientRect().top).toBe(
      tokens.element().getBoundingClientRect().top,
    );
    await screen.rerender(view(false));
    expect(screen.container.querySelector("[data-session-stats-dock]")).toBeNull();
  },
);
