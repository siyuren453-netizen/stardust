import { Profiler } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ProviderDriverKind } from "@t3tools/contracts";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import { act, render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { applyThemePalette } from "../../themePalette";
import { UsageLimitRings } from "./UsageLimitRings";
import { UsageResetTimeline, resetTimelineGeometry } from "./UsageResetTimeline";
import { UsageSkeleton } from "./UsageLoadingLayout";
import { UsageDetailsSheet } from "./UsageDetailsSheet";
import { UsageModelBars } from "./UsageModelBars";
import { analysisFixture, analysisHours } from "./usageAnalysis.fixture";
import { mergeUsageEnvironments } from "./usageAnalysis";
import "~/index.css";
import "./usagePresentation.css";
import "./limitsV9.css";
function theme() {
  const root = document.documentElement,
    previous = root.getAttribute("style"),
    name = root.getAttribute("data-theme-id");
  applyThemePalette("apple", "light");
  return {
    [Symbol.dispose]() {
      if (previous === null) root.removeAttribute("style");
      else root.setAttribute("style", previous);
      if (name === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", name);
    },
  };
}
const now = Date.parse("2026-11-17T16:00:00Z");
function pools() {
  return collectLimitPools(
    ["codex", "antigravity"].map((driver, index): LimitAccount => ({
      key: driver,
      driver: ProviderDriverKind.make(driver),
      displayName: driver,
      email: undefined,
      plan: "Pro",
      accentColor: undefined,
      environments: [],
      sourceLabel: null,
      redeem: null,
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: Array.from({ length: index ? 3 : 1 }, (_, i) => ({
          id: `weekly-${i}`,
          kind: "weekly",
          label: `Weekly ${i}`,
          usedPercent: 80 - i * 20,
          windowDurationMins: 10080,
          resetsAt: new Date(now + 86400000 * (i + 3)).toISOString(),
        })),
      },
    })),
    now,
  );
}
it("keeps quota-card sections in order and locates reset dots at actual instants", async () => {
  using _theme = theme();
  const data = pools();
  await using screen = await render(
    <div data-lv9-root="" style={{ width: 1000 }}>
      <div data-usage-limit-grid data-quota-group="">
        {data.map((pool) => (
          <section data-usage-card className="usage-limit-ring-card" key={pool.driver}>
            <UsageLimitRings pool={pool} now={now} label={pool.driver}>
              {pool.driver === "codex" ? <button type="button">使用</button> : null}
            </UsageLimitRings>
          </section>
        ))}
      </div>
      <UsageResetTimeline pools={data} now={now} />
    </div>,
  );
  const cards = [...screen.container.querySelectorAll<HTMLElement>(".usage-limit-ring-card")],
    rects = cards.map((c) => c.getBoundingClientRect());
  expect(rects[1]!.left).toBeGreaterThan(rects[0]!.left);
  expect(rects[0]!.height).toBeGreaterThan(0);
  expect(rects[0]!.width).toBe(rects[1]!.width);
  for (const selector of [
    "[data-usage-limit-header]",
    "[data-usage-figure]",
    "[data-usage-limit-windows]",
    ".usage-limit-action-slot",
  ]) {
    for (const card of cards) {
      const bounds = card.querySelector(selector)!.getBoundingClientRect();
      expect(bounds.top).toBeGreaterThanOrEqual(card.getBoundingClientRect().top);
      expect(bounds.bottom).toBeLessThanOrEqual(card.getBoundingClientRect().bottom);
    }
  }
  const geometry = resetTimelineGeometry(now);
  for (const dot of screen.container.querySelectorAll("[data-reset-at]")) {
    expect(Number(dot.getAttribute("cx"))).toBeCloseTo(
      geometry.x(Number(dot.getAttribute("data-reset-at"))),
      5,
    );
  }
  expect(screen.container.querySelector("[data-timeline-gap]")).not.toBeNull();
});

it.each([false, true])("opens reset details on demand in the v9=%s layout", async (v9) => {
  using _theme = theme();
  using _locale = testUiLocale("zh-CN");
  const commit = vi.fn();
  const data = pools();
  await using screen = await render(
    <div data-lv9-root={v9 ? "" : undefined} style={{ width: 760 }}>
      <button id="usage-limit-codex" type="button">
        上方卡片
      </button>
      <Profiler id="resets" onRender={commit}>
        <UsageResetTimeline pools={data} now={now} v9={v9} />
      </Profiler>
      <button type="button">时间线之外</button>
    </div>,
  );
  const chart = screen.container.querySelector("[data-reset-calendar]")!;
  const rows = [...chart.querySelectorAll<SVGGElement>("[data-timeline-lane]")];
  const popover = () => chart.querySelector<HTMLElement>("[data-timeline-detail]");
  const lane = screen.getByRole("button", { name: /Codex ·/ });
  const codex = chart.querySelector<SVGGElement>('[data-timeline-lane="codex"]')!;
  const target = screen.container.querySelector<HTMLElement>("#usage-limit-codex")!;
  const scroll = vi.spyOn(target, "scrollIntoView").mockImplementation(() => {});
  const markup = chart.innerHTML;
  commit.mockClear();
  for (const row of rows) {
    const rect = row.querySelector("[data-timeline-row-hit]")!.getBoundingClientRect();
    // The middle of the row's vertical padding is now a hit target as well.
    const padding = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 3);
    expect(padding?.closest("[data-timeline-lane]")).toBe(row);
    await userEvent.hover(page.elementLocator(row));
    await act(() => {
      row.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      padding!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      padding!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
  }
  expect(chart.innerHTML).toBe(markup);
  expect(commit).not.toHaveBeenCalled();
  expect(chart.querySelector("[data-usage-readout]")!.textContent).toBe("点击任意行查看详情");

  await userEvent.click(lane);
  await expect.element(lane).toHaveAttribute("aria-expanded", "true");
  expect(popover()?.textContent).toContain("20% 剩余");
  expect(popover()?.querySelector(".usage-timeline-detail-gap")?.textContent).toMatch(
    /约 .*用不了/,
  );
  expect(
    codex.querySelector("[data-timeline-row-hit]")!.getBoundingClientRect().bottom,
  ).toBeLessThanOrEqual(popover()!.getBoundingClientRect().top);
  expect(getComputedStyle(popover()!).animationDuration).toBe("0.12s");
  expect(scroll).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "定位到上面的卡片 ↑" }));
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ behavior: "smooth", block: "nearest" });
  await userEvent.keyboard("{Escape}");
  await expect.element(lane).toHaveFocus();
  expect(popover()).toBeNull();

  await userEvent.keyboard("{Enter}");
  await expect.element(lane).toHaveAttribute("aria-expanded", "true");
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "定位到上面的卡片 ↑" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(lane).toHaveFocus();
  await userEvent.keyboard(" ");
  await expect.element(lane).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(lane);
  await expect.element(lane).toHaveAttribute("aria-expanded", "false");

  await userEvent.click(lane);
  await userEvent.click(screen.getByRole("button", { name: "时间线之外" }));
  await expect.element(lane).toHaveAttribute("aria-expanded", "false");
  expect(popover()).toBeNull();
});

