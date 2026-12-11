import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSessionId,
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type AuthEnvironmentScope,
  type ServerSettings,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe, expect, it, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import type { CustomApiDnsLookup } from "../provider/Drivers/CustomApiClient.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import {
  DEFAULT_BALANCE_CACHE_TTL_MS,
  DEFAULT_TOTAL_TIMEOUT_MS,
  MAX_TOTAL_TIMEOUT_MS,
} from "./customApiBalanceProbe.ts";
import {
  CUSTOM_API_BALANCE_PATH,
  makeLayerCustomApiBalanceRoute,
} from "./customApiBalanceRoute.ts";

const ALLOW_PUBLIC_DNS: CustomApiDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

type BalanceAuthMode = "unauthenticated" | "no-read-scope" | "read" | "read-and-providers-manage";

function makeAuthLayer(mode: BalanceAuthMode): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "read-and-providers-manage"
      ? [AuthOrchestrationReadScope, AuthProvidersManageScope]
      : mode === "read"
        ? [AuthOrchestrationReadScope]
        : [];

  const stub = {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-test"),
            subject: "test-user",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];

  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

function makeSettingsLayer(
  settings: ServerSettings,
): Layer.Layer<ServerSettingsService.ServerSettingsService> {
  return Layer.succeed(ServerSettingsService.ServerSettingsService, {
    getSettings: Effect.succeed(settings),
  } as unknown as ServerSettingsService.ServerSettingsService["Service"]);
}

function makeSecretResolverLayer(
  resolveFn: (
    refs: ReadonlyArray<{ readonly provider: string; readonly reference: string }>,
  ) => ReadonlyArray<string | undefined>,
): Layer.Layer<SecretResolver.SecretResolver> {
  return Layer.succeed(SecretResolver.SecretResolver, {
    read: (refs: ReadonlyArray<{ readonly provider: string; readonly reference: string }>) =>
      Effect.succeed(resolveFn(refs)),
    label: (provider: string) => Effect.succeed(provider),
  } as unknown as SecretResolver.SecretResolver["Service"]);
}

