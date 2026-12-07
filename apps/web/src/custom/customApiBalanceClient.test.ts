import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type SecretReference,
} from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MASKED_CUSTOM_API_KEY,
  formatAutoCustomApiBalanceSummary,
  formatBalanceMoney,
  queryCustomApiBalance,
  summarizeAutoCustomApiBalances,
  type CustomApiBalanceResult,
} from "./customApiBalanceClient";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: vi.fn(),
  resolveWebCustomApiTarget: () => ({ connection: {} }),
}));

const environmentId = EnvironmentId.make("env-balance");
const instanceId = ProviderInstanceId.make("custom-relay");

describe("formatBalanceMoney", () => {
  it("formats USD, CNY, empty, small, negative, and non-finite amounts", () => {
    expect(formatBalanceMoney(12.34, "USD")).toBe("$12.34");
    expect(formatBalanceMoney(88.5, "CNY")).toBe("¥88.50");
    expect(formatBalanceMoney(10, "")).toBe("10.00");
    expect(formatBalanceMoney(0.0023, "USD")).toBe("$0.0023");
    expect(formatBalanceMoney(-1.5, "CNY")).toBe("-¥1.50");
    expect(formatBalanceMoney(5, "GBP")).toBe("5.00 GBP");
    expect(formatBalanceMoney(Number.NaN, "USD")).toBe("–");
  });
});

describe("queryCustomApiBalance", () => {
  beforeEach(() => {
    vi.mocked(fetchWebCustomApi).mockReset();
  });

  it("queries balance by saved instanceId and parses full balance details with windows", async () => {
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
      Response.json({
        ok: true,
        checkedAt: "2026-11-30T12:00:00.000Z",
        providerType: "sub2api",
        endpoint: "https://relay.example.test",
        currency: "USD",
        unlimited: false,
        planName: "Pro Relay",
        remaining: 18.5,
        used: 1.5,
        total: 20,
        todayCost: 0.42,
        todayRequests: 17,
        todayTokens: 120000,
        totalCost: 1.5,
        expiresAt: "2026-12-30T00:00:00.000Z",
        daysUntilExpiry: 30,
        windows: [
          {
            label: "5H",
            used: 0.4,
            limit: 5,
            remaining: 4.6,
            resetAt: "2026-11-30T17:00:00.000Z",
          },
          {
            label: "Daily",
            used: 1.5,
            limit: 20,
            remaining: 18.5,
          },
        ],
      }),
    );

    const outcome = await queryCustomApiBalance({
      environmentId,
      instanceId,
      t: (key) => key,
    });

    expect(fetchWebCustomApi).toHaveBeenLastCalledWith(
      "/api/custom/custom-api-balance",
      expect.objectContaining({
        method: "POST",
        timeoutMs: 30_000,
        body: JSON.stringify({ instanceId }),
      }),
    );
    expect(outcome).toEqual({
      ok: true,
      checkedAt: "2026-11-30T12:00:00.000Z",
      providerType: "sub2api",
      endpoint: "https://relay.example.test",
      currency: "USD",
      unlimited: false,
      planName: "Pro Relay",
      remaining: 18.5,
      used: 1.5,
      total: 20,
      todayCost: 0.42,
      todayRequests: 17,
      todayTokens: 120000,
      totalCost: 1.5,
      expiresAt: "2026-12-30T00:00:00.000Z",
      daysUntilExpiry: 30,
      windows: [
        {
          label: "5H",
          used: 0.4,
          limit: 5,
          remaining: 4.6,
          resetAt: "2026-11-30T17:00:00.000Z",
        },
        {
          label: "Daily",
          used: 1.5,
          limit: 20,
          remaining: 18.5,
        },
      ],
    });
  });

  it("supports draft protocol, baseUrl, masked keys, and SecretReference payloads", async () => {
    const secretRef: SecretReference = {
      provider: SecretProviderId.make("env"),
      reference: "RELAY_KEY",
    };
    vi.mocked(fetchWebCustomApi)
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          checkedAt: "2026-11-30T12:00:00.000Z",
          providerType: "new-api",
          endpoint: "https://draft.example.test/v1",
          currency: "CNY",
          unlimited: true,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          checkedAt: "2026-11-30T12:00:00.000Z",
          providerType: "deepseek",
          endpoint: "https://api.deepseek.com",
          currency: "CNY",
          unlimited: false,
          remaining: 42,
        }),
      );

    const draftOutcome = await queryCustomApiBalance({
      environmentId,
      protocol: "openai-compatible",
      baseUrl: "https://draft.example.test/v1",
      apiKey: secretRef,
      t: (key) => key,
    });
    expect(draftOutcome).toMatchObject({ ok: true, unlimited: true, currency: "CNY" });
    expect(JSON.parse(String(vi.mocked(fetchWebCustomApi).mock.lastCall?.[1]?.body))).toEqual({
      protocol: "openai-compatible",
      baseUrl: "https://draft.example.test/v1",
      apiKey: secretRef,
    });

    const maskedOutcome = await queryCustomApiBalance({
      environmentId,
      instanceId,
      protocol: "anthropic-compatible",
      baseUrl: "https://api.deepseek.com",
      apiKey: MASKED_CUSTOM_API_KEY,
      t: (key) => key,
    });
    expect(maskedOutcome).toMatchObject({ ok: true, remaining: 42 });
    expect(JSON.parse(String(vi.mocked(fetchWebCustomApi).mock.lastCall?.[1]?.body))).toEqual({
      instanceId,
      protocol: "anthropic-compatible",
      baseUrl: "https://api.deepseek.com",
      apiKey: MASKED_CUSTOM_API_KEY,
    });
  });

  it("rejects invalid draft URLs before calling the server", async () => {
    expect(await queryCustomApiBalance({ environmentId, t: (key) => key })).toEqual({
      ok: false,
      error: "Enter a valid http:// or https:// Base URL.",
    });
    expect(
      await queryCustomApiBalance({
        environmentId,
        baseUrl: "https://user:pass@relay.example.test/v1",
        t: (key) => key,
      }),
    ).toEqual({
      ok: false,
      error: "Base URL must not include embedded credentials.",
    });
    expect(fetchWebCustomApi).not.toHaveBeenCalled();
  });

  it("handles auth errors, server errors, network errors, and malformed 200 payloads strictly", async () => {
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Authorization expired. Reconnect and try again.",
    });

    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
      Response.json({ code: "forbidden" }, { status: 403 }),
    );
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "This connection does not have permission to check balance.",
    });

    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
      Response.json({ error: "Upstream endpoint does not expose balance." }, { status: 502 }),
    );
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Upstream endpoint does not expose balance.",
    });

    vi.mocked(fetchWebCustomApi).mockRejectedValueOnce(new Error("network down"));
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Connection unavailable. Reconnect and try again.",
    });

    vi.mocked(fetchWebCustomApi).mockRejectedValueOnce(
      Object.assign(new Error("Request timed out"), { timedOut: true, aborted: true }),
    );
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Balance query timed out. Try again later.",
    });

    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
      Response.json({
        ok: true,
        checkedAt: "2026-11-30T12:00:00.000Z",
        providerType: "unknown-relay",
        endpoint: "https://relay.example.test",
        currency: "USD",
        unlimited: false,
      }),
    );
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Unexpected balance response from server.",
    });

    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
      Response.json({
        ok: true,
        checkedAt: "2026-11-30T12:00:00.000Z",
        providerType: "sub2api",
        endpoint: "https://relay.example.test",
        currency: "USD",
        unlimited: false,
        windows: [{ label: "5H", used: "bad", limit: 5, remaining: 5 }],
      }),
    );
    expect(await queryCustomApiBalance({ environmentId, instanceId, t: (key) => key })).toEqual({
      ok: false,
      error: "Unexpected balance response from server.",
    });
  });
});

