import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { applyThemePalette } from "../../themePalette";
import { V9CostDashboard, V9TokensDashboard } from "./UsageAppleOverview";
import { UsageProviderChart } from "./UsageProviderChart";
import { UsageModelDialog } from "./UsageModelDialog";
import { analysisFixture, analysisHours } from "./usageAnalysis.fixture";
import { mergeUsageEnvironments, scopeUsageEnvironments, tokenPeriodTotals } from "./usageAnalysis";
import type { UsageProviderKind } from "@t3tools/contracts";
import { EnvironmentId, UsageDay } from "@t3tools/contracts";
import { useUsage } from "../../state/usage";
import "~/index.css";
import "./usagePresentation.css";

vi.mock(import("../../state/usage"), async (original) => ({
  ...(await original()),
  useUsage: vi.fn(),
}));

vi.mock(import("./usageAnalysis"), async (original) => {
  const actual = await original();
  return { ...actual, mergeUsageEnvironments: vi.fn(actual.mergeUsageEnvironments) };
});

vi.mock(import("../../hooks/useTheme"), async (original) => ({
  ...(await original()),
  useTheme: (() => ({ theme: "apple" })) as never,
}));

it("keeps long values in separate columns inside a 560 px sheet and inherits orange in both appearances", async () => {
  using _locale = testUiLocale("zh-CN");
  const root = document.documentElement,
    theme = root.getAttribute("data-theme-id"),
    style = root.getAttribute("style"),
    wasDark = root.classList.contains("dark");
  try {
    applyThemePalette("apple", "light");
    const model = mergeUsageEnvironments(analysisFixture()).models[0]!;
    await using screen = await render(
      <UsageModelDialog
        model={{ ...model, costUsd: 5363.77, totalTokens: 3_190_000_000 }}
        environments={analysisFixture()}
        metric="tokens"
        chartWindow={{
          days: [],
          hours: analysisHours,
          resolution: "hour",
          timeZone: "UTC",
          referenceTime: analysisHours[1],
          hour12: false,
        }}
        onClose={() => {}}
        onSetPrice={() => {}}
      />,
    );
    const sheet = document.querySelector<HTMLElement>("[data-usage-sheet]")!;
    for (const animation of document.getAnimations()) animation.finish();
    expect(sheet.getBoundingClientRect().width).toBeLessThanOrEqual(560);
    const stats = [...sheet.querySelectorAll<HTMLElement>(".usage-model-stats > div")];
    for (const stat of stats) {
      const value = stat.querySelector("dd")!,
        rect = value.getBoundingClientRect(),
        column = stat.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(column.left);
      expect(rect.right).toBeLessThanOrEqual(column.right);
      expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth);
    }
    await expect.element(page.getByRole("button", { name: "调整价格…" })).toBeVisible();
    expect(sheet.querySelectorAll(".usage-model-stats dt")[0]?.textContent).toBe("令牌");
    for (const themeId of ["apple", "stardust"] as const) {
      for (const appearance of ["light", "dark"] as const) {
        applyThemePalette(themeId, appearance);
        const sheetPrimary = getComputedStyle(sheet).getPropertyValue("--primary").trim();
        const rootPrimary = getComputedStyle(root).getPropertyValue("--primary").trim();
        expect(sheetPrimary).toBe(rootPrimary);
        expect(sheetPrimary.toLowerCase()).not.toBe("#ff5a1f");
      }
    }
    expect(screen.container).toBeDefined();
  } finally {
    if (theme === null) root.removeAttribute("data-theme-id");
    else root.setAttribute("data-theme-id", theme);
    if (style === null) root.removeAttribute("style");
    else root.setAttribute("style", style);
    root.classList.toggle("dark", wasDark);
  }
});

