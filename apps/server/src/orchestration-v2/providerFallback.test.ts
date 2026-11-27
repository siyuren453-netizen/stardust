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
    ...(input.windows !== undefined || input.unavailable !== undefined
      ? {
          usageLimits: {
            checkedAt: "2026-11-27T12:00:00.000Z",
            windows: [...(input.windows ?? [])],
            ...(input.unavailable ? { unavailable: input.unavailable } : {}),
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
