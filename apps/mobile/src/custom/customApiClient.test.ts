import * as NodeCrypto from "node:crypto";

import { describe, expect, it, vi } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type ServerSettings,
} from "@t3tools/contracts";
import { verifyDpopProof } from "@t3tools/shared/dpop";
import { normalizeDpopHtu } from "@t3tools/shared/dpopCommon";

import {
  CUSTOM_API_BALANCE_PATH,
  CUSTOM_API_DRIVER_KIND,
  CUSTOM_API_SCAN_MODELS_PATH,
  CUSTOM_API_SECRET_REDACTED,
  addManualCustomApiModel,
  bridgeCustomApiToAgent,
  buildCustomApiScanPayload,
  clearCustomApiModels,
  createEmptyCustomApiDraft,
  filterScannedCustomApiModels,
  formatCustomApiBalanceAmount,
  formatCustomApiProtocolLabel,
  hasCustomApiBaseUrlChangedFromSaved,
  listCustomApiInstanceSummaries,
  normalizeCustomApiBaseUrl,
  parseCustomApiBalanceResponse,
  parseCustomApiScanResponse,
  planCustomApiInstanceRemove,
  planCustomApiInstanceSave,
  planCustomApiInstanceToggleEnabled,
  queryCustomApiBalance,
  readCustomApiInstanceDraft,
  removeCustomApiModel,
  scanCustomApiModelsOnMobile,
  selectCustomApiModels,
  toggleCustomApiModelEntry,
} from "./customApiClient";
import type { CustomDpopProofGenerator, CustomServerConnection } from "./customHttp";

const ENV_ID = EnvironmentId.make("env-custom-api-test");

const bridgeConnection: CustomServerConnection = {
  httpBaseUrl: "https://relay.t3.local",
  bearerToken: "test-session",
};
const bridgeSourceId = ProviderInstanceId.make("custom-api-example");

