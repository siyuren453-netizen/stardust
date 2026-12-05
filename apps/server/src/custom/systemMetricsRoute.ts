import * as Input from "./customInput.ts";
import * as Schema from "effect/Schema";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import * as SystemMetricsService from "./systemMetricsService.ts";

const validMetricsQuery = Input.queryValidator({
  refresh: Schema.optionalKey(Schema.Literals(["0", "1"])),
  summary: Schema.optionalKey(Schema.Literals(["0", "1"])),
});

const SSE_HEARTBEAT_INTERVAL = Duration.seconds(25);

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function extractSearchParams(request: HttpServerRequest.HttpServerRequest): URLSearchParams {
  const parsed = requestUrl(request);
  if (Option.isSome(parsed)) {
    return parsed.value.searchParams;
  }
  const queryIndex = request.url.indexOf("?");
  return new URLSearchParams(queryIndex === -1 ? "" : request.url.slice(queryIndex + 1));
}

function formatSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能查看电脑性能。",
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
        error: "当前会话缺少查看电脑性能的权限。",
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
      error: "获取电脑性能数据失败，请稍后重试。",
      message: "System metrics request failed.",
    },
    500,
  );

export function makeSystemMetricsRoutes() {
  const snapshotRoute = HttpRouter.add(
    "GET",
    "/api/custom/system-metrics",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      if (!validMetricsQuery(searchParams)) return Input.invalidQuery();
      const forceRefresh = searchParams.get("refresh") === "1";
      const summary = !forceRefresh && searchParams.get("summary") === "1";
      const systemMetrics = yield* SystemMetricsService.SystemMetricsService;
      const result = yield* systemMetrics.getMetrics({ forceRefresh, summary });
      return jsonNoStore({
        ok: true,
        snapshot: result.snapshot,
        history: result.history,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const eventsRoute = HttpRouter.add(
    "GET",
    "/api/custom/system-metrics/events",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const systemMetrics = yield* SystemMetricsService.SystemMetricsService;
      const eventsStream = Stream.callback<string>(
        (queue) =>
          Effect.acquireRelease(
            Effect.gen(function* () {
              // Flush SSE framing immediately so clients leave "connecting" before the first probe returns.
              Queue.offerUnsafe(queue, ": connected\n\n");
              return yield* systemMetrics.subscribe((payload) => {
                Queue.offerUnsafe(queue, formatSseEvent("snapshot", payload));
              });
            }),
            (unsubscribe) => unsubscribe,
          ),
        { bufferSize: 16, strategy: "sliding" },
      );
      const heartbeat = Stream.tick(SSE_HEARTBEAT_INTERVAL).pipe(
        Stream.drop(1),
        Stream.map(() => ": ping\n\n"),
      );
      return HttpServerResponse.stream(
        eventsStream.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
        {
          contentType: "text/event-stream",
          // no-transform keeps compression middleware from buffering SSE frames.
          headers: {
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
          },
        },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(snapshotRoute, eventsRoute);
}

export const layerSystemMetricsRoute = makeSystemMetricsRoutes();
