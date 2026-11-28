import { describe, expect, it } from "vite-plus/test";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type OrchestrationV2Run,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  attemptedFallbackInstanceIds,
  codexQuotaPoolMembers,
  codexQuotaPoolStartCandidates,
  providerFallbackCandidates,
  providerFallbackModelSelection,
  rankCodexFallbackCandidates,
} from "./providerFallback.ts";

const id = ProviderInstanceId.make;
const run = (instance: string, ordinal: number, previous?: OrchestrationV2Run) =>
  ({
    id: RunId.make(`run:${ordinal}`),
    providerInstanceId: id(instance),
    ...(previous ? { providerFallbackOfRunId: previous.id } : {}),
  }) as OrchestrationV2Run;

describe("provider fallback chain", () => {
  it("honors the off switch, preserves list order and visits a cycle only once", () => {
    const a = run("a", 1);
    const b = run("b", 2, a);
    const c = run("c", 3, b);
    const settings = {
      providerFallbackEnabled: true,
      providerFallbackChains: {
        [id("a")]: [id("b"), id("c"), id("b")],
        [id("b")]: [id("a"), id("d")],
      },
    };
    expect(
      providerFallbackCandidates({ ...settings, providerFallbackEnabled: false }, a, [a]),
    ).toEqual([]);
    expect(providerFallbackCandidates(settings, a, [a])).toEqual(["b", "c", "d"]);
    expect(providerFallbackCandidates(settings, b, [a, b])).toEqual(["c", "d"]);
    expect(providerFallbackCandidates(settings, c, [a, b, c])).toEqual(["d"]);
    const d = run("d", 4, c);
    expect(providerFallbackCandidates(settings, d, [a, b, c, d])).toEqual([]);
    expect(providerFallbackCandidates(settings, b, [b])).toEqual([]);
    expect(providerFallbackCandidates({ ...settings, providerFallbackChains: {} }, a, [a])).toEqual(
      [],
    );
  });

  it("keeps a compatible model and drops foreign options when using a target default", () => {
    const source = {
      instanceId: id("a"),
      model: "source-model",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const models = [
      {
        slug: "target-model",
        name: "Target",
        isCustom: false,
        isDefault: true,
        capabilities: null,
      },
    ];
    expect(providerFallbackModelSelection(id("b"), source, true, undefined)).toEqual({
      ...source,
      instanceId: "b",
    });
    expect(providerFallbackModelSelection(id("b"), source, false, models)).toEqual({
      instanceId: "b",
      model: "target-model",
    });
    expect(providerFallbackModelSelection(id("b"), source, false, undefined)).toBeNull();
    expect(providerFallbackModelSelection(id("b"), source, true, [])).toBeNull();
  });
});

function makeCodexProvider(input: {
  readonly instanceId: string;
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly authenticated?: boolean;
  readonly windows?: ReadonlyArray<ServerProviderUsageWindow>;
  readonly zeroSpendCap?: true;
  readonly access?: NonNullable<ServerProvider["usageLimits"]>["access"];
  readonly canUseCredits?: boolean;
  readonly continuationGroup?: string;
  readonly unavailable?: { readonly reason: "unsupported" | "probeFailed" };
  readonly driver?: "codex" | "claudeAgent";
}): ServerProvider {
  const driver = ProviderDriverKind.make(input.driver ?? "codex");
  return {
    provider: driver,
    driver,
    instanceId: id(input.instanceId),
    displayName: input.instanceId,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "1.0.0",
    status: "ready",
    auth: { status: input.authenticated === false ? "unauthenticated" : "authenticated" },
    checkedAt: "2026-11-27T12:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...(input.continuationGroup === undefined
      ? {}
      : { continuation: { groupKey: input.continuationGroup } }),
    ...(input.windows !== undefined ||
    input.unavailable !== undefined ||
    input.zeroSpendCap ||
    input.access
      ? {
          usageLimits: {
            checkedAt: "2026-11-27T12:00:00.000Z",
            windows: [...(input.windows ?? [])],
            ...(input.unavailable ? { unavailable: input.unavailable } : {}),
            ...(input.zeroSpendCap ? { zeroSpendCap: true } : {}),
            ...(input.access ? { access: input.access } : {}),
            ...(input.canUseCredits === undefined ? {} : { canUseCredits: input.canUseCredits }),
          },
        }
      : {}),
  } as ServerProvider;
}

