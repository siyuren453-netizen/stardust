import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  type ModelSelection,
  type ProviderOptionSelection,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { selectionAsyncMock, localeRef, mockPersistFn } = vi.hoisted(() => ({
  selectionAsyncMock: vi.fn(async () => undefined),
  localeRef: { current: "zh-CN" },
  mockPersistFn: vi.fn(),
}));

vi.mock("gt-react-native", () => ({
  useLocale: () => localeRef.current,
  useMessages: () => (message: string) => message,
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: selectionAsyncMock,
}));

vi.mock("react-native", () => ({
  View: "View",
  Pressable: "Pressable",
  StyleSheet: { hairlineWidth: 1 },
}));

vi.mock("../components/ui/AppSymbol", () => ({
  SymbolView: "SymbolView",
}));

vi.mock("../components/ui/AppText", () => ({
  AppText: "AppText",
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: <T>(initial: T) => [initial, vi.fn()] as const,
  };
});

vi.mock("../state/use-composer-drafts", async () => {
  const { Atom: ReactivityAtom } = await import("effect/reactivity");
  const memoryAtom = ReactivityAtom.make<
    Readonly<Record<string, Readonly<Record<string, ReadonlyArray<ProviderOptionSelection>>>>>
  >({});
  return {
    modelOptionMemoryAtom: memoryAtom,
    schedulePersistComposerState: mockPersistFn,
  };
});

import { appAtomRegistry } from "../state/atom-registry";
import { modelOptionMemoryAtom } from "../state/use-composer-drafts";
import {
  registerProviderDriverLookup,
  rememberModelOptions,
  withRememberedModelOptions,
} from "../state/use-model-option-memory";
import { CodexQuotaSwitchNoticeBanner } from "./CodexQuotaSwitchNoticeBanner";
import {
  CODEX_QUOTA_POOL_GROUP_KEY,
  appendFallbackItem,
  buildCodexQuotaPoolSummary,
  buildCodexUnifiedQuotaCard,
  buildHttpQuotaSourceUnifiedCard,
  buildLimitPoolUnifiedQuotaCard,
  canRestoreModelFallbackDefault,
  codexQuotaPoolText,
  collapseCodexProviderGroups,
  collectEffectiveModelFallbackSummaries,
  collectFallbackModelCatalogOptions,
  compactCodexAccountName,
  extractLatestCodexQuotaSwitchNotice,
  filterRedundantCodexNotices,
  formatCodexAccountIdentity,
  formatCodexQuotaSwitchBannerCopy,
  formatCodexResetDuration,
  formatUnifiedQuotaWindowLabel,
  isCodexQuotaPoolEnabled,
  isCodexQuotaSwitchNoticeActive,
  orderProviderLimitWindows,
  parseCodexQuotaSwitchMessage,
  pickBestCodexPoolInstance,
  quotaRemainingTone,
  removeFallbackItemAt,
  reorderFallbackItems,
  resolveEffectiveModelFallbackChain,
  resolveProviderFallbackInstances,
  unifiedQuotaProviderTitle,
  type CodexQuotaSwitchRunLike,
  type PooledModelOptionLike,
  type PooledProviderGroupLike,
} from "./codexQuotaPool";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const instanceId = ProviderInstanceId.make;
const runId = RunId.make;

function makeWindow(input: {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly usedPercent: number;
  readonly resetsInMs?: number;
}): ServerProviderUsageWindow {
  return {
    id: input.id,
    kind: input.kind,
    label: input.label,
    usedPercent: input.usedPercent,
    ...(input.resetsInMs !== undefined
      ? { resetsAt: new Date(NOW + input.resetsInMs).toISOString() }
      : {}),
  };
}

