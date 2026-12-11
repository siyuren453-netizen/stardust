import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  CustomApiProtocol,
  ProviderInstanceId,
  SettingsSecretValue,
  isSecretReference,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import {
  resolveEffectiveCustomApiBaseUrl,
  scanCustomApiModels,
  toCustomApiClientError,
  validateCustomApiBaseUrl,
  type CustomApiDnsLookup,
} from "../provider/Drivers/CustomApiClient.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import {
  lookupSavedCustomApiSource,
  resolveSavedCustomApiKey,
  validateSavedCustomApiUrl,
} from "./customApiCredentials.ts";

export const CUSTOM_API_SCAN_MODELS_PATH = "/api/custom/scan-models";

const CustomApiScanModelsBody = Schema.Struct({
  protocol: CustomApiProtocol,
  baseUrl: Schema.optionalKey(Schema.String),
  apiKey: Schema.optionalKey(SettingsSecretValue),
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
type CustomApiScanModelsBody = typeof CustomApiScanModelsBody.Type;

const decodeBody = Schema.decodeUnknownEffect(CustomApiScanModelsBody);
const JSON_HEADERS = { "cache-control": "no-store" } as const;

function jsonError(
  status: number,
  error: string,
  extra?: { readonly code?: string; readonly upstreamStatus?: number },
) {
  return HttpServerResponse.jsonUnsafe(
    {
      error,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    },
    { status, headers: JSON_HEADERS },
  );
}

const resolveScanApiKey = Effect.fn("CustomApiScanRoute.resolveScanApiKey")(function* (input: {
  readonly body: CustomApiScanModelsBody;
  readonly requestedNormalizedUrl: string;
  readonly hasProvidersManageScope: boolean;
}) {
  const rawKey = input.body.apiKey;
  if (rawKey === undefined || rawKey === "") {
    return { ok: true as const, apiKey: "" };
  }

  const isRequestedSecretRef = isSecretReference(rawKey);
  if (!isRequestedSecretRef && rawKey !== SECRET_REDACTED) {
    return { ok: true as const, apiKey: rawKey.trim() };
  }

  if (!input.hasProvidersManageScope) {
    return {
      ok: false as const,
      status: 403,
      code: "forbidden",
      error: "当前连接缺少读取已保存供应商凭据所需的管理权限。",
    };
  }

  // Reusing a stored secret reference or redacted credential is only allowed for the exact
  // saved Custom API instance and normalized Base URL that already owns it.
  const instanceId = input.body.instanceId;
  if (!instanceId) {
    return {
      ok: false as const,
      status: 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error: isRequestedSecretRef
        ? "使用密钥引用扫描模型时必须指定已保存的第三方 API 实例 ID。"
        : "请先填写 API 密钥后再扫描模型。",
    };
  }

  const lookup = yield* lookupSavedCustomApiSource(instanceId);
  if (lookup.status !== "ok") {
    return {
      ok: false as const,
      status: isRequestedSecretRef ? 403 : 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error:
        lookup.status === "settings_unavailable"
          ? isRequestedSecretRef
            ? "当前无法读取已保存的配置来校验该密钥引用。"
            : "请重新输入 API 密钥后再扫描模型。"
          : lookup.status === "wrong_driver"
            ? isRequestedSecretRef
              ? "密钥引用仅限用于已保存的支持第三方 API 的供应商实例。"
              : "未找到已保存的供应商实例，请重新输入 API 密钥。"
            : "无法读取已保存的第三方 API 配置，请重新输入 API 密钥。",
    };
  }
  const savedSource = lookup.source;
  const savedValidation = validateSavedCustomApiUrl(savedSource);
  if (!savedValidation.ok || savedValidation.normalizedUrl !== input.requestedNormalizedUrl) {
    return {
      ok: false as const,
      status: isRequestedSecretRef ? 403 : 400,
      code: "base_url_changed",
      error: isRequestedSecretRef
        ? "接口地址与已保存的供应商实例不一致，无法复用该密钥引用。"
        : "接口地址已变更，请重新输入 API 密钥后再扫描模型。",
    };
  }

  return yield* resolveSavedCustomApiKey(
    savedSource.apiKey,
    isRequestedSecretRef ? rawKey : undefined,
  );
});

export function makeLayerCustomApiScanRoute(options?: {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}) {
  return HttpRouter.add(
    "POST",
    CUSTOM_API_SCAN_MODELS_PATH,
    Effect.gen(function* () {
      const session = yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);

      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "请求体必须是有效的 JSON 格式。", { code: "invalid_json" });
      }

      const decoded = yield* decodeBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({
          ok: false as const,
          error: "扫描参数无效，请提供受支持的协议类型与接口地址。",
        })),
      );
      if (!decoded.ok) {
        return jsonError(400, decoded.error, { code: "invalid_body" });
      }

      const body = decoded.body;
      const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(body.protocol, body.baseUrl);
      const urlValidation = validateCustomApiBaseUrl(effectiveBaseUrl, body.protocol);
      if (!urlValidation.ok) {
        return jsonError(400, urlValidation.error, { code: "invalid_url" });
      }

      const keyResolution = yield* resolveScanApiKey({
        body,
        requestedNormalizedUrl: urlValidation.normalizedUrl,
        hasProvidersManageScope: session.scopes.includes(AuthProvidersManageScope),
      });
      if (!keyResolution.ok) {
        return jsonError(keyResolution.status, keyResolution.error, { code: keyResolution.code });
      }

      const scanOutcome = yield* Effect.tryPromise({
        try: () =>
          scanCustomApiModels({
            protocol: body.protocol,
            baseUrl: urlValidation.normalizedUrl,
            apiKey: keyResolution.apiKey,
            fetchImpl: options?.fetchImpl,
            dnsLookup: options?.dnsLookup,
          }),
        catch: (cause) => toCustomApiClientError(cause, "扫描模型列表失败，请检查接口地址与密钥。"),
      }).pipe(
        Effect.map((models) => ({ ok: true as const, models })),
        Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
      );

      if (!scanOutcome.ok) {
        const cause = scanOutcome.cause;
        // Never forward upstream 401 as HTTP 401 so clients do not treat it as T3 session expiry.
        const httpStatus =
          cause.code === "invalid_url" ||
          cause.code === "ssrf_blocked" ||
          cause.code === "redirect_blocked"
            ? 400
            : cause.code === "timeout"
              ? 504
              : 502;
        return jsonError(httpStatus, cause.message, {
          code: cause.code,
          ...(cause.status !== undefined ? { upstreamStatus: cause.status } : {}),
        });
      }

      return HttpServerResponse.jsonUnsafe(
        {
          protocol: body.protocol,
          baseUrl: urlValidation.normalizedUrl,
          models: scanOutcome.models,
        },
        { status: 200, headers: JSON_HEADERS },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(
            jsonError(401, "当前登录状态已失效，请重新连接后再试。", { code: "unauthorized" }),
          ),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "当前连接缺少扫描模型所需的操作权限。", {
              code: "forbidden",
            }),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "扫描模型时发生异常，请稍后重试。", { code: "internal_error" }),
      ),
    ),
  );
}

export const layerCustomApiScanRoute = makeLayerCustomApiScanRoute();