describe("rankCodexFallbackCandidates", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");

  it("ranks healthier Codex accounts first, skips exhausted ones, and prefers soonest reset on close ties", () => {
    const providers = [
      makeCodexProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-exhausted",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: "2026-11-27T14:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 20,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-mid",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 40,
            resetsAt: "2026-11-27T16:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 50,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-healthy-later",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: "2026-11-27T16:30:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 12,
            resetsAt: "2026-12-02T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-healthy-sooner",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 13,
            resetsAt: "2026-11-27T12:25:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 14,
            resetsAt: "2026-12-02T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "claude-backup",
        driver: "claudeAgent",
      }),
    ];

    const ranked = rankCodexFallbackCandidates({
      sourceInstanceId: id("codex-a"),
      candidates: [
        id("codex-exhausted"),
        id("codex-mid"),
        id("codex-healthy-later"),
        id("codex-healthy-sooner"),
      ],
      providers,
      now,
    });

    expect(ranked).toEqual(["codex-healthy-sooner", "codex-healthy-later", "codex-mid"]);
    expect(
      rankCodexFallbackCandidates({
        sourceInstanceId: id("codex-a"),
        candidates: [
          id("codex-exhausted"),
          id("codex-mid"),
          id("claude-backup"),
          id("codex-healthy-later"),
          id("codex-healthy-sooner"),
        ],
        providers,
        now,
      }),
    ).toEqual(["codex-mid", "claude-backup", "codex-healthy-sooner", "codex-healthy-later"]);
  });

  it("stays strictly within explicit providerFallbackChains and never auto-appends unlisted Codex instances", () => {
    const a = run("codex-a", 1);
    const emptySettings = {
      providerFallbackEnabled: true,
      providerFallbackChains: {},
    };
    expect(providerFallbackCandidates(emptySettings, a, [a])).toEqual([]);

    const explicitSettings = {
      providerFallbackEnabled: true,
      providerFallbackChains: {
        [id("codex-a")]: [id("codex-b"), id("codex-c")],
      },
    };
    const base = providerFallbackCandidates(explicitSettings, a, [a]);
    expect(base).toEqual(["codex-b", "codex-c"]);

    const providers = [
      makeCodexProvider({ instanceId: "codex-a" }),
      makeCodexProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 45,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 35,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-c",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 15,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeCodexProvider({
        instanceId: "codex-unlisted",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 1,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 1,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
    ];
    const { attempted } = attemptedFallbackInstanceIds(a, [a]);
    expect(
      rankCodexFallbackCandidates({
        sourceInstanceId: id("codex-a"),
        candidates: [],
        providers,
        attemptedInstanceIds: attempted,
        now,
      }),
    ).toEqual([]);

    const ranked = rankCodexFallbackCandidates({
      sourceInstanceId: id("codex-a"),
      candidates: base,
      providers,
      attemptedInstanceIds: attempted,
      now,
    });
    expect(ranked).toEqual(["codex-c", "codex-b"]);
    expect(ranked).not.toContain("codex-unlisted");
  });

  it("treats already-passed reset timestamps as refreshed quota", () => {
    const providers = [
      makeCodexProvider({ instanceId: "codex-a" }),
      makeCodexProvider({
        instanceId: "codex-refreshed",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: "2026-11-27T11:55:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 20,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
    ];
    expect(
      rankCodexFallbackCandidates({
        sourceInstanceId: id("codex-a"),
        candidates: [id("codex-refreshed")],
        providers,
        now,
      }),
    ).toEqual(["codex-refreshed"]);
  });

  it("skips known unavailable providers and leaves missing snapshots for adapter lookup", () => {
    expect(
      rankCodexFallbackCandidates({
        sourceInstanceId: id("codex-a"),
        candidates: [
          id("claude-uninstalled"),
          id("codex-signed-out"),
          id("other-provider"),
          id("codex-no-quota-reading"),
        ],
        providers: [
          makeCodexProvider({
            instanceId: "claude-uninstalled",
            driver: "claudeAgent",
            installed: false,
          }),
          makeCodexProvider({ instanceId: "codex-signed-out", authenticated: false }),
          makeCodexProvider({ instanceId: "codex-no-quota-reading" }),
        ],
        now,
      }),
    ).toEqual(["other-provider", "codex-no-quota-reading"]);
  });
});

