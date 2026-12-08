import {
  EnvironmentId,
  PHONE_LOCAL_ENV_ID,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../state/session", () => ({
  usePreparedConnection: () => Option.none(),
}));

import {
  __resetCustomApiBalanceStoreForTests,
  collectMobileCustomApiBalanceProviders,
  fetchCachedCustomApiBalance,
  getCachedCustomApiBalance,
  getLatestGroupCachedCustomApiBalance,
  recordCustomApiBalanceResult,
  summarizeCustomApiBalances,
  summarizeMobileCustomApiBalanceEntries,
  type CustomApiBalanceCacheEntry,
} from "./customApiBalanceStore";
import type { CustomApiBalanceData } from "./customApiClient";

const envId = EnvironmentId.make("env-mobile");

function makeServerProvider(input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName: string;
  readonly endpoint?: string;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      ...(input.endpoint ? { endpoint: input.endpoint } : {}),
    },
    checkedAt: "2026-12-01T06:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  };
}

function makeBalance(
  endpoint: string,
  remaining: number,
  overrides?: Partial<CustomApiBalanceData>,
): CustomApiBalanceData {
  return {
    ok: true,
    checkedAt: "2026-12-01T06:00:00.000Z",
    providerType: "sub2api",
    endpoint,
    currency: "USD",
    unlimited: false,
    remaining,
    ...overrides,
  };
}

