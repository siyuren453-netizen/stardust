import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Input from "./customInput.ts";
import {
  NotificationEvents,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as BarkPushService from "./barkPushService.ts";

const decodeConfig = Schema.decodeUnknownOption(
  Schema.Struct({
    notificationEvents: Schema.optionalKey(NotificationEvents),
    enabled: Schema.Boolean,
    serverUrl: Input.boundedString(4096),
  }),
);
function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问 Bark 推送配置。",
        message: "Authentication required.",
      },
      401,
    ),
  );

const forbiddenResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "forbidden",
        error: "当前会话缺少修改或测试 Bark 推送的权限。",
        message: "Insufficient permission scope.",
      },
      403,
    ),
  );

const internalErrorResponse = () =>
  jsonNoStore(
    {
      ok: false,
      errorCode: "internal_error",
      error: "处理 Bark 推送请求失败，请稍后重试。",
      message: "Bark Push request failed.",
    },
    500,
  );

export function makeBarkPushRoutes() {
  const configRoute = HttpRouter.add(
    "GET",
    "/api/custom/bark-push/config",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const barkPush = yield* BarkPushService.BarkPushService;
      const config = yield* barkPush.getConfig;
      return jsonNoStore({
        ok: true,
        enabled: config.enabled,
        notificationEvents: config.notificationEvents,
        configured: config.configured,
        serverUrl: config.serverUrl,
        maskedUrl: config.maskedUrl,
        updatedAt: config.updatedAt,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const saveRoute = HttpRouter.add(
    "POST",
    "/api/custom/bark-push/config",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = Option.getOrNull(decodeConfig(rawBody));
      if (!body) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请求参数格式无效，请提供 enabled 与 serverUrl。",
            message: "Invalid JSON payload.",
          },
          400,
        );
      }

      const barkPush = yield* BarkPushService.BarkPushService;
      const saved = yield* barkPush.saveConfig({
        enabled: body.enabled,
        notificationEvents: body.notificationEvents,
        serverUrl: body.serverUrl,
      });
      return jsonNoStore({
        ok: true,
        enabled: saved.enabled,
        notificationEvents: saved.notificationEvents,
        configured: saved.configured,
        serverUrl: saved.serverUrl,
        maskedUrl: saved.maskedUrl,
        updatedAt: saved.updatedAt,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        BarkPushValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_bark_config",
                error: error.message,
                message: error.message,
              },
              400,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const testRoute = HttpRouter.add(
    "POST",
    "/api/custom/bark-push/test",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const barkPush = yield* BarkPushService.BarkPushService;
      const result = yield* barkPush.sendTest;
      return jsonNoStore({
        ok: result.ok,
        statusCode: result.statusCode,
        ...(result.error === undefined ? {} : { error: result.error }),
        message: result.ok
          ? "测试推送已发送，请留意手机锁屏通知。"
          : (result.error ?? "测试推送发送失败，请检查网络或 Bark 推送地址。"),
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(configRoute, saveRoute, testRoute);
}

export const layerBarkPushRoute = makeBarkPushRoutes();
