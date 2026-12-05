import * as Option from "effect/Option";
import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateRawRouteWithScope } from "../http.ts";
import * as GroupRooms from "./groupRoomsService.ts";

const base = "/api/custom/group-rooms";
const decodeUpdate = Schema.decodeUnknownOption(GroupRooms.Update);
const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
const errors = {
  EnvironmentAuthInvalidError: () =>
    Effect.succeed(json({ ok: false, errorCode: "unauthorized", error: "请先登录。" }, 401)),
  EnvironmentScopeRequiredError: () =>
    Effect.succeed(json({ ok: false, errorCode: "forbidden", error: "缺少群聊访问权限。" }, 403)),
  EnvironmentInternalError: () => Effect.succeed(json({ ok: false, error: "无法验证身份。" }, 500)),
  GroupRoomsStorageError: () =>
    Effect.succeed(json({ ok: false, error: "无法读取或保存群聊。" }, 500)),
};
const handleErrors = Effect.catch((error: { readonly _tag: keyof typeof errors }) =>
  errors[error._tag](),
);
export const layer = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    base,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const service = yield* GroupRooms.GroupRoomsService;
      return json({ ok: true, ...(yield* service.read) });
    }).pipe(handleErrors),
  ),
  HttpRouter.add(
    "PUT",
    base,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.json.pipe(
        Effect.map(decodeUpdate),
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      );
      if (!body) {
        return json({ ok: false, errorCode: "invalid_request", error: "群聊数据格式有误。" }, 400);
      }
      const service = yield* GroupRooms.GroupRoomsService;
      return json({ ok: true, ...(yield* service.update(body)) });
    }).pipe(
      Effect.catchTags({
        GroupRoomsConflict: ({ snapshot }) =>
          Effect.succeed(
            json(
              {
                ok: false,
                errorCode: "version_conflict",
                error: "群聊数据已在其他设备更新，请刷新后重试。",
                snapshot,
              },
              409,
            ),
          ),
      }),
      handleErrors,
    ),
  ),
  HttpRouter.add(
    "GET",
    `${base}/events`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const service = yield* GroupRooms.GroupRoomsService;
      const events = yield* service.subscribe;
      const heartbeat = Stream.tick("20 seconds").pipe(Stream.drop(1), Stream.as(": ping\n\n"));
      return HttpServerResponse.stream(
        events.pipe(
          Stream.map((snapshot) => `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`),
          Stream.merge(heartbeat, { haltStrategy: "left" }),
          Stream.encodeText,
        ),
        {
          contentType: "text/event-stream",
          headers: { "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
        },
      );
    }).pipe(handleErrors),
  ),
);
