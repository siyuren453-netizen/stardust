import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  cleanCustomApiSiteDisplayName,
  extractCustomApiProviderMetadata,
  formatConciseSiteHost,
  groupCustomApiBalanceProviders,
  isCustomApiBalanceEligibleProvider,
  normalizeCustomApiSiteUrl,
  summarizeCustomApiBalancesBySite,
  type CustomApiBalanceProviderMetadata,
} from "./customApiBalance.ts";

const envId = EnvironmentId.make("env-1");

function makeProvider(
  overrides: Omit<Partial<CustomApiBalanceProviderMetadata>, "instanceId" | "driver"> & {
    readonly instanceId: string;
    readonly driver: string;
    readonly displayName: string;
  },
): CustomApiBalanceProviderMetadata {
  return {
    environmentId: envId,
    ...overrides,
    instanceId: ProviderInstanceId.make(overrides.instanceId),
    driver: ProviderDriverKind.make(overrides.driver),
  };
}

describe("normalizeCustomApiSiteUrl", () => {
  it("normalizes trailing slashes, uppercase host, default ports, and API path suffixes to one host", () => {
    const variants = [
      "https://api.example.com",
      "https://api.example.com/",
      "https://API.Example.COM/v1",
      "https://api.example.com/v1/",
      "https://api.example.com/v1/responses",
      "https://api.example.com/v1/chat/completions/",
      "https://api.example.com/v1beta/models",
      "https://api.example.com:443/v1/messages",
    ];
    for (const url of variants) {
      const normalized = normalizeCustomApiSiteUrl(url);
      expect(normalized).toEqual({
        origin: "https://api.example.com",
        host: "api.example.com",
        hostname: "api.example.com",
        normalizedBaseUrl: "https://api.example.com",
      });
    }
  });

  it("preserves non-default ports and non-API subpath prefixes", () => {
    expect(normalizeCustomApiSiteUrl("http://Hub.Local:8317/proxy/v1/responses")).toEqual({
      origin: "http://hub.local:8317",
      host: "hub.local:8317",
      hostname: "hub.local",
      normalizedBaseUrl: "http://hub.local:8317/proxy",
    });
  });
});

describe("site display name cleaning & concise host", () => {
  it("strips bridged Claude Code / Codex / ChatGPT prefixes and suffixes", () => {
    expect(cleanCustomApiSiteDisplayName("BB")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("Claude Code - BB")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("Codex - BB")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("ChatGPT - BB")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("BB (Codex)")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("BB（Claude Code）")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("BB Claude")).toBe("BB");
    expect(cleanCustomApiSiteDisplayName("AnyRouter · Codex")).toBe("AnyRouter");
    expect(cleanCustomApiSiteDisplayName("Custom API - Sub2API")).toBe("Sub2API");
    expect(cleanCustomApiSiteDisplayName("https://sub2api.xxx.com/v1")).toBe("sub2api.xxx.com");
  });

  it("drops generic driver names and auto-generated instance IDs so host fallback can apply", () => {
    expect(cleanCustomApiSiteDisplayName("Codex")).toBeNull();
    expect(cleanCustomApiSiteDisplayName("Claude Code")).toBeNull();
    expect(cleanCustomApiSiteDisplayName("Custom API")).toBeNull();
    expect(
      cleanCustomApiSiteDisplayName(
        "claudeAgent-12345678-1234-1234-1234-123456789abc",
        "claudeAgent-12345678-1234-1234-1234-123456789abc",
      ),
    ).toBeNull();
  });

  it("formats concise site hosts without stripping meaningful subdomains", () => {
    expect(formatConciseSiteHost("www.bb.com")).toBe("bb.com");
    expect(formatConciseSiteHost("api.deepseek.com")).toBe("deepseek.com");
    expect(formatConciseSiteHost("sub2api.xxx.com")).toBe("sub2api.xxx.com");
    expect(formatConciseSiteHost("api.io")).toBe("api.io");
  });
});

