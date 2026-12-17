import {
  ProviderInstanceId,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeMagpieQuotaFixture } from "../test-fixtures";
import { buildHttpQuotaSourceUnifiedCard } from "./codexQuotaPoolCards";
import {
  buildQuotaPaceSummary,
  formatNaturalDuration,
  formatNaturalRelativeTime,
  formatQuotaResetPhrase,
  inferWindowPacePercent,
} from "./quotaPaceModel";
import { buildThreadQuotaOverview, type ThreadQuotaOverview } from "./threadQuota";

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
          totalUsableCount: 1,
          canTakeOverCount: 0,
          takeOverCandidateCount: 0,
          unknownCount: 0,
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
          totalUsableCount: 1,
          canTakeOverCount: 0,
          takeOverCandidateCount: 0,
          unknownCount: 0,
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
          totalUsableCount: 1,
          canTakeOverCount: 0,
          takeOverCandidateCount: 0,
          unknownCount: 0,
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
      remainingPercent: 32,
      usedPercent: 68,
      pacePercent: 58,
      overPace: true,
    });
    expect(summary.items[1]).toMatchObject({
      productName: "Codex",
      remainingPercent: 62,
      usedPercent: 38,
      overPace: false,
    });
    expect(summary.items[2]).toMatchObject({
      productName: "Gemini",
      remainingPercent: 78,
      usedPercent: 22,
      overPace: false,
    });
  });

  it("uses the active account and the reset of the window limiting its quota", () => {
    const { providers, now } = makeMagpieQuotaFixture();
    const gemini = providers[1]!;
    const current = {
      ...gemini,
      instanceId: ProviderInstanceId.make("active"),
      usageLimits: {
        checkedAt: gemini.checkedAt,
        windows: [
          {
            id: "3p-5h",
            kind: "session",
            label: "5h",
            usedPercent: 10,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 93,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ] as const,
      },
    };
    const overview = buildThreadQuotaOverview({
      providers: [gemini, current],
      activeSelection: { instanceId: current.instanceId, model: "antigravity/gpt-6.2-sol" },
      now,
    });
    expect(buildQuotaPaceSummary(overview).items[2]).toMatchObject({
      productName: "GPT",
      remainingPercent: 7,
      resetsInMs: 86_400_000,
      pacePercent: 86,
    });
    const missing = buildThreadQuotaOverview({
      providers: [gemini, current],
      activeSelection: { instanceId: current.instanceId, model: "gemini-4-neon" },
      now,
    });
    expect(buildQuotaPaceSummary(missing).items[2]?.remainingPercent).toBeNull();
  });

  it("formats durations, reset phrases, and relative times in natural Chinese", () => {
    expect(inferWindowPacePercent(2.1 * 3_600_000, "session")).toBe(58);
    expect(formatNaturalDuration(74_000, true)).toBe("1 分 14 秒");
    expect(formatNaturalDuration(52_000, true)).toBe("52 秒");
    expect(formatQuotaResetPhrase(null, true)).toBe("");
    expect(formatQuotaResetPhrase(0, true)).toBe("即将重置");
    expect(formatQuotaResetPhrase(2 * 3_600_000, true)).toBe("约 2 小时后重置");
    expect(formatQuotaResetPhrase(25 * 60_000, true)).toBe("约 25 分钟后重置");
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(formatNaturalRelativeTime(now - 20_000, now, true)).toBe("刚刚");
    expect(formatNaturalRelativeTime(now - 18 * 60_000, now, true)).toBe("18 分钟前");
    expect(formatNaturalRelativeTime(now - 26 * 3_600_000, now, true)).toBe("昨天");
  });

  it("infers canonical drivers for HTTP quota sources and prefers live readings over empty cards", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const resetIso = new Date(now + 126 * 60_000).toISOString();
    const sources: UsageLimitSourceSnapshots = [
      {
        id: UsageLimitSourceId.make("glimmer-claude"),
        kind: "http",
        label: "Claude",
        checkedAt: new Date(now).toISOString(),
        accounts: [],
        quotaAccounts: [
          {
            id: "claude-1",
            label: "Claude",
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            windows: [
              { id: "5h", kind: "session", label: "5h", usedPercent: 68, resetsAt: resetIso },
            ],
          },
        ],
      },
      {
        id: UsageLimitSourceId.make("glimmer-codex"),
        kind: "http",
        label: "Codex",
        checkedAt: new Date(now).toISOString(),
        accounts: [],
        quotaAccounts: [
          {
            id: "codex-1",
            label: "主号",
            providerInstanceId: ProviderInstanceId.make("codex"),
            windows: [
              { id: "5h", kind: "session", label: "5h", usedPercent: 32, resetsAt: resetIso },
            ],
          },
          {
            id: "codex-2",
            label: "备用 1",
            providerInstanceId: ProviderInstanceId.make("codex"),
            windows: [
              { id: "5h", kind: "session", label: "5h", usedPercent: 44, resetsAt: resetIso },
            ],
          },
        ],
      },
      {
        id: UsageLimitSourceId.make("glimmer-gemini"),
        kind: "http",
        label: "Gemini",
        checkedAt: new Date(now).toISOString(),
        accounts: [],
        quotaAccounts: [
          {
            id: "gemini-1",
            label: "Gemini",
            providerInstanceId: ProviderInstanceId.make("antigravity"),
            windows: [
              {
                id: "gemini-5h",
                kind: "session",
                label: "5h",
                usedPercent: 22,
                resetsAt: resetIso,
              },
            ],
          },
        ],
      },
    ];

    const overview = buildThreadQuotaOverview({
      providers: [],
      usageLimitSources: sources,
      activeSelection: null,
      now,
    });
    const summary = buildQuotaPaceSummary({
      ...overview,
      cards: [
        {
          id: "empty-claude",
          providerKey: "empty-claude",
          driver: "claudeAgent",
          instanceIds: [],
          title: "Claude",
          shortLabel: "Claude",
          accountCount: 1,
          usableCount: 1,
          totalUsableCount: 1,
          canTakeOverCount: 0,
          takeOverCandidateCount: 0,
          unknownCount: 0,
          isPooled: false,
          isActive: false,
          headlinePercent: null,
          tone: "unavailable",
          soonestResetMs: null,
          statusText: null,
          primaryWindows: [],
          secondaryWindows: [],
        },
        ...overview.cards,
      ],
    });

    expect(summary.hasAnyLiveData).toBe(true);
    expect(summary.items[0]).toMatchObject({
      productName: "Claude",
      usedPercent: 68,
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

    const withoutReset = buildQuotaPaceSummary({
      ...overview,
      cards: overview.cards.map((card) =>
        card.driver !== "codex"
          ? card
          : {
              ...card,
              primaryWindows: [
                ...card.primaryWindows,
                { key: "weekly", label: "Weekly", percent: 40, resetsInMs: null },
              ],
              headlinePercent: 40,
            },
      ),
    });
    expect(withoutReset.items[1]).toMatchObject({
      remainingPercent: 40,
      pacePercent: null,
      resetsInMs: null,
      overPace: false,
    });

    const unifiedCodex = buildHttpQuotaSourceUnifiedCard({
      key: "env:glimmer-codex",
      label: "Codex",
      quotaAccounts: sources[1]!.quotaAccounts ?? [],
      now,
    });
    expect(unifiedCodex.driver).toBe("codex");
    expect(unifiedCodex.accounts).toHaveLength(2);
  });
});