describe("mobile customApiBalanceStore deduplication & site display", () => {
  beforeEach(() => {
    __resetCustomApiBalanceStoreForTests();
  });

  it("deduplicates customApi + bridged Claude Code + bridged Codex on the same relay host", () => {
    const customApi = makeServerProvider({
      instanceId: "bb-custom",
      driver: "customApi",
      displayName: "BB",
      endpoint: "https://sub2api.bb.test",
    });
    const bridgedClaude = makeServerProvider({
      instanceId: "bb-claude",
      driver: "claudeAgent",
      displayName: "Claude Code - BB",
      endpoint: "https://sub2api.bb.test",
    });
    const bridgedCodex = makeServerProvider({
      instanceId: "bb-codex",
      driver: "codex",
      displayName: "Codex - BB",
      endpoint: "https://sub2api.bb.test",
    });

    const providerInstances: ServerSettings["providerInstances"] = {
      [customApi.instanceId]: {
        driver: customApi.driver,
        displayName: "BB",
        config: { baseUrl: "https://sub2api.bb.test/v1" },
      },
      [bridgedClaude.instanceId]: {
        driver: bridgedClaude.driver,
        displayName: "Claude Code - BB",
        config: { customApiBaseUrl: "https://sub2api.bb.test/" },
      },
      [bridgedCodex.instanceId]: {
        driver: bridgedCodex.driver,
        displayName: "Codex - BB",
        config: { customApiBaseUrl: "https://sub2api.bb.test/v1/responses" },
      },
    };

    const collected = collectMobileCustomApiBalanceProviders(
      envId,
      [bridgedClaude, bridgedCodex, customApi],
      providerInstances,
    );

    recordCustomApiBalanceResult(
      envId,
      customApi.instanceId,
      makeBalance("https://sub2api.bb.test", 25.94),
      1000,
    );
    recordCustomApiBalanceResult(
      envId,
      bridgedClaude.instanceId,
      makeBalance("https://sub2api.bb.test", 25.94),
      2000,
    );
    recordCustomApiBalanceResult(
      envId,
      bridgedCodex.instanceId,
      makeBalance("https://sub2api.bb.test", 25.94),
      3000,
    );

    const summary = summarizeMobileCustomApiBalanceEntries(
      collected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
      { locale: "zh" },
    );

    expect(summary.configuredCount).toBe(1);
    expect(summary.resolvedCount).toBe(1);
    expect(summary.sites).toHaveLength(1);
    expect(summary.sites[0]?.siteName).toBe("BB");
    expect(summary.sites[0]?.remainingUsd).toBe(25.94);
    expect(summary.displayLabel).toBe("BB $25.94");
    expect(summary.formattedAmount).toBe("$25.94");
    expect(summary.siteNamesLabel).toBe("BB");

    // Legacy raw entry summarizer also avoids double-counting identical endpoints.
    const rawEntries: ReadonlyArray<CustomApiBalanceCacheEntry | null> = collected.map((p) =>
      getCachedCustomApiBalance(envId, p.instanceId),
    );
    expect(summarizeCustomApiBalances(rawEntries, 3).formattedAmount).toBe("$25.94");
  });

  it("uses concise domain name when no custom site name exists, and formats unlimited sites", () => {
    const generic = makeServerProvider({
      instanceId: "codex-generic",
      driver: "codex",
      displayName: "Codex",
      endpoint: "https://sub2api.xxx.test",
    });
    const collected = collectMobileCustomApiBalanceProviders(envId, [generic]);
    recordCustomApiBalanceResult(
      envId,
      generic.instanceId,
      makeBalance("https://sub2api.xxx.test", 25.94),
      1000,
    );

    const finite = summarizeMobileCustomApiBalanceEntries(
      collected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
      { locale: "zh" },
    );
    expect(finite.displayLabel).toBe("sub2api.xxx.test $25.94");

    const unlimitedProvider = makeServerProvider({
      instanceId: "bb-unlimited",
      driver: "customApi",
      displayName: "BB",
      endpoint: "https://bb.test",
    });
    const unlimitedCollected = collectMobileCustomApiBalanceProviders(envId, [unlimitedProvider]);
    recordCustomApiBalanceResult(
      envId,
      unlimitedProvider.instanceId,
      makeBalance("https://bb.test", 0, { unlimited: true, remaining: undefined }),
      2000,
    );
    const unlimited = summarizeMobileCustomApiBalanceEntries(
      unlimitedCollected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
      { locale: "zh" },
    );
    expect(unlimited.displayLabel).toBe("BB 不限量");
    expect(unlimited.hasUnlimited).toBe(true);
  });

  it("displays 2 different sites separately and compacts 3+ sites with accurate totals", () => {
    const siteA = makeServerProvider({
      instanceId: "bb",
      driver: "customApi",
      displayName: "BB",
      endpoint: "https://bb.test",
    });
    const siteB = makeServerProvider({
      instanceId: "anyrouter",
      driver: "customApi",
      displayName: "AnyRouter",
      endpoint: "https://anyrouter.test",
    });
    const siteC = makeServerProvider({
      instanceId: "sub2",
      driver: "customApi",
      displayName: "Sub2",
      endpoint: "https://sub2.test",
    });

    recordCustomApiBalanceResult(envId, siteA.instanceId, makeBalance("https://bb.test", 25.94));
    recordCustomApiBalanceResult(
      envId,
      siteB.instanceId,
      makeBalance("https://anyrouter.test", 12),
    );
    recordCustomApiBalanceResult(envId, siteC.instanceId, makeBalance("https://sub2.test", 8));

    const twoCollected = collectMobileCustomApiBalanceProviders(envId, [siteA, siteB]);
    const twoSummary = summarizeMobileCustomApiBalanceEntries(
      twoCollected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
      { locale: "zh" },
    );
    expect(twoSummary.displayLabel).toBe("BB $25.94 · AnyRouter $12.00");
    expect(twoSummary.formattedAmount).toBe("$37.94");

    const threeCollected = collectMobileCustomApiBalanceProviders(envId, [siteA, siteB, siteC]);
    const threeSummary = summarizeMobileCustomApiBalanceEntries(
      threeCollected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
      { locale: "zh" },
    );
    expect(threeSummary.displayLabel).toBe("BB 等 3 站 $45.94");
    expect(threeSummary.formattedAmount).toBe("$45.94");
  });

  it("distinguishes separate secretRef accounts on the same host and resolves latest group cache entry", () => {
    const a = makeServerProvider({
      instanceId: "or-a",
      driver: "customApi",
      displayName: "OpenRouter A",
      endpoint: "https://openrouter.ai",
    });
    const b = makeServerProvider({
      instanceId: "or-b",
      driver: "customApi",
      displayName: "OpenRouter B",
      endpoint: "https://openrouter.ai",
    });
    const providerInstances: ServerSettings["providerInstances"] = {
      [a.instanceId]: {
        driver: a.driver,
        config: {
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: { provider: SecretProviderId.make("vault"), reference: "a" },
        },
      },
      [b.instanceId]: {
        driver: b.driver,
        config: {
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: { provider: SecretProviderId.make("vault"), reference: "b" },
        },
      },
    };
    recordCustomApiBalanceResult(
      envId,
      a.instanceId,
      makeBalance("https://openrouter.ai", 10),
      100,
    );
    recordCustomApiBalanceResult(
      envId,
      b.instanceId,
      makeBalance("https://openrouter.ai", 15),
      200,
    );

    const collected = collectMobileCustomApiBalanceProviders(envId, [a, b], providerInstances);
    const summary = summarizeMobileCustomApiBalanceEntries(
      collected.map((provider) => ({
        provider,
        entry: getCachedCustomApiBalance(envId, provider.instanceId),
      })),
    );
    expect(summary.sites).toHaveLength(2);
    expect(summary.formattedAmount).toBe("$25.00");

    const latest = getLatestGroupCachedCustomApiBalance(envId, [a.instanceId, b.instanceId]);
    expect(latest?.data?.remaining).toBe(15);
  });

  it("skips phone-local environments completely without querying custom API balances (P1-5)", async () => {
    const phoneLocalEnvId = EnvironmentId.make(PHONE_LOCAL_ENV_ID);
    const localDeepSeek = makeServerProvider({
      instanceId: "local_deepseek",
      driver: "customApi",
      displayName: "DeepSeek",
      endpoint: "https://api.deepseek.com/v1",
    });
    const providerInstances: ServerSettings["providerInstances"] = {
      [localDeepSeek.instanceId]: {
        driver: localDeepSeek.driver,
        displayName: "DeepSeek",
        enabled: true,
        config: { baseUrl: "https://api.deepseek.com/v1" },
      },
    };

    expect(
      collectMobileCustomApiBalanceProviders(phoneLocalEnvId, [localDeepSeek], providerInstances),
    ).toEqual([]);

    const result = await fetchCachedCustomApiBalance({
      environmentId: phoneLocalEnvId,
      instanceId: localDeepSeek.instanceId,
      connection: { httpBaseUrl: "http://phone-local.glimmer.internal" },
    });
    expect(result.ok).toBe(false);
    expect(getCachedCustomApiBalance(phoneLocalEnvId, localDeepSeek.instanceId)).toBeNull();
  });
});
