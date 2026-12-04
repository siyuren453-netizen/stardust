import { testUiLocale } from "../../../test/uiLocale";
import { expect, it } from "vite-plus/test";
import { ProviderDriverKind, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import {
  pooledForecastWindow,
  pooledQuotaForecastState,
  quotaForecast,
  quotaForecastState,
  quotaPlanLabel,
  quotaWindowLabel,
  quotaReadingStale,
  quotaReadingLabel,
  t3LimitWindows,
} from "./usageQuotaPresentation";
const now = Date.parse("2026-11-16T12:00:00Z");
function window(usedPercent: number, elapsed: number): ServerProviderUsageWindow {
  return {
    id: "weekly",
    kind: "weekly",
    label: "Weekly",
    usedPercent,
    windowDurationMins: 1000,
    resetsAt: new Date(now + (1 - elapsed) * 1000 * 60000).toISOString(),
  };
}
it("uses forecast and remaining quota, with no prediction during the first twelve percent", () => {
  using _locale = testUiLocale("zh-CN");
  expect(quotaForecastState([window(51, 0.24)], now)).toBe("early");
  expect(quotaForecastState([window(40, 0.8)], now)).toBe("ample");
  expect(quotaForecastState([window(74, 0.8)], now)).toBe("tight");
  expect(quotaForecastState([window(20, 0.1)], now)).toBe("ample");
  expect(quotaForecastState([window(18, 0.13)], now)).toBe("tight");
  expect(quotaForecastState([window(91, 0.95)], now)).toBe("tight");
});
it("translates compound quota windows without losing the model name", () => {
  using _locale = testUiLocale("zh-CN");
  expect(quotaWindowLabel("Weekly · Fable", true)).toBe("本周 · Fable");
  expect(quotaWindowLabel("Gemini · 5-hour", true)).toBe("Gemini · 5 小时");
  expect(quotaWindowLabel("Claude & GPT (shared) · Weekly", true)).toBe("Claude/GPT 共用 · 本周");
});

it("localizes provider subscription names without changing the brand", () => {
  using _locale = testUiLocale("zh-CN");
  expect(quotaPlanLabel("ChatGPT Business Subscription")).toBe("ChatGPT 商业版订阅");
  expect(quotaPlanLabel("Claude Pro Subscription")).toBe("Claude 专业版订阅");
});

it("rejects stale, missing and failed readings before forecasting", () => {
  using _locale = testUiLocale("zh-CN");
  const current = { checkedAt: new Date(now).toISOString(), windows: [] };
  expect(quotaReadingStale(current, now)).toBe(false);
  expect(quotaReadingStale(current, now + 600_001)).toBe(true);
  expect(quotaReadingStale({ ...current, unavailable: { reason: "probeFailed" } }, now)).toBe(true);
  expect(quotaReadingStale(current, now, false)).toBe(true);
  expect(quotaReadingStale(undefined, now)).toBe(true);
  expect(quotaReadingLabel(current)).toMatch(/^上次读数 \d{2}:\d{2} · 暂不预测$/);
});

it("uses exact elapsed time for one consistent run-out instant, including fractional percentages", () => {
  using _locale = testUiLocale("zh-CN");
  const reading = window(80, 0.1837);
  const forecast = quotaForecast(reading, now);
  expect(forecast.elapsed).toBeCloseTo(0.1837, 12);
  expect(forecast.runOutAt).toBeCloseTo(now + 20 / (80 / (0.1837 * 1000 * 60_000)), 0);
  expect(forecast.projected).toBeCloseTo(80 / 0.1837, 10);
  expect(quotaForecast(window(20, 0.12), now).runOutAt).toBeNull();
  expect(
    quotaForecast({ ...reading, resetsAt: new Date(now).toISOString() }, now).runOutAt,
  ).toBeNull();
  expect(quotaForecast({ ...reading, windowDurationMins: undefined }, now).runOutAt).toBeNull();
});

it("evaluates multi-account pools by aggregated pool window instead of a single low account", () => {
  const makeAccount = (
    key: string,
    weeklyUsed: number,
    weeklyRemainingHours: number,
  ): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make("codex"),
    displayName: `Codex · ${key} (Business · Fast)`,
    email: `${key}@example.invalid`,
    plan: "ChatGPT Business Subscription",
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 6,
          windowDurationMins: 300,
          resetsAt: new Date(now + 136 * 60_000).toISOString(),
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: weeklyUsed,
          windowDurationMins: 10080,
          resetsAt: new Date(now + weeklyRemainingHours * 3_600_000).toISOString(),
        },
      ],
    },
  });

  // 7 healthy accounts + 1 low account (3% remaining, resets in 3d 2h) => pool has ~71% remaining.
  const healthyPool = collectLimitPools(
    [
      makeAccount("a1", 8, 156),
      makeAccount("a2", 10, 155),
      makeAccount("a3", 16, 155),
      makeAccount("a4", 16, 155),
      makeAccount("a5", 16, 156),
      makeAccount("a6", 8, 157),
      makeAccount("a7", 62, 81),
      makeAccount("low", 97, 74),
    ],
    now,
  )[0]!;
  const healthyGroups = t3LimitWindows(healthyPool);
  expect(pooledQuotaForecastState(healthyGroups, now)).toBe("ample");
  const weeklyForecastWindow = pooledForecastWindow(
    healthyGroups.find((g) => g.kind === "weekly")!,
    now,
  )!;
  expect(weeklyForecastWindow.usedPercent).toBe(29);
  expect(quotaForecast(weeklyForecastWindow, now).runOutAt).toBeGreaterThan(
    Date.parse(weeklyForecastWindow.resetsAt!),
  );

  // When every account in the pool is heavily used, the pool still flags "early".
  const depletedPool = collectLimitPools(
    [makeAccount("b1", 85, 72), makeAccount("b2", 85, 72)],
    now,
  )[0]!;
  expect(pooledQuotaForecastState(t3LimitWindows(depletedPool), now)).toBe("early");
});

it("translates quota windows expressed in days", () => {
  expect(quotaWindowLabel("7 days", true)).toBe("7 天");
  expect(quotaWindowLabel("Gemini · 30-day", true)).toBe("Gemini · 30 天");
  expect(quotaWindowLabel("7 days", false)).toBe("7 days");
});