describe("web custom API balance deduplication & site summary", () => {
  const makeResult = (
    endpoint: string,
    remaining: number,
    overrides?: Partial<CustomApiBalanceResult>,
  ): CustomApiBalanceResult => ({
    ok: true,
    checkedAt: "2026-12-01T06:00:00.000Z",
    providerType: "sub2api",
    endpoint,
    currency: "USD",
    unlimited: false,
    remaining,
    ...overrides,
  });

  it("never double-counts a relay site bridged to customApi, Claude Code, and Codex with different /v1 suffixes", () => {
    const summarized = summarizeAutoCustomApiBalances(
      [
        {
          provider: {
            environmentId,
            instanceId: ProviderInstanceId.make("bb-custom"),
            driver: ProviderDriverKind.make("customApi"),
            displayName: "BB",
            baseUrl: "https://bb.relay.test/v1",
          },
          result: makeResult("https://bb.relay.test", 25.94),
        },
        {
          provider: {
            environmentId,
            instanceId: ProviderInstanceId.make("bb-claude"),
            driver: ProviderDriverKind.make("claudeAgent"),
            displayName: "Claude Code - BB",
            baseUrl: "https://bb.relay.test/",
          },
          result: makeResult("https://bb.relay.test", 25.94),
        },
        {
          provider: {
            environmentId,
            instanceId: ProviderInstanceId.make("bb-codex"),
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex - BB",
            baseUrl: "https://bb.relay.test/v1/responses",
          },
          result: makeResult("https://bb.relay.test", 25.94),
        },
      ],
      { locale: "zh" },
    );

    expect(summarized.sites).toHaveLength(1);
    expect(summarized.sites[0]?.siteName).toBe("BB");
    expect(summarized.sites[0]?.remainingUsd).toBe(25.94);
    expect(summarized.displayLabel).toBe("BB $25.94");
    expect(summarized.totalAmountLabel).toBe("$25.94");
    expect(summarized.siteNamesLabel).toBe("BB");

    expect(
      formatAutoCustomApiBalanceSummary([
        makeResult("https://bb.relay.test", 25.94),
        makeResult("https://bb.relay.test/v1", 25.94),
        makeResult("https://bb.relay.test/v1/responses", 25.94),
      ]),
    ).toBe("$25.94");
  });

  it("displays 2 distinct relay sites separately and sums their balances accurately", () => {
    const summarized = summarizeAutoCustomApiBalances(
      [
        {
          provider: {
            environmentId,
            instanceId: ProviderInstanceId.make("bb-codex"),
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex - BB",
            baseUrl: "https://bb.relay.test/v1",
          },
          result: makeResult("https://bb.relay.test", 25.94),
        },
        {
          provider: {
            environmentId,
            instanceId: ProviderInstanceId.make("sub2-custom"),
            driver: ProviderDriverKind.make("customApi"),
            displayName: "AnyRouter",
            baseUrl: "https://anyrouter.test/v1",
          },
          result: makeResult("https://anyrouter.test", 12),
        },
      ],
      { locale: "zh" },
    );

    expect(summarized.sites).toHaveLength(2);
    expect(summarized.displayLabel).toBe("BB $25.94 · AnyRouter $12.00");
    expect(summarized.totalAmountLabel).toBe("$37.94");
    expect(summarized.siteNamesLabel).toBe("BB · AnyRouter");
  });
});