it.each([false, true])(
  "merges simultaneous Codex resets and keeps account names in the v9=%s layout",
  async (v9) => {
    using _theme = theme();
    const [source] = pools()[0]!.accounts;
    const data = collectLimitPools(
      [
        { ...source!, key: "one", displayName: "Codex Team" },
        { ...source!, key: "two", displayName: "Codex Plus" },
      ],
      now,
    );
    await using screen = await render(<UsageResetTimeline pools={data} now={now} v9={v9} />);
    const lane = screen.getByRole("button", { name: /Codex ·/ });
    expect(lane.element().querySelectorAll("[data-reset-point]")).toHaveLength(1);
    await lane.click();
    const details = screen.container.querySelector("[data-timeline-detail]")!;
    expect(details.querySelectorAll(".usage-timeline-detail-event")).toHaveLength(1);
    expect(details.textContent).toContain("Codex Team");
    expect(details.textContent).toContain("Codex Plus");
  },
);

it("fits 720 and 560 analysis panels without horizontal scrolling and keeps model readouts above data", async () => {
  using _theme = theme();
  const usage = mergeUsageEnvironments(analysisFixture());
  for (const width of [720, 560] as const) {
    await using screen = await render(
      <UsageDetailsSheet open width={width} onOpenChange={() => {}} title="分析">
        <UsageModelBars
          usage={usage}
          window={{
            resolution: "hour",
            hours: analysisHours,
            days: [],
            timeZone: "UTC",
            hour12: false,
            referenceTime: undefined,
          }}
          metric="cost"
        />
      </UsageDetailsSheet>,
    );
    for (const animation of document.getAnimations()) animation.finish();
    const panel = document.querySelector<HTMLElement>("[data-usage-sheet]")!;
    expect(panel.getBoundingClientRect().width).toBe(Math.min(width, window.innerWidth - 16));
    for (const element of [
      panel,
      ...panel.querySelectorAll<HTMLElement>(".usage-sheet-content,.usage-model-bars"),
    ])
      expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
    const target = page.getByRole("dialog").getByRole("img", { name: / · \$/ }).first();
    await userEvent.hover(target);
    const read = panel.querySelector("[data-usage-readout]")!.getBoundingClientRect(),
      svg = panel.querySelector("svg")!.getBoundingClientRect();
    expect(read.bottom).toBeLessThanOrEqual(svg.top);
    expect(screen.container).toBeDefined();
  }
});
it("uses the new card and chart layout without a legacy loading skeleton", async () => {
  using _theme = theme();
  await using screen = await render(<UsageSkeleton />);
  expect(screen.container.querySelector("[data-usage-initial-loading]")).not.toBeNull();
  expect(screen.container.textContent).not.toMatch(/Processed tokens|总计/);
  expect(screen.container.querySelectorAll(".usage-kpi")).toHaveLength(4);
  expect(
    screen.container.querySelector("[data-usage-main-row] [data-usage-chart-card]"),
  ).not.toBeNull();
  expect(
    screen.container.querySelectorAll("[data-usage-bottom-row] [data-usage-card]"),
  ).toHaveLength(2);
});

