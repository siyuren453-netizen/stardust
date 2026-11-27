import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

import {
  buildContextTokenSlices,
  classifyQuotaWindowBucket,
  computeContextLiquidState,
  formatCompactEta,
  predictQuotaDepletion,
  resolveContextLiquidLevel,
  selectPrimaryQuotaWindows,
} from "./contextLiquid.logic";

function makeSnapshot(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 0,
    totalProcessedTokens: null,
    maxTokens: 200_000,
    remainingTokens: 200_000,
    usedPercentage: 0,
    remainingPercentage: 100,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    reasoningOutputTokens: null,
    lastUsedTokens: null,
    lastInputTokens: null,
    lastCachedInputTokens: null,
    lastOutputTokens: null,
    lastReasoningOutputTokens: null,
    toolUses: null,
    durationMs: null,
    compactsAutomatically: true,
    autoCompactThreshold: null,
    cost: null,
    updatedAt: "2026-11-27T12:00:00.000Z",
    ...overrides,
  };
}

describe("resolveContextLiquidLevel", () => {
  it("classifies normal, warning (75%+), and danger (90%+) thresholds accurately", () => {
    expect(resolveContextLiquidLevel(null)).toBe("normal");
    expect(resolveContextLiquidLevel(0)).toBe("normal");
    expect(resolveContextLiquidLevel(74.9)).toBe("normal");
    expect(resolveContextLiquidLevel(75)).toBe("warning");
    expect(resolveContextLiquidLevel(89.9)).toBe("warning");
    expect(resolveContextLiquidLevel(90)).toBe("danger");
    expect(resolveContextLiquidLevel(100)).toBe("danger");
  });
});

describe("buildContextTokenSlices & computeContextLiquidState", () => {
  it("splits cached input, fresh input, output, and reasoning slices with cache hit rate", () => {
    const state = computeContextLiquidState({
      contextWindow: makeSnapshot({
        usedTokens: 160_000,
        maxTokens: 200_000,
        usedPercentage: 80,
        inputTokens: 120_000,
        cachedInputTokens: 90_000,
        outputTokens: 40_000,
        reasoningOutputTokens: 15_000,
        autoCompactThreshold: 170_000,
      }),
    });

    expect(state.hasData).toBe(true);
    expect(state.usedPercent).toBe(80);
    expect(state.level).toBe("warning");
    expect(state.remainingTokens).toBe(40_000);
    expect(state.cacheHitPercent).toBe(75);
    expect(state.autoCompactThreshold).toBe(170_000);
    expect(state.slices.map((slice) => [slice.kind, slice.tokens])).toEqual([
      ["cachedInput", 90_000],
      ["freshInput", 30_000],
      ["output", 25_000],
      ["reasoning", 15_000],
    ]);
    expect(state.slices[0]?.shareOfMax).toBe(45);
  });

  it("clamps overflowed token counts to 100% danger and falls back cleanly when snapshot is absent", () => {
    const overflow = computeContextLiquidState({
      contextWindow: makeSnapshot({
        usedTokens: 250_000,
        maxTokens: 200_000,
      }),
    });
    expect(overflow.usedPercent).toBe(100);
    expect(overflow.remainingTokens).toBe(0);
    expect(overflow.level).toBe("danger");

    const fallback = computeContextLiquidState({
      contextWindow: null,
      fallbackInputTokens: 500,
      fallbackCachedInputTokens: 400,
      fallbackOutputTokens: 300,
      fallbackCacheHitRate: 0.8,
    });
    expect(fallback.hasData).toBe(true);
    expect(fallback.usedTokens).toBe(800);
    expect(fallback.maxTokens).toBeNull();
    expect(fallback.usedPercent).toBeNull();
    expect(fallback.visualFillPercent).toBe(28);
    expect(fallback.cacheHitPercent).toBe(80);
    expect(fallback.slices.map((slice) => [slice.kind, slice.tokens])).toEqual([
      ["cachedInput", 400],
      ["freshInput", 100],
      ["output", 300],
    ]);
  });

  it("returns empty slices when all token breakdowns are zero or missing", () => {
    expect(
      buildContextTokenSlices({
        inputTokens: null,
        cachedInputTokens: null,
        outputTokens: null,
        reasoningOutputTokens: null,
        usedTokens: 0,
        maxTokens: 200_000,
      }),
    ).toEqual([]);
  });
});