async function postBalance(input: {
  readonly auth: BalanceAuthMode;
  readonly body: unknown;
  readonly fetchImpl?: typeof fetch;
  readonly dnsLookup?: CustomApiDnsLookup;
  readonly settings?: ServerSettings;
  readonly secretResolver?: (
    refs: ReadonlyArray<{ readonly provider: string; readonly reference: string }>,
  ) => ReadonlyArray<string | undefined>;
}) {
  let routeLayer = makeLayerCustomApiBalanceRoute({
    fetchImpl: input.fetchImpl,
    dnsLookup: input.dnsLookup ?? ALLOW_PUBLIC_DNS,
  }).pipe(Layer.provideMerge(makeAuthLayer(input.auth)));
  if (input.settings) {
    routeLayer = routeLayer.pipe(Layer.provideMerge(makeSettingsLayer(input.settings)));
  }
  if (input.secretResolver) {
    routeLayer = routeLayer.pipe(Layer.provideMerge(makeSecretResolverLayer(input.secretResolver)));
  }
  const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
  try {
    const response = await handler(
      new Request(`http://127.0.0.1:3773${CUSTOM_API_BALANCE_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof input.body === "string" ? input.body : JSON.stringify(input.body),
      }),
    );
    const json = (await response.json()) as Record<string, unknown>;
    return { status: response.status, json };
  } finally {
    await dispose();
  }
}

describe("POST /api/custom/custom-api-balance", () => {
  it("enforces authentication (401) and orchestration:read scope (403)", async () => {
    const unauth = await postBalance({
      auth: "unauthenticated",
      body: { baseUrl: "https://www.bb-api.com/v1", apiKey: "sk-test" },
    });
    expect(unauth.status).toBe(401);
    expect(unauth.json.code).toBe("unauthorized");

    const forbidden = await postBalance({
      auth: "no-read-scope",
      body: { baseUrl: "https://www.bb-api.com/v1", apiKey: "sk-test" },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json.code).toBe("forbidden");
  });

  it("parses Sub2API quota_limited mode including rate_limits and expiry fields", async () => {
    const spyFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://www.bb-api.com/v1/usage");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-sub2-quota");
      return Response.json({
        mode: "quota_limited",
        planName: "Codex Relay",
        quota: { limit: 100, used: 24.5, remaining: 75.5 },
        expires_at: "2026-12-31T00:00:00Z",
        days_until_expiry: 30,
        rate_limits: [
          { window: "5h", used: 3.2, limit: 15, reset_at: "2026-12-01T05:00:00Z" },
          { window: "1d", used: 8.5, limit: 30, reset_at: "2026-12-02T00:00:00Z" },
          { window: "7d", used: 24.5, limit: 100 },
        ],
        usage: {
          today: { actual_cost: 8.5, requests: 42, total_tokens: 185000 },
          total: { actual_cost: 24.5 },
        },
      });
    });

    const res = await postBalance({
      auth: "read",
      body: {
        baseUrl: "https://www.bb-api.com/v1/responses",
        apiKey: "sk-sub2-quota",
      },
      fetchImpl: spyFetch,
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      providerType: "sub2api",
      endpoint: "https://www.bb-api.com",
      currency: "USD",
      unlimited: false,
      planName: "Codex Relay",
      total: 100,
      used: 24.5,
      remaining: 75.5,
      todayCost: 8.5,
      todayRequests: 42,
      todayTokens: 185000,
      totalCost: 24.5,
      expiresAt: "2026-12-31T00:00:00.000Z",
      daysUntilExpiry: 30,
      windows: [
        {
          label: "5H",
          used: 3.2,
          limit: 15,
          remaining: 11.8,
          resetAt: "2026-12-01T05:00:00.000Z",
        },
        {
          label: "日",
          used: 8.5,
          limit: 30,
          remaining: 21.5,
          resetAt: "2026-12-02T00:00:00.000Z",
        },
        {
          label: "7日",
          used: 24.5,
          limit: 100,
          remaining: 75.5,
        },
      ],
    });
    expect(typeof res.json.checkedAt).toBe("string");
    expect(spyFetch).toHaveBeenCalledTimes(1);
  });

  it("parses Sub2API subscription and wallet balance mode", async () => {
    const spyFetch = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe("https://sub.bb-api.com/v1/usage");
      return Response.json({
        planName: "Pro Monthly",
        balance: 48.25,
        subscription: {
          daily_usage_usd: 4.5,
          daily_limit_usd: 20,
          weekly_usage_usd: 18,
          weekly_limit_usd: 100,
          monthly_usage_usd: 45,
          monthly_limit_usd: 300,
          expires_at: "2027-01-15T12:00:00Z",
        },
        usage: {
          today: { actual_cost: 4.5, requests: 19, total_tokens: 96000 },
          total: { actual_cost: 120.75 },
        },
      });
    });

    const res = await postBalance({
      auth: "read",
      body: {
        baseUrl: "https://sub.bb-api.com/v1",
        apiKey: "sk-sub2-plan",
      },
      fetchImpl: spyFetch,
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      providerType: "sub2api",
      endpoint: "https://sub.bb-api.com",
      currency: "USD",
      unlimited: false,
      planName: "Pro Monthly",
      remaining: 48.25,
      todayCost: 4.5,
      todayRequests: 19,
      todayTokens: 96000,
      totalCost: 120.75,
      expiresAt: "2027-01-15T12:00:00.000Z",
      windows: [
        { label: "日", used: 4.5, limit: 20, remaining: 15.5 },
        { label: "周", used: 18, limit: 100, remaining: 82 },
        { label: "月", used: 45, limit: 300, remaining: 255 },
      ],
    });
  });

  it("ignores HTML SPA fallbacks and detects New API token usage with 500000=$1 conversion", async () => {
    const requested: string[] = [];
    const spyFetch = vi.fn<typeof fetch>(async (url) => {
      const target = String(url);
      requested.push(target);
      if (target.endsWith("/v1/usage")) {
        return new Response("<!doctype html><html><body>SPA Shell</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      if (target.endsWith("/api/usage/token")) {
        return Response.json({
          code: true,
          data: {
            object: "token_usage",
            name: "Main Token",
            total_granted: 5_000_000,
            total_used: 1_250_000,
            total_available: 3_750_000,
            unlimited_quota: false,
            expires_at: 1_767_225_600,
          },
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const res = await postBalance({
      auth: "read",
      body: {
        baseUrl: "https://newapi.example.com/v1",
        apiKey: "sk-newapi-123",
      },
      fetchImpl: spyFetch,
    });

    expect(requested).toEqual([
      "https://newapi.example.com/v1/usage",
      "https://newapi.example.com/api/usage/token",
    ]);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      providerType: "new-api",
      endpoint: "https://newapi.example.com",
      currency: "USD",
      unlimited: false,
      planName: "Main Token",
      total: 10,
      used: 2.5,
      remaining: 7.5,
      expiresAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("detects DeepSeek, OpenRouter, Moonshot, and SiliconFlow endpoints cleanly", async () => {
    const deepSeekRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-ds" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/user/balance")) {
          return Response.json({
            is_available: true,
            balance_infos: [{ currency: "CNY", total_balance: "64.80" }],
          });
        }
        return new Response("<html>404</html>", { status: 200 });
      },
    });
    expect(deepSeekRes.status).toBe(200);
    expect(deepSeekRes.json).toMatchObject({
      ok: true,
      providerType: "deepseek",
      endpoint: "https://api.deepseek.com",
      currency: "CNY",
      unlimited: false,
      remaining: 64.8,
    });

    const openRouterRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/api/v1/credits")) {
          return Response.json({ data: { total_credits: 50, total_usage: 12.25 } });
        }
        return new Response("", { status: 404 });
      },
    });
    expect(openRouterRes.status).toBe(200);
    expect(openRouterRes.json).toMatchObject({
      ok: true,
      providerType: "openrouter",
      currency: "USD",
      total: 50,
      used: 12.25,
      remaining: 37.75,
    });

    const moonshotRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://api.moonshot.cn/v1", apiKey: "sk-ms" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/v1/users/me/balance")) {
          return Response.json({ status: true, data: { available_balance: 88.5 } });
        }
        return new Response("", { status: 404 });
      },
    });
    expect(moonshotRes.status).toBe(200);
    expect(moonshotRes.json).toMatchObject({
      ok: true,
      providerType: "moonshot",
      currency: "CNY",
      remaining: 88.5,
    });

    const siliconRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-sf" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/v1/user/info")) {
          return Response.json({ status: true, data: { totalBalance: "31.20" } });
        }
        return new Response("", { status: 404 });
      },
    });
    expect(siliconRes.status).toBe(200);
    expect(siliconRes.json).toMatchObject({
      ok: true,
      providerType: "siliconflow",
      currency: "CNY",
      remaining: 31.2,
    });
  });

  it("parses OpenAI classic billing subscription + usage (cents to USD) and credit_grants fallback", async () => {
    const subRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://classic.example.com/v1", apiKey: "sk-classic" },
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.endsWith("/v1/dashboard/billing/subscription")) {
          return Response.json({
            hard_limit_usd: 120,
            access_until: 1_798_761_600,
            plan: { title: "Pay-as-you-go" },
          });
        }
        if (target.includes("/v1/dashboard/billing/usage?start_date=")) {
          return Response.json({ total_usage: 3456 });
        }
        return new Response("", { status: 404 });
      },
    });
    expect(subRes.status).toBe(200);
    expect(subRes.json).toMatchObject({
      ok: true,
      providerType: "openai-billing",
      endpoint: "https://classic.example.com",
      currency: "USD",
      unlimited: false,
      planName: "Pay-as-you-go",
      total: 120,
      used: 34.56,
      totalCost: 34.56,
      remaining: 85.44,
      expiresAt: "2027-01-01T00:00:00.000Z",
    });

    const grantsRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://grants.example.com/v1", apiKey: "sk-grants" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/v1/dashboard/billing/credit_grants")) {
          return Response.json({
            total_granted: 40,
            total_used: 15.5,
            total_available: 24.5,
          });
        }
        return new Response("", { status: 404 });
      },
    });
    expect(grantsRes.status).toBe(200);
    expect(grantsRes.json).toMatchObject({
      ok: true,
      providerType: "openai-billing",
      currency: "USD",
      total: 40,
      used: 15.5,
      remaining: 24.5,
    });
  });

  it("reuses saved customApi, claudeAgent, and codex credentials and rejects URL tampering or mismatched SecretReference", async () => {
    const claudeRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/claude-relay/api-key",
    };
    const otherRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/other-relay/api-key",
    };
    const customId = ProviderInstanceId.make("custom_bb");
    const claudeId = ProviderInstanceId.make("claude_bb");
    const codexId = ProviderInstanceId.make("codex_bb");
    const codexManagedId = ProviderInstanceId.make("codex_managed");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [customId]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://custom.bb-api.com/v1/",
            apiKey: "sk-saved-custom",
          },
        },
        [claudeId]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          config: {
            customApiBaseUrl: "https://claude.bb-api.com/v1/messages",
            customApiKey: claudeRef,
          },
        },
        [codexId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {
            setupMode: "existing",
            customApiBaseUrl: "https://codex.bb-api.com/v1/",
            customApiKey: "sk-saved-codex",
          },
        },
        [codexManagedId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {
            setupMode: "managed",
            customApiBaseUrl: "https://managed.bb-api.com/v1",
            customApiKey: "sk-never-reuse",
          },
        },
      },
    };

    const resolveSecret = vi.fn((refs: ReadonlyArray<{ readonly reference: string }>) =>
      refs.map((ref) => (ref.reference === claudeRef.reference ? "sk-resolved-claude" : undefined)),
    );

    const makeOkFetch = (expectedUrl: string, expectedKey: string) =>
      vi.fn<typeof fetch>(async (url, init) => {
        expect(String(url)).toBe(expectedUrl);
        const headers = init?.headers as Record<string, string> | undefined;
        expect(headers?.authorization).toBe(`Bearer ${expectedKey}`);
        return Response.json({ balance: 12.5 });
      });

    // 1. Saved customApi by instanceId only (omitting baseUrl & apiKey).
    const customRes = await postBalance({
      auth: "read-and-providers-manage",
      body: { instanceId: customId },
      settings,
      fetchImpl: makeOkFetch("https://custom.bb-api.com/v1/usage", "sk-saved-custom"),
    });
    expect(customRes.status).toBe(200);
    expect(customRes.json.remaining).toBe(12.5);

    // 2. Saved claudeAgent with Vault SecretReference resolved via SecretResolver.
    const claudeRes = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: claudeId,
        baseUrl: "https://claude.bb-api.com/v1/",
        apiKey: claudeRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: makeOkFetch("https://claude.bb-api.com/v1/usage", "sk-resolved-claude"),
    });
    expect(claudeRes.status).toBe(200);
    expect(claudeRes.json.remaining).toBe(12.5);

    // 3. Saved codex custom API with SECRET_REDACTED and equivalent normalized URL.
    const codexRes = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: codexId,
        baseUrl: "https://codex.bb-api.com/v1/responses",
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: makeOkFetch("https://codex.bb-api.com/v1/usage", "sk-saved-codex"),
    });
    expect(codexRes.status).toBe(200);
    expect(codexRes.json.remaining).toBe(12.5);

    // 4. Tampered URL with SECRET_REDACTED (400) or SecretReference (403) must never fetch.
    const spyBlockedFetch = vi.fn<typeof fetch>();
    const tamperedRedacted = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: codexId,
        baseUrl: "https://attacker.example.com/v1",
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: spyBlockedFetch,
    });
    expect(tamperedRedacted.status).toBe(400);
    expect(tamperedRedacted.json.code).toBe("base_url_changed");

    const tamperedOmittedKey = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: customId,
        baseUrl: "https://attacker.example.com/v1",
      },
      settings,
      fetchImpl: spyBlockedFetch,
    });
    expect(tamperedOmittedKey.status).toBe(400);
    expect(tamperedOmittedKey.json.code).toBe("base_url_changed");

    const tamperedRef = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: claudeId,
        baseUrl: "https://attacker.example.com/v1",
        apiKey: claudeRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyBlockedFetch,
    });
    expect(tamperedRef.status).toBe(403);
    expect(tamperedRef.json.code).toBe("base_url_changed");

    // 5. Mismatched SecretReference returns 403.
    const mismatchedRef = await postBalance({
      auth: "read-and-providers-manage",
      body: {
        instanceId: claudeId,
        baseUrl: "https://claude.bb-api.com/v1",
        apiKey: otherRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyBlockedFetch,
    });
    expect(mismatchedRef.status).toBe(403);
    expect(mismatchedRef.json.code).toBe("secret_reference_mismatch");

    // 6. Managed codex instance is rejected and never reuses customApiKey.
    const managedRejected = await postBalance({
      auth: "read-and-providers-manage",
      body: { instanceId: codexManagedId },
      settings,
      fetchImpl: spyBlockedFetch,
    });
    expect(managedRejected.status).toBe(400);
    expect(managedRejected.json.code).toBe("missing_api_key");

    expect(spyBlockedFetch).not.toHaveBeenCalled();
  });

  it("requires providers:manage (403) when resolving saved credentials or secret references while allowing typed API keys", async () => {
    const claudeRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/claude-relay/api-key",
    };
    const customId = ProviderInstanceId.make("custom_saved_guard");
    const claudeId = ProviderInstanceId.make("claude_saved_guard");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [customId]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://custom.bb-api.com/v1",
            apiKey: "sk-saved-custom",
          },
        },
        [claudeId]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          config: {
            customApiBaseUrl: "https://claude.bb-api.com/v1",
            customApiKey: claudeRef,
          },
        },
      },
    };

    const resolveSecret = vi.fn(() => ["sk-should-never-resolve"]);
    const spyBlockedFetch = vi.fn<typeof fetch>();

    for (const body of [
      { instanceId: customId },
      { instanceId: customId, baseUrl: "https://custom.bb-api.com/v1", apiKey: SECRET_REDACTED },
      { instanceId: claudeId, baseUrl: "https://claude.bb-api.com/v1", apiKey: SECRET_REDACTED },
      { instanceId: claudeId, baseUrl: "https://claude.bb-api.com/v1", apiKey: claudeRef },
    ]) {
      const res = await postBalance({
        auth: "read",
        body,
        settings,
        secretResolver: resolveSecret,
        fetchImpl: spyBlockedFetch,
      });
      expect(res.status).toBe(403);
      expect(res.json.code).toBe("forbidden");
    }

    expect(resolveSecret).not.toHaveBeenCalled();
    expect(spyBlockedFetch).not.toHaveBeenCalled();

    // A session with only orchestration:read can still query using an explicitly typed API key.
    const typedRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://custom.bb-api.com/v1", apiKey: "sk-typed-only" },
      settings,
      fetchImpl: async () => Response.json({ balance: 9.5 }),
    });
    expect(typedRes.status).toBe(200);
    expect(typedRes.json.remaining).toBe(9.5);
  });

  it("maps upstream 401/403 to HTTP 502 instead of 401 and blocks SSRF targets with 400", async () => {
    const authErrRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://www.bb-api.com/v1", apiKey: "sk-invalid" },
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: "Invalid key" }), { status: 401 }),
    });
    expect(authErrRes.status).toBe(502);
    expect(authErrRes.json.code).toBe("auth_error");
    expect(authErrRes.json.upstreamStatus).toBe(401);
    expect(String(authErrRes.json.error)).toContain("API 密钥无效");

    const spyFetch = vi.fn<typeof fetch>();
    const metadataRes = await postBalance({
      auth: "read",
      body: { baseUrl: "http://169.254.169.254/latest", apiKey: "sk-test" },
      fetchImpl: spyFetch,
    });
    expect(metadataRes.status).toBe(400);
    expect(metadataRes.json.code).toBe("invalid_url");

    const dnsRebindRes = await postBalance({
      auth: "read",
      body: { baseUrl: "https://rebind.attacker.example/v1", apiKey: "sk-test" },
      dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
      fetchImpl: spyFetch,
    });
    expect(dnsRebindRes.status).toBe(400);
    expect(dnsRebindRes.json.code).toBe("ssrf_blocked");
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("cancels an oversized probe response and tries the next strategy", async () => {
    const cancel = vi.fn();
    const fetchImpl: typeof fetch = async (url) => {
      if (String(url).endsWith("/v1/usage")) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(256 * 1024));
            controller.enqueue(new Uint8Array(1));
          },
          cancel,
        });
        return new Response(body, { headers: { "content-type": "application/json" } });
      }
      return Response.json({ data: { total_available: 9.5 } });
    };
    const response = await postBalance({
      auth: "read",
      body: { baseUrl: "https://www.bb-api.com/v1", apiKey: "sk-test" },
      fetchImpl,
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.json.remaining).toBe(9.5);
  });

  it("remembers the winning probe endpoint per origin, isolates cache by API key, and expires short TTL cache", async () => {
    expect(DEFAULT_BALANCE_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);
    expect(DEFAULT_BALANCE_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);

    let nowMs = 1_760_000_000_000;
    let mode: "deepseek" | "moonshot" = "deepseek";
    let keyABalance = 64.8;
    const requestedUrls: string[] = [];

    const spyFetch = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url);
      requestedUrls.push(target);
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (mode === "deepseek" && target.endsWith("/user/balance")) {
        const amount = auth === "Bearer sk-key-b" ? "12.34" : String(keyABalance);
        return Response.json({
          is_available: true,
          balance_infos: [{ currency: "CNY", total_balance: amount }],
        });
      }
      if (mode === "moonshot" && target.endsWith("/v1/users/me/balance")) {
        return Response.json({ status: true, data: { available_balance: 99.5 } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const routeLayer = makeLayerCustomApiBalanceRoute({
      fetchImpl: spyFetch,
      dnsLookup: ALLOW_PUBLIC_DNS,
      cacheTtlMs: 45_000,
      nowMs: () => nowMs,
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));

    const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
    const query = async (apiKey: string) => {
      const response = await handler(
        new Request(`http://127.0.0.1:3773${CUSTOM_API_BALANCE_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ baseUrl: "https://relay.example.com/v1", apiKey }),
        }),
      );
      return {
        status: response.status,
        json: (await response.json()) as Record<string, unknown>,
      };
    };

    try {
      // 1. First request discovers /user/balance after probing earlier strategies.
      const first = await query("sk-key-a");
      expect(first.status).toBe(200);
      expect(first.json).toMatchObject({ providerType: "deepseek", remaining: 64.8 });
      expect(requestedUrls.at(-1)).toBe("https://relay.example.com/user/balance");
      expect(requestedUrls.length).toBe(5);

      // 2. Repeat with same origin & API key inside TTL hits cache with zero upstream calls.
      requestedUrls.length = 0;
      nowMs += 10_000;
      const cached = await query("sk-key-a");
      expect(cached.status).toBe(200);
      expect(cached.json.remaining).toBe(64.8);
      expect(requestedUrls).toEqual([]);

      // 3. Different API key on same origin does not read key-a's cached balance, and hits remembered endpoint first.
      const otherKey = await query("sk-key-b");
      expect(otherKey.status).toBe(200);
      expect(otherKey.json).toMatchObject({ providerType: "deepseek", remaining: 12.34 });
      expect(requestedUrls).toEqual(["https://relay.example.com/user/balance"]);

      // 4. After TTL expires, key-a re-probes directly via remembered endpoint in 1 request.
      requestedUrls.length = 0;
      keyABalance = 50.25;
      nowMs += 40_000;
      const refreshed = await query("sk-key-a");
      expect(refreshed.status).toBe(200);
      expect(refreshed.json.remaining).toBe(50.25);
      expect(requestedUrls).toEqual(["https://relay.example.com/user/balance"]);

      // 5. If the origin migrates endpoint, prober falls back and updates remembered endpoint.
      requestedUrls.length = 0;
      mode = "moonshot";
      nowMs += 60_000;
      const migrated = await query("sk-key-a");
      expect(migrated.status).toBe(200);
      expect(migrated.json).toMatchObject({ providerType: "moonshot", remaining: 99.5 });
      expect(requestedUrls[0]).toBe("https://relay.example.com/user/balance");
      expect(requestedUrls.at(-1)).toBe("https://relay.example.com/v1/users/me/balance");

      requestedUrls.length = 0;
      const afterMigration = await query("sk-key-c");
      expect(afterMigration.status).toBe(200);
      expect(requestedUrls).toEqual(["https://relay.example.com/v1/users/me/balance"]);
    } finally {
      await dispose();
    }
  });

  it("caps total probe timeout budget to <= 15s and aborts remaining endpoints immediately when budget expires", async () => {
    expect(DEFAULT_TOTAL_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    expect(MAX_TOTAL_TIMEOUT_MS).toBeLessThanOrEqual(15_000);

    const attempted: string[] = [];
    const hangingFetch = vi.fn<typeof fetch>(async (url, init) => {
      attempted.push(String(url));
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }
        signal?.addEventListener(
          "abort",
          () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    });

    const routeLayer = makeLayerCustomApiBalanceRoute({
      fetchImpl: hangingFetch,
      dnsLookup: ALLOW_PUBLIC_DNS,
      timeoutMs: 80,
      totalTimeoutMs: 60,
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));

    const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
    try {
      const response = await handler(
        new Request(`http://127.0.0.1:3773${CUSTOM_API_BALANCE_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            baseUrl: "https://slow-relay.example.com/v1",
            apiKey: "sk-timeout",
          }),
        }),
      );
      expect(response.status).toBe(504);
      const json = (await response.json()) as Record<string, unknown>;
      expect(json.code).toBe("timeout");
      // Overall abort stops immediately after the first hung probe instead of cycling all 9 endpoints.
      expect(attempted).toHaveLength(1);
    } finally {
      await dispose();
    }
  });
});
