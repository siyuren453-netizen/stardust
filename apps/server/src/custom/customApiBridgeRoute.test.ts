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
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe, expect, it, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import {
  CUSTOM_API_BRIDGE_CREATE_AGENT_PATH,
  layerCustomApiBridgeRoute,
} from "./customApiBridgeRoute.ts";

function makeAuthLayer(
  mode: "unauthenticated" | "operate-only" | "providers-manage",
): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "providers-manage"
      ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope, AuthProvidersManageScope]
      : [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

  const stub = {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-bridge-test"),
            subject: "test-user",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];

  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

type UpdateProviderInstanceInput = Parameters<
  ServerSettingsService.ServerSettingsService["Service"]["updateProviderInstance"]
>[0];

async function postBridge(input: {
  readonly auth: "unauthenticated" | "operate-only" | "providers-manage";
  readonly body: unknown;
  readonly settings?: ServerSettings;
}) {
  const capturedUpdates: Array<UpdateProviderInstanceInput> = [];
  const updateProviderInstance = vi.fn((update: UpdateProviderInstanceInput) => {
    capturedUpdates.push(update);
    return Effect.succeed(input.settings ?? DEFAULT_SERVER_SETTINGS);
  });

  const settingsLayer = Layer.succeed(ServerSettingsService.ServerSettingsService, {
    getSettings: Effect.succeed(input.settings ?? DEFAULT_SERVER_SETTINGS),
    updateProviderInstance,
  } as unknown as ServerSettingsService.ServerSettingsService["Service"]);

  const routeLayer = layerCustomApiBridgeRoute.pipe(
    Layer.provideMerge(makeAuthLayer(input.auth)),
    Layer.provideMerge(settingsLayer),
  );

  const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
  try {
    const response = await handler(
      new Request(`http://127.0.0.1:3773${CUSTOM_API_BRIDGE_CREATE_AGENT_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof input.body === "string" ? input.body : JSON.stringify(input.body),
      }),
    );
    const json = (await response.json()) as Record<string, unknown>;
    return { status: response.status, json, capturedUpdates };
  } finally {
    await dispose();
  }
}

describe("POST /api/custom/custom-api-bridge/create-agent", () => {
  const sourceId = ProviderInstanceId.make("custom-relay-1");
  const claudeSourceId = ProviderInstanceId.make("claude-existing");
  const badUrlSourceId = ProviderInstanceId.make("custom-bad-url");
  const secretRef = {
    provider: SecretProviderId.make("vault"),
    reference: "op://team/relay/api-key",
  };
  const customModels = [
    { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
    { slug: "gpt-5.4", name: "GPT 5.4" },
  ];

  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [sourceId]: {
        driver: ProviderDriverKind.make("customApi"),
        displayName: "公司中转站",
        enabled: true,
        config: {
          enabled: true,
          protocol: "openai-compatible",
          baseUrl: "https://relay.example.com/v1/",
          apiKey: secretRef,
          customModels,
        },
      },
      [claudeSourceId]: {
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude",
        enabled: true,
        config: {},
      },
      [badUrlSourceId]: {
        driver: ProviderDriverKind.make("customApi"),
        displayName: "Broken Relay",
        enabled: true,
        config: {
          enabled: true,
          protocol: "openai-compatible",
          baseUrl: "https://user:pass@relay.example.com/v1?bad=1",
          apiKey: "sk-bad",
          customModels: [],
        },
      },
    },
  };

  it("returns the existing instance when the same bridge is requested twice", async () => {
    const bridgedId = ProviderInstanceId.make("codex-bridge");
    const body = { sourceInstanceId: sourceId, targetDriver: "codex" };
    const first = await postBridge({ auth: "providers-manage", body, settings });
    const created = first.capturedUpdates[0];
    expect(created?.operation).toBe("create");
    if (created?.operation !== "create") throw new Error("Bridge was not created");
    const repeated = await postBridge({
      auth: "providers-manage",
      body,
      settings: {
        ...settings,
        providerInstances: { ...settings.providerInstances, [bridgedId]: created.instance },
      },
    });
    expect(repeated.status).toBe(409);
    expect(repeated.json.instanceId).toBe(bridgedId);
    expect(repeated.capturedUpdates).toEqual([]);
  });

  it("enforces authentication (401) and providers:manage scope (403)", async () => {
    const unauth = await postBridge({
      auth: "unauthenticated",
      body: { sourceInstanceId: sourceId, targetDriver: "codex" },
      settings,
    });
    expect(unauth.status).toBe(401);

    const forbidden = await postBridge({
      auth: "operate-only",
      body: { sourceInstanceId: sourceId, targetDriver: "codex" },
      settings,
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.capturedUpdates).toHaveLength(0);
  });

  it("returns 400 for invalid payloads or invalid source base URL and 404 for missing/non-customApi sources", async () => {
    const badJson = await postBridge({
      auth: "providers-manage",
      body: "{not-json",
      settings,
    });
    expect(badJson.status).toBe(400);

    const badTarget = await postBridge({
      auth: "providers-manage",
      body: { sourceInstanceId: sourceId, targetDriver: "gemini" },
      settings,
    });
    expect(badTarget.status).toBe(400);

    const missingSource = await postBridge({
      auth: "providers-manage",
      body: {
        sourceInstanceId: ProviderInstanceId.make("does-not-exist"),
        targetDriver: "claudeAgent",
      },
      settings,
    });
    expect(missingSource.status).toBe(404);

    const wrongDriver = await postBridge({
      auth: "providers-manage",
      body: { sourceInstanceId: claudeSourceId, targetDriver: "codex" },
      settings,
    });
    expect(wrongDriver.status).toBe(404);

    const badBaseUrl = await postBridge({
      auth: "providers-manage",
      body: { sourceInstanceId: badUrlSourceId, targetDriver: "codex" },
      settings,
    });
    expect(badBaseUrl.status).toBe(400);
    expect(badBaseUrl.capturedUpdates).toHaveLength(0);
  });

  it("bridges a customApi instance to claudeAgent preserving secretRef, models, and authMode", async () => {
    const res = await postBridge({
      auth: "providers-manage",
      body: {
        sourceInstanceId: sourceId,
        targetDriver: "claudeAgent",
        displayName: "Claude 中转",
        authMode: "api-key",
      },
      settings,
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      driver: "claudeAgent",
      displayName: "Claude 中转",
      modelCount: 2,
    });
    expect(String(res.json.instanceId)).toMatch(/^claudeAgent-/);

    expect(res.capturedUpdates).toHaveLength(1);
    const update = res.capturedUpdates[0];
    expect(update?.operation).toBe("create");
    if (update?.operation === "create") {
      expect(update.instance.driver).toBe("claudeAgent");
      expect(update.instance.billingMode).toBe("metered");
      expect(update.instance.config).toEqual({
        customApiBaseUrl: "https://relay.example.com/v1/",
        customApiKey: secretRef,
        customModels,
        customApiAuthMode: "api-key",
      });
    }
  });

  it("bridges a customApi instance to codex preserving secretRef, existing setupMode, and wireApi", async () => {
    const res = await postBridge({
      auth: "providers-manage",
      body: {
        sourceInstanceId: sourceId,
        targetDriver: "codex",
        wireApi: "chat",
      },
      settings,
    });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      driver: "codex",
      displayName: "公司中转站",
      modelCount: 2,
    });
    expect(String(res.json.instanceId)).toMatch(/^codex-/);

    expect(res.capturedUpdates).toHaveLength(1);
    const update = res.capturedUpdates[0];
    expect(update?.operation).toBe("create");
    if (update?.operation === "create") {
      expect(update.instance.driver).toBe("codex");
      expect(update.instance.billingMode).toBe("metered");
      expect(update.instance.config).toEqual({
        customApiBaseUrl: "https://relay.example.com/v1/",
        customApiKey: secretRef,
        customModels,
        setupMode: "existing",
        customApiWireApi: "chat",
      });
    }
  });
});
