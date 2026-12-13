import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateRawRouteWithScope } from "../http.ts";
import * as Runtime from "./botGroupRuntimeService.ts";

const base = "/api/custom/group-rooms/:roomId/";
const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
const errors = {
  room_missing: [409, "群聊尚未同步，请刷新后重试。"],
  busy: [409, "群聊正在运行。"],
  unavailable: [422, "没有可发言的成员。"],
  approval_timeout: [408, "成员等待审批超时，本次发言已结束。"],
  remote_attachments: [422, "远程成员暂时无法接收附件，请改用文字提问。"],
  request_closed: [409, "这条提问已经处理。"],
  storage: [500, "群聊未能保存。"],
  invalid_request: [400, "群聊请求格式有误。"],
} as const;
const decodeDispatch = Schema.decodeUnknownOption(Runtime.Dispatch);
const decodeAnswer = Schema.decodeUnknownOption(Runtime.Answer);
const handle = Effect.fn("BotGroupRuntimeRoute.handle")(
  function* (action: "dispatch" | "runtime" | "stop" | "answer") {
    yield* authenticateRawRouteWithScope(
      action === "runtime" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
    );
    const { roomId, requestId } = yield* HttpRouter.params;
    if (!roomId) return json({ ok: false, errorCode: "invalid_request" }, 400);
    const service = yield* Runtime.BotGroupRuntimeService;
    if (action === "runtime") return json({ ok: true, runtime: yield* service.runtime(roomId) });
    if (action === "stop") return json({ ok: true, runtime: yield* service.stop(roomId) });
    const body = yield* (yield* HttpServerRequest.HttpServerRequest).json.pipe(
      Effect.orElseSucceed(() => null),
    );
    if (action === "dispatch") {
      const parsed = decodeDispatch(body);
      if (parsed._tag === "Some")
        return json({ ok: true, runtime: yield* service.dispatch(roomId, parsed.value) }, 202);
    } else {
      const parsed = decodeAnswer(body);
      if (requestId && parsed._tag === "Some")
        return json({
          ok: true,
          runtime: yield* service.answer(roomId, requestId, parsed.value.answer),
        });
    }
    return json({ ok: false, errorCode: "invalid_request", error: errors.invalid_request[1] }, 400);
  },
  Effect.catchTags({
    BotGroupRuntimeError: ({ code }) =>
      Effect.succeed(json({ ok: false, errorCode: code, error: errors[code][1] }, errors[code][0])),
    EnvironmentAuthInvalidError: () =>
      Effect.succeed(json({ ok: false, error: "请先登录。" }, 401)),
    EnvironmentScopeRequiredError: () =>
      Effect.succeed(json({ ok: false, error: "缺少群聊权限。" }, 403)),
    EnvironmentInternalError: () =>
      Effect.succeed(json({ ok: false, error: "无法验证身份。" }, 500)),
  }),
);
export const layer = Layer.mergeAll(
  HttpRouter.add("POST", `${base}dispatch`, handle("dispatch")),
  HttpRouter.add("POST", `${base}stop`, handle("stop")),
  HttpRouter.add("GET", `${base}runtime`, handle("runtime")),
  HttpRouter.add("POST", `${base}peer-requests/:requestId/answer`, handle("answer")),
);
