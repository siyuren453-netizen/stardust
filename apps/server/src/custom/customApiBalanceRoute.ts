import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  ClaudeSettings,
  CodexSettings,
  CustomApiProtocol,
  CustomApiSettings,
  ProviderInstanceId,
  SettingsSecretValue,
  isSecretReference,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import {
  resolveEffectiveCustomApiBaseUrl,
  toCustomApiClientError,
  validateCustomApiBaseUrl,
  type CustomApiDnsLookup,
} from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import { createCustomApiBalanceProber } from "./customApiBalanceProbe.ts";

export const CUSTOM_API_BALANCE_PATH = "/api/custom/custom-api-balance";

const CustomApiBalanceBody = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  protocol: Schema.optionalKey(CustomApiProtocol),
  baseUrl: Schema.optionalKey(Schema.String),
  apiKey: Schema.optionalKey(SettingsSecretValue),
});
type CustomApiBalanceBody = typeof CustomApiBalanceBody.Type;

const decodeBody = Schema.decodeUnknownEffect(CustomApiBalanceBody);
const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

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

interface SavedCustomApiSource {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: SettingsSecretValue;
}

type SavedInstanceLookup =
  | { readonly status: "ok"; readonly source: SavedCustomApiSource }
  | { readonly status: "settings_unavailable" | "wrong_driver" | "unconfigured" };

const lookupSavedCustomApiSource = Effect.fn("CustomApiBalanceRoute.lookupSavedCustomApiSource")(
  function* (instanceId: ProviderInstanceId): Effect.fn.Return<SavedInstanceLookup> {
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settingsServiceOption)) {
      return { status: "settings_unavailable" };
    }
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const savedInstance = settings?.providerInstances[instanceId];
    if (
      !savedInstance ||
      (savedInstance.driver !== "customApi" &&
        savedInstance.driver !== "claudeAgent" &&
        savedInstance.driver !== "codex")
    ) {
      return { status: "wrong_driver" };
    }

    if (savedInstance.driver === "customApi") {
      const cfg = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
      return cfg
        ? {
            status: "ok",
            source: { protocol: cfg.protocol, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey },
          }
        : { status: "unconfigured" };
    }
    if (savedInstance.driver === "claudeAgent") {
      const cfg = Option.getOrUndefined(decodeClaudeSettings(savedInstance.config));
      return cfg && cfg.customApiBaseUrl.trim() !== ""
        ? {
            status: "ok",
            source: {
              protocol: "anthropic-compatible",
              baseUrl: cfg.customApiBaseUrl,
              apiKey: cfg.customApiKey,
            },
          }
        : { status: "unconfigured" };
    }
    const cfg = Option.getOrUndefined(decodeCodexSettings(savedInstance.config));
    return cfg && cfg.setupMode !== "managed" && cfg.customApiBaseUrl.trim() !== ""
      ? {
          status: "ok",
          source: {
            protocol: "openai-compatible",
            baseUrl: cfg.customApiBaseUrl,
            apiKey: cfg.customApiKey,
          },
        }
      : { status: "unconfigured" };
  },
);

type BalanceTargetResolution =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly origin: string;
      readonly apiKey: string;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly error: string;
    };