describe("bridgeCustomApiToAgent", () => {
  it.each(["claudeAgent", "codex"] as const)(
    "creates and returns a %s instance",
    async (targetDriver) => {
      const body = {
        ok: true,
        instanceId: `example-${targetDriver}`,
        driver: targetDriver,
        displayName: "Example",
        modelCount: 2,
      };
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
      const result = await bridgeCustomApiToAgent({
        connection: bridgeConnection,
        sourceInstanceId: bridgeSourceId,
        targetDriver,
        fetchImpl,
      });

      expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
        "https://relay.t3.local/api/custom/custom-api-bridge/create-agent",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ Authorization: "Bearer test-session" }),
          body: JSON.stringify({ sourceInstanceId: bridgeSourceId, targetDriver }),
        }),
      );
      expect(result).toEqual(body);
    },
  );

  it("rejects authorization errors, invalid responses and missing connections", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const input = {
      connection: bridgeConnection,
      sourceInstanceId: bridgeSourceId,
      targetDriver: "codex" as const,
      fetchImpl,
    };
    expect(await bridgeCustomApiToAgent({ ...input, connection: null })).toMatchObject({
      ok: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    fetchImpl.mockResolvedValueOnce(Response.json({}, { status: 401 }));
    expect(await bridgeCustomApiToAgent(input)).toMatchObject({
      ok: false,
      error: expect.stringContaining("重新连接"),
    });
    fetchImpl.mockResolvedValueOnce(Response.json({ ok: true }));
    expect(await bridgeCustomApiToAgent(input)).toMatchObject({ ok: false });
  });
});

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createTestDpopSigner(fixedEpochSeconds: number): {
  readonly createDpopProof: CustomDpopProofGenerator;
  readonly verify: (input: {
    readonly proof: string;
    readonly method: string;
    readonly url: string;
    readonly accessToken: string;
  }) => ReturnType<typeof verifyDpopProof>;
} {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const publicJwk = publicKey.export({ format: "jwk" }) as {
    kty: "EC";
    crv: "P-256";
    x: string;
    y: string;
  };
  const encodeB64UrlJson = (value: unknown) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

  const createDpopProof: CustomDpopProofGenerator = async ({ method, url, accessToken }) => {
    const htu = normalizeDpopHtu(url);
    if (htu === null) {
      throw new Error("Invalid DPoP URL");
    }
    const header = encodeB64UrlJson({
      typ: "dpop+jwt",
      alg: "ES256",
      jwk: { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y },
    });
    const ath = NodeCrypto.createHash("sha256").update(accessToken, "utf8").digest("base64url");
    const payload = encodeB64UrlJson({
      htm: method.toUpperCase(),
      htu,
      jti: NodeCrypto.randomUUID(),
      iat: fixedEpochSeconds,
      ath,
    });
    const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${payload}`, "utf8"), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return `${header}.${payload}.${signature}`;
  };

  const verify = (input: {
    readonly proof: string;
    readonly method: string;
    readonly url: string;
    readonly accessToken: string;
  }) =>
    verifyDpopProof({
      proof: input.proof,
      method: input.method,
      url: input.url,
      nowEpochSeconds: fixedEpochSeconds,
      expectedAccessToken: input.accessToken,
    });

  return { createDpopProof, verify };
}

describe("mobile customApiClient Base URL normalization & model helpers", () => {
  it("normalizes common Chinese relay URLs and rejects invalid URLs with clear Chinese messages", () => {
    expect(
      normalizeCustomApiBaseUrl(
        "openai-compatible",
        "  https://relay.example.com/v1/v1/chat/completions/ ",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://relay.example.com/v1",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrl(
        "openai-compatible",
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      wasNormalized: false,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrl("anthropic-compatible", "https://proxy.cn/claude/v1/messages/"),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://proxy.cn/claude/v1",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(normalizeCustomApiBaseUrl("ollama", "")).toEqual({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
      wasNormalized: false,
      isEmpty: true,
    });

    expect(normalizeCustomApiBaseUrl("ollama", "http://127.0.0.1:11434/api/chat")).toEqual({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(normalizeCustomApiBaseUrl("openai-compatible", "")).toMatchObject({
      ok: false,
      error: expect.stringContaining("Base URL"),
    });
    expect(normalizeCustomApiBaseUrl("openai-compatible", "ftp://example.com")).toMatchObject({
      ok: false,
      error: expect.stringContaining("http://"),
    });
    expect(
      normalizeCustomApiBaseUrl("openai-compatible", "https://user:pass@relay.example.com/v1"),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("内嵌账号"),
    });
    expect(
      normalizeCustomApiBaseUrl("openai-compatible", "https://relay.example.com/v1?key=abc"),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("查询参数"),
    });
  });

  it("handles protocol labels and model add/toggle/batch/filter helpers cleanly", () => {
    expect(formatCustomApiProtocolLabel("openai-compatible")).toBe("OpenAI 兼容");
    expect(formatCustomApiProtocolLabel("anthropic-compatible")).toBe("Anthropic 兼容");
    expect(formatCustomApiProtocolLabel("ollama")).toBe("Ollama");

    const scanned = [
      { slug: "deepseek-r1", name: "DeepSeek R1", ownedBy: "deepseek" },
      { slug: "deepseek-v3", name: "deepseek-v3", ownedBy: "deepseek" },
      { slug: "qwen-max", name: "Qwen Max", ownedBy: "alibaba" },
    ];

    let models = addManualCustomApiModel([], "custom-model", "自定义模型");
    models = toggleCustomApiModelEntry(models, scanned[0]!);
    expect(models).toEqual([
      { slug: "custom-model", name: "自定义模型" },
      { slug: "deepseek-r1", name: "DeepSeek R1" },
    ]);

    const selectedSet = new Set(models.map((m) => m.slug));
    expect(filterScannedCustomApiModels(scanned, "deepseek", false, selectedSet)).toHaveLength(2);
    expect(filterScannedCustomApiModels(scanned, "", true, selectedSet)).toEqual([scanned[0]]);

    models = selectCustomApiModels(models, scanned);
    expect(models.map((m) => m.slug)).toEqual([
      "custom-model",
      "deepseek-r1",
      "deepseek-v3",
      "qwen-max",
    ]);

    models = clearCustomApiModels(models, [scanned[1]!, scanned[2]!]);
    expect(models.map((m) => m.slug)).toEqual(["custom-model", "deepseek-r1"]);

    models = removeCustomApiModel(models, "custom-model");
    expect(models.map((m) => m.slug)).toEqual(["deepseek-r1"]);
  });
});

describe("mobile customApiClient scan payload, response parsing, and DPoP refresh", () => {
  it("builds scan payloads preserving redacted keys only when Base URL is unchanged", () => {
    const existingInstanceId = ProviderInstanceId.make("customApi_relay");
    const savedDraft = readCustomApiInstanceDraft({
      driver: CUSTOM_API_DRIVER_KIND,
      displayName: "硅基流动",
      enabled: true,
      config: {
        enabled: true,
        protocol: "openai-compatible",
        baseUrl: "https://api.siliconflow.cn/v1/",
        apiKey: CUSTOM_API_SECRET_REDACTED,
        customModels: ["deepseek-ai/DeepSeek-R1"],
      },
    });

    // Saved API key must never be echoed back into the editable input field.
    expect(savedDraft.apiKeyInput).toBe("");
    expect(savedDraft.hasSavedApiKey).toBe(true);
    expect(savedDraft.apiKeyMode).toBe("unchanged");
    expect(hasCustomApiBaseUrlChangedFromSaved(savedDraft)).toBe(false);

    // Same normalized Base URL reuses redacted marker + instanceId.
    const unchangedScan = buildCustomApiScanPayload({
      draft: { ...savedDraft, baseUrl: "https://api.siliconflow.cn/v1/chat/completions" },
      instanceId: existingInstanceId,
    });
    expect(unchangedScan).toEqual({
      ok: true,
      normalizedBaseUrl: "https://api.siliconflow.cn/v1",
      payload: {
        protocol: "openai-compatible",
        baseUrl: "https://api.siliconflow.cn/v1",
        instanceId: existingInstanceId,
        apiKey: CUSTOM_API_SECRET_REDACTED,
      },
    });

    // Changed Base URL refuses reusing saved redacted key until user types a new key.
    const changedDraft = { ...savedDraft, baseUrl: "https://other-relay.example.com/v1" };
    expect(hasCustomApiBaseUrlChangedFromSaved(changedDraft)).toBe(true);
    const blockedScan = buildCustomApiScanPayload({
      draft: changedDraft,
      instanceId: existingInstanceId,
    });
    expect(blockedScan.ok).toBe(false);

    // Typing a new key sends the new key without reusing old instanceId secret.
    const newKeyScan = buildCustomApiScanPayload({
      draft: { ...changedDraft, apiKeyInput: "  sk-fresh-key  ", apiKeyMode: "replace" },
      instanceId: existingInstanceId,
    });
    expect(newKeyScan).toEqual({
      ok: true,
      normalizedBaseUrl: "https://other-relay.example.com/v1",
      payload: {
        protocol: "openai-compatible",
        baseUrl: "https://other-relay.example.com/v1",
        apiKey: "sk-fresh-key",
      },
    });
  });

  it("parses scan responses and executes POST /api/custom/scan-models with RFC 9449 DPoP + 401 refresh", async () => {
    expect(
      parseCustomApiScanResponse({ error: "expired" }, 401, "https://a.test/v1"),
    ).toMatchObject({ ok: false, statusCode: 401, code: "unauthorized" });
    expect(
      parseCustomApiScanResponse({ code: "forbidden", error: "nope" }, 403, "https://a.test/v1"),
    ).toMatchObject({ ok: false, statusCode: 403, code: "forbidden" });
    expect(
      parseCustomApiScanResponse(
        { code: "auth_error", upstreamStatus: 401, error: "API 密钥无效（HTTP 401）" },
        502,
        "https://a.test/v1",
      ),
    ).toMatchObject({
      ok: false,
      statusCode: 502,
      upstreamStatus: 401,
      error: "API 密钥无效（HTTP 401）",
    });

    const signer = createTestDpopSigner(1_795_900_000);
    const seenAuthHeaders: Array<{ readonly auth: string; readonly dpop: string }> = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe(`https://relay.t3.local${CUSTOM_API_SCAN_MODELS_PATH}`);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push({ auth: headers.Authorization ?? "", dpop: headers.DPoP ?? "" });
      if (seenAuthHeaders.length === 1) {
        return makeJsonResponse({ error: "token expired" }, 401);
      }
      const verified = signer.verify({
        proof: headers.DPoP ?? "",
        method: "POST",
        url: String(url),
        accessToken: "fresh-dpop-token",
      });
      expect(verified.ok).toBe(true);
      return makeJsonResponse({
        protocol: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        models: [
          { slug: "deepseek-reasoner", name: "DeepSeek Reasoner", ownedBy: "deepseek" },
          { slug: "deepseek-chat", name: "deepseek-chat" },
        ],
      });
    });

    const connection: CustomServerConnection = {
      httpBaseUrl: "https://relay.t3.local",
      dpop: { accessToken: "expired-dpop-token", environmentId: ENV_ID },
      createDpopProof: signer.createDpopProof,
      refreshDpopToken: async ({ rejectedAccessToken }) => {
        expect(rejectedAccessToken).toBe("expired-dpop-token");
        return { accessToken: "fresh-dpop-token" };
      },
    };

    const draft = {
      ...createEmptyCustomApiDraft("openai-compatible"),
      baseUrl: "https://api.deepseek.com/v1/chat/completions",
      apiKeyInput: "sk-live-test",
    };

    const outcome = await scanCustomApiModelsOnMobile({
      connection,
      draft,
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(seenAuthHeaders[0]?.auth).toBe("DPoP expired-dpop-token");
    expect(seenAuthHeaders[1]?.auth).toBe("DPoP fresh-dpop-token");
    expect(outcome).toEqual({
      ok: true,
      normalizedBaseUrl: "https://api.deepseek.com/v1",
      models: [
        { slug: "deepseek-reasoner", name: "DeepSeek Reasoner", ownedBy: "deepseek" },
        { slug: "deepseek-chat", name: "deepseek-chat" },
      ],
    });
  });
});

