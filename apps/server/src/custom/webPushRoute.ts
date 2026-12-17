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
import * as WebPushService from "./webPushService.ts";

const subscription = Schema.Struct({
  notificationEvents: Schema.optionalKey(NotificationEvents),
  endpoint: Input.boundedString(4096),
  expirationTime: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  keys: Schema.Struct({ p256dh: Input.boundedString(512), auth: Input.boundedString(256) }),
  userAgent: Input.optionalString(2048),
});
const decodeSubscription = Schema.decodeUnknownOption(
  Schema.Union([Schema.Struct({ subscription }), subscription]),
);
const decodeEndpoint = Schema.decodeUnknownOption(
  Schema.Struct({ endpoint: Input.boundedString(4096) }),
);
const decodeTest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ endpoint: Input.optionalString(4096) })),
);

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore({ ok: false, errorCode: "unauthorized", message: "Authentication required." }, 401),
  );

const forbiddenResponse = () =>
  Effect.succeed(
    jsonNoStore(
      { ok: false, errorCode: "forbidden", message: "Insufficient permission scope." },
      403,
    ),
  );

const internalErrorResponse = () =>
  jsonNoStore({ ok: false, errorCode: "internal_error", message: "Web Push request failed." }, 500);

export function makeWebPushRoutes() {
  const configRoute = HttpRouter.add(
    "GET",
    "/api/custom/web-push/config",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const webPush = yield* WebPushService.WebPushService;
      const config = yield* webPush.getConfig;
      return jsonNoStore({
        ok: true,
        supported: config.supported,
        vapidPublicKey: config.vapidPublicKey,
        subscriptionCount: config.subscriptionCount,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const subscribeRoute = HttpRouter.add(
    "POST",
    "/api/custom/web-push/subscribe",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = Option.getOrNull(decodeSubscription(rawBody));
      if (!body) {
        return jsonNoStore(
          { ok: false, errorCode: "invalid_request", message: "Invalid JSON payload." },
          400,
        );
      }

      const candidate = "subscription" in body ? body.subscription : body;
      const headerUserAgent = request.headers["user-agent"];
      const payloadWithUserAgent =
        typeof candidate.userAgent === "string" || typeof headerUserAgent !== "string"
          ? candidate
          : { ...candidate, userAgent: headerUserAgent };

      const webPush = yield* WebPushService.WebPushService;
      const saved = yield* webPush.subscribe(payloadWithUserAgent);
      return jsonNoStore({
        ok: true,
        endpoint: saved.endpoint,
        subscriptionCount: saved.subscriptionCount,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        WebPushValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              { ok: false, errorCode: "invalid_subscription", message: error.message },
              400,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const unsubscribeRoute = HttpRouter.add(
    "POST",
    "/api/custom/web-push/unsubscribe",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = Option.getOrNull(decodeEndpoint(rawBody));
      const endpoint = body && typeof body.endpoint === "string" ? body.endpoint.trim() : "";
      if (endpoint.length === 0) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            message: "Subscription endpoint is required.",
          },
          400,
        );
      }

      const webPush = yield* WebPushService.WebPushService;
      const result = yield* webPush.unsubscribe(endpoint);
      return jsonNoStore({
        ok: true,
        removed: result.removed,
        subscriptionCount: result.subscriptionCount,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const testRoute = HttpRouter.add(
    "POST",
    "/api/custom/web-push/test",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const raw = yield* request.text.pipe(Effect.orElseSucceed(() => "invalid"));
      const body = Option.getOrNull(decodeTest(raw.trim() || "{}"));
      if (!body) return jsonNoStore({ ok: false, error: "推送测试参数无效。" }, 400);
      const endpoint = body.endpoint?.trim();

      const webPush = yield* WebPushService.WebPushService;
      const result = yield* webPush.sendTest(endpoint === undefined ? undefined : { endpoint });
      return jsonNoStore({
        ok: result.ok,
        attempted: result.attempted,
        delivered: result.delivered,
        removed: result.removed,
        results: result.results,
        message:
          result.attempted === 0
            ? "当前没有已注册的推送设备。"
            : result.ok
              ? `测试通知已投递到 ${result.delivered}/${result.attempted} 台设备。`
              : "测试通知发送失败，请检查网络或重新订阅推送。",
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(configRoute, subscribeRoute, unsubscribeRoute, testRoute);
}

export const layerWebPushRoute = makeWebPushRoutes();