function appleTheme() {
  const root = document.documentElement,
    theme = root.getAttribute("data-theme-id"),
    style = root.getAttribute("style"),
    dark = root.classList.contains("dark");
  applyThemePalette("apple", "light");
  return {
    [Symbol.dispose]() {
      if (theme === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", theme);
      if (style === null) root.removeAttribute("style");
      else root.setAttribute("style", style);
      root.classList.toggle("dark", dark);
    },
  };
}

it("tracks current and previous cost values with dots and the absolute previous figure", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  const merged = mergeUsageEnvironments(analysisFixture());
  await using screen = await render(
    <UsageProviderChart
      totalOnly
      previous={merged}
      previousWindow={{
        sinceDay: "2026-11-16" as never,
        untilDay: "2026-11-16" as never,
        timeZone: "UTC",
        resolution: "hour",
        sinceTime: analysisHours[0],
        untilTime: "2026-11-16T15:52:00.000Z",
      }}
      providers={["codex", "claude"]}
      days={[]}
      daily={merged.daily}
      hours={analysisHours}
      hourly={merged.hourly}
      metric="cost"
      referenceTime={analysisHours[1]}
      resolution="hour"
      timeZone="UTC"
      hour12={false}
    />,
  );
  await userEvent.hover(screen.getByRole("img", { name: "费用趋势，可悬停查看时段明细" }));
  expect(screen.container.querySelectorAll("[data-usage-hover]")).toHaveLength(2);
  await expect.element(screen.getByText("$6.00 · 前一时段", { exact: true })).toBeVisible();
});

it("draws the cost total as one bar per period in the V9 bar style", async () => {
  using _theme = appleTheme();
  const merged = mergeUsageEnvironments(analysisFixture());
  await using screen = await render(
    <UsageProviderChart
      totalOnly
      chartStyle="bar"
      providers={["codex", "claude"]}
      days={[]}
      daily={merged.daily}
      hours={analysisHours}
      hourly={merged.hourly}
      metric="cost"
      referenceTime={analysisHours[1]}
      resolution="hour"
      timeZone="UTC"
      hour12={false}
    />,
  );
  const bars = screen.container.querySelectorAll("[data-usage-total-bars] rect");
  expect(bars).toHaveLength(analysisHours.length);
  // Bars replace the filled curve rather than drawing on top of it.
  expect(screen.container.querySelector('path[fill="url(#usage-total-fill)"]')).toBeNull();
  for (const bar of bars) {
    expect(Number(bar.getAttribute("x"))).toBeGreaterThanOrEqual(0);
    expect(Number(bar.getAttribute("height"))).toBeGreaterThanOrEqual(0);
  }
});

function V9CostFixture({
  currentCost,
  previousCost,
}: { currentCost?: number; previousCost?: number } = {}) {
  const envs = analysisFixture();
  const merged = mergeUsageEnvironments(envs);
  const [style, setStyle] = useState<"bar" | "area">("bar");
  const [provider, setProvider] = useState<UsageProviderKind | null>(null);
  const [period, setPeriod] = useState<string | null>(null);
  return (
    <V9CostDashboard
      merged={currentCost === undefined ? merged : { ...merged, costUsd: currentCost }}
      previous={previousCost === undefined ? merged : { ...merged, costUsd: previousCost }}
      selectedEnvironments={envs}
      priorEnvironments={envs}
      environmentIds={new Set([EnvironmentId.make("test")])}
      hiddenProviders={new Set()}
      rankedProviders={["codex", "claude"]}
      shownWindow={{
        sinceDay: UsageDay.make("2026-11-16"),
        untilDay: UsageDay.make("2026-11-16"),
        timeZone: "UTC",
        resolution: "hour",
        sinceTime: analysisHours[0],
        untilTime: "2026-11-16T15:52:00.000Z",
      }}
      periods={analysisHours}
      hourly
      formatPeriod={(p) => p.slice(11, 16)}
      windowDays={1}
      periodOptions={[
        { days: 1, label: "24 小时" },
        { days: 7, label: "7 天" },
      ]}
      onSelectWindow={() => {}}
      chartStyle={style}
      onChangeChartStyle={setStyle}
      selectedProvider={provider}
      onSelectProvider={setProvider}
      selectedPeriod={period}
      onSelectPeriod={setPeriod}
      onSelectModel={() => {}}
      heatmapReferenceTime="2026-11-16T16:00:00.000Z"
    />
  );
}