it("shows unknown Gemini allowance and keeps unused shared details static", async () => {
  using _locale = testUiLocale("zh-CN");
  const pool = pools()[1]!;
  const shared = {
    ...pool,
    accounts: pool.accounts.map((account) => ({
      ...account,
      limits: {
        ...account.limits,
        windows: [
          {
            id: "3p-weekly",
            kind: "weekly" as const,
            label: "Claude & GPT (shared)",
            usedPercent: 100,
            windowDurationMins: 10080,
            resetsAt: new Date(now + 86400000).toISOString(),
          },
        ],
      },
    })),
  };
  const fixture = collectLimitPools(shared.accounts, now)[0]!;
  await using screen = await render(
    <UsageLimitRings pool={fixture} now={now} label="Antigravity">
      {null}
    </UsageLimitRings>,
  );
  expect(screen.container.textContent).toContain("Gemini 未上报额度");
  expect(screen.container.textContent).not.toContain("充足");
  expect(screen.container.querySelector("[data-usage-figure]")?.textContent).toBe("?");
  await userEvent.click(screen.getByRole("button", { name: "查看 Antigravity 全部额度窗口" }));
  const detail = document.querySelector("[data-usage-sheet]");
  expect(detail?.textContent).toContain("微光未使用");
  expect(detail?.querySelector(".usage-analysis-panel svg")).toBeNull();
  expect(detail?.textContent).not.toContain("预测");
});
