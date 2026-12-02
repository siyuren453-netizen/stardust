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
  const statusHandler = Effect.gen(function* () {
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
  );

  const rootStatusRoute = HttpRouter.add("GET", HEAVY_LOAD_QUEUE_API_BASE, statusHandler);

  const statusRoute = HttpRouter.add("GET", `${HEAVY_LOAD_QUEUE_API_BASE}/status`, statusHandler);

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

  const configRoute = HttpRouter.add(
    "PUT",
    `${HEAVY_LOAD_QUEUE_API_BASE}/config`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonRecord(rawBody);
      if (body === null) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请求体必须为 JSON 对象。",
            message: "Expected a JSON object body.",
          },
          400,
        );
      }

      const rawEnabled = body.enabled;
      const rawMaxConcurrent = body.maxConcurrent;
      if (rawEnabled === undefined && rawMaxConcurrent === undefined) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请提供 enabled 或 maxConcurrent 配置项。",
            message: "Expected enabled or maxConcurrent in JSON body.",
          },
          400,
        );
      }
      if (rawEnabled !== undefined && typeof rawEnabled !== "boolean") {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_config",
            error: "enabled 必须为布尔值。",
            message: "enabled must be a boolean.",
          },
          400,
        );
      }
      if (
        rawMaxConcurrent !== undefined &&
        (typeof rawMaxConcurrent !== "number" ||
          !Number.isInteger(rawMaxConcurrent) ||
          rawMaxConcurrent < HeavyLoadQueueService.MIN_HEAVY_CONCURRENT ||
          rawMaxConcurrent > HeavyLoadQueueService.MAX_HEAVY_CONCURRENT)
      ) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_config",
            error: `并发上限必须为 ${HeavyLoadQueueService.MIN_HEAVY_CONCURRENT}～${HeavyLoadQueueService.MAX_HEAVY_CONCURRENT} 之间的整数。`,
            message: `maxConcurrent must be an integer between ${HeavyLoadQueueService.MIN_HEAVY_CONCURRENT} and ${HeavyLoadQueueService.MAX_HEAVY_CONCURRENT}.`,
          },
          400,
        );
      }

      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const snapshot = yield* queue.updateConfig({
        ...(rawEnabled === undefined ? {} : { enabled: rawEnabled }),
        ...(rawMaxConcurrent === undefined ? {} : { maxConcurrent: rawMaxConcurrent }),
      });
      return jsonNoStore({
        ok: true,
        ...snapshot,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        HeavyLoadQueueConfigValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_config",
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

  const prioritizeRoute = HttpRouter.add(
    "POST",
    `${HEAVY_LOAD_QUEUE_API_BASE}/prioritize`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonRecord(rawBody);
      const ticketId = readOptionalTrimmedString(body?.ticketId);
      const queueId = readOptionalTrimmedString(body?.queueId) ?? ticketId;
      const threadId = readOptionalTrimmedString(body?.threadId);
      if (ticketId === undefined && queueId === undefined && threadId === undefined) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请提供 threadId、queueId 或 ticketId。",
            message: "Expected threadId, queueId, or ticketId in JSON body.",
          },
          400,
        );
      }

      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const result = yield* queue.prioritize({
        ...(ticketId === undefined ? {} : { ticketId }),
        ...(queueId === undefined ? {} : { queueId }),
        ...(threadId === undefined ? {} : { threadId }),
      });
      return jsonNoStore({
        ok: true,
        found: result.found,
        ...(result.ticketId === undefined ? {} : { ticketId: result.ticketId }),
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
      const ticketId = readOptionalTrimmedString(body?.ticketId);
      const queueId = readOptionalTrimmedString(body?.queueId) ?? ticketId;
      const threadId = readOptionalTrimmedString(body?.threadId);
      if (ticketId === undefined && queueId === undefined && threadId === undefined) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请提供 threadId、queueId 或 ticketId。",
            message: "Expected threadId, queueId, or ticketId in JSON body.",
          },
          400,
        );
      }

      const queue = yield* HeavyLoadQueueService.HeavyLoadQueueService;
      const result = yield* queue.cancel({
        ...(ticketId === undefined ? {} : { ticketId }),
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

  return Layer.mergeAll(
    rootStatusRoute,
    statusRoute,
    eventsRoute,
    configRoute,
    prioritizeRoute,
    cancelRoute,
  );
}

export const layerHeavyLoadQueueRoute = makeHeavyLoadQueueRoutes();