function makeCodexProvider(input: {
  readonly id: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly plan?: string;
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly status?: ServerProvider["status"];
  readonly authStatus?: ServerProvider["auth"]["status"];
  readonly authType?: ServerProvider["auth"]["type"];
  readonly authEndpoint?: string;
  readonly message?: string;
  readonly groupKey?: string;
  readonly sessionUsed?: number;
  readonly sessionResetsInMs?: number;
  readonly weeklyUsed?: number;
  readonly weeklyResetsInMs?: number;
  readonly usageLimits?: Partial<ServerProviderUsageLimits>;
  readonly models?: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}): ServerProvider {
  const windows: ServerProviderUsageWindow[] = [];
  if (input.sessionUsed !== undefined) {
    windows.push(
      makeWindow({
        id: "session",
        kind: "session",
        label: "Session",
        usedPercent: input.sessionUsed,
        resetsInMs: input.sessionResetsInMs ?? 2 * 3_600_000,
      }),
    );
  }
  if (input.weeklyUsed !== undefined) {
    windows.push(
      makeWindow({
        id: "weekly",
        kind: "weekly",
        label: "Weekly",
        usedPercent: input.weeklyUsed,
        resetsInMs: input.weeklyResetsInMs ?? 3 * 86_400_000,
      }),
    );
  }

  return {
    instanceId: instanceId(input.id),
    driver: "codex",
    provider: "codex",
    displayName: input.displayName ?? `Codex · ${input.id}`,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "1.0.0",
    status: input.status ?? "ready",
    auth: {
      status: input.authStatus ?? "authenticated",
      ...(input.authType ? { type: input.authType } : {}),
      ...(input.authEndpoint ? { endpoint: input.authEndpoint } : {}),
      ...(input.email ? { email: input.email } : {}),
      ...(input.plan ? { label: input.plan } : {}),
    },
    ...(input.message ? { message: input.message } : {}),
    checkedAt: new Date(NOW - 60_000).toISOString(),
    models: (
      input.models ?? [
        { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
        { slug: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
      ]
    ).map((model) => ({
      slug: model.slug,
      name: model.name,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
    ...(input.groupKey ? { continuation: { groupKey: input.groupKey, capabilities: [] } } : {}),
    ...(windows.length > 0 || input.usageLimits
      ? {
          usageLimits: {
            provider: "codex",
            checkedAt: new Date(NOW - 60_000).toISOString(),
            windows,
            ...input.usageLimits,
          },
        }
      : {}),
  } as unknown as ServerProvider;
}

function makeNonCodexProvider(input: {
  readonly id: string;
  readonly driver: string;
  readonly displayName: string;
  readonly enabled?: boolean;
}): ServerProvider {
  return {
    instanceId: instanceId(input.id),
    driver: input.driver,
    provider: input.driver,
    displayName: input.displayName,
    enabled: input.enabled ?? true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(NOW - 60_000).toISOString(),
    models: [
      { slug: "claude-opus-4-6", name: "Claude Opus 4.6", isCustom: false, capabilities: null },
    ],
    slashCommands: [],
    skills: [],
  } as unknown as ServerProvider;
}

function collectText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return collectText(node.props.children);
  }
  return "";
}

function findElementByTestId(
  node: React.ReactNode,
  testID: string,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByTestId(child, testID);
      if (found) return found;
    }
    return null;
  }
  if (!React.isValidElement(node)) return null;
  const element = node as React.ReactElement<Record<string, unknown>>;
  if (element.props.testID === testID) return element;
  return findElementByTestId(element.props.children as React.ReactNode, testID);
}

function renderWithoutHooks(element: React.ReactElement): React.ReactNode {
  const Component = element.type as (props: unknown) => React.ReactNode;
  return Component(element.props);
}

describe("codexQuotaPool summary & account identity", () => {
  it("defaults codexQuotaPoolEnabled to true and compacts noisy Codex labels", () => {
    expect(isCodexQuotaPoolEnabled(undefined)).toBe(true);
    expect(isCodexQuotaPoolEnabled({ codexQuotaPoolEnabled: false })).toBe(false);
    expect(compactCodexAccountName("Codex · Alice (Business · Fast)")).toBe("Alice");
    expect(
      formatCodexAccountIdentity({
        displayName: "Codex · Bob (Pro 200 · Fast)",
        email: "bob@example.com",
        fallbackKey: "codex-bob",
      }),
    ).toEqual({
      name: "Bob",
      plan: "Pro 200",
      fullName: "Codex · Bob (Pro 200 · Fast)",
    });
    expect(quotaRemainingTone(null)).toBe("unavailable");
    expect(quotaRemainingTone(8)).toBe("critical");
    expect(quotaRemainingTone(25)).toBe("warning");
    expect(quotaRemainingTone(65)).toBe("healthy");
    expect(formatCodexResetDuration(95 * 60_000, codexQuotaPoolText)).toBe("1小时35分");
  });

  it("aggregates pooled 5h/weekly quota with plan weighting, handles expired windows & exhausted accounts", () => {
    const plusAcc = makeCodexProvider({
      id: "codex-plus",
      displayName: "Codex · Plus",
      plan: "ChatGPT Plus Subscription",
      sessionUsed: 20, // 80% remaining, weight 1
      sessionResetsInMs: 4 * 3_600_000,
      weeklyUsed: 50, // 50% remaining, weight 1
      weeklyResetsInMs: 5 * 86_400_000,
    });
    const proAcc = makeCodexProvider({
      id: "codex-pro",
      displayName: "Codex · Pro",
      plan: "ChatGPT Pro 100 Subscription",
      sessionUsed: 60, // 40% remaining, weight 5
      sessionResetsInMs: 2 * 3_600_000,
      weeklyUsed: 20, // 80% remaining, weight 5
      weeklyResetsInMs: 2 * 86_400_000,
    });
    const exhaustedAcc = makeCodexProvider({
      id: "codex-empty",
      displayName: "Codex · Empty",
      plan: "ChatGPT Plus Subscription",
      sessionUsed: 100,
      weeklyUsed: 95,
    });
    const expiredWindowAcc = makeCodexProvider({
      id: "codex-reset-ready",
      displayName: "Codex · ResetReady",
      plan: "ChatGPT Plus Subscription",
      sessionUsed: 100,
      sessionResetsInMs: -5 * 60_000, // already past reset -> treated as 100% remaining
      weeklyUsed: 10,
    });

    const summary = buildCodexQuotaPoolSummary({
      providers: [exhaustedAcc, plusAcc, proAcc, expiredWindowAcc],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeInstanceId: instanceId("codex-plus"),
      now: NOW,
    });

    expect(summary).not.toBeNull();
    expect(summary!.isPooled).toBe(true);
    expect(summary!.totalCount).toBe(4);
    expect(summary!.usableCount).toBe(3);
    // Weighted session: (80*1 + 40*5 + 100*1) / 7 = 380/7 = 54.28 -> 54
    expect(summary!.sessionRemainingPercent).toBe(54);
    expect(summary!.sessionResetsInMs).toBe(2 * 3_600_000);
    // Weighted weekly: (50*1 + 80*5 + 90*1) / 7 = 540/7 = 77.14 -> 77
    expect(summary!.weeklyRemainingPercent).toBe(77);
    expect(summary!.weeklyResetsInMs).toBe(2 * 86_400_000);
    // Active usable account sorts first; exhausted sorts last.
    expect(summary!.accounts[0]?.instanceId).toBe(instanceId("codex-plus"));
    expect(summary!.accounts[summary!.accounts.length - 1]?.instanceId).toBe(
      instanceId("codex-empty"),
    );
    expect(
      summary!.accounts.find((a) => a.instanceId === instanceId("codex-reset-ready"))?.needsRefresh,
    ).toBe(true);
  });

  it("counts only continuation-compatible accounts for the current conversation", () => {
    const active = makeCodexProvider({
      id: "codex-active",
      groupKey: "group-a",
      sessionUsed: 100,
      weeklyUsed: 100,
    });
    const sameGroup = makeCodexProvider({
      id: "codex-same-group",
      groupKey: "group-a",
      sessionUsed: 10,
      weeklyUsed: 20,
    });
    const otherGroup = makeCodexProvider({
      id: "codex-other-group",
      groupKey: "group-b",
      sessionUsed: 10,
      weeklyUsed: 20,
    });
    const unknownQuota = makeCodexProvider({
      id: "codex-unknown-quota",
      groupKey: "group-a",
    });

    const summary = buildCodexQuotaPoolSummary({
      providers: [active, sameGroup, otherGroup, unknownQuota],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeInstanceId: active.instanceId,
      now: NOW,
    });

    expect(summary?.totalCount).toBe(4);
    expect(summary?.totalUsableCount).toBe(3);
    expect(summary?.usableCount).toBe(2);
    expect(summary?.canTakeOverCount).toBe(1);
    expect(summary?.unknownCount).toBe(1);
    expect(
      summary?.accounts.find((account) => account.instanceId === otherGroup.instanceId),
    ).toMatchObject({
      inPool: false,
      usable: true,
    });
    expect(summary?.sessionRemainingPercent).toBe(90);
  });

  it("reports pool-wide auth issue when every Codex account is unauthenticated", () => {
    const expired = makeCodexProvider({
      id: "codex-1",
      email: "a@example.com",
      authStatus: "unauthenticated",
      status: "error",
      message: "Token expired",
    });
    const signedOut = makeCodexProvider({
      id: "codex-2",
      authStatus: "unauthenticated",
      status: "error",
    });

    const summary = buildCodexQuotaPoolSummary({
      providers: [expired, signedOut],
      now: NOW,
    });
    expect(summary?.usableCount).toBe(0);
    expect(summary?.poolAuthIssue).toBe("Sign-in expired");
    expect(
      filterRedundantCodexNotices(
        ["Home · Codex · codex-1: Sign in required", "Home · Claude: Rate limited"],
        summary!.accounts,
      ),
    ).toEqual(["Home · Claude: Rate limited"]);
  });
});

describe("pickBestCodexPoolInstance & collapseCodexProviderGroups", () => {
  it("picks the healthiest account and uses soonest reset within the 5% tie band", () => {
    const activeLow = makeCodexProvider({
      id: "codex-1",
      sessionUsed: 92, // 8% remaining -> over 90% threshold
      weeklyUsed: 30,
    });
    const healthyLaterReset = makeCodexProvider({
      id: "codex-2",
      sessionUsed: 15, // 85% remaining
      sessionResetsInMs: 4 * 3_600_000,
      weeklyUsed: 10,
    });
    const healthySoonerReset = makeCodexProvider({
      id: "codex-3",
      sessionUsed: 18, // 82% remaining -> within 5% of 85%, resets sooner
      sessionResetsInMs: 1 * 3_600_000,
      weeklyUsed: 10,
    });

    const chosen = pickBestCodexPoolInstance({
      providers: [activeLow, healthyLaterReset, healthySoonerReset],
      candidateInstanceIds: [instanceId("codex-1"), instanceId("codex-2"), instanceId("codex-3")],
      activeInstanceId: instanceId("codex-1"),
      threshold: 90,
      now: NOW,
    });
    expect(chosen).toBe(instanceId("codex-3"));

    // Active stays sticky when still below switch threshold.
    const sticky = pickBestCodexPoolInstance({
      providers: [activeLow, healthyLaterReset, healthySoonerReset],
      candidateInstanceIds: [instanceId("codex-1"), instanceId("codex-2"), instanceId("codex-3")],
      activeInstanceId: instanceId("codex-2"),
      threshold: 90,
      now: NOW,
    });
    expect(sticky).toBe(instanceId("codex-2"));
  });

  it("keeps the current account's original model and effort when its catalog drops the prefix", () => {
    const slug = "gpt-6.3-astra";
    const providers = ["codex-a", "codex-b"].map((id) => makeCodexProvider({ id }));
    const groups = providers.map(({ instanceId: id }, index) => {
      const model = index ? slug : "codex/" + slug;
      const provider = { providerKey: id, providerLabel: id, providerDriver: "codex" };
      return {
        ...provider,
        models: [
          {
            ...provider,
            key: id + ":" + model,
            catalogSlug: slug,
            selection: {
              instanceId: id,
              model,
              options: [{ id: "reasoningEffort", value: index ? "low" : "ultra" }],
            },
          },
        ],
      };
    });
    const selection = groups[0]!.models[0]!.selection;
    const result = collapseCodexProviderGroups({
      groups,
      providers,
      activeSelection: selection,
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      favoriteKeys: new Set(["codex-b:" + slug]),
      now: NOW,
      poolLabel: "Codex",
    });
    expect(result.groups[0]?.models).toHaveLength(1);
    expect(result.groups[0]?.models[0]?.selection).toEqual(selection);
    expect(result.pooledFavoriteKeys.has("codex-a:codex/" + slug)).toBe(true);
  });

  it("collapses >= 2 Codex provider groups into one unified group while keeping real keys and favorites", () => {
    const codexA = makeCodexProvider({
      id: "codex-a",
      displayName: "Codex · Account A",
      sessionUsed: 95,
      weeklyUsed: 40,
    });
    const codexB = makeCodexProvider({
      id: "codex-b",
      displayName: "Codex · Account B",
      sessionUsed: 10,
      weeklyUsed: 15,
    });
    const claude = makeNonCodexProvider({
      id: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
    });

    const makeOption = (
      inst: string,
      driver: string,
      providerLabel: string,
      model: string,
    ): PooledModelOptionLike => ({
      key: `${inst}:${model}`,
      providerKey: inst,
      providerLabel,
      providerDriver: driver,
      selection: { instanceId: instanceId(inst), model },
    });

    const groups: ReadonlyArray<PooledProviderGroupLike<PooledModelOptionLike>> = [
      {
        providerKey: "codex-a",
        providerLabel: "Codex · Account A",
        models: [
          makeOption("codex-a", "codex", "Codex · Account A", "gpt-6.2-sol"),
          makeOption("codex-a", "codex", "Codex · Account A", "gpt-6.1-terra"),
        ],
      },
      {
        providerKey: "claudeAgent",
        providerLabel: "Claude",
        models: [makeOption("claudeAgent", "claudeAgent", "Claude", "claude-opus-4-6")],
      },
      {
        providerKey: "codex-b",
        providerLabel: "Codex · Account B",
        models: [
          makeOption("codex-b", "codex", "Codex · Account B", "gpt-6.2-sol"),
          makeOption("codex-b", "codex", "Codex · Account B", "gpt-6.1-terra"),
        ],
      },
    ];

    const collapsed = collapseCodexProviderGroups({
      groups,
      providers: [codexA, codexB, claude],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId: instanceId("codex-a"), model: "gpt-6.2-sol" },
      favoriteKeys: new Set(["codex-a:gpt-6.1-terra"]),
      now: NOW,
      poolLabel: "Codex（智能额度池 · 自动切号）",
    });

    expect(collapsed.isPooled).toBe(true);
    expect(collapsed.groups).toHaveLength(2);
    expect(collapsed.groups[0]?.providerKey).toBe(CODEX_QUOTA_POOL_GROUP_KEY);
    expect(collapsed.groups[0]?.providerLabel).toBe("Codex（智能额度池 · 自动切号）");
    expect(collapsed.groups[1]?.providerKey).toBe("claudeAgent");

    const unifiedModels = collapsed.groups[0]!.models;
    expect(unifiedModels).toHaveLength(2);
    // Active selection keeps its real key for highlight matching; non-active picks healthiest account B.
    expect(unifiedModels[0]?.key).toBe("codex-a:gpt-6.2-sol");
    expect(unifiedModels[1]?.key).toBe("codex-b:gpt-6.1-terra");
    // Favorite on account A propagates to the unified account B key for the same slug.
    expect(collapsed.pooledFavoriteKeys.has("codex-b:gpt-6.1-terra")).toBe(true);
    expect(collapsed.pooledFavoriteKeys.has("codex-a:gpt-6.1-terra")).toBe(true);
    expect(collapsed.representativeInstanceId).toBe(instanceId("codex-b"));

    // Disabled setting leaves all groups separate.
    const uncollapsed = collapseCodexProviderGroups({
      groups,
      providers: [codexA, codexB, claude],
      settings: { codexQuotaPoolEnabled: false, codexQuotaPoolThreshold: 90 },
      favoriteKeys: new Set(),
      now: NOW,
      poolLabel: "Codex（智能额度池 · 自动切号）",
    });
    expect(uncollapsed.isPooled).toBe(false);
    expect(uncollapsed.groups).toHaveLength(3);
  });

  it("excludes custom-endpoint and apiKey Codex instances from quota pool and keeps them as standalone picker groups", () => {
    const officialA = makeCodexProvider({
      id: "codex-a",
      displayName: "Codex · Official A",
      sessionUsed: 80,
      weeklyUsed: 20,
    });
    const officialB = makeCodexProvider({
      id: "codex-b",
      displayName: "Codex · Official B",
      sessionUsed: 15,
      weeklyUsed: 10,
    });
    const bridgedBB = makeCodexProvider({
      id: "codex-bb",
      displayName: "ChatGPT - BB",
      authType: "customEndpoint",
      authEndpoint: "https://bb.relay.example/v1",
      sessionUsed: 0,
      weeklyUsed: 0,
    });
    const apiKeyCodex = makeCodexProvider({
      id: "codex-api-key",
      displayName: "Codex API Key",
      authType: "apiKey",
    });

    // 1. Summary collects only official subscription Codex accounts.
    const summaryWithTwoOfficial = buildCodexQuotaPoolSummary({
      providers: [officialA, officialB, bridgedBB, apiKeyCodex],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeInstanceId: instanceId("codex-bb"),
      now: NOW,
    });
    expect(summaryWithTwoOfficial).not.toBeNull();
    expect(summaryWithTwoOfficial!.isPooled).toBe(true);
    expect(summaryWithTwoOfficial!.totalCount).toBe(2);
    expect(summaryWithTwoOfficial!.activeInstanceId).toBeNull();
    expect(summaryWithTwoOfficial!.accounts.map((a) => a.instanceId)).toEqual([
      instanceId("codex-b"),
      instanceId("codex-a"),
    ]);

    // 1 official + 1 customEndpoint must NOT form a multi-account pool.
    const summaryWithOneOfficial = buildCodexQuotaPoolSummary({
      providers: [officialA, bridgedBB],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      now: NOW,
    });
    expect(summaryWithOneOfficial?.totalCount).toBe(1);
    expect(summaryWithOneOfficial?.isPooled).toBe(false);

    // 2. pickBestCodexPoolInstance ignores customEndpoint even when preferred or active.
    const best = pickBestCodexPoolInstance({
      providers: [officialA, officialB, bridgedBB],
      candidateInstanceIds: [instanceId("codex-bb"), instanceId("codex-a"), instanceId("codex-b")],
      activeInstanceId: instanceId("codex-bb"),
      preferredInstanceId: instanceId("codex-bb"),
      threshold: 90,
      now: NOW,
    });
    expect(best).toBe(instanceId("codex-b"));
    expect(
      pickBestCodexPoolInstance({
        providers: [bridgedBB],
        candidateInstanceIds: [instanceId("codex-bb")],
        now: NOW,
      }),
    ).toBeNull();

    // 3. collapseCodexProviderGroups collapses only official accounts and preserves ChatGPT - BB standalone.
    const makeOption = (
      inst: string,
      providerLabel: string,
      model: string,
    ): PooledModelOptionLike => ({
      key: `${inst}:${model}`,
      providerKey: inst,
      providerLabel,
      providerDriver: "codex",
      selection: { instanceId: instanceId(inst), model },
    });

    const groups: ReadonlyArray<PooledProviderGroupLike<PooledModelOptionLike>> = [
      {
        providerKey: "codex-a",
        providerLabel: "Codex · Official A",
        models: [makeOption("codex-a", "Codex · Official A", "gpt-6.2-sol")],
      },
      {
        providerKey: "codex-bb",
        providerLabel: "ChatGPT - BB",
        models: [makeOption("codex-bb", "ChatGPT - BB", "gpt-6.2-sol")],
      },
      {
        providerKey: "codex-b",
        providerLabel: "Codex · Official B",
        models: [makeOption("codex-b", "Codex · Official B", "gpt-6.2-sol")],
      },
    ];

    const collapsed = collapseCodexProviderGroups({
      groups,
      providers: [officialA, officialB, bridgedBB],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      activeSelection: { instanceId: instanceId("codex-bb"), model: "gpt-6.2-sol" },
      favoriteKeys: new Set(["codex-bb:gpt-6.2-sol"]),
      now: NOW,
      poolLabel: "Codex（智能额度池 · 自动切号）",
    });

    expect(collapsed.isPooled).toBe(true);
    expect(collapsed.groups).toHaveLength(2);
    expect(collapsed.groups[0]?.providerKey).toBe(CODEX_QUOTA_POOL_GROUP_KEY);
    expect(collapsed.groups[0]?.models[0]?.selection.instanceId).toBe(instanceId("codex-b"));
    expect(collapsed.groups[1]?.providerKey).toBe("codex-bb");
    expect(collapsed.groups[1]?.providerLabel).toBe("ChatGPT - BB");
    expect(collapsed.groups[1]?.models[0]?.key).toBe("codex-bb:gpt-6.2-sol");
    expect(collapsed.pooledCodexInstanceIds.has(instanceId("codex-bb"))).toBe(false);
    expect([...collapsed.pooledFavoriteKeys]).toEqual(["codex-bb:gpt-6.2-sol"]);

    // With only 1 official + 1 customEndpoint, neither collapses.
    const unpooledSingleOfficial = collapseCodexProviderGroups({
      groups: [groups[0]!, groups[1]!],
      providers: [officialA, bridgedBB],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      favoriteKeys: new Set(),
      now: NOW,
      poolLabel: "Codex（智能额度池 · 自动切号）",
    });
    expect(unpooledSingleOfficial.isPooled).toBe(false);
    expect(unpooledSingleOfficial.groups.map((g) => g.providerKey)).toEqual([
      "codex-a",
      "codex-bb",
    ]);

    // 4. Auto-switch notice ignores fallback involving custom-endpoint Codex.
    const fallbackNotice = extractLatestCodexQuotaSwitchNotice({
      runs: [
        {
          id: runId("run:1"),
          ordinal: 1,
          status: "failed",
          providerInstanceId: instanceId("codex-a"),
          modelSelection: { instanceId: instanceId("codex-a"), model: "gpt-6.2-sol" },
        },
        {
          id: runId("run:2"),
          ordinal: 2,
          status: "completed",
          providerInstanceId: instanceId("codex-bb"),
          modelSelection: { instanceId: instanceId("codex-bb"), model: "gpt-6.2-sol" },
          providerFallbackOfRunId: runId("run:1"),
        },
      ],
      providers: [officialA, bridgedBB],
    });
    expect(fallbackNotice).toBeNull();
  });
});

