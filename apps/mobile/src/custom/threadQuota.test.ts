import { describe, expect, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";

import { makeMagpieQuotaFixture } from "../test-fixtures";
import { magpieQuotaSummary } from "@t3tools/shared/usageLimits";
import { CODEX_QUOTA_POOL_GROUP_KEY } from "./codexQuotaPool";
import {
  buildThreadQuotaOverview,
  formatCompactProviderQuotaDetail,
  normalizeEffectiveQuotaWindows,
} from "./threadQuota";
import { codexQuotaPoolText } from "./codexQuotaPoolText";

const NOW = Date.parse("2026-11-29T18:00:00.000Z");
const FUTURE_5H = "2026-11-29T21:00:00.000Z";
const FUTURE_WEEK = "2026-12-03T18:00:00.000Z";

function makeProvider(
  overrides: Omit<Partial<ServerProvider>, "instanceId" | "driver"> & {
    readonly instanceId: string;
    readonly driver: string;
  },
): ServerProvider {
  const { instanceId, driver, ...rest } = overrides;
  return {
    displayName: overrides.displayName ?? driver,
    enabled: overrides.enabled ?? true,
    installed: overrides.installed ?? true,
    availability: overrides.availability ?? "available",
    auth: overrides.auth ?? { status: "authenticated" },
    models: overrides.models ?? [],
    slashCommands: [],
    skills: [],
    ...rest,
    instanceId: ProviderInstanceId.make(instanceId),
    driver: driver as ServerProvider["driver"],
  } as ServerProvider;
}

describe("threadQuota", () => {
  it("localizes the quota pill label through the quota copy resolver", () => {
    const provider = makeProvider({
      instanceId: "codex-label",
      driver: "codex",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [{ id: "session", kind: "session", label: "5h", usedPercent: 40 }],
      },
    });
    expect(
      buildThreadQuotaOverview({
        providers: [provider],
        activeSelection: { instanceId: provider.instanceId, model: "gpt-6.2-sol" },
        now: NOW,
        t: (key, values) => codexQuotaPoolText(key, values, "en-US"),
      }).pillLabel,
    ).toBe("Allowance 60%");
  });
  it("suppresses Antigravity 3p-5h 100% when 3p-weekly is exhausted and reports Gemini bottleneck on Gemini models", () => {
    const windows: ServerProviderUsageWindow[] = [
      { id: "3p-5h", kind: "session", label: "Claude & GPT (shared) · 5-hour", usedPercent: 0 },
      {
        id: "gemini-5h",
        kind: "session",
        label: "Gemini · 5-hour",
        usedPercent: 2.16,
        resetsAt: FUTURE_5H,
      },
      {
        id: "3p-weekly",
        kind: "weekly",
        label: "Claude & GPT (shared) · Weekly",
        usedPercent: 100,
        resetsAt: FUTURE_WEEK,
      },
      {
        id: "gemini-weekly",
        kind: "weekly",
        label: "Gemini · Weekly",
        usedPercent: 41.54,
        resetsAt: FUTURE_WEEK,
      },
    ];

    const normalized = normalizeEffectiveQuotaWindows("antigravity", windows, NOW);
    const byId = new Map(normalized.map((item) => [item.id, item]));
    expect(byId.get("3p-5h")?.remainingPercent).toBe(0);
    expect(byId.get("3p-5h")?.exhausted).toBe(true);
    expect(byId.get("gemini-5h")?.remainingPercent).toBe(98);
    expect(byId.get("gemini-weekly")?.remainingPercent).toBe(58);

    const agyProvider = makeProvider({
      instanceId: "antigravity",
      driver: "antigravity",
      displayName: "Antigravity",
      usageLimits: { checkedAt: new Date(NOW).toISOString(), windows },
    });

    const geminiOverview = buildThreadQuotaOverview({
      providers: [agyProvider],
      activeSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      },
      now: NOW,
    });

    expect(geminiOverview.activeCard?.headlinePercent).toBe(58);
    expect(geminiOverview.pillLabel).toBe("额度 58%");
    expect(geminiOverview.activeCard?.primaryWindows.map((w) => w.percent)).toEqual([98, 58]);
    expect(geminiOverview.activeCard?.secondaryWindows.map((w) => w.percent)).toEqual([0, 0]);

    const claudeOnAgyOverview = buildThreadQuotaOverview({
      providers: [agyProvider],
      activeSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "claude-opus-5-5",
      },
      now: NOW,
    });
    expect(claudeOnAgyOverview.activeCard?.headlinePercent).toBe(0);
    expect(claudeOnAgyOverview.pillLabel).toBe("额度 0%");
    expect(claudeOnAgyOverview.pillTone).toBe("critical");
    expect(claudeOnAgyOverview.activeCard?.title).toContain("Claude");
    expect(claudeOnAgyOverview.activeCard?.title).not.toContain("Gemini");
  });

  it.each([
    ["antigravity/gpt-6.2-sol", "GPT", "gemini-weekly"],
    ["gemini-4-neon", "Gemini", "3p-weekly"],
  ])("does not borrow other model limits when %s is missing", (model, product, id) => {
    const provider = makeProvider({
      instanceId: "antigravity",
      driver: "antigravity",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [{ id, kind: "weekly", label: "Weekly", usedPercent: 20 }],
      },
    });
    const overview = buildThreadQuotaOverview({
      providers: [provider],
      activeSelection: { instanceId: provider.instanceId, model },
      now: NOW,
    });
    expect(overview.activeCard).toMatchObject({
      shortLabel: product,
      headlinePercent: null,
      primaryWindows: [],
      secondaryWindows: [{ percent: 80 }],
    });
    expect(overview.hasAnyQuotaData).toBe(true);
    expect(overview.pillPercent).toBeNull();
  });

  it.each(["http", "cliproxy"] as const)("selects the same Antigravity share from %s", (kind) => {
    const driver = ProviderDriverKind.make("antigravity");
    const instanceId = ProviderInstanceId.make("antigravity");
    const checkedAt = new Date(NOW).toISOString();
    const windows: ServerProviderUsageWindow[] = [
      { id: "gemini-weekly", kind: "weekly", label: "Gemini", usedPercent: 15 },
      { id: "3p-weekly", kind: "weekly", label: "Claude & GPT", usedPercent: 90 },
    ];
    const overview = buildThreadQuotaOverview({
      providers: [makeProvider({ instanceId, driver })],
      activeSelection: { instanceId, model: "antigravity/claude-opus-5-5" },
      usageLimitSources: [
        {
          id: UsageLimitSourceId.make("source"),
          kind,
          checkedAt,
          label: "Account",
          accounts:
            kind === "http" ? [] : [{ id: "login", driver, usageLimits: { checkedAt, windows } }],
          quotaAccounts:
            kind === "http"
              ? [{ id: "login", label: "Account", providerInstanceId: instanceId, windows }]
              : [],
        },
      ],
      now: NOW,
    });
    expect(overview.activeCard).toMatchObject({
      shortLabel: "Claude",
      headlinePercent: 10,
      primaryWindows: [{ percent: 10 }],
      secondaryWindows: [{ percent: 85 }],
    });
  });

  it("pools multi-account Codex and exposes lookup by both pool key and individual instance ids", () => {
    const codexA = makeProvider({
      instanceId: "codex-a",
      driver: "codex",
      displayName: "Codex · A",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: FUTURE_5H,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 30,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });
    const codexB = makeProvider({
      instanceId: "codex-b",
      driver: "codex",
      displayName: "Codex · B",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 30,
            resetsAt: FUTURE_5H,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 50,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });
    const claude = makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 0 },
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 79,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });

    const overview = buildThreadQuotaOverview({
      providers: [claude, codexA, codexB],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeSelection: {
        instanceId: ProviderInstanceId.make("codex-a"),
        model: "gpt-6.2-sol",
      },
      now: NOW,
    });

    expect(overview.cards.map((card) => card.driver)).toEqual(["codex", "claudeAgent"]);
    expect(overview.activeCard?.isPooled).toBe(true);
    expect(overview.activeCard?.headlinePercent).toBe(60);
    expect(overview.pillLabel).toBe("额度 60%");
    expect(overview.byProviderKey.get(CODEX_QUOTA_POOL_GROUP_KEY)?.headlinePercent).toBe(60);
    expect(overview.byProviderKey.get("codex-b")?.headlinePercent).toBe(60);
    expect(overview.byProviderKey.get("claudeAgent")?.headlinePercent).toBe(21);
    expect(formatCompactProviderQuotaDetail(overview.activeCard!)).toContain("2/2 可用");

    const separate = buildThreadQuotaOverview({
      providers: [codexA, codexB],
      settings: { codexQuotaPoolEnabled: false, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId: codexB.instanceId, model: "gpt-6.2-sol" },
      now: NOW,
    });
    expect(separate.activeCard).toMatchObject({
      headlinePercent: 50,
      instanceIds: [codexB.instanceId],
      isPooled: false,
    });
    expect(separate.byProviderKey.get(codexA.instanceId)?.headlinePercent).toBe(70);
    expect(separate.byProviderKey.has(CODEX_QUOTA_POOL_GROUP_KEY)).toBe(false);

    const unavailable = buildThreadQuotaOverview({
      providers: [codexA, { ...codexB, usageLimits: undefined }],
      settings: { codexQuotaPoolEnabled: false, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId: codexB.instanceId, model: "gpt-6.2-sol" },
      now: NOW,
    });
    expect(unavailable.activeCard?.headlinePercent).toBeNull();
  });

  it("calls a Codex that is not installed unavailable, not out of quota", () => {
    const missing = makeProvider({
      instanceId: "codex",
      driver: "codex",
      displayName: "Codex",
      installed: false,
      availability: "unavailable",
    });
    const overview = buildThreadQuotaOverview({
      providers: [missing],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" },
      now: NOW,
    });
    expect(overview.activeCard?.statusText).toBe("不可用");
  });

  it("shows neutral quota label instead of another provider when active provider has no subscription quota", () => {
    const custom = makeProvider({
      instanceId: "custom-api",
      driver: "codex",
      displayName: "Custom",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [],
        unavailable: { reason: "unsupported" },
      },
    });
    const claude = makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 40,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });

    const overview = buildThreadQuotaOverview({
      providers: [custom, claude],
      activeSelection: {
        instanceId: ProviderInstanceId.make("other-provider"),
        model: "custom-model",
      },
      now: NOW,
    });

    expect(overview.activeCard).toBeNull();
    expect(overview.hasAnyQuotaData).toBe(true);
    expect(overview.pillLabel).toBe("额度");
    expect(overview.pillTone).toBe("unavailable");

    const unselected = buildThreadQuotaOverview({
      providers: [custom, claude],
      activeSelection: null,
      now: NOW,
    });
    expect(unselected.pillLabel).toBe("额度 Claude 60%");
  });

  it("associates the selected local Codex with its five-account CLIProxy pool", () => {
    const { providers, usageLimitSources, instanceId, now } = makeMagpieQuotaFixture();
    const overview = buildThreadQuotaOverview({
      providers,
      usageLimitSources,
      activeSelection: { instanceId, model: "gpt-6.2-sol" },
      now,
    });

    expect(overview.cards.map(({ driver, headlinePercent }) => [driver, headlinePercent])).toEqual([
      ["codex", 70],
      ["antigravity", 96],
    ]);
    expect(overview.activeCard).toBe(overview.byProviderKey.get(instanceId));
    expect(overview.activeCard).toMatchObject({
      driver: "codex",
      instanceIds: [instanceId],
      accountCount: 5,
      usableCount: 5,
      headlinePercent: 70,
      soonestResetMs: 3 * 60 * 60 * 1000,
    });
    expect(overview.activeCard?.primaryWindows.map(({ percent }) => percent)).toEqual([80, 70]);
    expect(overview.pillPercent).toBe(70);
  });

  it("keeps distinct CLIProxy drivers separate and counts exhausted accounts", () => {
    const { usageLimitSources, now } = makeMagpieQuotaFixture();
    const source = usageLimitSources[0]!;
    const grok = (id: string, usedPercent: number) => ({
      id,
      driver: ProviderDriverKind.make("grok"),
      usageLimits: {
        checkedAt: source.checkedAt,
        windows: [{ id: "weekly", kind: "weekly" as const, label: "Weekly", usedPercent }],
      },
    });
    const overview = buildThreadQuotaOverview({
      providers: [],
      usageLimitSources: [
        { ...source, accounts: [...source.accounts, grok("grok-a", 100), grok("grok-b", 30)] },
      ],
      now,
    });
    expect(overview.cards).toMatchObject([
      { driver: "codex", accountCount: 5, usableCount: 5, headlinePercent: 70 },
      { driver: "grok", accountCount: 2, usableCount: 1, headlinePercent: 35 },
    ]);
  });

  it("keeps measured local quota when CLIProxy also reports the same driver and ignores a failed source", () => {
    const { providers, usageLimitSources, instanceId, now } = makeMagpieQuotaFixture();
    const localCodex = makeProvider({
      instanceId,
      driver: "codex",
      usageLimits: {
        checkedAt: usageLimitSources[0]!.checkedAt,
        windows: [{ id: "primary", kind: "session", label: "Session", usedPercent: 12 }],
      },
    });
    const overview = buildThreadQuotaOverview({
      providers: [localCodex],
      usageLimitSources,
      activeSelection: { instanceId, model: "gpt-6.2-sol" },
      now,
    });
    expect(overview.cards).toHaveLength(1);
    expect(overview.activeCard?.headlinePercent).toBe(88);

    const other = { ...localCodex, instanceId: ProviderInstanceId.make("other") };
    const separate = buildThreadQuotaOverview({
      providers: [...providers, other],
      usageLimitSources,
      settings: { codexQuotaPoolEnabled: false, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId, model: "gpt-6.2-sol" },
      now,
    });
    expect(separate.activeCard?.headlinePercent).toBe(70);
    expect(separate.byProviderKey.get(other.instanceId)?.headlinePercent).toBe(88);

    const failed = buildThreadQuotaOverview({
      providers,
      usageLimitSources: usageLimitSources.map((source) => ({ ...source, error: "Probe failed" })),
      now,
    });
    expect(failed.cards.some((card) => card.id.startsWith("cliproxy:"))).toBe(false);
    expect(failed.byProviderKey.get(instanceId)?.headlinePercent).toBeNull();
  });

  it("matches active GPT/Codex selection to its covering HTTP quota pool instead of falling back to Claude", () => {
    const magpieCodexId = ProviderInstanceId.make("codex-magpie");
    const magpieCodex = makeProvider({
      instanceId: "codex-magpie",
      driver: "codex",
      displayName: "Codex (Magpie 智能换号)",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [],
        unavailable: { reason: "unsupported" },
      },
    });
    const claude = makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 92,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });

    const overview = buildThreadQuotaOverview({
      providers: [claude, magpieCodex],
      usageLimitSources: [
        {
          id: "magpie-codex" as never,
          kind: "http",
          label: "Magpie Codex 池",
          checkedAt: new Date(NOW).toISOString(),
          accounts: [],
          quotaAccounts: [
            {
              id: "pool-summary",
              label: "Magpie 9 号池",
              providerInstanceId: magpieCodexId,
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "Session",
                  usedPercent: 18,
                  resetsAt: FUTURE_5H,
                },
                {
                  id: "secondary",
                  kind: "weekly",
                  label: "Weekly",
                  usedPercent: 21,
                  resetsAt: FUTURE_WEEK,
                },
              ],
            },
          ],
        },
      ],
      activeSelection: {
        instanceId: magpieCodexId,
        model: "gpt-6.2-sol",
      },
      now: NOW,
    });

    expect(overview.activeCard?.id).toBe("http:magpie-codex");
    expect(overview.activeCard?.driver).toBe("codex");
    expect(overview.activeCard?.shortLabel).toBe("Codex");
    expect(overview.activeCard?.headlinePercent).toBe(79);
    expect(overview.pillLabel).toBe("额度 79%");
    expect(overview.pillTone).toBe("healthy");
    expect(overview.byProviderKey.get(magpieCodexId)?.id).toBe("http:magpie-codex");
  });

  it("keeps the named Magpie aggregate through a failed refresh without inventing a reset", () => {
    const instanceId = ProviderInstanceId.make("codex");
    const summary = {
      id: UsageLimitSourceId.make("pool"),
      kind: "http" as const,
      label: "Local gateway",
      checkedAt: new Date(NOW - 8 * 60_000).toISOString(),
      accounts: [],
      quotaAccounts: [
        {
          id: "magpie-codex",
          label: "Magpie 智能换号 · 8/12 个账号有额度",
          providerInstanceId: instanceId,
          windows: [
            {
              id: "primary",
              kind: "session" as const,
              label: "Session",
              usedPercent: 60,
              resetsAt: new Date(NOW - 1000).toISOString(),
            },
            { id: "secondary", kind: "weekly" as const, label: "Weekly", usedPercent: 45 },
          ],
        },
      ],
    };
    const input = {
      providers: [
        makeProvider({
          instanceId,
          driver: "codex",
          usageLimits: {
            checkedAt: new Date(NOW).toISOString(),
            windows: [
              { id: "primary", kind: "session" as const, label: "Session", usedPercent: 5 },
            ],
          },
        }),
      ],
      activeSelection: { instanceId, model: "gpt-6.3-astra" },
      now: NOW,
    };
    expect(magpieQuotaSummary(summary)).toEqual({
      name: "Magpie 智能",
      summary: "8/12 个账号有额度",
      availableCount: 8,
      totalCount: 12,
      pendingCount: 0,
    });
    const workBuddy = {
      ...summary,
      id: UsageLimitSourceId.make("workbuddy"),
      quotaAccounts: [
        {
          id: "magpie-workbuddy",
          label: "WorkBuddy · 2 个账号",
          windows: [
            {
              id: "credits",
              kind: "monthly",
              label: "Monthly credits",
              usedPercent: 0,
              amount: { used: 0, limit: 1000, unit: "credits" },
            },
          ],
        },
      ],
    } as const;
    for (const source of [summary, { ...summary, error: "timeout" }]) {
      const overview = buildThreadQuotaOverview({
        ...input,
        usageLimitSources: [source, workBuddy],
      });
      expect(overview.cards).toHaveLength(1);
      expect(overview.activeCard).toMatchObject({
        shortLabel: "Codex 账号池",
        title: "Codex 账号池",
        headlinePercent: 40,
        staleCheckedAt: summary.checkedAt,
      });
      expect(overview.activeCard?.primaryWindows.map(({ percent }) => percent)).toEqual([40, 55]);
    }
    const other = buildThreadQuotaOverview({
      ...input,
      usageLimitSources: [
        {
          ...summary,
          quotaAccounts: [{ ...summary.quotaAccounts[0]!, label: "someone@demo.invalid" }],
        },
      ],
    });
    expect(other.activeCard?.shortLabel).toBe("Codex");
    expect(other.activeCard?.title).not.toContain("@");
  });

  it("keeps custom-endpoint Codex out of the official Codex pool and subscription quota cards", () => {
    const officialCodex = makeProvider({
      instanceId: "codex-official",
      driver: "codex",
      displayName: "Codex · Official",
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 20,
            resetsAt: FUTURE_5H,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 35,
            resetsAt: FUTURE_WEEK,
          },
        ],
      },
    });
    const bridgedCodex = makeProvider({
      instanceId: "codex-bb",
      driver: "codex",
      displayName: "ChatGPT - BB",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://bb.relay.example/v1",
      },
    });

    const overview = buildThreadQuotaOverview({
      providers: [officialCodex, bridgedCodex],
      usageLimitSources: makeMagpieQuotaFixture().usageLimitSources,
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeSelection: {
        instanceId: ProviderInstanceId.make("codex-bb"),
        model: "gpt-6.2-sol",
      },
      now: NOW,
    });

    expect(overview.cards).toHaveLength(1);
    expect(overview.cards[0]?.isPooled).toBe(false);
    expect(overview.cards[0]?.accountCount).toBe(1);
    expect(overview.cards[0]?.instanceIds).toEqual([ProviderInstanceId.make("codex-official")]);
    expect(overview.activeCard).toBeNull();
    expect(overview.byProviderKey.has("codex-bb")).toBe(false);
  });
});