describe("mobile customApiClient persistence planning & redaction preservation", () => {
  it("generates valid unique ProviderInstanceIds for Chinese names, preserves redacted keys & SecretReferences on edit, and supports toggle/remove", () => {
    const existingId = ProviderInstanceId.make("customApi");
    const vaultRef = {
      provider: SecretProviderId.make("vault"),
      reference: "op://team/claude-relay/key",
    };
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [existingId]: {
          driver: CUSTOM_API_DRIVER_KIND,
          displayName: "默认中转站",
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://relay-a.example.com/v1",
            apiKey: CUSTOM_API_SECRET_REDACTED,
            customModels: ["deepseek-chat"],
            extraVendorHint: "keep-me",
          },
        },
        [ProviderInstanceId.make("customApi_vault")]: {
          driver: CUSTOM_API_DRIVER_KIND,
          displayName: "密钥库中转",
          enabled: false,
          config: {
            enabled: false,
            protocol: "anthropic-compatible",
            baseUrl: "https://relay-b.example.com",
            apiKey: vaultRef,
            customModels: [{ slug: "claude-sonnet-4", name: "Claude Sonnet 4" }],
          },
        },
        [ProviderInstanceId.make("codex")]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: {},
        },
      },
    };

    // 1. Listing summaries filters strictly to customApi and sorts enabled first.
    const summaries = listCustomApiInstanceSummaries({
      providerInstances: settings.providerInstances,
    });
    expect(summaries.map((item) => item.instanceId)).toEqual([
      existingId,
      ProviderInstanceId.make("customApi_vault"),
    ]);
    expect(summaries[0]?.hasSavedApiKey).toBe(true);
    expect(summaries[1]?.isSecretReference).toBe(true);

    // 2. Creating a new instance with pure Chinese displayName generates a schema-valid unique ID (`customApi_2`).
    const createPlan = planCustomApiInstanceSave({
      providerInstances: settings.providerInstances,
      instanceId: null,
      draft: {
        ...createEmptyCustomApiDraft("openai-compatible"),
        displayName: "硅基流动",
        baseUrl: "https://api.siliconflow.cn/v1/chat/completions/",
        apiKeyInput: "sk-new-123",
        models: [{ slug: "deepseek-r1", name: "DeepSeek R1" }],
      },
    });
    expect(createPlan.ok).toBe(true);
    if (createPlan.ok) {
      expect(createPlan.instanceId).toBe(ProviderInstanceId.make("customApi_2"));
      expect(createPlan.mutation).toEqual({
        operation: "create",
        instanceId: ProviderInstanceId.make("customApi_2"),
        instance: {
          driver: CUSTOM_API_DRIVER_KIND,
          enabled: true,
          displayName: "硅基流动",
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://api.siliconflow.cn/v1",
            apiKey: "sk-new-123",
            customModels: [{ slug: "deepseek-r1", name: "DeepSeek R1" }],
          },
        },
      });
    }

    // 3. Editing existing instance without retyping API key preserves SECRET_REDACTED and unknown config fields.
    const editDraft = readCustomApiInstanceDraft(settings.providerInstances[existingId]);
    const editPlan = planCustomApiInstanceSave({
      providerInstances: settings.providerInstances,
      instanceId: existingId,
      draft: {
        ...editDraft,
        displayName: "主力中转站",
        models: [...editDraft.models, { slug: "deepseek-reasoner", name: "deepseek-reasoner" }],
      },
    });
    expect(editPlan.ok).toBe(true);
    if (editPlan.ok && editPlan.mutation.operation === "upsert") {
      expect(editPlan.mutation.instance.config).toEqual({
        enabled: true,
        protocol: "openai-compatible",
        baseUrl: "https://relay-a.example.com/v1",
        apiKey: CUSTOM_API_SECRET_REDACTED,
        customModels: ["deepseek-chat", "deepseek-reasoner"],
        extraVendorHint: "keep-me",
      });
    }

    // 4. Editing vault-backed instance without retyping preserves the SecretReference object.
    const vaultId = ProviderInstanceId.make("customApi_vault");
    const vaultDraft = readCustomApiInstanceDraft(settings.providerInstances[vaultId]);
    const vaultEditPlan = planCustomApiInstanceSave({
      providerInstances: settings.providerInstances,
      instanceId: vaultId,
      draft: { ...vaultDraft, enabled: true },
    });
    expect(vaultEditPlan.ok).toBe(true);
    if (vaultEditPlan.ok && vaultEditPlan.mutation.operation === "upsert") {
      expect((vaultEditPlan.mutation.instance.config as Record<string, unknown>).apiKey).toEqual(
        vaultRef,
      );
    }

    // 5. Explicit key clear removes apiKey from saved config.
    const clearKeyPlan = planCustomApiInstanceSave({
      providerInstances: settings.providerInstances,
      instanceId: existingId,
      draft: { ...editDraft, apiKeyMode: "clear" },
    });
    expect(clearKeyPlan.ok).toBe(true);
    if (clearKeyPlan.ok && clearKeyPlan.mutation.operation === "upsert") {
      expect(
        Object.hasOwn(clearKeyPlan.mutation.instance.config as Record<string, unknown>, "apiKey"),
      ).toBe(false);
    }

    // 6. Toggle enabled preserves redacted apiKey and flips both enabled flags.
    const togglePlan = planCustomApiInstanceToggleEnabled({
      providerInstances: settings.providerInstances,
      instanceId: existingId,
      enabled: false,
    });
    expect(togglePlan.ok).toBe(true);
    if (togglePlan.ok && togglePlan.mutation.operation === "upsert") {
      expect(togglePlan.mutation.instance.enabled).toBe(false);
      expect(togglePlan.mutation.instance.config).toMatchObject({
        enabled: false,
        apiKey: CUSTOM_API_SECRET_REDACTED,
      });
    }

    // 7. Remove builds remove mutation cleanly.
    const removePlan = planCustomApiInstanceRemove({ instanceId: existingId });
    expect(removePlan).toEqual({
      ok: true,
      mutation: { operation: "remove", instanceId: existingId },
    });
  });
});

