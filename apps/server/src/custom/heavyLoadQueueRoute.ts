import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as HeavyLoadQueueService from "./heavyLoadQueueService.ts";

export const HEAVY_LOAD_QUEUE_API_BASE = "/api/custom/load-queue";

const SSE_HEARTBEAT_INTERVAL = Duration.seconds(20);

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  return raw as Record<string, unknown>;
}

function readOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function formatSseEvent(eventName: string, payload: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问高负载并发队列状态。",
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
        error: "当前会话缺少操作高负载并发队列的权限。",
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
      error: "处理高负载并发队列请求失败，请稍后重试。",
      message: "Heavy-load queue request failed.",
    },
    500,
  );

export function makeHeavyLoadQueueRoutes() {
  const statusRoute = HttpRouter.add(
    "GET",
    `${HEAVY_LOAD_QUEUE_API_BASE}/status`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const snapshot = yield* queue.getStatus;
      return jsonNoStore({
        ok: true,
        ...snapshot,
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
    `${HEAVY_LOAD_QUEUE_API_BASE}/events`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const initialSnapshot = yield* queue.getStatus;
      const eventsStream = Stream.callback<string>(
        (eventQueue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const unsubscribe = queue.subscribe((snapshot) => {
                Queue.offerUnsafe(eventQueue, formatSseEvent("snapshot", snapshot));
              });
              Queue.offerUnsafe(eventQueue, formatSseEvent("snapshot", initialSnapshot));
              return unsubscribe;
            }),
            (unsubscribe) => Effect.sync(() => unsubscribe()),
          ),
        { bufferSize: 64, strategy: "sliding" },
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

  const prioritizeRoute = HttpRouter.add(
    "POST",
    `${HEAVY_LOAD_QUEUE_API_BASE}/prioritize`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonRecord(rawBody);
      const queueId = readOptionalTrimmedString(body?.queueId);
      const threadId = readOptionalTrimmedString(body?.threadId);
      if (queueId === undefined && threadId === undefined) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请提供 threadId 或 queueId。",
            message: "Expected threadId or queueId in JSON body.",
          },
          400,
        );
      }

      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const result = yield* queue.prioritize({
        ...(queueId === undefined ? {} : { queueId }),
        ...(threadId === undefined ? {} : { threadId }),
      });
      return jsonNoStore({
        ok: true,
        found: result.found,
        ...(result.queueId === undefined ? {} : { queueId: result.queueId }),
        ...(result.threadId === undefined ? {} : { threadId: result.threadId }),
        ...result.snapshot,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const cancelRoute = HttpRouter.add(
    "POST",
    `${HEAVY_LOAD_QUEUE_API_BASE}/cancel`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonRecord(rawBody);
      const queueId = readOptionalTrimmedString(body?.queueId);
      const threadId = readOptionalTrimmedString(body?.threadId);
      if (queueId === undefined && threadId === undefined) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请提供 threadId 或 queueId。",
            message: "Expected threadId or queueId in JSON body.",
          },
          400,
        );
      }

      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const result = yield* queue.cancel({
        ...(queueId === undefined ? {} : { queueId }),
        ...(threadId === undefined ? {} : { threadId }),
      });
      return jsonNoStore({
        ok: true,
        cancelled: result.cancelledCount > 0,
        cancelledCount: result.cancelledCount,
        ...result.snapshot,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(statusRoute, eventsRoute, prioritizeRoute, cancelRoute);
}

export const layerHeavyLoadQueueRoute = makeHeavyLoadQueueRoutes();