const resolveBalanceTarget = Effect.fn("CustomApiBalanceRoute.resolveBalanceTarget")(function* (
  body: CustomApiBalanceBody,
  options: { readonly hasProvidersManageScope: boolean },
): Effect.fn.Return<BalanceTargetResolution> {
  const rawKey = body.apiKey;
  const isRequestedSecretRef = rawKey !== undefined && isSecretReference(rawKey);
  const isRedacted = rawKey === SECRET_REDACTED;
  const hasExplicitPlaintextKey =
    typeof rawKey === "string" && !isRedacted && rawKey.trim().length > 0;
  const isExplicitBlankKey =
    typeof rawKey === "string" && !isRedacted && rawKey.trim().length === 0;
  const hasExplicitBaseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim().length > 0;

  if (isExplicitBlankKey) {
    return {
      ok: false,
      status: 400,
      code: "missing_api_key",
      error: "请先填写 API 密钥后再查询余额。",
    };
  }

  const wantsSavedKey =
    isRequestedSecretRef || isRedacted || (rawKey === undefined && body.instanceId !== undefined);

  if (!hasExplicitPlaintextKey && !wantsSavedKey) {
    return {
      ok: false,
      status: 400,
      code: "missing_api_key",
      error: "请先填写 API 密钥后再查询余额。",
    };
  }

  if (wantsSavedKey) {
    if (!options.hasProvidersManageScope) {
      return {
        ok: false,
        status: 403,
        code: "forbidden",
        error: "当前连接缺少读取已保存供应商凭据所需的管理权限。",
      };
    }

    const instanceId = body.instanceId;
    if (!instanceId) {
      return {
        ok: false,
        status: 400,
        code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
        error: isRequestedSecretRef
          ? "使用密钥引用查询余额时必须指定已保存的第三方 API 实例 ID。"
          : "请先填写 API 密钥后再查询余额。",
      };
    }

    const lookup = yield* lookupSavedCustomApiSource(instanceId);
    if (lookup.status !== "ok") {
      return {
        ok: false,
        status: isRequestedSecretRef ? 403 : 400,
        code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
        error:
          lookup.status === "settings_unavailable"
            ? isRequestedSecretRef
              ? "当前无法读取已保存的配置来校验该密钥引用。"
              : "请重新输入 API 密钥后再查询余额。"
            : lookup.status === "wrong_driver"
              ? isRequestedSecretRef
                ? "密钥引用仅限用于已保存的支持第三方 API 的供应商实例。"
                : "未找到已保存的供应商实例，请重新输入 API 密钥。"
              : "无法读取已保存的第三方 API 配置，请重新输入 API 密钥。",
      };
    }

    const savedSource = lookup.source;
    const savedEffectiveUrl = resolveEffectiveCustomApiBaseUrl(
      savedSource.protocol,
      savedSource.baseUrl,
    );
    const savedValidation = validateCustomApiBaseUrl(savedEffectiveUrl, savedSource.protocol);
    if (!savedValidation.ok) {
      return {
        ok: false,
        status: 400,
        code: "invalid_url",
        error: savedValidation.error,
      };
    }

    if (hasExplicitBaseUrl) {
      const effectiveProtocol = body.protocol ?? savedSource.protocol;
      const requestedEffectiveUrl = resolveEffectiveCustomApiBaseUrl(
        effectiveProtocol,
        body.baseUrl,
      );
      const requestedValidation = validateCustomApiBaseUrl(
        requestedEffectiveUrl,
        effectiveProtocol,
      );
      if (!requestedValidation.ok) {
        return {
          ok: false,
          status: 400,
          code: "invalid_url",
          error: requestedValidation.error,
        };
      }
      if (requestedValidation.normalizedUrl !== savedValidation.normalizedUrl) {
        return {
          ok: false,
          status: isRequestedSecretRef ? 403 : 400,
          code: "base_url_changed",
          error: isRequestedSecretRef
            ? "接口地址与已保存的供应商实例不一致，无法复用该密钥引用。"
            : "接口地址已变更，请重新输入 API 密钥后再查询余额。",
        };
      }
    }

    const storedKey = savedSource.apiKey;
    if (isRequestedSecretRef) {
      if (
        !isSecretReference(storedKey) ||
        storedKey.provider !== rawKey.provider ||
        storedKey.reference !== rawKey.reference
      ) {
        return {
          ok: false,
          status: 403,
          code: "secret_reference_mismatch",
          error: "密钥引用与该第三方 API 实例已保存的凭据不匹配。",
        };
      }
    }

    let resolvedKey: string;
    if (isSecretReference(storedKey)) {
      const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);
      if (Option.isNone(secretResolverOption)) {
        return {
          ok: false,
          status: 400,
          code: "secret_unavailable",
          error: "当前运行环境暂不支持解析密钥库引用。",
        };
      }
      const secretResult = yield* requireSettingsSecret(secretResolverOption.value, storedKey).pipe(
        Effect.map((apiKey) => ({ ok: true as const, apiKey })),
        Effect.catch((cause) =>
          Effect.succeed({
            ok: false as const,
            error: cause.message,
          }),
        ),
      );
      if (!secretResult.ok) {
        return {
          ok: false,
          status: 400,
          code: "secret_unavailable",
          error: secretResult.error,
        };
      }
      resolvedKey = secretResult.apiKey.trim();
    } else {
      resolvedKey = storedKey.trim();
    }

    if (resolvedKey.length === 0) {
      return {
        ok: false,
        status: 400,
        code: "missing_api_key",
        error: "当前实例未配置 API 密钥，无法查询余额。",
      };
    }

    return {
      ok: true,
      normalizedUrl: savedValidation.normalizedUrl,
      origin: savedValidation.origin,
      apiKey: resolvedKey,
    };
  }

  let effectiveProtocol: CustomApiProtocol = body.protocol ?? "openai-compatible";
  let effectiveRawUrl = body.baseUrl;
  if (!hasExplicitBaseUrl && body.instanceId !== undefined) {
    const lookup = yield* lookupSavedCustomApiSource(body.instanceId);
    if (lookup.status === "ok") {
      effectiveProtocol = body.protocol ?? lookup.source.protocol;
      effectiveRawUrl = lookup.source.baseUrl;
    }
  }

  const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(effectiveProtocol, effectiveRawUrl);
  const validation = validateCustomApiBaseUrl(effectiveBaseUrl, effectiveProtocol);
  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      code: "invalid_url",
      error: validation.error,
    };
  }

  return {
    ok: true,
    normalizedUrl: validation.normalizedUrl,
    origin: validation.origin,
    apiKey: (rawKey as string).trim(),
  };
});

