import { DatabaseStorage } from "../persistence/DatabaseStorage.ts";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { ServerConfig } from "../config.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import { layer as layerProjectionMaintenance } from "../orchestration-v2/ProjectionMaintenance.ts";
import { StorageCleanup } from "../storageCleanup.ts";
import {
  SESSION_DATA_DEFAULT_DAYS,
  SessionDataCleanProviderBody,
  SessionDataDeleteThreadsBody,
  cleanProviderSessionData,
  compactSessionDatabase,
  deleteSessionDataThreads,
  getSessionDataOverview,
  invalidateSessionDataOverview,
  sessionDataCutoff,
  sessionDataProtectedName,
} from "./sessionDataService.ts";

export { cleanProviderSessionData, sessionDataCutoff, sessionDataProtectedName };

export const SESSION_DATA_OVERVIEW_PATH = "/api/custom/session-data/overview";
export const SESSION_DATA_DELETE_THREADS_PATH = "/api/custom/session-data/delete-threads";
export const SESSION_DATA_COMPACT_DB_PATH = "/api/custom/session-data/compact-database";
export const SESSION_DATA_CLEAN_PROVIDER_PATH = "/api/custom/session-data/clean-provider-data";
export const SESSION_DATA_REQUEST_RECLAIM_PATH = "/api/custom/session-data/request-reclaim";

const headers = { "cache-control": "no-store" } as const;
const decodeDeleteBody = Schema.decodeUnknownOption(SessionDataDeleteThreadsBody);
const decodeCleanBody = Schema.decodeUnknownOption(SessionDataCleanProviderBody);

const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers });
const jsonError = (status: number, error: string) => json(status, { error });

const catchRouteErrors = <E extends { readonly _tag?: string }, R>(
  effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  fallbackMessage: string,
) =>
  effect.pipe(
    Effect.catch((cause) => {
      const tag = typeof cause === "object" && cause !== null && "_tag" in cause ? cause._tag : "";
      if (tag === "EnvironmentAuthInvalidError") {
        return Effect.succeed(jsonError(401, "登录状态已失效，请重新连接主机。"));
      }
      if (tag === "EnvironmentScopeRequiredError") {
        return Effect.succeed(jsonError(403, "当前连接没有执行这项操作的权限。"));
      }
      return Effect.succeed(jsonError(500, fallbackMessage));
    }),
  );

const overviewRoute = Layer.unwrap(
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    return HttpRouter.add(
      "GET",
      SESSION_DATA_OVERVIEW_PATH,
      catchRouteErrors(
        Effect.gen(function* () {
          yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
          const request = yield* HttpServerRequest.HttpServerRequest;
          const forceRefresh =
            new URL(request.url, "http://127.0.0.1").searchParams.get("refresh") === "1";
          const config = yield* ServerConfig;
          const overview = yield* getSessionDataOverview(config, { forceRefresh }).pipe(
            Effect.provideService(Scope.Scope, scope),
          );
          return json(200, overview);
        }),
        "读取会话数据占用概览失败，请稍后重试。",
      ),
    );
  }),
);

const deleteThreadsRoute = HttpRouter.add(
  "POST",
  SESSION_DATA_DELETE_THREADS_PATH,
  catchRouteErrors(
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      const body = Option.getOrUndefined(decodeDeleteBody(rawBody));
      if (!body || (!body.threadIds?.length && body.archivedOlderThanDays === undefined)) {
        return jsonError(400, "请先选择要删除的会话或填写归档天数。");
      }
      const config = yield* ServerConfig;
      const now = yield* Clock.currentTimeMillis;
      const storageCleanup = yield* StorageCleanup;
      const result = yield* storageCleanup.withMaintenanceLock(
        deleteSessionDataThreads(config, body, now),
      );
      return json(200, result);
    }),
    "删除会话记录失败，请稍后重试。",
  ),
);

const compactDbRoute = HttpRouter.add(
  "POST",
  SESSION_DATA_COMPACT_DB_PATH,
  catchRouteErrors(
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const config = yield* ServerConfig;
      const storageCleanup = yield* StorageCleanup;
      const result = yield* storageCleanup.withMaintenanceLock(compactSessionDatabase(config));
      return json(200, result);
    }),
    "压缩会话数据库失败，请稍后重试。",
  ),
);

const cleanProviderRoute = HttpRouter.add(
  "POST",
  SESSION_DATA_CLEAN_PROVIDER_PATH,
  catchRouteErrors(
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      const body = Option.getOrUndefined(decodeCleanBody(rawBody));
      if (!body) {
        return jsonError(400, "清理参数无效，请至少选择一个受支持的清理项目。");
      }
      const config = yield* ServerConfig;
      const now = yield* Clock.currentTimeMillis;
      const storageCleanup = yield* StorageCleanup;
      const result = yield* storageCleanup.withMaintenanceLock(
        cleanProviderSessionData(
          config,
          body.bucketIds,
          body.olderThanDays ?? SESSION_DATA_DEFAULT_DAYS,
          now,
        ),
      );
      return json(200, result);
    }),
    "清理供应商历史数据失败，请稍后重试。",
  ),
);

const requestReclaimRoute = HttpRouter.add(
  "POST",
  SESSION_DATA_REQUEST_RECLAIM_PATH,
  catchRouteErrors(
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      return yield* (yield* DatabaseStorage).requestReclaim.pipe(
        Effect.andThen(invalidateSessionDataOverview),
        Effect.as(json(200, { ok: true, scheduled: true })),
        Effect.catchTags({
          DatabaseReclaimError: (error) => Effect.succeed(jsonError(409, error.reason)),
        }),
      );
    }),
    "无法安排离线缩容。",
  ),
);

export const layerSessionDataRoute = Layer.mergeAll(
  overviewRoute,
  deleteThreadsRoute,
  compactDbRoute,
  requestReclaimRoute,
  cleanProviderRoute,
).pipe(HttpRouter.provideRequest(layerProjectionMaintenance));