describe("extractCustomApiProviderMetadata", () => {
  it("extracts baseUrl and secretRefKey from saved providerInstances with auth.endpoint fallback", () => {
    const customProvider: Pick<
      ServerProvider,
      "instanceId" | "driver" | "displayName" | "auth" | "accentColor" | "iconUrl"
    > = {
      instanceId: ProviderInstanceId.make("codex-bb"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - BB",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://bb.example.test",
      },
    };
    const providerInstances: ServerSettings["providerInstances"] = {
      [customProvider.instanceId]: {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex - BB",
        config: {
          customApiBaseUrl: "https://bb.example.test/v1/responses",
          customApiKey: {
            provider: SecretProviderId.make("vault"),
            reference: "bb-key",
          },
        },
      },
    };

    expect(extractCustomApiProviderMetadata(customProvider, envId, providerInstances)).toEqual({
      environmentId: envId,
      instanceId: customProvider.instanceId,
      driver: customProvider.driver,
      displayName: "Codex - BB",
      baseUrl: "https://bb.example.test/v1/responses",
      secretRefKey: "ref:vault:bb-key",
    });
  });

  it("excludes local-gateway ChatGPT Codex without customApiBaseUrl from third-party balance eligibility", () => {
    const magpieGatewayCodex: Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "auth"> = {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      auth: {
        status: "authenticated",
        type: "chatgpt",
        label: "ChatGPT Business Subscription",
        endpoint: "http://127.0.0.1:3425",
      },
    };
    const bbCodex: Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "auth"> = {
      instanceId: ProviderInstanceId.make("codex-bb"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://www.bb-api.com",
      },
    };
    const providerInstances: ServerSettings["providerInstances"] = {
      [magpieGatewayCodex.instanceId]: {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex (Magpie 智能换号)",
        config: {
          launchArgs: '-c openai_base_url="http://127.0.0.1:3425/backend-api/codex"',
        },
      },
      [bbCodex.instanceId]: {
        driver: ProviderDriverKind.make("codex"),
        displayName: "BB codex",
        config: {
          customApiBaseUrl: "https://www.bb-api.com",
        },
      },
    };

    expect(isCustomApiBalanceEligibleProvider(magpieGatewayCodex, providerInstances)).toBe(false);
    expect(isCustomApiBalanceEligibleProvider(bbCodex, providerInstances)).toBe(true);
  });
});

