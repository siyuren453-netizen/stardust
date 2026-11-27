import { describe, expect, it } from "vite-plus/test";

import { applyUsageLimitsUpdate, resolveUsageLimitsAfterProbe } from "./usageLimits.ts";

const checkedAt = "2026-09-03T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  windowDurationMins: 10_080,
} as const;
const published = { checkedAt, windows: [session, weekly] };

describe("applyUsageLimitsUpdate", () => {
  it("publishes access changes without windows and keeps their observation time across window updates", () => {
    const denied = applyUsageLimitsUpdate({
      previous: published,
      checkedAt,
      update: { windows: [], access: "creditsDepleted", canUseCredits: false },
    });
    expect(denied?.access).toEqual({ status: "creditsDepleted", checkedAt });
    const nextCheck = "2026-09-03T12:00:05.000Z";
    const windowsOnly = applyUsageLimitsUpdate({
      previous: denied,
      checkedAt: nextCheck,
      update: { windows: [{ ...session, usedPercent: 5 }] },
    });
    expect(windowsOnly?.access).toEqual(denied?.access);
    const recovered = applyUsageLimitsUpdate({
      previous: windowsOnly,
      checkedAt: nextCheck,
      update: { windows: [], access: "allowed", canUseCredits: true },
    });
    expect(recovered?.access).toEqual({ status: "allowed", checkedAt: nextCheck });
    expect(recovered?.canUseCredits).toBe(true);
    expect(recovered?.windows).toEqual(windowsOnly?.windows);
  });
  it("returns the published object itself when no window moved", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [
          { ...weekly },
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        ],
      },
    });
    expect(next).toBe(published);
    const scoped = { checkedAt, windows: [{ ...weekly, modelIds: ["opencode/a"] }] };
    const providerScoped = { checkedAt, windows: [{ ...weekly, providerIds: ["opencode"] }] };
    expect(
      applyUsageLimitsUpdate({
        previous: providerScoped,
        checkedAt,
        update: { windows: [{ ...weekly, providerIds: ["console-custom"] }] },
      })?.windows[0]?.providerIds,
    ).toEqual(["console-custom"]);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/a"] }] },
      }),
    ).toBe(scoped);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/b"] }] },
      })?.windows[0]?.modelIds,
    ).toEqual(["opencode/b"]);
  });

  it("upserts by id and keeps the reset a percent-only update omits", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 55 }],
      },
    });
    expect(next).not.toBe(published);
    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [{ ...session, usedPercent: 55 }, weekly],
    });
  });

  it("leaves an unsupported account and an empty update alone", () => {
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(
      applyUsageLimitsUpdate({ previous: unsupported, checkedAt, update: { windows: [session] } }),
    ).toBe(unsupported);
    expect(
      applyUsageLimitsUpdate({ previous: published, checkedAt, update: { windows: [] } }),
    ).toBe(published);
  });

  it("marks a first sparse update as unavailable", () => {
    expect(
      applyUsageLimitsUpdate({ previous: undefined, checkedAt, update: { windows: [weekly] } }),
    ).toEqual({ checkedAt, windows: [weekly], unavailable: { reason: "probeFailed" } });
  });

  it("preserves reset credits and a $0 cap when a streamed window update changes usage", () => {
    const resetCredits = { availableCount: 2, nextExpiresAt: "2026-10-01T00:00:00.000Z" };
    const next = applyUsageLimitsUpdate({
      previous: { ...published, resetCredits, zeroSpendCap: true },
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: { windows: [{ ...session, usedPercent: 55 }] },
    });

    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [{ ...session, usedPercent: 55 }, weekly],
      resetCredits,
      zeroSpendCap: true,
    });
  });
});

describe("resolveUsageLimitsAfterProbe", () => {
  it("keeps the last explicit access signal when a newer probe only reports windows", () => {
    const denied = { status: "creditsDepleted", checkedAt } as const;
    const later = "2026-09-03T12:00:05.000Z";
    const next = { checkedAt: later, windows: [{ ...session, usedPercent: 5 }] };
    expect(
      resolveUsageLimitsAfterProbe({ published: { ...published, access: denied }, probed: next }),
    ).toEqual({ ...next, access: denied });
  });
  it("uses read order for windows while taking metadata from the successful probe", () => {
    const live = {
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 95 },
        { ...weekly, usedPercent: 70 },
      ],
      resetCredits: { availableCount: 2 },
      externalUsage: { label: "Old dashboard", url: "https://example.com/old" },
    };
    const probed = {
      ...published,
      windows: [{ ...session, usedPercent: 0 }],
      resetCredits: { availableCount: 1 },
      externalUsage: { label: "Usage dashboard", url: "https://example.com/usage" },
    };

    expect(resolveUsageLimitsAfterProbe({ published: live, probed })).toEqual({
      ...probed,
      checkedAt: live.checkedAt,
      windows: live.windows,
    });

    const sameTime = { ...probed, checkedAt: live.checkedAt };
    const newer = { ...probed, checkedAt: "2026-09-03T12:00:06.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: sameTime })).toEqual(sameTime);
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: newer })).toEqual(newer);
  });

  it("keeps the last good windows through a failed probe but not an unsupported one", () => {
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(resolveUsageLimitsAfterProbe({ published, probed: failed })).toBe(published);
    expect(resolveUsageLimitsAfterProbe({ published, probed: unsupported })).toBe(unsupported);
    expect(resolveUsageLimitsAfterProbe({ published: undefined, probed: failed })).toBe(failed);
  });
});

describe("verified live readings", () => {
  const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };

  it("clears a probe failure when a verified reading arrives", () => {
    const next = applyUsageLimitsUpdate({
      previous: failed,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: { windows: [session, weekly] },
      verified: true,
    });
    expect(next).toEqual({ checkedAt: "2026-09-03T12:00:05.000Z", windows: [session, weekly] });
  });

  it("marks a first verified reading as readable, unlike a sparse unverified one", () => {
    expect(
      applyUsageLimitsUpdate({
        previous: undefined,
        checkedAt,
        update: { windows: [weekly] },
        verified: true,
      }),
    ).toEqual({ checkedAt, windows: [weekly] });
  });

  it("refreshes the reading time for unchanged verified values at most once a minute", () => {
    const soon = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:30.000Z",
      update: { windows: [session, weekly] },
      verified: true,
    });
    expect(soon).toBe(published);
    const later = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:01:00.000Z",
      update: { windows: [session, weekly] },
      verified: true,
    });
    expect(later).toEqual({ checkedAt: "2026-09-03T12:01:00.000Z", windows: [session, weekly] });
  });

  it("keeps an unsupported account untouched even for verified readings", () => {
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(
      applyUsageLimitsUpdate({
        previous: unsupported,
        checkedAt,
        update: { windows: [session] },
        verified: true,
      }),
    ).toBe(unsupported);
  });
});