describe("Codex quota pool", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  const nextReset = "2026-11-27T13:00:00.000Z";

  const session = (usedPercent: number, resetsAt = nextReset): ServerProviderUsageWindow => ({
    id: "primary",
    kind: "session",
    label: "Session",
    usedPercent,
    resetsAt,
  });

  it("only includes enabled, available, authenticated Codex accounts in the same continuation group", () => {
    const group = "codex-shared";
    const member = makeCodexProvider({ instanceId: "member", continuationGroup: group });
    const noGroup = makeCodexProvider({ instanceId: "no-group" });
    const providers: ReadonlyArray<ServerProvider> = [
      { ...member, instanceId: id("source") },
      member,
      noGroup,
      { ...member, instanceId: id("foreign-group"), continuation: { groupKey: "codex-isolated" } },
      makeCodexProvider({
        instanceId: "other-driver",
        continuationGroup: group,
        driver: "claudeAgent",
      }),
      { ...member, instanceId: id("disabled"), enabled: false },
      { ...member, instanceId: id("not-installed"), installed: false },
      { ...member, instanceId: id("signed-out"), auth: { status: "unauthenticated" } },
      { ...member, instanceId: id("unknown-auth"), auth: { status: "unknown" } },
      {
        ...member,
        instanceId: id("unavailable"),
        availability: "unavailable",
        enabled: false,
        installed: false,
      },
    ];

    expect(codexQuotaPoolMembers(id("source"), providers)).toEqual([member.instanceId]);
    expect(codexQuotaPoolMembers(noGroup.instanceId, providers)).toEqual([]);
    expect(codexQuotaPoolMembers(id("other-driver"), providers)).toEqual([]);
  });

  it("switches at the threshold only to accounts with better known quota", () => {
    const providers = [
      makeCodexProvider({ instanceId: "source", windows: [session(90)] }),
      makeCodexProvider({ instanceId: "equal", windows: [session(90)] }),
      makeCodexProvider({ instanceId: "worse", windows: [session(95)] }),
      makeCodexProvider({ instanceId: "unknown-quota" }),
      makeCodexProvider({ instanceId: "better", windows: [session(50)] }),
      makeCodexProvider({ instanceId: "blocked-better", windows: [session(5)] }),
    ];
    const input = {
      sourceInstanceId: id("source"),
      candidates: providers.slice(1).map((provider) => provider.instanceId),
      providers,
      blockedInstanceIds: new Set([id("blocked-better")]),
      now,
    };

    expect(codexQuotaPoolStartCandidates({ ...input, threshold: 90 })).toEqual([id("better")]);
    expect(codexQuotaPoolStartCandidates({ ...input, threshold: 95 })).toEqual([]);
    expect(codexQuotaPoolStartCandidates({ ...input, threshold: 100 })).toEqual([]);
  });

  it.each([
    {
      cause: "a full quota window",
      source: makeCodexProvider({ instanceId: "source", windows: [session(100)] }),
      blocked: false,
    },
    {
      cause: "a zero spend cap",
      source: makeCodexProvider({ instanceId: "source", zeroSpendCap: true }),
      blocked: false,
    },
    {
      cause: "a recent quota failure",
      source: makeCodexProvider({ instanceId: "source", windows: [session(5)] }),
      blocked: true,
    },
  ])("switches before starting when the source is blocked by $cause", ({ source, blocked }) => {
    const alternatives = [
      makeCodexProvider({ instanceId: "available", windows: [session(50)] }),
      makeCodexProvider({ instanceId: "blocked-alternative", windows: [session(0)] }),
      makeCodexProvider({ instanceId: "exhausted-alternative", windows: [session(100)] }),
      makeCodexProvider({
        instanceId: "reset-alternative",
        windows: [session(100, "2026-11-27T12:00:00.000Z")],
      }),
    ];
    expect(
      codexQuotaPoolStartCandidates({
        sourceInstanceId: source.instanceId,
        candidates: alternatives.map((provider) => provider.instanceId),
        providers: [source, ...alternatives],
        blockedInstanceIds: new Set([
          id("blocked-alternative"),
          ...(blocked ? [source.instanceId] : []),
        ]),
        threshold: 100,
        now,
      }),
    ).toEqual([id("reset-alternative"), id("available")]);
  });

  it("keeps the source account after its exhausted window resets", () => {
    const source = makeCodexProvider({ instanceId: "source", windows: [session(100)] });
    const other = makeCodexProvider({ instanceId: "other", windows: [session(10)] });

    expect(
      codexQuotaPoolStartCandidates({
        sourceInstanceId: source.instanceId,
        candidates: [other.instanceId],
        providers: [source, other],
        blockedInstanceIds: new Set(),
        threshold: 90,
        now: Date.parse(nextReset),
      }),
    ).toEqual([]);
  });

  it("excludes explicit account blocks and puts balance-funded accounts behind plan quota", () => {
    const checkedAt = "2026-11-27T12:00:00.000Z";
    const source = makeCodexProvider({
      instanceId: "source",
      windows: [session(5)],
      access: { checkedAt, status: "creditsDepleted" },
    });
    const balance = makeCodexProvider({
      instanceId: "balance",
      windows: [session(100, "2026-11-27T13:00:00.000Z")],
      access: { checkedAt, status: "allowed" },
      canUseCredits: true,
    });
    const restricted = makeCodexProvider({
      instanceId: "restricted",
      windows: [session(5)],
      access: { checkedAt, status: "spendLimitReached" },
      canUseCredits: true,
    });
    const plan = makeCodexProvider({ instanceId: "plan", windows: [session(98)] });
    const candidates = [balance, restricted, plan];
    const input = {
      sourceInstanceId: source.instanceId,
      providers: [source, ...candidates],
      candidates: candidates.map((provider) => provider.instanceId),
      now,
    };
    expect(rankCodexFallbackCandidates(input)).toEqual([plan.instanceId, balance.instanceId]);
    expect(
      codexQuotaPoolStartCandidates({ ...input, blockedInstanceIds: new Set(), threshold: 100 }),
    ).toEqual([plan.instanceId, balance.instanceId]);
    expect(
      codexQuotaPoolStartCandidates({
        ...input,
        sourceInstanceId: balance.instanceId,
        blockedInstanceIds: new Set(),
        threshold: 100,
      }),
    ).toEqual([]);
  });

  it("switches away from an expired Codex source account and excludes unauthenticated candidates", () => {
    const group = "codex-shared";
    const expiredSource = {
      ...makeCodexProvider({
        instanceId: "expired-source",
        continuationGroup: group,
        windows: [session(5)],
      }),
      status: "error" as const,
      auth: { status: "unauthenticated" as const, email: "expired@example.com" },
    };
    const expiredCandidate = {
      ...makeCodexProvider({
        instanceId: "expired-candidate",
        continuationGroup: group,
        windows: [session(0)],
      }),
      status: "error" as const,
      auth: { status: "unauthenticated" as const, email: "other@example.com" },
    };
    const healthy = makeCodexProvider({
      instanceId: "healthy",
      continuationGroup: group,
      windows: [session(30)],
    });
    const providers = [expiredSource, expiredCandidate, healthy];

    expect(codexQuotaPoolMembers(expiredSource.instanceId, providers)).toEqual([
      healthy.instanceId,
    ]);
    expect(
      codexQuotaPoolStartCandidates({
        sourceInstanceId: expiredSource.instanceId,
        candidates: [expiredCandidate.instanceId, healthy.instanceId],
        providers,
        blockedInstanceIds: new Set(),
        threshold: 100,
        now,
      }),
    ).toEqual([healthy.instanceId]);
  });
});
