import { it as effectIt } from "@effect/vitest";
import { describe, expect, it } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ServerSettings,
  ServerSettingsPatch,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type ServerProvider,
  type ServerProviderModel,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  aiGuardBlockedPortsFromStates,
  attemptedFallbackInstanceIds,
  attemptedFallbackTargets,
  codexQuotaPoolMembers,
  codexQuotaPoolStartCandidates,
  fallbackTargetKey,
  formatProviderFallbackNoticeMessage,
  isModelCapacityFailure,
  isModelFallbackTriggerFailure,
  makeAiGuardEgressReader,
  antigravityCrossPoolCandidates,
  modelFallbackCandidates,
  modelFallbackModelSelection,
  planFallbackCandidates,
  providerFallbackCandidates,
  providerFallbackModelSelection,
  providerInstanceProxyPort,
  rankCodexFallbackCandidates,
} from "./providerFallback.ts";

const id = ProviderInstanceId.make;
const decodeServerSettings = Schema.decodeSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeSync(ServerSettingsPatch);
const run = (
  instance: string,
  ordinal: number,
  previous?: OrchestrationV2Run,
  model = "gpt-6.2-sol",
) =>
  ({
    id: RunId.make(`run:${ordinal}`),
    providerInstanceId: id(instance),
    modelSelection: {
      instanceId: id(instance),
      model,
    },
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
    expect(providerFallbackModelSelection(id("b"), source, "codex", undefined)).toEqual({
      ...source,
      instanceId: "b",
    });
    expect(providerFallbackModelSelection(id("b"), source, undefined, models)).toEqual({
      instanceId: "b",
      model: "target-model",
    });
    expect(providerFallbackModelSelection(id("b"), source, undefined, undefined)).toBeNull();
    expect(providerFallbackModelSelection(id("b"), source, "codex", [])).toBeNull();
  });

  it.each([
    ["codex/gpt-6.3-astra", "gpt-6.3-astra"],
    ["gpt-6.3-astra", "codex/gpt-6.3-astra"],
  ])("keeps the full Codex selection for %s when the catalog lists %s", (model, catalogSlug) => {
    const source = {
      instanceId: id("codex-a"),
      model,
      options: [
        { id: "reasoningEffort", value: "xhigh" },
        { id: "fastMode", value: true },
      ],
    };
    const target = id("codex-b");
    const defaultModel = { ...makeModel("gpt-6.2-sol"), isDefault: true };
    const match = makeModel(catalogSlug);

    expect(providerFallbackModelSelection(target, source, "codex", [defaultModel, match])).toEqual({
      ...source,
      instanceId: target,
    });
    const defaultSelection = { instanceId: target, model: defaultModel.slug };
    expect(providerFallbackModelSelection(target, source, "codex", [defaultModel])).toEqual(
      defaultSelection,
    );
    expect(
      providerFallbackModelSelection(target, source, "codex", [
        defaultModel,
        { ...match, isCustom: true },
      ]),
    ).toEqual(defaultSelection);
    expect(
      providerFallbackModelSelection(target, source, "opencode", [defaultModel, match]),
    ).toEqual(defaultSelection);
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

  it("excludes customEndpoint, endpoint-routed, and apiKey Codex instances from the official quota pool in both directions", () => {
    const group = "codex-shared";
    const officialA = makeCodexProvider({ instanceId: "official-a", continuationGroup: group });
    const officialB = makeCodexProvider({ instanceId: "official-b", continuationGroup: group });
    const customEndpointCodex: ServerProvider = {
      ...makeCodexProvider({ instanceId: "codex-custom-endpoint", continuationGroup: group }),
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        label: "Custom API endpoint",
        endpoint: "https://www.bb-api.com",
      },
    };
    const endpointOnlyCodex: ServerProvider = {
      ...makeCodexProvider({ instanceId: "codex-endpoint-only", continuationGroup: group }),
      auth: {
        status: "authenticated",
        endpoint: "https://relay.example.com",
      },
    };
    const apiKeyCodex: ServerProvider = {
      ...makeCodexProvider({ instanceId: "codex-api-key", continuationGroup: group }),
      auth: {
        status: "authenticated",
        type: "apiKey",
        label: "OpenAI API Key",
      },
    };
    const providers = [officialA, officialB, customEndpointCodex, endpointOnlyCodex, apiKeyCodex];

    expect(codexQuotaPoolMembers(officialA.instanceId, providers)).toEqual([officialB.instanceId]);
    expect(codexQuotaPoolMembers(customEndpointCodex.instanceId, providers)).toEqual([]);
    expect(codexQuotaPoolMembers(endpointOnlyCodex.instanceId, providers)).toEqual([]);
    expect(codexQuotaPoolMembers(apiKeyCodex.instanceId, providers)).toEqual([]);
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

  it("does not offer an account from another continuation group", () => {
    const source = makeCodexProvider({
      instanceId: "source",
      continuationGroup: "group-a",
      windows: [session(100)],
    });
    const sameGroup = makeCodexProvider({
      instanceId: "same-group",
      continuationGroup: "group-a",
      windows: [session(10)],
    });
    const otherGroup = makeCodexProvider({
      instanceId: "other-group",
      continuationGroup: "group-b",
      windows: [session(10)],
    });

    expect(
      codexQuotaPoolStartCandidates({
        sourceInstanceId: source.instanceId,
        candidates: [otherGroup.instanceId, sameGroup.instanceId],
        providers: [source, otherGroup, sameGroup],
        blockedInstanceIds: new Set(),
        threshold: 100,
        now,
      }),
    ).toEqual([sameGroup.instanceId]);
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

function makeFailure(
  overrides: Partial<OrchestrationV2ProviderFailure> &
    Pick<OrchestrationV2ProviderFailure, "class" | "message">,
): OrchestrationV2ProviderFailure {
  return {
    code: null,
    retryable: true,
    ...overrides,
  };
}

function makeModel(
  slug: string,
  capabilities: ServerProviderModel["capabilities"] = null,
): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities,
  };
}

describe("model-level fallback", () => {
  it("decodes legacy settings.json without modelFallbackChains and accepts patches", () => {
    const legacy = decodeServerSettings({});
    expect(legacy.providerFallbackEnabled).toBe(false);
    expect(legacy.modelFallbackChains).toEqual({});
    expect(DEFAULT_MODEL_FALLBACK_CHAINS["gpt-6.2-sol"]).toEqual(["gpt-6.1-terra"]);

    const patched = decodeServerSettingsPatch({
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra", "gpt-6.2-astra"],
      },
    });
    expect(patched.modelFallbackChains).toEqual({
      "gpt-6.2-sol": ["gpt-6.1-terra", "gpt-6.2-astra"],
    });
  });

  it("classifies model capacity/overload/rate-limit/cooldown failures separately from plain quota exhaustion", () => {
    const capacityCases: ReadonlyArray<OrchestrationV2ProviderFailure> = [
      makeFailure({ class: "provider_error", message: "Selected model is at capacity" }),
      makeFailure({ class: "usage_limit", message: "The server is temporarily unavailable" }),
      makeFailure({ class: "provider_error", message: "Model overloaded, please retry later" }),
      makeFailure({ class: "transport_error", message: "HTTP 429 Too Many Requests" }),
      makeFailure({ class: "provider_error", message: "Rate limit exceeded for gpt-6.2-sol" }),
      makeFailure({ class: "usage_limit", message: "Request failed", code: "rateLimitExceeded" }),
      makeFailure({
        class: "provider_error",
        message: "Upstream error",
        code: "model_cooldown",
      }),
      makeFailure({ class: "unknown", message: "当前满载，请稍后再试" }),
    ];
    for (const failure of capacityCases) {
      expect(isModelCapacityFailure(failure)).toBe(true);
      expect(isModelFallbackTriggerFailure(failure)).toBe(true);
    }

    for (const quotaExhausted of [
      makeFailure({
        class: "usage_limit",
        message: "HTTP 429 Too Many Requests",
        code: "usage_limit_reached",
      }),
      makeFailure({
        class: "provider_error",
        message:
          'HTTP 429: {"type":"usage_limit_reached","message":"The usage limit has been reached"}',
      }),
      makeFailure({
        class: "usage_limit",
        message: "HTTP 429：已达到用量上限",
      }),
    ]) {
      expect(isModelCapacityFailure(quotaExhausted)).toBe(false);
      expect(isModelFallbackTriggerFailure(quotaExhausted)).toBe(true);
    }

    const nonTriggerCases: ReadonlyArray<OrchestrationV2ProviderFailure> = [
      makeFailure({ class: "provider_error", message: "Invalid JSON payload" }),
      makeFailure({ class: "permission_error", message: "Capacity check denied" }),
      makeFailure({ class: "validation_error", message: "capacity must be > 0" }),
    ];
    for (const failure of nonTriggerCases) {
      expect(isModelCapacityFailure(failure)).toBe(false);
      expect(isModelFallbackTriggerFailure(failure)).toBe(false);
    }
    expect(isModelCapacityFailure(null)).toBe(false);
    expect(isModelFallbackTriggerFailure(undefined)).toBe(false);
  });

  it("resolves model fallback chains in BFS order, prevents cycles, honors overrides, and filters by catalog", () => {
    const first = run("codex-a", 1, undefined, "gpt-6.2-sol");
    const second = run("codex-a", 2, first, "gpt-6.1-terra");
    const third = run("codex-a", 3, second, "gpt-6-astra");

    // Disabled switch returns nothing.
    expect(
      modelFallbackCandidates({ providerFallbackEnabled: false, modelFallbackChains: {} }, first, [
        first,
      ]),
    ).toEqual([]);

    // Built-in default maps gpt-6.2-sol -> gpt-6.1-terra when not explicitly overridden.
    expect(
      modelFallbackCandidates({ providerFallbackEnabled: true, modelFallbackChains: {} }, first, [
        first,
      ]),
    ).toEqual(["gpt-6.1-terra"]);

    // Explicit empty chain disables the built-in default for that source model.
    expect(
      modelFallbackCandidates(
        { providerFallbackEnabled: true, modelFallbackChains: { "gpt-6.2-sol": [] } },
        first,
        [first],
      ),
    ).toEqual([]);

    // Cyclic multi-hop chain visits each model once and skips attempted (instance, model) pairs.
    const cyclicSettings = {
      providerFallbackEnabled: true,
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra", "gpt-6-astra"],
        "gpt-6.1-terra": ["gpt-6.2-sol", "gpt-6-luna"],
        "gpt-6-astra": ["gpt-6.1-terra"],
      },
    };
    expect(modelFallbackCandidates(cyclicSettings, first, [first])).toEqual([
      "gpt-6.1-terra",
      "gpt-6-astra",
      "gpt-6-luna",
    ]);
    expect(modelFallbackCandidates(cyclicSettings, second, [first, second])).toEqual([
      "gpt-6-astra",
      "gpt-6-luna",
    ]);
    expect(modelFallbackCandidates(cyclicSettings, third, [first, second, third])).toEqual([
      "gpt-6-luna",
    ]);

    // Catalog filtering skips unavailable intermediate models while keeping reachable available ones.
    const availableCatalog = [makeModel("gpt-6.2-sol"), makeModel("gpt-6-luna")];
    expect(modelFallbackCandidates(cyclicSettings, first, [first], availableCatalog)).toEqual([
      "gpt-6-luna",
    ]);

    const targets = attemptedFallbackTargets(second, [first, second]);
    expect(targets.attemptedTargets.has(fallbackTargetKey(id("codex-a"), "gpt-6.2-sol"))).toBe(
      true,
    );
    expect(targets.attemptedTargets.has(fallbackTargetKey(id("codex-a"), "gpt-6.1-terra"))).toBe(
      true,
    );
  });

  it("prefers same-account model fallback on capacity errors and cross-account fallback on quota exhaustion", () => {
    const first = run("codex-a", 1, undefined, "gpt-6.2-sol");
    const capacityFailure = makeFailure({
      class: "provider_error",
      message: "Selected model is at capacity",
    });
    const quotaFailure = makeFailure({
      class: "usage_limit",
      code: "usage_limit_reached",
      message: "HTTP 429 Too Many Requests",
    });

    expect(
      planFallbackCandidates({
        failure: capacityFailure,
        source: first,
        runs: [first],
        modelCandidates: ["gpt-6.1-terra", "gpt-6-astra"],
        providerCandidates: [id("codex-b"), id("codex-c")],
      }),
    ).toEqual([
      { kind: "model", instanceId: id("codex-a"), model: "gpt-6.1-terra" },
      { kind: "model", instanceId: id("codex-a"), model: "gpt-6-astra" },
      { kind: "provider", instanceId: id("codex-b") },
      { kind: "provider", instanceId: id("codex-c") },
    ]);

    expect(
      planFallbackCandidates({
        failure: quotaFailure,
        source: first,
        runs: [first],
        modelCandidates: ["gpt-6.1-terra"],
        providerCandidates: [id("codex-b")],
      }),
    ).toEqual([{ kind: "provider", instanceId: id("codex-b") }]);
    expect(
      planFallbackCandidates({
        failure: quotaFailure,
        source: first,
        runs: [first],
        modelCandidates: ["gpt-6.1-terra"],
        providerCandidates: [],
      }),
    ).toEqual([]);

    // Once same-account models are exhausted, capacity failure falls back to alternate providers.
    const second = run("codex-a", 2, first, "gpt-6.1-terra");
    expect(
      planFallbackCandidates({
        failure: capacityFailure,
        source: second,
        runs: [first, second],
        modelCandidates: ["gpt-6.1-terra"],
        providerCandidates: [id("codex-b")],
      }),
    ).toEqual([{ kind: "provider", instanceId: id("codex-b") }]);
  });

  it("preserves compatible model options such as reasoning effort and drops unsupported ones", () => {
    const source = {
      instanceId: id("codex-a"),
      model: "gpt-6.2-sol",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: true },
        { id: "unsupportedOpt", value: "x" },
      ],
    };

    // Unknown catalog preserves original options on same-account model switch.
    expect(modelFallbackModelSelection(id("codex-a"), source, "gpt-6.1-terra", undefined)).toEqual({
      instanceId: id("codex-a"),
      model: "gpt-6.1-terra",
      options: source.options,
    });

    // Known catalog keeps only options supported by the target model.
    const catalog = [
      makeModel("gpt-6.1-terra", {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning Effort",
            type: "select",
            options: [
              { id: "low", label: "Low" },
              { id: "high", label: "High" },
            ],
          },
          {
            id: "fastMode",
            label: "Fast Mode",
            type: "boolean",
          },
        ],
      }),
    ];
    expect(modelFallbackModelSelection(id("codex-a"), source, "gpt-6.1-terra", catalog)).toEqual({
      instanceId: id("codex-a"),
      model: "gpt-6.1-terra",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: true },
      ],
    });
  });

  it("formats clear Chinese system_notice messages for model-only, cross-account, and combined fallbacks", () => {
    expect(
      formatProviderFallbackNoticeMessage({
        fromInstanceId: id("codex-a"),
        toInstanceId: id("codex-a"),
        fromLabel: "Codex 主号",
        toLabel: "Codex 主号",
        fromModel: "gpt-6.2-sol",
        toModel: "gpt-6.1-terra",
        isFailureFallback: true,
      }),
    ).toBe("gpt-6.2-sol 当前满载或限流，已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra");

    expect(
      formatProviderFallbackNoticeMessage({
        fromInstanceId: id("codex-a"),
        toInstanceId: id("claude-b"),
        fromLabel: "Codex 主号",
        toLabel: "Claude 备用",
        fromModel: "gpt-6.2-sol",
        toModel: "claude-opus-5-5",
        isFailureFallback: true,
      }),
    ).toBe("已从 Codex 主号（gpt-6.2-sol）自动切换到 Claude 备用（claude-opus-5-5）");

    expect(
      formatProviderFallbackNoticeMessage({
        fromInstanceId: id("codex-a"),
        toInstanceId: id("codex-b"),
        fromLabel: "Codex 主号",
        toLabel: "Codex 备用",
        fromModel: "gpt-6.2-sol",
        toModel: "gpt-6.2-sol",
        isFailureFallback: true,
      }),
    ).toBe("Codex 主号 额度已用完或触发限流，已自动切到 Codex 备用");

    expect(
      formatProviderFallbackNoticeMessage({
        fromInstanceId: id("codex-a"),
        toInstanceId: id("codex-b"),
        fromLabel: "Codex 主号",
        toLabel: "Codex 备用",
        isFailureFallback: false,
      }),
    ).toBe("已从 Codex 主号 自动切换到 Codex 备用");
  });
});