describe("mobile customApiClient balance query & currency formatting", () => {
  it("formats USD, CNY, bare numbers, tiny costs, negatives, and missing values", () => {
    expect(formatCustomApiBalanceAmount(12.34, "USD")).toBe("$12.34");
    expect(formatCustomApiBalanceAmount(88.5, "CNY")).toBe("¥88.50");
    expect(formatCustomApiBalanceAmount(0, "USD")).toBe("$0.00");
    expect(formatCustomApiBalanceAmount(12.34, "")).toBe("12.34");
    expect(formatCustomApiBalanceAmount(0.0042, "USD")).toBe("$0.0042");
    expect(formatCustomApiBalanceAmount(0.00001, "USD")).toBe("<$0.0001");
    expect(formatCustomApiBalanceAmount(-5.2, "USD")).toBe("-$5.20");
    expect(formatCustomApiBalanceAmount(undefined, "USD")).toBe("–");
    expect(formatCustomApiBalanceAmount(null, "CNY")).toBe("–");
  });

  it("queries and validates a Sub2API balance response with windows and expiry", async () => {
    const sub2apiBody = {
      ok: true,
      checkedAt: "2026-11-30T15:00:00.000Z",
      providerType: "sub2api",
      endpoint: "https://bb.relay.example/v1",
      currency: "USD",
      unlimited: false,
      planName: "BB Pro 月卡",
      remaining: 18.65,
      used: 31.35,
      total: 50,
      todayCost: 2.15,
      todayRequests: 42,
      todayTokens: 125_000,
      totalCost: 31.35,
      expiresAt: "2026-12-30T00:00:00.000Z",
      daysUntilExpiry: 30,
      windows: [
        {
          label: "5H",
          used: 1.5,
          limit: 10,
          remaining: 8.5,
          resetAt: "2026-11-30T19:00:00.000Z",
        },
        {
          label: "日",
          used: 2.15,
          limit: 20,
          remaining: 17.85,
        },
      ],
    } as const;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(sub2apiBody));
    const result = await queryCustomApiBalance(
      bridgeConnection,
      { instanceId: bridgeSourceId },
      { fetchImpl },
    );

    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      `https://relay.t3.local${CUSTOM_API_BALANCE_PATH}`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-session",
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ instanceId: bridgeSourceId }),
      }),
    );
    expect(result).toEqual(sub2apiBody);
  });

  it("supports unlimited plans and draft baseUrl/protocol/apiKey balance queries", async () => {
    const unlimitedBody = {
      ok: true,
      checkedAt: "2026-11-30T15:05:00.000Z",
      providerType: "new-api",
      endpoint: "https://unlimited.relay.example/v1",
      currency: "CNY",
      unlimited: true,
      planName: "不限量套餐",
      todayCost: 6.4,
      totalCost: 128.9,
    } as const;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(unlimitedBody));
    const result = await queryCustomApiBalance(
      bridgeConnection,
      {
        protocol: "openai-compatible",
        baseUrl: "https://unlimited.relay.example/v1/chat/completions",
        apiKey: " sk-test-key ",
      },
      { fetchImpl },
    );

    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      `https://relay.t3.local${CUSTOM_API_BALANCE_PATH}`,
      expect.objectContaining({
        body: JSON.stringify({
          protocol: "openai-compatible",
          baseUrl: "https://unlimited.relay.example/v1",
          apiKey: "sk-test-key",
        }),
      }),
    );
    expect(result).toEqual(unlimitedBody);
  });

  it("maps 401/403/404/502, schema errors, and disconnected state into clear Chinese messages", async () => {
    expect(parseCustomApiBalanceResponse({ error: "expired" }, 401)).toMatchObject({
      ok: false,
      statusCode: 401,
      code: "unauthorized",
      error: expect.stringContaining("重新连接"),
    });
    expect(parseCustomApiBalanceResponse({}, 403)).toMatchObject({
      ok: false,
      statusCode: 403,
      code: "forbidden",
      error: expect.stringContaining("权限"),
    });
    expect(parseCustomApiBalanceResponse({ error: "Not Found" }, 404)).toMatchObject({
      ok: false,
      statusCode: 404,
      code: "not_found",
      error: expect.stringContaining("暂不支持查余额"),
    });
    expect(
      parseCustomApiBalanceResponse({ error: "未找到对应的第三方接口实例。" }, 404),
    ).toMatchObject({
      ok: false,
      statusCode: 404,
      error: "未找到对应的第三方接口实例。",
    });
    expect(parseCustomApiBalanceResponse({}, 502)).toMatchObject({
      ok: false,
      statusCode: 502,
      code: "upstream_error",
      error: expect.stringContaining("HTTP 502"),
    });
    expect(
      parseCustomApiBalanceResponse(
        { error: "中转站未开放余额查询接口", upstreamStatus: 404 },
        502,
      ),
    ).toMatchObject({
      ok: false,
      statusCode: 502,
      upstreamStatus: 404,
      error: "中转站未开放余额查询接口",
    });
    expect(parseCustomApiBalanceResponse({ ok: true, providerType: "unknown" }, 200)).toMatchObject(
      {
        ok: false,
        code: "invalid_response",
        error: expect.stringContaining("格式无法识别"),
      },
    );

    const fetchImpl = vi.fn<typeof fetch>();
    expect(
      await queryCustomApiBalance(null, { instanceId: bridgeSourceId }, { fetchImpl }),
    ).toMatchObject({
      ok: false,
      code: "disconnected",
    });
    expect(await queryCustomApiBalance(bridgeConnection, {}, { fetchImpl })).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
