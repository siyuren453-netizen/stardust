import { AuthEnvironmentMaintainScope, AuthProvidersManageScope } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateRawRouteWithScope } from "../http.ts";
import * as ServerConfig from "../config.ts";
import { createGuard, exitAlert, InputError, installed } from "./aiGuard/service.mjs";
import * as BarkPushService from "./barkPushService.ts";

const operations = new Set([
  "status",
  "refreshQuotas",
  "codes",
  "history",
  "warm",
  "guard",
  "note",
  "add",
  "saveLogin",
  "importLogins",
  "loginDetail",
  "remove",
  "config",
  "import",
  "export",
]);
const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
let instance: ReturnType<typeof createGuard> | undefined;
function guard() {
  return (instance ??= createGuard());
}

export const scheduler = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    if (config.mode !== "desktop" || !config.desktopBootstrapToken) return;
    const barkPush = yield* BarkPushService.BarkPushService;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const sendBark = (notification: BarkPushService.BarkNotification) =>
      runPromise(barkPush.send(notification));
    const tick = Effect.gen(function* () {
      const now = DateTime.toDate(yield* DateTime.now);
      yield* Effect.tryPromise({
        try: async () => {
          await guard().tick(now, { sendBark });
        },
        catch: () => "guard-unavailable" as const,
      });
    }).pipe(Effect.orElseSucceed(() => undefined));
    const alertBlockedExits = Effect.gen(function* () {
      const alert = yield* Effect.tryPromise({
        try: async () => exitAlert(),
        catch: () => "guard-unavailable" as const,
      }).pipe(Effect.orElseSucceed(() => undefined));
      if (!alert) return;
      const delivery = yield* barkPush.send({
        title: alert.title,
        body: alert.body,
        url: "glimmer://",
      });
      if (delivery.ok) alert.delivered();
    });
    yield* Effect.forkScoped(
      Effect.tryPromise({ try: installed, catch: () => "guard-unavailable" as const }).pipe(
        Effect.orElseSucceed(() => false),
        Effect.flatMap((ready) =>
          ready ? alertBlockedExits.pipe(Effect.andThen(tick)) : Effect.void,
        ),
        Effect.repeat(Schedule.spaced("30 seconds")),
      ),
    );
  }),
);

export const layer = HttpRouter.add(
  "POST",
  "/api/custom/ai-guard/:operation",
  Effect.gen(function* () {
    const session = yield* authenticateRawRouteWithScope(AuthProvidersManageScope);
    if (
      session.method === "browser-session-cookie" ||
      !session.scopes.includes(AuthEnvironmentMaintainScope)
    )
      return json(403, {});
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { operation } = yield* HttpRouter.params;
    if (!operation || !operations.has(operation)) return json(404, {});
    if (!request.headers["content-type"]?.startsWith("application/json")) return json(400, {});
    const body = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, {});
    return yield* Effect.tryPromise({
      try: async () => json(200, await guard().run(operation, body)),
      catch: (cause) =>
        cause instanceof InputError
          ? cause
          : {
              _tag: "AiGuardUnexpectedError" as const,
              errorType: cause instanceof Error ? cause.name : typeof cause,
            },
    }).pipe(
      Effect.catch((error) =>
        error instanceof InputError
          ? Effect.succeed(json(400, { error: error.message }))
          : Effect.logWarning("AI guard request failed.", {
              operation,
              errorType: error.errorType,
            }).pipe(Effect.as(json(503, { error: "这台电脑的守卫暂时不可用" }))),
      ),
    );
  }),
);
