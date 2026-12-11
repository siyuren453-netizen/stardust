import { withJsonDiagnostics } from "../httpJsonDiagnostics.ts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Stream from "effect/Stream";
import { type HttpServerError } from "effect/http/HttpServerError";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { API_MAX_BODY_BYTES } from "../http.ts";
import { MAX_BOT_AVATAR_BYTES } from "@t3tools/shared/custom/orca-bot-types";
import { requestUrl } from "../requestUrl.ts";

export const MAX_HOST_FS_JSON_BODY_BYTES = 16 * 1024;
export const MAX_CLEAR_JSON_BODY_BYTES = 16 * 1024;
export const MAX_TICKET_JSON_BODY_BYTES = 16 * 1024;
export const MAX_PHONE_CONTROL_RESPOND_BODY_BYTES = 8 * 1024 * 1024;

const bodyLimits = new Map([
  ["/api/custom/file-transfer/download-ticket", MAX_TICKET_JSON_BODY_BYTES],
  ["/api/custom/file-transfer/clear", MAX_CLEAR_JSON_BODY_BYTES],
  ["/api/custom/file-transfer/host-fs/mkdir", MAX_HOST_FS_JSON_BODY_BYTES],
  ["/api/custom/file-transfer/host-fs/rename", MAX_HOST_FS_JSON_BODY_BYTES],
  ["/api/custom/phone-control/respond", MAX_PHONE_CONTROL_RESPOND_BODY_BYTES],
]);

const isBodyTooLarge = ({ reason }: HttpServerError) =>
  reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge";

const largeBodyRoutes = new Set([
  "/api/custom/file-transfer/upload",
  "/api/custom/file-transfer/host-fs/upload",
  "/api/custom/file-transfer/text",
]);

export const layer = HttpRouter.middleware<{ handles: HttpServerError }>()((handle) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (request.method !== "POST" && request.method !== "PUT" && request.method !== "PATCH") {
      return yield* handle;
    }
    const path = Option.getOrUndefined(requestUrl(request))?.pathname.replace(/\/+$/u, "") ?? "";
    if (
      largeBodyRoutes.has(path) ||
      (request.method === "PUT" &&
        /^\/api\/custom\/file-transfer\/(?:host-fs\/)?upload\/[^/]+\/chunk$/u.test(path))
    )
      return yield* handle;

    const limit =
      request.method === "POST" && /^\/api\/custom\/bots\/[^/]+\/avatar$/u.test(path)
        ? MAX_BOT_AVATAR_BYTES
        : (bodyLimits.get(path) ?? API_MAX_BODY_BYTES);
    const tooLarge = () =>
      HttpServerResponse.jsonUnsafe(
        { ok: false, errorCode: "body_too_large", error: "请求内容超过大小上限。" },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    if (Number(request.headers["content-length"]) > limit) return tooLarge();

    let exceeded = false;
    const recordOverflow = (error: HttpServerError) =>
      Effect.sync(() => {
        if (isBodyTooLarge(error)) exceeded = true;
      });
    // Some routes translate parse failures into their own 400 responses.
    const boundedRequest = new Proxy(request, {
      get(target, property, receiver) {
        switch (property) {
          case "json":
          case "text":
          case "arrayBuffer":
          case "urlParamsBody": {
            const body: Effect.Effect<unknown, HttpServerError> = target[property];
            return body.pipe(Effect.tapError(recordOverflow));
          }
          case "stream":
            return target.stream.pipe(Stream.tapError(recordOverflow));
          default:
            return Reflect.get(target, property, receiver);
        }
      },
    });
    return yield* handle.pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, boundedRequest),
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(limit)),
      Effect.catchTags({
        HttpServerError: (error) =>
          isBodyTooLarge(error) ? Effect.succeed(tooLarge()) : Effect.fail(error),
      }),
      Effect.map((response) => (exceeded ? tooLarge() : response)),
    );
  }).pipe(
    Effect.filterOrElse(
      (response) => ![400, 401, 403].includes(response.status),
      (response) =>
        Effect.currentParentSpan.pipe(
          Effect.map((span) => span.traceId),
          Effect.orElseSucceed(() => "unavailable"),
          Effect.map((traceId) => withJsonDiagnostics(response, traceId)),
        ),
    ),
  ),
).layer;