function V9TokensFixture({
  onSelectModel,
  withThroughput = false,
}: {
  readonly onSelectModel: (key: string) => void;
  readonly withThroughput?: boolean;
}) {
  const baseEnvs = analysisFixture();
  const envs = withThroughput
    ? baseEnvs.map((env) =>
        env.summary
          ? {
              ...env,
              summary: {
                ...env.summary,
                throughput: [
                  {
                    provider: "codex" as const,
                    model: "codex-0",
                    outputTokens: 800,
                    modelMs: 10_000,
                    turns: 6,
                  },
                  {
                    provider: "claude" as const,
                    model: "claude-0",
                    outputTokens: 560,
                    modelMs: 10_000,
                    turns: 4,
                  },
                ],
              },
            }
          : env,
      )
    : baseEnvs;
  const merged = mergeUsageEnvironments(envs);
  const [provider, setProvider] = useState<UsageProviderKind | null>(null);
  const [period, setPeriod] = useState<string | null>(null);
  const scoped = scopeUsageEnvironments(envs, new Set(), provider);
  return (
    <V9TokensDashboard
      merged={merged}
      selectedEnvironments={envs}
      environmentIds={new Set([EnvironmentId.make("test")])}
      hiddenProviders={new Set()}
      rankedProviders={["codex", "claude"]}
      periods={analysisHours}
      periodTotals={tokenPeriodTotals(scoped, analysisHours, true)}
      hourly
      formatPeriod={(p) => p.slice(11, 16)}
      windowDays={1}
      periodOptions={[
        { days: 1, label: "24 小时" },
        { days: 7, label: "7 天" },
      ]}
      onSelectWindow={() => {}}
      selectedProvider={provider}
      onSelectProvider={setProvider}
      selectedPeriod={period}
      onSelectPeriod={setPeriod}
      onSelectModel={onSelectModel}
      heatmapReferenceTime="2026-11-16T16:00:00.000Z"
    />
  );
}

