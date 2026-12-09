import { describe, expect, it } from "vite-plus/test";

import {
  buildQuotaPaceSummary,
  formatNaturalDuration,
  formatNaturalRelativeTime,
  formatQuotaResetPhrase,
  inferWindowPacePercent,
} from "./quotaPaceModel";
import type { ThreadQuotaOverview } from "./threadQuota";

const EMPTY_OVERVIEW: ThreadQuotaOverview = {
  activeCard: null,
  cards: [],
  byProviderKey: new Map(),
  pillLabel: "",
  pillPercent: null,
  pillTone: "unavailable",
  hasAnyQuotaData: false,
};

describe("quotaPaceModel", () => {
  it("always returns all three canonical providers even when no live quota data exists yet", () => {
    const summary = buildQuotaPaceSummary(EMPTY_OVERVIEW);
    expect(summary.hasAnyLiveData).toBe(false);
    expect(summary.items.map((item) => item.productName)).toEqual(["Claude", "Codex", "Gemini"]);
    expect(summary.items.every((item) => item.usedPercent === null)).toBe(true);
  });

  it("computes used percent, elapsed time pace, and marks over-pace providers", () => {
    const overview: ThreadQuotaOverview = {
      ...EMPTY_OVERVIEW,
      hasAnyQuotaData: true,
      cards: [
        {
          id: "claude",
          providerKey: "claude",
          driver: "claudeAgent",
          instanceIds: [],
          title: "Claude",
          shortLabel: "Claude",
          accountCount: 1,
          usableCount: 1,
          isPooled: false,
          isActive: true,
          headlinePercent: 32, // 68% used
          tone: "warning",
          soonestResetMs: 2.1 * 3_600_000, // ~58% of 5h elapsed
          statusText: null,
          primaryWindows: [
            { key: "session:five_hour", label: "5h", percent: 32, resetsInMs: 2.1 * 3_600_000 },
          ],
          secondaryWindows: [],
        },
        {
          id: "codex",
          providerKey: "codex",
          driver: "codex",
          instanceIds: [],
          title: "Codex",
          shortLabel: "Codex",
          accountCount: 1,
          usableCount: 1,
          isPooled: false,
          isActive: false,
          headlinePercent: 62, // 38% used
          tone: "healthy",
          soonestResetMs: 2.1 * 3_600_000,
          statusText: null,
          primaryWindows: [
            { key: "session:primary", label: "5h", percent: 62, resetsInMs: 2.1 * 3_600_000 },
          ],
          secondaryWindows: [],
        },
        {
          id: "gemini",
          providerKey: "antigravity",
          driver: "antigravity",
          instanceIds: [],
          title: "Gemini",
          shortLabel: "Gemini",
          accountCount: 1,
          usableCount: 1,
          isPooled: false,
          isActive: false,
          headlinePercent: 78, // 22% used
          tone: "healthy",
          soonestResetMs: 2.1 * 3_600_000,
          statusText: null,
          primaryWindows: [
            { key: "session:gemini", label: "5h", percent: 78, resetsInMs: 2.1 * 3_600_000 },
          ],
          secondaryWindows: [],
        },
      ],
    };

    const summary = buildQuotaPaceSummary(overview);
    expect(summary.hasAnyLiveData).toBe(true);
    expect(summary.referencePacePercent).toBe(58);
    expect(summary.items[0]).toMatchObject({
      productName: "Claude",
      usedPercent: 68,
      pacePercent: 58,
      overPace: true,
    });
    expect(summary.items[1]).toMatchObject({
      productName: "Codex",
      usedPercent: 38,
      overPace: false,
    });
    expect(summary.items[2]).toMatchObject({
      productName: "Gemini",
      usedPercent: 22,
      overPace: false,
    });
  });

  it("formats durations, reset phrases, and relative times in natural Chinese", () => {
    expect(inferWindowPacePercent(2.1 * 3_600_000, "session")).toBe(58);
    expect(formatNaturalDuration(74_000, true)).toBe("1 分 14 秒");
    expect(formatNaturalDuration(52_000, true)).toBe("52 秒");
    expect(formatQuotaResetPhrase(2 * 3_600_000, true)).toBe("约 2 小时后重置");
    expect(formatQuotaResetPhrase(25 * 60_000, true)).toBe("约 25 分钟后重置");
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(formatNaturalRelativeTime(now - 20_000, now, true)).toBe("刚刚");
    expect(formatNaturalRelativeTime(now - 18 * 60_000, now, true)).toBe("18 分钟前");
    expect(formatNaturalRelativeTime(now - 26 * 3_600_000, now, true)).toBe("昨天");
  });
});
