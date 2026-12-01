import {
  AuthProvidersManageScope,
  ClaudeCustomApiAuthMode,
  CodexCustomApiWireApi,
  CustomApiSettings,
  ProviderDriverKind,
  ProviderInstanceId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import { normalizeCodexCustomApiBaseUrl } from "../provider/Drivers/CodexCustomApi.ts";
import { resolveEffectiveCustomApiBaseUrl } from "../provider/Drivers/CustomApiClient.ts";
import { ServerSettingsService } from "../serverSettings.ts";

export const CUSTOM_API_BRIDGE_CREATE_AGENT_PATH = "/api/custom/custom-api-bridge/create-agent";

const decodeBody = Schema.decodeUnknownOption(
  Schema.Struct({
    sourceInstanceId: ProviderInstanceId,
    targetDriver: Schema.Literals(["claudeAgent", "codex"]),
    displayName: Schema.optionalKey(TrimmedNonEmptyString),
    wireApi: Schema.optionalKey(CodexCustomApiWireApi),
    authMode: Schema.optionalKey(ClaudeCustomApiAuthMode),
  }),
);
const bridgeSaveGate = Semaphore.makeUnsafe(1);
const decodeSource = Schema.decodeUnknownOption(CustomApiSettings);

const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
const jsonError = (status: number, error: string) => json(status, { error });
const isValidBridgeBaseUrl = (baseUrl: string): boolean => {
  try {
    normalizeCodexCustomApiBaseUrl(baseUrl);
    return true;
  } catch {
    return false;
  }
};

export const layerCustomApiBridgeRoute = HttpRouter.add(
  "POST",
  CUSTOM_API_BRIDGE_CREATE_AGENT_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
    const body = Option.getOrUndefined(decodeBody(rawBody));
    if (!body) return jsonError(400, "桥接参数无效。");

    const service = yield* ServerSettingsService;
    const { providerInstances } = yield* service.getSettings;
    const source = providerInstances[body.sourceInstanceId];
    if (source?.driver !== "customApi") return jsonError(404, "未找到已保存的第三方 API 实例。");
    const config = Option.getOrUndefined(decodeSource(source.config ?? {}));
    if (!config) return jsonError(400, "第三方 API 配置无效。");

    const baseUrl = resolveEffectiveCustomApiBaseUrl(config.protocol, config.baseUrl);
    // Do not create an instance that would silently fall back to native credentials.
    if (!isValidBridgeBaseUrl(baseUrl)) {
      return jsonError(400, "请先设置有效的第三方 API 地址。");
    }

    const target = body.targetDriver;
    const displayName =
      body.displayName ?? source.displayName ?? (target === "codex" ? "Codex" : "Claude");
    const existing = Object.entries(providerInstances).find(([, entry]) => {
      if (entry.driver !== target || entry.displayName !== displayName) return false;
      const config = entry.config as Readonly<Record<string, unknown>> | undefined;
      return (
        config?.customApiBaseUrl === baseUrl &&
        (target === "codex"
          ? config.customApiWireApi === (body.wireApi ?? "responses")
          : config.customApiAuthMode === (body.authMode ?? "auth-token"))
      );
    });
    if (existing !== undefined) {
      return json(409, {
        error: "已存在相同的桥接实例，请在供应商设置中管理。",
        instanceId: existing[0],
      });
    }
    const instanceId = ProviderInstanceId.make(`${target}-${yield* randomUuidV4}`);
    const customApiConfig = {
      customApiBaseUrl: baseUrl,
      customApiKey: config.apiKey,
      customModels: config.customModels,
    };
    yield* service.updateProviderInstance({
      operation: "create",
      instanceId,
      instance: {
        driver: ProviderDriverKind.make(target),
        displayName,
        enabled: true,
        billingMode: "metered",
        config:
          target === "codex"
            ? {
                ...customApiConfig,
                setupMode: "existing",
                customApiWireApi: body.wireApi ?? "responses",
              }
            : { ...customApiConfig, customApiAuthMode: body.authMode ?? "auth-token" },
      },
    });
    return json(200, {
      ok: true,
      instanceId,
      driver: target,
      displayName,
      modelCount: config.customModels.length,
    });
  }).pipe(
    bridgeSaveGate.withPermits(1),
    Effect.catchTags({
      EnvironmentAuthInvalidError: () => Effect.succeed(jsonError(401, "请重新登录后再试。")),
      EnvironmentScopeRequiredError: () =>
        Effect.succeed(jsonError(403, "当前连接没有管理供应商的权限。")),
    }),
    Effect.orElseSucceed(() => jsonError(500, "无法保存桥接实例，请稍后重试。")),
  ),
);
