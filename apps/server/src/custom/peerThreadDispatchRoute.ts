import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as PeerThreadDispatchService from "./peerThreadDispatchService.ts";

export const PEER_THREAD_DISPATCH_API_BASE = "/api/custom/peer-dispatch";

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

function readOptionalStringField(
  record: Record<string, unknown>,
  field: string,
): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } {
  const raw = record[field];
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const trimmed = raw.trim();
  return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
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
        error: "需要登录后才能访问跨会话派单状态。",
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
        error: "当前会话缺少操作跨会话派单的权限。",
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
      error: "处理跨会话派单请求失败，请稍后重试。",
      message: "Peer thread dispatch request failed.",
    },
    500,
  );

const invalidRequestResponse = (error: string, message: string) =>
  jsonNoStore(
    {
      ok: false,
      errorCode: "invalid_request",
      error,
      message,
    },
    400,
  );

export function makePeerThreadDispatchRoutes() {
  const waitsRoute = HttpRouter.add(
    "GET",
    `${PEER_THREAD_DISPATCH_API_BASE}/waits`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const service = yield* PeerThreadDispatchService.PeerThreadDispatchService;
      const snapshot = yield* service.listActiveWaits;
      return jsonNoStore({
        ok: true,
        ...snapshot,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        PeerThreadDispatchStorageError: () => Effect.succeed(internalErrorResponse()),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const eventsRoute = HttpRouter.add(
    "GET",
    `${PEER_THREAD_DISPATCH_API_BASE}/events`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const service = yield* PeerThreadDispatchService.PeerThreadDispatchService;
      const initialSnapshot = yield* service.listActiveWaits;
      const eventsStream = Stream.callback<string>(
        (eventQueue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const unsubscribe = service.subscribe((snapshot) => {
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
        PeerThreadDispatchStorageError: () => Effect.succeed(internalErrorResponse()),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const unwatchRoute = HttpRouter.add(
    "POST",
    `${PEER_THREAD_DISPATCH_API_BASE}/tasks/:taskId/unwatch`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { taskId } = yield* HttpRouter.params;
      const trimmedTaskId = taskId?.trim() ?? "";
      if (trimmedTaskId.length === 0) {
        return invalidRequestResponse("缺少有效的任务编号（taskId）。", "Missing taskId param.");
      }
      const service = yield* PeerThreadDispatchService.PeerThreadDispatchService;
      const result = yield* service.unwatch(trimmedTaskId);
      return jsonNoStore({
        ok: true,
        removed: result.removed,
        waits: result.waits,
        serverNowMs: result.serverNowMs,
        updatedAt: result.updatedAt,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        PeerThreadDispatchStorageError: () => Effect.succeed(internalErrorResponse()),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const dispatchRoute = HttpRouter.add(
    "POST",
    `${PEER_THREAD_DISPATCH_API_BASE}/dispatch`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonRecord(rawBody);
      if (body === null) {
        return invalidRequestResponse("请求体必须为 JSON 对象。", "Expected a JSON object body.");
      }

      const taskId = readOptionalStringField(body, "taskId");
      const sourceThreadId = readOptionalStringField(body, "sourceThreadId");
      const sourceTitle = readOptionalStringField(body, "sourceTitle");
      const targetThreadId = readOptionalStringField(body, "targetThreadId");
      const targetTitle = readOptionalStringField(body, "targetTitle");
      const targetRunId = readOptionalStringField(body, "targetRunId");
      const prompt = readOptionalStringField(body, "prompt");
      const fingerprint = readOptionalStringField(body, "fingerprint");

      if (
        !taskId.ok ||
        !sourceThreadId.ok ||
        !sourceTitle.ok ||
        !targetThreadId.ok ||
        !targetTitle.ok ||
        !targetRunId.ok ||
        !prompt.ok ||
        !fingerprint.ok
      ) {
        return invalidRequestResponse(
          "派单字段类型无效，文本字段必须为字符串。",
          "Dispatch string fields must be strings.",
        );
      }

      const rawMaxDepth = body.maxDepth;
      let maxDepth: number | undefined;
      if (rawMaxDepth !== undefined && rawMaxDepth !== null) {
        if (typeof rawMaxDepth !== "number" || !Number.isInteger(rawMaxDepth) || rawMaxDepth < 1) {
          return invalidRequestResponse(
            `最大链深度（maxDepth）必须为 1～${PeerThreadDispatchService.MAX_CHAIN_DEPTH} 的正整数。`,
            `maxDepth must be a positive integer (max ${PeerThreadDispatchService.MAX_CHAIN_DEPTH}).`,
          );
        }
        maxDepth = rawMaxDepth;
      }

      if (sourceThreadId.value === undefined) {
        return invalidRequestResponse(
          "缺少有效的源会话编号（sourceThreadId）。",
          "sourceThreadId is required.",
        );
      }
      if (targetThreadId.value === undefined) {
        return invalidRequestResponse(
          "缺少有效的目标会话编号（targetThreadId）。",
          "targetThreadId is required.",
        );
      }
      if (prompt.value === undefined) {
        return invalidRequestResponse("派单内容（prompt）不能为空。", "prompt is required.");
      }

      const service = yield* PeerThreadDispatchService.PeerThreadDispatchService;
      const result = yield* service.dispatch({
        ...(taskId.value === undefined ? {} : { taskId: taskId.value }),
        sourceThreadId: sourceThreadId.value,
        ...(sourceTitle.value === undefined ? {} : { sourceTitle: sourceTitle.value }),
        targetThreadId: targetThreadId.value,
        ...(targetTitle.value === undefined ? {} : { targetTitle: targetTitle.value }),
        ...(targetRunId.value === undefined ? {} : { targetRunId: targetRunId.value }),
        prompt: prompt.value,
        ...(fingerprint.value === undefined ? {} : { fingerprint: fingerprint.value }),
        ...(maxDepth === undefined ? {} : { maxDepth }),
      });

      return jsonNoStore({
        ok: true,
        task: result.task,
        round: result.round,
        waits: result.waits,
        serverNowMs: result.serverNowMs,
        updatedAt: result.updatedAt,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        PeerThreadDispatchValidationError: (error) =>
          Effect.succeed(invalidRequestResponse(error.message, error.message)),
        PeerThreadDispatchCycleError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "cycle_detected",
                error: error.message,
                message: error.message,
                cyclePath: error.cyclePath,
              },
              409,
            ),
          ),
        PeerThreadDispatchDepthExceededError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "max_depth_exceeded",
                error: error.message,
                message: error.message,
                depth: error.depth,
                maxDepth: error.maxDepth,
              },
              409,
            ),
          ),
        PeerThreadDispatchConflictError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: error.reason,
                error: error.message,
                message: error.message,
              },
              409,
            ),
          ),
        PeerThreadDispatchStorageError: () => Effect.succeed(internalErrorResponse()),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(waitsRoute, eventsRoute, unwatchRoute, dispatchRoute);
}

export const layerPeerThreadDispatchRoute = makePeerThreadDispatchRoutes();
