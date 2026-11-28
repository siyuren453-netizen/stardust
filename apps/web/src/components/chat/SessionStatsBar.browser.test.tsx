import { EnvironmentId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import zh from "../../i18n/translations/zh.json";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { SessionStatsBar } from "./SessionStatsBar";
import "~/index.css";
import { applyThemePalette } from "~/themePalette";

vi.mock("../../state/threads", () => ({
  useEnvironmentThread: () => ({ data: Option.none() }),
}));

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

function bar(data: ReturnType<typeof projection>, locale: "en" | "zh", disconnected = false) {
  return (
    <GTProvider locale={locale} translations={{ zh, en: {} } as never}>
      <SessionStatsBar
        projection={data}
        environmentId={env}
        threadId={data.thread.id}
        itemCount={1}
        disconnected={disconnected}
      />
    </GTProvider>
  );
}

it("shows the first active round with no usage and stops the clock when hidden and finished", async () => {
  const active = projection(false);
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await using screen = await render(bar(active, "zh", true));
  using _timers = fakeTimers();
  vi.setSystemTime(1_000 + 23 * 60_000);
  await screen.rerender(bar(active, "zh"));
  const summary = () =>
    screen.container.querySelector("[data-session-stats] [data-v9-stats-wide]")?.textContent;
  expect(summary()).toBe("第 1 轮 · 进行中 · 已用 23 分");
  expect(screen.container.textContent).toContain("本轮结束后统计");
  expect(screen.container.textContent).not.toContain("0 令牌");
  expect(vi.getTimerCount()).toBe(1);
  await act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(summary()).toContain("已用 24 分");
  await act(() => {
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(vi.getTimerCount()).toBe(0);
  await act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(summary()).toContain("已用 24 分");
  await act(() => {
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(summary()).toContain("已用 25 分");
  await screen.rerender(bar(projection(true), "zh"));
  expect(summary()).toBe("已对话 1 轮");
  expect(screen.container.textContent).toContain("已用 800 令牌");
  expect(vi.getTimerCount()).toBe(0);
});

it("explains unreported fields and exposes finished token details using English UI copy", async () => {
  await page.viewport(800, 600);
  const data = projection(false);
  await using screen = await render(bar(data, "en"));
  await screen.getByRole("button", { name: /^Round 1 · In progress/ }).click();
  const stats = page.getByRole("dialog", { name: "Session overview" });
  await expect.element(stats.getByText("Model time")).toBeVisible();
  expect(stats.element().textContent).toContain("Not recorded");
  expect(stats.element().textContent).toContain("Not reported");
  expect(stats.element().textContent).not.toMatch(/\p{Script=Han}/u);
  await screen.rerender(bar(projection(true), "en"));
  await screen.getByRole("button", { name: "1 round" }).click();
  await screen.getByRole("button", { name: "Used 800 tokens" }).click();
  await expect.element(page.getByText("Cache hit")).toBeVisible();
  expect(page.getByRole("dialog", { name: "Context & quota" }).element().textContent).not.toMatch(
    /\p{Script=Han}/u,
  );
});

it.each([
  ["light", "rgb(110, 110, 115)", "rgb(29, 138, 63)", "rgb(227, 71, 23)"],
  ["dark", "rgb(161, 161, 166)", "rgb(48, 209, 88)", "rgb(255, 103, 52)"],
] as const)(
  "keeps the C115 session stats text and status dots in Stardust %s",
  async (mode, text, idleDot, runningDot) => {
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
        <div data-session-stats-dock>{bar(projection(finished), "zh")}</div>
      </div>
    );
    await using screen = await render(view(true));
    const dot = () => screen.container.querySelector("[data-v9-stats-dot]")!;
    const stats = () => screen.container.querySelector("[data-v9-stats-trig='session']")!;
    expect(stats().textContent).toContain("已对话 1 轮");
    expect(screen.container.querySelector("[data-v9-stats-trig='liquid']")?.textContent).toContain(
      "已用 800 令牌",
    );
    expect(getComputedStyle(stats()).color).toBe(text);
    expect(getComputedStyle(stats()).height).toBe("26px");
    expect(getComputedStyle(dot()).backgroundColor).toBe(idleDot);
    await screen.rerender(view(false));
    expect(getComputedStyle(dot()).backgroundColor).toBe(runningDot);
  },
);
