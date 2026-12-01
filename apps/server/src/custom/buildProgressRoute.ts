import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as BuildProgress from "./buildProgressService.ts";

const BASE = "/api/custom/build-progress";
const decodeReport = Schema.decodeUnknownEffect(BuildProgress.BuildProgressReport);

function json(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
}

function requestError(status: number, errorCode: string, error: string) {
  return Effect.succeed(json({ ok: false, errorCode, error }, status));
}

const authErrors = {
  EnvironmentAuthInvalidError: () => requestError(401, "unauthorized", "请先登录。"),
  EnvironmentScopeRequiredError: () => requestError(403, "forbidden", "当前会话权限不足。"),
};

export const layer = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    `${BASE}/status`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const progress = yield* BuildProgress.BuildProgressService;
      return json({ ok: true, ...(yield* progress.getStatus) });
    }).pipe(Effect.catchTags(authErrors)),
  ),
  HttpRouter.add(
    "GET",
    `${BASE}/events`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const progress = yield* BuildProgress.BuildProgressService;
      const { serverNowMs } = yield* progress.getStatus;
      const events = Stream.callback<string>(
        (queue) =>
          Effect.acquireRelease(
            Effect.sync(() =>
              progress.subscribe((snapshot) => {
                Queue.offerUnsafe(queue, `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
              }, serverNowMs),
            ),
            (unsubscribe) => Effect.sync(unsubscribe),
          ),
        { bufferSize: 1, strategy: "sliding" },
      );
      const heartbeat = Stream.tick("20 seconds").pipe(Stream.drop(1), Stream.as(": ping\n\n"));
      return HttpServerResponse.stream(
        events.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
        {
          contentType: "text/event-stream",
          headers: {
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
          },
        },
      );
    }).pipe(Effect.catchTags(authErrors)),
  ),
  HttpRouter.add(
    "POST",
    `${BASE}/report`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.json.pipe(Effect.flatMap(decodeReport));
      const progress = yield* BuildProgress.BuildProgressService;
      return json({ ok: true, ...(yield* progress.report(body)) });
    }).pipe(
      Effect.catchTags({
        ...authErrors,
        HttpServerError: () => requestError(400, "invalid_request", "请求体必须为 JSON 对象。"),
        SchemaError: () => requestError(400, "invalid_request", "打包进度字段无效。"),
      }),
    ),
  ),
  HttpRouter.add(
    "DELETE",
    `${BASE}/jobs/:jobId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { jobId } = yield* HttpRouter.params;
      if (!jobId)
        return json({ ok: false, errorCode: "invalid_request", error: "缺少任务编号。" }, 400);
      const progress = yield* BuildProgress.BuildProgressService;
      return json({ ok: true, ...(yield* progress.dismiss(jobId)) });
    }).pipe(Effect.catchTags(authErrors)),
  ),
);