describe("deduplication and site-named summaries", () => {
  it("deduplicates customApi + bridged Claude Code + bridged Codex pointing to the same site without double counting", () => {
    const customApi = makeProvider({
      instanceId: "custom-bb",
      driver: "customApi",
      displayName: "BB",
      baseUrl: "https://sub2api.bb.test/v1",
    });
    const bridgedClaude = makeProvider({
      instanceId: "claude-bb",
      driver: "claudeAgent",
      displayName: "Claude Code - BB",
      baseUrl: "https://sub2api.bb.test/",
    });
    const bridgedCodex = makeProvider({
      instanceId: "codex-bb",
      driver: "codex",
      displayName: "Codex - BB",
      baseUrl: "https://sub2api.bb.test/v1/responses",
    });

    const groups = groupCustomApiBalanceProviders([bridgedClaude, bridgedCodex, customApi]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.siteName).toBe("BB");
    expect(groups[0]?.primaryProvider.instanceId).toBe(customApi.instanceId);
    expect(groups[0]?.providers).toHaveLength(3);

    const summary = summarizeCustomApiBalancesBySite(
      [
        {
          provider: customApi,
          result: {
            checkedAt: "2026-12-01T06:00:00Z",
            endpoint: "https://sub2api.bb.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
            planName: "Pro",
          },
          updatedAt: 1000,
        },
        {
          provider: bridgedClaude,
          result: {
            checkedAt: "2026-12-01T06:00:01Z",
            endpoint: "https://sub2api.bb.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
            planName: "Pro",
          },
          updatedAt: 2000,
        },
        {
          provider: bridgedCodex,
          result: {
            checkedAt: "2026-12-01T06:00:02Z",
            endpoint: "https://sub2api.bb.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
            planName: "Pro",
          },
          updatedAt: 3000,
        },
      ],
      { locale: "zh" },
    );

    expect(summary.configuredSiteCount).toBe(1);
    expect(summary.resolvedSiteCount).toBe(1);
    expect(summary.sites).toHaveLength(1);
    expect(summary.sites[0]?.siteName).toBe("BB");
    expect(summary.sites[0]?.host).toBe("sub2api.bb.test");
    expect(summary.sites[0]?.remainingUsd).toBe(25.94);
    expect(summary.sites[0]?.formattedAmount).toBe("$25.94");
    expect(summary.displayLabel).toBe("BB $25.94");
    expect(summary.totalAmountLabel).toBe("$25.94");
    expect(summary.siteNamesLabel).toBe("BB");
  });

  it("also deduplicates post-fetch by result.endpoint when providers omit configured baseUrl", () => {
    const p1 = makeProvider({
      instanceId: "claude-1",
      driver: "claudeAgent",
      displayName: "Claude Code - BB",
    });
    const p2 = makeProvider({
      instanceId: "codex-1",
      driver: "codex",
      displayName: "Codex - BB",
    });

    const summary = summarizeCustomApiBalancesBySite([
      {
        provider: p1,
        result: {
          checkedAt: "2026-12-01T06:00:00Z",
          endpoint: "https://bb.relay.test",
          currency: "USD",
          unlimited: false,
          remaining: 25.94,
        },
      },
      {
        provider: p2,
        result: {
          checkedAt: "2026-12-01T06:00:00Z",
          endpoint: "https://bb.relay.test/v1",
          currency: "USD",
          unlimited: false,
          remaining: 25.94,
        },
      },
    ]);

    expect(summary.sites).toHaveLength(1);
    expect(summary.displayLabel).toBe("BB $25.94");
    expect(summary.totalAmountLabel).toBe("$25.94");
  });

  it("groups equivalent host and credential reference spellings", () => {
    const first = makeProvider({
      instanceId: "custom-one",
      displayName: "One",
      driver: "customApi",
      baseUrl: "https://API.example.test./v1/",
      secretRefKey: "ref:vault:my-key",
    });
    const second = makeProvider({
      instanceId: "codex-two",
      displayName: "Two",
      driver: "codex",
      baseUrl: "api.example.test:443/v1/responses/",
      secretRefKey: " REF : VAULT : my-key ",
    });
    const other = makeProvider({
      instanceId: "claude-three",
      displayName: "Three",
      driver: "claudeAgent",
      baseUrl: "https://api.example.test",
      secretRefKey: "ref:vault:MY-KEY",
    });
    const groups = groupCustomApiBalanceProviders([first, second, other]);
    expect(groups.map((group) => group.providers.map((provider) => provider.instanceId))).toEqual([
      [first.instanceId, second.instanceId],
      [other.instanceId],
    ]);
  });

  it("keeps distinct secretRef accounts on the same host separate while deduplicating shared secretRefs", () => {
    const accountA = makeProvider({
      instanceId: "or-a",
      driver: "customApi",
      displayName: "OpenRouter A",
      baseUrl: "https://openrouter.ai/api/v1",
      secretRefKey: "ref:vault:key-a",
    });
    const accountABridged = makeProvider({
      instanceId: "or-a-codex",
      driver: "codex",
      displayName: "Codex - OpenRouter A",
      baseUrl: "https://openrouter.ai/api/v1/responses",
      secretRefKey: "ref:vault:key-a",
    });
    const accountB = makeProvider({
      instanceId: "or-b",
      driver: "customApi",
      displayName: "OpenRouter B",
      baseUrl: "https://openrouter.ai/api/v1",
      secretRefKey: "ref:vault:key-b",
    });

    const summary = summarizeCustomApiBalancesBySite([
      {
        provider: accountA,
        result: {
          endpoint: "https://openrouter.ai",
          currency: "USD",
          unlimited: false,
          remaining: 10,
        },
      },
      {
        provider: accountABridged,
        result: {
          endpoint: "https://openrouter.ai",
          currency: "USD",
          unlimited: false,
          remaining: 10,
        },
      },
      {
        provider: accountB,
        result: {
          endpoint: "https://openrouter.ai",
          currency: "USD",
          unlimited: false,
          remaining: 20,
        },
      },
    ]);

    expect(summary.sites).toHaveLength(2);
    expect(summary.displayLabel).toBe("OpenRouter A $10.00 · OpenRouter B $20.00");
    expect(summary.totalAmountLabel).toBe("$30.00");
  });

  it("falls back to concise domain name when only generic names exist, and formats unlimited sites", () => {
    const genericSite = makeProvider({
      instanceId: "codex-1",
      driver: "codex",
      displayName: "Codex",
      baseUrl: "https://sub2api.xxx.test/v1",
    });

    const finite = summarizeCustomApiBalancesBySite(
      [
        {
          provider: genericSite,
          result: {
            endpoint: "https://sub2api.xxx.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
          },
        },
      ],
      { locale: "zh" },
    );
    expect(finite.displayLabel).toBe("sub2api.xxx.test $25.94");

    const unlimitedZh = summarizeCustomApiBalancesBySite(
      [
        {
          provider: makeProvider({
            instanceId: "bb",
            driver: "customApi",
            displayName: "BB",
            baseUrl: "https://bb.test/v1",
          }),
          result: {
            endpoint: "https://bb.test",
            currency: "USD",
            unlimited: true,
          },
        },
      ],
      { locale: "zh" },
    );
    expect(unlimitedZh.displayLabel).toBe("BB 不限量");

    const unlimitedEn = summarizeCustomApiBalancesBySite(
      [
        {
          provider: makeProvider({
            instanceId: "bb",
            driver: "customApi",
            displayName: "BB",
            baseUrl: "https://bb.test/v1",
          }),
          result: {
            endpoint: "https://bb.test",
            currency: "USD",
            unlimited: true,
          },
        },
      ],
      { locale: "en" },
    );
    expect(unlimitedEn.displayLabel).toBe("BB Unlimited");
  });

  it("formats 2 distinct sites inline and 3+ distinct sites compactly with deduplicated totals", () => {
    const siteA = makeProvider({
      instanceId: "site-a",
      driver: "customApi",
      displayName: "BB",
      baseUrl: "https://bb.example.test/v1",
    });
    const siteB = makeProvider({
      instanceId: "site-b",
      driver: "customApi",
      displayName: "AnyRouter",
      baseUrl: "https://anyrouter.example.test/v1",
    });
    const siteC = makeProvider({
      instanceId: "site-c",
      driver: "customApi",
      displayName: "Sub2",
      baseUrl: "https://sub2.example.test/v1",
    });

    const twoSites = summarizeCustomApiBalancesBySite(
      [
        {
          provider: siteA,
          result: {
            endpoint: "https://bb.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
          },
        },
        {
          provider: siteB,
          result: {
            endpoint: "https://anyrouter.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 12,
          },
        },
      ],
      { locale: "zh" },
    );
    expect(twoSites.sites).toHaveLength(2);
    expect(twoSites.displayLabel).toBe("BB $25.94 · AnyRouter $12.00");
    expect(twoSites.totalAmountLabel).toBe("$37.94");
    expect(twoSites.siteNamesLabel).toBe("BB · AnyRouter");

    const threeSitesZh = summarizeCustomApiBalancesBySite(
      [
        {
          provider: siteA,
          result: {
            endpoint: "https://bb.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
          },
        },
        {
          provider: siteB,
          result: {
            endpoint: "https://anyrouter.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 12,
          },
        },
        {
          provider: siteC,
          result: {
            endpoint: "https://sub2.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 8,
          },
        },
      ],
      { locale: "zh" },
    );
    expect(threeSitesZh.sites).toHaveLength(3);
    expect(threeSitesZh.displayLabel).toBe("BB 等 3 站 $45.94");
    expect(threeSitesZh.totalAmountLabel).toBe("$45.94");
    expect(threeSitesZh.siteNamesLabel).toBe("BB 等 3 站");

    const threeSitesEn = summarizeCustomApiBalancesBySite(
      [
        {
          provider: siteA,
          result: {
            endpoint: "https://bb.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 25.94,
          },
        },
        {
          provider: siteB,
          result: {
            endpoint: "https://anyrouter.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 12,
          },
        },
        {
          provider: siteC,
          result: {
            endpoint: "https://sub2.example.test",
            currency: "USD",
            unlimited: false,
            remaining: 8,
          },
        },
      ],
      { locale: "en" },
    );
    expect(threeSitesEn.displayLabel).toBe("BB +2 $45.94");
    expect(threeSitesEn.siteNamesLabel).toBe("BB +2");
  });
});
