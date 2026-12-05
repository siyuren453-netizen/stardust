import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as PersonalSyncService from "./personalSyncService.ts";

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function toPersonalSyncResponseBody(state: PersonalSyncService.PersonalSyncPublicState) {
  return {
    ok: true,
    version: state.version,
    updatedAt: state.updatedAt,
    ...(state.quickPrompts !== undefined ? { quickPrompts: state.quickPrompts } : {}),
    ...(state.thoughtTranslator !== undefined
      ? { thoughtTranslator: state.thoughtTranslator }
      : {}),
    assistantReadWatermarks: state.assistantReadWatermarks,
  };
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问个人同步配置。",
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
        error: "当前会话缺少访问或修改个人同步配置的权限。",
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
      error: "处理个人同步配置请求失败，请稍后重试。",
      message: "Personal sync request failed.",
    },
    500,
  );

export function makePersonalSyncRoutes() {
  const getRoute = HttpRouter.add(
    "GET",
    "/api/custom/personal-sync",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const personalSync = yield* PersonalSyncService.PersonalSyncService;
      const state = yield* personalSync.getState;
      return jsonNoStore(toPersonalSyncResponseBody(state));
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const putRoute = HttpRouter.add(
    "PUT",
    "/api/custom/personal-sync",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const validated = PersonalSyncService.validatePersonalSyncPatch(rawBody);
      if (!validated.ok) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: validated.message,
            message: validated.message,
          },
          400,
        );
      }

      const personalSync = yield* PersonalSyncService.PersonalSyncService;
      const updated = yield* personalSync.patchState(validated.patch);
      return jsonNoStore(toPersonalSyncResponseBody(updated));
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        PersonalSyncValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_request",
                error: error.message,
                message: error.message,
              },
              400,
            ),
          ),
        PersonalSyncVersionConflict: ({ snapshot }) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "version_conflict",
                error: "个人配置已在其他设备更新，请合并后重试。",
                snapshot,
              },
              409,
            ),
          ),
        PersonalSyncPersistenceError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "persistence_error",
                error: error.message,
                message: error.message,
              },
              500,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(getRoute, putRoute);
}

export const layerPersonalSyncRoute = makePersonalSyncRoutes();
