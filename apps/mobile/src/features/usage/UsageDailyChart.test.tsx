import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import type { DailyTotals } from "@t3tools/shared/usageMerge";

const { pressableHandlers } = vi.hoisted(() => ({
  pressableHandlers: new Map<string, () => void>(),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(() => Promise.resolve()),
}));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    testID,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    accessibilityLabel?: string;
  }) => {
    if (testID && onPress) pressableHandlers.set(testID, onPress);
    return (
      <button data-testid={testID} aria-label={accessibilityLabel}>
        {children}
      </button>
    );
  },
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string, vars?: Record<string, unknown>) =>
    vars ? text.replace(/\{(\w+)\}/g, (_match, key: string) => String(vars[key] ?? "")) : text,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../i18n/I18nProvider", () => ({
  useFormattingLocale: () => "en-US",
}));
vi.mock("./usageProviders", () => ({
  PROVIDER_ORDER: ["codex", "claude"] as const,
  PROVIDER_LABEL: { codex: "Codex", claude: "Claude Code" },
  useProviderColors: () => ({ codex: "#2563EB", claude: "#D97706" }),
}));

import { buildChartDays } from "./usageChartData";
import {
  toggleUsageChartSelectedDay,
  UsageDailyChart,
  UsageDailyChartDetailCard,
} from "./UsageDailyChart";

describe("UsageDailyChart", () => {
  const daily: readonly DailyTotals[] = [
    {
      day: "2026-12-20",
      totalTokens: 5000,
      costUsd: 2,
      byProvider: new Map([
        [
          "claude",
          {
            totalTokens: 5000,
            costUsd: 2,
          },
        ],
      ]),
    },
    {
      day: "2026-12-21",
      totalTokens: 10000,
      costUsd: 4,
      byProvider: new Map([
        [
          "codex",
          {
            totalTokens: 7000,
            costUsd: 2.5,
          },
        ],
        [
          "claude",
          {
            totalTokens: 3000,
            costUsd: 1.5,
          },
        ],
      ]),
    },
  ];

  it("renders a midpoint reference tick and interactive day bars", () => {
    pressableHandlers.clear();
    const html = renderToStaticMarkup(
      <UsageDailyChart
        days={["2026-12-20", "2026-12-21", "2026-12-22"]}
        daily={daily}
        metric="cost"
        height={120}
      />,
    );

    // Midpoint reference tick label (peak $4.00 -> $2.00)
    expect(html).toContain("$2.00");
    expect(html).not.toContain('data-testid="usage-daily-chart-detail"');
    expect(html).toContain('data-testid="usage-daily-bar-2026-12-20"');
    expect(html).toContain('data-testid="usage-daily-bar-2026-12-21"');
    expect(html).toContain('data-testid="usage-daily-bar-2026-12-22"');
    expect(pressableHandlers.has("usage-daily-bar-2026-12-21")).toBe(true);
  });

  it("toggles day selection and renders per-day provider breakdowns and empty states", () => {
    expect(toggleUsageChartSelectedDay(null, "2026-12-21")).toBe("2026-12-21");
    expect(toggleUsageChartSelectedDay("2026-12-21", "2026-12-21")).toBeNull();
    expect(toggleUsageChartSelectedDay("2026-12-21", "2026-12-22")).toBe("2026-12-22");

    const chartDays = buildChartDays(["2026-12-20", "2026-12-21", "2026-12-22"], daily, "cost");
    const busyDayHtml = renderToStaticMarkup(
      <UsageDailyChartDetailCard selectedDay={chartDays[1]!} periodLabel="Dec 21" metric="cost" />,
    );
    expect(busyDayHtml).toContain("Dec 21");
    expect(busyDayHtml).toContain("$4.00");
    expect(busyDayHtml).toContain("Codex");
    expect(busyDayHtml).toContain("$2.50");
    expect(busyDayHtml).toContain("Claude Code");
    expect(busyDayHtml).toContain("$1.50");

    const emptyDayHtml = renderToStaticMarkup(
      <UsageDailyChartDetailCard selectedDay={chartDays[2]!} periodLabel="Dec 22" metric="cost" />,
    );
    expect(emptyDayHtml).toContain("No usage recorded");
  });
});
