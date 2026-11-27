import { describe, expect, it } from "vite-plus/test";

import { layoutResetTimelineLabels } from "./UsageResetTimeline";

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
});