describe("predictQuotaDepletion", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");

  it("predicts linear depletion before reset for a fast-burning 5h session window", () => {
    // 5h window (300m): 1h elapsed, 4h remaining, 50% used -> 50%/h -> depletes in 1h (< 4h).
    const prediction = predictQuotaDepletion(
      {
        id: "five_hour",
        kind: "session",
        label: "5h limit",
        usedPercent: 50,
        windowDurationMins: 300,
        resetsAt: new Date(now + 4 * 3_600_000).toISOString(),
      },
      now,
    );

    expect(prediction.bucket).toBe("five_hour");
    expect(prediction.status).toBe("at_risk");
    expect(prediction.remainingPercent).toBe(50);
    expect(prediction.depletesBeforeReset).toBe(true);
    expect(prediction.depletesInMs).toBe(3_600_000);
    expect(prediction.burnRatePerHour).toBeCloseTo(50, 4);
    expect(prediction.projectedEndPercent).toBe(250);
  });

  it("predicts safe trajectory for a slow-burning 5h session window", () => {
    // 5h window: 2h elapsed, 3h remaining, 10% used -> 5%/h -> needs 18h (> 3h).
    const prediction = predictQuotaDepletion(
      {
        id: "primary",
        kind: "session",
        label: "Session",
        usedPercent: 10,
        windowDurationMins: 300,
        resetsAt: new Date(now + 3 * 3_600_000).toISOString(),
      },
      now,
    );

    expect(prediction.status).toBe("safe");
    expect(prediction.depletesBeforeReset).toBe(false);
    expect(prediction.projectedEndPercent).toBe(25);
  });

  it("predicts linear depletion for a 7-day weekly window even when duration is inferred from kind", () => {
    // Weekly window (7d): 2d elapsed, 5d remaining, 60% used -> depletes in 1.333d (< 5d).
    const prediction = predictQuotaDepletion(
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 60,
        resetsAt: new Date(now + 5 * 24 * 3_600_000).toISOString(),
      },
      now,
    );

    expect(prediction.bucket).toBe("weekly");
    expect(prediction.status).toBe("at_risk");
    expect(prediction.depletesBeforeReset).toBe(true);
    expect(prediction.depletesInMs).toBe(Math.round((40 / 60) * 2 * 24 * 3_600_000));
    expect(prediction.projectedEndPercent).toBe(210);
  });

  it("handles exhausted, resetting, and insufficient data edge cases cleanly", () => {
    const exhausted = predictQuotaDepletion(
      {
        id: "five_hour",
        kind: "session",
        usedPercent: 100,
        resetsAt: new Date(now + 3_600_000).toISOString(),
      },
      now,
    );
    expect(exhausted.status).toBe("exhausted");
    expect(exhausted.remainingPercent).toBe(0);
    expect(exhausted.depletesInMs).toBe(0);

    const resetting = predictQuotaDepletion(
      {
        id: "five_hour",
        kind: "session",
        usedPercent: 40,
        resetsAt: new Date(now - 1_000).toISOString(),
      },
      now,
    );
    expect(resetting.status).toBe("resetting");
    expect(resetting.depletesBeforeReset).toBe(false);

    const zeroUsage = predictQuotaDepletion(
      {
        id: "five_hour",
        kind: "session",
        usedPercent: 0,
        resetsAt: new Date(now + 2 * 3_600_000).toISOString(),
      },
      now,
    );
    expect(zeroUsage.status).toBe("insufficient_data");

    const missingReset = predictQuotaDepletion(
      {
        id: "weekly",
        kind: "weekly",
        usedPercent: 45,
      },
      now,
    );
    expect(missingReset.status).toBe("insufficient_data");
  });

  it("selects primary 5h and weekly windows and formats ETAs in both locales", () => {
    expect(classifyQuotaWindowBucket({ id: "primary", windowDurationMins: 300 })).toBe("five_hour");
    expect(classifyQuotaWindowBucket({ id: "secondary", windowDurationMins: 10_080 })).toBe(
      "weekly",
    );

    const picked = selectPrimaryQuotaWindows([
      { id: "monthly", kind: "monthly" as const, label: "Monthly" },
      { id: "seven_day", kind: "weekly" as const, label: "Weekly" },
      { id: "five_hour", kind: "session" as const, label: "5h" },
    ]);
    expect(picked.map((w) => w.id)).toEqual(["five_hour", "seven_day"]);

    expect(formatCompactEta(42 * 60_000, "zh-CN")).toBe("42 分钟");
    expect(formatCompactEta(135 * 60_000, "zh-CN")).toBe("2 小时 15 分");
    expect(formatCompactEta((2 * 24 + 3) * 3_600_000, "zh-CN")).toBe("2 天 3 小时");
    expect(formatCompactEta(42 * 60_000, "en")).toBe("42m");
    expect(formatCompactEta(135 * 60_000, "en")).toBe("2h 15m");
    expect(formatCompactEta((2 * 24 + 3) * 3_600_000, "en")).toBe("2d 3h");
  });
});