it("only offers the independent Antigravity pool after quota exhaustion", () => {
  const candidates = ["claude-sonnet", "gpt-oss", "gemini-flash", "gemini-pro", "unknown"];
  expect(antigravityCrossPoolCandidates("claude-opus", candidates)).toEqual([
    "gemini-flash",
    "gemini-pro",
  ]);
  expect(antigravityCrossPoolCandidates("gemini-pro", candidates)).toEqual([
    "claude-sonnet",
    "gpt-oss",
  ]);
  expect(antigravityCrossPoolCandidates("unknown", candidates)).toEqual([]);
});

describe("aiGuard egress state", () => {
  it("extracts loopback proxy ports with HTTPS_PROXY > HTTP_PROXY > ALL_PROXY priority", () => {
    expect(
      providerInstanceProxyPort({
        environment: [
          { name: "ALL_PROXY", value: "http://127.0.0.1:12453", sensitive: false },
          { name: "HTTP_PROXY", value: "http://localhost:12452", sensitive: false },
          { name: "HTTPS_PROXY", value: "http://127.0.0.1:12451", sensitive: false },
        ],
      }),
    ).toBe(12451);
    expect(
      providerInstanceProxyPort({
        environment: [{ name: "http_proxy", value: "socks5://localhost:12460", sensitive: false }],
      }),
    ).toBe(12460);
    // Remote proxies and unresolved secret references are ignored.
    expect(
      providerInstanceProxyPort({
        environment: [
          { name: "HTTPS_PROXY", value: "http://10.0.0.2:12451", sensitive: false },
          {
            name: "HTTP_PROXY",
            value: { $secret: "secret:proxy" } as never,
            sensitive: true,
          },
        ],
      }),
    ).toBeNull();
  });

  it("blocks unready or stale non-standby guard ports and allows healthy ones", () => {
    const nowMs = Date.parse("2026-12-25T10:00:00.000Z");
    const claudeSpec = {
      kind: "claude",
      directory: "claude-ip-guard",
      defaultPort: 12451,
    } as const;
    const codexSpec = { kind: "codex", directory: "codex-ip-guard" } as const;
    const blocked = aiGuardBlockedPortsFromStates(
      [
        // Blocked claude guard (fresh, ready: false)
        { spec: claudeSpec, state: { updatedAt: nowMs - 5_000, listenPort: 12451, ready: false } },
        // Healthy claude guard
        { spec: claudeSpec, state: { updatedAt: nowMs - 5_000, listenPort: 12453, ready: true } },
        // Stale guard (> 90s old) -> fail-closed blocked
        { spec: claudeSpec, state: { updatedAt: nowMs - 95_000, listenPort: 12455, ready: true } },
        // Future clock skew (> 5s ahead) -> fail-closed blocked
        { spec: claudeSpec, state: { updatedAt: nowMs + 10_000, listenPort: 12457, ready: true } },
        // Codex multi-slot guard: active blocked slot is blocked, healthy and standby slots are not
        {
          spec: codexSpec,
          state: {
            updatedAt: nowMs - 1_000,
            slots: [
              { slotId: "slot-1", listenPort: 12461, ready: false },
              { slotId: "slot-2", listenPort: 12462, ready: true },
              { slotId: "slot-standby", listenPort: 12463, ready: false, standby: true },
            ],
          },
        },
      ],
      nowMs,
    );
    expect([...blocked].sort((a, b) => a - b)).toEqual([12451, 12455, 12457, 12461]);
  });

  effectIt.effect(
    "reads ~/.orca/*/egress-state.json with mtime caching and silently skips when absent",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const homeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-aiguard-home-" });
        const nowMs = Date.parse("2026-12-25T10:00:00.000Z");
        let readCount = 0;
        const countingFs = FileSystem.makeNoop({
          ...fs,
          readFileString: (filePath, encoding) =>
            Effect.sync(() => {
              if (filePath.endsWith("egress-state.json")) readCount += 1;
            }).pipe(Effect.andThen(fs.readFileString(filePath, encoding))),
        });

        const settings = {
          providerInstances: {
            [id("claude-blocked")]: {
              environment: [
                { name: "HTTPS_PROXY", value: "http://127.0.0.1:12451", sensitive: false },
              ],
            },
            [id("claude-healthy")]: {
              environment: [
                { name: "HTTPS_PROXY", value: "http://127.0.0.1:12453", sensitive: false },
              ],
            },
            [id("codex-blocked")]: {
              environment: [
                { name: "HTTPS_PROXY", value: "http://127.0.0.1:12461", sensitive: false },
              ],
            },
            [id("direct")]: { environment: [] },
          },
        } as unknown as Pick<ServerSettings, "providerInstances">;

        const reader = yield* makeAiGuardEgressReader().pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(FileSystem.FileSystem, countingFs),
              Layer.succeed(Path.Path, path),
              Layer.succeed(HostProcess.HomeDirectory, homeDir),
            ),
          ),
        );

        // Missing ~/.orca directory silently returns an empty set.
        expect([...(yield* reader.readBlockedPorts(nowMs))]).toEqual([]);
        expect(yield* reader.isInstanceEgressBlocked(settings, id("claude-blocked"), nowMs)).toBe(
          false,
        );

        const claudeGuardDir = path.join(homeDir, ".orca", "claude-ip-guard");
        const codexGuardDir = path.join(homeDir, ".orca", "codex-ip-guard");
        yield* fs.makeDirectory(claudeGuardDir, { recursive: true });
        yield* fs.makeDirectory(codexGuardDir, { recursive: true });
        const claudeStatePath = path.join(claudeGuardDir, "egress-state.json");
        const codexStatePath = path.join(codexGuardDir, "egress-state.json");
        yield* fs.writeFileString(
          claudeStatePath,
          JSON.stringify({ updatedAt: nowMs - 1_000, listenPort: 12451, ready: false }),
        );
        yield* fs.writeFileString(
          codexStatePath,
          JSON.stringify({
            updatedAt: nowMs - 1_000,
            slots: [
              { slotId: "slot-1", listenPort: 12461, ready: false },
              { slotId: "slot-2", listenPort: 12462, ready: true },
            ],
          }),
        );

        const firstBlocked = yield* reader.blockedInstanceIds(
          settings,
          [id("claude-blocked"), id("claude-healthy"), id("codex-blocked"), id("direct")],
          nowMs,
        );
        expect([...firstBlocked].sort()).toEqual(["claude-blocked", "codex-blocked"]);
        const readsAfterFirst = readCount;
        expect(readsAfterFirst).toBe(2);

        // Repeated check with unchanged file metadata uses cache and does not re-read files.
        expect(yield* reader.isInstanceEgressBlocked(settings, id("claude-blocked"), nowMs)).toBe(
          true,
        );
        expect(readCount).toBe(readsAfterFirst);

        // Updating the file content (different size/mtime) invalidates the cache and unblocks.
        yield* fs.writeFileString(
          claudeStatePath,
          JSON.stringify({
            updatedAt: nowMs,
            listenPort: 12451,
            ready: true,
            note: "recovered",
          }),
        );
        expect(yield* reader.isInstanceEgressBlocked(settings, id("claude-blocked"), nowMs)).toBe(
          false,
        );
        expect(readCount).toBe(readsAfterFirst + 1);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