it("renders V9 cost page with bar/area toggle, provider drill-down, beUI insight fold, and rank tabs", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  const envs = analysisFixture();
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsageEnvironments(envs),
    environments: envs,
    selectedEnvironments: envs,
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });
  try {
    await using screen = await render(<V9CostFixture />);
    expect(screen.container.querySelector("[data-v9-cost-bars]")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "面积图" }));
    expect(screen.container.querySelector("[data-v9-cost-area]")).not.toBeNull();
    expect(screen.container.querySelector("[data-v9-cost-bars]")).toBeNull();

    // Provider row selection uses neutral surface (data-sel) and dims siblings (data-dim).
    const codexRow = screen.container.querySelector<HTMLButtonElement>('[data-ctv9="prov-row"]')!;
    await userEvent.click(codexRow);
    expect(codexRow.getAttribute("data-sel")).toBe("true");
    expect(
      screen.container.querySelectorAll('[data-ctv9="prov-row"][data-dim="true"]'),
    ).toHaveLength(1);
    await expect.element(screen.getByRole("button", { name: "恢复全量" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "恢复全量" }));
    expect(
      screen.container.querySelectorAll('[data-ctv9="prov-row"][data-dim="true"]'),
    ).toHaveLength(0);

    // beUI insight folds smoothly via data-open toggle.
    const insight = screen.container.querySelector<HTMLElement>('[data-ctv9="beui-insight"]')!;
    expect(insight.getAttribute("data-open")).toBe("true");
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-ctv9="beui-insight-head"]')!,
    );
    expect(insight.getAttribute("data-open")).toBeNull();

    // Ranking tabs switch between model, project, and peak hours.
    await userEvent.click(screen.getByRole("button", { name: "按项目" }));
    expect(
      screen.container.querySelectorAll('[data-ctv9="rank-table"] tbody tr').length,
    ).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "按高峰小时" }));
    expect(screen.container.querySelectorAll('[data-ctv9="rank-table"] tbody tr')).toHaveLength(2);
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("renders V9 tokens page with 3-layer stacked bars, half-ring gauge, 7x24 dot states, and model details", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  const envs = analysisFixture();
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsageEnvironments(envs),
    environments: envs,
    selectedEnvironments: envs,
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });
  const onSelectModel = vi.fn();
  try {
    await using screen = await render(<V9TokensFixture onSelectModel={onSelectModel} />);
    expect(
      screen.container.querySelectorAll("[data-v9-token-bars] [data-ctv9='chart-col-g']"),
    ).toHaveLength(2);
    expect(screen.container.querySelector('[data-ctv9="tok-cache-arc"]')).not.toBeNull();
    expect(screen.container.querySelectorAll('[data-ctv9="io-ratio-bar"]')).toHaveLength(2);
    expect(screen.container.querySelector('[data-hm-state="missing"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-hm-state="zero"]')).not.toBeNull();
    const activeDot = screen.container.querySelector<HTMLButtonElement>('[data-hm-state="active"]');
    expect(activeDot).not.toBeNull();
    expect(activeDot?.tagName).toBe("BUTTON");
    expect(activeDot?.getAttribute("aria-label")).toBeTruthy();
    activeDot?.focus();
    const row = activeDot?.dataset.hmRow;
    const hour = Number(activeDot?.dataset.hmHour ?? "0");
    if (hour < 23) {
      await userEvent.keyboard("{ArrowRight}");
      expect((document.activeElement as HTMLElement | null)?.dataset.hmRow).toBe(row);
      expect((document.activeElement as HTMLElement | null)?.dataset.hmHour).toBe(String(hour + 1));
    }

    const firstModelRow = screen.container.querySelector<HTMLTableRowElement>(
      '[data-ctv9="rank-table"] tbody tr',
    )!;
    await userEvent.click(firstModelRow);
    expect(onSelectModel).toHaveBeenCalledOnce();

    // Without server throughput (legacy server), hero subline omits throughput and rows show "—" with tooltip.
    const subline = screen.container.querySelector("[data-v9-tokens-subline]")!;
    expect(subline.textContent).not.toContain("tok/s");
    expect(subline.textContent).not.toContain("令牌/秒");
    const emptyThroughput = screen.container.querySelectorAll('[data-v9-prov-throughput="empty"]');
    expect(emptyThroughput).toHaveLength(2);
    expect(emptyThroughput[0]?.textContent).toBe("\u2014");
    expect(emptyThroughput[0]?.getAttribute("aria-label")).toBeTruthy();
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("shows overall and per-provider throughput rates on V9 tokens page when server reports throughput", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  const envs = analysisFixture();
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsageEnvironments(envs),
    environments: envs,
    selectedEnvironments: envs,
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });
  try {
    await using screen = await render(<V9TokensFixture onSelectModel={() => {}} withThroughput />);
    // Combined: (800 + 560) / 20s = 68 tok/s.
    const subline = screen.container.querySelector("[data-v9-tokens-subline]")!;
    expect(subline.textContent).toContain("68");
    const provRates = [
      ...screen.container.querySelectorAll<HTMLElement>("[data-v9-prov-throughput]"),
    ].map((el) => el.textContent);
    expect(provRates).toEqual(["80 令牌/秒", "56 令牌/秒"]);
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("updates the hover readouts without aggregating the dashboard again", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  const envs = analysisFixture();
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsageEnvironments(envs),
    environments: envs,
    selectedEnvironments: envs,
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });
  try {
    await using screen = await render(<V9TokensFixture onSelectModel={() => {}} />);
    const readout = screen.container.querySelector<HTMLElement>("[data-usage-readout]")!;
    const idle = readout.textContent;
    const bars = screen.container.querySelectorAll<SVGGElement>(
      "[data-v9-token-bars] [data-ctv9='chart-col-g']",
    );
    const dots = screen.container.querySelectorAll<HTMLElement>('[data-hm-state="active"]');
    const heatmapReadout = screen.container.querySelector<HTMLElement>(
      '[data-ctv9="card-title"] [data-ctv9="card-sub"]',
    )!;
    const peak = heatmapReadout.textContent;
    vi.mocked(mergeUsageEnvironments).mockClear();

    await userEvent.hover(bars[0]!);
    expect(readout.textContent).not.toBe(idle);
    await userEvent.hover(bars[1]!);
    await userEvent.hover(dots[0]!);
    expect(heatmapReadout.textContent).toBe(dots[0]!.getAttribute("aria-label"));
    await userEvent.unhover(dots[0]!);
    expect(mergeUsageEnvironments).not.toHaveBeenCalled();
    expect(heatmapReadout.textContent).toBe(peak);
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("keeps only the charge note when the period costs zero and hides comparisons to a small prior amount", async () => {
  using _locale = testUiLocale("zh-CN");
  using _theme = appleTheme();
  vi.mocked(useUsage).mockReturnValue({
    selectedEnvironments: [],
  } as never);
  await using screen = await render(<V9CostFixture currentCost={0} />);
  expect(screen.container.textContent).toContain("这段时间没有记录到按量费用");
  expect(screen.container.textContent).not.toContain("$0.00");
  await screen.rerender(<V9CostFixture previousCost={0.1} />);
  expect(screen.container.querySelector('[data-ctv9="hero-subline"]')!.textContent).not.toContain(
    "较前",
  );
  await screen.rerender(<V9CostFixture previousCost={1} />);
  expect(screen.container.querySelector('[data-ctv9="hero-subline"]')!.textContent).toContain(
    "较前",
  );
});