export function makeLayerCustomApiBalanceRoute(options?: {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
  readonly timeoutMs?: number | undefined;
  readonly totalTimeoutMs?: number | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly nowMs?: (() => number) | undefined;
}) {
  const prober = createCustomApiBalanceProber(options);

  return HttpRouter.add(
    "POST",
    CUSTOM_API_BALANCE_PATH,
    Effect.gen(function* () {
      const session = yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);

      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "请求体必须是有效的 JSON 格式。", { code: "invalid_json" });
      }

      const decoded = yield* decodeBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({
          ok: false as const,
          error: "查询参数无效，请提供有效的实例 ID 或接口地址与密钥。",
        })),
      );
      if (!decoded.ok) {
        return jsonError(400, decoded.error, { code: "invalid_body" });
      }

      const target = yield* resolveBalanceTarget(decoded.body, {
        hasProvidersManageScope: session.scopes.includes(AuthProvidersManageScope),
      });
      if (!target.ok) {
        return jsonError(target.status, target.error, { code: target.code });
      }

      const now = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(now);
      const checkedAt = DateTime.formatIso(now);
      const usageStartDate = DateTime.formatIso(DateTime.subtract(now, { days: 90 })).slice(0, 10);
      const usageEndDate = DateTime.formatIso(DateTime.add(now, { days: 1 })).slice(0, 10);

      const outcome = yield* Effect.tryPromise({
        try: () =>
          prober.probeBalance({
            normalizedUrl: target.normalizedUrl,
            origin: target.origin,
            apiKey: target.apiKey,
            nowMs,
            checkedAt,
            usageStartDate,
            usageEndDate,
          }),
        catch: (cause) => toCustomApiClientError(cause, "查询第三方接口余额失败，请稍后重试。"),
      }).pipe(
        Effect.map((balance) => ({ ok: true as const, balance })),
        Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
      );

      if (!outcome.ok) {
        const cause = outcome.cause;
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

      return HttpServerResponse.jsonUnsafe(outcome.balance, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(
            jsonError(401, "当前登录状态已失效，请重新连接后再试。", { code: "unauthorized" }),
          ),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "当前连接缺少查询余额所需的读取权限。", {
              code: "forbidden",
            }),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "查询余额时发生异常，请稍后重试。", { code: "internal_error" }),
      ),
    ),
  );
}

export const layerCustomApiBalanceRoute = makeLayerCustomApiBalanceRoute();
