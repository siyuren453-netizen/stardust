import {
  AuthOrchestrationOperateScope,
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
import { CUSTOM_API_SCAN_MODELS_PATH, makeLayerCustomApiScanRoute } from "./customApiScanRoute.ts";

const ALLOW_PUBLIC_DNS: CustomApiDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

type ScanAuthMode = "unauthenticated" | "read-only" | "operate" | "operate-and-providers-manage";

function makeAuthLayer(mode: ScanAuthMode): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "operate-and-providers-manage"
      ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope, AuthProvidersManageScope]
      : mode === "operate"
        ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
        : [AuthOrchestrationReadScope];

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

async function postScan(input: {
  readonly auth: ScanAuthMode;
  readonly body: unknown;
  readonly fetchImpl?: typeof fetch;
  readonly dnsLookup?: CustomApiDnsLookup;
  readonly settings?: ServerSettings;
  readonly secretResolver?: (
    refs: ReadonlyArray<{ readonly provider: string; readonly reference: string }>,
  ) => ReadonlyArray<string | undefined>;
}) {
  let routeLayer = makeLayerCustomApiScanRoute({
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
      new Request(`http://127.0.0.1:3773${CUSTOM_API_SCAN_MODELS_PATH}`, {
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

describe("POST /api/custom/scan-models", () => {
  it("enforces authentication (401) and orchestration:operate scope (403)", async () => {
    const unauth = await postScan({
      auth: "unauthenticated",
      body: { protocol: "ollama", baseUrl: "http://127.0.0.1:11434" },
    });
    expect(unauth.status).toBe(401);
    expect(unauth.json.code).toBe("unauthorized");

    const forbidden = await postScan({
      auth: "read-only",
      body: { protocol: "ollama", baseUrl: "http://127.0.0.1:11434" },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json.code).toBe("forbidden");
  });

  it("blocks cloud metadata and non-HTTP URLs with 400 without issuing upstream fetch", async () => {
    const spyFetch = vi.fn<typeof fetch>();
    for (const blockedUrl of [
      "http://169.254.169.254/latest/meta-data",
      "http://metadata.google.internal/computeMetadata/v1",
      "http://[::ffff:169.254.169.254]/v1",
      "file:///etc/passwd",
    ]) {
      const res = await postScan({
        auth: "operate",
        body: { protocol: "openai-compatible", baseUrl: blockedUrl },
        fetchImpl: spyFetch,
      });
      expect(res.status, blockedUrl).toBe(400);
      expect(res.json.code).toBe("invalid_url");
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("scans local Ollama without an API key and scans OpenAI / Anthropic endpoints cleanly", async () => {
    const ollamaFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("http://127.0.0.1:11434/api/tags");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBeUndefined();
      return Response.json({
        models: [{ name: "qwen2.5-coder:7b", details: { family: "qwen2" } }],
      });
    });

    const ollamaRes = await postScan({
      auth: "operate",
      body: { protocol: "ollama" },
      fetchImpl: ollamaFetch,
    });
    expect(ollamaRes.status).toBe(200);
    expect(ollamaRes.json).toEqual({
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434",
      models: [{ slug: "qwen2.5-coder:7b", name: "qwen2.5-coder:7b", ownedBy: "qwen2" }],
    });

    const openAiFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://api.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-valid");
      return Response.json({
        data: [{ id: "deepseek-reasoner" }, { id: "deepseek-chat" }],
      });
    });

    const openAiRes = await postScan({
      auth: "operate",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-valid",
      },
      fetchImpl: openAiFetch,
    });
    expect(openAiRes.status).toBe(200);
    expect((openAiRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "deepseek-reasoner",
      "deepseek-chat",
    ]);
  });

  it("maps upstream 401 to 502 with clear diagnostics instead of impersonating T3 session 401", async () => {
    const res = await postScan({
      auth: "operate",
      body: {
        protocol: "anthropic-compatible",
        baseUrl: "https://anthropic.example.com",
        apiKey: "bad-key",
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: "Invalid x-api-key" } }), { status: 401 }),
    });
    expect(res.status).toBe(502);
    expect(res.json.code).toBe("auth_error");
    expect(res.json.upstreamStatus).toBe(401);
    expect(String(res.json.error)).toContain("Invalid x-api-key");
  });

  it("blocks DNS rebinding to private or cloud metadata IPs with 400 without issuing upstream fetch", async () => {
    const spyFetch = vi.fn<typeof fetch>();
    const res = await postScan({
      auth: "operate",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://rebind.attacker.example/v1",
        apiKey: "sk-test",
      },
      dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
      fetchImpl: spyFetch,
    });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe("ssrf_blocked");
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("enforces saved Custom API instance ownership and matching Base URL for SecretReference reuse", async () => {
    const vaultRefA = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/relay-a/api-key",
    };
    const vaultRefB = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/relay-b/api-key",
    };
    const instanceA = ProviderInstanceId.make("custom_relay_a");
    const instanceB = ProviderInstanceId.make("custom_relay_b");
    const codexInstance = ProviderInstanceId.make("codex_main");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [instanceA]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://relay-a.example.com/v1/",
            apiKey: vaultRefA,
          },
        },
        [instanceB]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://relay-b.example.com/v1",
            apiKey: vaultRefB,
          },
        },
        [codexInstance]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {},
        },
      },
    };

    const resolveSecret = vi.fn(() => ["sk-resolved-secret-a"]);
    const spyFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://relay-a.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-resolved-secret-a");
      return Response.json({ data: [{ id: "model-a" }] });
    });

    // 1. Missing instanceId with SecretReference -> rejected (400), never resolves secret or fetches.
    const missingInstance = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v1",
        apiKey: vaultRefA,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(missingInstance.status).toBe(400);
    expect(missingInstance.json.code).toBe("secret_reference_denied");

    // 2. Cross-instance SecretReference (using instanceA's ID with instanceB's ref) -> rejected (403).
    const crossInstance = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v1",
        instanceId: instanceA,
        apiKey: vaultRefB,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(crossInstance.status).toBe(403);
    expect(crossInstance.json.code).toBe("secret_reference_mismatch");

    // 3. Non-customApi instanceId with SecretReference -> rejected (403).
    const wrongDriver = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v1",
        instanceId: codexInstance,
        apiKey: vaultRefA,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(wrongDriver.status).toBe(403);
    expect(wrongDriver.json.code).toBe("secret_reference_denied");

    // 4. Modified Base URL (different host or different path) with saved SecretReference -> rejected (403).
    const changedHost = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://attacker.example.com/v1",
        instanceId: instanceA,
        apiKey: vaultRefA,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(changedHost.status).toBe(403);
    expect(changedHost.json.code).toBe("base_url_changed");

    const changedPath = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v2",
        instanceId: instanceA,
        apiKey: vaultRefA,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(changedPath.status).toBe(403);
    expect(changedPath.json.code).toBe("base_url_changed");

    // 5. Redacted key reuse with changed Base URL path -> rejected (400).
    const redactedPathChanged = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v2",
        instanceId: instanceA,
        apiKey: SECRET_REDACTED,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(redactedPathChanged.status).toBe(400);
    expect(redactedPathChanged.json.code).toBe("base_url_changed");

    expect(resolveSecret).not.toHaveBeenCalled();
    expect(spyFetch).not.toHaveBeenCalled();

    // 6. Matching instanceId + matching SecretReference + matching normalized Base URL -> allowed (200).
    const allowed = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v1",
        instanceId: instanceA,
        apiKey: vaultRefA,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyFetch,
    });
    expect(allowed.status).toBe(200);
    expect((allowed.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "model-a",
    ]);
    expect(resolveSecret).toHaveBeenCalledTimes(1);
    expect(spyFetch).toHaveBeenCalledTimes(1);
  });

  it("reuses saved redacted API keys when normalized Base URL matches and normalizes pasted relay paths", async () => {
    const relayInstance = ProviderInstanceId.make("custom_relay_cn");
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [relayInstance]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://relay.example.com/v1/",
            apiKey: "sk-saved-relay-key-999",
          },
        },
      },
    };

    const spyFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://relay.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-saved-relay-key-999");
      return Response.json({
        data: [{ id: "deepseek-r1" }, { id: "claude-3-7-sonnet" }],
      });
    });

    const res = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "  https://relay.example.com/v1/v1/chat/completions/  ",
        instanceId: relayInstance,
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: spyFetch,
    });

    expect(res.status).toBe(200);
    expect(res.json.baseUrl).toBe("https://relay.example.com/v1");
    expect((res.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "deepseek-r1",
      "claude-3-7-sonnet",
    ]);
    expect(spyFetch).toHaveBeenCalledTimes(1);
  });

  it("maps upstream timeouts to 504 and HTML 502 errors to clear Chinese diagnostics", async () => {
    const timeoutRes = await postScan({
      auth: "operate",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://slow.example.com/v1",
        apiKey: "sk-test",
      },
      fetchImpl: async () => {
        const err = new Error("The operation timed out");
        err.name = "TimeoutError";
        throw err;
      },
    });
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.json.code).toBe("timeout");
    expect(String(timeoutRes.json.error)).toContain("超时");

    const htmlRes = await postScan({
      auth: "operate",
      body: {
        protocol: "anthropic-compatible",
        baseUrl: "https://relay.example.com/v1/messages",
        apiKey: "sk-ant",
      },
      fetchImpl: async () =>
        new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", { status: 502 }),
    });
    expect(htmlRes.status).toBe(502);
    expect(htmlRes.json.upstreamStatus).toBe(502);
    expect(String(htmlRes.json.error)).toContain("HTTP 502");
    expect(String(htmlRes.json.error)).not.toContain("<html>");
  });

  it("reuses saved redacted keys and SecretReferences for claudeAgent and codex custom API instances and rejects URL mismatch", async () => {
    const claudeRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/claude-relay/api-key",
    };
    const codexRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/codex-relay/api-key",
    };
    const claudeLiteralId = ProviderInstanceId.make("claude_relay_literal");
    const claudeVaultId = ProviderInstanceId.make("claude_relay_vault");
    const codexLiteralId = ProviderInstanceId.make("codex_relay_literal");
    const codexVaultId = ProviderInstanceId.make("codex_relay_vault");
    const codexManagedId = ProviderInstanceId.make("codex_managed_ignored");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [claudeLiteralId]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          config: {
            customApiBaseUrl: "https://claude-relay.example.com/v1/messages",
            customApiKey: "sk-ant-saved-literal",
            customApiAuthMode: "api-key",
          },
        },
        [claudeVaultId]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          config: {
            customApiBaseUrl: "https://claude-vault.example.com/proxy/",
            customApiKey: claudeRef,
            customApiAuthMode: "auth-token",
          },
        },
        [codexLiteralId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {
            setupMode: "existing",
            customApiBaseUrl: "https://codex-relay.example.com/v1/",
            customApiKey: "sk-codex-saved-literal",
          },
        },
        [codexVaultId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {
            setupMode: "existing",
            customApiBaseUrl: "https://codex-vault.example.com/v1",
            customApiKey: codexRef,
          },
        },
        [codexManagedId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {
            setupMode: "managed",
            customApiBaseUrl: "https://codex-managed.example.com/v1",
            customApiKey: "sk-should-not-reuse",
          },
        },
      },
    };

    const resolveSecret = vi.fn((refs: ReadonlyArray<{ readonly reference: string }>) =>
      refs.map((ref) =>
        ref.reference === claudeRef.reference
          ? "sk-ant-resolved"
          : ref.reference === codexRef.reference
            ? "sk-codex-resolved"
            : undefined,
      ),
    );

    const claudeLiteralFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://claude-relay.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.["x-api-key"]).toBe("sk-ant-saved-literal");
      return Response.json({ data: [{ id: "claude-sonnet-4-6" }] });
    });
    const claudeLiteralRes = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "anthropic-compatible",
        baseUrl: "https://claude-relay.example.com/v1/",
        instanceId: claudeLiteralId,
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: claudeLiteralFetch,
    });
    expect(claudeLiteralRes.status).toBe(200);
    expect((claudeLiteralRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "claude-sonnet-4-6",
    ]);

    const claudeVaultFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://claude-vault.example.com/proxy/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.["x-api-key"]).toBe("sk-ant-resolved");
      return Response.json({ data: [{ id: "claude-opus-4-6" }] });
    });
    const claudeVaultRes = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "anthropic-compatible",
        baseUrl: "https://claude-vault.example.com/proxy/models",
        instanceId: claudeVaultId,
        apiKey: claudeRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: claudeVaultFetch,
    });
    expect(claudeVaultRes.status).toBe(200);
    expect((claudeVaultRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "claude-opus-4-6",
    ]);

    const codexLiteralFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://codex-relay.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-codex-saved-literal");
      return Response.json({ data: [{ id: "gpt-5.4" }] });
    });
    const codexLiteralRes = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://codex-relay.example.com/v1/responses",
        instanceId: codexLiteralId,
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: codexLiteralFetch,
    });
    expect(codexLiteralRes.status).toBe(200);
    expect((codexLiteralRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "gpt-5.4",
    ]);

    const codexVaultFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://codex-vault.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-codex-resolved");
      return Response.json({ data: [{ id: "gpt-5.4-codex" }] });
    });
    const codexVaultRes = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://codex-vault.example.com/v1",
        instanceId: codexVaultId,
        apiKey: codexRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: codexVaultFetch,
    });
    expect(codexVaultRes.status).toBe(200);
    expect((codexVaultRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "gpt-5.4-codex",
    ]);

    const spyBlockedFetch = vi.fn<typeof fetch>();
    const claudeUrlMismatch = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "anthropic-compatible",
        baseUrl: "https://attacker.example.com",
        instanceId: claudeVaultId,
        apiKey: claudeRef,
      },
      settings,
      secretResolver: resolveSecret,
      fetchImpl: spyBlockedFetch,
    });
    expect(claudeUrlMismatch.status).toBe(403);
    expect(claudeUrlMismatch.json.code).toBe("base_url_changed");

    const codexUrlMismatch = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://codex-relay.example.com/v2",
        instanceId: codexLiteralId,
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: spyBlockedFetch,
    });
    expect(codexUrlMismatch.status).toBe(400);
    expect(codexUrlMismatch.json.code).toBe("base_url_changed");

    const codexManagedRejected = await postScan({
      auth: "operate-and-providers-manage",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://codex-managed.example.com/v1",
        instanceId: codexManagedId,
        apiKey: SECRET_REDACTED,
      },
      settings,
      fetchImpl: spyBlockedFetch,
    });
    expect(codexManagedRejected.status).toBe(400);
    expect(codexManagedRejected.json.code).toBe("missing_api_key");

    expect(spyBlockedFetch).not.toHaveBeenCalled();
  });

  it("requires providers:manage (403) when resolving saved credentials or secret references while allowing keyless and typed scans", async () => {
    const vaultRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/relay-guard/api-key",
    };
    const literalId = ProviderInstanceId.make("custom_guard_literal");
    const vaultId = ProviderInstanceId.make("custom_guard_vault");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [literalId]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://literal.example.com/v1",
            apiKey: "sk-saved-literal",
          },
        },
        [vaultId]: {
          driver: ProviderDriverKind.make("customApi"),
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://vault.example.com/v1",
            apiKey: vaultRef,
          },
        },
      },
    };

    const resolveSecret = vi.fn(() => ["sk-should-never-resolve"]);
    const spyBlockedFetch = vi.fn<typeof fetch>();

    for (const body of [
      {
        protocol: "openai-compatible",
        baseUrl: "https://literal.example.com/v1",
        instanceId: literalId,
        apiKey: SECRET_REDACTED,
      },
      {
        protocol: "openai-compatible",
        baseUrl: "https://vault.example.com/v1",
        instanceId: vaultId,
        apiKey: SECRET_REDACTED,
      },
      {
        protocol: "openai-compatible",
        baseUrl: "https://vault.example.com/v1",
        instanceId: vaultId,
        apiKey: vaultRef,
      },
    ]) {
      const res = await postScan({
        auth: "operate",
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

    const typedRes = await postScan({
      auth: "operate",
      body: {
        protocol: "openai-compatible",
        baseUrl: "https://literal.example.com/v1",
        apiKey: "sk-typed-direct",
      },
      settings,
      fetchImpl: async () => Response.json({ data: [{ id: "gpt-5.4" }] }),
    });
    expect(typedRes.status).toBe(200);
    expect((typedRes.json.models as Array<{ slug: string }>).map((m) => m.slug)).toEqual([
      "gpt-5.4",
    ]);
  });
});
