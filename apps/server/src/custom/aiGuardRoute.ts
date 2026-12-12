import { fetch as localFetch } from "undici";
import { AuthEnvironmentMaintainScope, AuthProvidersManageScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateRawRouteWithScope } from "../http.ts";

const endpoint = "http://127.0.0.1:3519/";
const reads = new Set(["mobile", "status", "codes", "history"]);
const writes = new Set(["warm", "guard", "note", "add", "remove", "config", "import", "export"]);
const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

// Only the host talks to Magpie. The paired device never receives its page key or a proxy URL.
async function requestGuard(operation: string, body: unknown, signal: AbortSignal) {
  if (!reads.has(operation) && !writes.has(operation)) return json(404, {});
  const read = reads.has(operation);
  if (!read && (!body || typeof body !== "object" || Array.isArray(body))) return json(400, {});
  const payload =
    operation === "export" && body && typeof body === "object" ? { ...body, local: true } : body;
  const options = {
    redirect: "error" as const,
    signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
  };
  const page = await localFetch(endpoint, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
  });
  if (!page.ok) throw new Error("Guard unavailable");
  const key = /const PAGE_KEY="([a-f0-9]{64})"/.exec(await page.text())?.[1];
  if (!key) throw new Error("Guard unavailable");
  const response = await localFetch(endpoint + "api/" + operation, {
    ...options,
    headers: { "X-Page-Key": key, "Content-Type": "application/json" },
    ...(read ? {} : { method: "POST", body: JSON.stringify(payload) }),
  });
  if (!response.ok) return json(response.status, { error: "守卫未完成操作，请检查输入或服务状态" });
  const result = await response.text();
  if (result.includes(key)) throw new Error("Invalid guard response");
  return json(200, JSON.parse(result));
}

export const layer = HttpRouter.add(
  "POST",
  "/api/custom/ai-guard/:operation",
  Effect.gen(function* () {
    const session = yield* authenticateRawRouteWithScope(AuthProvidersManageScope);
    if (
      session.method === "browser-session-cookie" ||
      !session.scopes.includes(AuthEnvironmentMaintainScope)
    ) {
      return json(403, {});
    }
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { operation } = yield* HttpRouter.params;
    if (!operation || !request.headers["content-type"]?.startsWith("application/json"))
      return json(400, {});
    const body = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
    if (body === undefined) return json(400, {});
    return yield* Effect.tryPromise({
      try: (signal) => requestGuard(operation, body, signal),
      catch: () => "guard-unavailable" as const,
    }).pipe(Effect.orElseSucceed(() => json(503, { error: "这台电脑上的 AI 守卫未连接" })));
  }),
);