describe("Codex quota auto-switch notice extraction & banner", () => {
  beforeEach(() => {
    localeRef.current = "zh-CN";
    selectionAsyncMock.mockClear();
  });

  it("parses Codex account switch notices and ignores model-capacity fallback strings", () => {
    expect(
      parseCodexQuotaSwitchMessage(
        "Codex · 主号 (Business) 额度已用完或触发限流，已自动切到 Codex · 备号 (Pro)。",
      ),
    ).toEqual({
      from: "主号",
      to: "备号",
      quotaOrRateLimit: true,
    });

    expect(parseCodexQuotaSwitchMessage("已从 Codex · 账号1 自动切换到 Codex · 账号2")).toEqual({
      from: "账号1",
      to: "账号2",
      quotaOrRateLimit: false,
    });

    // Must not overlap with ModelFallbackBanner messages.
    expect(
      parseCodexQuotaSwitchMessage(
        "gpt-6.2-sol 当前满载或限流，已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra",
      ),
    ).toBeNull();
    expect(
      parseCodexQuotaSwitchMessage(
        "已从 Codex 主号（gpt-6.2-sol）自动切换到 Codex 备用（gpt-6.1-terra）",
      ),
    ).toBeNull();
  });

  it("extracts notice from run metadata, renders Chinese banner, and dismisses cleanly", () => {
    const codexA = makeCodexProvider({
      id: "codex-a",
      displayName: "Codex · Alpha (Business · Fast)",
    });
    const codexB = makeCodexProvider({
      id: "codex-b",
      displayName: "Codex · Beta (Pro · Fast)",
    });
    const currentSelection: ModelSelection = {
      instanceId: instanceId("codex-b"),
      model: "gpt-6.2-sol",
    };
    const runs: ReadonlyArray<CodexQuotaSwitchRunLike> = [
      {
        id: runId("run:1"),
        ordinal: 1,
        status: "completed",
        providerInstanceId: instanceId("codex-b"),
        modelSelection: currentSelection,
        codexQuotaPoolFromInstanceId: instanceId("codex-a"),
      },
    ];

    const notice = extractLatestCodexQuotaSwitchNotice({
      runs,
      providers: [codexA, codexB],
      currentModelSelection: currentSelection,
    });
    expect(notice).toMatchObject({
      fromAccountName: "Alpha",
      toAccountName: "Beta",
      reason: "threshold",
    });

    const copy = formatCodexQuotaSwitchBannerCopy(notice!, codexQuotaPoolText);
    expect(copy.title).toBe("已自动切到 Beta");
    expect(copy.detail).toContain("Alpha");

    const onDismiss = vi.fn();
    const tree = renderWithoutHooks(
      React.createElement(CodexQuotaSwitchNoticeBanner, {
        runs,
        providers: [codexA, codexB],
        currentModelSelection: currentSelection,
        onDismiss,
      }),
    );

    expect(tree).not.toBeNull();
    const text = collectText(tree);
    expect(text).toContain("已自动切到 Beta");
    expect(text).toContain("Alpha");

    const dismissButton = findElementByTestId(tree, "codex-quota-switch-dismiss");
    expect(dismissButton).not.toBeNull();
    (dismissButton!.props.onPress as () => void)();
    expect(selectionAsyncMock).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(notice!.id);

    // Once current model switches to a different account, banner hides.
    expect(
      isCodexQuotaSwitchNoticeActive(
        notice,
        { instanceId: instanceId("codex-a"), model: "gpt-6.2-sol" },
        null,
      ),
    ).toBe(false);
    expect(isCodexQuotaSwitchNoticeActive(notice, currentSelection, notice!.id)).toBe(false);
  });

  it("skips provider-fallback runs that also changed the model slug so ModelFallbackBanner owns them", () => {
    const codexA = makeCodexProvider({ id: "codex-a", displayName: "Codex · A" });
    const codexB = makeCodexProvider({ id: "codex-b", displayName: "Codex · B" });
    const runs: ReadonlyArray<CodexQuotaSwitchRunLike> = [
      {
        id: runId("run:1"),
        ordinal: 1,
        status: "failed",
        providerInstanceId: instanceId("codex-a"),
        modelSelection: { instanceId: instanceId("codex-a"), model: "gpt-6.2-sol" },
      },
      {
        id: runId("run:2"),
        ordinal: 2,
        status: "completed",
        providerInstanceId: instanceId("codex-b"),
        modelSelection: { instanceId: instanceId("codex-b"), model: "gpt-6.1-terra" },
        providerFallbackOfRunId: runId("run:1"),
      },
    ];

    expect(
      extractLatestCodexQuotaSwitchNotice({
        runs,
        providers: [codexA, codexB],
      }),
    ).toBeNull();
  });
});

