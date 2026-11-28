import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@t3tools/contracts";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";

import { quotaPanelText, type QuotaPanelTranslator } from "../../custom/i18n/quotaPanelText";
import {
  buildResetTimelineEvents,
  formatResetTimelineStamp,
  layoutResetTimelineLabels,
} from "./UsageResetTimeline";

describe("layoutResetTimelineLabels", () => {
  const bounds = { left: 148, width: 916 };

  it("keeps spaced-out reset labels on the top tier", () => {
    const layout = layoutResetTimelineLabels(
      [
        { key: "a", eventX: 220, text: "Thu 16:00 · 5h" },
        { key: "b", eventX: 520, text: "Sat 16:00 · Weekly" },
      ],
      bounds,
    );

    expect(layout.aboveLevels).toBe(1);
    expect(layout.belowLevels).toBe(0);
    expect(layout.items.map((item) => item.tier)).toEqual([0, 0]);
    expect(layout.items.map((item) => item.dy)).toEqual([-13, -13]);
  });

  it("staggers 4 tightly clustered reset dots across distinct non-overlapping tiers", () => {
    const layout = layoutResetTimelineLabels(
      [
        { key: "e1", eventX: 300, text: "Thu 16:00 · Weekly 0" },
        { key: "e2", eventX: 308, text: "Thu 17:00 · Weekly 1" },
        { key: "e3", eventX: 316, text: "Thu 18:00 · Weekly 2" },
        { key: "e4", eventX: 324, text: "Thu 19:00 · Weekly 3" },
      ],
      bounds,
    );

    expect(layout.aboveLevels).toBe(2);
    expect(layout.belowLevels).toBe(2);
    expect(layout.items.map((item) => item.tier)).toEqual([0, 1, 2, 3]);
    expect(new Set(layout.items.map((item) => item.dy)).size).toBe(4);

    // Labels sharing the same vertical dy must never overlap horizontally.
    for (let i = 0; i < layout.items.length; i += 1) {
      for (let j = i + 1; j < layout.items.length; j += 1) {
        const left = layout.items[i]!;
        const right = layout.items[j]!;
        if (left.dy === right.dy) {
          expect(left.spanEnd <= right.spanStart || right.spanEnd <= left.spanStart).toBe(true);
        }
      }
    }
  });

  it("flips labels left near the right edge and still prevents overlaps for clustered points", () => {
    const layout = layoutResetTimelineLabels(
      [
        { key: "r1", eventX: 1020, text: "周三 16:00 · 周限额" },
        { key: "r2", eventX: 1030, text: "周三 17:00 · 5小时" },
        { key: "r3", eventX: 1040, text: "周三 18:00 · 共享池" },
      ],
      bounds,
    );

    expect(layout.items.every((item) => item.right)).toBe(true);
    expect(layout.items.map((item) => item.tier)).toEqual([0, 1, 2]);
    expect(new Set(layout.items.map((item) => item.dy)).size).toBe(3);
  });

  it("flips afternoon labels left so they do not cross into the next day column", () => {
    // Day 3 (Tue) spans [148 + 3*130.86, 148 + 4*130.86] = [540.57, 671.43];
    // 16:09 sits around 67% across Day 3 (~628px), close to Day 4's divider.
    const layout = layoutResetTimelineLabels(
      [{ key: "tue-1609", eventX: 628, text: "周二 16:09 · 本周" }],
      bounds,
    );
    expect(layout.items[0]?.right).toBe(true);
    expect(layout.items[0]?.spanEnd).toBeLessThan(671.43);
  });
});

describe("reset timeline formatting and pooled gap calculation", () => {
  const now = Date.parse("2026-11-28T05:54:00Z");
  const endAt = now + 7 * 86_400_000;
  const zhT: QuotaPanelTranslator = (key, values) => quotaPanelText(key, values, "zh-CN");

  it("always inserts a space between weekday and 24h time in Chinese", () => {
    const formatted = formatResetTimelineStamp(now + 2 * 3_600_000, "zh-CN");
    expect(formatted).toMatch(/^周[一二三四五六日]\s\d{2}:\d{2}$/);
  });

  it("does not report a multi-day pool gap when 1 low account sits inside a healthy multi-account pool", () => {
    const makeCodex = (key: string, weeklyUsed: number, weeklyHoursLeft: number): LimitAccount => ({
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
            resetsAt: new Date(now + 2.25 * 3_600_000).toISOString(),
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: weeklyUsed,
            windowDurationMins: 10080,
            resetsAt: new Date(now + weeklyHoursLeft * 3_600_000).toISOString(),
          },
        ],
      },
    });

    const pool = collectLimitPools(
      [
        makeCodex("a1", 8, 156),
        makeCodex("a2", 10, 155),
        makeCodex("a3", 16, 155),
        makeCodex("a4", 16, 155),
        makeCodex("a5", 16, 156),
        makeCodex("a6", 8, 157),
        makeCodex("a7", 62, 81),
        makeCodex("low", 97, 74),
      ],
      now,
    )[0]!;

    const built = buildResetTimelineEvents(pool, now, endAt, "zh-CN", zhT);
    // Track shows only the 2 key reset nodes (5-hour + weekly) instead of 16 stacked dots.
    expect(built.events).toHaveLength(2);
    expect(built.events.map((e) => e.label)).toEqual(["5 小时内", "本周"]);
    // No pooled gap because the pool still has 71% weekly and 94% 5-hour remaining.
    expect(built.events.filter((e) => e.runOut !== null && e.runOut < e.at)).toEqual([]);
    // Detail list keeps every account's reset within the 7-day range.
    expect(built.detailEvents.length).toBeGreaterThan(2);
  });
});
