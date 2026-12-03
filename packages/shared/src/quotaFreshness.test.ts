import { describe, expect, it } from "vite-plus/test";
import { quotaReadingStale } from "./quotaFreshness.ts";

describe("quota reading age", () => {
  it("applies the consumer's time limit using the real clock", () => {
    const checkedAt = "2026-01-01T00:00:00.000Z";
    const checked = Date.parse(checkedAt);
    const limits = { checkedAt, windows: [] };
    const maxAgeMs = 30 * 60_000;
    expect(quotaReadingStale(limits, checked + maxAgeMs, true, false, maxAgeMs)).toBe(false);
    expect(quotaReadingStale(limits, checked + maxAgeMs + 1, true, false, maxAgeMs)).toBe(true);
    expect(quotaReadingStale(limits, checked, false, false, maxAgeMs)).toBe(true);
  });
});