describe("model & provider fallback chain helpers", () => {
  it("resolves built-in defaults, custom overrides, reorder/append/remove, and provider instances", () => {
    const defaultSource = Object.keys(DEFAULT_MODEL_FALLBACK_CHAINS)[0];
    if (defaultSource) {
      const builtIn = resolveEffectiveModelFallbackChain(undefined, defaultSource);
      expect(builtIn.isDefault).toBe(true);
      expect(builtIn.chain).toEqual(DEFAULT_MODEL_FALLBACK_CHAINS[defaultSource]);
      expect(canRestoreModelFallbackDefault(undefined, defaultSource)).toBe(false);

      const overridden = { [defaultSource]: ["custom-backup"] };
      expect(resolveEffectiveModelFallbackChain(overridden, defaultSource)).toEqual({
        chain: ["custom-backup"],
        isDefault: false,
      });
      expect(canRestoreModelFallbackDefault(overridden, defaultSource)).toBe(true);
    }

    const summaries = collectEffectiveModelFallbackSummaries({
      "gpt-6.2-sol": ["gpt-6.1-terra", "gpt-5.4"],
    });
    expect(summaries.some((item) => item.source === "gpt-6.2-sol")).toBe(true);

    const catalog = collectFallbackModelCatalogOptions([makeCodexProvider({ id: "codex-1" })], {
      "gpt-6.2-sol": ["custom-fast"],
    });
    expect(catalog.some((entry) => entry.slug === "gpt-6.2-sol")).toBe(true);
    expect(catalog.some((entry) => entry.slug === "custom-fast")).toBe(true);

    expect(reorderFallbackItems(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(reorderFallbackItems(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(appendFallbackItem(["a"], "  b  ", "src")).toEqual(["a", "b"]);
    expect(appendFallbackItem(["a"], "src", "src")).toEqual(["a"]);
    expect(appendFallbackItem(["a"], "a", "src")).toEqual(["a"]);
    expect(removeFallbackItemAt(["a", "b", "c"], 1)).toEqual(["a", "c"]);

    const providerEntries = resolveProviderFallbackInstances(
      [
        makeCodexProvider({ id: "codex-1", displayName: "Codex · One" }),
        makeNonCodexProvider({ id: "claude-1", driver: "claudeAgent", displayName: "Claude" }),
      ],
      {
        providerInstances: {
          [instanceId("codex-1")]: {
            driver: "codex",
            enabled: true,
            billingMode: "subscription",
          },
          [instanceId("openai-api")]: {
            driver: "codex",
            displayName: "Codex API",
            enabled: true,
            billingMode: "api",
          },
        } as ServerSettings["providerInstances"],
      },
    );
    expect(providerEntries.map((entry) => entry.instanceId)).toEqual([
      instanceId("codex-1"),
      instanceId("claude-1"),
      instanceId("openai-api"),
    ]);
    expect(providerEntries[2]?.billingMode).toBe("api");
  });
});

describe("cross-account Codex reasoning effort memory", () => {
  beforeEach(() => {
    mockPersistFn.mockClear();
    appAtomRegistry.set(modelOptionMemoryAtom, {});
    registerProviderDriverLookup(null);
  });

  afterEach(() => {
    registerProviderDriverLookup(null);
  });

  it("preserves reasoning effort across pooled Codex accounts including custom instance IDs", () => {
    const driverById = new Map<ProviderInstanceId, string>([
      [instanceId("work-main"), "codex"],
      [instanceId("work-backup"), "codex"],
      [instanceId("claude-main"), "claudeAgent"],
    ]);
    registerProviderDriverLookup((id) => driverById.get(id) ?? null);

    rememberModelOptions("work-main", "gpt-6.2-sol", [{ id: "reasoningEffort", value: "xhigh" }]);
    expect(mockPersistFn).toHaveBeenCalledTimes(1);

    // Switching to another Codex account restores xhigh reasoning effort seamlessly.
    const backupPick: ModelSelection = {
      instanceId: instanceId("work-backup"),
      model: "gpt-6.2-sol",
    };
    const restoredOnBackup = withRememberedModelOptions(backupPick);
    expect(restoredOnBackup.options).toEqual([{ id: "reasoningEffort", value: "xhigh" }]);

    // Updating effort on account #2 propagates back when returning to account #1.
    rememberModelOptions("work-backup", "gpt-6.2-sol", [
      { id: "reasoningEffort", value: "medium" },
    ]);
    const mainPick: ModelSelection = {
      instanceId: instanceId("work-main"),
      model: "gpt-6.2-sol",
    };
    const restoredOnMain = withRememberedModelOptions(mainPick);
    expect(restoredOnMain.options).toEqual([{ id: "reasoningEffort", value: "medium" }]);

    // Non-Codex driver stays isolated.
    const claudePick: ModelSelection = {
      instanceId: instanceId("claude-main"),
      model: "gpt-6.2-sol",
    };
    const unrelatedClaude = withRememberedModelOptions(claudePick);
    expect(unrelatedClaude.options).toBeUndefined();
  });
});

describe("unified quota card builders for mobile providers", () => {
  it("shows WorkBuddy credits without changing the Magpie Codex card", () => {
    const key = "env-1:magpie";
    const codex = {
      key,
      label: "Magpie 智能",
      quotaAccounts: [
        {
          id: "magpie-codex",
          label: "Magpie 智能换号 · 11/14 个账号有额度",
          providerInstanceId: "codex",
          windows: [
            makeWindow({ id: "primary", kind: "session", label: "Session", usedPercent: 31 }),
            makeWindow({ id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 21 }),
          ],
        },
      ],
      now: NOW,
    };
    const sources = [
      codex,
      {
        key: "env-1:workbuddy",
        label: "WorkBuddy",
        locale: "en-US",
        now: NOW,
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
                resetsAt: new Date(NOW + 86_400_000).toISOString(),
                amount: { used: 0, limit: 1000, unit: "credits" },
              },
              {
                id: "extra-credits",
                kind: "other",
                label: "Extra credits",
                usedPercent: 0,
                amount: { used: 0, limit: 6053, unit: "credits" },
              },
            ],
          },
        ],
      },
    ] satisfies Parameters<typeof buildHttpQuotaSourceUnifiedCard>[0][];
    const [card, workBuddy] = sources.map(buildHttpQuotaSourceUnifiedCard);
    expect(card?.driver).toBe("codex");
    expect(card?.magpie).toEqual({ total: 14, available: 11, pending: 0 });
    expect(card?.accounts[0]?.detailTarget).toEqual({ quotaSourceKey: key });
    expect(card?.windows.map((window) => window.percent)).toEqual([69, 79]);
    expect(workBuddy).toMatchObject({
      title: "WorkBuddy",
      driver: null,
      workBuddy: {
        accountCount: 2,
        remaining: "7,053",
        balances: [{ amount: "1,000" }, { amount: "6,053" }],
      },
      windows: [
        {
          label: "Monthly credits",
          balanceLabel: "1,000 / 1,000 left",
          percent: 100,
          resetsInMs: 86_400_000,
        },
        {
          label: "Extra credits",
          balanceLabel: "6,053 / 6,053 left",
          percent: 100,
          resetsInMs: null,
        },
      ],
    });
  });

  it("labels a lone Codex that is not installed unavailable, not out of quota", () => {
    const summary = buildCodexQuotaPoolSummary({
      providers: [makeCodexProvider({ id: "codex", installed: false, status: "error" })],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      now: NOW,
    })!;
    const card = buildCodexUnifiedQuotaCard({
      environmentId: "env-1",
      environmentLabel: null,
      summary,
      limitAccountByInstanceId: new Map(),
      codexPoolWindows: [],
      t: codexQuotaPoolText,
    });
    expect(card.badges.map((badge) => badge.text)).toEqual(["不可用"]);
  });

  it("builds uniform Codex smart pool, Claude, Antigravity (Gemini), Cursor, and HTTP quota cards", () => {
    const codexA = makeCodexProvider({
      id: "codex-a",
      displayName: "Codex · Alpha (Business · Fast)",
      sessionUsed: 10,
      weeklyUsed: 25,
    });
    const codexB = makeCodexProvider({
      id: "codex-b",
      displayName: "Codex · Beta (Plus)",
      sessionUsed: 30,
      weeklyUsed: 55,
    });
    const codexSummary = buildCodexQuotaPoolSummary({
      providers: [codexA, codexB],
      settings: { codexQuotaPoolEnabled: true, codexQuotaPoolThreshold: 90 },
      now: NOW,
    })!;
    const codexCard = buildCodexUnifiedQuotaCard({
      environmentId: "env-1",
      environmentLabel: null,
      summary: codexSummary,
      limitAccountByInstanceId: new Map(),
      codexPoolWindows: [],
      t: codexQuotaPoolText,
    });
    expect(codexCard.title).toBe("Codex 智能额度池");
    expect(codexCard.badges.map((badge) => badge.text)).toEqual([
      "智能额度池 · 阈值 90%",
      "2/2 可用",
    ]);
    expect(codexCard.windows.map((window) => window.label)).toEqual(["5 小时", "每周"]);
    expect(codexCard.accounts).toHaveLength(2);

    const agyAccount: LimitAccount = {
      key: "env-1:antigravity",
      driver: "antigravity" as ServerProvider["driver"],
      displayName: "Antigravity",
      email: "user@example.com",
      plan: "Ultra",
      accentColor: undefined,
      environments: [{ environmentId: EnvironmentId.make("env-1"), label: "Mac Mini" }],
      sourceLabel: null,
      redeem: null,
      limits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [
          makeWindow({
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT (shared) · Weekly",
            usedPercent: 100,
            resetsInMs: 86_400_000,
          }),
          makeWindow({
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 4,
            resetsInMs: 16 * 60_000,
          }),
          makeWindow({
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 31,
            resetsInMs: 41 * 3_600_000,
          }),
        ],
      },
    };
    const agyPool = collectLimitPools([agyAccount], NOW)[0]!;
    const agyCard = buildLimitPoolUnifiedQuotaCard({
      pool: agyPool,
      driverLabel: "Antigravity",
      now: NOW,
      t: codexQuotaPoolText,
    });
    expect(agyCard.title).toBe("Antigravity (Gemini)");
    expect(agyCard.windows.map((window) => window.label)).toEqual([
      "Gemini · 5 小时",
      "Gemini · 每周",
    ]);
    expect(agyCard.badges.map((badge) => badge.text)).toEqual(["可用"]);
    expect(agyCard.windows[0]?.percent).toBe(96);
    expect(agyCard.accounts).toHaveLength(1);
    expect(agyCard.accounts[0]).toMatchObject({
      environmentLabel: "Mac Mini",
      identityLabel: "user@example.com",
    });
    expect(agyCard.accounts[0]?.usable).toBe(true);
    expect(agyCard.singleAccountDetailTarget).toMatchObject({ accountKey: "env-1:antigravity" });

    const claudeAccounts: LimitAccount[] = [
      {
        ...agyAccount,
        key: "env-1:claude-1",
        driver: "claudeAgent" as ServerProvider["driver"],
        displayName: "Claude · Work (Max)",
        limits: {
          checkedAt: new Date(NOW).toISOString(),
          windows: [
            makeWindow({ id: "five_hour", kind: "session", label: "5-hour", usedPercent: 20 }),
            makeWindow({ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 40 }),
          ],
        },
      },
      {
        ...agyAccount,
        key: "env-1:claude-2",
        driver: "claudeAgent" as ServerProvider["driver"],
        displayName: "Claude · Backup (Pro)",
        limits: {
          checkedAt: new Date(NOW).toISOString(),
          windows: [
            makeWindow({ id: "five_hour", kind: "session", label: "5-hour", usedPercent: 100 }),
            makeWindow({ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 60 }),
          ],
        },
      },
    ];
    const claudePool = collectLimitPools(claudeAccounts, NOW)[0]!;
    const claudeCard = buildLimitPoolUnifiedQuotaCard({
      pool: claudePool,
      driverLabel: "Claude",
      now: NOW,
      t: codexQuotaPoolText,
    });
    expect(claudeCard.title).toBe("Claude");
    expect(claudeCard.badges.map((badge) => badge.text)).toEqual(["2 个账号", "1/2 可用"]);
    expect(claudeCard.accounts.map((account) => account.name)).toEqual(["Backup", "Work"]);
    expect(claudeCard.accounts.map((account) => account.plan)).toEqual(["Pro", "Max"]);
    expect(claudeCard.singleAccountDetailTarget).toBeUndefined();

    expect(unifiedQuotaProviderTitle("cursor", "Cursor")).toBe("Cursor");
    expect(
      formatUnifiedQuotaWindowLabel(
        { id: "autoPercentUsed", kind: "monthly", label: "Cursor Models" },
        "cursor",
        codexQuotaPoolText,
      ),
    ).toBe("Cursor 模型");
    expect(
      orderProviderLimitWindows("antigravity", [{ id: "3p-weekly" }, { id: "gemini-5h" }]).map(
        (item) => item.id,
      ),
    ).toEqual(["gemini-5h", "3p-weekly"]);

    const httpCard = buildHttpQuotaSourceUnifiedCard({
      key: "env-1:hub",
      label: "Team Relay",
      quotaAccounts: [
        {
          id: "acc-1",
          label: "Node A",
          windows: [makeWindow({ id: "w1", kind: "weekly", label: "Weekly", usedPercent: 20 })],
        },
        {
          id: "acc-2",
          label: "Node B",
          windows: [makeWindow({ id: "w1", kind: "weekly", label: "Weekly", usedPercent: 40 })],
        },
      ],
      now: NOW,
      t: codexQuotaPoolText,
    });
    expect(httpCard.title).toBe("Team Relay");
    expect(httpCard.badges.map((badge) => badge.text)).toEqual(["2 个账号", "2/2 可用"]);
    expect(httpCard.windows[0]?.percent).toBe(70);
    expect(httpCard.accounts).toHaveLength(2);
  });
});

it("localizes numeric window durations, including prefixed labels", () => {
  expect(
    formatUnifiedQuotaWindowLabel({ id: "weekly", kind: "weekly", label: "7 days" }, "codex"),
  ).toBe("7 天");
  expect(
    formatUnifiedQuotaWindowLabel(
      { id: "gemini-monthly", kind: "monthly", label: "Gemini · 30-day" },
      "antigravity",
    ),
  ).toBe("Gemini · 30 天");
});
